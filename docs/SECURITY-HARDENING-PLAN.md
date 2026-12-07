# Tenthouse Security Hardening Plan

This plan is intentionally staged to avoid breaking live booking, dispatch, return, billing, or stock workflows.

## Immediate repository and account controls
- Change this repository from Public to Private after owner confirmation. Public source code can be copied even when runtime APIs are protected.
- Enable GitHub secret scanning and push protection where available.
- Protect `main`: require pull requests, passing CI/security checks, and prevent force pushes/deletion.
- Require MFA/passkeys for GitHub, Vercel, and Firebase owner accounts.
- Review collaborators and remove unknown or unnecessary access.
- Rotate any credential that has ever been committed or shared; deleting a file from the latest commit does not revoke an exposed secret.

## Application controls
- Keep Firebase Realtime Database default read/write denied; grant access only through explicit least-privilege rules.
- Keep privileged Firebase Admin SDK credentials on the server only. Never ship service-account keys or API secrets in frontend assets.
- Verify Firebase ID tokens server-side and check an explicit server-managed admin grant for every protected route.
- Apply role-based authorization on the server, not just by hiding UI controls.
- Validate request bodies and identifiers with strict schemas; enforce ownership checks for customer records.
- Apply rate limits to login, OTP, public booking, exports, and other abuse-prone endpoints.
- Use idempotency and atomic transactions for booking, dispatch, return, billing, and stock movements.
- Record actor, action, entity, timestamp, and outcome in append-only audit events; avoid logging secrets or unnecessary personal data.
- Configure encrypted, access-restricted backups and periodically test restoration.
- Add alerting for repeated authentication failures, permission denials, unusual exports, and stock/billing anomalies.

## Verification required before production
- Run the existing unit/regression suite and Firebase Emulator rules tests.
- Add negative authorization tests for anonymous users, ordinary customers, staff roles, and revoked admins.
- Test public booking submission and all booking lifecycle transitions against a disposable emulator dataset.
- Scan repository history for secrets; rotate anything found before enabling push protection.
- Verify production environment variables and Firebase rules without printing secret values.
- Deploy to preview first; smoke-test mobile, desktop, keyboard navigation, login, booking, dispatch, return, billing, and stock before promoting to production.

## Important limitation
No system can guarantee that nobody will ever misuse code or data. The goal is layered prevention, least privilege, detection, recovery, and regular independent review.

## Platform findings (2026-12-07)
- The Vercel project currently has no custom firewall configuration; the platform default firewall remains in effect.
- Enabling the OWASP Core Ruleset returned a plan restriction (payment required). Do not attempt to bypass this restriction. Revisit WAF managed rules after the project is on a supported plan; begin in log mode before any blocking action.
- Production environment-variable metadata shows secrets configured as Vercel `sensitive` values and the public OAuth client identifier as `encrypted`; values were not decrypted or copied. Vercel reported no security issues for the listed variables.
- GitHub has no repository rulesets visible. Branch-protection status could not be read with the current integration permissions; an owner should configure required pull requests, required CI checks, and no force-push/deletion in repository settings.
- The repository does not currently contain `backend/package-lock.json`. Add and review a committed lockfile so dependency installation is reproducible; do not rely on floating semver ranges alone.
- CI must run both the existing business regression suite and the backend's own `node --test` suite.
