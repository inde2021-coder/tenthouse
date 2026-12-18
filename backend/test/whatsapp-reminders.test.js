import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getWhatsAppPaymentReminderStages, getWhatsAppPaymentReminderDelivery } from '../src/whatsapp-reminders.js';

test('sends a payment reminder three days before the event only after actual dispatch', () => {
  const notTaken = { id: 'b-1', status: 'confirmed', confirmedAt: '2026-12-01T10:00:00.000Z', date: '2026-12-20', returnDate: '2026-12-21', dispatchEntries: [] };
  const taken = { ...notTaken, dispatchEntries: [{ itemIndex: 0, qty: 2, date: '2026-12-17' }] };
  assert.deepEqual(getWhatsAppPaymentReminderStages(notTaken, '2026-12-17'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(taken, '2026-12-17'), ['before-event-3d']);
  assert.deepEqual(getWhatsAppPaymentReminderStages(taken, '2026-12-16'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(taken, '2026-12-18'), []);
});
test('does not send a reminder on the day after return', () => {
  const booking = { id: 'b-2', status: 'confirmed', confirmedAt: '2026-12-01T10:00:00.000Z', date: '2026-12-10', returnDate: '2026-12-16', dispatchEntries: [{ qty: 1 }] };
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-12-17'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-12-16'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-12-18'), []);
});
test('continues reminders every 30 days after return, without a next-day reminder', () => {
  const booking = { id: 'b-3', status: 'Returned', confirmedAt: '2025-12-01T10:00:00.000Z', date: '2026-01-01', returnDate: '2026-01-01', dispatchEntries: [{ qty: 1 }], returnEntries: [{ mode: 'FINAL', date: '2026-01-01', items: [{ itemIndex: 0, qty: 1 }] }], actualReturnDate: '2026-01-01', lastReturnDate: '2026-01-01', fullyReturnedAt: '2026-01-01' };
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-01-02'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-01-31'), ['after-return-30d']);
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-03-02'), ['after-return-60d']);
  assert.deepEqual(getWhatsAppPaymentReminderStages(booking, '2026-03-03'), []);
});
test('does not substitute event date when return date is absent or invalid', () => {
  assert.deepEqual(getWhatsAppPaymentReminderStages({ id: 'b-4', date: '2025-01-01' }, '2026-01-01'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ id: 'b-5', date: '2025-01-01', returnDate: '2026-02-30' }, '2026-04-01'), []);
});
test('does not remind bookings awaiting approval, rejected, or cancelled', () => {
  for (const status of ['pending approval', 'pending-confirmation', 'rejected', 'cancelled', 'canceled']) {
    assert.deepEqual(getWhatsAppPaymentReminderStages({ id: 'b-6', status, date: '2026-12-20', returnDate: '2026-12-16' }, '2026-12-17'), [], status);
  }
});
test('rejects malformed dates and missing booking data', () => {
  assert.deepEqual(getWhatsAppPaymentReminderStages(null, '2026-01-31'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({}, '2026-01-31'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ id: 'b-7', date: '01-01-2026', returnDate: '2026-01-01' }, '2026-01-02'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ id: 'b-8', date: '2026-01-01', returnDate: '2026-01-01' }, '31-01-2026'), []);
});
test('duplicate reminder idempotency reports the actual existing outbox state', () => {
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-1' }, { status: 'sent' }), { status: 'already-sent', sent: true, reason: null });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-2' }, { status: 'dead-letter', lastError: 'API access blocked' }), { status: 'dead-letter', sent: false, reason: 'API access blocked' });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-3' }, { status: 'retry', lastError: 'temporary failure' }), { status: 'retry-pending', sent: false, reason: 'temporary failure' });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'outbox-4' }, { status: 'processing' }), { status: 'already-queued', sent: false, reason: null });
});
test('duplicate reminder with missing or unknown outbox record is not reported as successful', () => {
  assert.equal(getWhatsAppPaymentReminderDelivery({ duplicate: true, id: 'missing' }).status, 'error');
  assert.equal(getWhatsAppPaymentReminderDelivery({ duplicate: true }, { status: 'unknown' }).status, 'error');
});
test('new reminder queue outcomes distinguish sent, skipped and retry-pending', () => {
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ sent: true }), { status: 'sent', sent: true, reason: null });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ skipped: true, reason: 'template-not-configured' }), { status: 'skipped', sent: false, reason: 'template-not-configured' });
  assert.deepEqual(getWhatsAppPaymentReminderDelivery({ sent: false, error: 'Meta unavailable' }), { status: 'retry-pending', sent: false, reason: 'Meta unavailable' });
});
test('reminder sweep queues every due stage with a durable stage-specific idempotency key', () => {
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /getWhatsAppPaymentReminderStages\(booking, today\)/);
  assert.match(server, /for \(const stage of stages\)/);
  assert.match(server, /automatic-payment-reminder-' \+ stage/);
  assert.match(server, /getWhatsAppPaymentReminderDelivery\(queued, existingOutboxItem\)/);
});

test('requires explicit Admin approval evidence before any automatic reminder', () => {
  const base = { id:'approved-1', status:'Confirmed', confirmedAt:'2026-12-01T10:00:00.000Z', date:'2026-12-20', returnDate:'2026-12-21', dispatchEntries:[{qty:1,date:'2026-12-17'}] };
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, confirmedAt:undefined }, '2026-12-17'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, status:'Pending' }, '2026-12-17'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages(base, '2026-12-17'), ['before-event-3d']);
});
test('starts 30-day reminders only from one authoritative FINAL return date', () => {
  const base = {
    id:'final-1', status:'Returned', confirmedAt:'2026-12-01T10:00:00.000Z',
    date:'2026-01-01', returnDate:'2026-01-05',
    dispatchEntries:[{qty:2,date:'2026-01-01'}],
    returnEntries:[{mode:'FINAL',date:'2026-01-10',items:[{itemIndex:0,qty:2}]}],
    actualReturnDate:'2026-01-10', lastReturnDate:'2026-01-10', fullyReturnedAt:'2026-01-10'
  };
  assert.deepEqual(getWhatsAppPaymentReminderStages(base, '2026-02-09'), ['after-return-30d']);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, actualReturnDate:'2026-01-09' }, '2026-02-09'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, returnEntries:[{mode:'PARTIAL',date:'2026-01-10',items:[{itemIndex:0,qty:2}]}] }, '2026-02-09'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, returnEntries:[...base.returnEntries,{mode:'PARTIAL',date:'2026-01-11',items:[]}] }, '2026-02-09'), []);
  assert.deepEqual(getWhatsAppPaymentReminderStages({ ...base, returnEntries:[...base.returnEntries,{mode:'MISSING_RECOVERY',date:'2026-01-20',items:[]}] }, '2026-02-09'), ['after-return-30d']);
});
