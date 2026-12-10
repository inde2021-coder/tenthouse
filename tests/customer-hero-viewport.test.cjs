const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
test('customer hero text and artwork are not clipped on desktop or mobile viewports', () => {
  const html = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  for (const [i, source] of html.entries()) {
    assert.match(source, /rk-hero-viewport-fit-v2/);
    assert.match(source, /min-height:360px!important;height:auto!important;max-height:none!important;overflow:visible!important/);
    assert.match(source, /@media\(max-width:760px\)\{html\[class\] body #customerFirstPortal/);
  }
  assert.equal(html[0], html[1]);
  assert.equal(html[0], html[2]);
});
