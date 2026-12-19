import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

function extractSubmitHandler() {
  const start = html.indexOf('async function saveCustomerBooking(event)');
  const end = html.indexOf('function parseBulkBookingRows()', start);
  assert.ok(start >= 0 && end > start, 'customer submit handler boundaries must exist');
  return html.slice(start, end);
}

function createHarness(fetchImpl, options = {}) {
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
    safeGetStorage(key, fallback) { return key === 'softwareSettings' ? (options.settings || { otpChannel: 'off' }) : savedBookings.length ? savedBookings : fallback; },
    getCustomerOtpMode() { return String((options.settings || { otpChannel: 'off' }).otpChannel || 'off').toLowerCase(); },
    safeSetStorage(key, value) { if (key === 'softwareBookings') { if (options.failLocalBookingCache) return false; savedBookings = value; } return true; },
    getBackendApiUrl() { return 'https://tenthouse.test/'; },
    showActionMessage(message, type) { messages.push({ message, type }); },
    renderCustomerCart() {},
    fetch: fetchImpl,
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

test('customer booking still confirms server-saved booking when large stamp settings fill local cache', async () => {
  const largeLegacyStamp = 'data:image/png;base64,' + 'A'.repeat(900000);
  const harness = createHarness(async () => ({
    ok: true, async json() { return { ok: true, booking: { id: '900099', bookingNo: 1099 } }; }
  }), {
    settings: { otpChannel: 'off', dispatchStamp: largeLegacyStamp, returnStamp: largeLegacyStamp },
    failLocalBookingCache: true
  });
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(harness.resetCount, 1, 'server confirmation permits clearing the submitted form');
  assert.equal(harness.sandbox.customerCart.length, 0);
  assert.equal(harness.sandbox.__rkCustomerBookingInProgress, false);
  assert.ok(harness.messages.some(entry => entry.type === 'warning' && /बुकिंग सर्वर पर सुरक्षित/.test(entry.message)));
  assert.ok(harness.messages.some(entry => entry.type === 'alert' && /#1099/.test(entry.message)));
  assert.ok(!harness.messages.some(entry => entry.type === 'error' && /बुकिंग सर्वर पर नहीं पहुँची/.test(entry.message)));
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

test('customer booking submit refuses an empty cart before making a server request', async () => {
  let requests = 0;
  const harness = createHarness(async () => { requests++; return { ok: true, async json() { return {}; } }; });
  harness.sandbox.customerCart = [];
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(requests, 0);
  assert.equal(harness.resetCount, 0);
  assert.equal(harness.sandbox.customerCart.length, 0);
  assert.equal(harness.sandbox.__rkCustomerBookingInProgress, undefined);
  assert.match(harness.messages.at(-1).message, /कम-से-कम एक सामान चुनें/);
});

test('customer booking API requires at least one rental item', () => {
  const schemaStart = server.indexOf('const customerBookingSchema');
  const schemaEnd = server.indexOf("app.post('/api/customer/bookings'", schemaStart);
  assert.ok(schemaStart >= 0 && schemaEnd > schemaStart);
  assert.match(server.slice(schemaStart, schemaEnd), /items:\s*z\.array\([\s\S]*?\)\)\.min\(1\)\.max\(100\)/);
});

test('customer booking API remains public for customer intake but requires durable production storage', () => {
  const routeStart = server.indexOf("app.post('/api/customer/bookings'");
  assert.ok(routeStart >= 0);
  const route = server.slice(routeStart, routeStart + 1200);
  assert.match(route, /bookingLimiter,\s*requireDurableStore/);
  assert.match(route, /customerBookingSchema\.safeParse\(req\.body\)/);
  assert.match(server, /res\.status\(201\)\.json\(\{ok:true,booking/);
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


test('customer booking includes the one-time server-issued OTP verification token', async () => {
  let request;
  const harness = createHarness(async (_url, options) => {
    request = options;
    return { ok: true, async json() { return { ok: true, booking: { id: '900002', bookingNo: 1001 } }; } };
  });
  harness.sandbox.window.customerOtpVerificationToken = 'server-issued-one-time-token';
  await harness.sandbox.saveCustomerBooking({ preventDefault() {}, target: harness.form });
  assert.equal(JSON.parse(request.body).otpVerificationToken, 'server-issued-one-time-token');
});

test('backend requires a phone-bound, unexpired, single-use OTP token when customer OTP is enabled', () => {
  const routeStart = server.indexOf("app.post('/api/customer/bookings'");
  const routeEnd = server.indexOf("app.patch('/api/customer/bookings/", routeStart);
  const route = server.slice(routeStart, routeEnd);
  assert.match(route, /otpChannel!=='off'/);
  assert.match(route, /otp_verification_required/);
  assert.match(route, /otp_verification_invalid/);
  assert.match(route, /normalizeOtpPhone\(parsed\.data\.mob\)/);
  assert.match(route, /!record\.used&&Number\(record\.expires\)>Date\.now\(\)/);
  assert.match(route, /record=>\(\{\.\.\.record,used:true,usedAt:/);
});

test('OTP verification returns a short-lived token and booking records never persist it', () => {
  const verifyStart = server.indexOf("app.post('/api/otp/verify'");
  const verifyEnd = server.indexOf("// Meta WhatsApp Cloud API webhook", verifyStart);
  const verifyRoute = server.slice(verifyStart, verifyEnd);
  assert.match(verifyRoute, /randomBytes\(32\)\.toString\('base64url'\)/);
  assert.match(verifyRoute, /otpVerifiedTokens/);
  assert.match(verifyRoute, /verificationToken,expiresIn:600/);
  assert.match(server, /const \{otpVerificationToken:_otpVerificationToken,\.\.\.bookingInput\}=parsed\.data/);
});

test('OTP resend and phone edits invalidate browser-held verification tokens', () => {
  assert.match(html, /window\.customerOtpVerificationToken=null;window\.customerOtpLocalCode=null;const mob=/);
  assert.match(html, /window\\.customerOtpVerifiedPhone=null;window\\.customerOtpVerificationToken=null;window\\.customerOtpLocalCode=null;\\s*const st=/);
  assert.match(html, /window\.customerOtpVerificationToken=String\(d\.verificationToken\|\|'\'\)/);
});

test('OTP sending has per-phone cooldown and rolling attempt limits in addition to IP rate limiting', () => {
  assert.match(server, /async function claimOtpSendWindow\(phone\)/);
  assert.match(server, /15\*60_000/);
  assert.match(server, /sends>=5/);
  assert.match(server, /nextAllowedAt:now\+30_000/);
});


test('WhatsApp OTP uses a configured approved Meta template rather than a free-form message', () => {
  const senderStart = server.indexOf('async function sendOtpProvider(');
  const senderEnd = server.indexOf("app.post('/api/otp/send'", senderStart);
  const sender = server.slice(senderStart, senderEnd);
  assert.match(sender, /WHATSAPP_OTP_TEMPLATE_NAME/);
  assert.match(sender, /sendWhatsAppTemplate\(phone,templateName,\[otp\]/);
  assert.doesNotMatch(sender, /sendWhatsAppText\(phone,msg/);
  assert.match(html, /id="settingWaOtpTemplate"/);
  assert.match(html, /settingWaOtpTemplate:'waOtpTemplate'/);
});

test('OTP expiry text and stored expiry use the same bounded TTL', () => {
  assert.match(server, /const otpTtlSeconds=Math\.min\(600,Math\.max\(60,Number\(process\.env\.OTP_TTL_SECONDS\)\|\|300\)\)/);
  assert.match(server, /expires: Date\.now\(\) \+ otpTtlSeconds \* 1000/);
  assert.match(server, /यह \$\{otpTtlSeconds\} सेकंड में समाप्त होगा/);
});

test('customer booking idempotency claim completes only after optional advance-payment persistence', () => {
  const routeStart = server.indexOf("app.post('/api/customer/bookings'");
  const routeEnd = server.indexOf("\n});", routeStart);
  const route = server.slice(routeStart, routeEnd);
  const paymentWrite = route.indexOf("await storeSet('erpData/payments/advance-'+id");
  const completeClaim = route.indexOf("await completeCustomerBookingRequest(requestClaim)");
  const paymentCatch = route.indexOf("catch(error){", paymentWrite);
  assert.ok(paymentWrite >= 0 && paymentCatch > paymentWrite);
  assert.ok(completeClaim > paymentCatch, 'the idempotency claim must remain releasable until payment write succeeds');
});
