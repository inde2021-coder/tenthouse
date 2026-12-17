import { readFileSync } from 'node:fs';
/** DEVELOPER NOTE (हिंदी): WhatsApp helper/parser tests; valid/invalid dates, conservative extraction, delivery statuses और provider error normalization cover करें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppBookingMessage, whatsappMenuPayload, extractBearerToken, applyWhatsAppDeliveryStatus, buildWhatsAppProviderError, isWhatsAppProviderAccessBlocked, buildWhatsAppTemplateComponents } from '../src/whatsapp.js';

test('parses complete Hindi/English booking details without inventing values', () => {
  const result = parseWhatsAppBookingMessage(
    'शादी date 15-12-2026 return date 16-12-2026 guests: 250 address: Civil Lines Jabalpur, item: Plastic Chair, qty: 100',
    { contactName: 'Ramesh', contactPhone: '919876543210' }
  );
  assert.equal(result.fields.name, 'Ramesh');
  assert.equal(result.fields.mob, '919876543210');
  assert.equal(result.fields.eventType, 'Wedding');
  assert.equal(result.fields.date, '2026-12-15');
  assert.equal(result.fields.returnDate, '2026-12-16');
  assert.equal(result.fields.guestCount, 250);
  assert.equal(result.fields.address, 'Civil Lines Jabalpur');
  assert.equal(result.fields.itemText, 'Plastic Chair');
  assert.equal(result.fields.quantity, 100);
  assert.equal(result.readyForAdminReview, true);
});

test('does not mark incomplete or invalid dates ready for admin review', () => {
  const result = parseWhatsAppBookingMessage('wedding 31-02-2026');
  assert.equal(result.fields.date, null);
  assert.equal(result.readyForAdminReview, false);
  assert.ok(result.missing.includes('event address'));
  assert.ok(result.missing.includes('return date (DD-MM-YYYY)'));
  assert.ok(result.missing.some(value => value.startsWith('items with quantities')));
});

test('parses multiple stock items with independent quantities', () => {
  const result = parseWhatsAppBookingMessage(
    'wedding date 20-12-2026 return date 21-12-2026 guests 300 address: Vijay Nagar Jabalpur; items: Plastic Chair x 120 | Round Table x 12',
    { contactName: 'Amit', contactPhone: '919812345678' }
  );
  assert.equal(result.readyForAdminReview, true);
  assert.deepEqual(result.fields.items, [
    { name: 'Plastic Chair', qty: 120 },
    { name: 'Round Table', qty: 12 }
  ]);
});

test('accepts an explicit customer name when WhatsApp profile name is absent', () => {
  const result = parseWhatsAppBookingMessage(
    'नाम: रमेश, शादी date 22-12-2026 return date 23-12-2026 guests 120 address: Napier Town Jabalpur; items: Plastic Chair x 80',
    { contactPhone: '919812345678' }
  );
  assert.equal(result.fields.name, 'रमेश');
  assert.equal(result.readyForAdminReview, true);
});

test('accepts only known WhatsApp menu payloads', () => {
  assert.equal(whatsappMenuPayload('WA_BOOK'), 'WA_BOOK');
  assert.equal(whatsappMenuPayload('WA_TRACK'), 'WA_TRACK');
  assert.equal(whatsappMenuPayload('WA_CONFIRM'), 'WA_CONFIRM');
  assert.equal(whatsappMenuPayload('WA_ADMIN'), '');
});

test('extracts bearer tokens safely for both cron authentication paths', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('bearer   abc123'), 'abc123');
  assert.equal(extractBearerToken('BEARER\\tabc123'), '');
  assert.equal(extractBearerToken('Basic abc123'), '');
  assert.equal(extractBearerToken('Bearer '), '');
  assert.equal(extractBearerToken('Bearer abc123 extra'), '');
  assert.equal(extractBearerToken(''), '');
});


test('WhatsApp delivery receipts never move status backwards', () => {
  const sent = { id: 'outbox-1', providerMessageId: 'wamid.1', status: 'sent', attempts: 0 };
  const delivered = applyWhatsAppDeliveryStatus(sent, { id: 'wamid.1', status: 'delivered', timestamp: '2026-12-08T10:00:00.000Z' });
  assert.equal(delivered.changed, true);
  assert.equal(delivered.item.status, 'delivered');
  const delayedSent = applyWhatsAppDeliveryStatus(delivered.item, { id: 'wamid.1', status: 'sent', timestamp: '2026-12-08T09:59:00.000Z' });
  assert.equal(delayedSent.changed, false);
  assert.equal(delayedSent.item.status, 'delivered');
});

test('late failed receipt cannot downgrade delivered or read messages', () => {
  const current = { providerMessageId: 'wamid.2', status: 'read', attempts: 2 };
  const result = applyWhatsAppDeliveryStatus(current, { id: 'wamid.2', status: 'failed', timestamp: '2026-12-08T10:00:00.000Z', errors: [{ code: 131000, title: 'late failure' }] });
  assert.equal(result.changed, false);
  assert.equal(result.item.status, 'read');
  assert.equal(result.item.attempts, 2);
});

test('duplicate failed receipts increment retry attempts only once', () => {
  const current = { providerMessageId: 'wamid.3', status: 'sent', attempts: 0 };
  const receipt = { id: 'wamid.3', status: 'failed', timestamp: '2026-12-08T10:00:00.000Z', errors: [{ code: 131047, title: 'outside window' }] };
  const first = applyWhatsAppDeliveryStatus(current, receipt, '2026-12-08T10:01:00.000Z');
  assert.equal(first.changed, true);
  assert.equal(first.item.status, 'retry');
  assert.equal(first.item.attempts, 1);
  assert.match(first.item.lastError, /outside window/);
  const duplicate = applyWhatsAppDeliveryStatus(first.item, receipt, '2026-12-08T10:02:00.000Z');
  assert.equal(duplicate.changed, false);
  assert.equal(duplicate.item.attempts, 1);
});


test('late sent receipt cannot override a failed receipt for the same provider message', () => {
  const current = { providerMessageId: 'wamid.4', status: 'sent', attempts: 0 };
  const failed = applyWhatsAppDeliveryStatus(current, {
    id: 'wamid.4', status: 'failed', timestamp: '2026-12-08T10:02:00.000Z',
    errors: [{ code: 131047, title: 'outside window' }]
  }, '2026-12-08T10:03:00.000Z');
  const lateSent = applyWhatsAppDeliveryStatus(failed.item, {
    id: 'wamid.4', status: 'sent', timestamp: '2026-12-08T10:01:00.000Z'
  }, '2026-12-08T10:04:00.000Z');
  assert.equal(lateSent.changed, false);
  assert.equal(lateSent.item.status, 'retry');
  assert.equal(lateSent.item.attempts, 1);
});


test('Meta WhatsApp provider errors preserve code, subcode, type and trace diagnostics', () => {
  const error = buildWhatsAppProviderError({ error: {
    message: 'Invalid parameter', code: 100, error_subcode: 2388043,
    type: 'OAuthException', fbtrace_id: 'ABC123'
  } }, 400);
  assert.equal(error.message, 'Invalid parameter | code=100 | subcode=2388043 | type=OAuthException | trace=ABC123');
});

test('Meta WhatsApp provider error formatter has a useful fallback and caps output', () => {
  assert.equal(buildWhatsAppProviderError({}, 503).message, 'WhatsApp provider returned HTTP 503');
  const error = buildWhatsAppProviderError({ error: { message: 'x'.repeat(600) } }, 400);
  assert.equal(error.message.length, 500);
});


test('normalizes Indian WhatsApp numbers and rejects malformed recipients', async () => {
  const { normalizeWhatsAppPhone } = await import('../src/whatsapp.js');
  assert.equal(normalizeWhatsAppPhone('9876543210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('09876543210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('00919876543210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('12345'), '');
  assert.equal(normalizeWhatsAppPhone(''), '');
});

test('automatic WhatsApp payment reminders repeat every 30 days after return only', async () => {
  const { getWhatsAppPaymentReminderStage } = await import('../src/whatsapp-reminders.js');
  const booking = { status:'Confirmed', date:'2026-12-20', returnDate:'2026-12-21' };
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2026-12-24'), null);
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2027-01-20'), 'after-return-30d');
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2027-02-19'), 'after-return-60d');
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2027-03-21'), 'after-return-90d');
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2027-01-19'), null);
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2027-01-21'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ ...booking, status:'Pending Approval' }, '2027-01-20'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ ...booking, returnDate:'2026-02-30' }, '2027-01-20'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ status:'Confirmed', date:'2026-12-20' }, '2027-01-20'), null);
});


test('Meta API access blocked subcode is classified as permanent until Admin retry', () => {
  assert.equal(isWhatsAppProviderAccessBlocked(new Error('API access blocked. | code=200 | subcode=5258005 | type=OAuthException')), true);
  assert.equal(isWhatsAppProviderAccessBlocked(new Error('Permission denied | code=200 | subcode=10')), false);
  assert.equal(isWhatsAppProviderAccessBlocked(new Error('Temporary service unavailable')), false);
});

test('builds exact Meta DOCUMENT-header template payload and body parameters', () => {
  assert.deepEqual(buildWhatsAppTemplateComponents(['Booking 21','2026-12-17'], {mediaId:'MEDIA-123',filename:'invoice.pdf'}), [
    {type:'header',parameters:[{type:'document',document:{id:'MEDIA-123',filename:'invoice.pdf'}}]},
    {type:'body',parameters:[{type:'text',text:'Booking 21'},{type:'text',text:'2026-12-17'}]}
  ]);
});

test('builds body-only template payload when no document header is requested', () => {
  assert.deepEqual(buildWhatsAppTemplateComponents(['Ramesh']), [
    {type:'body',parameters:[{type:'text',text:'Ramesh'}]}
  ]);
  assert.deepEqual(buildWhatsAppTemplateComponents([], null), []);
});


test('manual outbox retry audit records terminal provider blocks as dead-letter, not retry', () => {
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const routeStart = server.indexOf("app.post('/api/whatsapp/outbox/:id/retry'");
  const routeEnd = server.indexOf("app.get('/api/whatsapp/inbox'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = server.slice(routeStart, routeEnd);
  assert.match(route, /after:\{status:result\.sent\?'sent':result\.terminal\?'dead-letter':result\.skipped\?'skipped':'retry'\}/);
});
