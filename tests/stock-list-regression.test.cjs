/** DEVELOPER NOTE (हिंदी): Stock list regression suite; import, normalization, sorting/rendering, quantity/rate fields और duplicate rows के behavior को सुरक्षित रखें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Single canonical HTML and temporary compatibility pages stay synchronized', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'temporary test aliases must match the canonical HTML');
  assert.ok(pages[0].includes('class="rk-admin-top-brand"'), 'admin branding should use the single top banner');
  assert.ok(pages[0].includes('<h1>बर्तन किराया प्रबंधन</h1>'), 'top banner should have the concise Hindi heading');
  assert.doesNotMatch(pages[0], /class="rk-admin-hero"/, 'duplicate lower hero must stay removed');
});

test('Stock list preserves legacy Firebase map item names and refreshes from latest snapshot', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];

  assert.ok(page.includes('function normalizeStockRows(value)'), 'legacy stock map normalizer must exist');
  assert.ok(page.includes('id: key, name: key, nameEn: key, qty: record'), 'primitive stock maps must retain item key and ID');
  assert.ok(page.includes("cloudKey === 'stock' ? normalizeCloudSyncMergeValue('stock', value)"),
    'stock maps must not be flattened into anonymous values during cloud writes');
  assert.ok(page.includes("localKey === 'realStockDatabase' ? normalizeStockRows(remoteValue)"),
    'Firebase snapshots must restore stock item names before rendering');
  assert.ok(page.includes("localKey==='realStockDatabase'?normalizeStockRows(committedValue)"),
    'merged stock commits must refresh the local row collection without losing names');

  const start = page.indexOf('async function loadRealStockList()');
  const end = page.indexOf('\n        }', start);
  const loader = page.slice(start, end);
  assert.ok(loader.includes('__rkStockListRenderRequest'),
    'a stale asynchronous render must not overwrite a newer stock snapshot');
  assert.ok(loader.includes("stock=normalizeStockRows(safeGetStorage('realStockDatabase', [])"),
    'the final table render must use the latest local snapshot after async persistence');
  assert.ok(page.includes("if(!Array.isArray(stock))stock=normalizeStockRows(stock)"),
    'stock save must normalize legacy maps but keep the existing array save path');
  assert.match(page, /function loadAllFirebaseData\(\) \{[\s\S]*?loadRealStockList\(\)/,
    'the stock table must refresh whenever the ERP Firebase snapshot is applied');
});

test('Admin stock table safely displays the public quantity catalog while private stock hydrates', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(page, /async function fetchAuthoritativeAdminStockSnapshotIfMissing\([^)]*\)[\s\S]*?\/api\/admin\/erp-data/,
    'an authenticated read-only Admin API snapshot must recover the full stock rows');
  assert.match(page, /if\(pending\.hasPending&&pending\.queuedRows\.length\)return pending\.queuedRows/,
    'non-empty pending offline stock edits must remain visible and must never be discarded');
  assert.doesNotMatch(page, /if\(hasPendingStock\(\)\)return rows/,
    'an empty pending marker must not block the authoritative recovery read');
  assert.match(page, /catalogFallback=!stock\.length[\s\S]*?publicCustomerStockCatalog/,
    'the Admin table should show the current public stock quantities when its private cache is empty');
  assert.match(page, /केवल ग्राहक कैटलॉग · Admin विवरण लोड होने पर संपादन उपलब्ध होगा/,
    'fallback rows must be clearly marked as read-only customer catalog data');
  assert.match(page, /if\(!normalizeStockRows\(safeGetStorage\('realStockDatabase',\[\]\)\)\.length\)loadRealStockList\(\)/,
    'the table must refresh when the public catalog finishes loading');
});


test('Admin stock hydration fetches remote rows even when an empty stale stock sync is pending', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function fetchAuthoritativeAdminStockSnapshotIfMissing');
  const end = page.indexOf('async function loadRealStockList', start);
  const loader = page.slice(start, end);
  assert.match(loader, /const remoteRows=normalizeStockRows\(payload\.data\.stock\)/,
    'the verified Admin snapshot must be normalized before local fallback');
  assert.match(loader, /if\(pending\.hasPending&&pending\.queuedRows\.length\)return pending\.queuedRows/,
    'non-empty pending stock edits must remain visible and must not be discarded');
  assert.match(loader, /if\(!pending\.hasPending\)[\s\S]*?baseline\.stock=payload\.data\.stock/,
    'the cloud baseline must not advance while a queued write is unresolved');
  assert.doesNotMatch(loader, /if\(hasPendingStock\(\)\)return rows/,
    'an empty stale pending marker must not block fetching the authoritative Admin snapshot');
  assert.match(loader, /showActionMessage\('Admin Stock Firebase से लोड नहीं हुआ:/,
    'a failed Admin snapshot read must be visible instead of silently showing the customer catalog');
});

test('Admin stock snapshot is fetched only after the backend verifies the Admin session', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const loginStart = page.indexOf('async function completeAdminLogin');
  const loginEnd = page.indexOf('function normalizeCloudCollection', loginStart);
  const login = page.slice(loginStart, loginEnd);
  assert.match(login, /if\(!response\.ok\)[\s\S]*?fetchAuthoritativeAdminStockSnapshotIfMissing\(verifiedUser\)[\s\S]*?loadAllFirebaseData\(\)/,
    'the private stock snapshot must be requested with the verified Admin user');
  const stockStart = page.indexOf('async function loadRealStockList');
  const stockEnd = page.indexOf('function ', stockStart + 20);
  const loader = page.slice(stockStart, stockEnd);
  assert.doesNotMatch(loader, /fetchAuthoritativeAdminStockSnapshotIfMissing/,
    'an early page render must not request the private snapshot with an unverified Google token');
  const authStart = page.indexOf("firebase.auth().onAuthStateChanged(async (user) =>");
  const authEnd = page.indexOf("function renderFixedHostingQr", authStart);
  const authHandler = page.slice(authStart, authEnd);
  assert.doesNotMatch(authHandler, /fetchAuthoritativeAdminStockSnapshotIfMissing/,
    'the auth-state callback must not race the Admin session exchange');
});


test('Admin stock rows open the existing edit form on double click', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  assert.match(pages[0], /<tr class="rk-stock-editable-row" data-stock-index="\$\{i\}" style="cursor:pointer" onclick="selectStockRow\(\$\{i\}\)" ondblclick="editStockItem\(\$\{i\}\)" title="चुनने के लिए क्लिक करें; डबल-क्लिक से संपादन करें">/,
    'double-clicking a stock row should open the existing full stock edit form');
  assert.match(pages[0], /function editStockItem\(index\)[\s\S]*?form\.scrollIntoView\(\{behavior:'smooth',block:'start'\}\)/,
    'the existing editor should smoothly bring the stock form into view');
});
