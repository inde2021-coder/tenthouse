const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = [
  path.join(root, 'index.html'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'backend', 'public', 'index.html')
];
const html = fs.readFileSync(files[0], 'utf8');

test('all three deployed HTML entry points stay byte-identical after print fixes', () => {
  for (const file of files) assert.equal(fs.readFileSync(file, 'utf8'), html, path.relative(root, file));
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

test('final print typography override keeps Dispatch, Return and Invoice readable and paginated', () => {
  const styleAt = html.lastIndexOf('<style id="rk-print-page-typography-layout-v3">');
  const loginScriptAt = html.lastIndexOf('<script id="rk-google-identity-services-web-login">');
  assert.ok(styleAt > 0 && loginScriptAt > styleAt, 'unified print layer must load before the final login script');
  const style = html.slice(styleAt, html.indexOf('</style>', styleAt));
  for (const rule of [
    'Noto Sans Devanagari',
    'font-size:9.5pt!important',
    'color:#111!important',
    'background:#e8edf3!important',
    'table-layout:auto!important',
    'display:table-header-group!important',
    'break-inside:avoid!important',
    'rk-dispatch-slip',
    'rk-return-slip',
    'rk-rental-invoice',
    'rk-print-thermal-80',
    'rk-print-thermal-58'
  ]) assert.ok(style.includes(rule), 'unified print stylesheet must include ' + rule);
});
