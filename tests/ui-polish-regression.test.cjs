const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPaths = ['index.html', 'public/index.html', 'backend/public/index.html'];
const pages = htmlPaths.map(file => fs.readFileSync(path.join(root, file), 'utf8'));

test('all deployed HTML shells contain the same single Dashboard admin hero', () => {
  assert.ok(pages.every(page => page === pages[0]), 'all shipped HTML copies must remain byte-identical');
  const page = pages[0];
  assert.equal((page.match(/class="rk-admin-hero"/g) || []).length, 1);
  assert.match(page, /#adminPanel #dashboard \.rk-admin-hero-art img\{object-fit:contain/);
});

test('shared table action toolbar has no instructional strip and hides when empty', () => {
  const page = pages[0];
  assert.doesNotMatch(page, /टेबल में एक Row चुनें — उसके Actions यहाँ दिखेंगे/);
  assert.match(page, /bar\.innerHTML='';/);
  assert.match(page, /if\(bar\)\{bar\.replaceChildren\(\);\}/);
  assert.match(page, /\.rk-shared-table-toolbar:empty\{display:none!important\}/);
});

test('login card uses the rental utensil hero image as its background', () => {
  const page = pages[0];
  assert.match(page, /#welcomeOverlay \.rk-admin-gate-card\{background:linear-gradient\([\s\S]*?url\('\.\/bartan-hero\.svg'\) center\/cover no-repeat!important/);
});

test('interactive buttons have visible motion and honor reduced-motion preferences', () => {
  const page = pages[0];
  assert.match(page, /@keyframes rkButtonGlowDec08/);
  assert.match(page, /animation:rkButtonGlowDec08 3\.2s ease-in-out infinite/);
  assert.match(page, /@media\(prefers-reduced-motion:reduce\)[\s\S]*?animation:none!important/);
});
