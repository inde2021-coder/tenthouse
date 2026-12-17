import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('pending work has bounded exponential retry instead of waiting only for page or network events', () => {
  assert.match(html, /function scheduleRkPendingWorkRetry\(\)/);
  assert.match(html, /Math\.min\(60000,1000\*Math\.pow\(2,Math\.min\(rkPendingWorkRetryAttempt,6\)\)\)/);
  assert.match(html, /rkPendingWorkRetryTimer=setTimeout\(async\(\)=>/);
  assert.match(html, /Promise\.allSettled\(\[flushPendingCloudSync\(\),flushPendingCustomerWorkflowSync\(\)\]\)/);
});

test('cloud and customer workflow queues prevent overlapping flush operations', () => {
  assert.match(html, /if\(rkPendingCloudFlushInFlight\)return false/);
  assert.match(html, /rkPendingCloudFlushInFlight=true/);
  assert.match(html, /if\(rkPendingWorkflowFlushInFlight\)return false/);
  assert.match(html, /rkPendingWorkflowFlushInFlight=true/);
});

test('failed cloud writes and queued customer workflows schedule another attempt', () => {
  assert.match(html, /Pending काम अपने-आप दोबारा भेजा जाएगा।','warning'\);scheduleRkPendingWorkRetry\(\);return false/);
  assert.match(html, /if\(!remove\)scheduleRkPendingWorkRetry\(\)/);
  assert.match(html, /if\(Object\.keys\(safeGetStorage\('rkPendingCustomerWorkflowSync',\{\}\)\)\.length\)scheduleRkPendingWorkRetry\(\)/);
});

test('inventory batch remains queued before cloud commit and schedules retry after transient failure', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /queuedBatchId=queuePendingCloudBatch\(entries,expectedBaseline\)/);
  assert.match(body, /scheduleRkPendingWorkRetry\(\)/);
});

test('one failing customer workflow does not block later queued bookings', () => {
  const start = html.indexOf('async function flushPendingCustomerWorkflowSyncOnce()');
  const end = html.indexOf('async function flushPendingCustomerWorkflowSync(){', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /if\(!synced\)continue/);
  assert.doesNotMatch(body, /if\(!synced\)break/);
});

test('settings and image edits queue cloud sync but return after the local save', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  const body = html.slice(start, end);
  assert.match(body, /if\(entries\.every\(\(\[key\]\)=>key==='softwareSettings'\)\)/);
  assert.match(body, /queuePendingCloudBatch\(entries,expectedBaseline\)/);
  assert.match(body, /flushPendingCloudSync\(\);\s*return true/);
});
