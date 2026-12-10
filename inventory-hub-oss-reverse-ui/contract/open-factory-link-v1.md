# Open Factory Link v1 — 両Agent共通・固定契約

状態: 今回の新規提案。既存APIではない。GembaLoopとInventory Hub OSSの連携V1ではこの文書を同じ正本として使う。互換性を壊す変更を片側だけで行わない。変更が必要なら理由・差分・双方の互換テストを記録し、同時に更新する。既存API v1の動作は変更しない。

## 目的と非目標
- Inventory Hub OSSは物理棚卸しの正本。品目、保管場所、確定棚卸しの事実を供給する。GembaLoopは区画、点検、是正・改善の正本。
- 棚卸し数は測定時点の数量で、現在庫・引当可能数ではない。確定出力された棚卸しだけを参照し、未入力 null と計数済み 0 を区別する。入出庫、発注、原価、数量自動変更、個人情報同期、共通DB/SSO/中央サーバーはV1の対象外。
- 双方向とは相手の情報の読取・遷移であり、相手のレコードを書き換える意味ではない。是正登録はGembaLoopで認証・確認して保存する。連携なしでも両製品は全機能を利用できる。
- 各インストール単位の永続的なランダムUUID instanceId。ユーザーに表示する名前やURLを識別子にしない。別環境・別組織へ再接続するときは明示的に再マッピングする。バックアップ復元時のID維持と複製時の再発行を文書化。

## API共通規約
- ベースパス: `/api/v1/integrations/open-factory`。HTTPS（開発用loopbackのみHTTP可。社内LANは信頼されたTLSを設定）。サーバー間REST/JSON、GETのみ。UIは同一オリジンの自アプリAPIを使う。
- 各プロバイダーが管理者画面で256bit以上のランダムなトークンを作成、表示は発行時のみ、失効・ローテーション・期限・最終利用・監査を備える。提供側はハッシュを保存、利用側はサーバーのみで暗号化保存（環境変数の鍵など）し、ログ・ブラウザ・URLに出さない。連携ごとに読取scope、認可されたデータ範囲のみ。一般ユーザーのロール・RLSを迂回しない。キー照合は定数時間。DB接続を相手と共有しない。
- `Authorization: Bearer <token>`; `Accept: application/json`。すべてのAPIに認証（capabilitiesを含む）。リクエストID、rate limit、サイズ制限、`Cache-Control: no-store`。認証なし/失効401、scope不足403、無効パラメータ400、見つからない404、上限429、内部障害500/503。エラーは `{"error":{"code":"UNAUTHORIZED","message":"Authentication required","requestId":"..."}}`。429はRetry-Afterを尊重。トークン、内部スタック等を返さない。
- 取得ページ: `?page=1&pageSize=50`（1-based、上限100）。リストは `{"data":[...],"page":1,"pageSize":50,"total":0}`。順序固定（明記）、空配列も同じ形式。単体は `{"data":{...}}`。未知の追加response fieldは無視、必須field欠落/型不一致は不正応答として扱う。日時はISO 8601 UTC、null許容は明示。IDはopaque string（instanceIdはUUID）。
- `/capabilities` は双方実装。`data`: `{"product":"inventory-hub","contractVersion":1,"instanceId":"UUID","scopes":["inventory:read"]}`。Gemba側は product `gemba-loop`, scope `improvement:read`。バージョン・product・instance一致を確認してから接続。未対応は安全に停止。
- 設定画面は管理者だけ、接続先は事前設定した明示的なorigin許可リスト（管理者がサーバー設定で許可）。外部originへのリダイレクト禁止、URL userinfo/fragment禁止、loopback/プライベートIP/リンクローカル/メタデータIPは原則拒否（意図した社内ホストだけ個別allowlist、メタデータIPは常に拒否）、DNS再解決/リバインド・IPv6・プロキシ経由の迂回も対策。HTTP可のloopbackは開発プロファイルのみ。接続先変更は再認証。短いtimeout（5秒目安）、読取だけ限定retry/backoff、最大応答・ページ数を制限。ブラウザ直接cross-origin通信禁止。
- キャッシュする場合は接続・権限scope単位。最後の成功取得時刻と元データ時刻を区別、失効/権限喪失時はキャッシュ非表示・削除、通信失敗時は許容期間内のキャッシュに「古い情報」表示。同期頻度は手動/画面表示時の間引きのみを基本とし、常時ポーリング・有料cronを要求しない。

