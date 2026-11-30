const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { ref, get, set, runTransaction, onValue, goOffline, goOnline } = require('firebase/database');

const projectId = 'demo-rk-tenthouse';
const rules = fs.readFileSync(path.join(__dirname, '..', 'database.rules.json'), 'utf8');
let env;

function subscribeSnapshot(database, pathName = 'tent_erp_data') {
  let unsubscribe;
  const initial = new Promise((resolve, reject) => {
    unsubscribe = onValue(ref(database, pathName), snapshot => resolve(snapshot.val()), reject);
  });
  return initial.then(value => ({ value, unsubscribe }));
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

test('RTDB emulator: admin rules, stale replay, atomic batches and transaction contention', async t => {
  env = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 9000, rules }
  });
  const subscriptions = [];
  t.after(async () => { subscriptions.forEach(stop => stop()); await env.cleanup(); });
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async ctx => set(ref(ctx.database()), {
    erp_admins: { 'admin-a': true, 'admin-b': true },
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

  await assertFails(get(ref(anon, 'tent_erp_data')));
  await assertFails(set(ref(anon, 'tent_erp_data/stock'), { chairs: 999 }));
  await assertFails(get(ref(staff, 'tent_erp_data')));
  await assertFails(set(ref(staff, 'tent_erp_data/stock'), { chairs: 999 }));
  await assertSucceeds(get(ref(adminA, 'tent_erp_data')));
  await assertSucceeds(get(ref(adminB, 'tent_erp_data')));

  // Both admins start from the same cloud baseline. The second stale/offline
  // replay must abort and must not consume its pending payload.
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

  // Matching-baseline two-dataset inventory batch is atomic.
  const fresh = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, fresh, {
    stock: { chairs: 6, tables: 4 },
    thirdPartyDatabase: { vendor1: { chairs: 2 } }
  }), true);
  const afterBatch = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(afterBatch.stock.chairs, 6);
  assert.equal(afterBatch.thirdPartyDatabase.vendor1.chairs, 2);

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

  // RTDB null semantics delete the dataset key.
  assert.equal(await compareAndSwap(adminA, afterConflict, { thirdPartyDatabase: null }), true);
  const afterDelete = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(Object.hasOwn(afterDelete, 'thirdPartyDatabase'), false);

  // Empty dataset seeding succeeds only against an unchanged empty baseline.
  const emptyBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, emptyBaseline, { emptyDataset: { initialized: true } }), true);
  assert.equal(await compareAndSwap(adminB, emptyBaseline, { emptyDataset: { initialized: false } }), false);

  // Representative 256 KiB payload verifies a realistic larger transaction.
  const largeBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, largeBaseline, { auditPayload: { sample: 'x'.repeat(256 * 1024) } }), true);
  assert.equal((await get(ref(adminA, 'tent_erp_data/auditPayload/sample'))).val().length, 256 * 1024);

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
});
