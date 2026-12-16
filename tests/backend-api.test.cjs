/** DEVELOPER NOTE (हिंदी): वास्तविक local Express process पर HTTP integration tests। Port reservation, test-only fixtures, auth headers, request/response और cleanup lifecycle समझकर ही बदलें। */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');

let child;
let baseUrl;
const adminToken = 'test-admin-token-0123456789-abcdefghijkl';
const otpSecret = 'test-otp-hmac-secret-0123456789-abcdefghijkl';

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function reservePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function seedPaymentBooking(fixture='primary') {
  const response=await request('/__test/seed-payment-booking',{method:'POST',headers:{'x-admin-token':adminToken},body:JSON.stringify({fixture})});
  assert.equal(response.status,201);
  return (await response.json()).booking;
}

async function seedCustomerBooking(id,source='customer-portal',recordKey) {
  const response=await request('/__test/seed-customer-booking',{method:'POST',headers:{'x-admin-token':adminToken},body:JSON.stringify({id,source,recordKey})});
  assert.equal(response.status,201);
  return (await response.json()).booking;
}

async function request(route, options = {}) {
  return fetch(baseUrl + route, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
}

before(async () => {
  const port = await reservePort();
  baseUrl = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, [path.join(__dirname, '..', 'backend', 'src', 'server.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'development',
      API_RATE_LIMIT_MAX: '500',
      PORT: String(port),
      ADMIN_API_TOKEN: adminToken,
      OTP_HMAC_SECRET: otpSecret,
      OTP_PROVIDER: 'demo',
      OTP_DEMO_DELAY_MS: '100',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'test-webhook-verify-token',
      WHATSAPP_APP_SECRET: 'test-whatsapp-app-secret',
      PUBLIC_ORIGIN: 'https://erp.example.test',
      WHATSAPP_ACCESS_TOKEN: '',
      WHATSAPP_PHONE_NUMBER_ID: '',
      TENTHOUSE_ENABLE_TEST_FIXTURES: '1'
    },
    stdio: 'ignore'
  });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error('Backend server exited before becoming ready.');
    try {
      const response = await fetch(baseUrl + '/health');
      if (response.ok) {
        const data = await response.json();
        assert.equal(data.ok, true);
        ready = true;
        break;
      }
    } catch (_) {}
    await delay(50);
  }
  assert.equal(ready, true, 'Backend did not become ready within five seconds.');
});

after(async () => {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    delay(2000)
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
});

test('production readiness fails closed when Firebase credentials are absent', async () => {
  const port = await reservePort();
  const productionServer = spawn(process.execPath, [path.join(__dirname, '..', 'backend', 'src', 'server.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      FIREBASE_SERVICE_ACCOUNT_JSON: '',
      FIREBASE_DATABASE_URL: '',
      ADMIN_API_TOKEN: adminToken,
      OTP_HMAC_SECRET: otpSecret
    },
    stdio: 'ignore'
  });
  try {
    let response = null;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (productionServer.exitCode !== null) throw new Error('Production backend exited before readiness check.');
      try {
        response = await fetch('http://127.0.0.1:' + port + '/ready');
        break;
      } catch (_) {
        await delay(50);
      }
    }
    assert.ok(response, 'Production backend did not respond to readiness check.');
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.equal(data.ok, false);
    assert.equal(data.environment, 'production');
    assert.equal(data.persistentDatabaseReady, false);
  } finally {
    if (productionServer.exitCode === null) {
      productionServer.kill('SIGTERM');
      await Promise.race([
        new Promise(resolve => productionServer.once('exit', resolve)),
        delay(2000)
      ]);
      if (productionServer.exitCode === null) productionServer.kill('SIGKILL');
    }
  }
});

