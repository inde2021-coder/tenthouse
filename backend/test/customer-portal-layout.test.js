import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const theme = readFileSync(new URL('../public/rk-reference-theme.css', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../public/customer-portal-layout.css', import.meta.url), 'utf8');
const rootTheme = readFileSync(new URL('../../rk-reference-theme.css', import.meta.url), 'utf8');
const rootLayout = readFileSync(new URL('../../public/customer-portal-layout.css', import.meta.url), 'utf8');

test('customer portal uses exactly one authoritative layout stylesheet', () => {
  assert.equal((html.match(/customer-portal-layout\.css/g) || []).length, 1);
  assert.match(layout, /#customerFirstPortal \.rk-customer-hero\s*\{/);
  assert.match(layout, /data-customer-view="home"/);
  assert.match(layout, /data-customer-view="booking"/);
  assert.match(layout, /data-customer-view="track"/);
  assert.match(layout, /@media\(max-width:760px\)/);
  assert.match(layout, /grid-template-rows:auto auto auto/);
});

test('legacy theme and inline styles no longer compete for hero geometry or view state', () => {
  const inlineStyles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map(match => match[1]).join('\n');
  const legacyHeroRule = /#customerFirstPortal[^{}]*\.(?:rk-customer-hero|rk-hero-(?:copy|art|actions|cta|bottomline|marquee|marquee-track)|customer-scroll-wrap)[^{}]*\{/;
  const legacyViewRule = /#customerFirstPortal[^{}]*(?:rk-view-(?:home|booking|track|developer)|data-customer-view)[^{}]*\{/;
  assert.doesNotMatch(inlineStyles, legacyHeroRule);
  assert.doesNotMatch(theme, legacyHeroRule);
  assert.doesNotMatch(inlineStyles, legacyViewRule);
  assert.doesNotMatch(theme, legacyViewRule);
  assert.doesNotMatch(html, /rk-customer-panel-layout-recovery-v1|rk-customer-utensil-carousel-layout-final|rk-customer-view-mode-final-2026-12-15/);
});

test('navigation delegates to one view controller and does not force booking on page load', () => {
  assert.match(html, /window\.setCustomerPanelView\?\.\(view\)/);
  assert.doesNotMatch(html, /setView\(['"]booking['"]\)/);
  assert.equal((html.match(/function setCustomerPanelView\s*\(/g) || []).length, 1);
  assert.equal((html.match(/dataset\.customerView\s*=/g) || []).length, 1);
});

test('deployed and root static asset copies remain byte-identical', () => {
  assert.equal(theme, rootTheme);
  assert.equal(layout, rootLayout);
});
