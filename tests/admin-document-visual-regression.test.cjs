'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','backend','public','index.html'),'utf8');
const marker='rk-admin-document-visual-system-2026-12-16';
const start=html.indexOf(marker);
const end=html.indexOf('</style>',start);
const css=html.slice(start,end);
test('Admin visual system improves hierarchy, cards, controls and data-table contrast without hiding features',()=>{
 assert.ok(start>0&&end>start,'final visual stylesheet exists');
 assert.match(css,/#adminPanel \.page-section/);
 assert.match(css,/background:#122238!important/);
 assert.match(css,/background:#0c192a!important/);
 assert.match(css,/table th\{background:#dce7f3!important;color:#142b49!important/);
 assert.match(css,/table td\{background:#fff!important;color:#172033!important/);
 assert.match(css,/overflow-x:auto!important/);
 assert.doesNotMatch(css,/#adminPanel[^}]*display:none!important/);
});
test('Slip, invoice and quotation previews use a consistent white paper surface and readable type',()=>{
 assert.match(css,/#billingInvoicePreview/);
 assert.match(css,/#documents #businessDocumentPreview article\.rk-slip/);
 assert.match(css,/background:#fff!important/);
 assert.match(css,/font-size:11pt!important/);
 assert.match(css,/font-size:22pt!important/);
 assert.match(css,/font-size:18pt!important/);
 assert.match(css,/color:#172033!important/);
 assert.match(css,/background:#e8eef6!important/);
});
test('print isolates only the selected document and excludes customer, admin and login pages',()=>{
 assert.match(css,/body\.rk-print-isolated>\*:not\(#printableSlipArea\)\{display:none!important;visibility:hidden!important\}/);
 assert.match(css,/body\.rk-print-isolated>#printableSlipArea\{position:static!important/);
 assert.match(css,/background:#fff!important/);
 assert.match(css,/color:#111!important/);
 assert.match(css,/break-inside:avoid!important/);
 assert.match(css,/rk-print-thermal-80/);
 assert.match(css,/rk-print-thermal-58/);
});
test('print styles retain the A4 and thermal paper size modes',()=>{
 assert.match(html,/pageStyle\.textContent=format==='a4'[\s\S]*size:A4 /);
 assert.match(css,/width:76mm!important/);
 assert.match(css,/width:54mm!important/);
});

test('all document-specific print presentation is consolidated in the authoritative stylesheet',()=>{
 assert.equal((css.split('@media print').length-1),1);
 assert.match(css,/:has\(thead\)/);
 assert.match(css,/rk-shop-brand img/);
 for(const old of ['rk-colorful-print-slips-v1','rk-compact-color-print-v2','rk-reference-exact-print-format-v1','rk-reliable-invoice-slip-print-fix']) assert.equal(html.includes(old),false,old+' legacy print layer removed');
});

test('legacy hero viewport rules cannot reapply a dark document print background',()=>{
 assert.equal(html.includes('@media print{html body #printableSlipArea .rk-print-document{background:#10233a!important'),false);
});

test('no late stylesheet can override white document preview or print surfaces with a dark theme',()=>{
 const heroStyle=html.match(/<style id="rk-hero-viewport-fit-v2">([\s\S]*?)<\/style>/);
 assert.ok(heroStyle);
 assert.doesNotMatch(heroStyle[1], /#printableSlipArea \.rk-print-document/);
 assert.doesNotMatch(html, /background:#10233a!important/);
 assert.match(css, /#printableSlipArea[^}]*background:#fff!important/);
});