test('readiness endpoint reports database configuration without exposing secrets', async () => {
  const response = await request('/ready');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.environment, 'development');
  assert.equal(data.persistentDatabaseReady, false);
  assert.equal(Object.hasOwn(data, 'serviceAccount'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('public customer stock endpoint returns a safe catalog array', async () => {
  const response = await request('/api/customer/stock');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(Array.isArray(data.items));
  for (const item of data.items) {
    assert.deepEqual(Object.keys(item).sort(), ['name', 'qty', 'setRent', 'singleRent'].sort());
  }
});

test('customer booking rejects an empty cart for cash and online payments; status lookup validates the mobile', async () => {
  const payload = {
    name: 'Test Customer',
    mob: '+919876543210',
    address: 'Test Address',
    eventType: 'Wedding',
    guestCount: 100,
    date: '2027-01-01',
    returnDate: '2027-01-02',
    advanceAmount: 0,
    payMode: 'Cash',
    items: []
  };
  const created = await request('/api/customer/bookings', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  // A utensil-rental booking must always contain at least one requested item.
  assert.equal(created.status, 400);
  const emptyCashError = await created.json();
  assert.match(emptyCashError.error, /बुकिंग विवरण सही भरें/);
  assert.ok(emptyCashError.details?.fieldErrors?.items?.length);

  const onlineWithoutItems = await request('/api/customer/bookings', {
    method: 'POST',
    body: JSON.stringify({ ...payload, mob: '9876543211', payMode: 'UPI', advanceAmount: 500, utrNumber: '123456789012' })
  });
  assert.equal(onlineWithoutItems.status, 400);
  assert.match(JSON.stringify((await onlineWithoutItems.json()).details), /ऑनलाइन एडवांस भुगतान/);

  const invalidMobile = await request('/api/customer/bookings/123456789012/status?mobile=123');
  assert.equal(invalidMobile.status, 400);
  const missingBooking = await request('/api/customer/bookings/123456789012/status?mobile=9876543210');
  assert.equal(missingBooking.status, 404);

  // Invalid and missing lookups count too; repeated ID/mobile guessing must be throttled.
  for (let i = 0; i < 28; i++) {
    await request('/api/customer/bookings/123456789012/status?mobile=9876543210');
  }
  const limited = await request('/api/customer/bookings/123456789012/status?mobile=9876543210');
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /15 मिनट/);
});

test('customer item bookings fail closed when the server stock catalog is unavailable', async () => {
  // Keep the request valid regardless of when CI runs; the API rejects past dates.
  const bookingDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const returnDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const response = await request('/api/customer/bookings', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Price Tamper Test',
      mob: '9876543212',
      address: 'Test Address',
      eventType: 'Wedding',
      guestCount: 50,
      date: bookingDate,
      returnDate,
      advanceAmount: 0,
      payMode: 'Cash',
      items: [{ name: 'Chair', qty: 1, rentPrice: 0, source: 'admin' }]
    })
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /stock catalog/);
});

test('admin-only booking list rejects missing token and accepts the configured token', async () => {
  const denied = await request('/api/customer/bookings');
  assert.equal(denied.status, 401);

  const allowed = await request('/api/customer/bookings', {
    headers: { 'x-admin-token': adminToken }
  });
  assert.equal(allowed.status, 200);
  const data = await allowed.json();
  assert.ok(Array.isArray(data.bookings));
  assert.ok(data.bookings.every(booking => booking && typeof booking.id !== 'undefined'));
});

test('concurrent OTP sends for one phone are serialized and cannot invalidate a delivered code', async () => {
  const send = () => request('/api/otp/send', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543213', channel: 'sms' })
  });
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const delivered = responses.find(response => response.status === 200);
  assert.match((await delivered.json()).demoOtp, /^\d{6}$/);
});

test('demo OTP is delivered only in development and verifies once', async () => {
  const sent = await request('/api/otp/send', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543210', channel: 'sms' })
  });
  assert.equal(sent.status, 200);
  const sentData = await sent.json();
  assert.match(sentData.demoOtp, /^\d{6}$/);

  const verified = await request('/api/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543210', otp: sentData.demoOtp })
  });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).verified, true);

  const replay = await request('/api/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543210', otp: sentData.demoOtp })
  });
  assert.equal(replay.status, 400);
});

