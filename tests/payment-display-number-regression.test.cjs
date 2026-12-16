/** Regression: customer-facing payment QR must use the display booking number, not the internal database ID. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, '..', 'backend', 'public', 'index.html'), 'utf8');

test('payment QR UPI note and caption use the customer-facing booking number', () => {
  const start = page.indexOf('function generatePaymentQr');
  const fallbackStart = start >= 0 ? start : page.indexOf('function createPaymentQr');
  const qrStart = page.indexOf("encodeURIComponent('Booking '", Math.max(0, fallbackStart));
  assert.notEqual(qrStart, -1, 'payment QR booking note must exist');
  const qrContext = page.slice(qrStart, qrStart + 650);
  assert.match(qrContext, /encodeURIComponent\('Booking '\+getBookingDisplayNumber\(b\)\)/);
  assert.match(qrContext, /paymentQrCaption'\)\.textContent='बुकिंग # '\+getBookingDisplayNumber\(b\)/);
});

test('payment verification and ledger continue using the internal booking ID for record joins', () => {
  assert.match(page, /JSON\.stringify\(\{bookingId:String\(b\.id\),bookingSource:bookingSourceKey\(b\)/);
  assert.match(page, /bookingId:b\.id,bookingSource:bookingSourceKey\(b\)/);
});
