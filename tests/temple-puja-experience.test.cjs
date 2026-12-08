'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
const html = files.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('temple puja remains compact above Admin Panel with no separate page', () => {
  for (const source of html) {
    const puja = source.indexOf('id="rkPujaMandir"');
    const admin = source.indexOf('class="sidebar-panel-label"');
    assert.ok(puja >= 0 && admin > puja);
    assert.ok(!source.includes('id="puja-mandir"'));
    assert.ok(!source.includes("switchTab('puja-mandir'"));
  }
});

test('flower offering creates persistent garland and falling flower petals', () => {
  for (const source of html) {
    assert.match(source, /rk-puja-flower-crown/);
    assert.match(source, /rkPujaEnsureVisual\('rk-puja-flower-crown'/);
    assert.match(source, /rkPujaPetals\(18\)/);
  }
});

test('diya lights a persistent realistic wick and animated flame', () => {
  for (const source of html) {
    assert.match(source, /rk-real-diya/);
    assert.match(source, /rkNaturalFlame/);
    assert.match(source, /rkPujaEnsureVisual\('rk-real-diya'/);
  }
});

test('coconut offering and breaking have separate visual stages', () => {
  for (const source of html) {
    assert.match(source, /rk-real-coconut/);
    assert.match(source, /rk-real-coconut-half/);
    assert.match(source, /rkCoconutPlace/);
    assert.match(source, /rkCoconutLeft/);
    assert.match(source, /rkCoconutRight/);
  }
});

test('incense remains lit with rising smoke animation', () => {
  for (const source of html) {
    assert.match(source, /rk-real-incense/);
    assert.match(source, /rk-real-smoke/);
    assert.match(source, /rkSmokeRise/);
  }
});

test('temple bell uses layered decaying bell tones rather than a short sine beep', () => {
  for (const source of html) {
    assert.match(source, /function rkPujaBellReal/);
    assert.match(source, /\[523\.25,\.12\].*\[1046\.5,\.07\].*\[1568\.0,\.045\]/);
    assert.match(source, /rkPujaAnimateOffering\(k\)/);
    assert.match(source, /function rkPujaCrackSound/);
    assert.match(source, /p\\.classList\\.remove\\(k\\+'-on'\\)/);
  }
});

test('aarti selector lists traditional Krishna aartis and embeds a playable recording', () => {
  for (const source of html) {
    for (const phrase of ['आरती कुंजबिहारी की','श्री बाँकेबिहारी तेरी आरती गाऊँ','आरती जुगल किशोर की कीजै','आरती कीजै श्रीनटवर जी की','आरती श्रीकृष्ण कन्हैया की','जय जय गिरिधारी प्रभु','आरती करत यशोदा प्रभुदित','ॐ जय जगदीश हरे']) {
      assert.ok(source.includes(phrase), phrase);
    }
    assert.match(source, /youtube-nocookie\.com\/embed\/8jcUitdjbVY/);
    assert.match(source, /video:'mvmiFaxcCkU'/);
    assert.match(source, /autoplay=1/);
    assert.match(source, /rkPujaOpenAarti/);
  }
});

test('all three deployed HTML entry points remain byte-identical', () => {
  assert.equal(html[1], html[0]);
  assert.equal(html[2], html[0]);
});
