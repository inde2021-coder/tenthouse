/** DEVELOPER NOTE (हिंदी): Dispatch/Return को केवल local queue में लिखे जाने पर Firebase success नहीं दिखना चाहिए। */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'backend', 'public', 'index.html'), 'utf8');

test('Dispatch and Return distinguish Firebase-confirmed persistence from local pending sync', () => {
  assert.match(html, /globalThis\.__rkLastInventoryCloudConfirmed===true\?'Dispatch Firebase में सेव हुआ/);
  assert.match(html, /Dispatch इस डिवाइस में सुरक्षित है, लेकिन Firebase Sync Pending है/);
  assert.match(html, /globalThis\.__rkLastInventoryCloudConfirmed===true\?\(fullyReturned\?/);
  assert.match(html, /Return इस डिवाइस में सुरक्षित है, लेकिन Firebase Sync Pending है/);
});
