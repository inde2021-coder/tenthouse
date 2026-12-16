/** DEVELOPER NOTE (हिंदी): Mobile customer booking-search click regression; touch target, visibility और event handler wiring verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const entrypoints = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('customer hero booking and search actions remain tappable and exclusive on mobile', () => {
  for (const file of entrypoints) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(html, /class="rk-hero-cta rk-hero-booking-cta" onclick="setCustomerPanelView\('booking'\)"/, file + ' must keep the booking action in the hero');
    assert.match(html, /class="rk-hero-cta rk-hero-search-cta" onclick="setCustomerPanelView\('track'\)"/, file + ' must keep the booking-search action in the hero');
    assert.match(html, /\.rk-hero-actions\{display:grid!important;grid-template-columns:minmax\(0,1fr\)!important;width:100%!important;gap:8px!important\}/, file + ' must stack hero actions on mobile');
    assert.match(html, /rk-view-booking \.rk-booking-tracker\{\s*display:none!important/);
    assert.match(html, /rk-view-track \.rk-customer-form\{\s*display:none!important/);
    assert.match(html, /id="rkTrackBookingId"/, file + ' must keep the booking tracker form');
    assert.match(html, /id="rkTrackMobile"/, file + ' must keep the mobile verification field');
  }
});


test('customer booking tracker translates every persisted workflow status', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'backend/public/index.html'), 'utf8');
  const start = html.indexOf('const statusLabels={');
  const end = html.indexOf('};', start);
  assert.ok(start >= 0 && end > start, 'customer tracker status label map must exist');
  const labels = html.slice(start, end + 2);
  for (const status of ['Pending Approval', 'Confirmed', 'Rejected', 'Cancelled', 'Dispatched', 'Partially Returned', 'Returned']) {
    assert.ok(labels.includes(status), status + ' must have a customer-facing label');
  }
});
