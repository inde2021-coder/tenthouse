import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStockItemMutation } from './stock-write.js';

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
