# GitHub Pages static demo / 公開デモ

## Barcode-reader notices / バーコード読み取りのライセンス

The generated site includes `THIRD_PARTY_BARCODE_NOTICES.txt` and the
unchanged upstream license files under `licenses/`. The demo page links to
the notices from both the main and nested demo routes. The build checks
the reader's SHA-256 and the package and upstream revision against
`static-demo/licenses/barcode-reader.json`; a dependency update requires
reviewing the provenance and packaged notices. No license file is fetched
during the build. This covers the barcode reader, not all site components.

生成したサイトにはバーコード読み取り用の通知文と上流のライセンス原文が同梱され、
デモ画面から開けます。依存版を更新する際は、ハッシュと上流の版、同梱文書を
照合し直してください。サイト全体の依存ライセンス一覧ではありません。
