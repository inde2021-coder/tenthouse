/** DEVELOPER NOTE (हिंदी): HTML duplicate-ID detector; IDs को JavaScript, labels और tests refer करते हैं, इसलिए duplicate IDs accessibility और event targeting बिगाड़ते हैं। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];

function removeEmbeddedContent(source) {
  const lower = source.toLowerCase();
  let cursor = 0;
  let result = '';
  while (cursor < source.length) {
    const scriptStart = lower.indexOf('<script', cursor);
    const styleStart = lower.indexOf('<style', cursor);
    let start = -1;
    let tag = '';
    if (scriptStart !== -1 && (styleStart === -1 || scriptStart < styleStart)) {
      start = scriptStart;
      tag = 'script';
    } else if (styleStart !== -1) {
      start = styleStart;
      tag = 'style';
    }
    if (start === -1) {
      result += source.slice(cursor);
      break;
    }
    result += source.slice(cursor, start);
    const openingEnd = lower.indexOf('>', start);
    if (openingEnd === -1) {
      result += source.slice(start);
      break;
    }
    const closingStart = lower.indexOf('</' + tag, openingEnd + 1);
    if (closingStart === -1) {
      cursor = source.length;
      break;
    }
    const closingEnd = lower.indexOf('>', closingStart);
    if (closingEnd === -1) {
      cursor = source.length;
      break;
    }
    cursor = closingEnd + 1;
  }
  return result;
}

function ids(source) {
  const embedded = [...source.matchAll(/<(?:script|style)\b([^>]*)>/gi)]
    .flatMap(match => [...match[1].matchAll(/\bid=["']([^"']+)["']/gi)].map(id => id[1]));
  const markup = removeEmbeddedContent(source);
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
