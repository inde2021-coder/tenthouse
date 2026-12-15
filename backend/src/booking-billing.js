/**
 * DEVELOPER NOTE (हिंदी): Booking payment ledger से paid/due/notification amounts निकालता है।
 * Non-negative amount normalization, verified advance eligibility और installment sum
 * को UI ledger rules के अनुरूप रखना आवश्यक है। यहाँ गलत बदलाव ग्राहक का due/bill बदल सकता है।
 * किसी नए payment source को शामिल करने से पहले backend/test/booking-billing.test.js,
 * API tests और browser-side calculation helpers की तुलना करें।
 */
function nonNegativeAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

// Match the UI's payment-ledger eligibility rules for outgoing bill messages.
export function getBookingPaidAmount(booking) {
  if (!booking || typeof booking !== 'object') return 0;
  const recorded = Math.max(nonNegativeAmount(booking.totalPaid), nonNegativeAmount(booking.paidAmt));
  const source = String(booking.source || '').trim().toLowerCase();
  const customerChannel = source === 'customer-portal' || source === 'whatsapp';
  const advanceEligible = customerChannel
    ? booking.advancePaymentVerified === true
    : (String(booking.payMode || 'Cash').toLowerCase() === 'cash' || booking.advancePaymentVerified === true);
  const advance = advanceEligible ? nonNegativeAmount(booking.advanceAmount) : 0;
  const installments = Array.isArray(booking.partPayments)
    ? booking.partPayments.reduce((sum, payment) => sum + nonNegativeAmount(payment?.amount), 0)
    : 0;
  return Math.max(recorded, advance + installments);
}

// UI due = max(0, bill total - paid). Reconstructing the notification total
// from persisted due + UI-equivalent paid avoids a second, divergent rent calc.
export function getBookingNotificationBillAmounts(booking) {
  const paid = getBookingPaidAmount(booking);
  const due = nonNegativeAmount(booking?.dueAmount);
  return { total: Math.round((paid + due) * 100) / 100, paid, due };
}
