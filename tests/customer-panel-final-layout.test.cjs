/** DEVELOPER NOTE (हिंदी): Customer Panel final layout contract tests; canonical HTML, required fields, final CSS overrides, hero/payment/footer और marquee motion rules जाँचती हैं। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const files = ['index.html', 'public/index.html', 'backend/public/index.html'];
const root = path.resolve(__dirname, '..');

test('Customer Panel has one final layout authority after legacy reference overrides', () => {
  const sources = files.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  for (const [index, html] of sources.entries()) {
    const marker = '<style id="rk-customer-panel-final-layout-2026-12-15">';
    const start = html.lastIndexOf(marker);
    assert.ok(start > html.indexOf('rk-reference-grid-refinement-2026'), files[index] + ' final layout must follow retired reference CSS');
    const end = html.indexOf('</style>', start);
    assert.ok(end > start);
    const css = html.slice(start, end);
    for (const required of [
      '#customerFirstPortal#customerFirstPortal .rk-customer-shell{',
      '#customerFirstPortal#customerFirstPortal .rk-customer-form{',
      '#customerFirstPortal#customerFirstPortal .rk-booking-tracker{',
      '#customerFirstPortal#customerFirstPortal #rkDeveloperDetails.rk-developer-footer{',
      '#customerFirstPortal#customerFirstPortal .rk-hero-art{',
      '#customerFirstPortal#customerFirstPortal .rk-customer-payment #onlinePaymentSection[hidden]',
      '#customerFirstPortal#customerFirstPortal .rk-reference-nav',
    ]) assert.ok(css.includes(required), files[index] + ' missing ' + required);
    assert.match(css, /grid-template-areas:none!important/);
    assert.match(css, /\.rk-customer-form\{[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
    assert.match(css, /@media\(max-width:760px\)/);
    assert.doesNotMatch(css, /#adminPanel|#dispatch|#stock/);
  }
  assert.equal(sources[0], sources[1]);
  assert.equal(sources[0], sources[2]);
});

test('Customer Panel keeps the secret logo gesture, booking search, full form and legal footer', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const portal = html.slice(html.indexOf('id="customerFirstPortal"'));
  for (const id of ['portalCustName','portalCustMob','portalCustAddress','portalEventType','portalGuestCount','portalEventDate','portalReturnDate','portalStockSelect','portalItemQty','portalPayMode','rkTrackBookingId','rkTrackMobile','rkDeveloperDetails']) {
    assert.ok(portal.includes('id="' + id + '"'), id + ' must remain in Customer Panel');
  }
  assert.match(portal, /class="rk-hero-cta rk-hero-booking-cta" onclick="setCustomerPanelView\('booking'\)"/);
  assert.match(portal, /class="rk-hero-cta rk-hero-search-cta" onclick="setCustomerPanelView\('track'\)"/);
  assert.doesNotMatch(portal, /<div class="rk-customer-search-row">/);
  assert.match(portal, /class="rk-booking-back-home" onclick="setCustomerPanelView\('home'\)"/);
  assert.match(portal, /मुख्य पेज पर वापस जाएँ/);
  assert.match(html, /id="rk-customer-motion-and-back-2026-12-15"/);
  const motionStart=html.lastIndexOf('<style id="rk-customer-motion-and-back-2026-12-15">');
  const motionEnd=html.indexOf('</style>',motionStart);
  assert.ok(motionStart>html.lastIndexOf('rk-customer-view-mode-final-2026-12-15'));
  const motionCss=html.slice(motionStart,motionEnd);
  assert.match(motionCss, /rkCustomerMarqueeContinuous 22s linear infinite!important/);
  assert.match(motionCss, /animation-play-state:running!important/);
  assert.doesNotMatch(motionCss, /transform:translate3d\(0,0,0\)!important/);
  // The final motion style block owns the active marquee animation. A direct
  // transform declaration with !important would override its keyframe movement.
  assert.doesNotMatch(motionCss, /(?:^|[;{])\s*transform\s*:[^;]*!important/i, 'final marquee motion CSS must not pin transform');
  assert.ok(html.includes('@keyframes rkCustomerMarqueeContinuous'));
  assert.ok(html.includes('to{transform:translate3d(-50%,0,0)}'));
  assert.match(motionCss, /rkCustomerMarqueeContinuous 30s linear infinite!important/);
  assert.match(motionCss, /rk-booking-back-home/);
  assert.match(portal, /शादी, भंडारा और आयोजनों के लिए साफ़-सुथरे बर्तन किराये पर/);
  assert.match(portal, /आसान बुकिंग और भरोसेमंद किराया सेवा/);
  assert.doesNotMatch(portal, /<p class="rk-hero-description">शादी, भंडारा और आयोजनों/);
  assert.match(portal, /मेहमानों का मान बढ़े, खुशियों से महके द्वार/);
  assert.match(portal, /साफ़ बर्तनों की सेवा से यादगार बने हर त्योहार/);
  assert.match(html, /rk-customer-copy-arrangement-2026-12-15/);
  assert.match(html, /white-space:nowrap!important/);
  assert.match(portal, /id="rkCustomerConnectionDot"/);
  assert.match(html, /rk-customer-sync-dot-visible-v1/);
  assert.ok(html.includes("#rkCustomerConnectionDot.is-syncing"));
  assert.ok(html.includes("#rkCustomerConnectionDot.is-offline"));
  assert.match(portal, /class="rk-customer-brand-mark" role="button" tabindex="0"/);
  assert.match(html, /setTimeout\(show,1200\)/);
  assert.match(html, /if\(clickCount>=3\)\{clickCount=0;show\(\);return;\}/);
  // Built-in carousel was intentionally removed; Settings-uploaded images remain the only rotating hero.
  assert.doesNotMatch(portal, /id="rkHeroCarousel"|id="rkHeroSlideImage"/);
  assert.match(portal, /applyCustomerHeroSettings\(/);
  assert.match(portal, /rkHeroSlideTimer\s*=\s*setInterval/);
  assert.match(html, /id="rkCopyrightYear"/);
});

test('WhatsApp automatic/manual modes cover messages and PDF sharing paths', () => {
  const html = fs.readFileSync(path.join(root, 'backend/public/index.html'), 'utf8');
  const messageStart = html.indexOf('async function sendWhatsAppMessage(id, type, source)');
  const messageEnd = html.indexOf('function loadStockDropdowns()', messageStart);
  assert.ok(messageStart >= 0 && messageEnd > messageStart, 'WhatsApp message sender must exist');
  const sender = html.slice(messageStart, messageEnd);
  assert.match(sender, /selectedSendMode==='manual'/);
  assert.match(sender, /window\.open\('https:\/\/wa\.me\/'\+digits\+'\?text='/);
  assert.match(sender, /fetch\(api\+'\/api\/whatsapp\/send'/);
  assert.doesNotMatch(sender, /if\(\['dispatch-slip','bill','return'\]\.includes\(type\)\)/, 'automatic messages must not bypass Meta API for selected types');

  const pdfStart = html.indexOf('async function sendWhatsAppPdfDocument(');
  const pdfEnd = html.indexOf('async function sendCurrentInvoiceWhatsAppPdf', pdfStart);
  assert.ok(pdfStart >= 0 && pdfEnd > pdfStart, 'WhatsApp PDF sender must exist');
  const pdfSender = html.slice(pdfStart, pdfEnd);
  assert.match(pdfSender, /sendMode==='manual'/);
  assert.match(pdfSender, /navigator\.canShare\(\{files:\[pdfFile\]\}\)/);
  assert.match(pdfSender, /navigator\.share\(\{files:\[pdfFile\]/);
  assert.match(pdfSender, /PDF डाउनलोड हुई। WhatsApp चैट में Attach करके PDF भेजें।/);
  assert.match(pdfSender, /fetch\(api\+'\/api\/whatsapp\/document'/);

  assert.match(html, /window\.manualWhatsAppOutbox=async function/);
  assert.match(html, /Manual WhatsApp/);
  assert.match(html, /initWhatsAppSendMode/);

  const businessPdfStart = html.indexOf('async function sendBusinessDocumentWhatsAppPdf(');
  const businessPdfEnd = html.indexOf('window.onload = function()', businessPdfStart);
  assert.ok(businessPdfStart >= 0 && businessPdfEnd > businessPdfStart, 'saved quotation / tax invoice PDF sender must exist');
  const businessPdf = html.slice(businessPdfStart, businessPdfEnd);
  assert.match(businessPdf, /editingBusinessDocumentId/);
  assert.match(businessPdf, /saved\.customerPhone/);
  assert.match(businessPdf, /sendMode==='manual'/);
  assert.match(businessPdf, /navigator\.share\(\{files:\[pdfFile\]/);
  assert.match(businessPdf, /documentId:id,documentType:type/);
  assert.match(html, /onclick="sendBusinessDocumentWhatsAppPdf\(this\)"/);
  const server = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  assert.match(server, /documentId:z\.string\(\)\.trim\(\)\.min\(1\)\.max\(100\)\.optional\(\)/);
  assert.match(server, /documentType:z\.enum\(\['booking-slip','invoice','dispatch-slip','return-slip','quotation','tax-invoice'\]\)/);
});


test('Invoice and Return Slip previews keep readable text and clean paper print layout', () => {
  const html=fs.readFileSync(path.join(root,'backend','public','index.html'),'utf8');
  assert.match(html, /class="rk-invoice-summary-table"/, 'invoice totals must use a dedicated full-width summary table');
  assert.ok(html.includes('rk-invoice-summary-table') && html.includes('class="rk-invoice-amount-cell"'), 'invoice summary must contain the amount block');
  assert.match(html, /Never shrink an invoice to force it onto one page/, 'A4 invoice must flow to additional pages instead of shrinking text');
  assert.doesNotMatch(html, /const fitScale=Math\.min\(1,availableHeight\//, 'automatic one-page shrink scaling must remain removed');
  assert.match(html, /rk-document-print-readability-final-2026-12-18/, 'final readability override must be present');
  const styleStart=html.indexOf('<style id="rk-document-print-readability-final-2026-12-18">');
  const styleEnd=html.indexOf('</style>',styleStart);
  assert.ok(styleStart>=0&&styleEnd>styleStart,'print readability style must be complete');
  const css=html.slice(styleStart,styleEnd);
  assert.ok(css.includes('.rk-invoice-summary-table td{') && css.includes('width:100%!important'));
  assert.ok(css.includes('rk-print-isolated>#printableSlipArea .rk-return-slip') && css.includes('background-color:#fff!important'));
  assert.ok(css.includes('rk-print-isolated>#printableSlipArea') && css.includes('transition:none!important'));
});
