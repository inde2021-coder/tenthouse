import test from 'node:test';
import assert from 'node:assert/strict';
import { detectAgentIntent, extractAgentSearchTerm, runAgentAction, summarizeBooking } from './agent-workflows.js';

test('routes Hindi and English requests to the correct free workflow agent', () => {
  assert.deepEqual(detectAgentIntent('स्टॉक में कितने बर्तन हैं'), { agent: 'stock', action: 'stock-summary' });
  assert.deepEqual(detectAgentIntent('stock'), { agent: 'stock', action: 'stock-summary' });
  assert.deepEqual(detectAgentIntent('बकाया पेमेंट बताओ'), { agent: 'billing', action: 'due-summary' });
  assert.deepEqual(detectAgentIntent('WhatsApp queue status'), { agent: 'whatsapp', action: 'whatsapp-queue-summary' });
  assert.deepEqual(detectAgentIntent('booking summary'), { agent: 'booking', action: 'booking-summary' });
});

test('removes command words but preserves the actual search term', () => {
  assert.equal(extractAgentSearchTerm('stock search spoon'), 'spoon');
  assert.equal(extractAgentSearchTerm('बुकिंग खोजो 123456'), '123456');
});

test('booking summaries never expose a full mobile number', () => {
  const summary = summarizeBooking({
    id: 'B-100', customerName: 'Test Customer', mobile: '9876543210',
    status: 'pending', totalAmount: 1000, totalPaid: 250, dueAmount: 750,
    items: [{ name: 'Plate' }]
  });
  assert.equal(summary.mobileLast4, '3210');
  assert.equal(summary.due, 750);
  assert.equal('mobile' in summary, false);
});

test('stock agent returns available quantity without mutating source rows', () => {
  const row = { name: 'Steel Spoon', quantity: 100, reservedQty: 25 };
  const result = runAgentAction({ action: 'stock-search', query: 'stock search spoon', data: { stock: [row] } });
  assert.equal(result.count, 1);
  assert.equal(result.items[0].available, 75);
  assert.equal(row.quantity, 100);
});

test('billing agent totals only positive outstanding dues', () => {
  const result = runAgentAction({
    action: 'due-summary',
    data: { bookings: [{ id: 'A', dueAmount: 500 }, { id: 'B', dueAmount: 0 }, { id: 'C', dueAmount: -5 }] }
  });
  assert.equal(result.count, 1);
  assert.equal(result.totalDue, 500);
});
