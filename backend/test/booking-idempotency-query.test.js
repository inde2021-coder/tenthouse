import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const rules = JSON.parse(readFileSync(new URL('../../database.rules.json', import.meta.url), 'utf8'));

test('customer booking request ID recovery uses a bounded indexed Firebase query', () => {
  const start = server.indexOf('async function findCustomerBookingByRequestId(requestId)');
  const end = server.indexOf('async function acquireOtpSendLock', start);
  assert.ok(start >= 0 && end > start);
  const helper = server.slice(start, end);
  assert.match(helper, /orderByChild\('requestId'\)\.equalTo\(wanted\)\.limitToFirst\(2\)/);
  assert.match(helper, /orderBy:'"requestId"'/);
  assert.match(helper, /limitToFirst:'2'/);
  assert.match(helper, /rows\.length>1/);
  assert.doesNotMatch(helper, /storeList\('erpData\/customerBookings'\)/);
});

test('customer booking submit no longer downloads the full booking collection to detect retries', () => {
  const start = server.indexOf("app.post('/api/customer/bookings'");
  const end = server.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /findCustomerBookingByRequestId\(parsed\.data\.requestId\)/);
  assert.doesNotMatch(route, /storeList\('erpData\/customerBookings'\)\)\.find/);
});

test('Realtime Database declares the requestId query index without weakening access rules', () => {
  assert.deepEqual(rules.rules.erpData.customerBookings['.indexOn'], ['requestId']);
  assert.equal(rules.rules['.read'], false);
  assert.equal(rules.rules['.write'], false);
});
