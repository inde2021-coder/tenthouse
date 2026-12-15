/** DEVELOPER NOTE (हिंदी): Settings UI regression suite; persisted settings, control visibility, QR/stamp configuration और settings interactions verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = [
  path.join(root, 'index.html'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'backend', 'public', 'index.html')
];

test('premium responsive Settings refresh is present in every deployable HTML copy', () => {
  const htmlCopies = files.map(file => fs.readFileSync(file, 'utf8'));
  for (const html of htmlCopies) {
    assert.match(html, /<style id="rk-settings-premium-refresh-2026-11">/);
    assert.match(html, /#setting>form\.glass-card-blue/);
    assert.match(html, /#setting \.form-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(html, /#setting \.settings-section/);
    assert.match(html, /@media\(max-width:700px\)/);
    assert.match(html, /#setting button\[type=submit\]/);
    assert.ok(html.indexOf('rk-settings-premium-refresh-2026-11') < html.indexOf('</head>'));
  }
  // The root, public, and backend HTML shells are intentionally maintained
  // independently; verify the settings refresh exists in each without requiring
  // unrelated page markup and business logic to be byte-identical.
});


const cssFiles = [
  path.join(root, 'rk-reference-theme.css'),
  path.join(root, 'public', 'rk-reference-theme.css'),
  path.join(root, 'backend', 'public', 'rk-reference-theme.css')
];

test('five reference CSS is synchronized across all deployable locations', () => {
  const cssCopies = cssFiles.map(file => fs.readFileSync(file, 'utf8'));
  assert.equal(new Set(cssCopies).size, 1, 'all deployed CSS copies must be identical');
  const css = cssCopies[0];
  assert.match(css, /AUTHORITATIVE FIVE-REFERENCE COMPOSITIONS/);
  for (const ref of ['ref1', 'ref2', 'ref3', 'ref4', 'ref5']) {
    assert.match(css, new RegExp('html\\.rk-' + ref + ' #customerFirstPortal'));
  }
  assert.match(css, /@media\(max-width:720px\)/);
});

test('all HTML entry points load the cache-busted reference stylesheet', () => {
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /rk-reference-theme\.css\?v=17/);
    assert.equal((html.match(/data-rk-theme="ref[1-5]"/g) || []).length, 5);
  }
});


test('five reference theme choices are persistent and restore without changing booking handlers', () => {
  const htmlCopies = files.map(file => fs.readFileSync(file, 'utf8'));
  for (const html of htmlCopies) {
    assert.match(html, /const themes=\['ref1','ref2','ref3','ref4','ref5'\]/);
    assert.match(html, /localStorage\.setItem\('rkDesignPreset',selected\)/);
    assert.match(html, /localStorage\.getItem\('rkDesignPreset'\)/);
    assert.match(html, /document\.documentElement\.classList\.toggle\('rk-'\+theme/);
    assert.match(html, /window\.applyRkDesign=\(name\)=>apply\(name,true\)/);
    assert.match(html, /function restore\(\)\{const saved=readSaved\(\);apply\(saved\.theme,false,saved\.storageAvailable\);\}/);
    assert.match(html, /const savedKeys=\[localStorage\.getItem\('rkDesignPreset'\),localStorage\.getItem\('rk-reference-design'\)\]/);
    assert.match(html, /const saved=savedKeys\.find\(value=>themes\.includes\(value\)\)/);
    assert.match(html, /return {theme:saved\|\|'ref1',storageAvailable:true\}/);
    assert.match(html, /storageAvailable:false/);
    assert.match(html, /ब्राउज़र स्टोरेज उपलब्ध नहीं; चयन स्थायी रूप से सेव नहीं हुआ/);
    assert.match(html, /aria-describedby="rkDesignStatus"/);
    assert.equal((html.match(/class="rk-design-choice" data-rk-theme="ref[1-5]" aria-pressed="false"/g) || []).length, 5);
    assert.match(html, /id="rkDesignStatus" role="status" aria-live="polite" aria-atomic="true"/);
    assert.match(html, /id="rkDesignStatus"/);
    assert.match(html, /<form\b[^>]*class="rk-customer-form"[^>]*onsubmit="saveCustomerBooking\(event\)"/);
    assert.match(html, /id="portalCartTableBody"/);
    assert.match(html, /id="portalAdvanceAmount"/);
    assert.match(html, /id="rkTrackBookingId"/);
    assert.equal((html.match(/data-rk-theme="ref[1-5]"/g) || []).length, 5);
  }
});


test('customer booking controls have explicit labels, native autocomplete and valid textarea rows', () => {
  for (const file of ['index.html', 'public/index.html', 'backend/public/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const id of ['portalCustName','portalCustMob','portalCustAddress','portalEventType','portalGuestCount','portalEventDate','portalReturnDate','portalStockSelect','portalItemQty','portalAdvanceAmount','portalPayMode','portalUtrNumber']) {
      assert.match(html, new RegExp('<label for="' + id + '">'));
    }
    assert.match(html, /id="portalCustName" autocomplete="name"/);
    assert.match(html, /id="portalCustMob" autocomplete="tel"/);
    assert.match(html, /id="portalCustAddress" autocomplete="street-address" rows="2"/);
    assert.match(html, /id="customerOtpInput"[^>]*autocomplete="one-time-code"/);
    assert.doesNotMatch(html, /id="portalCustAddress"[^>]*rows="1\\.5"/);
  }
});

test('reference compositions target the shipped portal artwork and real layout nodes', () => {
  const html = fs.readFileSync(files[0], 'utf8');
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  assert.match(html, /src="\.\/bartan-hero\.svg"/);
  assert.match(html, /<form\b[^>]*class="rk-customer-form"[^>]*onsubmit="saveCustomerBooking\(event\)"/);
  assert.match(html, /class="[^"]*rk-booking-tracker/);
  assert.doesNotMatch(html, /<nav class="rk-reference-nav"/);
  assert.doesNotMatch(html, /class="rk-nav-(?:home|book|track|developer)"/);
  assert.match(css, /url\('\.\/bartan-hero\.svg'\)/);
  assert.doesNotMatch(css, /customer-hero\.svg/);
  assert.match(css, /html\.rk-ref2 #customerFirstPortal \.rk-customer-shell\{grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
});

test('customer header navigation is removed while booking form remains available', () => {
  for (const file of ['index.html', 'public/index.html', 'backend/public/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(html, /<nav class="rk-reference-nav"/);
    assert.doesNotMatch(html, /class="rk-nav-(?:home|book|track|developer)"/);
    assert.match(html, /class="rk-customer-form"/);
    assert.match(html, /class="rk-hero-cta rk-hero-booking-cta"/);
    assert.match(html, /class="rk-hero-cta rk-hero-search-cta"/);
    assert.doesNotMatch(html, /<div class="rk-customer-search-row">/);
  }
});

test('Dispatch controls and quotation tables are constrained to mobile scroll containers', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'backend/public/index.html'), 'utf8');
  assert.match(html, /#dispatch #adminStockDispatchSection \.form-grid/);
  assert.match(html, /#dispatch \.table-responsive\{display:block!important;width:100%/);
  assert.match(html, /#documents \.table-responsive table\{width:max-content!important;min-width:720px/);
  assert.match(html, /#documents #businessDocumentPreview\{overflow-x:auto/);
});

test('first three Settings groups are converted to accessible collapsible details', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'backend/public/index.html'), 'utf8');
  assert.match(html, /makeSettingsGroupsCollapsible/);
  assert.match(html, /rk-settings-collapsible/);
  assert.match(html, /aria-expanded/);
});

test('mobile viewport, admin header controls and customer hero fit within device bounds', () => {
  for (const file of ['index.html', 'public/index.html', 'backend/public/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(html, /rk-mobile-viewport-and-visibility-2026-11/);
    assert.match(html, /#adminPanel #menuToggleBtn\{display:inline-flex!important;visibility:visible!important/);
    assert.match(html, /#customerFirstPortal \.rk-hero-image\{display:block!important;width:min\(100%,520px\)!important/);
    assert.match(html, /rk-mobile-duplicate-search-guard-2026-11/);
    assert.match(html, /new MutationObserver/);
    const guard = html.match(/<script id="rk-mobile-duplicate-search-guard-2026-11">([\s\S]*?)<\/script>/);
    assert.ok(guard, 'customer duplicate-search guard must exist');
    assert.match(guard[1], /if\(seen\.has\(key\)\)\{\s*input\.remove\(\);\s*\}/);
    assert.doesNotMatch(guard[1], /wrapper\.remove\(\)/);
  }
});


test('Reference 2 keeps its benefits third column and all mobile reference heroes retain artwork', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const correction = css.lastIndexOf('Verified layout corrections: restore Reference 2');
  assert.ok(correction > 0, 'final reference correction block must exist');
  const finalCss = css.slice(correction);
  assert.ok(finalCss.includes('grid-template-areas:"booking tracking benefits" "footer footer footer"'));
  assert.ok(finalCss.includes('html.rk-ref2 #customerFirstPortal .rk-reference-benefits{'));
  assert.ok(finalCss.includes('display:grid!important'));
  assert.ok(finalCss.includes('.rk-reference-benefits>h3{grid-column:1/-1!important;'));
  for (const ref of ['ref1','ref2','ref3','ref4','ref5']) {
    assert.ok(finalCss.includes('html.rk-' + ref + ' #customerFirstPortal .rk-hero-art'));
    assert.ok(finalCss.includes('html.rk-' + ref + ' #customerFirstPortal .rk-hero-image'));
  }
});


test('identical Reference 4 and 5 source images use identical theme tokens', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const ref4 = css.split(String.fromCharCode(10)).find(line => line.startsWith('html.rk-ref4{'));
  const ref5 = css.split(String.fromCharCode(10)).find(line => line.startsWith('html.rk-ref5{'));
  assert.ok(ref4 && ref5, 'both reference token declarations must exist');
  assert.equal(ref5.slice(ref5.indexOf('{')), ref4.slice(ref4.indexOf('{')), 'byte-identical source references must share identical theme tokens');
});


test('five customer reference compositions retain benefits while Quick Access stays removed', () => {
  for (const file of ['index.html', 'public/index.html', 'backend/public/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.match(html, /class="rk-reference-benefits"/);
    assert.doesNotMatch(html, /<aside[^>]*class="rk-reference-quick"/);
    assert.match(html, /rk-reference-quick/);
    assert.match(html, /#customerFirstPortal \.rk-reference-benefits,#customerFirstPortal \.rk-reference-process[^}]*display:none!important/);
    assert.match(html, /rkBookingTrackResult/);
    assert.match(html, /saveCustomerBooking\(event\)/);
    assert.match(html, /togglePaymentFields\(\)/);
  }
  for (const file of ['rk-reference-theme.css', 'public/rk-reference-theme.css', 'backend/public/rk-reference-theme.css']) {
    const css = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const theme of ['rk-ref1', 'rk-ref2', 'rk-ref3', 'rk-ref4', 'rk-ref5']) assert.match(css, new RegExp('html\\.' + theme));
    assert.match(css, /FINAL STRUCTURAL FIVE-REFERENCE PORTAL LAYOUTS/);
  }
});


test('Reference 5 renders the exact same customer composition as Reference 4', () => {
  const cssFiles = [
    path.join(root, 'rk-reference-theme.css'),
    path.join(root, 'public', 'rk-reference-theme.css'),
    path.join(root, 'backend', 'public', 'rk-reference-theme.css')
  ];
  const copies = cssFiles.map(file => fs.readFileSync(file, 'utf8'));
  assert.equal(new Set(copies).size, 1, 'all deployable CSS copies must stay synchronized');
  const css = copies[0];
  const ref4Start = css.indexOf('/* Ref 4: blue RK crown header, booking left and status panel right. */');
  const ref5Start = css.indexOf('/* Ref 5: byte-identical artwork and layout to Reference 4; separate selector only. */');
  const responsiveStart = css.indexOf('/* Responsive breakpoints preserve the chosen theme and prevent mobile clipping. */', ref5Start);
  assert.ok(ref4Start >= 0 && ref5Start > ref4Start && responsiveStart > ref5Start);
  const ref4 = css.slice(ref4Start, ref5Start).replaceAll('rk-ref4', 'rk-ref5');
  const ref5 = css.slice(ref5Start, responsiveStart);
  assert.equal(ref5.trim(), ref4.replace('/* Ref 4: blue RK crown header, booking left and status panel right. */', '/* Ref 5: byte-identical artwork and layout to Reference 4; separate selector only. */').trim());
  assert.match(css, /html\.rk-ref2 #customerFirstPortal \.rk-customer-shell,html\.rk-ref4 #customerFirstPortal \.rk-customer-shell,html\.rk-ref5 #customerFirstPortal \.rk-customer-shell/);
  assert.doesNotMatch(css, /html\.rk-ref5 #customerFirstPortal \.rk-customer-shell\\{grid-template-columns:minmax\(0,1fr\)!important;grid-template-areas:"booking" "tracking" "quick"/);
});


