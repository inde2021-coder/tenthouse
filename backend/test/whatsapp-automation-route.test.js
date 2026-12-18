import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { createWhatsAppOutboxSweepHandler } from '../src/whatsapp-automation-route.js';

async function requestRoute({ settings, env, runSweep }) {
  const app = express();
  app.get('/api/cron/whatsapp-outbox/github-actions', createWhatsAppOutboxSweepHandler({
    getSettings: async () => settings,
    env,
    runSweep
  }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    return await fetch(`http://127.0.0.1:${server.address().port}/api/cron/whatsapp-outbox/github-actions`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('cron API route does not sweep when Admin permission is off', async () => {
  let sweepCalls = 0;
  const response = await requestRoute({
    settings: { whatsappOutboxAutomationEnabled: false },
    env: { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' },
    runSweep: async () => { sweepCalls++; }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true, disabled: true, reason: 'whatsapp-automation-disabled',
    processed: 0, results: [], paymentReminders: { considered: 0, results: [] }
  });
  assert.equal(sweepCalls, 0);
});

test('cron API route does not sweep when deployment kill switch is off', async () => {
  let sweepCalls = 0;
  const response = await requestRoute({
    settings: { whatsappOutboxAutomationEnabled: true },
    env: { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'false' },
    runSweep: async () => { sweepCalls++; }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).disabled, true);
  assert.equal(sweepCalls, 0);
});

test('cron API route sweeps only when both independent gates are enabled', async () => {
  let sweepCalls = 0;
  const response = await requestRoute({
    settings: { whatsappOutboxAutomationEnabled: true },
    env: { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' },
    runSweep: async res => {
      sweepCalls++;
      return res.json({ ok: true, processed: 0, results: [], paymentReminders: { considered: 0, results: [] } });
    }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  assert.equal(sweepCalls, 1);
});

test('cron API route fails closed when durable Admin settings cannot be read', async () => {
  let sweepCalls = 0;
  const response = await requestRoute({
    settings: null,
    env: { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' },
    runSweep: async () => { sweepCalls++; }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).disabled, true);
  assert.equal(sweepCalls, 0);
});

test('cron API route returns service unavailable if settings storage throws', async () => {
  const app = express();
  app.get('/api/cron/whatsapp-outbox/github-actions', createWhatsAppOutboxSweepHandler({
    getSettings: async () => { throw new Error('Firebase unavailable'); },
    env: { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' },
    runSweep: async () => { throw new Error('must not run'); }
  }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/cron/whatsapp-outbox/github-actions`);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Firebase unavailable/);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
