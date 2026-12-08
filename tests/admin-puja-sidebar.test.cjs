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

test('all deployed HTML entry copies stay byte-identical', () => {
  assert.equal(sources[1], sources[0]);
  assert.equal(sources[2], sources[0]);
});
