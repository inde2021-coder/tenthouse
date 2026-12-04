const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Web ERP uses server-verified local Admin password and Firebase custom authentication', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.match(page, /firebase-app-compat\.js/);
  assert.match(page, /authDomain: "rktentonline\.firebaseapp\.com"/);
  assert.match(page, /firebase-auth-compat\.js/);
  assert.match(page, /firebase\.auth\(\)\.signInWithCustomToken\(data\.customToken\)/);
  assert.match(page, /\/api\/admin\/login/);
  assert.match(page, /async function completeAdminLogin\(signedInUser\)/);
  assert.match(page, /async function handleLocalAdminLogin\(event\)/);
  assert.doesNotMatch(page, /signInWithPopup|signInWithRedirect|GoogleAuthProvider|RK_GOOGLE_REDIRECT_PENDING|rkGoogleLoginBtn|handleGoogleAdminLogin/);
  assert.doesNotMatch(page, /\\beval\\s*\\(/, 'classic-script bridge must remain compatible with CSP without unsafe-eval');
  const backend = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  assert.match(backend, /ADMIN_LOCAL_PASSWORD/);
  assert.match(backend, /app\.post\('\/api\/admin\/login'/);
  assert.match(backend, /adminAuth\.createCustomToken\(uid/);
  assert.match(backend, /sign_in_provider !== 'custom'/);
  assert.doesNotMatch(backend, /ADMIN_BOOTSTRAP_EMAIL/);
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'backend/vercel.json'), 'utf8'));
  assert.deepEqual(vercel, { rewrites: [] });
});
