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

test('all shipped ERP pages keep the same Firebase Google login implementation', () => {
  const pages = htmlPaths.map((file) => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every((page) => page === pages[0]), 'the three shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.match(page, /firebase-app-compat\.js/);
  assert.match(page, /firebase-auth-compat\.js/);
  assert.match(page, /firebase\.auth\(\)\.signInWithPopup\(provider\)/);
  assert.match(page, /firebase\.auth\(\)\.signInWithRedirect\(provider\)/);
  assert.match(page, /finishGoogleRedirectLogin\(\)/);
  assert.match(page, /RK_GOOGLE_REDIRECT_PENDING/);
  assert.match(page, /isAndroidWebView/);
  assert.match(page, /async function completeGoogleAdminLogin\(signedInUser\)/);
  assert.match(page, /\/api\/admin\/session/);
  assert.match(page, /customDataKeys:Object\.keys\(customData\)/);
  const backend = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  assert.match(backend, /crossOriginOpenerPolicy:\s*\{\s*policy:\s*'same-origin-allow-popups'\s*\}/);
  assert.doesNotMatch(page, /safeText\(String\(error\.customData\._serverResponse\)\)/);
});

test('Android WebView supports the child window required by Firebase popup auth', () => {
  const activity = fs.readFileSync(
    path.join(root, 'android/app/src/main/java/com/radhekrishn/tenthouse/MainActivity.java'),
    'utf8'
  );
  assert.match(activity, /setSupportMultipleWindows\(true\)/);
  assert.match(activity, /setJavaScriptCanOpenWindowsAutomatically\(true\)/);
  assert.match(activity, /boolean onCreateWindow\(/);
  assert.match(activity, /WebView\.WebViewTransport/);
  assert.match(activity, /void onCloseWindow\(/);
  assert.match(activity, /setAcceptThirdPartyCookies\(popup, true\)/);
});
