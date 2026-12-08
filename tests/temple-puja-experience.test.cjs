'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
const html = files.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('puja is removed from the Admin Panel header and lives in a closed Settings show/hide section', () => {
  for (const source of html) {
    const sidebar = source.slice(source.indexOf('<div class="sidebar"'), source.indexOf('<div class="sidebar-panel-label"'));
    assert.ok(!sidebar.includes('id="rkPujaMandir"'));
    assert.ok(!sidebar.includes('id="rkPujaAartiModal"'));
    const settings = source.slice(source.indexOf('<div id="setting"'), source.indexOf('</form>', source.indexOf('<div id="setting"')));
    assert.match(settings, /<details class="settings-section rk-puja-settings">/);
    assert.match(settings, /श्री राधे-कृष्ण पूजा घर/);
    assert.ok(!/<details class="settings-section rk-puja-settings"[^>]*open/.test(settings));
    assert.ok(settings.indexOf('id="rkPujaMandir"') > 0);
    assert.ok(settings.indexOf('id="rkPujaAartiModal"') > 0);
  }
});
test('puja offering effects remain available inside Settings', () => {
  for (const source of html) {
    for (const phrase of ['rk-puja-flower-crown','rk-real-diya','rkNaturalFlame','rk-real-coconut-half','rk-real-smoke','rkPujaBellReal','rkPujaAnimateOffering']) assert.ok(source.includes(phrase), phrase);
  }
});
test('aarti upload persists locally and overrides the built-in player', () => {
  for (const source of html) {
    assert.match(source, /id="rkPujaAartiUpload"/);
    assert.match(source, /handlePujaAartiUpload\(event\)/);
    assert.match(source, /localStorage\.setItem\('rkPujaUploadedAarti'/);
    assert.match(source, /localStorage\.getItem\('rkPujaUploadedAarti'/);
    assert.match(source, /audio\.play\(\)\.catch/);
    assert.match(source, /removePujaAartiUpload/);
    assert.ok(source.includes('youtube-nocookie.com/embed/8jcUitdjbVY'));
  }
});
test('deity image setting remains available and updates the puja image', () => {
  for (const source of html) {
    assert.match(source, /settingPujaImageFile/);
    assert.match(source, /rkPujaApplyImage\(s\.pujaImage\)/);
  }
});
test('all three HTML entry points remain byte-identical', () => {
  assert.equal(html[1], html[0]);
  assert.equal(html[2], html[0]);
});
