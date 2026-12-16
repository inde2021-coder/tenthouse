/** DEVELOPER NOTE (हिंदी): Return workflow rollback regression; Backend API sync विफल होने पर Booking, Admin Stock, Vendor Stock और Missing Items को एक ही atomic persistence helper से restore करना आवश्यक है। */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'backend', 'public', 'index.html'), 'utf8');

test('customer/WhatsApp Return workflow failure restores all inventory datasets through the atomic persistence helper', () => {
  const start = html.indexOf('async function completeManualReturnProcess(){');
  const end = html.indexOf('let currentDocumentItems = [];', start);
  assert.ok(start >= 0 && end > start, 'complete Return workflow handler must exist');
  const handler = html.slice(start, end);
  const failure = handler.indexOf('if(!remoteSaved)');
  assert.ok(failure >= 0, 'remote workflow failure branch must exist');
  const rollback = handler.slice(failure, handler.indexOf('loadAllFirebaseData();return;', failure) + 'loadAllFirebaseData();return;'.length);
  assert.match(rollback, /await persistInventoryBatch\(\[\['softwareBookings',previousState\.bookings\],\['realStockDatabase',previousState\.adminStock\],\['thirdPartyDatabase',previousState\.vendorStock\],\['missingItemsDatabase',previousState\.missing\]\]\)/, 'all four datasets must be restored atomically');
  assert.doesNotMatch(rollback, /safeSetStorageBatch\(/, 'non-atomic local-only rollback must not be used');
  assert.match(rollback, /if\(!rollbackSaved\)/, 'failed rollback must stop and show an explicit error');
  assert.match(rollback, /दुबारा Return दर्ज न करें/, 'operator must be warned not to duplicate a return after rollback failure');
});
