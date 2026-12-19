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
  assert.equal((html.match(/dataset\.customerView\s*=(?!=)/g) || []).length, 1);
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


test('uploaded customer hero keeps full image visible with actions below it', () => {
  assert.match(html, /rk-customer-hero-image-fit-and-actions-below-2026-12-19/);
  assert.match(html, /max-height:none!important/);
  assert.match(html, /object-fit:contain!important/);
  assert.match(html, /height:auto!important/);
});

test('customer hero heading and shayari are plain text outside image hero', () => {
  const intro = html.indexOf('class="rk-hero-intro"');
  const hero = html.indexOf('id="rkPortalHome"');
  assert.ok(intro >= 0 && hero > intro);
  assert.ok(html.indexOf('</div>', intro) < hero);
  const heroMarkup = html.slice(hero, html.indexOf('</section>', hero));
  assert.doesNotMatch(heroMarkup, /rk-hero-title|rk-hero-description/);
  assert.doesNotMatch(heroMarkup, /rk-hero-actions/);
  const actions = html.indexOf('class="rk-hero-actions rk-hero-actions-below"');
  assert.ok(actions > html.indexOf('</section>', hero), 'booking buttons must follow the hero image');
  assert.match(html, /rk-customer-hero-intro-outside-image-2026-12-19/);
});



test('return-to-home button visibility is controlled directly by the customer view controller', () => {
  const controllerStart = html.indexOf('function setCustomerPanelView(view)');
  const controllerEnd = html.indexOf('window.setCustomerPanelView = setCustomerPanelView;', controllerStart);
  const controller = html.slice(controllerStart, controllerEnd);
  assert.match(controller, /const showBackHome=view==='booking'\|\|view==='track'/);
  assert.match(controller, /show\('\.rk-booking-back-home',showBackHome\?'inline-flex':'none',showBackHome\)/);
  assert.ok(controller.indexOf('showBackHome') < controller.indexOf('showBackHome?\'inline-flex\':\'none\''));
  assert.doesNotMatch(html, /rk-back-home-data-view-final-override-2026-12-19/);
  assert.doesNotMatch(html, /rk-back-home-only-inside-booking-and-search-2026-12-19/);
});

test('QR print popup does not contain customer portal navigation styles', () => {
  const qrPrintStart = html.indexOf('window.printHostingQr=function()');
  const qrPrintEnd = html.indexOf('window.', qrPrintStart + 10);
  const qrPrint = html.slice(qrPrintStart, qrPrintEnd);
  assert.doesNotMatch(qrPrint, /rk-booking-back-home|rk-back-home/);
});
