import test from 'node:test';
import assert from 'node:assert/strict';
import { getBusinessDate } from '../src/business-date.js';

test('business date follows India local midnight instead of UTC midnight', () => {
  assert.equal(getBusinessDate(new Date('2026-12-16T20:00:00.000Z')), '2026-12-17');
  assert.equal(getBusinessDate(new Date('2026-12-16T01:00:00.000Z')), '2026-12-16');
});

test('business date can use an explicitly configured business timezone', () => {
  assert.equal(getBusinessDate(new Date('2026-12-16T23:30:00.000Z'), 'Asia/Kolkata'), '2026-12-17');
  assert.equal(getBusinessDate(new Date('2026-12-16T23:30:00.000Z'), 'UTC'), '2026-12-16');
});
