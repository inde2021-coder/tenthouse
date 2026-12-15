/** DEVELOPER NOTE (हिंदी): Customer Panel final layout contract tests; canonical HTML, required fields, final CSS overrides, hero/payment/footer और marquee motion rules जाँचती हैं। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
const root = path.resolve(__dirname, '..');

test('Customer Panel has one final layout authority after legacy reference overrides', () => {
  const sources = files.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  for (const [index, html] of sources.entries()) {
    const marker = '<style id="rk-customer-panel-final-layout-2026-12-15">';
    const start = html.lastIndexOf(marker);
    assert.ok(start > html.indexOf('rk-reference-grid-refinement-2026'), files[index] + ' final layout must follow retired reference CSS');
    const end = html.indexOf('</style>', start);
    assert.ok(end > start);
    const css = html.slice(start, end);
    for (const required of [
      '#customerFirstPortal#customerFirstPortal .rk-customer-shell{',
      '#customerFirstPortal#customerFirstPortal .rk-customer-form{',
      '#customerFirstPortal#customerFirstPortal .rk-booking-tracker{',
      '#customerFirstPortal#customerFirstPortal #rkDeveloperDetails.rk-developer-footer{',
      '#customerFirstPortal#customerFirstPortal .rk-hero-art{',
      '#customerFirstPortal#customerFirstPortal .rk-customer-payment #onlinePaymentSection[hidden]',
      '#customerFirstPortal#customerFirstPortal .rk-reference-nav',
    ]) assert.ok(css.includes(required), files[index] + ' missing ' + required);
    assert.match(css, /grid-template-areas:none!important/);
    assert.match(css, /\.rk-customer-form\{[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
    assert.match(css, /@media\(max-width:760px\)/);
    assert.doesNotMatch(css, /#adminPanel|#dispatch|#stock/);
  }
  assert.equal(sources[0], sources[1]);
  assert.equal(sources[0], sources[2]);
});

test('Customer Panel keeps the secret logo gesture, booking search, full form and legal footer', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  for (const id of ['portalCustName','portalCustMob','portalCustAddress','portalEventType','portalGuestCount','portalEventDate','portalReturnDate','portalStockSelect','portalItemQty','portalPayMode','rkTrackBookingId','rkTrackMobile','rkDeveloperDetails']) {
    assert.ok(portal.includes('id="' + id + '"'), id + ' must remain in Customer Panel');
  }
  assert.match(portal, /class="rk-hero-cta rk-hero-booking-cta" onclick="setCustomerPanelView\('booking'\)"/);
  assert.match(portal, /class="rk-hero-cta rk-hero-search-cta" onclick="setCustomerPanelView\('track'\)"/);
  assert.doesNotMatch(portal, /<div class="rk-customer-search-row">/);
  assert.match(portal, /class="rk-booking-back-home" onclick="setCustomerPanelView\('home'\)"/);
  assert.match(portal, /मुख्य पेज पर वापस जाएँ/);
  assert.match(html, /id="rk-customer-motion-and-back-2026-12-15"/);
  const motionStart=html.lastIndexOf('<style id="rk-customer-motion-and-back-2026-12-15">');
  const motionEnd=html.indexOf('</style>',motionStart);
  assert.ok(motionStart>html.lastIndexOf('rk-customer-view-mode-final-2026-12-15'));
  const motionCss=html.slice(motionStart,motionEnd);
  assert.match(motionCss, /rkCustomerMarqueeContinuous 22s linear infinite!important/);
  assert.match(motionCss, /animation-play-state:running!important/);
  assert.doesNotMatch(motionCss, /transform:translate3d\(0,0,0\)!important/);
  // Inspect only the final high-specificity marquee rules. Earlier legacy rules are
  // intentionally superseded by this final block and may contain retired transform resets.
  const marqueeTrackRules = [...html.matchAll(/#customerFirstPortal#customerFirstPortal\s+\.rk-hero-marquee-track\s*\{([^}]*)\}/g)].map(match => match[1]);
  assert.ok(marqueeTrackRules.length > 0, 'final marquee track CSS rules must exist');
  assert.ok(marqueeTrackRules.every(rule => !/transform\s*:[^;]*!important/i.test(rule)), 'final marquee rules must not pin transform and block keyframes');
  assert.ok(html.includes('@keyframes rkCustomerMarqueeContinuous'));
  assert.ok(html.includes('to{transform:translate3d(-50%,0,0)}'));
  assert.match(motionCss, /rkCustomerMarqueeContinuous 30s linear infinite!important/);
  assert.match(motionCss, /rk-booking-back-home/);
  assert.match(portal, /शादी, भंडारा और आयोजनों के लिए साफ़-सुथरे बर्तन किराये पर/);
  assert.match(portal, /आसान बुकिंग और भरोसेमंद किराया सेवा/);
  assert.doesNotMatch(portal, /<p class="rk-hero-description">शादी, भंडारा और आयोजनों/);
  assert.match(portal, /मेहमानों का मान बढ़े, खुशियों से महके द्वार/);
  assert.match(portal, /साफ़ बर्तनों की सेवा से यादगार बने हर त्योहार/);
  assert.match(html, /rk-customer-copy-arrangement-2026-12-15/);
  assert.match(html, /white-space:nowrap!important/);
  assert.match(portal, /id="rkCustomerConnectionDot"/);
  assert.match(html, /rk-customer-sync-dot-visible-v1/);
  assert.ok(html.includes("#rkCustomerConnectionDot.is-syncing"));
  assert.ok(html.includes("#rkCustomerConnectionDot.is-offline"));
  assert.match(portal, /class="rk-customer-brand-mark" role="button" tabindex="0"/);
  assert.match(html, /setTimeout\(show,1200\)/);
  assert.match(html, /if\(clickCount>=3\)\{clickCount=0;show\(\);return;\}/);
  assert.match(html, /id="rkHeroCarousel"/);
  assert.match(html, /id="rkHeroSlideImage"/);
  assert.match(html, /id="rkCopyrightYear"/);
});
