/** DEVELOPER NOTE (हिंदी): Backend payment ledger calculations की tests; advance eligibility, installments, paid amount और due amount की expected values यहाँ रखें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getBookingPaidAmount, getBookingNotificationBillAmounts } from '../src/booking-billing.js';

test('verified customer-channel advance and installments match UI paid amount', () => {
  const booking = { source: 'customer-portal', advanceAmount: 300, advancePaymentVerified: true,
    partPayments: [{ amount: 125 }, { amount: 75 }], totalPaid: 300, paidAmt: 300 };
  assert.equal(getBookingPaidAmount(booking), 500);
  assert.deepEqual(getBookingNotificationBillAmounts({ ...booking, dueAmount: 1000 }), { total: 1500, paid: 500, due: 1000 });
});

test('unverified customer online advance is excluded while installments are included', () => {
  assert.equal(getBookingPaidAmount({ source: 'whatsapp', advanceAmount: 900, advancePaymentVerified: false,
    partPayments: [{ amount: 200 }], totalPaid: 150 }), 200);
});

test('cash admin advance and installments follow UI eligibility rules', () => {
  assert.equal(getBookingPaidAmount({ source: 'admin', payMode: 'Cash', advanceAmount: 300,
    partPayments: [{ amount: 200 }] }), 500);
});

test('unverified online admin advance is excluded and recorded paid amount is preserved', () => {
  assert.equal(getBookingPaidAmount({ source: 'admin', payMode: 'Online', advanceAmount: 900,
    advancePaymentVerified: false, partPayments: [{ amount: 200 }], totalPaid: 250 }), 250);
});

test('notification bill total is due plus UI-equivalent paid amount', () => {
  assert.deepEqual(getBookingNotificationBillAmounts({ source: 'customer-portal', advanceAmount: 300,
    advancePaymentVerified: true, partPayments: [{ amount: 200 }], dueAmount: 1234.56 }),
  { total: 1734.56, paid: 500, due: 1234.56 });
});
