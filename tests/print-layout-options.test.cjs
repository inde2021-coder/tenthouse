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
