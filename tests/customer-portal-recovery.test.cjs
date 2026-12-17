/** DEVELOPER NOTE (हिंदी): Customer portal recovery suite; booking form, navigation, footer और आवश्यक portal controls की presence/visibility contracts verify करें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = [
  path.join(root, 'index.html'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'backend', 'public', 'index.html'),
];

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function stripElementBlocks(source, tag) {
  const openToken = '<' + tag;
  const closeToken = '</' + tag + '>';
  let cursor = 0;
  let output = '';
  while (cursor < source.length) {
    const start = source.indexOf(openToken, cursor);
    if (start < 0) {
      output += source.slice(cursor);
      break;
    }
    const end = source.indexOf(closeToken, start);
    if (end < 0) throw new Error('Unclosed ' + tag + ' block in test HTML');
    output += source.slice(cursor, start);
    cursor = end + closeToken.length;
  }
  return output;
}

test('all deployable customer portal HTML copies stay identical', () => {
  const [first, ...rest] = files.map(read);
  for (const copy of rest) assert.equal(copy, first);
});

test('home view keeps booking shell and form visible after legacy hide rules', () => {
  const html = read(files[0]);
  const recovery = html.indexOf('id="rk-customer-portal-complete-recovery-2026-12-09"');
  const portal = html.indexOf('id="customerFirstPortal"');
  assert.ok(recovery > 0 && portal > recovery, 'recovery CSS must load before the customer portal');
  const css = html.slice(recovery, portal);
  assert.match(css, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-shell\{display:block!important/);
  assert.match(css, /#customerFirstPortal\[data-customer-view="home"\] \.rk-customer-form\{display:grid!important/);
  assert.match(css, /\.rk-customer-form \.rk-customer-section\{display:block!important/);
  assert.match(css, /\.rk-developer-footer\{display:block!important/);
});

test('customer booking form retains essential fields and cash-first payment defaults', () => {
  const html = read(files[0]);
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  const formStart = portal.indexOf('<form class="rk-customer-form"');
  const formEnd = portal.indexOf('</form>', formStart);
  assert.ok(formStart >= 0 && formEnd > formStart, 'customer booking form must exist');
  const form = portal.slice(formStart, formEnd);
  for (const id of [
    'portalCustName', 'portalCustMob', 'portalCustAddress',
    'portalEventType', 'portalGuestCount', 'portalEventDate',
    'portalReturnDate', 'portalStockSelect', 'portalItemQty',
    'portalAdvanceAmount', 'portalPayMode',
  ]) assert.match(form, new RegExp('id="' + id + '"'), id + ' must exist');
  const paymentSelect = form.slice(form.indexOf('id="portalPayMode"'));
  assert.match(paymentSelect, /^id="portalPayMode"[^>]*>[\s\S]*?<option value="Cash">नकद \(Cash\)<\/option>/);
  assert.ok(paymentSelect.indexOf('<option value="Cash">') < paymentSelect.indexOf('<option value="UPI">'), 'Cash must be the first native select option and therefore the default');
  assert.match(form, /id="onlinePaymentSection" hidden[^>]*display:\s*none/);
});

test('Customer Panel hides the visible login entry and preserves secret-only admin access', () => {
  const html = read(files[0]);
  assert.doesNotMatch(html, /class="rk-customer-login-entry"/, 'Customer Panel must not show a Login button');
  assert.match(html, /<div class="rk-customer-brand-mark" role="button" tabindex="0" aria-label="Secret Admin Login/, 'the brand mark remains an accessible secret Admin login control');
  assert.doesNotMatch(html, /onclick="openCustomerLogin\(event\)"/, 'no visible element may directly open Admin login');
  assert.match(html, /function openCustomerLogin\(event\)[\s\S]{0,220}revealAdminGate\(\)/);
  assert.match(html, /window\.handleGoogleAdminLogin\s*=\s*handleGoogleAdminLogin/);
  assert.match(html, /function revealAdminGate\(\)[\s\S]{0,360}gate\.style\.display='flex'[\s\S]*?gate\.style\.visibility='visible'[\s\S]*?gate\.style\.opacity='1'/);
  assert.match(html, /id="welcomeOverlay"/);
  assert.match(html, /Alt\+Shift\+K/);
  assert.match(html, /e\.altKey\)\s*&&e\.shiftKey[\s\S]{0,100}key==='k'/);
  assert.match(html, /setTimeout\(show,1200\)/, 'developer mark long-press must remain available');
  assert.match(html, /function saveCustomerBooking\(event\)/);
  assert.match(html, /onsubmit="saveCustomerBooking\(event\)"/);
});

test('developer details and copyright footer remain in customer portal markup', () => {
  const html = read(files[0]);
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  const footer = portal.indexOf('class="rk-developer-footer"');
  assert.ok(footer > 0, 'developer footer must remain inside customer portal');
  const content = portal.slice(footer, footer + 5000);
  for (const className of ['rk-dev-title', 'rk-dev-name', 'rk-dev-byline', 'rk-dev-rights', 'rk-dev-contact']) {
    assert.ok(content.includes(className), className + ' must remain available');
  }
});


test('web Google login has a direct-click popup fallback when GIS cannot initialize', () => {
  const html = read(files[0]);
  const handlerStart = html.indexOf('async function handleGoogleAdminLogin');
  const handlerEnd = html.indexOf('window.__rkNativeGoogleAuthSuccess=async function', handlerStart);
  const handler = html.slice(handlerStart, handlerEnd);
  assert.match(handler, /phase='web-google-popup-fallback'/);
  assert.match(handler, /new firebase\.auth\.GoogleAuthProvider\(\)/);
  assert.match(handler, /firebase\.auth\(\)\.signInWithPopup\(fallbackProvider\)/);
  assert.match(handler, /completeAdminLogin\(popupResult\.user\|\|firebase\.auth\(\)\.currentUser\)/);
  assert.match(handler, /if\(firebaseSessionCreated\)[\s\S]{0,180}firebase\.auth\(\)\.signOut\(\)/);
  assert.doesNotMatch(handler, /web-google-identity-services-unavailable/);
});

test('every inline HTML event handler references a declared function or window export', () => {
  const html = read(files[0]);
  const declared = new Set();
  for (const pattern of [
    /function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g,
  ]) {
    for (const match of html.matchAll(pattern)) declared.add(match[1]);
  }
  const browserGlobals = new Set([
    'if','for','while','switch','function','return','setTimeout','setInterval',
    'clearTimeout','clearInterval','confirm','alert','prompt','console','fetch',
    'requestAnimationFrame','parseInt','parseFloat','Number','String','Date','Math',
    'JSON','Array','Object','Promise','URL','encodeURIComponent','decodeURIComponent',
  ]);
  const missing = new Set();
  for (const match of html.matchAll(/\bon(?:click|change|submit|input|keyup|keydown|blur|focus|load|error|dblclick|contextmenu)=["']([^"']+)["']/gi)) {
    for (const call of match[1].matchAll(/(?:^|[;{}]\s*)([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = call[1];
      if (!browserGlobals.has(name) && !declared.has(name) && !html.includes('window.' + name)) missing.add(name);
    }
  }
  assert.deepEqual([...missing], [], 'all inline event handler functions must exist');
});

test('every Admin sidebar navigation item resolves to a real page-section', () => {
  const html = read(files[0]);
  const targets = [...html.matchAll(/<li\b([^>]*)>/g)]
    .map(match => match[1])
    .filter(attrs => attrs.includes('switchTab('))
    .map(attrs => attrs.match(/switchTab\(['"]([^'"]+)/)?.[1])
    .filter(Boolean);
  assert.ok(targets.length >= 15, 'expected the complete Admin navigation list');
  for (const target of targets) {
    assert.ok(new RegExp('<[^>]+id="' + target + '"[^>]*class="[^"]*page-section').test(html), target + ' must be a page-section');
  }
  assert.equal(new Set(targets).size, targets.length, 'Admin navigation targets must be unique');
});

test('Firebase auth/internal-error reveals a direct-click Google popup retry', () => {
  const html = read(files[0]);
  const start = html.indexOf('window.handleGoogleIdentityCredential=async function');
  const end = html.indexOf('async function initializeGoogleIdentityServices', start);
  const callback = html.slice(start, end);
  assert.match(callback, /error\?\.code==='auth\/internal-error'/);
  assert.match(callback, /gisContainer\.style\.display='none'/);
  assert.match(callback, /loginButton\.style\.display='block'/);
  assert.match(callback, /Google Popup से Login करें/);
});

test('removed unused Puja UI and global button animation code stay absent', () => {
  const html = read(files[0]);
  assert.doesNotMatch(html, /id="rkPujaRoom"|id="rkPujaMandir"|rk-puja-motion-visibility-fix/);
  assert.doesNotMatch(html, /rk-universal-button-motion-v1|rkButtonIdleGlow|rkButtonShimmer/);
  assert.match(html, /<div class="sidebar-panel-label" aria-label="Admin Panel">Admin Panel<\/div>/);
  assert.match(html, /function switchTab\(tabId, element\)/);
});

test('every static Admin/customer button has a click action or form-submit role', () => {
  const html = stripElementBlocks(stripElementBlocks(read(files[0]), 'script'), 'style');
  const buttons = [...html.matchAll(/<button\b([^>]*)>/gi)];
  assert.ok(buttons.length >= 60, 'expected the shipped page controls');
  const inert = buttons.filter(match => !/\bonclick=/.test(match[1]) && !/\btype="submit"/.test(match[1]) && !/\bdata-rk-carousel-step=|\bdata-rk-slide=/.test(match[1]));
  assert.deepEqual(inert.map(match => match[1]), [], 'every static button must have a wired action');
});

test('Customer shop name is prominent and announcement text scrolls continuously', () => {
  const html = read(files[0]);
  assert.ok(html.includes('rk-customer-brand-marquee-polish-2026-12-14'));
  assert.ok(html.includes('#customerFirstPortal #portalShopTitle'));
  assert.ok(html.includes('font-size:clamp(23px,6vw,37px)!important'));
  assert.ok(html.includes('<span aria-hidden="true">शादी, भंडारा और आयोजनों के लिए साफ़-सुथरे बर्तन किराये पर — आसान बुकिंग और भरोसेमंद किराया सेवा।'));
  assert.ok(html.includes('@keyframes rkCustomerMarqueeContinuous'));
  assert.ok(html.includes('rk-customer-copy-arrangement-2026-12-15'));
  assert.ok(html.includes('translate3d(-50%,0,0)'));
  assert.ok(html.includes('animation:rkCustomerMarqueeContinuous 22s linear infinite!important'));
});
test('Customer Panel booking search, stable hero, compact developer details and Cash-only visibility are protected', () => {
  const html = read(files[0]);
  assert.match(html, /class="rk-hero-cta rk-hero-search-cta" onclick="setCustomerPanelView\('track'\)"/);
  assert.match(html, /class="rk-hero-cta rk-hero-booking-cta" onclick="setCustomerPanelView\('booking'\)"/);
  assert.doesNotMatch(html, /class=["'][^"']*\brk-customer-search-row\b/);
  assert.match(html, /#customerFirstPortal\.rk-view-track \.rk-customer-form\{\s*display:none!important/);
  const viewModeStart=html.lastIndexOf('<style id="rk-customer-view-mode-final-2026-12-15">');
  const viewModeEnd=html.indexOf('</style>',viewModeStart);
  assert.ok(viewModeStart>html.lastIndexOf('rk-customer-panel-final-layout-2026-12-15'));
  const viewModeCss=html.slice(viewModeStart,viewModeEnd);
  assert.match(viewModeCss, /rk-view-booking \.rk-customer-hero,[\s\S]*?rk-view-track \.rk-customer-hero\{[\s\S]*?display:none!important/);
  assert.match(viewModeCss, /rk-view-booking \.rk-booking-tracker\{\s*display:none!important/);
  assert.match(viewModeCss, /rk-view-track \.rk-customer-form\{\s*display:none!important/);
  assert.match(html, /class="rk-tracker-back"[^>]*setCustomerPanelView\('booking'\)[\s\S]*rk-view-booking/);
  assert.match(html, /id="rk-customer-portal-fix-2026-12-14"/);
  assert.match(html, /#customerFirstPortal \.rk-customer-payment #onlinePaymentSection\[hidden\]\{display:none!important/);
  assert.match(html, /#customerFirstPortal #rkDeveloperDetails\.rk-developer-footer\{display:grid!important/);
  assert.match(html, /grid-template-areas:"copy" "art" "bottom"/);
  assert.match(html, /clickCount>=3/);
  assert.match(html, /e\.key==='Enter'\|\|e\.key===' '/);
  const sw = read(path.join(root, 'sw.js'));
  assert.match(sw, /rk-tent-erp-shell-v6/);
});

test('Admin layout override CSS is isolated from Customer Panel styles', () => {
  const html = read(files[0]);
  const start = html.indexOf('<style id="rk-systematic-layout-overrides">');
  assert.ok(start >= 0, 'systematic layout override block must exist');
  const end = html.indexOf('</style>', start);
  assert.ok(end > start, 'systematic layout override block must close');
  const css = html.slice(start, end);
  assert.match(css, /#adminPanel\s+button/);
  assert.match(css, /#adminPanel\s+\.form-grid/);
  assert.match(css, /#adminPanel\s+\.glass-card-blue/);
  assert.doesNotMatch(css, /(?:^|,)\s*(?:\.table-responsive|td\.table-actions|\.rk-payment-total-card|\.rk-cash-total|\.rk-online-total|\.rk-settings-logout)\b/m,
    'Admin-only layout selectors must not leak into Customer Panel');
});

test('secondary layout overrides keep Admin tables, totals and Settings styles out of Customer Panel', () => {
  const html = read(files[0]);
  const start = html.indexOf('<style id="rk-table-actions-and-payment-contrast-fix">');
  assert.ok(start >= 0);
  const end = html.indexOf('</style>', start);
  const css = html.slice(start, end);
  for (const selector of [
    '#adminPanel .table-responsive',
    '#adminPanel td.table-actions',
    '#adminPanel .rk-payment-total-card',
    '#adminPanel .rk-cash-total',
    '#adminPanel .rk-online-total',
    '#adminPanel .rk-settings-logout',
  ]) assert.ok(css.includes(selector), `missing scoped Admin selector: ${selector}`);
  assert.doesNotMatch(css, /(?:^|,)\s*(?:\.table-responsive|td\.table-actions|\.rk-payment-total-card|\.rk-cash-total|\.rk-online-total|\.rk-settings-logout)\b/m,
    'Admin-only selectors must not be global');
});

test('Customer advance amount stays hidden for Cash and opens only for UPI or Cash Advance', () => {
  const html = read(files[0]);
  assert.match(html, /<option value="Cash">नकद \(Cash\)<\/option>/);
  assert.match(html, /<option value="UPI">ऑनलाइन \(UPI\/QR\)<\/option>/);
  assert.match(html, /<option value="Advance">एडवांस पेमेंट \(नकद\)<\/option>/);
  assert.match(html, /id="portalAdvanceAmountField" hidden style="display:none"/);
  assert.match(html, /const amountSelected=mode==='UPI'\|\|mode==='Advance'\|\|mode==='Gateway'/);
  assert.match(html, /const onlineSelected=mode==='UPI'/);
  assert.match(html, /selectedPayMode==='Advance'\?'Cash':\(selectedPayMode==='Gateway'\?'Gateway':selectedPayMode\)/,
    'Cash Advance must be saved using the existing Cash payment mode');
});
