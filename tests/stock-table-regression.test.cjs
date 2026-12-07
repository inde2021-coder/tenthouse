const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('stock HSN validation accepts 4–8 digit numeric codes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /\^\\d\{4,8\}\$/);
  assert.doesNotMatch(html, /\\\\\\\\d\{4,8\}/);
});

test('table hover keeps readable foreground and stable background', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /rk-table-row-hover-readability-fix/);
  assert.match(html, /color:\s*#edf3ff\s*!important/);
  assert.match(html, /filter:\s*none\s*!important/);
});
