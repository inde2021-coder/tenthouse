/** DEVELOPER NOTE (हिंदी): Customer home पर booking form की visibility regression; navigation cleanup करते समय form fields गायब न हों। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const entrypoints = ['index.html', 'public/index.html', 'backend/public/index.html'];
const overrideId = '<style id="rk-customer-home-booking-form-visible-2026-12-10">';

test('customer booking form remains visible on the home view in every HTML entrypoint', () => {
  const sources = entrypoints.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));

  for (const [index, html] of sources.entries()) {
    const overrideAt = html.lastIndexOf(overrideId);
    assert.notEqual(overrideAt, -1, `${entrypoints[index]} should include the final home booking visibility override`);

    const overrideEnd = html.indexOf('</style>', overrideAt);
    assert.notEqual(overrideEnd, -1, `${entrypoints[index]} should close the visibility override style`);
    const finalCss = html.slice(overrideAt, overrideEnd);

    assert.ok(finalCss.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-form{display:grid!important'), 'the booking form must be displayed on home');
    assert.ok(finalCss.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-form .rk-customer-section{display:block!important'), 'booking sections must remain visible');
    assert.ok(finalCss.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-submit,#customerFirstPortal[data-customer-view="home"] .rk-hero-cta{display:inline-flex!important'), 'the booking submit action must remain visible');
    assert.ok(finalCss.includes('@media(max-width:760px){#customerFirstPortal[data-customer-view="home"] .rk-customer-form{grid-template-columns:minmax(0,1fr)!important}}'), 'the form must stack on mobile');
  }

  assert.equal(sources[0], sources[1], 'index.html and public/index.html must stay identical');
  assert.equal(sources[0], sources[2], 'index.html and backend/public/index.html must stay identical');
});
