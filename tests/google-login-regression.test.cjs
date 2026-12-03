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
  assert.ok(page.includes('authDomain: "tenthouse2026.vercel.app"'), 'Firebase Auth must use the same-origin Vercel auth proxy');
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
  const authProxy = fs.readFileSync(path.join(root, 'backend/vercel.json'), 'utf8');
  assert.ok(authProxy.includes('"source": "/__/auth/:path*"'));
  assert.ok(page.includes('authDomain: "tenthouse2026.vercel.app"'));
  assert.ok(authProxy.includes('"destination": "https://radhe-krishna-online-booking.firebaseapp.com/__/auth/:path*"'));
  assert.ok(authProxy.includes("radhe-krishna-online-booking.firebaseapp.com/__/auth/:path*"));
  assert.match(backend, /crossOriginOpenerPolicy:\s*\{\s*policy:\s*'same-origin-allow-popups'\s*\}/);
  assert.doesNotMatch(page, /safeText\(String\(error\.customData\._serverResponse\)\)/);
});

test('Android app uses native Credential Manager Google sign-in instead of embedded OAuth', () => {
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
  assert.match(activity, /CredentialManager\.create\(this\)/);
  assert.match(activity, /GetGoogleIdOption/);
  assert.match(activity, /GoogleIdTokenCredential\.createFrom/);
  assert.match(activity, /addJavascriptInterface\(new NativeAuthBridge\(\), "TenthouseNativeAuth"\)/);
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  assert.match(gradle, /androidx\.credentials:credentials/);
  assert.match(gradle, /com\.google\.android\.libraries\.identity\.googleid:googleid/);
});
