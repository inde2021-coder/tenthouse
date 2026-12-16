const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.resolve(__dirname, '../backend/public/index.html'), 'utf8');
const staticMarkup = html
  .replace(/<script\\b[\\s\\S]*?<\\/script>/gi, '')
  .replace(/<style\\b[\\s\\S]*?<\\/style>/gi, '')
  .replace(/<!--[\\s\\S]*?-->/g, '');

test('static customer and admin DOM contains no duplicate element IDs', () => {
  const ids = [...staticMarkup.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/gi)]
    .map(match => match[1].trim()).filter(Boolean);
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  assert.deepEqual([...duplicates], []);
  assert.ok(ids.length >= 200, 'integrity audit should cover the complete static ERP interface');
});

test('every static button declares an explicit type to avoid accidental form submits', () => {
  const buttons = [...staticMarkup.matchAll(/<button\\b([^>]*)>/gi)];
  assert.ok(buttons.length >= 70, 'integrity audit should cover customer and admin buttons');
  const missingType = buttons
    .filter(match => !/\\btype\\s*=\\s*["'](?:button|submit|reset)["']/i.test(match[1]))
    .map(match => match[0]);
  assert.deepEqual(missingType, []);
});
