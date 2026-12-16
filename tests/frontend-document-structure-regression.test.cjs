/** DEVELOPER NOTE (हिंदी): Ensure the large legacy frontend remains structurally valid HTML. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function inspectDocument(source) {
  let index = 0;
  let rawTag = '';
  const divStack = [];
  const ids = new Set();
  const duplicateIds = [];
  let strayStyleClosings = 0;
  while (index < source.length) {
    if (rawTag) {
      const close = new RegExp('<\\/' + rawTag + '\\s*>', 'ig');
      close.lastIndex = index;
      const match = close.exec(source);
      assert.ok(match, 'unclosed ' + rawTag + ' element');
      rawTag = '';
      index = close.lastIndex;
      continue;
    }
    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      assert.notEqual(end, -1, 'HTML comment must close');
      index = end + 3;
      continue;
    }
    if (source[index] !== '<') { index += 1; continue; }
    const match = source.slice(index).match(/^<\\s*(\\/)?\\s*([a-zA-Z][\\w:-]*)([\\s\\S]*?)>/);
    if (!match) { index += 1; continue; }
    const closing = Boolean(match[1]);
    const tag = match[2].toLowerCase();
    const attrs = match[3];
    if (tag === 'div') {
      if (closing) {
        assert.ok(divStack.length, 'stray </div> at character ' + index);
        divStack.pop();
      } else {
        divStack.push(index);
      }
    }
    if (tag === 'style' && closing) strayStyleClosings += 1;
    if (!closing) {
      const id = attrs.match(/\\bid\\s*=\\s*(["'])(.*?)\\1/i);
      if (id) {
        if (ids.has(id[2])) duplicateIds.push(id[2]);
        ids.add(id[2]);
      }
      if (tag === 'script' || tag === 'style') rawTag = tag;
    }
    index += match[0].length;
  }
  assert.equal(divStack.length, 0, 'all div elements must be closed');
  assert.deepEqual(duplicateIds, [], 'DOM id attributes must be unique');
  assert.equal(strayStyleClosings, 0, 'style closing tags must be paired with opening tags');
}

test('frontend document has balanced div/style elements and unique IDs', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  inspectDocument(html);
});
