# GembaLoop ＋ Inventory Hub OSS

[English](README.md) · [ガイド付きデモ](https://syouya0618.github.io/gembaloop/) · [既存の棚卸しアプリデモ](https://syouya0618.github.io/inventory-hub-oss/demo/) · [かんたん導入](docs/QUICKSTART.ja.md)

小さな工場・工房・倉庫向けの、手元のPCやサーバーで動かせるOSSです。片方だけでも、組み合わせても使えます。

| アプリ | こんなときに |
| --- | --- |
| **GembaLoop** | 当番・点検を記録し、不備を是正、確認、完了まで追いたい。 |
| **Inventory Hub OSS** | スマホやタブレットで棚卸しし、未入力と数量0を分けて、重複確認から締め・CSV出力まで進めたい。 |

## まずブラウザで試す

ガイド付きデモは架空データで操作を試せる静的な体験版です。本体の認証・DB・外部連携は使いません。既存の棚卸しアプリそのものを試したい場合は、別の「既存の棚卸しアプリデモ」を開いてください。どちらにも業務データや認証情報は入力しないでください。

![GembaLoopとInventory Hubが相手のデータを変更せず照会する模式図](docs/assets/paired-flow.svg)

## 本体のスクリーンショット

架空のサンプルデータを使った実装済みアプリの画面です。上の静的デモとは別です。

| GembaLoop：ホーム | Inventory Hub OSS：棚卸しのホーム |
| --- | --- |
| ![今日の作業・点検の進捗を表示するGembaLoop](docs/assets/screens/gl-desktop-dashboard.png) | ![架空の棚卸し回を表示するInventory Hub](docs/assets/screens/ih-desktop-dashboard.png) |

[タブレット幅の改善ボード](docs/assets/screens/gl-tablet-kaizen.png) · [タブレット幅の棚卸し入力](docs/assets/screens/ih-tablet-count.png) · [検証範囲・画像の出典](docs/VERIFICATION.md)

## 導入する

1. [かんたん導入](docs/QUICKSTART.ja.md)に沿って最初の管理者を作ります。GitHubの「Download ZIP」から始められます。
2. 同じホストで併用する場合は GembaLoop を **3000**、Inventory Hub を **4000** に分けます。既定では両方ともホスト自身からのみ接続できます。
3. 現場の端末からは信頼できるHTTPSで接続します。DB・認証情報はアプリごとに分け、実データの投入前にバックアップと復元を確認してください。

連携は**双方向とも読み取り専用**です。GembaLoopは場所別の確定棚卸しを読み、Inventory Hubは共有された改善のタイトル・状態・期限だけを読みます。相手側への書き込みや、編集内容の同期はしません。

### 詳細

- **GembaLoop**：[主要機能](gembaloop-safe-restore-docs-source/README.ja.md) · [本体導入](gembaloop-safe-restore-docs-source/docs/guide/install.ja.md) · [実画面](gembaloop-safe-restore-docs-source/docs/screenshots/) · [連携設定](gembaloop-safe-restore-docs-source/docs/integration/inventory-hub.ja.md) · [バックアップと復元](gembaloop-safe-restore-docs-source/docs/operations/backup-restore.ja.md)
- **Inventory Hub OSS**：[主要機能と実画面](inventory-hub-oss-reverse-ui/README.ja.md) · [画像付きクイックスタート](inventory-hub-oss-reverse-ui/docs/quickstart/README.md) · [セルフホスト](inventory-hub-oss-reverse-ui/docs/deployment/self-hosting.md) · [バックアップと復元](inventory-hub-oss-reverse-ui/docs/deployment/backup-restore.md)

隔離したDocker Composeと実PostgreSQLで、正逆の読み取り・権限取消・再接続を確認しています。Pagesはガイド付きデモのみで、本体の本番配備や実物のiPad・Safariでの動作を保証するものではありません。

## ライセンス

MIT。各アプリの著作権表示と同梱ライセンスを維持しています。[GembaLoop](gembaloop-safe-restore-docs-source/LICENSE) · [Inventory Hub OSS](inventory-hub-oss-reverse-ui/LICENSE) · [GembaLoopの第三者ライセンス](gembaloop-safe-restore-docs-source/THIRD_PARTY_LICENSES.md) · [Inventory Hubの第三者ライセンス](inventory-hub-oss-reverse-ui/THIRD_PARTY_NOTICES.md)。
