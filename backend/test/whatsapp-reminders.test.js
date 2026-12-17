import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getWhatsAppPaymentReminderStage, getWhatsAppPaymentReminderDelivery } from '../src/whatsapp-reminders.js';

test('starts payment reminders exactly 30 days after the recorded return date', () => {
  const booking = { id: 'b-1', status: 'confirmed', date: '2026-01-01', returnDate: '2026-01-01' };
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2026-01-30'), null);
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2026-01-31'), 'after-return-30d');
  assert.equal(getWhatsAppPaymentReminderStage(booking, '2026-03-02'), 'after-return-60d');
});

test('does not send a reminder before return or on non-30-day intervals', () => {
  const booking = { id: 'b-2', status: 'confirmed', date: '2025-12-01', returnDate: '2026-01-01' };
  for (const day of ['2025-12-31', '2026-01-01', '2026-01-02', '2026-01-29', '2026-02-01', '2026-03-01']) {
    assert.equal(getWhatsAppPaymentReminderStage(booking, day), null, day);
  }
});

test('never substitutes the event date when return date is absent or invalid', () => {
  assert.equal(getWhatsAppPaymentReminderStage({ id: 'b-3', date: '2025-01-01' }, '2026-01-01'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ id: 'b-4', date: '2025-01-01', returnDate: '2026-02-30' }, '2026-04-01'), null);
});

test('does not remind bookings pending approval, rejected, or cancelled', () => {
  for (const status of ['pending approval', 'rejected', 'cancelled', 'canceled']) {
    assert.equal(
      getWhatsAppPaymentReminderStage({ id: 'b-5', status, returnDate: '2026-01-01' }, '2026-01-31'),
      null,
      status
    );
  }
});

test('rejects malformed dates and missing booking data', () => {
  assert.equal(getWhatsAppPaymentReminderStage(null, '2026-01-31'), null);
  assert.equal(getWhatsAppPaymentReminderStage({}, '2026-01-31'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ id: 'b-6', returnDate: '01-01-2026' }, '2026-01-31'), null);
  assert.equal(getWhatsAppPaymentReminderStage({ id: 'b-7', returnDate: '2026-01-01' }, '31-01-2026'), null);
});


test('duplicate reminder idempotency reports the actual existing outbox state', () => {
  assert.deepEqual(
    getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-1' }, { status: 'sent' }),
    { status: 'already-sent', sent: true, reason: null }
  );
  assert.deepEqual(
    getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-2' }, { status: 'dead-letter', lastError: 'API access blocked' }),
    { status: 'dead-letter', sent: false, reason: 'API access blocked' }
  );
  assert.deepEqual(
    getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-3' }, { status: 'retry', lastError: 'temporary failure' }),
    { status: 'retry-pending', sent: false, reason: 'temporary failure' }
  );
  assert.deepEqual(
    getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-4' }, { status: 'processing' }),
    { status: 'already-queued', sent: false, reason: null }
  );
});

test('duplicate reminder with a missing or unknown outbox record is not reported as successful', () => {
  assert.equal(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'missing' }).status, 'error');
  assert.equal(getWhatsAppPaymentReminderDelivery({ duplicate: true }, { status: 'unknown' }).status, 'error');
});

test('new reminder queue outcomes distinguish sent, skipped and retry-pending', () => {
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ sent: true }), { status: 'sent', sent: true, reason: null });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ skipped: true, reason: 'template-not-configured' }), { status: 'skipped', sent: false, reason: 'template-not-configured' });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ sent: false, error: 'Meta unavailable' }), { status: 'retry-pending', sent: false, reason: 'Meta unavailable' });
});


test('reminder sweep reads the existing outbox record before classifying a duplicate', () => {
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /queued\.duplicate === true[\s\S]{0,180}storeGet\('erpData\/whatsappOutbox\/' \+ queued\.id\)/);
  assert.match(server, /getWhatsAppPaymentReminderDelivery\(queued, existingOutboxItem\)/);
});
