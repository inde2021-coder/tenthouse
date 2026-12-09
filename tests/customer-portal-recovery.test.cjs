const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = [
  path.join(root, 'index.html'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'backend', 'public', 'index.html'),
];

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

test('all deployable customer portal HTML copies stay identical', () => {
  const [first, ...rest] = files.map(read);
  for (const copy of rest) assert.equal(copy, first);
});

test('home view keeps booking shell and form visible after legacy hide rules', () => {
  const html = read(files[0]);
  const recovery = html.indexOf('id="rk-customer-portal-complete-recovery-2026-12-09"');
  const portal = html.indexOf('id="customerFirstPortal"');
  assert.ok(recovery > 0 && portal > recovery, 'recovery CSS must load before the customer portal');
  const css = html.slice(recovery, portal);
  assert.match(css, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-shell\{display:block!important/);
  assert.match(css, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-form\{display:grid!important/);
  assert.match(css, /\.rk-customer-form \.rk-customer-section\{display:block!important/);
  assert.match(css, /\.rk-developer-footer\{display:block!important/);
});

test('customer booking form retains essential fields and cash-first payment defaults', () => {
  const html = read(files[0]);
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  const formStart = portal.indexOf('<form class="rk-customer-form"');
  const formEnd = portal.indexOf('</form>', formStart);
  assert.ok(formStart >= 0 && formEnd > formStart, 'customer booking form must exist');
  const form = portal.slice(formStart, formEnd);
  for (const id of [
    'portalCustName', 'portalCustMob', 'portalCustAddress',
    'portalEventType', 'portalGuestCount', 'portalEventDate',
    'portalReturnDate', 'portalStockSelect', 'portalItemQty',
    'portalAdvanceAmount', 'portalPayMode',
  ]) assert.match(form, new RegExp('id="' + id + '"'), id + ' must exist');
  const paymentSelect = form.slice(form.indexOf('id="portalPayMode"'));
  assert.match(paymentSelect, /^id="portalPayMode"[^>]*>[\s\S]*?<option value="Cash">नकद \(Cash\)<\/option>/);
  assert.ok(paymentSelect.indexOf('<option value="Cash">') < paymentSelect.indexOf('<option value="UPI">'), 'Cash must be the first native select option and therefore the default');
  assert.match(form, /id="onlinePaymentSection" hidden[^>]*display:\s*none/);
});

test('visible customer login entry and logo both open the existing admin gate', () => {
  const html = read(files[0]);
  assert.match(html, /class="rk-customer-login-entry"[^>]*onclick="openCustomerLogin\(event\)"/);
  assert.match(html, /class="rk-customer-brand-mark"[^>]*onclick="openCustomerLogin\(event\)"/);
  assert.match(html, /function openCustomerLogin\(event\)[\s\S]{0,220}revealAdminGate\(\)/);
  assert.match(html, /function revealAdminGate\(\)[\s\S]{0,360}gate\.style\.display='flex'[\s\S]*?gate\.style\.visibility='visible'[\s\S]*?gate\.style\.opacity='1'/);
  assert.match(html, /id="welcomeOverlay"/);
  assert.match(html, /function saveCustomerBooking\(event\)/);
  assert.match(html, /onsubmit="saveCustomerBooking\(event\)"/);
});

test('developer details and copyright footer remain in customer portal markup', () => {
  const html = read(files[0]);
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  const footer = portal.indexOf('class="rk-developer-footer"');
  assert.ok(footer > 0, 'developer footer must remain inside customer portal');
  const content = portal.slice(footer, footer + 5000);
  for (const className of ['rk-dev-title', 'rk-dev-name', 'rk-dev-byline', 'rk-dev-rights', 'rk-dev-contact']) {
    assert.ok(content.includes(className), className + ' must remain available');
  }
});
