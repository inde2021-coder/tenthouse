const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = [
  'index.html',
  'public/index.html',
  'backend/public/index.html'
];

test('web ERP pages use the new Firebase project and browser Google login flow', () => {
  const pages = htmlPaths.map((file) => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every((page) => page === pages[0]), 'the three shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.match(page, /firebase-app-compat\.js/);
  assert.ok(page.includes('authDomain: "tenthouse2026.vercel.app"'), 'Firebase Auth must use the same-origin Vercel auth proxy');
  assert.match(page, /firebase-auth-compat\.js/);
  assert.match(page, /firebase\.auth\(\)\.signInWithPopup\(provider\)/);
  assert.match(page, /firebase\.auth\(\)\.signInWithRedirect\(provider\)/);
  assert.match(page, /const fallbackCodes=\['auth\/popup-blocked','auth\/popup-closed-by-user','auth\/cancelled-popup-request','auth\/operation-not-supported-in-this-environment'\]/);
  assert.doesNotMatch(page, /fallbackCodes=\[[^\]]*'auth\/internal-error'/);
  assert.match(page, /finishGoogleRedirectLogin\(\)/);
  assert.match(page, /RK_GOOGLE_REDIRECT_PENDING/);
  assert.match(page, /async function completeGoogleAdminLogin\(signedInUser\)/);
  assert.match(page, /\/api\/admin\/session/);
  assert.ok(page.includes('serverResponse:error&&(error.serverResponse||error.response)||null'));
  assert.ok(page.includes('const fullDiagnostic=JSON.stringify(redactDiagnostic(diagnostic),null,2)'));
  assert.ok(page.includes('stack:error&&error.stack'));
  const loginHandler = page.slice(page.indexOf('async function handleGoogleAdminLogin'), page.indexOf('function returnToCustomerPortal'));
  assert.ok(!loginHandler.includes('.slice(0,300)'), 'Google login diagnostic details must not be truncated');
  assert.match(page, /max-height:78vh!important/);
  assert.match(page, /overflow-y:auto!important/);
  assert.match(page, /white-space:pre-wrap!important/);
  const backend = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  const authProxy = fs.readFileSync(path.join(root, 'backend/vercel.json'), 'utf8');
  assert.ok(authProxy.includes('"source": "/__/auth/:path*"'));
  assert.ok(page.includes('authDomain: "tenthouse2026.vercel.app"'));
  assert.ok(authProxy.includes('"destination": "https://rktentonline.firebaseapp.com/__/auth/:path*"'));
  assert.ok(authProxy.includes("rktentonline.firebaseapp.com/__/auth/:path*"));
  assert.match(backend, /crossOriginOpenerPolicy:\s*\{\s*policy:\s*'same-origin-allow-popups'\s*\}/);
  assert.ok(backend.includes("'https://apis.google.com'"), 'Firebase Google Auth popup/redirect API loader must be allowed by script-src CSP');
  assert.doesNotMatch(page, /safeText\(String\(error\.customData\._serverResponse\)\)/);
});