test('Reference 3 retains its own blue-teal palette and two-column desktop composition', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const finalRef3 = css.slice(css.lastIndexOf('/* Reference 3 final override:'));
  assert.ok(finalRef3.length > 0, 'Reference 3 final override must be last');
  assert.match(finalRef3, /html\.rk-ref3 #customerFirstPortal \.rk-customer-brand/);
  assert.match(finalRef3, /#20a7d8/);
  assert.match(finalRef3, /grid-template-areas:"booking tracking" "footer footer"/);
  assert.match(finalRef3, /grid-template-areas:"identity event" "items items" "payment payment" "submit submit"/);
  assert.match(finalRef3, /@media\(max-width:720px\)/);
  assert.doesNotMatch(finalRef3, /html\\.rk-ref1 #customerFirstPortal/);
});


test('final reference geometry guard keeps each desktop composition and mobile stacking explicit', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const guard = css.slice(css.lastIndexOf('/* FINAL RESPONSIVE GEOMETRY GUARD'));
  assert.ok(guard.length > 0);
  assert.ok(guard.includes('grid-template-areas:"booking tracking benefits" "footer footer footer"'));
  assert.ok(guard.includes('grid-template-areas:"booking tracking" "footer footer"'));
  assert.ok(guard.includes('grid-template-areas:"identity payment" "event payment" "items payment" "submit submit"'));
  assert.match(guard, /@media\(max-width:720px\)/);
  for (const ref of ['ref1','ref2','ref3','ref4','ref5']) {
    assert.ok(guard.includes('html.rk-' + ref + ' #customerFirstPortal .rk-hero-art'));
    assert.ok(guard.includes('html.rk-' + ref + ' #customerFirstPortal .rk-hero-image'));
  }
});


test('Reference 2 tablet override follows the final geometry guard in cascade order', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const guard = css.lastIndexOf('/* FINAL RESPONSIVE GEOMETRY GUARD');
  const tablet = css.lastIndexOf('/* FINAL TABLET OVERRIDE');
  assert.ok(tablet > guard, 'tablet rules must come after desktop geometry rules');
  const finalTablet = css.slice(tablet);
  assert.match(finalTablet, /@media\(max-width:1100px\) and \(min-width:721px\)/);
  assert.ok(finalTablet.includes('grid-template-areas:"booking tracking" "benefits benefits" "footer footer"'));
  assert.ok(finalTablet.includes('grid-template-columns:repeat(2,minmax(0,1fr))'));
});

