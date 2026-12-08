const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function sourceBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, 'expected source range must exist');
  return html.slice(start, end);
}

test('online Inventory batch is durably queued as one atomic unit before Firebase commit', () => {
  const queue = sourceBetween('function queuePendingCloudBatch(entries, expectedBaseline)', 'function syncToCloud(key, value)');
  const batch = sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', 'function safeSetStorageBatch(entries)');
  assert.match(queue, /const batchId=crypto\.randomUUID\(\)/);
  assert.match(queue, /batches\.push\(\{id:batchId,updates,baseline:/);
  assert.match(queue, /return batchId/);
  assert.match(batch, /queuedBatchId=queuePendingCloudBatch\(entries,expectedBaseline\)/);
  assert.match(batch, /commitCloudSyncUpdates\(updates,expectedBaseline\)/);
  assert.match(batch, /filter\(batch=>batch\.id!==queuedBatchId\)/);
});

test('failed online Inventory batch remains local and queued; stale rollback values are never sent to Firebase', () => {
  const batch = sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', 'function safeSetStorageBatch(entries)');
  assert.match(batch, /if\(queuedBatchId\)\{[\s\S]*?पूरा batch एक साथ दोबारा भेजा जाएगा[\s\S]*?return true;/);
  assert.doesNotMatch(batch, /syncToCloud\(key,oldValue\)/);
  assert.doesNotMatch(batch, /Firebase में पूरा Inventory batch सेव नहीं हुआ/);
  assert.match(batch, /Validation or queue persistence failed before any cloud request/);
});
