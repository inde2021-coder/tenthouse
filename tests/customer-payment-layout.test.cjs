/** DEVELOPER NOTE (हिंदी): Payment form layout regression; payment mode के अनुसार QR/UTR/advance fields की visibility और amount placement verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('customer advance amount is stacked below payment mode and online-only fields stay hidden by default', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all deployed HTML copies must remain byte-identical');
  const page = pages[0];
  const mode = page.indexOf('id="portalPayMode"');
  const amount = page.indexOf('id="portalAdvanceAmount"');
  assert.ok(mode >= 0 && amount > mode, 'payment mode must appear before the advance amount');
  const gridStart = page.lastIndexOf('<div class="form-grid rk-customer-payment-grid"', mode);
  const gridEnd = page.indexOf('</div>', amount);
  assert.ok(gridStart >= 0 && gridEnd > amount, 'payment fields must share the dedicated payment grid');
  assert.match(page.slice(gridStart, gridEnd), /grid-template-columns:minmax\(0,1fr\)/,
    'payment mode and amount must be vertically stacked in one column');
  assert.match(page.slice(gridStart, gridEnd), /grid-template-columns:minmax\(0,1fr\) !important/,
    'payment grid must override the global two-column customer form rule');
  const online = page.indexOf('<div id="onlinePaymentSection" hidden');
  assert.ok(online > amount, 'QR and UTR area must remain after the payment fields and hidden by default');
  assert.match(page.slice(online, online + 1200), /id="portalUtrNumber"/,
    'UTR field must remain inside the online-only payment section');
  assert.match(page.slice(mode - 180, mode + 260), /option value="Cash"/,
    'Cash must remain the default payment method');
});