test('tablet booking tracker fields stack to avoid narrow-column overflow', () => {
  const css = fs.readFileSync(cssFiles[0], 'utf8');
  const tablet = css.slice(css.lastIndexOf('/* FINAL TABLET OVERRIDE'));
  const executableTablet = tablet.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const ref of ['ref1','ref2','ref3','ref4','ref5']) {
    assert.match(executableTablet, new RegExp('html\\.rk-' + ref + ' #customerFirstPortal \.rk-tracker-fields'));
  }
  assert.ok(executableTablet.includes('grid-template-columns:minmax(0,1fr)!important'));
  const tabletMedia = executableTablet.indexOf('@media(max-width:1100px) and (min-width:721px)');
  const trackerRule = executableTablet.indexOf('.rk-tracker-fields');
  assert.ok(tabletMedia >= 0 && trackerRule > tabletMedia, 'tracker stacking must be active inside the tablet media query');
});


test('ADMIN local login uses server password verification and Firebase custom-token styling', () => {
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /rkGoogleLoginBtn/);
    assert.match(html, /handleGoogleAdminLogin\(event\)/);
    assert.match(html, /signInWithRedirect/);
    assert.match(html, /getRedirectResult/);
    assert.match(html, /id="rkLocalLoginBtn"[^>]*onclick="handleLocalAdminLogin\(event\)"/);
    assert.match(html, /class="rk-admin-local-option"/);
    assert.match(html, /id="rkLocalPasswordInput" type="password"/);
    assert.match(html, /#welcomeOverlay #rkLocalLoginBtn\{[^}]*min-height:48px[^}]*background:linear-gradient\(135deg,#d5ad62,#a9782f\)/);
    assert.match(html, /function refreshLocalAdminGate\(\)/);
    assert.match(html, /async function handleLocalAdminLogin\(event\)/);
    assert.match(html, /firebase\.auth\(\)\.signInWithCustomToken\(data\.customToken\)/);
    assert.match(html, /\/api\/admin\/login/);
  }
});

