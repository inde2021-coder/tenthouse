'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const entryFiles = ['index.html', 'public/index.html', 'backend/public/index.html'];
const sources = entryFiles.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('Pooja feature markup, controls, settings, and handlers are fully removed', () => {
  for (const html of sources) {
    for (const marker of [
      'rkPuja', 'rk-puja', 'pujaImage', 'settingPujaImageFile',
      'rkPujaPerform(', 'rkPujaApplyImage(', 'id="rkPujaMandir"',
      'id="rkPujaRoom"', 'id="rkPujaSettingsPreview"'
    ]) {
      assert.ok(!html.includes(marker), marker + ' must not remain');
    }
    for (const animation of [
      'rkDiyaFlicker','rkAartiOrbit','rkOffering','rkCoconutBreak','rkIncense','rkPranam'
    ]) {
      assert.ok(!html.includes('@keyframes ' + animation), animation + ' keyframe must be removed');
    }
  }
});

test('customer home panel keeps the full booking form visible', () => {
  for (const html of sources) {
    assert.match(html, /<form class="rk-customer-form"[^>]*aria-label="नई ग्राहक बुकिंग"/);
    assert.match(html, /id="portalCustName"/);
    assert.match(html, /id="portalCustMob"/);
    assert.match(html, /id="portalCustAddress"/);
    assert.match(html, /id="rk-customer-booking-options-visible"/);
    assert.ok(html.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-form{display:grid!important}'));
  }
});

test('all deployed HTML entry copies stay byte-identical', () => {
  assert.equal(sources[1], sources[0]);
  assert.equal(sources[2], sources[0]);
});

test('global button animation and duplicate dispatch toolbar implementation stay removed', () => {
  for (const html of sources) {
    assert.ok(!html.includes('rk-universal-button-motion-v1'));
    assert.ok(!html.includes('__rkUniversalButtonMotionV1'));
    assert.ok(!html.includes('rk-motion-'));
    assert.equal((html.match(/id="rkDispatchComplete"/g) || []).length, 1);
    assert.equal((html.match(/id="rkDispatchPrint"/g) || []).length, 1);
    assert.equal((html.match(/id="rkDispatchWhatsApp"/g) || []).length, 1);
    assert.ok(!html.includes('#dispatchTableBody td:last-child{display:none!important}'));
    assert.equal((html.match(/id="rk-dispatch-itemized-v2-style"/g) || []).length, 1);
    assert.equal((html.match(/id="rk-dispatch-itemized-v2"/g) || []).length, 1);
  }
});

test('customer booking form, booking tracking, developer details and secret admin entry are visible and wired', () => {
  for (const html of sources) {
    assert.ok(html.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-shell{display:block!important}'));
    assert.ok(html.includes('#customerFirstPortal[data-customer-view="home"] .rk-customer-form{display:grid!important}'));
    assert.ok(html.includes('#customerFirstPortal[data-customer-view="home"] .rk-booking-tracker{display:block!important'));
    assert.ok(html.includes('#customerFirstPortal[data-customer-view="home"] .rk-developer-footer{display:block!important'));
    assert.ok(html.includes('id="portalCustName"'));
    assert.ok(html.includes('id="portalCustMob"'));
    assert.ok(html.includes('id="portalCustAddress"'));
    assert.ok(html.includes('function lookupCustomerBookingStatus()'));
    assert.ok(html.includes('function openCustomerLogin(event)'));
    assert.ok(html.includes('return revealAdminGate()'));
    assert.ok(html.includes('function showAdminLoginDeveloperDetails'));
    assert.ok(html.includes('onclick="openCustomerLogin(event)"'));
  }
});
test('no button animation, hover motion or hover decoration remains', () => {
  for (const html of sources) {
    assert.ok(!html.includes('rk-universal-button-motion-v1'));
    assert.ok(!html.includes('@keyframes rkButton'));
    assert.ok(html.includes('html body *:hover{transition:none!important;transform:none!important;filter:none!important;box-shadow:none!important;}'));
  }
});
