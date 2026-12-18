'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','backend','public','index.html'),'utf8');
const id='rk-admin-document-visual-system-2026-12-16';
const start=html.indexOf('<style id="'+id+'">');
const end=html.indexOf('</style>',start);
const css=html.slice(start,end);
test('one authoritative stylesheet owns document preview and print presentation',()=>{
 assert.ok(start>0&&end>start);
 for(const old of ['rk-print-clean-layout-final-2026-12-15','rk-slip-invoice-preview-hover-print-clean-2026-12-15','rk-print-final-legibility-v2','rk-print-page-typography-layout-v3','rk-quotation-preview-print-clean-2026-12-15','rk-document-preview-strong-paper-override-2026-12-15','rk-invoice-dispatch-return-professional-2026-12-15','rk-print-isolate-slip-invoice-only-2026-12-15','rk-colorful-print-slips-v1','rk-compact-color-print-v2','rk-reference-exact-print-format-v1','rk-reliable-invoice-slip-print-fix']) assert.equal(html.includes(old),false,old+' legacy layer removed');
 assert.match(css,/businessDocumentPreview article\.rk-slip/);
 assert.match(css,/billingInvoicePreview/);
 assert.match(css,/background:#fff!important/);
 assert.match(css,/color:#172033!important/);
 assert.match(css,/font-size:22pt!important/);
 assert.match(css,/grid-template-columns:minmax\(0,1fr\) auto/);
});
test('invoice totals, QR, signature and customer details stay aligned',()=>{
 assert.match(css,/rk-invoice-breakdown/);
 assert.match(css,/rk-invoice-totals/);
 assert.match(css,/rkInvoicePreviewQr/);
 assert.match(css,/rk-invoice-signature-row/);
 assert.match(css,/rk-print-customer-details/);
 assert.match(css,/overflow-wrap:anywhere!important/);
});
test('print isolates the chosen document, uses white paper, and preserves A4 and thermal widths',()=>{
 assert.match(css,/@media print/);
 assert.match(css,/body\.rk-print-isolated>\*\:not\(#printableSlipArea\)/);
 assert.match(css,/background:#fff!important/);
 assert.match(css,/color:#111!important/);
 assert.match(css,/rk-print-thermal-80/);
 assert.match(css,/rk-print-thermal-58/);
 assert.match(css,/size:A4 portrait/);
 assert.equal((css.split('@media print').length-1),1,'one print block owns document print rules');
 assert.match(css,/:has\(thead\)/);
 assert.match(css,/rk-shop-brand img/);
});
test('preview hover and focus effects are disabled for business documents',()=>{
 assert.match(css,/businessDocumentPreview :is\(\*\):hover/);
 assert.match(css,/transform:none!important/);
 assert.match(css,/animation:none!important/);
});

test('invoice and return/dispatch print layouts use balanced columns and compact signatures',()=>{
 assert.match(css,/rk-dispatch-slip table:nth-of-type(2)/);
 assert.match(css,/rk-return-slip table:nth-of-type(2)/);
 assert.match(css,/table-layout:fixed!important/);
 assert.match(css,/min-height:76px!important/);
 assert.match(css,/overflow-wrap:anywhere!important/);
});

test('final print cascade keeps dispatch and return tables inside landscape paper',()=>{
 const finalId='rk-print-layout-final-cascade-2026-12-18';
 const finalStart=html.lastIndexOf('<style id="'+finalId+'">');
 const finalEnd=html.indexOf('</style>',finalStart);
 const finalCss=html.slice(finalStart,finalEnd);
 assert.ok(finalStart>0&&finalEnd>finalStart);
 assert.match(finalCss,/rk-dispatch-slip>table:nth-of-type(2)/);
 assert.match(finalCss,/rk-return-slip>table:nth-of-type(2)/);
 assert.match(finalCss,/table-layout:fixed!important/);
 assert.match(finalCss,/overflow-wrap:anywhere!important/);
 assert.match(finalCss,/min-height:76px!important/);\n assert.match(finalCss,/nth-child\\(6\\)\\{width:19%!important\\}/);
 assert.match(finalCss,/@page\{size:A4 landscape/);
});
