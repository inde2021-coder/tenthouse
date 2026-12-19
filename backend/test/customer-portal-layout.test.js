import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const theme = readFileSync(new URL('../public/rk-reference-theme.css', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../public/customer-portal-layout.css', import.meta.url), 'utf8');
const rootTheme = readFileSync(new URL('../../rk-reference-theme.css', import.meta.url), 'utf8');
const rootLayout = readFileSync(new URL('../../public/customer-portal-layout.css', import.meta.url), 'utf8');

test('customer portal has one final responsive layout stylesheet after the legacy cascade', () => {
  const link = '<link rel="stylesheet" href="./customer-portal-layout.css?v=1">';
  assert.equal((html.match(/customer-portal-layout\.css/g) || []).length, 1);
  const headEnd = html.indexOf('</head>');
  assert.ok(html.indexOf(link) > html.slice(0, headEnd).lastIndexOf('<style'), 'canonical layout must load after all head inline styles');
  assert.ok(html.indexOf(link) < html.indexOf('</head>'), 'canonical layout must load in document head');
  for (const selector of [
    '#customerFirstPortal .rk-customer-hero{',
    '#customerFirstPortal .rk-customer-hero .rk-hero-actions .rk-hero-cta{',
    '#customerFirstPortal[data-customer-view="booking"] .rk-customer-form',
    '#customerFirstPortal[data-customer-view="track"] .rk-booking-tracker'
  ]) assert.ok(layout.includes(selector), 'canonical stylesheet missing ' + selector);
  assert.match(layout, /@media\(max-width:760px\)/);
});

test('navigation uses one customer view controller without a page-load booking override', () => {
  assert.match(html, /window\.setCustomerPanelView\?\.\(view\)/);
  assert.doesNotMatch(html, /setView\(['"]booking['"]\)/);
  assert.equal((html.match(/function setCustomerPanelView\s*\(/g) || []).length, 1);
  assert.equal((html.match(/dataset\.customerView\s*=/g) || []).length, 1);
});

test('customer booking hero and form controls remain present after the CSS refactor', () => {
  for (const id of ['portalCustName','portalCustMob','portalCustAddress','portalEventType','portalGuestCount','portalEventDate','portalReturnDate','portalStockSelect','portalItemQty','portalPayMode','rkTrackBookingId','rkTrackMobile']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing customer control ' + id);
  }
  assert.match(html, /onsubmit="saveCustomerBooking\(event\)"/);
  assert.match(html, /onclick="setCustomerPanelView\('booking'\)"/);
  assert.match(html, /onclick="setCustomerPanelView\('track'\)"/);
});

test('deployable reference theme and customer layout copies stay byte-identical', () => {
  assert.equal(theme, rootTheme);
  assert.equal(layout, rootLayout);
});


test('uploaded customer hero keeps copy and actions in a separate row above the full photo', () => {
  assert.match(html, /rk-customer-hero-copy-actions-separated-2026-12-19/);
  assert.match(html, /grid-template-areas:"copy" "uploaded-photo"/);
  assert.match(html, /grid-area:uploaded-photo!important/);
  assert.match(html, /grid-template-columns:minmax\(0,1fr\)!important/);
  assert.match(html, /white-space:normal!important/);
});

test('customer hero heading and shayari are plain text outside image hero', () => {
  const intro = html.indexOf('class="rk-hero-intro"');
  const hero = html.indexOf('id="rkPortalHome"');
  assert.ok(intro >= 0 && hero > intro);
  assert.ok(html.indexOf('</div>', intro) < hero);
  const heroMarkup = html.slice(hero, html.indexOf('</section>', hero));
  assert.doesNotMatch(heroMarkup, /rk-hero-title|rk-hero-description/);
  assert.match(heroMarkup, /rk-hero-actions/);
  assert.match(html, /rk-customer-hero-intro-outside-image-2026-12-19/);
});
