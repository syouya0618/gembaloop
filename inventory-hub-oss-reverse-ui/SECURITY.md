# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use the repository host's private vulnerability reporting
("Report a vulnerability" on GitHub) once the repository is published, or contact the maintainers listed there.
Include steps to reproduce, affected version/commit and impact. Do not include real customer data.
We aim to acknowledge reports within 7 days.

## Supported versions

Only the latest release receives security fixes.

## Scope and design

The security model, mitigations and known limitations are documented in
[docs/architecture/security.md](docs/architecture/security.md) and ADRs 0002, 0004, 0010.

## Operator responsibilities

- Serve the app over HTTPS and keep Node.js, the OS and PostgreSQL updated.
- Keep `DATABASE_URL`, passwords and backup files secret; backups contain password hashes.
- Use a restricted runtime database role (automatic with Docker Compose).
- Review the audit log (`auth.access_denied`, `auth.login_failed`) and verify its integrity periodically.