## Inventory Hubが提供（scope inventory:read）
全IDは元の安定IDを使用。名称変更・削除・再作成で別IDを勝手に同一視しない。出力は最小限に絞り、氏名・メモ・カスタム項目・資格情報は返さない。
- GET `/locations`: `data[]` = `{id:string,name:string,active:boolean}`、id順。非アクティブ場所も参照情報として明示。
- GET `/items`: `data[]` = `{id:string,sku:string,name:string,unit:string,locationId:string|null,active:boolean}`、id順。locationIdは現在のマスタ上の所属であり過去の棚卸しの所属ではない。
- GET `/snapshots`: `data[]` = `{id:string,sessionId:string,name:string,exportedAt:string,closedAt:string|null}`、exportedAt降順・id昇順のtie-break。確定出力済みの最終スナップショットのみ。draft/active/未出力closed/削除済みは除外。既存の凍結データとハッシュ検証経路を使用し、新たに出力処理を起動しない。
- GET `/snapshots/{id}/lines`: `data[]` = `{id:string,sku:string,name:string,locationLabel:string|null,quantity:number|null,unit:string,itemId:string|null,locationId:string|null}`、凍結スナップショット内の順序。idはsnapshot内で永続的なopaque ID（既存line IDの保全済み対応またはsnapshot ID+凍結順序から決定的生成）。整数0以上、未入力null。既存の最終出力データは書き換えない。元の対応IDを確実に証明できない旧行は itemId/locationId=null。現在のマスタをSKU/名称だけで後付け照合しない。今後の確定時に根拠を保全するsidecarを追加できる場合も、既存出力内容・ハッシュ・再DLを不変にする。対応が不明な過去行は明示した手動マッピングか未関連表示に留める。

## GembaLoopが提供（scope improvement:read）
- GET `/issues?inventoryInstanceId=UUID&locationId=opaque&itemId=opaque`。inventoryInstanceId必須。locationIdかitemIdの一方以上必須。両方ならAND。認可範囲内、当該外部参照が明示的に設定された改善だけ返す。`data[]` = `{id:string,title:string,status:"open"|"in_progress"|"review"|"done",dueDate:string|null,updatedAt:string,zoneId:string|null,locationId:string|null,itemId:string|null}`。dueDateはYYYY-MM-DD（組織の現地日付）。updatedAt降順・id昇順。利用者が共有を許可した短いタイトルのみ（個人情報・詳細メモ・写真は含めない）。再開はopen/in_progressへ遷移し履歴保持。
- GembaLoopは接続instanceIdと外部locationId/itemId、内部zoneIdを別テーブルで管理。区画と保管場所は多対多を許容し、既存マッピングを明示確認。名称の自動一致を確定扱いしない。削除/無効化/再接続時は孤立を表示。スナップショットのIDなし行を扱う場合は、対象snapshotId+lineIdに限り手動で確認した外部参照を付ける（監査・取消可能）。元データ自体は変更しない。

## 画面連携とリンク
- GembaLoop: 設定→連携→接続テスト→区画と保管場所を関連付け。区画/点検/是正詳細で棚卸し数・単位・確定出力日時・未入力・出典を表示。改善カードに任意で品目/場所/棚卸しsnapshot/line参照を添付。数量不足の自動判定は行わず、人が気づきを登録。
- Inventory Hub: 設定→連携→接続テスト。品目/保管場所画面（現行の画面配置に合わせる）から、明示関連した改善の件数・状態・期限を読取。相手の詳細へ遷移。自動作業登録・数量更新はしない。
- GembaLoop UIは `/app/integrations/inventory-hub/new-issue?instanceId=...&locationId=...&itemId=...` を受け付ける。locationId/itemIdのいずれか必須。認証後、関連候補を表示して権限とinstanceを再検証、本人が入力・確認して保存。GETやURLを開くだけで作成しない。改善詳細は `/app/improvements/{id}`。Inventory Hub側の棚卸し詳細リンクは実在する既存ルートを調査して正しい認証付きリンクにする。存在しないリンクを作らず、必要なら専用のread-only認証付き画面を追加。リンクのoriginは検証済み設定、ID以外の機密情報はURLに入れない。
- デモでは本番トークン・外部通信なし。両アプリは同じ合成fixtureを各DemoPort等から読み込む。実接続試験は両方の隔離ローカルDB・サーバーを使い別に実施。デモの「接続済み」は模擬連携であると明記。連携機能を無効化しても既存操作は変わらない。

## 共通合格条件
認証失効、scope不足、異なるinstance、通信断、timeout、429、悪意あるURL、応答型違反、空結果、0/null、名称変更・削除、旧snapshotのID欠落、孤立マッピング、ページング、凍結出力不変、読取のみ、デモ外部通信ゼロをテスト。両repoにこの文書と `fixtures.json` を同一内容で保存し、OpenAPI 3.1相当のschema（実行可能な契約テストとともに）を作成する。両者のローカル結合は実プロセスで少なくとも1往復、認証・区画/場所マッピング・棚卸し表示・改善作成・Inventory Hubから改善読取・失効を確認する。片側のみのテストを統合PASSと呼ばない。
