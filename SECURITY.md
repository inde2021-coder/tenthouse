# Security Policy

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in public issues, discussions, screenshots, or social media.

Report security issues privately to the repository owner through GitHub's **Report a vulnerability** feature (Security tab) when enabled. Include:
- affected URL, API route, or file;
- steps to reproduce using test data only;
- impact and a suggested mitigation;
- relevant timestamps and sanitized logs.

Never include customer names, phone numbers, booking records, passwords, API keys, Firebase service-account JSON, access tokens, or other personal data in a report.

## Security expectations

- Production secrets must exist only in the deployment provider's encrypted environment variables or an approved secret manager.
- Never commit credentials, customer exports, database backups, or production logs.
- Admin authorization must be enforced by the backend and Firebase rules, not by frontend visibility.
- Changes to authentication, authorization, booking, stock, billing, or data export require regression tests.
- Security-sensitive changes must be reviewed before merging to `main`.
