/** DEVELOPER NOTE (हिंदी): Firebase Realtime Database emulator integration tests। Rules unit-testing environment, auth contexts, offline/online transitions और frontend merge protocol को exercise करती हैं; emulator lifecycle/cleanup सुरक्षित रखें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { ref, get, set, runTransaction, onValue, goOffline, goOnline } = require('firebase/database');

const projectId = 'demo-rk-tenthouse';
const rules = fs.readFileSync(path.join(__dirname, '..', 'database.rules.json'), 'utf8');
const frontendHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const protocolStart = frontendHtml.indexOf('function stableCloudJson(value)');
const protocolEnd = frontendHtml.indexOf('async function commitCloudSyncUpdates(updates, expectedBaseline', protocolStart);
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

test('RTDB emulator: admin rules, stale replay, atomic batches and transaction contention', { timeout: 180_000 }, async t => {
  env = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 9000, rules }
  });
  const subscriptions = [];
  t.after(async () => { subscriptions.forEach(stop => stop()); await env.cleanup(); });
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async ctx => set(ref(ctx.database()), {
    erp_admins: { 'admin-a': true, 'admin-b': true, 'tenthouse-local-admin': true },
    tent_erp_data: {
      stock: { chairs: 10, tables: 4 },
      bookings: { booking1: { status: 'pending' } },
      thirdPartyDatabase: { vendor1: { chairs: 3 } }
    }
  }));

  console.log('EMULATOR_STAGE: security-rules');
  const anon = env.unauthenticatedContext().database();
  const staff = env.authenticatedContext('staff-user').database();
  const adminA = env.authenticatedContext('admin-a').database();
  const adminB = env.authenticatedContext('admin-b').database();
  // This is the exact UID minted by /api/admin/login in production.
  const localAdmin = env.authenticatedContext('tenthouse-local-admin').database();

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
  console.log('EMULATOR_STAGE: snapshot-subscriptions');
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

  console.log('EMULATOR_STAGE: stale-replay-complete');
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

  console.log('EMULATOR_STAGE: atomic-batches-complete');
  // Representative 256 KiB payload verifies a realistic larger transaction.
  const largeBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  assert.equal(await compareAndSwap(adminA, largeBaseline, { auditPayload: { sample: 'x'.repeat(256 * 1024) } }), true);
  assert.equal((await get(ref(adminA, 'tent_erp_data/auditPayload/sample'))).val().length, 256 * 1024);

  console.log('EMULATOR_STAGE: large-payload-complete');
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

  console.log('EMULATOR_STAGE: contention-complete');
  // The exact production merge helper must preserve independent edits made by
  // two clients from the same baseline, rather than dropping either booking.
  const sharedBaseline = (await get(ref(adminA, 'tent_erp_data'))).val();
  const sharedBookingRows = normalizeCloudSyncMergeValue('bookings', sharedBaseline.bookings);
  // Model an offline device replay deterministically: device B retains the
  // original baseline and its local booking while device A commits first.
  // The production three-way merge helper must merge B against A's newer
  // server value without relying on emulator transport reconnect timing.
  console.log('EMULATOR_STAGE: offline-merge-start');
  const bookingA = await compareAndMerge(adminA, sharedBaseline, {
    bookings: [...sharedBookingRows, { id: 'offline-admin-a', status: 'pending', source: 'device-a' }]
  });
  assert.equal(bookingA.committed, true);
  console.log('EMULATOR_STAGE: offline-device-a-committed');
  const afterBookingA = (await get(ref(adminA, 'tent_erp_data'))).val();
  const bookingB = await compareAndMerge(adminB, sharedBaseline, {
    bookings: [...sharedBookingRows, { id: 'offline-admin-b', status: 'pending', source: 'device-b' }]
  });
  assert.equal(bookingB.committed, true);
  console.log('EMULATOR_STAGE: offline-device-b-committed');
  const expectedMergedBookings = bookingB.values.bookings;
  await waitForSnapshot(adminA, { ...afterBookingA, bookings: expectedMergedBookings });
  console.log('EMULATOR_STAGE: device-a-snapshot-synced');
  const mergedBookings = (await get(ref(adminA, 'tent_erp_data/bookings'))).val();
  assert.ok(Array.isArray(mergedBookings), 'production collection normalizer stores booking rows as an array');
  assert.ok(mergedBookings.some(row => row?.id === 'offline-admin-a'));
  assert.ok(mergedBookings.some(row => row?.id === 'offline-admin-b'));

  console.log('EMULATOR_STAGE: offline-merge-complete');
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

  console.log('EMULATOR_STAGE: same-tab-merge-complete');
  // Competing changes to the same physical stock quantity are not merged.
  const stockBase = (await get(ref(adminA, 'tent_erp_data'))).val();
  const stockWinner = await compareAndMerge(adminA, stockBase, {
    stock: { ...stockBase.stock, chairs: 41 }
  });
  const stockLoser = await compareAndMerge(adminB, stockBase, {
    stock: { ...stockBase.stock, chairs: 42 }
  });
  console.log('EMULATOR_DEBUG: stock-contention', JSON.stringify({ stockBase: stockBase.stock, stockWinner, stockLoser, finalStock: (await get(ref(adminA, 'tent_erp_data/stock'))).val() }));
  assert.equal(stockWinner.committed, true);
  assert.equal(stockLoser.committed, false);
  assert.equal((await get(ref(adminA, 'tent_erp_data/stock/chairs'))).val(), 41);

  console.log('EMULATOR_STAGE: stock-contention-complete');
  // A conflict in one dataset rejects the complete multi-dataset inventory batch.
  const atomicBase = (await get(ref(adminA, 'tent_erp_data'))).val();
  const beforeVendor = atomicBase.thirdPartyDatabase;
  assert.equal((await compareAndMerge(adminA, atomicBase, {
    stock: { ...atomicBase.stock, chairs: 40 }
  })).committed, true);
  const rejectedBatch = await compareAndMerge(adminB, atomicBase, {
    stock: { ...atomicBase.stock, chairs: 39 },
    thirdPartyDatabase: { vendor2: { chairs: 1 } }
  });
  assert.equal(rejectedBatch.committed, false);
  assert.deepEqual((await get(ref(adminA, 'tent_erp_data/thirdPartyDatabase'))).val(), beforeVendor ?? null);
});


test('RTDB emulator: client stock transactions and backend dispatch/return/payment workflow', { timeout: 180_000 }, async t => {
  const backendEnv = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 9000, rules }
  });
  let server;
  let stderr = '';
  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise(resolve => server.once('exit', resolve));
    }
    await backendEnv.cleanup();
  });

  const port = await new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const value = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(value));
    });
  });
  const adminToken = 'firebase-emulator-workflow-admin-token-123456789';
  const childEnv = {
    ...process.env,
    NODE_ENV: 'test', PORT: String(port), ADMIN_API_TOKEN: adminToken,
    OTP_HMAC_SECRET: 'firebase-emulator-workflow-otp-secret-123456789',
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_DATABASE_URL: `http://127.0.0.1:9000/?ns=${projectId}`,
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
    GOOGLE_CLOUD_PROJECT: projectId
  };
  const bookingId = '1234567898765';
  const item = { name: 'Steel Thali', qty: 10, rentPrice: 5, missingCharge: 20, source: 'admin', partyName: '', returnedQty: 0, missingQty: 0 };
  await backendEnv.withSecurityRulesDisabled(async context => {
    const database = context.database();
    // The client-side production rules authorize stock writes only for UIDs
    // explicitly present in erp_admins. Seed that identity in this isolated
    // emulator fixture before exercising the authenticated merge helper.
    await set(ref(database, 'erp_admins/tenthouse-local-admin'), true);
    await set(ref(database, 'tent_erp_data/stock'), [
      { id: 'steel-thali', name: 'Steel Thali', qty: 50, rentPrice: 5, singleRent: 5, missingCharge: 20 }
    ]);
    await set(ref(database, `erpData/customerBookings/${bookingId}`), {
      id: bookingId, source: 'customer-portal', name: 'Sandbox E2E Customer', mob: '9876543210',
      status: 'Confirmed', date: '2026-12-14', returnDate: '2026-12-14', items: [item],
      dispatchEntries: [], returnEntries: [], advanceAmount: 0, totalPaid: 0, paidAmt: 0, dueAmount: 50,
      workflowRevision: 0
    });
    await set(ref(database, 'erpData/customerBookings/1234567898766'), {
      id: '1234567898766', source: 'customer-portal', name: 'Concurrent Workflow Customer', mob: '9876543211',
      status: 'Pending Approval', date: '2026-12-14', returnDate: '2026-12-14', items: [],
      dispatchEntries: [], returnEntries: [], advanceAmount: 0, workflowRevision: 0
    });
  });

  server = spawn(process.execPath, [path.join(__dirname, '..', 'backend', 'src', 'server.js')], {
    cwd: path.join(__dirname, '..'), env: childEnv, stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-6000); });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Backend exited before ready. ${stderr}`);
    try {
      const response = await fetch(`${base}/api/ready`);
      const body = await response.json();
      if (response.ok && body.persistentDatabaseReady === true) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, `Backend did not become Firebase-ready. ${stderr}`);

  const updateForId = async (id, payload) => {
    const response = await fetch(`${base}/api/customer/bookings/${id}/workflow`, {
      method: 'PUT', headers: { 'content-type': 'application/json', 'x-admin-token': adminToken },
      body: JSON.stringify({ source: 'customer-portal', ...payload })
    });
    return { status: response.status, body: await response.json() };
  };
  const update = payload => updateForId(bookingId, payload);
  const readState = async () => {
    let state;
    await backendEnv.withSecurityRulesDisabled(async context => {
      const database = context.database();
      const [booking, stock] = await Promise.all([
        get(ref(database, `erpData/customerBookings/${bookingId}`)), get(ref(database, 'tent_erp_data/stock'))
      ]);
      const stockValue = stock.val();
      const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
      state = { booking: booking.val(), stock: stockRows[0] };
    });
    return state;
  };
  const adminClientDb = backendEnv.authenticatedContext('tenthouse-local-admin').database();
  // Production keeps an RTDB onValue listener active; seed the client SDK's
  // transaction cache the same way before invoking runTransaction. A one-shot
  // get() alone does not initialize that cache, so the first updater sees null.
  let stopAdminStockListener = () => {};
  await new Promise((resolve, reject) => {
    stopAdminStockListener = onValue(ref(adminClientDb, 'tent_erp_data/stock'), snapshot => resolve(snapshot.val()), reject);
  });
  t.after(() => stopAdminStockListener());
  const applyStockDelta = async delta => {
    const baseline = (await get(ref(adminClientDb, 'tent_erp_data/stock'))).val();
    const rows = Array.isArray(baseline) ? baseline.map(row => ({ ...row })) : Object.values(baseline || {}).map(row => ({ ...row }));
    assert.ok(rows[0], 'Admin stock fixture must exist');
    rows[0] = { ...rows[0], qty: Number(rows[0].qty) + delta };
    const result = await compareAndMerge(adminClientDb, { stock: baseline }, { stock: rows });
    assert.equal(result.committed, true, 'authenticated client stock update must commit through the production three-way merge helper');
  };

  const concurrentWorkflowUpdates = await Promise.all([
    updateForId('1234567898766', { status: 'Pending Approval', items: [], dispatchEntries: [], returnEntries: [], otherCharges: 11 }),
    updateForId('1234567898766', { status: 'Pending Approval', items: [], dispatchEntries: [], returnEntries: [], otherCharges: 22 })
  ]);
  assert.deepEqual(concurrentWorkflowUpdates.map(result => result.status).sort(), [200, 409],
    'only one concurrent workflow snapshot may commit; the stale writer must conflict');
  await backendEnv.withSecurityRulesDisabled(async context => {
    const booking = await get(ref(context.database(), 'erpData/customerBookings/1234567898766'));
    assert.equal(booking.val()?.workflowRevision, 1, 'a successful workflow mutation must increment its revision exactly once');
    assert.ok([11, 22].includes(booking.val()?.otherCharges), 'the winning workflow update must persist atomically');
  });

  const duplicateInstallments = await updateForId('1234567898766', { partPayments: [{ id: 'same-id', amount: 5 }, { id: 'same-id', amount: 7 }] });
  assert.equal(duplicateInstallments.status, 400, 'duplicate installment IDs must be rejected');
  const savedInstallment = await updateForId('1234567898766', { partPayments: [{ id: 'stable-id-1', amount: 5, method: 'cash' }], totalPaid: 5, paidAmt: 5, dueAmount: 45 });
  assert.equal(savedInstallment.status, 200, JSON.stringify(savedInstallment.body));
  assert.equal(savedInstallment.body.booking.partPayments[0].id, 'stable-id-1', 'stable installment ID must persist');
  assert.equal(savedInstallment.body.booking.workflowRevision, 2);

  const dispatchEntries = [{ itemIndex: 0, itemName: item.name, qty: 10, date: '2026-12-14', unitRent: 5, source: 'admin', partyName: '' }];
  const overDispatch = await update({ status: 'Confirmed', items: [item], dispatchEntries: [{ ...dispatchEntries[0], qty: 11 }] });
  assert.equal(overDispatch.status, 400, 'dispatch above booked quantity must be rejected');
  assert.equal((await readState()).stock.qty, 50, 'rejected dispatch must not mutate stock');

  await applyStockDelta(-10);
  const dispatched = await update({ status: 'Dispatched', items: [item], dispatchEntries, lastDispatchDate: '2026-12-14' });
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  assert.equal((await readState()).stock.qty, 40, 'dispatch must deduct actual dispatched quantity');

  const partialEntries = [{ date: '2026-12-14', mode: 'PARTIAL', items: [{ itemIndex: 0, itemName: item.name, qty: 5, source: 'admin', partyName: '', quality: 'Good' }] }];
  await applyStockDelta(5);
  const partial = await update({ status: 'Partially Returned', items: [{ ...item, returnedQty: 5, missingQty: 5 }], dispatchEntries, returnEntries: partialEntries, lastDispatchDate: '2026-12-14', lastReturnDate: '2026-12-14' });
  assert.equal(partial.status, 200, JSON.stringify(partial.body));
  assert.equal((await readState()).stock.qty, 45, 'partial return restores only received quantity');

  await applyStockDelta(3);
  const final = await update({
    status: 'Returned', items: [{ ...item, returnedQty: 8, missingQty: 2 }], dispatchEntries,
    returnEntries: [...partialEntries, { date: '2026-12-14', mode: 'FINAL', items: [{ itemIndex: 0, itemName: item.name, qty: 3, source: 'admin', partyName: '', quality: 'Good' }] }],
    lastDispatchDate: '2026-12-14', lastReturnDate: '2026-12-14', actualReturnDate: '2026-12-14',
    fullyReturnedAt: '2026-12-14T12:00:00.000Z', partPayments: [{ amount: 50, method: 'Cash', date: '2026-12-14', note: 'emulator fixture' }],
    totalPaid: 50, paidAmt: 50, dueAmount: 0
  });
  assert.equal(final.status, 200, JSON.stringify(final.body));
  const saved = await readState();
  assert.equal(saved.booking.status, 'Returned');
  assert.equal(saved.booking.items[0].returnedQty, 8);
  assert.equal(saved.booking.items[0].missingQty, 2);
  assert.equal(saved.booking.dispatchEntries.length, 1);
  assert.equal(saved.booking.returnEntries.length, 2);
  assert.equal(saved.booking.partPayments[0].amount, 50);
  assert.equal(saved.stock.qty, 48, 'final return restores 8 received items and leaves 2 missing');

  // Exercise the actual public customer-booking API against the Firebase
  // Database Emulator, including idempotent retries and interrupted UPI recovery.
  const customerPayload = {
    requestId: 'd1d6a1a0-7a3b-4c6d-9e8f-123456789001',
    name: 'E2E Customer', mob: '9876543210', address: 'Jabalpur',
    eventType: 'Wedding', guestCount: 100, date: '2026-12-20', returnDate: '2026-12-21',
    advanceAmount: 0, payMode: 'Cash', utrNumber: '',
    items: [{ name: 'Steel Thali', qty: 2, rentPrice: 5, missingCharge: 20, source: 'admin' }]
  };
  const submitCustomerBooking = async payload => {
    const response = await fetch(`${base}/api/customer/bookings`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload)
    });
    return { status: response.status, body: await response.json() };
  };
  const firstCustomerBooking = await submitCustomerBooking(customerPayload);
  assert.equal(firstCustomerBooking.status, 201, JSON.stringify(firstCustomerBooking.body));
  assert.equal(firstCustomerBooking.body.booking.source, 'customer-portal');
  assert.equal(firstCustomerBooking.body.booking.status, 'Pending Approval');
  assert.equal(firstCustomerBooking.body.booking.bookingNo, 1000);
  const duplicateCustomerBooking = await submitCustomerBooking(customerPayload);
  assert.equal(duplicateCustomerBooking.status, 200, JSON.stringify(duplicateCustomerBooking.body));
  assert.equal(duplicateCustomerBooking.body.idempotent, true);
  assert.equal(String(duplicateCustomerBooking.body.booking.id), String(firstCustomerBooking.body.booking.id));

  const concurrentPayload = { ...customerPayload, requestId: 'd1d6a1a0-7a3b-4c6d-9e8f-123456789003' };
  const concurrentResults = await Promise.all(Array.from({ length: 5 }, () => submitCustomerBooking(concurrentPayload)));
  assert.ok(concurrentResults.every(result => [200, 201].includes(result.status)),
    JSON.stringify(concurrentResults));
  assert.equal(String(concurrentResults[0].body.booking.id), String(concurrentResults[1].body.booking.id),
    'simultaneous retries must resolve to exactly one durable booking');
  await backendEnv.withSecurityRulesDisabled(async context => {
    const collection = (await get(ref(context.database(), 'erpData/customerBookings'))).val() || {};
    const matches = Object.values(collection).filter(record => record?.requestId === concurrentPayload.requestId);
    assert.equal(matches.length, 1, 'concurrent retries must leave exactly one persisted booking');
    const requestIndexKey = require('node:crypto').createHash('sha256').update(concurrentPayload.requestId).digest('hex');
    const requestIndex = await get(ref(context.database(), `erpPrivate/customerBookingRequestIndex/${requestIndexKey}`));
    assert.equal(requestIndex.val()?.bookingId, String(matches[0].id));
    const requestLock = await get(ref(context.database(), `erpPrivate/customerBookingRequestLocks/${requestIndexKey}`));
    assert.equal(requestLock.exists(), false, 'request lock must be released after the booking transaction');
  });

  const expiredLockPayload = { ...customerPayload, requestId: 'd1d6a1a0-7a3b-4c6d-9e8f-123456789005' };
  const expiredLockKey = require('node:crypto').createHash('sha256').update(expiredLockPayload.requestId).digest('hex');
  await backendEnv.withSecurityRulesDisabled(async context => {
    await set(ref(context.database(), `erpPrivate/customerBookingRequestLocks/${expiredLockKey}`), {
      owner: 'interrupted-worker', expiresAt: Date.now() - 1000
    });
  });
  const expiredLockRetry = await submitCustomerBooking(expiredLockPayload);
  assert.equal(expiredLockRetry.status, 201, JSON.stringify(expiredLockRetry.body));
  await backendEnv.withSecurityRulesDisabled(async context => {
    const expiredLock = await get(ref(context.database(), `erpPrivate/customerBookingRequestLocks/${expiredLockKey}`));
    assert.equal(expiredLock.exists(), false, 'expired request lock must be reclaimed and released');
  });

  const upiPayload = {
    ...customerPayload, requestId: 'd1d6a1a0-7a3b-4c6d-9e8f-123456789004',
    advanceAmount: 75, payMode: 'UPI', utrNumber: '123456789012'
  };
  const upiBooking = await submitCustomerBooking(upiPayload);
  assert.equal(upiBooking.status, 201, JSON.stringify(upiBooking.body));
  await backendEnv.withSecurityRulesDisabled(async context => {
    const payment = await get(ref(context.database(), `erpData/payments/advance-${upiBooking.body.booking.id}`));
    assert.equal(payment.val()?.bookingId, String(upiBooking.body.booking.id));
    assert.equal(payment.val()?.amount, 75);
    assert.equal(payment.val()?.utr, '123456789012');
  });

  // A different idempotency key must not bypass the global UTR uniqueness index.
  const reusedUtrPayload = {
    ...upiPayload, requestId: 'd1d6a1a0-7a3b-4c6d-9e8f-123456789006'
  };
  const reusedUtrBooking = await submitCustomerBooking(reusedUtrPayload);
  assert.equal(reusedUtrBooking.status, 409, JSON.stringify(reusedUtrBooking.body));
  const upiUtrKey = require('node:crypto').createHash('sha256').update('123456789012').digest('hex');
  const reusedRequestKey = require('node:crypto').createHash('sha256').update(reusedUtrPayload.requestId).digest('hex');
  await backendEnv.withSecurityRulesDisabled(async context => {
    const database = context.database();
    const [utrIndex, duplicateBooking, duplicatePayment] = await Promise.all([
      get(ref(database, `erpPrivate/utrIndex/${upiUtrKey}`)),
      get(ref(database, `erpPrivate/customerBookingRequestIndex/${reusedRequestKey}`)),
      get(ref(database, `erpData/payments/advance-${reusedUtrBooking.body.booking?.id || 'none'}`))
    ]);
    assert.equal(utrIndex.val()?.bookingId, String(upiBooking.body.booking.id));
    assert.equal(duplicateBooking.exists(), false, 'reused UTR must not claim a second request index');
    assert.equal(duplicatePayment.exists(), false, 'reused UTR must not leave a second advance payment');
  });

  // A durable booking without its request index simulates a process interruption
  // between the primary booking write and idempotency-index claim.
  const recoveredRequestId = 'd1d6a1a0-7a3b-4c6d-9e8f-123456789002';
  const recoveredBookingId = '9876543210123';
  const recoveredBooking = {
    id: recoveredBookingId, bookingNo: 1001, requestId: recoveredRequestId,
    name: 'Recovery Customer', mob: '9876543210', address: 'Jabalpur',
    eventType: 'Wedding', guestCount: 80, date: '2026-12-20', returnDate: '2026-12-21',
    advanceAmount: 50, payMode: 'UPI', utrNumber: '999888777666',
    items: [{ name: 'Steel Thali', qty: 1, rentPrice: 5, missingCharge: 0, source: 'admin' }],
    status: 'Pending Approval', partPayments: [], advancePaymentVerified: false,
    advancePaymentStatus: 'pending-verification', createdAt: '2026-12-16T07:00:00.000Z',
    source: 'customer-portal'
  };
  await backendEnv.withSecurityRulesDisabled(async context => {
    await set(ref(context.database(), `erpData/customerBookings/${recoveredBookingId}`), recoveredBooking);
  });
  const recoveredResponse = await submitCustomerBooking({ ...customerPayload, ...recoveredBooking, requestId: recoveredRequestId });
  assert.equal(recoveredResponse.status, 200, JSON.stringify(recoveredResponse.body));
  assert.equal(String(recoveredResponse.body.booking.id), recoveredBookingId);
  assert.equal(recoveredResponse.body.idempotent, true);
  const utrKey = require('node:crypto').createHash('sha256').update('999888777666').digest('hex');
  await backendEnv.withSecurityRulesDisabled(async context => {
    const database = context.database();
    const [index, payment, requestIndex] = await Promise.all([
      get(ref(database, `erpPrivate/utrIndex/${utrKey}`)),
      get(ref(database, `erpData/payments/advance-${recoveredBookingId}`)),
      get(ref(database, `erpPrivate/customerBookingRequestIndex/${require('node:crypto').createHash('sha256').update(recoveredRequestId).digest('hex')}`))
    ]);
    assert.equal(index.val()?.bookingId, recoveredBookingId);
    assert.equal(payment.val()?.bookingId, recoveredBookingId);
    assert.equal(payment.val()?.amount, 50);
    assert.equal(payment.val()?.utr, '999888777666');
    assert.equal(requestIndex.val()?.bookingId, recoveredBookingId);
  });
});
