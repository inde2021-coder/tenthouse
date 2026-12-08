'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const entryFiles = [
  'index.html',
  'public/index.html',
  'backend/public/index.html'
];
const sources = entryFiles.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('puja controls are removed from the Admin sidebar and placed in a collapsed Settings section', () => {
  for (const html of sources) {
    const sidebarStart = html.indexOf('<div class="sidebar"');
    const adminLabel = html.indexOf('class="sidebar-panel-label"');
    const sidebar = html.slice(sidebarStart, adminLabel);
    const settingsStart = html.indexOf('<div id="setting"');
    const settingsEnd = html.indexOf('</form>', settingsStart);
    const settings = html.slice(settingsStart, settingsEnd);
    assert.ok(!sidebar.includes('id="rkPujaMandir"'), 'puja module is absent from Admin sidebar');
    assert.ok(!sidebar.includes('id="rkPujaAartiModal"'), 'aarti modal is absent from Admin sidebar');
    assert.match(settings, /<details class="settings-section rk-puja-settings">/);
    assert.ok(settings.includes('id="rkPujaMandir"'), 'puja module is inside Settings');
    assert.ok(settings.includes('id="rkPujaAartiModal"'), 'aarti modal is inside Settings');
    assert.ok(!/<details class="settings-section rk-puja-settings"[^>]*open/.test(settings), 'puja section is closed by default');
    assert.ok(!html.includes('id="puja-mandir"'), 'separate puja page is absent');
    assert.ok(!html.includes("switchTab('puja-mandir'"), 'separate puja navigation item is absent');
  }
});

test('puja actions remain icon-only and accessible', () => {
  for (const html of sources) {
    assert.match(html, /class="rk-puja-mini-actions"/);
    for (const action of ['flowers','coconut','break','diya','incense','bell','aarti','pranam']) {
      assert.match(html, new RegExp('data-puja="' + action + '"'));
      assert.match(html, new RegExp('rkPujaPerform\\(' + "'" + action + "'" + '\\)'));
    }
    assert.match(html, /title="दिया जलाएँ"/);
    assert.ok(!html.includes('<strong>फूल-माला चढ़ाएँ</strong>'));
  }
});

test('deity image upload persists through software settings and renders in Settings', () => {
  for (const html of sources) {
    assert.match(html, /id="settingPujaImageFile"/);
    assert.ok(html.includes("handleImageUpload(event, 'pujaImage')"));
    assert.ok(html.includes("settings[fieldName] = dataUrl"));
    assert.ok(html.includes("rkPujaApplyImage(s.pujaImage)"));
    assert.match(html, /id="rkPujaSettingsPreview"/);
  }
});

test('puja interactions include visible action-specific animation keyframes', () => {
  for (const html of sources) {
    for (const animation of ['rkDiyaFlicker','rkAartiOrbit','rkOffering','rkCoconutBreak','rkIncense','rkPranam']) {
      assert.ok(html.includes('@keyframes ' + animation), animation + ' animation exists');
    }
  }
});

test('all deployed HTML entry copies stay byte-identical', () => {
  assert.equal(sources[1], sources[0]);
  assert.equal(sources[2], sources[0]);
});
