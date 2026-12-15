/** DEVELOPER NOTE (हिंदी): Print configuration/options regression; print mode और selected output options सही तरह reflect हों। */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const files=['index.html','public/index.html','backend/public/index.html'];
const cssFiles=['rk-reference-theme.css','public/rk-reference-theme.css','backend/public/rk-reference-theme.css'];
test('all three app entry points share the professional print and thermal layout',()=>{
  const contents=files.map(file=>fs.readFileSync(path.join(root,file),'utf8'));
  assert.ok(contents.every(source=>source===contents[0]),'all deployed HTML entry points must remain identical');
  for(const file of files){
    const source=fs.readFileSync(path.join(root,file),'utf8');
    assert.match(source,/function printWithStampImages\(format\)/,file+': print format chooser exists');
    assert.match(source,/data-print-format="80mm"/,file+': 80mm option exists');
    assert.match(source,/data-print-format="58mm"/,file+': 58mm option exists');
    assert.match(source,/rk-print-format-note/,file+': thermal paper size instruction exists');
    assert.match(source,/invoiceStamp\',\'INVOICE\'/,file+': unpaid invoices also retain an INVOICE stamp');
    assert.match(source,/@page\{size:A4 /,file+': A4 page sizing is selected per document');
    assert.match(source,/@page\{size:auto;margin:2mm\}/,file+': thermal print respects printer paper-size settings');
    assert.match(source,/data-label/,file+': thermal item rows receive readable labels');
    assert.match(source,/rk-print-thermal-80/,file+': 80mm compact receipt styles exist');
    assert.match(source,/rk-print-thermal-58/,file+': 58mm compact receipt styles exist');
    assert.match(source,/rk-print-stamp/,file+': stamp layout is retained');
    assert.match(source,/function rkApplyHindiNamesToPrintTables\(root\)/,file+': printable item names are localized');
    assert.match(source,/getStockHindiName\(item\)\|\|item\.name/,file+': Return and business document rows use Hindi stock names');
    assert.match(source,/const rawName=String\(entry\.itemName/,file+': the final effective Dispatch print handler localizes saved item names');
    assert.match(source,/rkApplyHindiNamesToPrintTables\(area\)/,file+': copied invoice and quotation print tables use Hindi stock names');
    assert.match(source,/getStockHindiName\(item\|\|\{name:e\.itemName/,file+': Dispatch slip prints Hindi stock names');
    assert.match(source,/hindiName=getStockHindiName\(sourceItem\|\|\{name,nameEn:name\}\)\|\|name/,file+': rental invoice resolves Hindi names from booking items');
    assert.match(source,/currentDocumentItems\.push\(\{name,nameHi,qty,rate:/,file+': quotation and tax invoice retain Hindi item names');
    assert.match(source,/stockItem=stockRows\.find\(item=>\[item\.name,item\.nameEn,item\.nameHi\]/,file+': document items resolve their saved stock Hindi name');


  }
  const css=cssFiles.map(file=>fs.readFileSync(path.join(root,file),'utf8'));
  assert.ok(css.every(source=>source===css[0]),'all three print theme files must remain identical');
  for(const rule of ['PRINT CLARITY + DOCUMENT LAYOUT','-webkit-text-fill-color: #111','text-rendering: optimizeLegibility','overflow-wrap: anywhere','font-weight: 800']) assert.ok(css[0].includes(rule),'print stylesheet must include '+rule);
  for(const rule of ['PRINT TABLE AUTO-FIT','width: max-content','min-width: 100%','table-layout: auto','hyphens: auto']) assert.ok(css[0].includes(rule),'print table auto-fit must include '+rule);
});
