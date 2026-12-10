# GembaLoop + Inventory Hub OSS

[日本語](README.ja.md) · [Guided demo](https://syouya0618.github.io/gembaloop/) · [Existing Inventory Hub demo](https://syouya0618.github.io/inventory-hub-oss/demo/) · [Quick start](docs/QUICKSTART.en.md)

Two self-hosted tools for small workshops, factories, and warehouses. Use either on its own; connect them when the same team needs both.

| App | Choose it for |
| --- | --- |
| **GembaLoop** | Recurring tasks, inspections, corrective actions, a floor map, and follow-up. |
| **Inventory Hub OSS** | Count on phones or tablets, distinguish zero from an uncounted line, review duplicates, and close and export the count. |

## Try before installing

The guided Pages demo is a browser-only walkthrough using fictional data, not a hosted instance of either app. You do not need an account or database. For the existing Inventory Hub app demo, use the separate Pages link above. Do not put company data or credentials into either public demo.

![Diagram: both apps read shared information without changing the other app](docs/assets/paired-flow.svg)

## Screenshots from the applications

These are real application screens with fictional sample data, not images of the separate Pages walkthrough.

| GembaLoop: dashboard | Inventory Hub OSS: dashboard |
| --- | --- |
| ![GembaLoop dashboard with today's tasks and inspection completion](docs/assets/screens/gl-desktop-dashboard.png) | ![Inventory Hub dashboard for a fictional stock-take](docs/assets/screens/ih-desktop-dashboard.png) |

[Improvement board on a tablet-sized browser](docs/assets/screens/gl-tablet-kaizen.png) · [Counting on a tablet-sized browser](docs/assets/screens/ih-tablet-count.png) · [Verification and screenshot provenance](docs/VERIFICATION.md)

## Install or connect the apps

1. Start with the [English quick start](docs/QUICKSTART.en.md), or [日本語の導入手順](docs/QUICKSTART.ja.md). Download ZIP is sufficient; you don't need a development environment to follow the Docker path.
2. Try the apps separately before pairing. When paired on one host, GembaLoop uses port **3000**, Inventory Hub **4000**. Both app ports bind to loopback by default.
3. For devices on your network, use trusted HTTPS. Use a separate database and credentials per app. The integration reads finalized counts in one direction and only shared improvement titles, status, and due dates in the other. It does **not** synchronize edits, write to the other app, or replace either app's records.

### App documentation

- **GembaLoop:** [Features](gembaloop-safe-restore-docs-source/README.md) · [Install](gembaloop-safe-restore-docs-source/docs/guide/install.md) · [Screenshots](gembaloop-safe-restore-docs-source/docs/screenshots/) · [Pairing](gembaloop-safe-restore-docs-source/docs/integration/inventory-hub.md) · [Backup and restore](gembaloop-safe-restore-docs-source/docs/operations/backup-restore.md)
- **Inventory Hub OSS:** [Features and walkthrough](inventory-hub-oss-reverse-ui/README.md) · [Quick start with images](inventory-hub-oss-reverse-ui/docs/quickstart/README.md) · [Self-hosting](inventory-hub-oss-reverse-ui/docs/deployment/self-hosting.md) · [Backup and restore](inventory-hub-oss-reverse-ui/docs/deployment/backup-restore.md)

## What has been tested

The paired configuration was tested in isolated Docker Compose with real PostgreSQL: read in both directions, revoke access, and reconnect. Neither app is deployed by this repository. The guided demo does not exercise the backend, authentication, camera hardware, or production integrations. Browser captures with fictional data are not evidence of compatibility with physical iPad or Safari hardware.

## License

MIT for the source in this release, with each component's original copyright and licensing notices retained: [GembaLoop license](gembaloop-safe-restore-docs-source/LICENSE), [Inventory Hub OSS license](inventory-hub-oss-reverse-ui/LICENSE), [GembaLoop third-party licenses](gembaloop-safe-restore-docs-source/THIRD_PARTY_LICENSES.md), and [Inventory Hub third-party notices](inventory-hub-oss-reverse-ui/THIRD_PARTY_NOTICES.md). Third-party components keep their own licenses.
