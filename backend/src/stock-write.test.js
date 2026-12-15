/** DEVELOPER NOTE (हिंदी): Stock-write module के focused tests। Nested undefined cleanup, normalization और mutation invariants बदलें तो matching test cases update करें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStockItemMutation, applyStockItemDelete, checkStockReservationAvailability, getUndispatchedReservationItems, removeUndefinedValues, stockMutationNeedsReservationCheck } from './stock-write.js';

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

test('updates legacy object-map stock rows using the same synthetic id and name as the browser', () => {
  const legacy = { 'legacy-key-1': { nameEn: 'Steel Plate', qty: 40, setRent: 10, singleRent: 2, barcode: 'ITM-LEGACY' } };
  const browserSnapshot = { id: 'legacy-key-1', name: 'Steel Plate', nameEn: 'Steel Plate', qty: 40, setRent: 10, singleRent: 2, barcode: 'ITM-LEGACY' };
  const result = applyStockItemMutation(legacy, {
    action: 'update', identity: { type: 'barcode', value: 'ITM-LEGACY' },
    expectedItem: browserSnapshot,
    item: { ...browserSnapshot, setRent: 18, singleRent: 4 }
  });
  assert.equal(result.ok, true);
  assert.equal(result.item.setRent, 18);
  assert.equal(result.item.singleRent, 4);
  assert.equal(result.item.id, 'legacy-key-1');
});

test('deletes a legacy object-map stock row with exact snapshot and returns the updated list', () => {
  const legacy = {
    'legacy-key-1': { nameEn: 'Steel Plate', qty: 40, setRent: 10, singleRent: 2, barcode: 'ITM-LEGACY' },
    'legacy-key-2': { name: 'Steel Glass', qty: 20, barcode: 'ITM-GLASS' }
  };
  const browserSnapshot = { id: 'legacy-key-1', name: 'Steel Plate', nameEn: 'Steel Plate', qty: 40, setRent: 10, singleRent: 2, barcode: 'ITM-LEGACY' };
  const result = applyStockItemDelete(legacy, {
    identity: { type: 'barcode', value: 'ITM-LEGACY' }, expectedItem: browserSnapshot
  });
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].barcode, 'ITM-GLASS');
});

test('rejects deletion when the stock row changed after the user opened it', () => {
  const latest = [{ ...existing, qty: 25 }];
  const result = applyStockItemDelete(latest, {
    identity: { type: 'barcode', value: 'ITM-1' }, expectedItem: existing
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_record');
  assert.equal(latest[0].qty, 25);
});

test('updates rental rates when unrelated stock fields changed concurrently', () => {
  const latest = { ...existing, qty: 27, updatedAt: '2026-12-08T12:01:00.000Z' };
  const result = applyStockItemMutation([latest], {
    action: 'update', identity: { type: 'barcode', value: 'ITM-1' },
    expectedItem: existing,
    changedFields: ['setRent','singleRent','missingCharge','missingUnitPrice'],
    item: { ...existing, setRent: 18, singleRent: 5, missingCharge: 75, missingUnitPrice: 75 }
  }, '2026-12-08T12:02:00.000Z');
  assert.equal(result.ok, true);
  assert.equal(result.item.setRent, 18);
  assert.equal(result.item.singleRent, 5);
  assert.equal(result.item.missingCharge, 75);
  assert.equal(result.item.qty, 27);
});

test('rejects a price edit if that same price changed after the form was opened', () => {
  const latest = { ...existing, setRent: 16 };
  const result = applyStockItemMutation([latest], {
    action: 'update', identity: { type: 'barcode', value: 'ITM-1' },
    expectedItem: existing,
    changedFields: ['setRent'],
    item: { ...existing, setRent: 18 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_fields');
  assert.equal(latest.setRent, 16);
});


test('accepts blank or four-digit internal item codes and rejects malformed values', () => {
  for (const itemCode of ['', '0001']) {
    const result = applyStockItemMutation([], {
      action: 'create',
      item: { name: 'Steel Bowl', nameEn: 'Steel Bowl', barcode: 'ITM-' + itemCode, itemCode, qty: 1 }
    });
    assert.equal(result.ok, true);
  }
  for (const itemCode of ['1', '123', '12345', 'AB12', 1234, null]) {
    const result = applyStockItemMutation([], {
      action: 'create',
      item: { name: 'Steel Bowl', nameEn: 'Steel Bowl', barcode: 'ITM-BAD', itemCode, qty: 1 }
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid_item_code');
  }
});


test('removes undefined fields recursively before Firebase stock transactions', () => {
  const cleaned = removeUndefinedValues([
    { id: undefined, name: 'Steel Plate', nested: { keep: 1, omit: undefined } },
    { id: 'stock-2', tags: ['a', undefined, 'b'] }
  ]);
  assert.deepEqual(cleaned, [
    { name: 'Steel Plate', nested: { keep: 1 } },
    { id: 'stock-2', tags: ['a', null, 'b'] }
  ]);
});


test('skips booking reservation scans for rental-rate-only stock edits', () => {
  assert.equal(stockMutationNeedsReservationCheck({ action: 'update', changedFields: ['setRent','singleRent'] }), false);
  assert.equal(stockMutationNeedsReservationCheck({ action: 'update', changedFields: ['missingCharge','quality'] }), false);
});

test('keeps reservation checks for stock quantity/name changes, creates and legacy clients', () => {
  assert.equal(stockMutationNeedsReservationCheck({ action: 'update', changedFields: ['qty'] }), true);
  assert.equal(stockMutationNeedsReservationCheck({ action: 'update', changedFields: ['name'] }), true);
  assert.equal(stockMutationNeedsReservationCheck({ action: 'create' }), true);
  assert.equal(stockMutationNeedsReservationCheck({ action: 'update' }), true);
});
