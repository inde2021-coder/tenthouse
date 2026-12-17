/** DEVELOPER NOTE (हिंदी): Return date के बाद हर 30 दिन पर बकाया WhatsApp reminder.
 * Cron हर पाँच मिनट चलता है; प्रत्येक 30-दिन की due-date पर अलग idempotency stage
 * duplicate संदेश रोकती है। कार्यक्रम से पहले/वापसी के अगले दिन कोई reminder नहीं।
 */
function parseIsoDay(value) {
  const text = String(value || '');
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(text)) return null;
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
  // Reminders begin only after the recorded return date; do not fall back to event date.
  const returnDate = parseIsoDay(booking.returnDate);
  if (!today || !returnDate) return null;
  const daysAfterReturn = dayDifference(today, returnDate);
  if (daysAfterReturn < 30 || daysAfterReturn % 30 !== 0) return null;
  return 'after-return-' + daysAfterReturn + 'd';
}
