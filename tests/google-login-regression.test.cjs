/** DEVELOPER NOTE (हिंदी): Google login source regression tests; browser GIS/native credential handoff, callback names और auth error recovery contracts verify करें। */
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
  assert.match(page, /rkGoogleLoginBtn/);
  assert.match(page, /async function handleGoogleAdminLogin\(event\)/);
  assert.match(page, /signInWithRedirect/); // Android Credential Manager fallback only.
  assert.ok(page.includes('accounts.google.com/gsi/client'), 'Google Identity Services SDK URL must be present');
  assert.match(page, /api\/public\/google-client-id/);
  assert.match(page, /google\.accounts\.id\.initialize/);
  assert.match(page, /google\.accounts\.id\.renderButton/);
  assert.match(page, /GoogleAuthProvider\.credential\(response\.credential\)/);
  assert.match(page, /web-google-identity-services-init/);
  assert.match(page, /web-google-identity-credential/);
  assert.doesNotMatch(page, /phase='web-google-redirect'/, 'web login must not use the failing cross-site Firebase redirect flow');
  assert.match(page, /GoogleAuthProvider\.credential\(idToken\)/);
  assert.match(page, /__rkNativeGoogleAuthSuccess/);
  assert.match(page, /__rkNativeGoogleAuthFailure/);
  assert.doesNotMatch(page, /\beval\s*\(/, 'classic-script bridge must remain compatible with CSP without unsafe-eval');
  const backend = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  assert.match(backend, /ADMIN_LOCAL_PASSWORD/);
  assert.match(backend, /app\.post\('\/api\/admin\/login'/);
  assert.match(backend, /adminAuth\.createCustomToken\(uid/);
  assert.match(backend, /provider === 'custom' && decoded\.role === 'admin'/);
  assert.match(backend, /provider === 'google\.com' && decoded\.email_verified === true/);
  assert.match(backend, /firebaseRestGet\('erp_admins\/' \+ decoded\.uid/);
  assert.match(backend, /crossOriginOpenerPolicy:\s*\{\s*policy:\s*'same-origin-allow-popups'/, 'Google signInWithPopup requires the opener relationship to remain available');
  assert.match(backend, /authorization\.match\(\/\^Bearer\\s\+\(\.\+\)\$\/i\)/, 'Google Admin bootstrap must parse a normal Authorization: Bearer token');
  assert.doesNotMatch(backend, /authorization\.match\(\/\^Bearer\\\\s\+/, 'Google Admin bootstrap must not match a literal backslash-s');
  assert.match(backend, /ADMIN_BOOTSTRAP_EMAIL/);
  assert.match(backend, /verifiedEmail === bootstrapEmail/);
  assert.match(backend, /current === null \? true : current/, 'owner bootstrap must never re-enable an existing revoked grant');
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'backend/vercel.json'), 'utf8'));
  assert.deepEqual(vercel, { rewrites: [] });
});

test('Android Credential Manager login has a bounded callback lifecycle and falls back to Firebase redirect', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.match(page, /function signInWithNativeGoogleCredential\(\)/);
  assert.match(page, /Android Google account selection का समय पूरा हुआ।'[\s\S]*?90000\)/);
  assert.match(page, /delete window\.__rkNativeGoogleAuthSuccess/);
  assert.match(page, /delete window\.__rkNativeGoogleAuthFailure/);
  assert.match(page, /android-native-google-credential-fallback/);
  assert.match(page, /signInWithRedirect\(fallbackProvider\)/);
  const start = page.indexOf('async function handleGoogleAdminLogin(event)');
  const end = page.indexOf('window.__rkNativeGoogleAuthSuccess=async function(idToken)', start);
  const login = page.slice(start, end);
  const nativeFailure = login.indexOf('catch(nativeError)');
  const fallback = login.indexOf("phase='android-native-google-credential-fallback'");
  const adminVerification = login.indexOf('await completeAdminLogin(nativeCredential.user||firebase.auth().currentUser)');
  assert.ok(nativeFailure >= 0 && fallback > nativeFailure && adminVerification > fallback,
    'Admin authorization must run after native transport fallback handling, not inside its catch block');
});
