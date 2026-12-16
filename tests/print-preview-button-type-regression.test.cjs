/** DEVELOPER NOTE (हिंदी): Generated slip/print preview buttons must never inherit a surrounding form's submit behavior. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('all authored and generated frontend buttons declare an explicit button type', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  const buttons = [...html.matchAll(/<button\b([^>]*)>/gi)];
  assert.ok(buttons.length >= 100, 'button audit must inspect authored and generated controls');
  const missing = buttons
    .filter(match => !/\btype\s*=\s*["'](?:button|submit|reset)["']/i.test(match[1]))
    .map(match => html.slice(match.index, match.index + 180));
  assert.deepEqual(missing, [], 'every button must explicitly declare type=button, submit, or reset');
});
