const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const entrypoints = ['index.html', 'public/index.html', 'backend/public/index.html'];

test('customer booking search stays above the decorative brand header hit area on mobile', () => {
  for (const file of entrypoints) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(
      html,
      /#customerFirstPortal \.rk-customer-search-row\\{position:relative!important;z-index:1201!important;display:flex!important;/,
      file + ' must put the booking-search row above the brand header layer'
    );
    assert.match(html, /class="rk-customer-booking-search"/, file + ' must keep the customer booking search action');
    assert.match(html, /id="rkTrackBookingId"/, file + ' must keep the booking tracker form');
    assert.match(html, /id="rkTrackMobile"/, file + ' must keep the mobile verification field');
  }
});
