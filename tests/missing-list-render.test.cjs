/** DEVELOPER NOTE (हिंदी): Missing/shortage item list rendering tests; empty state और real missing-item rows का display contract verify करें। */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const files=['index.html','public/index.html','backend/public/index.html'];
const html=fs.readFileSync(path.join(root,files[0]),'utf8');
test('Missing List renders on navigation, accepts Firebase object maps, and aligns all eight columns',()=>{
  const contents=files.map(file=>fs.readFileSync(path.join(root,file),'utf8'));
  assert.ok(contents.every(source=>source===html),'all deployed HTML entry points stay byte-identical');
  const renderStart=html.indexOf('function renderMissingItems()');
  const renderEnd=html.indexOf('async function resolveMissingItem(',renderStart);
  assert.ok(renderStart>=0&&renderEnd>renderStart,'Missing List renderer exists');
  const body={innerHTML:''};
  const record={id:'admin-1000-0',bookingId:1000,bookingSource:'admin',customer:'Demo Customer',item:'Ganji + Jhakni',source:'admin',qty:1,unitCharge:0,penalty:0,resolved:false};
  const context={safeGetStorage:key=>key==='missingItemsDatabase'?{'admin-1000-0':record}:[],document:{getElementById:id=>id==='missingTableBody'?body:null},escapeHtml:value=>String(value??''),escapeJs:value=>String(value??'')};
  vm.runInNewContext(html.slice(renderStart,renderEnd)+';renderMissingItems()',context);
  assert.match(body.innerHTML,/Ganji \+ Jhakni/,'Firebase object-map row is visible');
  assert.match(body.innerHTML,/Demo Customer/);
  assert.match(body.innerHTML,/Booking Source|Admin|पुराना रिकॉर्ड|कस्टमर/);
  assert.equal((body.innerHTML.match(/<td>/g)||[]).length,8,'each Missing List row has eight cells');
  assert.match(html,/<th>बुकिंग ID<\/th><th>बुकिंग स्रोत<\/th><th>कस्टमर\/पार्टी<\/th><th>सामान<\/th><th>स्टॉक स्रोत<\/th><th>मिसिंग मात्रा<\/th><th>मिसिंग शुल्क<\/th><th>स्थिति \/ एक्शन<\/th>/);
  assert.match(html,/<tbody id="missingTableBody"><tr><td colspan="8"/);
});
test('opening the Missing List tab always refreshes its table from current storage',()=>{
  const start=html.indexOf('function switchTab(tabId, element)');
  const end=html.indexOf('function rkQuickNav(tabId)',start);
  assert.ok(start>=0&&end>start);
  const switchCode=html.slice(start,end);
  assert.match(switchCode,/tabId\s*===\s*'missing-item'\s*&&\s*typeof renderMissingItems==='function'\)\s*renderMissingItems\(\)/);
});
