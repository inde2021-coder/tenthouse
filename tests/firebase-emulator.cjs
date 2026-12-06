const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { ref, get, set, runTransaction, onValue, goOffline, goOnline } = require('firebase/database');

const projectId = 'demo-rk-tenthouse';
const rules = fs.readFileSync(path.join(__dirname, '..', 'database.rules.json'), 'utf8');
const frontendHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const protocolStart = frontendHtml.indexOf('function stableCloudJson(value)');
const protocolEnd = frontendHtml.indexOf('async function commitCloudSyncUpdates(updates, expectedBaseline)', protocolStart);
if (protocolStart < 0 || protocolEnd < 0) throw new Error('Production Firebase merge protocol is missing from index.html.');
const protocolContext = { Object, Array, JSON, Map, Set, String };
const normalizerStart = frontendHtml.indexOf('function normalizeCloudCollection(value)');
const normalizerEnd = frontendHtml.indexOf('function sanitizeCloudSettings(settings)', normalizerStart);
if (normalizerStart < 0 || normalizerEnd < 0) throw new Error('Production cloud collection normalizer is missing from index.html.');
vm.runInNewContext(frontendHtml.slice(normalizerStart, normalizerEnd), protocolContext);
vm.runInNewContext(frontendHtml.slice(protocolStart, protocolEnd), protocolContext);
const mergeCloudValuesThreeWay = protocolContext.mergeCloudValuesThreeWay;
const normalizeCloudSyncMergeValue = protocolContext.normalizeCloudSyncMergeValue;
let env;

function subscribeSnapshot(database, pathName = 'tent_erp_data') {
  let unsubscribe;
  const initial = new Promise((resolve, reject) => {
    unsubscribe = onValue(ref(database, pathName), snapshot => resolve(snapshot.val()), reject);
  });
  return initial.then(value => ({ value, unsubscribe }));
}

function waitForConnected(database) {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    let connected = false;
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error('Timed out waiting for Firebase client to reconnect'));
    }, 10000);
    const stop = onValue(ref(database, '.info/connected'), snapshot => {
      if (snapshot.val() === true) {
        connected = true;
        clearTimeout(timeout);
        unsubscribe();
      }
    }, error => {
      clearTimeout(timeout);
      unsubscribe();
      reject(error);
    });
    unsubscribe = stop;
    if (connected) unsubscribe();
  });
}

function waitForSnapshot(database, expected) {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    let matched = false;
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error('Timed out waiting for RTDB listener snapshot'));
    }, 10000);
    const stop = () => {
      clearTimeout(timeout);
      unsubscribe();
      resolve();
    };
    const actualUnsubscribe = onValue(ref(database, 'tent_erp_data'), snapshot => {
      if (!matched && stableJson(snapshot.val()) === stableJson(expected)) {
        matched = true;
        clearTimeout(timeout);
        resolve();
        unsubscribe();
      }
    }, error => {
      clearTimeout(timeout);
      unsubscribe();
      reject(error);
    });
    unsubscribe = actualUnsubscribe;
    if (matched) unsubscribe();
  });
}

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stableJson(value[k])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}

// Mirrors the production client contract: compare each dataset to its last
// server baseline, then atomically commit the entire parent node.
async function compareAndSwap(database, baseline, updates) {
  const result = await runTransaction(ref(database, 'tent_erp_data'), current => {
    const next = current && typeof current === 'object' ? { ...current } : {};
    for (const key of Object.keys(updates)) {
      const remote = Object.prototype.hasOwnProperty.call(next, key) ? next[key] : null;
      if (stableJson(remote) !== stableJson(baseline[key])) return;
    }
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    return next;
  }, { applyLocally: false });
  return result.committed;
}

