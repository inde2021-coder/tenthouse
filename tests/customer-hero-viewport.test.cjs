/** DEVELOPER NOTE (हिंदी): Customer hero viewport sizing/overflow regression; desktop और narrow mobile viewport के layout constraints verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
test('customer hero text and artwork are not clipped on desktop or mobile viewports', () => {
  const html = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  for (const [i, source] of html.entries()) {
    assert.match(source, /rk-hero-viewport-fit-v2/);
    assert.match(source, /min-height:360px!important;height:auto!important;max-height:none!important;overflow:visible!important/);
    assert.match(source, /@media\(max-width:760px\)\{html\[class\] body #customerFirstPortal/);
  }
  assert.equal(html[0], html[1]);
  assert.equal(html[0], html[2]);
});

test('customer hero carousel keeps six local rental-utensil slides synchronized and accessible', () => {
  const html = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  const slides = [
    'bartan-hero.svg',
    'bartan-slide-plates.svg',
    'bartan-slide-glassware.svg',
    'bartan-slide-cookware.svg',
    'bartan-slide-serving.svg',
    'bartan-slide-jugs.svg',
  ];
  for (const source of html) {
    assert.match(source, /id="rkHeroCarousel"[^>]*aria-roledescription="carousel"/);
    assert.match(source, /id="rkHeroSlideImage"/);
    assert.match(source, /id="rkHeroSlideCaption"/);
    assert.match(source, /data-rk-carousel-step="-1"/);
    assert.match(source, /data-rk-carousel-step="1"/);
    for (let i = 0; i < slides.length; i += 1) {
      assert.match(source, new RegExp(`data-rk-slide="${i}"`));
      assert.ok(source.includes(slides[i]), `missing slide ${slides[i]}`);
    }
    assert.match(source, /prefers-reduced-motion: reduce/);
    assert.match(source, /setInterval\(\(\)=>show\(active\+1\),4800\)/);
  }
  for (const folder of ['public', 'backend/public']) {
    for (const slide of slides) {
      const asset = path.join(__dirname, '..', folder, slide);
      assert.ok(fs.existsSync(asset), `missing ${folder}/${slide}`);
      assert.match(fs.readFileSync(asset, 'utf8'), /^<svg\s/);
    }
  }
  assert.equal(html[0], html[1]);
  assert.equal(html[0], html[2]);
});
