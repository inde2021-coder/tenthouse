/** DEVELOPER NOTE (हिंदी): बकाया WhatsApp reminders — कार्यक्रम से 3 दिन पहले,
 * सामान वापसी के अगले दिन, फिर वापसी के 30, 60, 90... दिन बाद।
 * Cron हर पाँच मिनट चलता है; प्रत्येक stage की अलग idempotency key duplicate रोकती है।
 */
function parseIsoDay(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date : null;
}
function dayDifference(later, earlier) {
  return Math.round((later.getTime() - earlier.getTime()) / 86400000);
}
export function getWhatsAppPaymentReminderStages(booking, todayValue) {
  if (!booking || typeof booking !== 'object') return [];
  const status = String(booking.status || '').trim().toLowerCase();
  if (['pending approval', 'pending-confirmation', 'rejected', 'cancelled', 'canceled'].includes(status)) return [];
  const today = parseIsoDay(todayValue);
  const eventDate = parseIsoDay(booking.date);
  const returnDate = parseIsoDay(booking.returnDate);
  if (!today) return [];
  const stages = [];
  if (eventDate && dayDifference(eventDate, today) === 3) stages.push('before-event-3d');
  if (returnDate) {
    const daysAfterReturn = dayDifference(today, returnDate);
    if (daysAfterReturn === 1) stages.push('after-return-1d');
    if (daysAfterReturn >= 30 && daysAfterReturn % 30 === 0) stages.push('after-return-' + daysAfterReturn + 'd');
  }
  return stages;
}
export function getWhatsAppPaymentReminderDelivery(queued, existingOutboxItem = null) {
  if (!queued || typeof queued !== 'object') return { status: 'error', sent: false, reason: 'invalid-queue-result' };
  if (queued.duplicate === true) {
    if (!existingOutboxItem || typeof existingOutboxItem !== 'object') return { status: 'error', sent: false, reason: 'duplicate-outbox-record-missing' };
    const existingStatus = String(existingOutboxItem.status || '').trim().toLowerCase();
    if (['sent', 'delivered', 'read'].includes(existingStatus)) return { status: 'already-sent', sent: true, reason: null };
    if (existingStatus === 'dead-letter') return { status: 'dead-letter', sent: false, reason: existingOutboxItem.lastError || 'WhatsApp message is in dead-letter.' };
    if (existingStatus === 'retry') return { status: 'retry-pending', sent: false, reason: existingOutboxItem.lastError || 'WhatsApp message is waiting for retry.' };
    if (['queued', 'processing'].includes(existingStatus)) return { status: 'already-queued', sent: false, reason: null };
    return { status: 'error', sent: false, reason: 'unexpected-outbox-status:' + (existingStatus || 'missing') };
  }
  if (queued.skipped === true) return { status: 'skipped', sent: false, reason: queued.reason || 'WhatsApp message was skipped.' };
  if (queued.sent === true) return { status: 'sent', sent: true, reason: null };
  return { status: 'retry-pending', sent: false, reason: queued.error || 'WhatsApp message is not yet sent.' };
}
