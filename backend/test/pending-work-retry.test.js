import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('critical batch writes require online authenticated Firebase before changing local data', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /const browserOnline = typeof navigator !== 'undefined' && navigator\.onLine/);
  assert.match(body, /firebase\.auth\(\)\.currentUser/);
  assert.ok(body.indexOf('if(!authenticated)') < body.indexOf('safeSetStorageBatch(entries)'));
  assert.match(body, /कोई बदलाव सेव नहीं किया गया/);
});

test('settings and image changes use the same Firebase-confirmed critical batch path', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  const body = html.slice(start, end);
  assert.doesNotMatch(body, /flushPendingCloudSync\(\);\s*return true/);
  assert.doesNotMatch(body, /entries\.every\(\(\[key\]\)=>key==='softwareSettings'\)/);
  assert.match(body, /commitCloudSyncUpdates\(updates,expectedBaseline,options\)/);
});

test('a Firebase failure restores the previous local snapshot and never reports a queued save', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  const body = html.slice(start, end);
  assert.match(body, /if\(cloudBatchCommitted\)/);
  assert.match(body, /for \(const \[key, previous\] of snapshots\)/);
  assert.doesNotMatch(body, /scheduleRkPendingWorkRetry\(\)/);
  assert.doesNotMatch(body, /return true;\s*\}\s*\/\/ Queue validation failed/);
});

test('legacy pending data is not silently replayed on reconnect or tab visibility changes', () => {
  assert.doesNotMatch(html, /window\.addEventListener\('online',\s*\(\)\s*=>\s*\{\s*flushPendingCloudSync\(\)/);
  assert.doesNotMatch(html, /visibilitychange',[^\n]*flushPendingCloudSync/);
});

test('advanced settings and hosting QR wait for Firebase-confirmed settings persistence', () => {
  const start = html.indexOf('async function saveAdvancedSettings()');
  const end = html.indexOf('window.generateHostingQr=', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /await safeSetStorageBatchAndConfirmCloud\(\[\['softwareSettings',s\]\]\)/);
  assert.doesNotMatch(body, /localStorage\.setItem\('softwareSettings'/);
  assert.match(html, /window\.generateHostingQr=async function\(\)\{\s*if\(!await saveAdvancedSettings\(\)\)return/);
});

test('generic cache mirroring never creates new offline queue entries', () => {
  const start = html.indexOf('function syncToCloud(key, value)');
  const end = html.indexOf("window.addEventListener('online', updateRkSyncStatus)", start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /if \(!firebaseConfig\.databaseURL \|\| !navigator\.onLine/);
  assert.match(body, /नया डेटा Offline Queue में नहीं डाला गया/);
  assert.doesNotMatch(body, /localStorage\.setItem\('rkPendingCloudSync'/);
  assert.doesNotMatch(body, /localStorage\.setItem\('rkPendingCloudBase'/);
  assert.doesNotMatch(html, /function compactPendingCloudQueue\(/);
  assert.doesNotMatch(html, /function queuePendingCloudBatch\(/);
});
