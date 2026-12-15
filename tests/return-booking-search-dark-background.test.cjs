/** DEVELOPER NOTE (हिंदी): Return booking search contrast regression; search controls/results की dark background पर readability बनी रहे। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const entrypoints = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('Return booking search result panels use the Admin dark theme', () => {
  const sources = entrypoints.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));

  for (const [index, html] of sources.entries()) {
    const styleStart = html.indexOf('<style id="rk-dispatch-itemized-v2-style">');
    assert.notEqual(styleStart, -1, `${entrypoints[index]} should contain the final shared screen styles`);

    const styleEnd = html.indexOf('</style>', styleStart);
    assert.notEqual(styleEnd, -1, `${entrypoints[index]} should close the shared screen styles`);
    const css = html.slice(styleStart, styleEnd);

    assert.ok(css.includes('#adminPanel #return .rk-return-booking-summary{'), 'booking summary must be scoped to Return');
    assert.ok(css.includes('background:linear-gradient(145deg,#1a2d47,#0c1b2e)!important;'), 'booking summary must override its inline light gradient');
    assert.ok(css.includes('#adminPanel #return #returnManualCountingSection{'), 'return counting panel must be scoped to Return');
    assert.ok(css.includes('background:linear-gradient(145deg,#172a43,#0b192b)!important;'), 'counting panel must override its inline white background');
    assert.ok(css.includes('#adminPanel #return #returnManualCountingSection>h4:first-child{'), 'counting heading must remain legible');
    assert.ok(css.includes('#adminPanel #return #returnManualCountingSection p,'), 'return instructions must use readable dark-theme text');
  }

  assert.equal(sources[0], sources[1], 'index.html and public/index.html must stay identical');
  assert.equal(sources[0], sources[2], 'index.html and backend/public/index.html must stay identical');
});
