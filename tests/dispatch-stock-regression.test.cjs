/** DEVELOPER NOTE (हिंदी): Dispatch stock source regression; admin stock snapshot, reservation quantity और public customer stock के अंतर को सुरक्षित रखती है। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Dispatch selectors refresh after the latest Firebase stock snapshot is loaded', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.match(page, /function loadStockDropdowns\(\)[\s\S]*?const rows=id==='adminAddStockSelect'[\s\S]*?Number\.isSafeInteger\(Number\(item\?\.qty\)\)&&Number\(item\.qty\)>0/,
    'Dispatch dropdown must be populated from valid, available Owner Stock');
  assert.match(page, /stock=normalizeStockRows\(safeGetStorage\('realStockDatabase', \[\]\)\);[\s\S]{0,400}loadStockDropdowns\(\);/,
    'Dispatch dropdown must refresh after asynchronous Firebase stock loading');
});

test('Dispatch add resolves legacy name/nameEn rows and validates available quantity', () => {
  const page = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  assert.match(page, /const stockItem=stockRows\.find\(row=>\[row\.name,row\.nameEn,row\.item\]/,
    'selected item lookup must support legacy stock name fields');
  assert.match(page, /if\(qty>available\)/,
    'adding a dispatch item must not exceed available Owner Stock');
  assert.match(page, /const canonicalName=String\(stockItem\.name\|\|stockItem\.nameEn\|\|stockItem\.item/,
    'booking items must store the same canonical name used by dispatch deduction');
  assert.match(page, /const stockRow=adminStock\.find\(row=>\[row\.name,row\.nameEn,row\.item\]/,
    'dispatch completion must resolve the same legacy stock name fields');
  assert.match(page, /list\.find\(y=>\[y\.name,y\.nameEn,y\.item\]/,
    'stock deduction must match by canonical name rather than only row.name');
});

test('Dispatch recovers the authoritative Admin stock snapshot before reading inventory', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(page, /let adminStock=safeGetStorage\('realStockDatabase',\[\]\);\s*if\(!Array\.isArray\(adminStock\)\)adminStock=normalizeStockRows\(adminStock\);\s*const needsAdminInventory=items\.some\([\s\S]*?fetchAuthoritativeAdminStockSnapshotIfMissing/,
    'dispatch must recover the full private stock snapshot instead of treating an empty local cache as zero stock');
});