test('concurrent OTP verification can succeed only once', async () => {
  const sent = await request('/api/otp/send', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543211', channel: 'sms' })
  });
  assert.equal(sent.status, 200);
  const { demoOtp } = await sent.json();
  const attempts = await Promise.all([
    request('/api/otp/verify', { method: 'POST', body: JSON.stringify({ phone: '9876543211', otp: demoOtp }) }),
    request('/api/otp/verify', { method: 'POST', body: JSON.stringify({ phone: '9876543211', otp: demoOtp }) })
  ]);
  const statuses = attempts.map(response => response.status).sort();
  assert.deepEqual(statuses, [200, 400]);
  const results = await Promise.all(attempts.map(response => response.json()));
  assert.equal(results.filter(result => result.verified === true).length, 1);
});

test('OTP locks after five invalid attempts and rejects the correct code afterward', async () => {
  const sent = await request('/api/otp/send', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543212', channel: 'sms' })
  });
  assert.equal(sent.status, 200);
  const { demoOtp } = await sent.json();
  for (let attempt = 0; attempt < 5; attempt++) {
    const invalid = await request('/api/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ phone: '9876543212', otp: '000000' === demoOtp ? '000001' : '000000' })
    });
    assert.equal(invalid.status, 400);
  }
  const locked = await request('/api/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ phone: '9876543212', otp: demoOtp })
  });
  assert.equal(locked.status, 400);
});

test('WhatsApp webhook verifies challenge and authenticates signed, idempotent events', async () => {
  const challenge = 'test-challenge-123';
  const verified = await request('/api/webhook?hub.mode=subscribe&hub.verify_token=test-webhook-verify-token&hub.challenge=' + challenge);
  assert.equal(verified.status, 200);
  assert.equal(await verified.text(), challenge);

  const denied = await request('/api/webhook?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=' + challenge);
  assert.equal(denied.status, 403);

  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      contacts: [{ wa_id: '919876543210', profile: { name: 'Test Customer' } }],
      messages: [{ id: 'wamid.test-message-001', from: '919876543210', type: 'text', text: { body: 'Booking enquiry' }, timestamp: String(Math.floor(Date.now()/1000)) }]
    } }] }]
  });
  const signature = 'sha256=' + crypto.createHmac('sha256', 'test-whatsapp-app-secret').update(Buffer.from(payload)).digest('hex');
  const send = () => request('/api/webhook', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body: payload });
  assert.equal((await request('/api/webhook', { method: 'POST', body: payload })).status, 401);
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);

  const inbox = await request('/api/whatsapp/inbox', { headers: { 'x-admin-token': adminToken } });
  assert.equal(inbox.status, 200);
  const data = await inbox.json();
  assert.equal(data.requests.filter(item => item.whatsappMessageId === 'wamid.test-message-001').length, 1);

  const inboxId = 'wa-' + crypto.createHash('sha256').update('wamid.test-message-001').digest('hex');
  const unauthorizedReply = await request('/api/whatsapp/inbox/' + inboxId + '/reply', {
    method: 'POST', body: JSON.stringify({ message: 'Test reply' })
  });
  assert.equal(unauthorizedReply.status, 401);

  const queuedReply = await request('/api/whatsapp/inbox/' + inboxId + '/reply', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({ message: 'Test reply', to: '919999999999' })
  });
  assert.equal(queuedReply.status, 200);
  const queuedData = await queuedReply.json();
  assert.equal(queuedData.ok, true);

  const outbox = await request('/api/whatsapp/outbox', { headers: { 'x-admin-token': adminToken } });
  assert.equal(outbox.status, 200);
  const outboxData = await outbox.json();
  const adminReply = outboxData.messages.find(item => item.id === queuedData.outboxId);
  assert.ok(adminReply, 'Admin reply must be persisted in the durable outbox');
  assert.equal(adminReply.direction, 'admin-reply');
  assert.equal(adminReply.toLast4, '3210', 'recipient must come from the stored inbox record, not request input');
});

