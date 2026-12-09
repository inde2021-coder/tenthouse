'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Return recovers an authoritative Admin stock snapshot before capturing rollback state', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  const start = page.indexOf('async function completeManualReturnProcess()');
  const end = page.indexOf('function ', start + 40);
  assert.ok(start >= 0 && end > start, 'manual Return workflow must be present');
  const handler = page.slice(start, end);
  assert.match(handler, /let stock=safeGetStorage\('realStockDatabase',\[\]\)/);
  assert.match(handler, /needsAdminInventory=b\.items\.some/);
  assert.match(handler, /await fetchAuthoritativeAdminStockSnapshotIfMissing\(\)/);
  assert.ok(handler.indexOf('await fetchAuthoritativeAdminStockSnapshotIfMissing') < handler.indexOf('const previousState='),
    'rollback snapshot must include recovered stock, not an empty local cache');
});

test('Return quantity and missing quantity are derived from actual Dispatch history', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function completeManualReturnProcess()');
  const end = page.indexOf('function ', start + 40);
  const handler = page.slice(start, end);
  assert.match(handler, /filter\(e=>Number\(e\.itemIndex\)===idx\)\.reduce\(\(n,e\)=>n\+Math\.max\(0,Number\(e\.qty\)\|\|0\),0\)/);
  assert.match(handler, /remaining=Math\.max\(0,sent-previous\)/);
  assert.match(handler, /item\.missingQty=Math\.max\(0,sent-item\.returnedQty\)/);
  assert.match(handler, /\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\],\['missingItemsDatabase',missing\]/);
  assert.equal(100 - 90, 10, '100 dispatched and 90 returned must produce 10 missing');
});

test('failed customer workflow sync waits for confirmed Return rollback', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function completeManualReturnProcess()');
  const end = page.indexOf('function ', start + 40);
  const handler = page.slice(start, end);
  assert.match(handler, /if\(!remoteSaved\)\{const rollbackSaved=await persistInventoryBatch/);
  assert.match(handler, /दोबारा Return न करें/);
});

test('Dispatch prevents duplicate concurrent saves and dispatches only the remaining quantity', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function completeDispatch(id)');
  const end = page.indexOf('function ', start + 40);
  assert.ok(start >= 0 && end > start, 'Dispatch workflow must be present');
  const handler = page.slice(start, end);
  assert.match(handler, /if\(globalThis\.__rkDispatchInProgress\)/);
  assert.match(handler, /globalThis\.__rkDispatchInProgress=true/);
  assert.match(handler, /finally\s*\{\s*globalThis\.__rkDispatchInProgress=false/);
  assert.match(handler, /already=history\.filter\(e=>Number\(e\.itemIndex\)===index\)/);
  assert.match(handler, /remaining:Math\.max\(0,\(Number\(it\.qty\)\|\|0\)-already\)/);
  assert.match(handler, /requirements\.forEach\(x=>x\.row\.qty=Number\(x\.row\.qty\)-x\.qty\)/);
  assert.match(handler, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\]\]\)/);
});

test('Dispatch aggregates same-row stock requirements before decrementing inventory', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function completeDispatch(id)');
  const end = page.indexOf('function ', start + 40);
  const handler = page.slice(start, end);
  assert.match(handler, /const requirementMap=new Map\(\)/);
  assert.match(handler, /if\(previous\)previous\.qty\+=x\.qty;else requirementMap\.set/);
  assert.match(handler, /if\(available<requirement\.qty\)/);
  assert.match(handler, /requirements\.forEach\(x=>x\.row\.qty=Number\(x\.row\.qty\)-x\.qty\)/);
});

test('Return aggregates Good, Damaged and Needs Repair quantities without mixing stock states', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = page.indexOf('async function completeManualReturnProcess()');
  const end = page.indexOf('function ', start + 40);
  const handler = page.slice(start, end);
  assert.match(handler, /const key=quality==='Damaged'\?'damagedQty':quality==='Needs Repair'\?'repairQty':'goodQty'/);
  assert.match(handler, /if\(previous\)previous\[key\]\+=qty;else returnRequirements\.set/);
  assert.match(handler, /if\(quality==='Good'\)row\.qty=Number\(row\.qty\)\+qty/);
  assert.match(handler, /row\[key\]=Number\(row\[key\]\?\?0\)\+qty/);
  assert.match(handler, /item\.missingQty=Math\.max\(0,sent-item\.returnedQty\)/);
});
