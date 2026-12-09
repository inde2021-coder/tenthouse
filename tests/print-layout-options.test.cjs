'use strict';
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const files=['index.html','public/index.html','backend/public/index.html'];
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
  }
});

const themeFiles=['rk-reference-theme.css','public/rk-reference-theme.css','backend/public/rk-reference-theme.css'];
test('all shipped print stylesheets stay identical and enforce crisp, content-sized print tables',()=>{
  const styles=themeFiles.map(file=>fs.readFileSync(path.join(root,file),'utf8'));
  assert.ok(styles.every(source=>source===styles[0]),'all deployed print stylesheets must remain identical');
  const css=styles[0];
  assert.match(css,/PRINT CLARITY FIX — A4\/thermal documents/,'print clarity patch is present');
  assert.match(css,/filter:none!important/,'blur and inherited filters are removed in print');
  assert.match(css,/text-shadow:none!important/,'text shadows are removed in print');
  assert.match(css,/table-layout:auto!important/,'table columns size to their content');
  assert.match(css,/overflow-wrap:anywhere!important/,'long Hindi item names can wrap instead of clipping');
  assert.match(css,/Noto Sans Devanagari/,'Devanagari print font is selected');
});

test('dispatch, return, rental invoice and quotation print Hindi item names',()=>{
  const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.ok(source.includes('function getHindiRentalItemName(value)'), 'Hindi item-name formatter exists');
  for(const label of ['गिलास','स्टील बाल्टी','चूल्हा','कड़ाही','कटोरी','रोटी तवा']) assert.ok(source.includes(label),'Hindi catalog mapping missing: '+label);
  assert.ok(source.includes('return {name:getHindiRentalItemName('), 'dispatch slip uses Hindi item names');
  assert.ok(source.includes('escapeHtml(getHindiRentalItemName(item))}</td><td>${sent}'), 'return slip uses Hindi item names');
  assert.ok(source.includes('escapeHtml(getHindiRentalItemName(name))}</td><td>${dispatchQty}'), 'rental invoice uses Hindi item names');
  assert.ok(source.includes('currentDocumentItems.map(item=>type===\'tax-invoice\'?`<tr><td>${escapeHtml(getHindiRentalItemName(item))}'), 'quotation and tax invoice use Hindi item names');
});
