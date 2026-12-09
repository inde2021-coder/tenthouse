const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
function ids(source) {
  const embedded = [...source.matchAll(/<(?:script|style)\b([^>]*)>/gi)]
    .flatMap(match => [...match[1].matchAll(/\bid=["']([^"']+)["']/gi)].map(id => id[1]));
  const markup = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const visible = [...markup.matchAll(/\bid=["']([^"']+)["']/gi)].map(match => match[1]);
  return [...embedded, ...visible];
}
test('all deployable HTML entrypoints have unique element IDs', () => {
  const sources = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  for (const [index, source] of sources.entries()) {
    const all = ids(source);
    const duplicates = [...new Set(all.filter((id, i) => all.indexOf(id) !== i))];
    assert.deepEqual(duplicates, [], `${files[index]} contains duplicate IDs: ${duplicates.join(', ')}`);
  }
  assert.equal(sources[0], sources[1]);
  assert.equal(sources[0], sources[2]);
});
