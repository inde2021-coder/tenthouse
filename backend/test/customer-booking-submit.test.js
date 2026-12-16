import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const databaseRules = JSON.parse(readFileSync(new URL('../../database.rules.json', import.meta.url), 'utf8'));

function extractSubmitHandler() {
  const start = html.indexOf('async function saveCustomerBooking(event)');
  const end = html.indexOf('function parseBulkBookingRows()', start);
  assert.ok(start >= 0 && end > start, 'customer submit handler boundaries must exist');
  return html.slice(start, end);
}

function createHarness(fetchImpl, timers = {}) {
  const values = {
    portalCustName: 'Test Customer',
    portalCustMob: '9876543210',
    portalCustAddress: 'Test Address',
    portalEventType: 'Marriage',
    portalGuestCount: '150',
    portalEventDate: '2027-01-10',
    portalReturnDate: '2027-01-11',
    portalAdvanceAmount: '',
    portalPayMode: 'Cash',
    portalUtrNumber: ''
  };
  const messages = [];
  const storage = new Map();
  let resetCount = 0;
  let savedBookings = [];
  const form = { reset() { resetCount++; } };
  const sandbox = {
    window: { crypto: { randomUUID: () => '123e4567-e89b-42d3-a456-426614174000' } },
    navigator: { onLine: true },
    document: { getElementById(id) { return values[id] === undefined ? null : { value: values[id] }; } },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    customerCart: [{ name: 'Thali', qty: 10, source: 'admin' }],
    safeGetStorage(key, fallback) { return key === 'softwareSettings' ? { otpChannel: 'off' } : savedBookings.length ? savedBookings : fallback; },
    safeSetStorage(key, value) { if (key === 'softwareBookings') savedBookings = value; },
    getBackendApiUrl() { return 'https://tenthouse.test/'; },
    showActionMessage(message, type) { messages.push({ message, type }); },
    renderCustomerCart() {},
    fetch: fetchImpl,
    AbortController,
    setTimeout: timers.setTimeout || setTimeout,
    clearTimeout: timers.clearTimeout || clearTimeout,
    alert(message) { messages.push({ message, type: 'alert' }); },
    console
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.customerOtpVerifiedPhone = null;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(extractSubmitHandler(), sandbox);
  return { sandbox, values, messages, storage, get resetCount() { return resetCount; }, get savedBookings() { return savedBookings; }, form };
}

test('customer booking submit sends one validated JSON request and only clears the form after server confirmation', async () => {
  let request;
  const harness = createHarness(async (url, options) => {
    request = { url, options };
    return { ok: true, async json() { return { ok: true, booking: { id: '900001', bookingNo: 1000, source: 'customer-portal' } }; } };
  });
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(request.url, 'https://tenthouse.test/api/customer/bookings');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Accept, 'application/json');
  assert.equal(request.options.signal instanceof AbortSignal, true, 'booking request must carry an abort signal');
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.name, 'Test Customer');
  assert.equal(payload.mob, '9876543210');
  assert.equal(payload.guestCount, 150);
  assert.equal(payload.items[0].name, 'Thali');
  assert.equal(payload.requestId, '123e4567-e89b-42d3-a456-426614174000');
  assert.equal(harness.resetCount, 1);
  assert.equal(harness.sandbox.customerCart.length, 0);
  assert.equal(harness.savedBookings[0].id, '900001');
  assert.equal(harness.storage.has('rkPendingCustomerBookingRequest'), false);
  assert.equal(harness.sandbox.__rkCustomerBookingInProgress, false);
});

