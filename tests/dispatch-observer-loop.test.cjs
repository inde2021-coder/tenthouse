/** DEVELOPER NOTE (हिंदी): Dispatch DOM observer loop guard; MutationObserver callbacks से recursive render/update loop न बने, यह contract जाँचती है। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Dispatch toolbar MutationObserver does not rewrite an unchanged title', () => {
  const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  const scriptStart = page.indexOf('<script id="rk-dispatch-itemized-v2">');
  const observerStart = page.indexOf('const observer=new MutationObserver(()=>{ensureActions();});', scriptStart);
  const ensureStart = page.indexOf('function ensureActions(){', scriptStart);
  const ensureEnd = page.indexOf('window.printDispatchSlip=function', ensureStart);
  assert.ok(scriptStart >= 0 && ensureStart > scriptStart && ensureEnd > ensureStart && observerStart > ensureEnd,
    'Dispatch toolbar setup and observer must be present in the Dispatch script');
  const ensureActions = page.slice(ensureStart, ensureEnd);
  assert.match(ensureActions, /const nextTitle=/, 'toolbar title should be computed once per observer pass');
  assert.match(ensureActions, /if\(title\.textContent!==nextTitle\)title\.textContent=nextTitle/,
    'toolbar title DOM must only be changed when its visible text actually changes');
  assert.doesNotMatch(ensureActions, /if\(title\)title\.textContent=/,
    'unconditional title replacement can retrigger the subtree MutationObserver indefinitely');
});