test('payment UTR is admin-authenticated and exact retries return the original payment', async () => {
  await seedPaymentBooking('primary');
  const payload = {
    bookingId: '1234567890123',
    amount: 250,
    utr: 'TESTUTR123456',
    method: 'upi',
    phone: '9876543210'
  };
  const denied = await request('/api/payments/record-utr', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  assert.equal(denied.status, 401);

  const saved = await request('/api/payments/record-utr', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify(payload)
  });
  assert.equal(saved.status, 201);
  const savedData = await saved.json();
  assert.equal(savedData.payment.status, 'pending-verification');

  const duplicate = await request('/api/payments/record-utr', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify(payload)
  });
  assert.equal(duplicate.status, 200);
  const duplicateData = await duplicate.json();
  assert.equal(duplicateData.idempotent, true);
  assert.equal(duplicateData.payment.id, savedData.payment.id);

  const payment = savedData.payment;
  const verified = await request('/api/payments/' + payment.id + '/verify', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({ verified: true, note: 'Bank statement matched' })
  });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).payment.status, 'verified');

  const replay = await request('/api/payments/' + payment.id + '/verify', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({ verified: false, note: 'Attempted status change' })
  });
  assert.equal(replay.status, 409);
  assert.match((await replay.json()).error, /already been reviewed/);

  const pending = await request('/api/payments/pending', {
    headers: { 'x-admin-token': adminToken }
  });
  assert.equal(pending.status, 200);
  assert.equal((await pending.json()).payments.some(item => item.id === payment.id), false);
});

test('concurrent UPI review requests allow exactly one terminal decision', async () => {
  await seedPaymentBooking('concurrent');
  const saved = await request('/api/payments/record-utr', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({
      bookingId: 'concurrent-payment-review',
      amount: 375,
      utr: 'RACEUTR123456',
      method: 'upi',
      phone: '9876543214'
    })
  });
  assert.equal(saved.status, 201);
  const payment = (await saved.json()).payment;
  const decisions = await Promise.all([
    request('/api/payments/' + payment.id + '/verify', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken },
      body: JSON.stringify({ verified: true, note: 'Matched' })
    }),
    request('/api/payments/' + payment.id + '/verify', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken },
      body: JSON.stringify({ verified: false, note: 'Rejected' })
    })
  ]);
  assert.deepEqual(decisions.map(response => response.status).sort(), [200, 409]);
  const final = await request('/api/payments/' + payment.id + '/verify', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({ verified: false })
  });
  assert.equal(final.status, 409);
});

test('customer booking rejects impossible calendar dates instead of accepting regex-shaped dates', async () => {
  const payload = {
    name: 'Invalid Date Test',
    mob: '+919876543211',
    address: 'Test Address',
    eventType: 'Wedding',
    guestCount: 50,
    date: '2026-02-30',
    returnDate: '2026-03-02',
    advanceAmount: 0,
    payMode: 'Cash',
    items: []
  };
  const response = await request('/api/customer/bookings', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /बुकिंग विवरण सही भरें/);
});




