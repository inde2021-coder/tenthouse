import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppBookingMessage, whatsappMenuPayload, extractBearerToken, shouldAdvanceWhatsAppDeliveryStatus } from '../src/whatsapp.js';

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


test('WhatsApp delivery receipts advance monotonically and duplicate/late events do not downgrade status', () => {
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('sent', 'delivered'), true);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('delivered', 'read'), true);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('read', 'delivered'), false);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('delivered', 'sent'), false);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('sent', 'sent'), false);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('retry', 'failed'), true);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('delivered', 'failed'), false);
  assert.equal(shouldAdvanceWhatsAppDeliveryStatus('read', 'failed'), false);
});
