/** DEVELOPER NOTE (हिंदी): Stock mutation/normalization integration-focused tests; Firebase write payload और legacy row compatibility के cases रखें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStockItemMutation } from '../src/stock-write.js';

const original = {
  id: 'chair-1', barcode: 'ITM-CHAIR', name: 'Chair', nameEn: 'Chair', nameHi: 'कुर्सी',
  itemCode: '0001', qty: 10, setRent: 20, singleRent: 5, missingCharge: 100,
  missingUnitPrice: 100, quality: 'अच्छा', qualityOptions: ['अच्छा','सामान्य','मरम्मत योग्य','खराब']
};

test('rent and missing-charge edits persist through allowlisted stock fields', () => {
  const item = { ...original, setRent: 22, singleRent: 6, missingCharge: 110, missingUnitPrice: 110 };
  const changedFields = ['setRent','singleRent','missingCharge','missingUnitPrice'];
  const result = applyStockItemMutation([original], {
    action: 'update', identity: { type: 'barcode', value: original.barcode },
    expectedItem: original, changedFields, item
  }, '2026-12-08T00:00:00.000Z');
  assert.equal(result.ok, true);
  assert.equal(result.item.setRent, 22);
  assert.equal(result.item.singleRent, 6);
  assert.equal(result.item.missingCharge, 110);
  assert.equal(result.item.missingUnitPrice, 110);
});

test('stock rent edit preserves unrelated fields changed by another device', () => {
  const current = { ...original, quality: 'सामान्य', singleRent: 7 };
  const item = { ...current, setRent: 25 };
  const result = applyStockItemMutation([current], {
    action: 'update', identity: { type: 'barcode', value: original.barcode },
    expectedItem: original, changedFields: ['setRent'], item
  }, '2026-12-08T00:00:00.000Z');
  assert.equal(result.ok, true);
  assert.equal(result.item.setRent, 25);
  assert.equal(result.item.singleRent, 7);
  assert.equal(result.item.quality, 'सामान्य');
});

test('same rent field changed on another device is rejected instead of overwritten', () => {
  const current = { ...original, setRent: 24 };
  const item = { ...original, setRent: 26 };
  const result = applyStockItemMutation([current], {
    action: 'update', identity: { type: 'barcode', value: original.barcode },
    expectedItem: original, changedFields: ['setRent'], item
  }, '2026-12-08T00:00:00.000Z');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_fields');
  assert.deepEqual(result.fields, ['setRent']);
});
