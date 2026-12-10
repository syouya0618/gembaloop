# Verification / 検証範囲

## Public walkthrough / 公開デモ

The walkthrough uses fictional data and sends nothing to either application. Chromium checks covered desktop (1440 px), tablet (820 px), and phone (390 and 320 px) layouts under a subdirectory. They covered keyboard entry, both read directions, uncounted versus zero, stale shared information disappearing after access revocation, and reset. The SVG follows the operating system's reduced-motion preference.

公開デモは架空データのみで、アプリに送信しません。ChromiumのPC・タブレット・スマホ相当で、両方向、未入力とゼロ、取消後の非表示、リセット、キーボード操作を確認しています。端末の動き抑制設定にSVGが従います。

## Self-hosted applications / 本体

The paired source snapshots were exercised in isolated Docker Compose with PostgreSQL for reads in both directions, denial after revocation and reconnect. The Pages walkthrough is not a substitute for this test. Test the camera, HTTPS, record sharing scope and backup restore on the devices you will use before entering real data.

隔離したDocker ComposeとPostgreSQLで正逆読み取り・取消・再接続を確認。Pagesでは本体の認証やカメラは試せません。実データ投入前に、利用端末でHTTPS、カメラ、共有範囲と復元を確認してください。

### Screenshot provenance / スクリーンショットの出典

These are byte-identical copies of screenshots bundled with the component source snapshots. They show the actual released-in-source interfaces running on fictional data, not the static walkthrough, and are not evidence of re-capture from this package or testing on physical tablets.

- [GembaLoop screenshot set](../gembaloop-safe-restore-docs-source/docs/screenshots/): dashboard and improvement board, desktop and tablet-width browser layouts.
- [Inventory Hub verification record](../inventory-hub-oss-reverse-ui/docs/verification/README.md): dashboard and physical-count screen, desktop and tablet-width Chromium layouts.

画像は各配布ソースに同梱されていた実アプリ撮影のコピーです。架空データだけを写しており、本公開版を再撮影したものでも、実機での検証記録でもありません。
