/** DEVELOPER NOTE (हिंदी): Dispatch slip print source regression; printed content authoritative dispatch rows से आए, unrelated screen controls से नहीं। */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
test('Dispatch slip accepts an optional booking source and defaults safely', () => {
  for (const file of files) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const start = html.indexOf('function printDispatchSlip(id) {');
    const end = html.indexOf('function printReturnSlip', start);
    assert.ok(start >= 0 && end > start, `${file}: dispatch print function is present`);
    const body = html.slice(start, end);
    assert.match(body, /const source=arguments\.length>1\?arguments\[1\]:'';/);
    assert.match(body, /!source\s*\|\|\s*bookingSourceKey\(x\)/);
  }
});
