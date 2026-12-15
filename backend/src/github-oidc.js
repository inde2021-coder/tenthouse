/**
 * DEVELOPER NOTE (हिंदी): GitHub Actions OIDC claims का allow-list validator।
 * Issuer, audience, repository, branch/ref, workflow_ref, event_name, expiry और nbf
 * सभी strict checks हैं। इनमें से कोई check हटाने/ढीला करने से scheduled worker endpoint
 * अनधिकृत workflow से invoke हो सकता है। Tests: backend/test/github-oidc.test.js.
 */
const EXPECTED_ISSUER = 'https://token.actions.githubusercontent.com';
const EXPECTED_AUDIENCE = 'tenthouse-whatsapp-outbox';
const EXPECTED_REPOSITORY = 'inde2021-coder/tenthouse';
const EXPECTED_REF = 'refs/heads/main';
const EXPECTED_WORKFLOW_REF = 'inde2021-coder/tenthouse/.github/workflows/whatsapp-outbox.yml@refs/heads/main';
const ALLOWED_EVENTS = new Set(['schedule', 'workflow_dispatch']);

export function isAllowedGitHubActionsClaims(claims, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!claims || typeof claims !== 'object') return false;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const expiry = Number(claims.exp);
  const notBefore = claims.nbf == null ? 0 : Number(claims.nbf);
  return claims.iss === EXPECTED_ISSUER &&
    audiences.includes(EXPECTED_AUDIENCE) &&
    claims.repository === EXPECTED_REPOSITORY &&
    claims.ref === EXPECTED_REF &&
    claims.workflow_ref === EXPECTED_WORKFLOW_REF &&
    ALLOWED_EVENTS.has(claims.event_name) &&
    Number.isFinite(expiry) && expiry > nowSeconds &&
    Number.isFinite(notBefore) && notBefore <= nowSeconds + 30;
}
