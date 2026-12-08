const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Admin hero label stays compact and all shipped pages stay synchronized', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  assert.ok(pages[0].includes('rk-admin-hero-kicker">ADMIN PANEL<'), 'admin label should be compact');
  assert.doesNotMatch(pages[0], /RADHE KRISHN TENT HOUSE · ADMIN/);
});

test('Stock list preserves legacy Firebase map item names and refreshes from latest snapshot', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];

  assert.match(page, /function normalizeStockRows\(value\)[\s\S]*?return Object\.entries\(value\)\.map\(\(\[key, record\]\) => \{[\s\S]*?name: key, nameEn: key, qty: record/);
  assert.match(page, /cloudKey === 'stock' \? normalizeCloudSyncMergeValue\('stock', value\)/,
    'stock maps must not be flattened into anonymous values during cloud writes');
  assert.match(page, /localKey === 'realStockDatabase' \? normalizeStockRows\(remoteValue\)/,
    'Firebase snapshots must restore stock item names before rendering');
  assert.match(page, /localKey==='realStockDatabase'\?normalizeStockRows\(committedValue\)/,
    'merged stock commits must refresh the local row collection without losing names');

  const start = page.indexOf('async function loadRealStockList()');
  const end = page.indexOf('\n        }', start);
  const loader = page.slice(start, end);
  assert.match(loader, /__rkStockListRenderRequest/,
    'a stale asynchronous render must not overwrite a newer stock snapshot');
  assert.match(loader, /stock=normalizeStockRows\(safeGetStorage\('realStockDatabase', \[\]\)\)/,
    'the final table render must use the latest local snapshot after async persistence');
  assert.match(page, /function loadAllFirebaseData\(\) \{[\s\S]*?loadRealStockList\(\)/,
    'the stock table must refresh whenever the ERP Firebase snapshot is applied');
});