// Exercises the exact three-way merge helper shipped in the production frontend.
async function compareAndMerge(database, baseline, updates) {
  let committedValues = {};
  const keys = Object.keys(updates);
  if (keys.length === 1) {
    const key = keys[0];
    const result = await runTransaction(ref(database, 'tent_erp_data/' + key), current => {
      const remote = current === undefined ? null : current;
      const merged = mergeCloudValuesThreeWay(
          normalizeCloudSyncMergeValue(key, baseline[key]),
          normalizeCloudSyncMergeValue(key, updates[key]),
          normalizeCloudSyncMergeValue(key, remote)
        );
      if (!merged.ok) return;
      const value = JSON.parse(JSON.stringify(merged.value));
      committedValues = { [key]: value };
      return value === null ? null : value;
    }, { applyLocally: false });
    return { committed: result.committed, values: committedValues };
  }
  const result = await runTransaction(ref(database, 'tent_erp_data'), current => {
    const next = current && typeof current === 'object' ? { ...current } : {};
    const mergedValues = {};
    for (const [key, value] of Object.entries(updates)) {
      const remote = Object.prototype.hasOwnProperty.call(next, key) ? next[key] : null;
      const merged = mergeCloudValuesThreeWay(
        normalizeCloudSyncMergeValue(key, baseline[key]),
        normalizeCloudSyncMergeValue(key, value),
        normalizeCloudSyncMergeValue(key, remote)
      );
      if (!merged.ok) return;
      mergedValues[key] = JSON.parse(JSON.stringify(merged.value));
    }
    for (const [key, value] of Object.entries(mergedValues)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    committedValues = mergedValues;
    return next;
  }, { applyLocally: false });
  return { committed: result.committed, values: committedValues };
}

test('RTDB emulator: admin rules, stale replay, atomic batches and transaction contention', async t => {
  console.log('[emulator-test] initializing test environment');
  env = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 9000, rules }
  });
  const subscriptions = [];
  t.after(async () => { subscriptions.forEach(stop => stop()); await env.cleanup(); });
  await env.clearDatabase();
  console.log('[emulator-test] database cleared');
  await env.withSecurityRulesDisabled(async ctx => set(ref(ctx.database()), {
    erp_admins: { 'admin-a': true, 'admin-b': true, 'tenthouse-local-admin': true },
    tent_erp_data: {
      stock: { chairs: 10, tables: 4 },
      bookings: { booking1: { status: 'pending' } },
      thirdPartyDatabase: { vendor1: { chairs: 3 } }
    }
  }));

  const anon = env.unauthenticatedContext().database();
  const staff = env.authenticatedContext('staff-user').database();
  const adminA = env.authenticatedContext('admin-a').database();
  const adminB = env.authenticatedContext('admin-b').database();
  // This is the exact UID minted by /api/admin/login in production.
  const localAdmin = env.authenticatedContext('tenthouse-local-admin').database();

  console.log('[emulator-test] checking admin rules');
  await assertFails(get(ref(anon, 'tent_erp_data')));
  await assertFails(set(ref(anon, 'tent_erp_data/stock'), { chairs: 999 }));
  await assertFails(get(ref(staff, 'tent_erp_data')));
  await assertFails(set(ref(staff, 'tent_erp_data/stock'), { chairs: 999 }));
  await assertSucceeds(get(ref(adminA, 'tent_erp_data')));
  await assertSucceeds(get(ref(adminB, 'tent_erp_data')));
  await assertSucceeds(get(ref(localAdmin, 'tent_erp_data')));
  await assertSucceeds(set(ref(localAdmin, 'tent_erp_data/_authRegressionProbe'), { allowed: true }));
  await assertFails(get(ref(env.authenticatedContext('wrong-local-admin').database(), 'tent_erp_data')));

  // Both admins start from the same cloud baseline. The second stale/offline
  // replay must abort and must not consume its pending payload.
  console.log('[emulator-test] admin rules passed; starting stale replay');
  const liveA = await subscribeSnapshot(adminA);
  const liveB = await subscribeSnapshot(adminB);
  subscriptions.push(liveA.unsubscribe, liveB.unsubscribe);
  const baseA = liveA.value;
  const baseB = liveB.value;
  const pendingB = { stock: { chairs: 7, tables: 4 } };
  goOffline(adminB);
  assert.equal(await compareAndSwap(adminA, baseA, { stock: { chairs: 8, tables: 4 } }), true);
  goOnline(adminB);
  assert.equal(await compareAndSwap(adminB, baseB, pendingB), false);
  assert.deepEqual(pendingB, { stock: { chairs: 7, tables: 4 } });
  assert.equal((await get(ref(adminA, 'tent_erp_data/stock/chairs'))).val(), 8);

  console.log('[emulator-test] stale replay passed; checking atomic batch');
  // Matching-baseline two-dataset inventory batch is atomic.
  const fresh = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, fresh, {
    stock: { chairs: 6, tables: 4 },
    thirdPartyDatabase: { vendor1: { chairs: 2 } }
  }), true);
  const afterBatch = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(afterBatch.stock.chairs, 6);
  assert.equal(afterBatch.thirdPartyDatabase.vendor1.chairs, 2);

  console.log('[emulator-test] atomic batch passed; checking conflict');
  // A conflict in one dataset rejects the entire stale batch.
  await waitForSnapshot(adminB, afterBatch);
  assert.equal(await compareAndSwap(adminA, afterBatch, { stock: { chairs: 5, tables: 4 } }), true);
  const afterAdminA = (await get(ref(adminA, 'tent_erp_data'))).val();
  await waitForSnapshot(adminB, afterAdminA);
  assert.equal(await compareAndSwap(adminB, afterBatch, {
    stock: { chairs: 4, tables: 4 },
    thirdPartyDatabase: { vendor1: { chairs: 1 } }
  }), false);
  const afterConflict = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(afterConflict.stock.chairs, 5);
  assert.equal(afterConflict.thirdPartyDatabase.vendor1.chairs, 2);

  console.log('[emulator-test] conflict passed; checking delete');
  // RTDB null semantics delete the dataset key.
  assert.equal(await compareAndSwap(adminA, afterConflict, { thirdPartyDatabase: null }), true);
  const afterDelete = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(Object.hasOwn(afterDelete, 'thirdPartyDatabase'), false);

  console.log('[emulator-test] delete passed; checking empty seed');
  // Empty dataset seeding succeeds only against an unchanged empty baseline.
  const emptyBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, emptyBaseline, { emptyDataset: { initialized: true } }), true);
  assert.equal(await compareAndSwap(adminB, emptyBaseline, { emptyDataset: { initialized: false } }), false);

  console.log('[emulator-test] empty seed passed; checking large payload');
  // Representative 256 KiB payload verifies a realistic larger transaction.
  const largeBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, largeBaseline, { auditPayload: { sample: 'x'.repeat(256 * 1024) } }), true);
  assert.equal((await get(ref(adminA, 'tent_erp_data/auditPayload/sample'))).val().length, 256 * 1024);

  console.log('[emulator-test] large payload passed; checking transaction contention');
  // Two admins submit conflicting parent-node compare-and-swap transactions
  // from the same baseline at the same time. Exactly one may commit; the
  // losing transaction must re-read the changed node and abort rather than
  // overwrite the winner. This tests the production sync contract directly.
  const contentionBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  const [raceA, raceB] = await Promise.all([
    compareAndSwap(adminA, contentionBaseline, {
      stock: { chairs: 31, tables: 4 }
    }),
    compareAndSwap(adminB, contentionBaseline, {
      stock: { chairs: 32, tables: 4 }
    })
  ]);
  assert.equal(Number(raceA) + Number(raceB), 1);
  const afterContention = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.ok([31, 32].includes(afterContention.stock.chairs));
  assert.equal(afterContention.stock.tables, 4);

  console.log('[emulator-test] contention passed; checking stale-client merge');
  // The exact production merge helper must preserve independent edits made by
  // two clients from the same baseline, rather than dropping either booking.
  const sharedBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  const sharedBookingRows = normalizeCloudSyncMergeValue('bookings', sharedBaseline.bookings);
  // Device B submits a stale snapshot after device A has committed. This
  // exercises the production three-way merge deterministically without
  // taking the shared emulator transport offline (which can suspend every
  // rules-testing client in the same emulator process).
  const bookingA = await compareAndMerge(adminA, sharedBaseline, {
    bookings: [...sharedBookingRows, { id: 'stale-admin-a', status: 'pending', source: 'device-a' }]
  });
  assert.equal(bookingA.committed, true);
  const afterBookingA = (await get(ref(adminA, 'tent_erp_data'))).val();
  const bookingB = await compareAndMerge(adminB, sharedBaseline, {
    bookings: [...sharedBookingRows, { id: 'stale-admin-b', status: 'pending', source: 'device-b' }]
  });
  assert.equal(bookingB.committed, true);
  const expectedMergedBookings = bookingB.values.bookings;
  await waitForSnapshot(adminA, { ...afterBookingA, bookings: expectedMergedBookings });
  const mergedBookings = (await get(ref(adminA, 'tent_erp_data/bookings'))).val();
  assert.ok(Array.isArray(mergedBookings), 'production collection normalizer stores booking rows as an array');
  assert.ok(mergedBookings.some(row => row?.id === 'stale-admin-a'));
  assert.ok(mergedBookings.some(row => row?.id === 'stale-admin-b'));

  console.log('[emulator-test] stale-client merge passed; checking same-tab merge');
  // Two forms in the same browser tab can submit array snapshots captured from
  // one old local collection; the serialized write queue plus merge must keep both.
  const sameTabBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  const sameTabRows = normalizeCloudSyncMergeValue('bookings', sameTabBaseline.bookings);
  const sameTabFirst = await compareAndMerge(adminA, sameTabBaseline, {
    bookings: [...sameTabRows, { id: 'same-tab-first', status: 'pending' }]
  });
  const sameTabSecond = await compareAndMerge(adminA, sameTabBaseline, {
    bookings: [...sameTabRows, { id: 'same-tab-second', status: 'pending' }]
  });
  assert.equal(sameTabFirst.committed, true);
  assert.equal(sameTabSecond.committed, true);
  const sameTabBookings = (await get(ref(adminA, 'tent_erp_data/bookings'))).val();
  assert.ok(Array.isArray(sameTabBookings));
  assert.ok(sameTabBookings.some(row => row?.id === 'same-tab-first'));
  assert.ok(sameTabBookings.some(row => row?.id === 'same-tab-second'));

  console.log('[emulator-test] same-tab merge passed; checking stock conflict');
  // Competing changes to the same physical stock quantity are not merged.
  // Production normalizes stock as an ID-bearing collection, so exercise
  // merge conflicts with the same persisted shape rather than the object-shaped
  // fixture used by the lower-level compare-and-swap rules tests.
  const stockRows = [
    { id: 'chairs', name: 'chairs', qty: 40 },
    { id: 'tables', name: 'tables', qty: 4 }
  ];
  await set(ref(adminA, 'tent_erp_data/stock'), stockRows);
  const stockBase = (await get(ref(adminA, 'tent_erp_data'))).val();
  const stockWinner = await compareAndMerge(adminA, stockBase, {
    stock: stockRows.map(row => row.id === 'chairs' ? { ...row, qty: 41 } : row)
  });
  const stockLoser = await compareAndMerge(adminB, stockBase, {
    stock: stockRows.map(row => row.id === 'chairs' ? { ...row, qty: 42 } : row)
  });
  assert.equal(stockWinner.committed, true);
  assert.equal(stockLoser.committed, false);
  const committedStock = (await get(ref(adminA, 'tent_erp_data/stock'))).val();
  assert.equal(committedStock.find(row => row.id === 'chairs').qty, 41);

  console.log('[emulator-test] stock conflict passed; checking atomic merge rejection');
  // A conflict in one dataset rejects the complete multi-dataset inventory batch.
  const atomicBase = (await get(ref(adminA, 'tent_erp_data'))).val();
  const beforeVendor = atomicBase.thirdPartyDatabase;
  assert.equal((await compareAndMerge(adminA, atomicBase, {
    stock: atomicBase.stock.map(row => row.id === 'chairs' ? { ...row, qty: 40 } : row)
  })).committed, true);
  const rejectedBatch = await compareAndMerge(adminB, atomicBase, {
    stock: atomicBase.stock.map(row => row.id === 'chairs' ? { ...row, qty: 39 } : row),
    thirdPartyDatabase: { vendor2: { chairs: 1 } }
  });
  assert.equal(rejectedBatch.committed, false);
  assert.deepEqual((await get(ref(adminA, 'tent_erp_data/thirdPartyDatabase'))).val(), beforeVendor ?? null);
});