test('unlisted Origin does not turn a same-origin API request into a server error', async () => {
  const response = await request('/api/customer/bookings', {
    method: 'POST',
    headers: { Origin: baseUrl },
    body: JSON.stringify({ name: 'Origin Test', items: [] })
  });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('CORS preflight permits the admin CRUD methods used by the frontend', async () => {
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const response = await fetch(baseUrl + '/api/customer/bookings/123', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://erp.example.test',
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type,x-admin-token'
      }
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://erp.example.test');
    assert.match(response.headers.get('access-control-allow-methods') || '', new RegExp('\\b' + method + '\\b'));
  }
});


test('admin booking edits reject impossible calendar dates before attempting storage lookup', async () => {
  const edited = await request('/api/customer/bookings/123456789012', {
    method: 'PUT',
    headers: { 'x-admin-token': adminToken },
    body: JSON.stringify({ date: '2026-02-30', source: 'customer-portal' })
  });
  assert.equal(edited.status, 400);
  assert.match((await edited.json()).error, /वास्तविक कैलेंडर तारीख/);
});

test('frontend Content Security Policy permits only the required inline legacy UI and trusted Firebase/CDN origins', async () => {
  const response = await request('/');
  assert.equal(response.status, 200);
  const csp = response.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src[^;]*'unsafe-inline'/);
  assert.match(csp, /script-src[^;]*https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(csp, /script-src[^;]*https:\/\/www\.gstatic\.com/);
  assert.match(csp, /style-src[^;]*https:\/\/accounts\.google\.com/);
  assert.match(csp, /script-src-attr 'unsafe-inline'/);
  assert.match(csp, /connect-src[^;]*https:\/\/\*\.firebaseio\.com/);
  assert.match(csp, /connect-src[^;]*wss:\/\/\*\.firebaseio\.com/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
});


test('customer and admin royal theme assets are served from the production static root', async () => {
  const html = await request('/');
  assert.equal(html.status, 200);
  const markup = await html.text();
  const themeAsset = markup.match(/href=["']\.?\/?(rk-reference-theme\.css\?v=\d+)["']/);
  assert.ok(themeAsset, 'The production HTML must reference the versioned royal theme stylesheet.');
  assert.match(markup, /applyRkDesign/);
  assert.match(markup, /rkDesignPreset/);

  const theme = await request('/' + themeAsset[1]);
  assert.equal(theme.status, 200);
  assert.match(theme.headers.get('content-type') || '', /text\/css/i);
  const css = await theme.text();
  assert.match(css, /#customerFirstPortal/);
  assert.match(css, /#adminPanel/);
  assert.match(css, /rk-theme-purple/);

  const hero = await request('/bartan-hero.svg');
  assert.equal(hero.status, 200);
  assert.match(hero.headers.get('content-type') || '', /image\/svg\+xml/i);
  assert.match(await hero.text(), /<svg[\s>]/i);
});


test('Android WebViewAssetLoader origin can call the API with Firebase bearer authorization', async () => {
  const origin = 'https://appassets.androidplatform.net';
  const response = await fetch(baseUrl + '/api/health', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  const allowedHeaders = String(response.headers.get('access-control-allow-headers') || '').toLowerCase();
  assert.match(allowedHeaders, /authorization/);
  assert.match(allowedHeaders, /content-type/);
});

test('untrusted cross-origin browser origins are not granted API access', async () => {
  const response = await fetch(baseUrl + '/api/health', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://untrusted.example',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  });
  // Express automatically answers unsupported OPTIONS requests with 200;
  // the security assertion is that no Access-Control-Allow-Origin is emitted.
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});


test('hosted ERP ignores stale saved backend URLs so Gmail admin login checks the current deployment', async () => {
  const response = await request('/');
  assert.equal(response.status, 200);
  const markup = await response.text();
  assert.match(markup, /if \(isHostedWebOrigin\) return window\.location\.origin;/);
  assert.match(markup, /Old localStorage values may/);
});

test('UTR submission rejects unknown bookings and mismatched booking sources', async () => {
  const headers={'x-admin-token':adminToken};
  const unknown=await request('/api/payments/record-utr',{method:'POST',headers,body:JSON.stringify({bookingId:'unknown-booking',bookingSource:'admin',amount:100,utr:'UNKNOWNUTR123',method:'upi'})});
  assert.equal(unknown.status,404);
  await seedPaymentBooking('source');
  const mismatch=await request('/api/payments/record-utr',{method:'POST',headers,body:JSON.stringify({bookingId:'source-scope-payment',bookingSource:'whatsapp',amount:100,utr:'MISMATCHUTR123',method:'upi'})});
  assert.equal(mismatch.status,404);
  const valid=await request('/api/payments/record-utr',{method:'POST',headers,body:JSON.stringify({bookingId:'source-scope-payment',bookingSource:'customer-portal',amount:100,utr:'VALIDSCOPEUTR123',method:'upi'})});
  assert.equal(valid.status,201);
  assert.equal((await valid.json()).payment.bookingSource,'customer-portal');
});


test('customer booking mutation endpoints reject a mismatched booking source', async () => {
  await seedCustomerBooking('1234567890125','whatsapp');
  const headers={'x-admin-token':adminToken};
  const edit=await request('/api/customer/bookings/1234567890125',{method:'PUT',headers,body:JSON.stringify({source:'customer-portal',name:'Wrong source'})});
  assert.equal(edit.status,409);
  const advance=await request('/api/customer/bookings/1234567890125/advance',{method:'PATCH',headers,body:JSON.stringify({source:'customer-portal',verified:true})});
  assert.equal(advance.status,409);
  const workflow=await request('/api/customer/bookings/1234567890125/workflow',{method:'PUT',headers,body:JSON.stringify({source:'customer-portal',status:'Confirmed'})});
  assert.equal(workflow.status,409);
  const status=await request('/api/customer/bookings/1234567890125/status',{method:'PATCH',headers,body:JSON.stringify({source:'customer-portal',status:'Confirmed'})});
  assert.equal(status.status,409);
  const wrongPayment=await request('/api/payments/record-utr',{method:'POST',headers,body:JSON.stringify({bookingId:'1234567890125',bookingSource:'customer-portal',amount:250,utr:'WRONGSOURCE123',method:'upi',phone:'9876543215'})});
  assert.equal(wrongPayment.status,404);
  const invalidPayment=await request('/api/payments/record-utr',{method:'POST',headers,body:JSON.stringify({bookingId:'not-a-booking',bookingSource:'whatsapp',amount:250,utr:'INVALIDID123',method:'upi',phone:'9876543215'})});
  assert.equal(invalidPayment.status,404);
});

test('customer advance verification is idempotent and blocks conflicting repeat decisions', async () => {
  const id='1234567890131',headers={'x-admin-token':adminToken};
  await seedCustomerBooking(id,'customer-portal');
  const route='/api/customer/bookings/'+id+'/advance';
  const first=await request(route,{method:'PATCH',headers,body:JSON.stringify({source:'customer-portal',verified:true})});
  assert.equal(first.status,200);
  const firstBody=await first.json();
  assert.equal(firstBody.booking.advancePaymentStatus,'verified');
  const retry=await request(route,{method:'PATCH',headers,body:JSON.stringify({source:'customer-portal',verified:true})});
  assert.equal(retry.status,200);
  assert.equal((await retry.json()).idempotent,true);
  const conflict=await request(route,{method:'PATCH',headers,body:JSON.stringify({source:'customer-portal',verified:false})});
  assert.equal(conflict.status,409);
});

test('legacy customer booking keys resolve by Booking ID and Source instead of returning a false 404', async () => {
  const id='1234567890126',headers={'x-admin-token':adminToken};
  const seeded=await request('/__test/seed-customer-booking',{method:'POST',headers,body:JSON.stringify({id,source:'whatsapp',recordKey:'legacy-'+id})});
  assert.equal(seeded.status,201);
  const listed=await request('/api/customer/bookings',{headers});
  assert.equal(listed.status,200);
  const records=(await listed.json()).bookings;
  assert.ok(records.some(row=>String(row.id)===id&&row.source==='whatsapp'));
  const confirmed=await request('/api/customer/bookings/'+id+'/status',{method:'PATCH',headers,body:JSON.stringify({source:'whatsapp',status:'Confirmed'})});
  assert.equal(confirmed.status,200);
  const booking=(await confirmed.json()).booking;
  assert.equal(String(booking.id),id);
  assert.equal(booking.status,'Confirmed');
  const publicStatus=await request('/api/customer/bookings/'+id+'/status?mobile=9876543210',{headers:{'x-forwarded-for':'203.0.113.32'}});
  assert.equal(publicStatus.status,200);
  assert.equal((await publicStatus.json()).booking.status,'Confirmed');
});

 
test('booking workflow enforces dispatch and return quantity/date invariants end to end', async () => {
  const id = '1234567898765';
  await seedCustomerBooking(id, 'customer-portal', 'workflow-invariants');
  const headers = { 'x-admin-token': adminToken };
  const item = {
    name: 'Steel Thali', qty: 10, rentPrice: 5, missingCharge: 20,
    source: 'third-party', partyName: 'Workflow Test Vendor', returnedQty: 0, missingQty: 0
  };
  const update = async payload => request(`/api/customer/bookings/${id}/workflow`, {
    method: 'PUT', headers, body: JSON.stringify({ source: 'customer-portal', ...payload })
  });

  const overDispatch = await update({
    status: 'Confirmed', items: [item],
    dispatchEntries: [{ itemIndex: 0, itemName: item.name, qty: 11, date: '2026-12-14', unitRent: 5, source: 'third-party', partyName: item.partyName }]
  });
  assert.equal(overDispatch.status, 400, 'dispatch cannot exceed the booked quantity');

  const dispatchEntries = [{
    itemIndex: 0, itemName: item.name, qty: 10, date: '2026-12-14',
    unitRent: 5, source: 'third-party', partyName: item.partyName
  }];
  const dispatched = await update({ status: 'Dispatched', items: [item], dispatchEntries, lastDispatchDate: '2026-12-14' });
  assert.equal(dispatched.status, 200);

  const overReturn = await update({
    status: 'Partially Returned', items: [{ ...item, returnedQty: 11, missingQty: 0 }], dispatchEntries,
    returnEntries: [{ date: '2026-12-14', mode: 'PARTIAL', items: [{ itemIndex: 0, itemName: item.name, qty: 11, source: 'third-party', partyName: item.partyName }] }]
  });
  assert.equal(overReturn.status, 400, 'return cannot exceed actual dispatched quantity');

  const earlyReturn = await update({
    status: 'Partially Returned', items: [{ ...item, returnedQty: 5, missingQty: 5 }], dispatchEntries,
    returnEntries: [{ date: '2026-12-13', mode: 'PARTIAL', items: [{ itemIndex: 0, itemName: item.name, qty: 5, source: 'third-party', partyName: item.partyName }] }]
  });
  assert.equal(earlyReturn.status, 400, 'return cannot predate the dispatch');

  const sourceMismatchWithoutItemName = await update({
    status: 'Partially Returned', items: [{ ...item, returnedQty: 1, missingQty: 9 }], dispatchEntries,
    returnEntries: [{ date: '2026-12-14', mode: 'PARTIAL', items: [{ itemIndex: 0, qty: 1, source: 'admin' }] }]
  });
  assert.equal(sourceMismatchWithoutItemName.status, 400, 'return source must match even when the optional itemName is omitted');
  assert.match((await sourceMismatchWithoutItemName.json()).error, /stock source/);

  const partialEntries = [{ date: '2026-12-14', mode: 'PARTIAL', items: [{ itemIndex: 0, itemName: item.name, qty: 5, source: 'third-party', partyName: item.partyName }] }];
  const partial = await update({
    status: 'Partially Returned', items: [{ ...item, returnedQty: 5, missingQty: 5 }],
    dispatchEntries, returnEntries: partialEntries, lastReturnDate: '2026-12-14'
  });
  assert.equal(partial.status, 200, 'a valid partial return should save');

  const completed = await update({
    status: 'Returned', items: [{ ...item, returnedQty: 8, missingQty: 2 }], dispatchEntries,
    returnEntries: [...partialEntries, { date: '2026-12-14', mode: 'FINAL', items: [{ itemIndex: 0, itemName: item.name, qty: 3, source: 'third-party', partyName: item.partyName }] }],
    lastDispatchDate: '2026-12-14', lastReturnDate: '2026-12-14', actualReturnDate: '2026-12-14',
    fullyReturnedAt: '2026-12-14T12:00:00.000Z', partPayments: [{ amount: 500, method: 'Cash', date: '2026-12-14', note: 'sandbox fixture' }],
    totalPaid: 500, paidAmt: 500, dueAmount: 0
  });
  assert.equal(completed.status, 200, 'a valid final return and payment snapshot should save');
  const result = await completed.json();
  assert.equal(result.booking.status, 'Returned');
  assert.equal(result.booking.items[0].returnedQty, 8);
  assert.equal(result.booking.items[0].missingQty, 2);
  assert.equal(result.booking.dispatchEntries.length, 1);
  assert.equal(result.booking.returnEntries.length, 2);
  assert.equal(result.booking.partPayments[0].amount, 500);
});
