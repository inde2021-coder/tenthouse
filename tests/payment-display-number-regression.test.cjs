/** Regression tests for customer-facing payment IDs and readable admin print output. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'backend', 'public', 'index.html'), 'utf8');

test('payment QR caption and UPI note use the public booking number', () => {
  assert.match(html, /const bookingNumber=getBookingDisplayNumber\\(b\\)/);
  assert.match(html, /encodeURIComponent\\('Booking '\\+bookingNumber\\)/);
  assert.match(html, /paymentQrCaption'\\)\\.textContent='बुकिंग #'\\+bookingNumber/);
  assert.match(html, /String\\(getBookingDisplayNumber\\(row\\)\\)===q/);
});

test('payment ledger and verification retain the internal booking ID for record joins', () => {
  assert.match(html, /bookingId:String\\(b\\.id\\),bookingSource:bookingSourceKey\\(b\\)/);
  assert.match(html, /bookingId:b\\.id,bookingSource:bookingSourceKey\\(b\\)/);
});

test('admin invoice and return print keep balanced columns, readable customer details and white hover state', () => {
  const start = html.indexOf('<style id="rk-admin-print-final-layout-recovery-2026-12-17">');
  const end = html.indexOf('</style>', start);
  assert.ok(start >= 0 && end > start, 'final admin print recovery stylesheet must exist');
  const css = html.slice(start, end);
  assert.match(css, /rk-invoice-terms-cell\\{width:64%!important\\}/);
  assert.match(css, /rk-invoice-amount-cell\\{width:36%!important\\}/);
  assert.match(css, /grid-template-columns:minmax\\(76px,31%\\) minmax\\(0,1fr\\)!important/);
  assert.match(css, /body\\.rk-print-isolated>#printableSlipArea :is\\(\\*:hover,\\*:focus\\)/);
  assert.match(css, /tr:hover td\\{background:#fff!important;color:#111!important/);
});
