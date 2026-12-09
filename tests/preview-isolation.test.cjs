const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

let child;
let baseUrl;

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
      NODE_ENV: 'production',
      VERCEL_ENV: 'preview',
      PORT: String(port),
      FIREBASE_SERVICE_ACCOUNT_JSON: '',
      FIREBASE_DATABASE_URL: '',
      WHATSAPP_ACCESS_TOKEN: 'preview-must-never-use-this-token',
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_APP_SECRET: '',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: ''
    },
    stdio: 'ignore'
  });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error('Preview backend exited before becoming ready.');
    try {
      const response = await fetch(baseUrl + '/health');
      if (response.ok) { ready = true; break; }
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'Preview backend did not become ready within five seconds.');
});

after(async () => {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 2000))
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
});

test('Preview runs on isolated in-memory storage without Firebase production credentials', async () => {
  const response = await request('/ready');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.environment, 'preview');
  assert.equal(data.persistentDatabaseReady, false);
  assert.equal(data.databaseProbe, 'not_configured');
});

test('Preview demo session grants only the preview demo API identity', async () => {
  const response = await request('/api/admin/session', {
    headers: { Authorization: 'Bearer demo-preview-token' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, scope: 'admin' });
});

test('Preview WhatsApp inbox and outbox use isolated memory data', async () => {
  const headers = { Authorization: 'Bearer demo-preview-token' };
  const [inbox, outbox] = await Promise.all([
    request('/api/whatsapp/inbox', { headers }),
    request('/api/whatsapp/outbox', { headers })
  ]);
  assert.equal(inbox.status, 200);
  assert.deepEqual((await inbox.json()).requests, []);
  assert.equal(outbox.status, 200);
  assert.deepEqual((await outbox.json()).messages, []);
});

test('Preview rejects outbound WhatsApp even if messaging credentials are accidentally present', async () => {
  const response = await request('/api/whatsapp/send', {
    method: 'POST',
    headers: { Authorization: 'Bearer demo-preview-token' },
    body: JSON.stringify({ to: '+919876543210', message: 'Preview isolation test' })
  });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /disabled in Vercel Preview Demo Mode/);
});

test('Preview webhook does not accept unsigned Meta events', async () => {
  const response = await request('/api/webhook', {
    method: 'POST',
    body: JSON.stringify({ object: 'whatsapp_business_account', entry: [] })
  });
  assert.equal(response.status, 401);
});
