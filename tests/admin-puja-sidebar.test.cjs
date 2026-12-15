/** DEVELOPER NOTE (हिंदी): Admin sidebar regression test; removed/legacy navigation UI दोबारा अनचाहे तरीके से न लौटे, इसका source contract जाँचती है। */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const entryFiles = ['index.html', 'public/index.html', 'backend/public/index.html'];
const sources = entryFiles.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('removed Puja UI and button animation assets stay absent in all deployable pages', () => {
  for (const html of sources) {
    assert.doesNotMatch(html, /rkPuja|rk-puja|pujaImage|RK_PUJA_STEPS|पूजा|pooja/i);
    assert.doesNotMatch(html, /rk-visible-panel-animation-v2|rk-button-motion-global-v1|rkButtonBreathV1|rkSurfaceFlow/);
    assert.doesNotMatch(html, /rk-universal-button-motion-v1|rkButtonIdleGlow|rkButtonShimmer/);
    assert.doesNotMatch(html, /id="settingPujaImageFile"|id="rkPujaSettingsPreview"/);
    assert.match(html, /class="sidebar-panel-label" aria-label="Admin Panel">Admin Panel/);
  }
});

test('all deployed HTML entry copies stay byte-identical', () => {
  assert.equal(sources[1], sources[0]);
  assert.equal(sources[2], sources[0]);
});
