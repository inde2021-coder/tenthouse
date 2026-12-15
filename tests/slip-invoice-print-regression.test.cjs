/** Regression tests for invoice thermal selection and accurate slip dispatch metadata. */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'..','backend','public','index.html'),'utf8');

test('invoice offers A4 and thermal paper choices instead of forcing A4',()=>{
  const start=html.indexOf('function printInvoice(){');
  const end=html.indexOf("window.addEventListener('afterprint'",start);
  assert.ok(start>=0&&end>start,'invoice print handler exists');
  const body=html.slice(start,end);
  assert.match(body,/invoiceClone\.removeAttribute\('id'\)/);
  assert.match(body,/invoiceClone\.classList\.add\('rk-print-document'\)/);
  assert.match(body,/printWithStampImages\(\);/);
  assert.doesNotMatch(body,/printWithStampImages\('a4'\)/);
});

test('invoice A4 fit scaling never overrides 80mm/58mm thermal width',()=>{
  const start=html.indexOf('async function printWithStampImages(format)');
  const end=html.indexOf('// Customer login opener',start);
  assert.ok(start>=0&&end>start,'shared print handler exists');
  const body=html.slice(start,end);
  assert.match(body,/area\.style\.removeProperty\('width'\)/);
  assert.match(body,/if\(format==='a4'\)\{/);
  assert.match(body,/area\.dataset\.rkInvoiceFitScale=String\(fitScale\)/);
});

test('Dispatch slip prints each actual dispatch date and stock source',()=>{
  const start=html.indexOf('function printDispatchSlip(id) {');
  const end=html.indexOf('async function sendWhatsAppMessage',start);
  assert.ok(start>=0&&end>start,'dispatch print handler exists');
  const body=html.slice(start,end);
  assert.match(body,/Dispatch Date\(s\):/);
  assert.ok(body.includes('<th>Dispatch Date</th><th>सामान का नाम</th><th>Stock Source</th>'));
  assert.match(body,/escapeHtml\(e\.source\)/);
});

test('Return slip reports dispatch history dates rather than booking date alone',()=>{
  const start=html.indexOf('function printReturnSlip(){');
  const end=html.indexOf('function calculateDashboardStockShortages',start);
  assert.ok(start>=0&&end>start,'return print handler exists');
  const body=html.slice(start,end);
  assert.match(body,/returnDispatchDateLabel/);
  assert.match(body,/Dispatch Date\(s\):/);
});

test('invoice money breakdown keeps labels and amounts in separate aligned columns',()=>{
  assert.match(html,/class="rk-invoice-breakdown"/);
  assert.match(html,/<span>किराया<\/span><strong>₹\$\{/);
  assert.match(html,/<span>Missing सामान का लागू शुल्क<\/span><strong>₹\$\{/);
  assert.match(html,/<span>छूट<\/span><strong>₹\$\{/);
  assert.match(html,/<span>अन्य चार्ज<\/span><strong>₹\$\{/);
  assert.match(html,/class="rk-invoice-totals"/);
  assert.match(html,/class="rk-invoice-balance"/);
  assert.match(html,/grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(html,/rk-invoice-summary-print-fix-2026-12-15/);
  assert.match(html,/#printableSlipArea \.rk-rental-invoice\{background:#fff!important/);
});

test('customer identity block aligns labels and values in invoice and all printed slips',()=>{
  assert.equal((html.match(/class="rk-print-customer-details"/g)||[]).length,4);
  assert.match(html,/rk-print-customer-details\{display:grid!important/);
  assert.match(html,/grid-template-columns:minmax\(82px,34%\) minmax\(0,1fr\)/);
  assert.match(html,/overflow-wrap:anywhere!important/);
  assert.match(html,/rk-print-customer-details-fix-2026-12-15/);
});

test('slip and invoice preview has no hover effects and print is plain white with clear black text',()=>{
  assert.match(html,/rk-slip-invoice-preview-hover-print-clean-2026-12-15/);
  assert.match(html,/#billingInvoicePreview :is\(\*\):hover/);
  assert.match(html,/transform:none!important;[\s\S]*filter:none!important;[\s\S]*box-shadow:none!important/);
  const printStart=html.indexOf('@media print',html.indexOf('rk-slip-invoice-preview-hover-print-clean-2026-12-15'));
  const printCss=html.slice(printStart,html.indexOf('</style>',printStart));
  assert.match(printCss,/#printableSlipArea \{[\s\S]*background:#fff!important/);
  assert.match(printCss,/#printableSlipArea \*[\s\S]*background-image:none!important/);
  assert.match(printCss,/-webkit-text-fill-color:#111!important/);
  assert.match(printCss,/print-color-adjust:economy!important/);
  assert.match(printCss,/\.rk-invoice-balance[\s\S]*background:transparent!important/);
});

test('quotation and tax invoice preview overrides dark theme and removes hover effects',()=>{
  assert.match(html,/rk-quotation-preview-print-clean-2026-12-15/);
  assert.match(html,/html body #documents #businessDocumentPreview \.rk-slip\{[\s\S]*background:#f5f8fc!important/);
  assert.match(html,/html body #documents #businessDocumentPreview \.rk-document-preview-table th\{[\s\S]*background:#e8eef6!important/);
  assert.match(html,/html body #documents #businessDocumentPreview :is\(\*\):hover/);
  assert.match(html,/html body #documents #businessDocumentPreview :is\(\*\):hover::before/);
});
test('quotation print output forces white paper, black text and removes all colored backgrounds',()=>{
  const styleStart=html.indexOf('rk-quotation-preview-print-clean-2026-12-15');
  const printStart=html.indexOf('@media print',styleStart);
  const styleEnd=html.indexOf('</style>',printStart);
  const printCss=html.slice(printStart,styleEnd);
  assert.match(printCss,/#printableSlipArea\[data-print-restore="document"\][\s\S]*background:#fff!important/);
  assert.match(printCss,/background-image:none!important/);
  assert.match(printCss,/-webkit-text-fill-color:#111!important/);
  assert.match(printCss,/print-color-adjust:economy!important/);
  assert.match(html,/area\.dataset\.printRestore='document'/);
});

test('slip and invoice print isolates the printable area and excludes the customer booking portal',()=>{
  assert.match(html,/rk-print-isolate-slip-invoice-only-2026-12-15/);
  const start=html.indexOf('rk-print-isolate-slip-invoice-only-2026-12-15');
  const end=html.indexOf('</style>',start);
  const css=html.slice(start,end);
  assert.match(css,/@media print/);
  assert.match(css,/body\.rk-print-isolated > \*:not\(#printableSlipArea\)\{display:none!important/);
  assert.match(css,/body\.rk-print-isolated > #printableSlipArea\{[\s\S]*display:block!important/);
  assert.match(html,/if\(!barcodeActive\)\{[\s\S]*document\.body\.classList\.add\('rk-print-isolated'\)/);
  assert.match(html,/afterprint',\(\)=>\{document\.body\.classList\.remove\('rk-print-isolated'\)/);
});

test('quotation and print isolation styles are installed in the main document, not the QR popup template',()=>{
  const quoteStyle=html.indexOf('rk-quotation-preview-print-clean-2026-12-15');
  const qrTemplate=html.indexOf("const page='<!doctype html>");
  const qrTemplateEnd=html.indexOf("w.document.open()",qrTemplate);
  const actualBodyClose=html.lastIndexOf('</body>');
  assert.ok(quoteStyle>qrTemplateEnd,'quotation CSS must be outside the QR popup HTML string');
  assert.ok(html.indexOf('rk-print-isolate-slip-invoice-only-2026-12-15')>qrTemplateEnd);
  assert.ok(actualBodyClose>html.indexOf('rk-print-isolate-slip-invoice-only-2026-12-15'));
});

test('invoice, dispatch slip and return slip use unified professional white-paper preview and print styles',()=>{
  assert.match(html,/rk-invoice-dispatch-return-professional-2026-12-15/);
  const start=html.indexOf('rk-invoice-dispatch-return-professional-2026-12-15');
  const end=html.indexOf('</style>',start);
  const css=html.slice(start,end);
  for(const cls of ['.rk-rental-invoice','.rk-dispatch-slip','.rk-return-slip']) assert.ok(css.includes(cls),cls+' style exists');
  assert.match(css,/background:#fff!important/);
  assert.match(css,/color:#172033!important/);
  assert.match(css,/box-shadow:none!important/);
  assert.match(css,/@media print/);
  assert.match(css,/rk-print-isolated #printableSlipArea/);
  assert.match(css,/page-break-inside:avoid!important/);
});

test('quotation print clones only the document, strips controls, and marks its type',()=>{
  const start=html.indexOf('function printBusinessDocument(){');
  const end=html.indexOf('window.onload = function()',start);
  assert.ok(start>=0&&end>start,'business document print handler exists');
  const body=html.slice(start,end);
  assert.match(body,/preview\.firstElementChild\.cloneNode\(true\)/);
  assert.match(body,/documentClone\.classList\.add\('rk-print-document'\)/);
  assert.match(body,/querySelectorAll\('\.no-print,\[data-no-print\],button'\)/);
  assert.match(body,/area\.dataset\.documentType/);
  assert.match(body,/area\.replaceChildren\(documentClone\)/);
});

test('closing a print preview resets print isolation and page format state',()=>{
  const start=html.indexOf('function closePrintableSlipPreview(){');
  const end=html.indexOf('function printReturnSlip(){',start);
  const body=html.slice(start,end);
  assert.match(body,/document\.body\.classList\.remove\('rk-print-isolated'\)/);
  assert.match(body,/delete area\.dataset\.printRestore/);
  assert.match(body,/rk-print-page-format/);
});
