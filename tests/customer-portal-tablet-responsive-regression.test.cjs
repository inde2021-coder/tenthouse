/** DEVELOPER NOTE (हिंदी): Responsive release gate for all saved customer design themes. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('root and backend customer layout styles remain byte-identical', () => {
  const root = path.resolve(__dirname, '..');
  const a = fs.readFileSync(path.join(root, 'public/customer-portal-layout.css'), 'utf8');
  const b = fs.readFileSync(path.join(root, 'backend/public/customer-portal-layout.css'), 'utf8');
  assert.equal(a, b);
});

test('tablet responsive override wins for every saved theme and places booking navigation explicitly', () => {
  const root = path.resolve(__dirname, '..');
  const css = fs.readFileSync(path.join(root, 'public/customer-portal-layout.css'), 'utf8');
  assert.match(css, /@media\s*\(min-width:\s*721px\)\s*and\s*\(max-width:\s*760px\)/);
  for (let n = 1; n <= 5; n += 1) {
    assert.match(css, new RegExp('html\\.rk-ref' + n + ' #customerFirstPortal \\.rk-customer-shell'));
    assert.match(css, new RegExp('html\\.rk-ref' + n + ' #customerFirstPortal \\.rk-customer-form'));
    assert.match(css, new RegExp('html\\.rk-ref' + n + ' #customerFirstPortal \\.rk-booking-tracker'));
    assert.match(css, new RegExp('html\\.rk-ref' + n + ' #customerFirstPortal \\.rk-tracker-fields'));
  }
  assert.match(css, /grid-template-areas:"back-home" "identity" "event" "items" "payment" "submit"!important;/);
  assert.match(css, /grid-area:back-home!important;/);
  assert.doesNotMatch(css, /grid-template-areas:"booking" "tracking" "benefits" "quick" "footer"/);
});

test('theme stylesheet loads before the higher-specificity responsive override', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  const theme = html.indexOf('./rk-reference-theme.css');
  const layout = html.indexOf('./customer-portal-layout.css');
  assert.ok(theme >= 0 && layout > theme, 'customer layout override must load after reference theme CSS');
});

test('mobile viewport keeps browser zoom available for accessibility', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  const viewport = html.match(/<meta\s+name=["']viewport["']\s+content=["']([^"']+)["']/i);
  assert.ok(viewport, 'viewport meta must exist');
  assert.match(viewport[1], /width=device-width/);
  assert.doesNotMatch(viewport[1], /user-scalable=no|maximum-scale=1(?:\.0)?/i);
});

test('Reference 5 tablet grid does not reserve a row for the removed Quick Access card', () => {
  const root = path.resolve(__dirname, '..');
  const css = fs.readFileSync(path.join(root, 'public/customer-portal-layout.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  assert.equal((html.match(/class=["'][^"']*\\brk-reference-quick\\b[^"']*["']/g) || []).length, 0);
  assert.match(css, /@media\\s*\\(min-width:\\s*761px\\)\\s*and\\s*\\(max-width:\\s*1100px\\)\\s*\\{[\\s\\S]*?html\\.rk-ref5 #customerFirstPortal \\.rk-customer-shell\\s*\\{[\\s\\S]*?grid-template-areas:"booking tracking" "footer footer"!important;/);
});

test('booking back navigation occupies the first grid row in every desktop theme', () => {
  const root = path.resolve(__dirname, '..');
  const css = fs.readFileSync(path.join(root, 'public/customer-portal-layout.css'), 'utf8');
  assert.match(css, /@media\s*\(min-width:\s*761px\)/);
  assert.match(css, /@media\s*\(max-width:\s*720px\)/);
  assert.match(css, /grid-template-areas:"back-home" "identity" "event" "items" "payment" "submit"!important;/);
  assert.match(css, /grid-template-areas:"back-home back-home" "identity payment" "event payment" "items payment" "submit submit"!important;/);
  assert.match(css, /grid-template-areas:"back-home back-home" "identity event" "items items" "payment payment" "submit submit"!important;/);
  assert.match(css, /grid-template-areas:"back-home" "identity" "event" "items" "payment" "submit"!important;/);
  for (let n = 1; n <= 5; n += 1) {
    assert.match(css, new RegExp('html\\.rk-ref' + n + ' #customerFirstPortal \\.rk-booking-back-home'));
  }
});
