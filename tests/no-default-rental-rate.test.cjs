/** DEVELOPER NOTE (हिंदी): Rental rate safety regression; missing/unknown item rate पर काल्पनिक default rent charge न लगाया जाए। */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const files=['index.html','public/index.html','backend/public/index.html'];
const html=fs.readFileSync(path.join(root,files[0]),'utf8');
test('missing rental rates never default to ₹500 and legacy phantom snapshots are neutralized',()=>{
  const contents=files.map(file=>fs.readFileSync(path.join(root,file),'utf8'));
  assert.ok(contents.every(source=>source===html),'all deployable HTML entry points stay byte-identical');
  const start=html.indexOf('function getRentalUnitRate(entry,item)');
  const end=html.indexOf('function getDispatchEntryRentalSlices(b)',start);
  assert.ok(start>=0&&end>start,'shared rental-rate resolver exists');
  const helper=html.slice(start,end);
  const getRate=vm.runInNewContext(helper+';getRentalUnitRate',{Math,Number});
  assert.equal(getRate(null,{}),0,'missing item rate is zero');
  assert.equal(getRate(null,{rentPrice:0}),0,'explicit zero rate remains zero');
  assert.equal(getRate(null,{rentPrice:125}),125,'configured item rate is preserved');
  assert.equal(getRate({unitRent:500},{}),0,'legacy phantom ₹500 snapshot is neutralized');
  assert.equal(getRate({unitRent:500,unitRentConfigured:true},{}),500,'explicitly configured historical rate is retained');
  assert.equal(getRate({unitRent:90,unitRentConfigured:false},{rentPrice:125}),0,'unconfigured dispatch snapshot is not repriced later');
  assert.equal(getRate({unitRent:90},{rentPrice:125}),90,'dispatch-time rate snapshot is retained');
  for(const file of files){
    const source=fs.readFileSync(path.join(root,file),'utf8');
    assert.doesNotMatch(source,/(?:rentPrice|unitRent)[^\\n]{0,100}\\?\\?500/,file+': no hidden ₹500 fallback');
    assert.match(source,/unitRentConfigured:/,file+': dispatch records rate provenance');
    assert.match(source,/rk-rate-warning/,file+': invoice flags items with no configured rate');
    assert.match(source,/getRentalUnitRate\(null,i\)/,file+': customer status uses the same no-default rate');
  }
  const totalStart=html.indexOf('function calculateBookingTotalRent(b)');
  const totalEnd=html.indexOf('function loadAllFirebaseData()',totalStart);
  const total=html.slice(totalStart,totalEnd);
  assert.match(total,/getRentalUnitRate\(/);
  assert.doesNotMatch(total,/\\?\\?500/);
  const baseStart=html.indexOf('function calculateBookingBaseRent(b)');
  const baseEnd=html.indexOf('function searchBillingCustomer()',baseStart);
  const base=html.slice(baseStart,baseEnd);
  assert.match(base,/getRentalUnitRate\(/);
  assert.doesNotMatch(base,/\\?\\?500/);
});
