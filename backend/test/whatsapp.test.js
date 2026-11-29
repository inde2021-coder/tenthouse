import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppBookingMessage, whatsappMenuPayload } from '../src/whatsapp.js';

test('parses explicit Hindi/English booking details without inventing values', () => {
  const result = parseWhatsAppBookingMessage(
    'शादी date 15-12-2026, guests: 250, address: Civil Lines Jabalpur, item: कुर्सी, qty: 100',
    { contactName: 'Ramesh' }
  );
  assert.equal(result.fields.name, 'Ramesh');
  assert.equal(result.fields.eventType, 'Wedding');
  assert.equal(result.fields.date, '2026-12-15');
  assert.equal(result.fields.guestCount, 250);
  assert.equal(result.fields.quantity, 100);
  assert.equal(result.readyForAdminReview, true);
});

test('does not mark incomplete or invalid dates ready for admin review', () => {
  const result = parseWhatsAppBookingMessage('wedding 31-02-2026');
  assert.equal(result.fields.date, null);
  assert.equal(result.readyForAdminReview, false);
  assert.ok(result.missing.includes('event address'));
  assert.ok(result.missing.includes('item quantity'));
});

test('accepts only known WhatsApp menu payloads', () => {
  assert.equal(whatsappMenuPayload('WA_BOOK'), 'WA_BOOK');
  assert.equal(whatsappMenuPayload('WA_TRACK'), 'WA_TRACK');
  assert.equal(whatsappMenuPayload('WA_ADMIN'), '');
});
