const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const canonicalHtml = path.join(root, 'backend', 'public', 'index.html');
const html = fs.readFileSync(canonicalHtml, 'utf8');

test('the single canonical deployed HTML entry point exists and is readable', () => {
  assert.ok(fs.statSync(canonicalHtml).isFile());
  assert.ok(html.includes('<!DOCTYPE html>') || html.includes('<html'));
  assert.ok(!fs.existsSync(path.join(root, 'index.html')), 'obsolete root HTML copy must stay deleted');
  assert.ok(!fs.existsSync(path.join(root, 'public', 'index.html')), 'obsolete public HTML copy must stay deleted');
});

test('last print stylesheet restores dark-theme text fill to readable black', () => {
  const styleAt = html.lastIndexOf('<style id="rk-print-final-legibility-v2">');
  const bodyClose = html.lastIndexOf('</body>');
  assert.ok(styleAt > 0 && styleAt < bodyClose, 'final print override must be the last page-level stylesheet');
  const style = html.slice(styleAt, bodyClose);
  assert.match(style, /-webkit-text-fill-color:#111 !important/);
  assert.match(style, /color:#111 !important/);
  assert.match(style, /opacity:1 !important/);
  assert.match(style, /mix-blend-mode:normal !important/);
});

test('print override removes decorative pseudo overlays and fixed white bands', () => {
  const style = html.slice(html.lastIndexOf('<style id="rk-print-final-legibility-v2">'), html.lastIndexOf('</body>'));
  assert.match(style, /\.rk-print-document \*::before/);
  assert.match(style, /\.rk-print-document \*::after/);
  assert.match(style, /position:static !important/);
  assert.match(style, /background-image:none !important/);
});

test('invoice, dispatch and return print layouts use legible paper styling and retain thermal formats', () => {
  const style = html.slice(html.lastIndexOf('<style id="rk-print-final-legibility-v2">'), html.lastIndexOf('</body>'));
  assert.match(style, /background:#e8edf3 !important/);
  assert.match(style, /border:1px solid #596273 !important/);
  assert.match(style, /font-size:9pt !important/);
  assert.match(style, /rk-print-thermal-80/);
  assert.match(style, /rk-print-thermal-58/);
  assert.match(style, /content:attr\(data-label\) !important/);
});

test('final print override stays before the final Google login script for valid HTML script parsing', () => {
  const styleAt = html.lastIndexOf('<style id="rk-print-final-legibility-v2">');
  const loginScriptAt = html.lastIndexOf('<script id="rk-google-identity-services-web-login">');
  assert.ok(styleAt > 0 && loginScriptAt > styleAt, 'final print CSS must precede the final inline login script');
  assert.match(html.slice(loginScriptAt), /<\/script>\s*<\/body>\s*<\/html>\s*$/);
});
