/** DEVELOPER NOTE (हिंदी): Customer portal tablet breakpoint regression. Root/backend CSS copies must stay aligned. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('customer portal uses one-column shell, booking form and tracker from 721px through 760px', () => {
  const root = path.resolve(__dirname, '..');
  const files = [
    'public/customer-portal-layout.css',
    'backend/public/customer-portal-layout.css'
  ];
  const css = files.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.equal(css[0], css[1], 'root and backend customer portal layout CSS must be identical');
  for (const fileCss of css) {
    assert.match(fileCss, /@media\s*\(min-width:\s*721px\)\s*and\s*\(max-width:\s*760px\)/,
      'tablet breakpoint must exactly bridge the 720px and 760px responsive rules');
    assert.match(fileCss, /#customerFirstPortal \.rk-customer-shell,[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important;[\s\S]*?grid-template-areas:"booking" "tracking" "benefits" "quick" "footer"!important;/);
    assert.match(fileCss, /#customerFirstPortal \.rk-customer-form,[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important;[\s\S]*?grid-template-areas:"identity" "event" "items" "payment" "submit"!important;/);
    assert.match(fileCss, /#customerFirstPortal \.rk-tracker-fields,[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important;/);
  }
});
