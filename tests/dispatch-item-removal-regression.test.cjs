/** DEVELOPER NOTE (हिंदी): Dispatch item removal regression; selected row/item delete action और rendered rows का synchronization verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('removing a pending Dispatch item preserves all booking item-index histories', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  const scriptStart = page.indexOf('<script id="rk-dispatch-itemized-v2">');
  const start = page.indexOf("document.addEventListener('click',async function(event){", scriptStart);
  const end = page.indexOf('function ensureActions(){', start);
  assert.ok(scriptStart >= 0 && start > scriptStart && end > start, 'Dispatch item removal handler must be present');
  const handler = page.slice(start, end);
  assert.match(handler, /hasSelectedDispatch/, 'an item with dispatch history must not be deleted');
  assert.match(handler, /hasSelectedReturn/, 'an item with return history must not be deleted');
  assert.match(handler, /hasSelectedMissing/, 'an item with missing history must not be deleted');
  assert.match(handler, /target\.returnEntries\)[\s\S]*?oldIndex>index/, 'remaining return history indexes must shift with item deletion');
  assert.match(handler, /target\.dispatchEntries\)[\s\S]*?oldIndex>index/, 'remaining dispatch history indexes must shift with item deletion');
  assert.match(handler, /missingRowsChanged/, 'missing-item history must be detected for remapping');
  assert.match(handler, /itemIndex=oldIndex-1/, 'missing-item indexes must shift with item deletion');
  assert.match(handler, /id:String/, 'missing-item record IDs must shift with their indexes');
  assert.match(handler, /writes\.push\(\['missingItemsDatabase'/, 'booking and missing-item history must persist in one confirmed batch');
  assert.match(handler, /safeSetStorageBatchAndConfirmCloud/, 'item removal must wait for Firebase confirmation');
});
