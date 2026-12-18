import test from 'node:test';
import assert from 'node:assert/strict';

// Import the real Express application without opening its production listener.
process.env.VERCEL = '1';
process.env.VERCEL_ENV = 'preview';
process.env.NODE_ENV = 'test';
const { default: app } = await import('../src/server.js');

async function withServer(run) {
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('Preview health endpoint responds with the real API service identity', async () => {
  await withServer(async base => {
    const response = await fetch(base + '/api/health');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.service, 'rk-tent-house-erp-api');
    assert.ok(Number.isFinite(Date.parse(body.time)));
  });
});

test('Preview readiness endpoint reports non-production readiness without claiming Firebase persistence', async () => {
  await withServer(async base => {
    const response = await fetch(base + '/api/ready');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.environment, 'preview');
    assert.ok(typeof body.persistentDatabaseReady === 'boolean');
    assert.ok(['not_configured', 'skipped_non_production'].includes(body.databaseProbe));
    assert.equal(body.persistentDatabaseReady, body.databaseProbe === 'skipped_non_production');
  });
});