test('customer booking timeout preserves the same idempotency key and customer form', async () => {
  const harness = createHarness(async (_url, options) => {
    if (options.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  }, {
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {}
  });
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(harness.resetCount, 0);
  assert.equal(harness.sandbox.customerCart.length, 1);
  assert.equal(harness.storage.has('rkPendingCustomerBookingRequest'), true);
  assert.match(harness.messages.at(-1).message, /60 सेकंड/);
  assert.equal(harness.sandbox.__rkCustomerBookingInProgress, false);
});

test('customer booking submit preserves form and cart when the API rejects the request', async () => {
  const harness = createHarness(async () => ({
    ok: false, status: 400, async json() { return { error: 'Stock catalog में किराया दर तय नहीं है।', details: { fieldErrors: { items: ['किराया उपलब्ध नहीं'] } } }; }
  }));
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(harness.resetCount, 0);
  assert.equal(harness.sandbox.customerCart.length, 1);
  assert.equal(harness.sandbox.__rkCustomerBookingInProgress, false);
  assert.match(harness.messages.at(-1).message, /HTTP 400/);
  assert.match(harness.messages.at(-1).message, /किराया उपलब्ध नहीं/);
  assert.equal(harness.storage.has('rkPendingCustomerBookingRequest'), true);
});

test('customer booking API remains public for customer intake but requires durable production storage', () => {
  const routeStart = server.indexOf("app.post('/api/customer/bookings'");
  assert.ok(routeStart >= 0);
  const route = server.slice(routeStart, routeStart + 1200);
  assert.match(route, /bookingLimiter,\s*requireDurableStore/);
  assert.match(route, /customerBookingSchema\.safeParse\(req\.body\)/);
  assert.match(server, /res\.status\(201\)\.json\(\{ok:true,booking/);
});

test('customer booking API recovers a durable booking when its idempotency index write was interrupted', () => {
  const routeStart = server.indexOf("app.post('/api/customer/bookings'");
  const routeEnd = server.indexOf("\n});", routeStart);
  const route = server.slice(routeStart, routeStart + 6500);
  assert.match(route, /findCustomerBookingRecordsByRequestId\(parsed\.data\.requestId\)\)\.filter/);
  assert.match(server, /async function findCustomerBookingRecordsByRequestId\(requestId\)/);
  assert.match(server, /orderByChild\('requestId'\)\.equalTo\(wanted\)/);
  assert.match(server, /orderBy:'"requestId"',equalTo:JSON\.stringify\(wanted\)/);
  assert.deepEqual(databaseRules.rules.erpData.customerBookings['.indexOn'], ['requestId']);
  assert.match(route, /recovered\.length===1/);
  assert.match(route, /existing\.payMode==='UPI'&&Number\(existing\.advanceAmount\)>0/);
  assert.match(route, /firebaseRestCreateIfAbsent\('erpPrivate\/utrIndex\/'\+utrKey/);
  assert.match(route, /firebaseRestCreateIfAbsent\(paymentPath,paymentValue\)/);
  assert.match(route, /Number\(payment\?\.amount\)!==Number\(existing\.advanceAmount\)/);
  assert.match(route, /payment\?\.utr/);
  assert.match(route, /payment\?\.phone/);
  assert.match(route, /firebaseRestCreateIfAbsent\(requestIndexPath/);
  assert.ok(routeEnd > routeStart);
});

test('inline global handler bridge contains no duplicate window assignments', () => {
  const assignments = [...html.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=\s*\1/g)].map(match => match[1]);
  const counts = new Map();
  for (const name of assignments) counts.set(name, (counts.get(name) || 0) + 1);
  assert.deepEqual([...counts].filter(([, count]) => count > 1), []);
  assert.equal((html.match(/window\.saveCustomerBooking\s*=/g) || []).length, 1);
});

test('customer portal submit, stock add, OTP and view buttons retain one callable target each', () => {
  const portalStart = html.indexOf('<!-- Customer Portal -->');
  const portalEnd = html.indexOf('<!-- Admin Panel -->', portalStart);
  const portal = html.slice(portalStart, portalEnd);
  assert.match(portal, /onsubmit="saveCustomerBooking\(event\)"/);
  assert.match(portal, /onclick="addSelectedItemToCart\(\)"/);
  assert.match(portal, /onclick="sendCustomerOtp\(\)"/);
  assert.match(portal, /onclick="verifyCustomerOtp\(\)"/);
  assert.equal((html.match(/\b(?:async\s+)?function saveCustomerBooking\s*\(/g) || []).length, 1);
  assert.equal((html.match(/\b(?:async\s+)?function addSelectedItemToCart\s*\(/g) || []).length, 1);
});

test('all inline UI event handlers resolve to a declared or explicitly exposed function', () => {
  const attributes = [...html.matchAll(/\bon(?:click|submit|change|input|keydown|keyup|focus|blur|load|error)\s*=\s*["']([^"']+)["']/g)]
    .map(match => match[1]);
  const calls = new Set();
  for (const value of attributes) {
    for (const match of value.matchAll(/(?:^|[;{}])\s*([A-Za-z_$][\w$]*)\s*\(/g)) calls.add(match[1]);
  }
  const declared = new Set([...html.matchAll(/\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(match => match[1]));
  const exposed = new Set([...html.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)].map(match => match[1]));
  const builtins = new Set(['if','for','while','switch','return','setTimeout','setInterval','clearTimeout','clearInterval',
    'alert','confirm','prompt','parseInt','parseFloat','Number','String','Boolean','Date','Math','JSON','Array','Object',
    'console','fetch','URL','encodeURIComponent','decodeURIComponent']);
  assert.deepEqual([...calls].filter(name => !declared.has(name) && !exposed.has(name) && !builtins.has(name)), []);
  assert.ok(attributes.length >= 100, 'audit should cover the full inline event-handler surface');
});
