'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('customer home panel keeps booking form and tracking visible', () => {
  for (const file of files) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /id="rk-customer-panel-visibility-recovery-2026-12"/);
    assert.match(html, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-form\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)!important\}/);
    assert.match(html, /#customerFirstPortal\[data-customer-view="home"\] \.rk-booking-tracker\{display:block!important/);
    assert.match(html, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-submit/);
  }
});
