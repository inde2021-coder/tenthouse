import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStockItemMutation, checkStockReservationAvailability, getUndispatchedReservationItems } from './stock-write.js';

const existing = {
  id: 'stock-1', barcode: 'ITM-1', name: 'Steel Plate', nameEn: 'Steel Plate',
  qty: 40, setRent: 10, singleRent: 2, quality: 'अच्छा', vendorNote: 'keep'
};

test('updates one stock row and preserves unrelated metadata', () => {
  const result = applyStockItemMutation([existing], {
    action: 'update', identity: { type: 'barcode', value: 'ITM-1' },
    expectedItem: existing,
    item: { name: 'Steel Plate', nameEn: 'Steel Plate', qty: 35, setRent: 12, singleRent: 3 }
  }, '2026-12-08T12:00:00.000Z');
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.item.qty, 35);
  assert.equal(result.item.vendorNote, 'keep');
  assert.equal(result.item.barcode, 'ITM-1');
});

test('rejects a stale stock edit instead of overwriting a newer quantity', () => {
  const latest = { ...existing, qty: 28, updatedAt: '2026-12-08T11:59:00.000Z' };
  const result = applyStockItemMutation([latest], {
    action: 'update', identity: { type: 'barcode', value: 'ITM-1' },
    expectedItem: existing,
    item: { ...existing, qty: 35 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_record');
  assert.equal(latest.qty, 28);
});

test('rejects duplicate item names during concurrent creates', () => {
  const result = applyStockItemMutation([existing], {
    action: 'create',
    item: { name: ' steel plate ', nameEn: ' steel plate ', barcode: 'ITM-2', qty: 5 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'duplicate_name');
});

test('creates new stock item with server timestamps', () => {
  const result = applyStockItemMutation([], {
    action: 'create',
    item: { name: 'Steel Glass', nameEn: 'Steel Glass', barcode: 'ITM-2', qty: 12 }
  }, '2026-12-08T12:00:00.000Z');
  assert.equal(result.ok, true);
  assert.equal(result.item.createdAt, '2026-12-08T12:00:00.000Z');
  assert.equal(result.item.updatedAt, '2026-12-08T12:00:00.000Z');
});

test('allows bookings when date ranges do not overlap', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Steel Plate', qty: 40 }],
    [{ bookingId: 'old', status: 'Confirmed', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 35 }] }],
    { id: 'new', date: '2026-12-13', returnDate: '2026-12-14', items: [{ name: 'Steel Plate', qty: 20 }] }
  );
  assert.equal(result.ok, true);
});

test('blocks overlapping bookings that exceed owned stock', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Steel Plate', qty: 40 }],
    [{ bookingId: 'old', status: 'Dispatched', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 30 }] }],
    { id: 'new', date: '2026-12-11', returnDate: '2026-12-13', items: [{ name: 'Steel Plate', qty: 15 }] }
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stock_unavailable');
  assert.equal(result.conflicts[0].available, 10);
});

test('does not count third-party items against owned stock', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Steel Plate', qty: 5 }],
    [],
    { id: 'new', date: '2026-12-11', returnDate: '2026-12-13', items: [{ name: 'Steel Plate', qty: 100, source: 'third-party' }] }
  );
  assert.equal(result.ok, true);
});

test('reservation subtracts only undispatched quantities after dispatch has reduced on-hand stock', () => {
  const remaining = getUndispatchedReservationItems({
    items: [{ name: 'Steel Plate', qty: 30, source: 'admin' }, { name: 'Vendor Chair', qty: 10, source: 'third-party' }],
    dispatchEntries: [
      { itemIndex: 0, itemName: 'Steel Plate', qty: 20, source: 'admin' },
      { itemIndex: 1, itemName: 'Vendor Chair', qty: 10, source: 'third-party' }
    ]
  });
  assert.deepEqual(remaining, [{ name: 'Steel Plate', qty: 10, source: 'admin' }]);
});

test('fully dispatched booking no longer reserves quantities a second time', () => {
  const remaining = getUndispatchedReservationItems({
    items: [{ name: 'Steel Plate', qty: 30 }],
    dispatchEntries: [{ itemIndex: 0, itemName: 'Steel Plate', qty: 30, source: 'admin' }]
  });
  assert.deepEqual(remaining, []);
});

test('prevents reducing stock below confirmed overlapping reservations', () => {
  const reservations = [
    { bookingId: 'b1', status: 'Confirmed', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 25 }] },
    { bookingId: 'b2', status: 'Dispatched', date: '2026-12-11', returnDate: '2026-12-13', items: [{ name: 'Steel Plate', qty: 10 }] }
  ];
  const result = checkStockCapacityAgainstReservations([{ name: 'Steel Plate', qty: 30 }], reservations);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'reserved_stock');
  assert.equal(result.conflicts[0].requested, 25);
});

test('allows stock quantity changes that still cover every overlapping reservation', () => {
  const reservations = [
    { bookingId: 'b1', status: 'Confirmed', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 20 }] },
    { bookingId: 'b2', status: 'Confirmed', date: '2026-12-13', returnDate: '2026-12-14', items: [{ name: 'Steel Plate', qty: 15 }] }
  ];
  const result = checkStockCapacityAgainstReservations([{ name: 'Steel Plate', qty: 25 }], reservations);
  assert.equal(result.ok, true);
});
