/** DEVELOPER NOTE (हिंदी): Return slip quantity regression; return quantity, original dispatch quantity और remaining stock गणना की consistency verify करें। */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');

const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');

test('Return Slip aggregates multiple Dispatch entries into one Hindi item row and exact missing quantity',()=>{
  const start=html.indexOf('function printReturnSlip(){');
  const end=html.indexOf('function calculateDashboardStockShortages',start);
  assert.ok(start>=0&&end>start,'effective Return Slip function is present');
  const fn=html.slice(start,end);
  const area={dataset:{},style:{},innerHTML:''};
  const booking={
    id:'1000',bookingNo:1000,name:'Test Customer',address:'Test Address',mob:'9999999999',date:'2026-12-08',
    status:'Returned',actualReturnDate:'2026-12-09',
    items:[{name:'Glass',nameHi:'गिलास',returnedQty:90,missingQty:10,source:'admin'}],
    dispatchEntries:[
      {itemIndex:0,itemName:'Glass',qty:60,date:'2026-12-08',source:'admin'},
      {itemIndex:0,itemName:'Glass',qty:40,date:'2026-12-08',source:'admin'}
    ]
  };
  const context={
    activeReturnBookingId:'1000',
    activeReturnBookingSource:'admin',
    safeGetStorage:key=>key==='softwareBookings'?[booking]:key==='softwareSettings'?{}:[],
    bookingSourceKey:()=> 'admin',
    showActionMessage:message=>{throw new Error(message)},
    document:{getElementById:id=>id==='printableSlipArea'?area:null},
    escapeHtml:value=>String(value??''),
    getBookingDisplayNumber:b=>b.bookingNo,
    getStockHindiName:item=>item?.nameHi||item?.name||'',
    rkPrintStampHtml:()=>'<span>STAMP</span>'
  };
  vm.runInNewContext(fn+';printReturnSlip()',context);
  assert.ok(area.innerHTML.includes('<th>Dispatch Qty</th><th>Return Qty</th><th>Missing Qty</th>'));
  assert.ok(area.innerHTML.includes('<tr><td>1</td><td>गिलास</td><td>100</td><td>90</td><td>10</td></tr>'));
  assert.equal(area.innerHTML.split('<tr><td>1</td>').length-1,1,'same item must print as one summary row');
});
