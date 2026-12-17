/** DEVELOPER NOTE (हिंदी): Scheduled WhatsApp payment reminder windows.
 * Cron हर पाँच मिनट चलता है, इसलिए केवल तय business-date windows में stage लौटाएँ।
 * Outbox idempotency key duplicate संदेश रोकती है; यहाँ कोई customer balance अनुमानित न करें।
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

export function getWhatsAppPaymentReminderStage(booking, todayValue) {
  if (!booking || typeof booking !== 'object') return null;
  const status = String(booking.status || '').trim().toLowerCase();
  if (['pending approval', 'rejected', 'cancelled', 'canceled'].includes(status)) return null;
  const today = parseIsoDay(todayValue);
  const eventDate = parseIsoDay(booking.date);
  const returnDate = parseIsoDay(booking.returnDate || booking.date);
  if (!today || !eventDate || !returnDate || returnDate < eventDate) return null;
  if (dayDifference(eventDate, today) === 3) return 'before-event-3d';
  if (dayDifference(today, returnDate) === 1) return 'after-return-1d';
  return null;
}
