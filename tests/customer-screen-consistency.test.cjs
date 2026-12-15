/** DEVELOPER NOTE (हिंदी): Customer screen states की consistency tests; booking/search/home views एक-दूसरे के fields अनचाहे ढंग से overlap/hide न करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const entrypoints = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('customer announcement renders once and scrolls continuously with the shared navy-gold surface in every entrypoint', () => {
  const sources = entrypoints.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  for (const [index, html] of sources.entries()) {
    const spans = [...html.matchAll(/<div class="rk-hero-marquee-track">([\s\S]*?)<\/div>/g)];
    assert.equal(spans.length, 1, `${entrypoints[index]} should contain one announcement track`);
    assert.equal((spans[0][1].match(/<span\b/g) || []).length, 2, `${entrypoints[index]} should include visible text and its aria-hidden loop copy`);
    assert.match(html, /rk-screen-consistency-fix-v1/, `${entrypoints[index]} should load the screen consistency overrides`);
    assert.match(html, /rk-page-action-toolbar\{background:linear-gradient\(110deg,#0b1d36,#102b50 55%,#0a1a31\)!important/, `${entrypoints[index]} should keep Admin action toolbars on the dark theme`);
    assert.match(html, /rk-shared-table-toolbar\{background:linear-gradient\(110deg,#0b1d36,#102b50 55%,#0a1a31\)!important/, `${entrypoints[index]} should keep shared table toolbars on the dark theme`);
    assert.match(html, /rk-hero-marquee-track,\s*html\[lang="hi"\] body #customerFirstPortal#customerFirstPortal \.rk-hero-marquee:hover \.rk-hero-marquee-track[\s\S]*?animation:rkMarqueeRuntimeLoop20261215 24s linear infinite!important;/, `${entrypoints[index]} should keep the announcement ticker moving`);
    assert.match(html, /@keyframes rkMarqueeRuntimeLoop20261215\{\s*from\{transform:translate3d\(0,0,0\)\}\s*to\{transform:translate3d\(-50%,0,0\)\}\s*\}/, `${entrypoints[index]} should define the continuous ticker movement`);
    assert.doesNotMatch(html, /#customerFirstPortal \.rk-hero-marquee-track\{[^}]*transform:none!important/, `${entrypoints[index]} must not block ticker keyframes with transform:none!important`);
    assert.doesNotMatch(html, /#customerFirstPortal \.rk-hero-marquee-track\{[^}]*animation:none!important/, `${entrypoints[index]} must not disable ticker animation`);
    assert.match(html, /background:linear-gradient\(105deg,#101a30,#1c2944 55%,#26334a\)!important/, `${entrypoints[index]} should use the shared navy background`);
  }
  assert.equal(sources[0], sources[1]);
  assert.equal(sources[0], sources[2]);
});
