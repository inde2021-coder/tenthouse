'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','backend','public','index.html'),'utf8');
test('invoice offers A4 and thermal paper choices and shared print cleanup',()=>{
 const start=html.indexOf('function printInvoice(){');
 const end=html.indexOf("window.addEventListener('afterprint'",start);
 assert.ok(start>=0&&end>start);
 const body=html.slice(start,end);
 assert.match(body,/invoiceClone\.removeAttribute\('id'\)/);
 assert.match(body,/invoiceClone\.classList\.add\('rk-print-document'\)/);
 assert.match(body,/printWithStampImages\(\);/);
 assert.doesNotMatch(body,/printWithStampImages\('a4'\)/);
});
test('invoice money rows and customer identity remain readable on white paper',()=>{
 const start=html.indexOf('<style id="rk-admin-document-visual-system-2026-12-16">');
 const end=html.indexOf('</style>',start);
 assert.ok(start>=0&&end>start);
 const css=html.slice(start,end);
 assert.ok(css.includes('.rk-invoice-amount-cell :is(.rk-invoice-breakdown p,.rk-invoice-totals p,.rk-invoice-totals h3){display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;column-gap:6px!important;padding:3px 4px!important;font-size:9pt!important}'));
 assert.ok(css.includes('.rk-print-customer-details>div{padding:3px!important;column-gap:6px!important;font-size:9pt!important}'));
 assert.ok(css.includes('#printableSlipArea th{background:#fff!important;font-weight:850!important}'));
});

test('invoice A4 keeps readable natural scale while thermal formats retain their own layout',()=>{
 const start=html.indexOf('async function printWithStampImages(format)');
 const end=html.indexOf('// Customer login opener',start);
 assert.ok(start>=0&&end>start);
 const body=html.slice(start,end);
 assert.match(body,/Never shrink an A4 invoice/);
 assert.match(body,/area\.style\.zoom='1'/);
 assert.match(body,/area\.style\.setProperty\('width','100%','important'\)/);
 assert.doesNotMatch(body,/availableHeight|availableWidth|fitScale|rkInvoiceFitScale=String/);
});
test('Dispatch slip prints actual dispatch dates and stock source',()=>{
 const start=html.indexOf('function printDispatchSlip(id) {');
 const end=html.indexOf('async function sendWhatsAppMessage',start);
 assert.ok(start>=0&&end>start);
 const body=html.slice(start,end);
 assert.match(body,/Dispatch Date\(s\):/);
 assert.ok(body.includes('<th>Dispatch Date</th><th>सामान का नाम</th><th>Stock Source</th>'));
 assert.match(body,/escapeHtml\(e\.source\)/);
});
test('Return slip reports dispatch history dates',()=>{
 const start=html.indexOf('function printReturnSlip(){');
 const end=html.indexOf('function calculateDashboardStockShortages',start);
 assert.ok(start>=0&&end>start);
 const body=html.slice(start,end);
 assert.match(body,/returnDispatchDateLabel/);
 assert.match(body,/Dispatch Date\(s\):/);
});
test('invoice money breakdown and customer details retain structured columns',()=>{
 assert.match(html,/class="rk-invoice-breakdown"/);
 assert.match(html,/<span>किराया<\/span><strong>₹\$\{/);
 assert.match(html,/class="rk-invoice-totals"/);
 assert.match(html,/class="rk-invoice-balance"/);
 assert.match(html,/class="rk-print-customer-details"/);
 assert.match(html,/rk-admin-document-visual-system-2026-12-16/);
});
test('document preview and print styling are maintained in one authoritative stylesheet',()=>{
 assert.match(html,/rk-admin-document-visual-system-2026-12-16/);
 for(const old of ['rk-print-clean-layout-final-2026-12-15','rk-slip-invoice-preview-hover-print-clean-2026-12-15','rk-print-final-legibility-v2','rk-print-page-typography-layout-v3','rk-quotation-preview-print-clean-2026-12-15','rk-document-preview-strong-paper-override-2026-12-15','rk-invoice-dispatch-return-professional-2026-12-15','rk-print-isolate-slip-invoice-only-2026-12-15','rk-colorful-print-slips-v1','rk-compact-color-print-v2','rk-reference-exact-print-format-v1','rk-reliable-invoice-slip-print-fix']) assert.equal(html.includes(old),false,old+' must not return');
 const centralStart=html.indexOf('<style id="rk-admin-document-visual-system-2026-12-16">');
 const centralEnd=html.indexOf('</style>',centralStart);
 const centralCss=html.slice(centralStart,centralEnd);
 assert.equal((centralCss.split('@media print').length-1),1);
 assert.match(centralCss,/:has\(thead\)/);
 assert.match(centralCss,/rk-shop-brand img/);
});
