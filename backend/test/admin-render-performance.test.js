import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('Admin-wide data refreshes are coalesced to one render per animation frame', () => {
  const start = html.indexOf('function loadAllFirebaseData()');
  const end = html.indexOf('\n\n\n        function switchTab', start);
  assert.ok(start >= 0 && end > start, 'Admin data refresh function must exist');
  const body = html.slice(start, end);
  assert.match(body, /if \(rkAdminDataRenderFrame\) return/);
  assert.match(body, /window\.requestAnimationFrame\(render\)/);
  assert.match(body, /window\.setTimeout\(render, 16\)/);
  assert.match(body, /loadBookingsListTable\(\)/);
  assert.match(body, /loadDispatchTable\(\)/);
  assert.match(body, /loadRealStockList\(\)/);
  assert.equal((body.match(/renderStockShortages\(\)/g) || []).length, 1,
    'stock shortage summary should render only once per full refresh');
});
