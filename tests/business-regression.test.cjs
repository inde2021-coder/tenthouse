/** DEVELOPER NOTE (हिंदी): व्यापक business regression suite। Booking IDs, payments, stock, dispatch, Firebase/API और अन्य critical source contracts यहाँ जाँचे जाते हैं; नए business rule के लिए focused test भी जोड़ें। */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');

test('customer portal booking ID allocation avoids collisions with admin booking IDs', () => {
  const start=backend.indexOf("const adminBookingIds = new Set((await storeList('tent_erp_data/bookings'))");
  assert.notEqual(start,-1,'portal booking creation must read admin booking IDs before allocation');
  const allocation=backend.slice(start,backend.indexOf("const booking={id,...parsed.data",start));
  assert.ok(allocation.includes("let id=Date.now()*1000+crypto.randomInt(0,1000);"),"portal IDs should not reuse the admin timestamp format");
  assert.ok(allocation.includes("while(adminBookingIds.has(String(id)) || await storeGet('erpData/customerBookings/'+String(id)))id++;") ,'allocation must check both collections before accepting the ID');
});

test('booking display serials start at 1000 and allocate atomically without changing primary IDs', () => {
  assert.match(backend, /erpPrivate\/bookingDisplayCounter/);
  assert.ok(backend.includes('Number(current.value)>=999?Number(current.value):999'));
  assert.match(backend, /const next=last\+amount/);
  assert.match(backend, /firebaseRestConditionalWrite\(path,'PUT',next,current\.etag\)/);
  assert.match(backend, /const \[bookingNo\]=await allocateBookingDisplayNumbers\(1\)/);
  assert.match(backend, /const booking=\{id,bookingNo,/);
  assert.match(backend, /bookingNo:booking\.bookingNo\|\|null/);
  assert.ok(backend.includes("String(row.bookingNo||'')===String(req.params.id)"));
  assert.match(html, /allocate-display-numbers/);
  assert.match(html, /bookingNo:allocationData\.bookingNumbers\[i\]/);
  assert.match(html, /b\.bookingNo\|\|b\.id/);
  assert.ok(html.includes("if(!/^\\d{1,16}$/.test(id)"));
});

test('booking cancellation preserves the booking, payment ledger, and dispatched stock history', () => {
  const start = html.indexOf('async function deleteBooking(id)');
  const end = html.indexOf('async function editBooking(id)', start);
  assert.notEqual(start, -1, 'booking cancellation handler must exist');
  assert.notEqual(end, -1, 'booking edit handler must follow cancellation handler');
  const cancel = html.slice(start, end);
  assert.match(cancel, /b\.status='Cancelled'/);
  assert.match(cancel, /cancelledAt/);
  assert.doesNotMatch(cancel, /rkPaymentLedger.*filter|filter.*rkPaymentLedger/,
    'cancellation must not modify payment ledger entries');
  assert.doesNotMatch(cancel, /filter\(x=>String\(x\.bookingId\)!==String\(id\)\)/,
    'cancellation must not delete linked payment ledger entries');
  assert.doesNotMatch(cancel, /nextBookings=rows\.filter/,
    'cancellation must retain the original booking record');
  assert.match(cancel, /Dispatch.*Return.*Missing/s,
    'dispatched bookings must be blocked until stock return is reconciled');
});

test('customer booking workflow accepts missing-item recovery mode used by the UI', () => {
  const workflowStart = backend.indexOf("app.put('/api/customer/bookings/:id/workflow'");
  assert.notEqual(workflowStart, -1);
  const workflowRoute = backend.slice(workflowStart, backend.indexOf("app.get('/api/customer/bookings/:id/status'", workflowStart));
  assert.match(workflowRoute, /mode:z\.enum\(\['FINAL','PARTIAL','MISSING_RECOVERY'\]\)/);
  assert.match(html,/mode:'MISSING_RECOVERY',items:\[\{itemIndex,itemName:it\.name,source:it\.source==='third-party'\?'third-party':'admin',partyName:it\.partyName\|\|'',qty,quality\}\]/);
});

test('Firebase settings sync strips admin tokens, API keys, and payment gateway secrets', () => {
  const code=sourceBetween('function sanitizeCloudSettings(settings)', '        // Keep local writes immediate');
  const context={Object,Array};
  const result=vm.runInNewContext(code+';sanitizeCloudSettings({businessName:"RK Tent House",backendApiUrl:"https://api.example",aiAccessToken:"admin-secret",payGatewayKey:"gateway-secret",publicApiKey:"public-but-sensitive",termsConditions:"Terms",otpChannel:"off"})',context);
  assert.deepEqual({...result},{businessName:"RK Tent House",backendApiUrl:"https://api.example",termsConditions:"Terms",otpChannel:"off"});
});
test('Firebase sync, pending queue, and initial sync sanitize software settings', () => {
  const sync=sourceBetween('function sanitizeCloudSettings(settings)', "        window.addEventListener('online'");
  assert.match(sync,/sanitizeCloudValue\(cloudKey, value\)/);
  assert.match(html,/sanitizeCloudValue\(cloudKey, JSON.parse\(raw\)\)/);
  assert.match(sync,/stableCloudJson\(latest\[cloudKey\]\)===stableCloudJson\(value\)/);
  assert.match(sync,/delete latest\[cloudKey\]/);
  assert.match(html,/Firebase secret cleanup failed/);
  assert.match(html,/existingLocal\[secretKey\]/);
  assert.match(html,/JSON\.stringify\(cloudSafeSettings\) !== JSON\.stringify\(cloudData\[cloudKey\]\)/);
  assert.match(html,/commitCloudSyncUpdates\(\{\[cloudKey\]:cloudSafeSettings\}\)/);
});


test('Firebase dataset sync uses compare-and-swap against the last cloud baseline', () => {
  const sync=sourceBetween('function stableCloudJson(value)', "        window.addEventListener('online'");
  assert.match(sync,/dbRef\.transaction\(current=>/);
  assert.match(sync,/mergeCloudValuesThreeWay\([\s\S]*?normalizeCloudSyncMergeValue\(key,baseline\[key\]\)[\s\S]*?normalizeCloudSyncMergeValue\(key,updates\[key\]\)[\s\S]*?normalizeCloudSyncMergeValue\(key,remote\)/);
  assert.match(sync,/reason:'remote-changed'/);
  assert.match(sync,/rkCloudSyncBaseline/);
  assert.match(sync,/cloudSyncWriteQueue\.then/);
});
test('Firebase writes to independent datasets run concurrently while same-dataset writes remain ordered', () => {
  const sync=sourceBetween('let cloudSyncWriteQueue=Promise.resolve();', "        window.addEventListener('online'");
  assert.match(sync,/const cloudSyncWriteQueues=new Map\(\)/);
  assert.match(sync,/if\(keys\.length===1\)/);
  assert.match(sync,/cloudSyncWriteQueues\.get\(key\)/);
  assert.match(sync,/cloudSyncWriteQueues\.set\(key,settled\)/);
  assert.match(sync,/cloudSyncWriteQueue\.then\(run\)/);
  assert.match(sync,/const latestBaseline=safeGetStorage\('rkCloudSyncBaseline',\{\}\)/);
  assert.match(sync,/for\(const key of keys\)latestBaseline\[key\]=values\[key\]/);
});

test('queued offline changes are retried after every Firebase snapshot, not only initial login', () => {
  const listenerStart=html.indexOf("dbRef.on('value', async (snapshot) => {");
  const listenerEnd=html.indexOf("}, (error) => {",listenerStart);
  assert.ok(listenerStart>=0&&listenerEnd>listenerStart);
  const listener=html.slice(listenerStart,listenerEnd);
  assert.match(listener,/if \(Object\.keys\(safeGetStorage\('rkPendingCloudSync',\{\}\)\)\.length\)\s*\{\s*await flushPendingCloudSync\(\);\s*\}/);
  assert.match(listener,/window\.__rkCloudInitialSnapshotReady = true;/);
  assert.doesNotMatch(listener,/if \(!window\.__rkCloudInitialSnapshotReady\)\s*\{[^}]*await flushPendingCloudSync/s);
});

test('offline pending sync and critical inventory batches refuse stale cloud overwrites', () => {
  const sync=sourceBetween('function stableCloudJson(value)', "        window.addEventListener('online'");
  const batch=sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        function safeSetStorageBatch(entries)');
  assert.match(sync,/Pending sync stopped due to remote conflict/);
  assert.match(batch,/commitCloudSyncUpdates\(updates,expectedBaseline(?:,options)?\)/);
  assert.match(batch,/Firebase conflict/);
  assert.doesNotMatch(batch,/await dbRef\.update\(updates\)/);
});
test('Firebase value listener records server baseline before applying remote datasets', () => {
  assert.match(html,/const cloudBaseline=safeGetStorage\('rkCloudSyncBaseline',\{\}\)/);
  assert.match(html,/cloudBaseline\[cloudKey\]=Object\.prototype\.hasOwnProperty\.call\(cloudData,cloudKey\)\?cloudData\[cloudKey\]:null/);
});

test('pending Firebase sync waits for the first cloud snapshot before flushing', () => {
  const authStart=html.indexOf("firebase.auth().onAuthStateChanged(async (user) => {");
  const listenerStart=html.indexOf("dbRef.on('value', async (snapshot) => {",authStart);
  const baselineSave=html.indexOf("localStorage.setItem('rkCloudSyncBaseline',JSON.stringify(cloudBaseline));",listenerStart);
  const firstFlush=html.indexOf("await flushPendingCloudSync();",baselineSave);
  assert.ok(authStart>=0&&listenerStart>authStart);
  assert.ok(baselineSave>listenerStart&&firstFlush>baselineSave);
  assert.doesNotMatch(html.slice(authStart,listenerStart),/flushPendingCloudSync\(\)/);
  assert.match(html,/!Object\.prototype\.hasOwnProperty\.call\(cloudBaseline,cloudKey\) && !Object\.prototype\.hasOwnProperty\.call\(cloudData,cloudKey\)/);
});

test('offline and local-only transactions enqueue every changed dataset for later Firebase sync', () => {
  const transaction=sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        function safeSetStorageBatch(entries)');
  assert.ok(transaction.includes('queuePendingCloudBatch(entries,expectedBaseline)'));
  assert.ok(transaction.includes('इंटरनेट आने पर पूरा Inventory batch एक साथ sync होगा।'));
});

test('Firebase rules allow an authenticated admin to read only their own UID grant', () => {
  const rules = JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '..', 'database.rules.json'), 'utf8')).rules;
  assert.equal(rules['.read'], false);
  assert.equal(rules['.write'], false);
  assert.equal(rules.tent_erp_data['.read'], "auth != null && root.child('erp_admins').child(auth.uid).val() === true");
  assert.equal(rules.tent_erp_data['.write'], "auth != null && root.child('erp_admins').child(auth.uid).val() === true");
  assert.equal(rules.erp_admins['$uid']['.read'], 'auth != null && auth.uid === $uid');
  assert.equal(rules.erp_admins['$uid']['.write'], false);
});
test('local Admin login exchanges a server password for a Firebase custom token before revealing admin data', () => {
  const completion = sourceBetween('async function completeAdminLogin(signedInUser)', '// Never send credentials');
  assert.ok(completion.includes("'/api/admin/session'"));
  assert.ok(completion.includes("Authorization:'Bearer '+idToken"));
  assert.ok(completion.indexOf('if(!response.ok)') >= 0 && completion.indexOf('if(!response.ok)') < completion.indexOf("const panel=document.getElementById('adminPanel')"));
  const login = sourceBetween('async function handleLocalAdminLogin(event)', 'function returnToCustomerPortal()');
  assert.ok(login.includes("'/api/admin/login'"));
  assert.ok(login.includes('firebase.auth().signInWithCustomToken(data.customToken)'));
  assert.match(backend, /ADMIN_LOCAL_PASSWORD/);
  assert.match(backend, /adminAuth\.createCustomToken\(uid/);
  assert.match(backend, /provider === 'custom' && decoded\.role === 'admin'/);
  assert.match(backend, /provider === 'google\.com' && decoded\.email_verified === true/);
  assert.match(backend, /firebaseRestGet\('erp_admins\/' \+ decoded\.uid/);
  assert.match(backend, /ADMIN_BOOTSTRAP_EMAIL/);
  assert.match(backend, /verifiedEmail === bootstrapEmail/);
  assert.match(backend, /current === null \? true : current/, 'owner bootstrap must not re-enable a revoked grant');
});

test('settings save distinguishes local queued persistence from Firebase-confirmed persistence', () => {
  const code=sourceBetween('async function saveSettings(event)', 'let customerCart = []');
  assert.match(code,/hasOwnProperty\.call\(safeGetStorage\('rkPendingCloudSync',\{\}\),'settings'\)/);
  assert.match(code,/Firebase Cloud Sync बाकी है/);
});
test('backup restore warns that payment ledger is replaced and distinguishes pending cloud sync', () => {
  const code=sourceBetween('function restoreFullBackup(event)', 'function resetAllSoftwareData()');
  assert.match(code,/Payment Ledger और अन्य चुने हुए रिकॉर्ड भी शामिल हैं/);
  assert.match(code,/entries\.some\(\(\[key\]\)=>Object\.prototype\.hasOwnProperty\.call\(pendingCloud,CLOUD_KEY_MAP\[key\]\)\)/);
  assert.match(code,/Payment Ledger सहित चुना हुआ डेटा Firebase में sync होना बाकी है/);
});
test('full backups and restores exclude private settings credentials', () => {
  const backup=html.slice(html.indexOf('function exportFullBackup()'),html.indexOf('function restoreFullBackup(event)'));
  const restore=html.slice(html.indexOf('function restoreFullBackup(event)'),html.indexOf('function resetAllSoftwareData()'));
  assert.match(backup,/sanitizeCloudSettings\(safeGetStorage\(k,\{\}\)\)/);
  assert.match(restore,/map\(\(\[k,v\]\)=>\[k,k==='softwareSettings'\?sanitizeCloudSettings\(v\):v\]\)/);
  assert.match(html,/Backup में API Token, Gateway Key और अन्य secrets शामिल नहीं होंगे/);
});

test('Vercel backend serves the synced frontend and PWA assets from its project root', () => {
  const path = require('node:path');
  const publicDir = path.join(__dirname, '..', 'backend', 'public');
  assert.ok(backend.includes("express.static(path.resolve(backendDir, '../public')"));
  assert.ok(backend.includes("app.get('/api/health', healthCheck)"));
  assert.ok(backend.includes("app.get('/api/ready', readinessCheck)"));
  assert.equal(fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8'), html);
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8'), html);
  assert.ok(html.includes("window.location.origin"), 'backend API should default to the current deployment origin');
  assert.ok(html.includes('appassets.androidplatform.net'), 'Android WebView should retain the configured remote backend default');
  for (const asset of ['icon.svg', 'manifest.webmanifest', 'sw.js']) {
    assert.ok(fs.existsSync(path.join(publicDir, asset)), `missing backend public asset: ${asset}`);
  }
});

test('service worker never caches private API responses or falls back to cached HTML for API failures', () => {
  const rootSw = fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const backendSw = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'public', 'sw.js'), 'utf8');
  assert.equal(rootSw, backendSw, 'all deployed service worker copies must match');
  assert.doesNotThrow(() => new vm.Script(rootSw), 'service worker must parse as JavaScript');
  assert.match(rootSw, /rk-tent-erp-shell-v6/);
  const apiGuard = rootSw.indexOf("if (url.pathname.startsWith('/api/') || url.pathname.includes('/.')) return;");
  const navigationFallback = rootSw.indexOf("if (request.mode === 'navigate' || request.destination === 'document')", apiGuard);
  assert.ok(apiGuard >= 0 && navigationFallback > apiGuard);
  const guardedSection = rootSw.slice(apiGuard, navigationFallback);
  assert.doesNotMatch(guardedSection, /caches\.open|event\.respondWith/);
  assert.match(rootSw, /const cacheable = \['script', 'style', 'image', 'font', 'manifest'\]/);
  assert.match(rootSw, /request\.mode === 'navigate'/);
  assert.match(rootSw, /key\.startsWith\('rk-tent-erp-shell-'\)/);
});

test('production readiness requires a successful bounded Firebase RTDB read', async () => {
  const start = backend.indexOf('const readinessCheck =');
  const end = backend.indexOf("app.get('/ready'", start);
  assert.notEqual(start, -1, 'missing readiness handler in backend source');
  assert.notEqual(end, -1, 'missing readiness route in backend source');
  const code = backend.slice(start, end);
  const makeResponse = () => ({
    code: null, headers: {}, body: null,
    status(value) { this.code=value; return this; },
    set(key,value) { this.headers[key]=value; return this; },
    json(value) { this.body=value; return this; }
  });
  let probePath = '';
  const makeHandler = (adminDb, firebaseRead) => vm.runInNewContext(code + '; readinessCheck', {
    adminDb, firebaseRestGet: firebaseRead, isProd:true,
    deploymentEnvironment:'production', console,
    Promise, Error, setTimeout, clearTimeout
  });
  const successResponse = makeResponse();
  const successHandler = makeHandler({}, async path => { probePath=path; return []; });
  await successHandler({}, successResponse);
  assert.equal(probePath,'tent_erp_data/stock');
  assert.equal(successResponse.code,200);
  assert.equal(successResponse.body.databaseProbe,'passed');
  const failedResponse = makeResponse();
  const failedHandler = makeHandler({}, async () => { throw new Error('permission denied'); });
  await failedHandler({}, failedResponse);
  assert.equal(failedResponse.code,503);
  assert.equal(failedResponse.body.persistentDatabaseReady,false);
  assert.equal(failedResponse.body.databaseProbe,'failed');
  const missingResponse = makeResponse();
  await makeHandler(null)({}, missingResponse);
  assert.equal(missingResponse.code,503);
  assert.equal(missingResponse.body.databaseProbe,'not_configured');
});

function sourceBetween(startMarker, endMarker) {
  let start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  const sourceAware = /resolveMissingItem|recoverMissingItem|completeManualReturnProcess|printReturnSlip|loadReturnBookingForCounting|renderMissingRecoveryRows|renderMissingItems/.test(startMarker);
  if (sourceAware) {
    const helperStart = html.indexOf('function bookingSourceKey(');
    const activeState = html.indexOf('let activeReturnBookingId', helperStart);
    if (helperStart >= 0 && activeState > helperStart) {
      return html.slice(helperStart, activeState) + html.slice(start, end);
    }
  }
  return html.slice(start, end);
}

function storageBatchSource() {
  return sourceBetween('function safeSetStorageBatch(entries)', 'function showActionMessage(');
}

function mockStorageForBatch(store) {
  return {
    getItem: key => Object.prototype.hasOwnProperty.call(store, key) ? JSON.stringify(store[key]) : null,
    setItem: (key, value) => { store[key] = JSON.parse(value); },
    removeItem: key => { delete store[key]; }
  };
}

function runRentFunction(functionName, booking, missingRows = []) {
  const start = html.indexOf(`function ${functionName}(`);
  const next = functionName === 'calculateBookingTotalRent'
    ? html.indexOf('        function loadAllFirebaseData()', start)
    : html.indexOf('        function searchBillingCustomer()', start);
  assert.notEqual(start, -1);
  assert.notEqual(next, -1);
  const helperStart = html.indexOf('function getRentalUnitRate(entry,item)');
  const helperEnd = html.indexOf('        function calculateBookingTotalRent(b)', helperStart);
  const sharedHelpers = helperStart >= 0 && helperEnd >= 0 ? html.slice(helperStart, helperEnd) : '';
  const code = html.slice(start, next);
  const context = { booking, safeGetStorage: key => key === 'missingItemsDatabase' ? missingRows : [], getMissingChargeTotal: b => missingRows.filter(row => String(row.bookingId) === String(b.id) && !row.resolved && (Number(row.qty)||0)>0).reduce((sum,row)=>sum+Math.max(0,Number(row.penalty)||((Number(row.qty)||0)*Math.max(0,Number(row.unitCharge)||0))),0), calculateRentalDays: () => 2, getEffectiveMissingCharge: item => Math.max(0, Number(item?.missingCharge ?? item?.missingUnitPrice) || 0), Math, Number, Array, Date, result: null };
  vm.runInNewContext(`${sharedHelpers}\n${code}\nresult = ${functionName}(booking);`, context);
  return context.result;
}

test('manual vendor dispatch preserves replacement cost from either supported vendor field', () => {
  const start=html.indexOf('async function addThirdPartyItemToDispatch()');
  const end=html.indexOf('function ',start+20);
  const code=html.slice(start,end);
  assert.ok(code.includes('vendorRow.missingCost??vendorRow.vendorMissingCost'));
  assert.ok(code.includes('vendorMissingCost:Math.max(0,Number(vendorRow.missingCost??vendorRow.vendorMissingCost)||0)'));
});

test('customer cart recalculates bulk tier when the same item is added in separate steps', () => {
  const start=html.indexOf('function addSelectedItemToCart()');
  const end=html.indexOf('function renderCustomerCart()',start);
  assert.ok(start>=0&&end>start,'customer cart add function should exist');
  const code=html.slice(start,end);
  const cart=[{name:'Chair',qty:2,rentPrice:100,rateMode:'single',source:'admin'}];
  const stock=[{name:'Chair',singleRent:100,setRent:60,missingCharge:500}];
  const elements={
    portalStockSelect:{value:'Chair'},
    portalItemQty:{value:'1'}
  };
  const context={
    customerCart:cart,publicCustomerStockCatalog:stock,
    safeGetStorage:()=>stock,getItemRentRate:(row,qty)=>qty>=3&&Number(row.setRent)>0?Number(row.setRent):Number(row.singleRent),
    document:{getElementById:id=>elements[id]},
    showActionMessage:()=>{},renderCustomerCart:()=>{},
    Number,String,Math,Array
  };
  vm.runInNewContext(code+';addSelectedItemToCart()',context);
  assert.equal(cart.length,1);
  assert.equal(cart[0].qty,3);
  assert.equal(cart[0].rentPrice,60);
  assert.equal(cart[0].rateMode,'set');
  assert.equal(elements.portalItemQty.value,'');
});

test('invoice rental detail rows follow actual partial-return and recovery dates', () => {
  const code=sourceBetween('function searchBillingCustomer()', 'function currentPaymentBooking()');
  assert.match(code,/getDispatchEntryRentalSlices\(b\)/);
  assert.match(code,/invoiceRentRows\.map/);
  assert.match(code,/calculateRentalDays\(e\.date,e\.endDate\)/);
});

test('missing quantity is recorded but excluded from customer rent total', () => {
  const total = runRentFunction('calculateBookingTotalRent', {
    date: '2026-11-01', returnDate: '2026-11-03',
    items: [{ name: 'Chair', qty: 2, rentPrice: 100, missingQty: 2, missingCharge: 9999 }]
  });
  assert.equal(total, 400);
});

test('booking total adds rent, other charges and discount but excludes missing items', () => {
  const total = runRentFunction('calculateBookingTotalRent', {
    date: '2026-11-01', returnDate: '2026-11-03',
    items: [{ name: 'Chair', qty: 2, rentPrice: 100, missingQty: 2, missingCharge: 9999 }],
    otherCharges: 50, discountAmount: 25
  });
  assert.equal(total, 425);
});

test('missing-item charge is automatic from stock rate without an approval flag', () => {
  const booking={id:77,date:'2026-11-01',returnDate:'2026-11-03',items:[{name:'Chair',qty:2,rentPrice:100,missingQty:1,missingCharge:500}],otherCharges:50,discountAmount:25};
  const missing=runRentFunction('calculateBookingTotalRent',booking,[{bookingId:77,qty:1,unitCharge:500,penalty:500,chargeApproved:false,resolved:false}]);
  const recovered=runRentFunction('calculateBookingTotalRent',booking,[{bookingId:77,qty:0,unitCharge:500,penalty:0,chargeApproved:false,resolved:true}]);
  assert.equal(missing,925);
  assert.equal(recovered,425);
});

test('invoice shows automatic missing charge breakdown without admin approval controls', () => {
  const invoice=sourceBetween('function searchBillingCustomer()', 'function currentPaymentBooking()');
  assert.match(invoice,/missingChargeRows/);
  assert.match(invoice,/Missing सामान का लागू शुल्क/);
  assert.match(invoice,/getMissingChargeTotal\(b\)/);
  assert.doesNotMatch(invoice,/शुल्क स्वीकृत करें/);
});

test('invoice exposes automatically applied missing charge rows without approval gating', () => {
  const invoice=sourceBetween('function searchBillingCustomer()', 'function currentPaymentBooking()');
  assert.match(invoice,/missingChargeRows/);
  assert.match(invoice,/Missing सामान का लागू शुल्क/);
  assert.match(invoice,/getMissingChargeTotal\(b\)/);
  assert.doesNotMatch(invoice,/स्वीकृत Missing Charge|शुल्क स्वीकृत करें|getApprovedMissingChargeTotal/);
});

test('rent uses actual dispatch quantities and their saved unit rate', () => {
  const total = runRentFunction('calculateBookingTotalRent', {
    date: '2026-11-01', returnDate: '2026-11-03',
    items: [{ name: 'Chair', qty: 10, rentPrice: 100 }],
    dispatchEntries: [{ itemIndex: 0, itemName: 'Chair', qty: 3, unitRent: 120, date: '2026-11-01' }]
  });
  assert.equal(total, 720);
});

test('rental slices stop separately on partial return and later missing-item recovery', () => {
  const helperStart=html.indexOf('function getDispatchEntryRentalSlices(b)');
  const helperEnd=html.indexOf('        function calculateBookingTotalRent(b)',helperStart);
  assert.notEqual(helperStart,-1);assert.notEqual(helperEnd,-1);
  const helper=html.slice(helperStart,helperEnd);
  const booking={
    date:'2026-11-01',returnDate:'2026-11-05',status:'Returned',fullyReturnedAt:'2026-11-04T12:00:00Z',actualReturnDate:'2026-11-04',
    items:[{name:'Chair',qty:5,returnedQty:3,missingQty:2}],
    dispatchEntries:[{itemIndex:0,qty:5,date:'2026-11-01',unitRent:100}],
    returnEntries:[
      {date:'2026-11-03',mode:'PARTIAL',items:[{itemIndex:0,qty:2}]},
      {date:'2026-11-04',mode:'MISSING_RECOVERY',items:[{itemIndex:0,qty:1}]}
    ]
  };
  const context={booking,Math,Number,String,Array,Date};
  const slices=vm.runInNewContext(helper+';getDispatchEntryRentalSlices(booking)',context);
  assert.deepEqual(Array.from(slices.slice(0,2),x=>({qty:x.qty,endDate:x.endDate})),[
    {qty:2,endDate:'2026-11-03'},
    {qty:1,endDate:'2026-11-04'}
  ]);
  assert.equal(slices.reduce((n,x)=>n+x.qty,0),5);
});
test('rental slices allocate multiple dispatch batches oldest-first without duplicating returned quantity', () => {
  const helperStart=html.indexOf('function getDispatchEntryRentalSlices(b)');
  const helperEnd=html.indexOf('        function calculateBookingTotalRent(b)',helperStart);
  const helper=html.slice(helperStart,helperEnd);
  const booking={date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Light',qty:6}],dispatchEntries:[
    {itemIndex:0,qty:3,date:'2026-11-01'},{itemIndex:0,qty:3,date:'2026-11-02'}
  ],returnEntries:[{date:'2026-11-03',items:[{itemIndex:0,qty:4}]}]};
  const slices=vm.runInNewContext(helper+';getDispatchEntryRentalSlices(booking)',{booking,Math,Number,String,Array,Date});
  assert.deepEqual(Array.from(slices.slice(0,2),x=>({qty:x.qty,endDate:x.endDate})),[
    {qty:3,endDate:'2026-11-03'},{qty:1,endDate:'2026-11-03'}
  ]);
  assert.equal(slices.reduce((n,x)=>n+x.qty,0),6);
});
test('base rent excludes missing-item fees', () => {
  const total = runRentFunction('calculateBookingBaseRent', {
    date: '2026-11-01', returnDate: '2026-11-03',
    items: [{ name: 'Chair', qty: 2, rentPrice: 100, missingQty: 4, missingCharge: 5000 }]
  });
  assert.equal(total, 400);
});

async function runReturn(mode, quality = 'Good', withDispatch = true, source = 'admin', dispatchQtys = [5], returnQty = 2, stockRow = { name: 'Chair', qty: 0 }) {
  const bookings = [{ id: 42, status: 'Dispatched', date: '2026-11-01', returnDate: '2026-11-05',
    lastDispatchDate: '2026-11-01', items: [{ name: 'Chair', qty: 5, returnedQty: 0, source, partyName: source === 'third-party' ? 'Vendor A' : '' }],
    dispatchEntries: withDispatch ? dispatchQtys.map(qty => ({ itemIndex: 0, itemName: 'Chair', qty, date: '2026-11-01', unitRent: 100, source, partyName: source === 'third-party' ? 'Vendor A' : '' })) : [] }];
  const store = {
    softwareBookings: bookings,
    missingItemsDatabase: [],
    realStockDatabase: [stockRow],
    thirdPartyDatabase: [{ item: 'Chair', name: 'Chair', partyName: 'Vendor A', qty: 0 }]
  };
  const input = { dataset: { returnIndex: '0' }, value: String(returnQty) };
  const section = { style: { display: 'block' } };
  const document = {
    querySelectorAll: () => [input],
    getElementById: id => id === 'returnManualCountingSection' ? section : id === 'returnQuality_0' ? { value: quality } : null
  };
  const answers = ['2026-11-03', mode];
  const context = {
    activeReturnBookingId: 42, Math, Number, String, Array, Date, isValidCalendarDate: value => { const parts=String(value||'').split('-').map(Number); if(parts.length!==3||String(value||'').length!==10)return false; const [y,mo,d]=parts,dt=new Date(y,mo-1,d); return dt.getFullYear()===y&&dt.getMonth()===mo-1&&dt.getDate()===d; },
    prompt: () => answers.shift(),
    document,
    safeGetStorage: key => store[key],
    getEffectiveMissingCharge: item => Math.max(0,Number(item?.missingCharge??item?.missingUnitPrice)||0),
    safeSetStorage: (key, value) => { store[key] = value; return true; },
    localStorage: mockStorageForBatch(store), syncToCloud: () => {}, console,
    showActionMessage: () => {}, loadAllFirebaseData: () => {}, renderMissingItems: () => {}
  };
  const code = sourceBetween('async function completeManualReturnProcess()', '        window.onload = function()');
  vm.runInNewContext(`${storageBatchSource()}\n${code}\nresult = completeManualReturnProcess();`, context);
  await context.result;
  return { booking: store.softwareBookings[0], missing: store.missingItemsDatabase, stock: store.realStockDatabase[0], vendorStock: store.thirdPartyDatabase[0] };
}

test('partial return keeps unreturned items pending, not missing', async () => {
  const result = await runReturn('PARTIAL');
  assert.equal(result.booking.status, 'Partially Returned');
  assert.equal(result.booking.items[0].returnedQty, 2);
  assert.equal(result.booking.items[0].missingQty || 0, 0);
  assert.equal(result.missing.length, 0);
  assert.equal(result.stock.qty, 2);
});

test('final return records only the unreturned balance as missing quantity', async () => {
  const result = await runReturn('FINAL');
  assert.equal(result.booking.status, 'Returned');
  assert.equal(result.booking.items[0].returnedQty, 2);
  assert.equal(result.booking.items[0].missingQty, 3);
  assert.equal(result.missing[0].qty, 3);
  assert.equal(result.missing[0].penalty, 0);
  assert.equal(result.stock.qty, 2);
});

test('return matches Admin stock by case-insensitive name, nameEn or item alias', async () => {
  const result = await runReturn('PARTIAL', 'Good', true, 'admin', [5], 2, { name: 'Wooden Chair', nameEn: 'chair', qty: 0 });
  assert.equal(result.booking.status, 'Partially Returned');
  assert.equal(result.stock.qty, 2);
});

test('missing recovery has a separate quality selector and stores quality in the recovery ledger', () => {
  const recovery = sourceBetween('function renderMissingRecoveryRows(b)', 'async function recoverMissingItem(');
  assert.match(recovery, /recoverMissingQuality_/);
  const handler = sourceBetween('async function recoverMissingItem(', 'async function completeManualReturnProcess()');
  assert.match(handler, /quality==='Good'\)row\.qty/);
  assert.match(handler, /qualityKey/);
  assert.match(handler, /x\.name,x\.nameEn,x\.item/);
  assert.match(handler,/items:\[\{itemIndex,itemName:it\.name,source:it\.source==='third-party'\?'third-party':'admin',partyName:it\.partyName\|\|'',qty,quality\}\]/);
});

test('duplicate stock row merging preserves unavailable damaged and repair quantities', () => {
  const helper = sourceBetween('function mergeDuplicateStockRows(rows)', 'let barcodeCameraStream');
  const result = vm.runInNewContext(helper + '; mergeDuplicateStockRows([{name:"Chair",qty:3,damagedQty:2,repairQty:1},{name:"Chair",qty:4,damagedQty:5,repairQty:2}]);', {Map,Number,String,Array});
  assert.equal(result.length, 1);
  assert.equal(result[0].qty, 7);
  assert.equal(result[0].damagedQty, 7);
  assert.equal(result[0].repairQty, 3);
});

test('damaged and repairable return quantities stay out of available stock and remain in return history', async () => {
  const damaged = await runReturn('PARTIAL', 'Damaged');
  assert.equal(damaged.stock.qty, 0);
  assert.equal(damaged.stock.damagedQty, 2);
  assert.equal(damaged.booking.returnEntries[0].items[0].quality, 'Damaged');
  const repair = await runReturn('PARTIAL', 'Needs Repair');
  assert.equal(repair.stock.qty, 0);
  assert.equal(repair.stock.repairQty, 2);
  assert.equal(repair.booking.returnEntries[0].items[0].quality, 'Needs Repair');
});

test('return sums multiple dispatch entries for one item before accepting the returned quantity', async () => {
  const result = await runReturn('FINAL', 'Good', true, 'admin', [2, 3], 5);
  assert.equal(result.booking.status, 'Returned');
  assert.equal(result.booking.items[0].returnedQty, 5);
  assert.equal(result.booking.items[0].missingQty, 0);
  assert.equal(result.stock.qty, 5);
});

test('fully returned bookings cannot be processed a second time', () => {
  const handler = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  assert.match(handler, /!\['Dispatched','Partially Returned'\]\.includes\(b\.status\)/);
  assert.match(handler, /Return से पहले सामान Dispatch होना आवश्यक है/);
});

test('backend validates return item and vendor identity against the booking item', () => {
  assert.match(backend, /returned\\?\.itemName/);
  assert.match(backend, /Return entry का सामान Booking item से मेल नहीं खाता/);
  assert.match(backend, /Return entry का stock source Booking item से मेल नहीं खाता/);
});

test('return history keeps vendor identity and quality through Firebase serialization', () => {
  const htmlReturnMapper = sourceBetween('returnEntries:(booking.returnEntries||[]).map', 'actualReturnDate:booking.actualReturnDate');
  assert.match(htmlReturnMapper, /itemName:String\(i\.itemName\|\|''\)/);
  assert.match(htmlReturnMapper, /source:i\.source==='third-party'\?'third-party':'admin'/);
  assert.match(htmlReturnMapper, /partyName:String\(i\.partyName\|\|''\)/);
  assert.match(backend, /itemName:z\.string\(\)\.max\(120\)\.optional\(\)\.default\(''\),source:z\.enum\(\['admin','third-party'\]\)/);
  assert.match(backend, /partyName:z\.string\(\)\.max\(120\)\.optional\(\)\.default\(''\),qty:z\.number\(\)\.int\(\)\.min\(0\),quality:z\.enum/);
});

test('third-party return routes good, damaged, and repairable quantities to vendor stock correctly', async () => {
  const good = await runReturn('PARTIAL', 'Good', true, 'third-party');
  assert.equal(good.vendorStock.qty, 2);
  assert.equal(good.vendorStock.damagedQty || 0, 0);
  assert.equal(good.vendorStock.repairQty || 0, 0);
  assert.equal(good.booking.returnEntries[0].items[0].source, 'third-party');
  const damaged = await runReturn('PARTIAL', 'Damaged', true, 'third-party');
  assert.equal(damaged.vendorStock.qty, 0);
  assert.equal(damaged.vendorStock.damagedQty, 2);
  const repair = await runReturn('PARTIAL', 'Needs Repair', true, 'third-party');
  assert.equal(repair.vendorStock.qty, 0);
  assert.equal(repair.vendorStock.repairQty, 2);
  assert.equal(repair.booking.returnEntries[0].items[0].quality, 'Needs Repair');
});

test('return date cannot precede the first dispatch date of an individual booking item', () => {
  const handler = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  assert.match(handler,/const itemDispatchDates=Array\.isArray\(b\.dispatchEntries\)\?b\.dispatchEntries\.filter\(e=>Number\(e\.itemIndex\)===idx\)/);
  assert.match(handler,/if\(itemFirstDispatchDate&&returnDate<itemFirstDispatchDate\)/);
});

test('return refuses to add planned booking quantity when actual dispatch history is missing', async () => {
  const result = await runReturn('PARTIAL', 'Good', false);
  assert.equal(result.booking.status, 'Dispatched');
  assert.equal(result.booking.items[0].returnedQty, 0);
  assert.equal(result.stock.qty, 0);
  const handler = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  assert.match(handler, /वास्तविक Dispatch History नहीं मिली/);
});

test('return and missing recovery fail when the source stock row is absent', () => {
  const code = sourceBetween('async function completeManualReturnProcess()', 'window.onload = function()');
  assert.ok(code.includes('if(!row){showActionMessage(\'Return stock record नहीं मिला: \'+item.name'));
  assert.ok(html.includes("if(!row){showActionMessage('संबंधित स्टॉक रिकॉर्ड नहीं मिला"));
  assert.ok(code.includes("persistInventoryBatch([['softwareBookings',bookings],['realStockDatabase',stock],['thirdPartyDatabase',thirdParty],['missingItemsDatabase',missing]])"));
  assert.ok(html.includes("persistInventoryBatch([['softwareBookings',bookings],['missingItemsDatabase',missing],[stockKey,stock]])"));
  assert.ok(html.includes("if(!row){showActionMessage('Return stock record नहीं मिला: '+item.name+'; मात्रा सेव नहीं हुई','error');return;}"));
  assert.ok(!html.includes('m.qty*Math.max(0,Number(it.missingCharge'));
});

test('dispatch additions distinguish Firebase-confirmed saves from locally queued pending sync', () => {
  const transaction=sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        function safeSetStorageBatch(entries)');
  const admin=sourceBetween('async function addItemToPendingBookingDispatch()', 'async function addThirdPartyItemToDispatch()');
  const vendor=sourceBetween('async function addThirdPartyItemToDispatch()', 'function searchDispatchBooking()');
  assert.match(transaction,/globalThis\.__rkLastInventoryCloudConfirmed=false/);
  assert.match(transaction,/globalThis\.__rkLastInventoryCloudConfirmed=true/);
  assert.match(admin,/Firebase Sync Pending/);
  assert.match(vendor,/Firebase Sync Pending/);
  assert.match(admin,/globalThis\.__rkLastInventoryCloudConfirmed===true/);
  assert.match(vendor,/globalThis\.__rkLastInventoryCloudConfirmed===true/);
});

test('dispatch order additions report success only after booking storage succeeds', () => {
  const admin=html.slice(html.indexOf('async function addItemToPendingBookingDispatch()'),html.indexOf('async function addThirdPartyItemToDispatch()'));
  const vendor=html.slice(html.indexOf('async function addThirdPartyItemToDispatch()'),html.indexOf('function searchDispatchBooking()'));
  assert.ok(admin.includes("if(!await safeSetStorageBatchAndConfirmCloud([['softwareBookings', bookings]]))"),'admin dispatch add must check storage result');
  assert.ok(vendor.includes("if(!await safeSetStorageBatchAndConfirmCloud([['softwareBookings', bookings]]))"),'vendor dispatch add must check storage result');
  assert.ok(admin.includes("let b=resolved.booking?bookings.find(row=>String(row?.id??'')===String(resolved.booking.id??'')):null;"),'admin dispatch must mutate the booking object that is actually persisted');
  assert.ok(vendor.includes("let b=resolved.booking?bookings.find(row=>String(row?.id??'')===String(resolved.booking.id??'')):null;"),'vendor dispatch must mutate the booking object that is actually persisted');
  assert.ok(!admin.includes("safeSetStorage('softwareBookings', bookings);\n                loadDispatchTable();"),'admin add must not announce success after unchecked save');
  assert.ok(!vendor.includes("safeSetStorage('softwareBookings', bookings);\n                loadDispatchTable();"),'vendor add must not announce success after unchecked save');
});

test('payment, UTR verification and installment submissions prevent duplicate concurrent requests', () => {
  const save=sourceBetween('async function savePaymentEntry()', 'async function verifyLedgerPayment');
  const verify=sourceBetween('async function verifyLedgerPayment', 'function printReturnSlip');
  const installment=sourceBetween('async function saveInstallment(id)', 'function deleteBookingFromPaymentLedger');
  assert.ok(installment.includes('if(globalThis.__rkInstallmentInProgress)'), 'installment submit lock missing');
  assert.ok(installment.includes('finally { globalThis.__rkInstallmentInProgress=false; }'), 'installment submit lock must release');
  assert.ok(save.includes('if(globalThis.__rkPaymentInProgress)'), 'payment submit lock missing');
  assert.ok(save.includes('finally { globalThis.__rkPaymentInProgress=false; }'), 'payment submit lock must release');
  assert.ok(verify.includes('if(globalThis.__rkPaymentVerifyInProgress)'), 'UTR verify lock missing');
  assert.ok(verify.includes('finally { globalThis.__rkPaymentVerifyInProgress=false; }'), 'UTR verify lock must release');
});

test('payment recording and UTR verification save ledger and booking totals atomically', () => {
  const save=html.slice(html.indexOf('async function savePaymentEntry()'),html.indexOf('async function verifyLedgerPayment('));
  const verify=html.slice(html.indexOf('async function verifyLedgerPayment('),html.indexOf('function printReturnSlip('));
  assert.ok(save.includes("await safeSetStorageBatchAndConfirmCloud([[key,ledger],['softwareBookings',rows]])"),'payment ledger and booking must commit together');
  assert.ok(!save.includes("safeSetStorage(key,ledger)"),'payment must not save ledger separately');
  assert.ok(verify.includes("paymentWrites=[['rkPaymentLedger',ledger],['softwareBookings',rows]]"),'verification must stage ledger and booking together');
  assert.ok(verify.includes("paymentWrites=[['rkPaymentLedger',ledger],['softwareBookings',rows]]"),'verification must stage booking');
  assert.ok(verify.includes('await safeSetStorageBatchAndConfirmCloud(paymentWrites)'), 'verification must commit atomically');
});

test('installment payment IDs survive backend sync and duplicate IDs are rejected', () => {
  assert.ok(html.includes("partPayments:(booking.partPayments||[]).map(p=>({id:p.id?String(p.id):undefined"),
    'workflow sync must preserve stable installment payment IDs');
  assert.ok(backend.includes("id:z.string().min(1).max(100).optional()"),
    'backend workflow schema must accept stable installment IDs');
  assert.ok(backend.includes("new Set(paymentIds).size !== paymentIds.length"),
    'backend must reject duplicate installment IDs within one booking snapshot');
});

test('dispatch aggregates duplicate stock-row requirements before checking and deducting availability', () => {
  const dispatch=html.slice(html.indexOf('async function completeDispatch(id)'),html.indexOf('function printDispatchSlip(id)'));
  assert.ok(dispatch.includes('const requirementMap=new Map()'));
  assert.ok(dispatch.includes('if(previous)previous.qty+=x.qty'));
  assert.ok(dispatch.includes('if(available<requirement.qty)'));
  assert.ok(dispatch.includes('requirements.forEach(x=>x.row.qty=Number(x.row.qty)-x.qty)'));
  assert.ok(html.includes("· बाकी '+Math.max(0,planned-sent)"));
});

test('dispatch and return handlers reject duplicate submissions and always release their locks', () => {
  const dispatch=html.slice(html.indexOf('async function completeDispatch(id)'),html.indexOf('function printDispatchSlip(id)'));
  const ret=html.slice(html.indexOf('async function completeManualReturnProcess()'),html.indexOf('let currentDocumentItems = []'));
  for (const [name,fn,flag] of [['dispatch',dispatch,'__rkDispatchInProgress'],['return',ret,'__rkReturnInProgress']]) {
    assert.ok(fn.includes('if(globalThis.'+flag+')'),name+' duplicate guard missing');
    assert.ok(fn.includes('globalThis.'+flag+'=true'),name+' lock acquisition missing');
    assert.ok(fn.includes('finally { globalThis.'+flag+'=false; }'),name+' lock release missing');
  }
});

test('missing recovery preserves prior recovery history and blocks duplicate submissions', () => {
  const recovery=html.slice(html.indexOf('async function recoverMissingItem('),html.indexOf('async function completeManualReturnProcess()'));
  assert.ok(recovery.includes('globalThis.__rkMissingRecoveryInProgress'));
  assert.ok(recovery.includes('finally{globalThis.__rkMissingRecoveryInProgress=false;}'));
  assert.ok(html.includes('recoveryEntries:Array.isArray(existing?.recoveryEntries)?existing.recoveryEntries:[]'));
  assert.ok(recovery.includes('m.recoveryEntries.push({qty,date:recoveryDate,quality,createdAt:recoveredAt})'));
});

test('dispatch decrements admin stock by the actual dispatched quantity', async () => {
  const store = {
    softwareBookings: [{
      id: 42, status: 'Confirmed', date: '2026-11-01', returnDate: '2026-11-05', mob: '',
      items: [{ name: 'Chair', qty: 5, rentPrice: 100, source: 'admin' }],
      dispatchEntries: []
    }],
    realStockDatabase: [{ name: 'Chair', qty: 5, singleRent: 100 }],
    thirdPartyDatabase: []
  };
  const answers = ['2026-11-02', '', '3'];
  const context = {
    Math, Number, String, Array, Date, JSON,
    isValidCalendarDate: value => { const parts=String(value||'').split('-').map(Number); if(parts.length!==3||String(value||'').length!==10)return false; const [y,mo,d]=parts,dt=new Date(y,mo-1,d); return dt.getFullYear()===y&&dt.getMonth()===mo-1&&dt.getDate()===d; },
    prompt: () => answers.shift(),
    safeGetStorage: key => store[key],
    safeSetStorage: (key, value) => { store[key] = value; return true; },
    localStorage: mockStorageForBatch(store), syncToCloud: () => {}, console,
    showActionMessage: () => {},
    loadAllFirebaseData: () => {},
    sendWhatsAppMessage: () => {},
    syncCustomerBookingWorkflow: () => {}
  };
  const code = sourceBetween('async function completeDispatch(id)', 'function printDispatchSlip');
  vm.runInNewContext(storageBatchSource() + '\n' + code + '\nresult = completeDispatch(42);', context);
  await context.result;
  assert.equal(store.realStockDatabase[0].qty, 2);
  assert.equal(store.softwareBookings[0].dispatchEntries[0].qty, 3);
  assert.equal(store.softwareBookings[0].status, 'Dispatched');
});

test('return slip refuses to print planned quantities when dispatch history is absent', () => {
  const code=sourceBetween('function printReturnSlip()', 'function calculateDashboardStockShortages');
  assert.match(code,/if\(!Array\.isArray\(b\.dispatchEntries\)\|\|!b\.dispatchEntries\.length\)/);
  assert.match(code,/वास्तविक Dispatch इतिहास उपलब्ध नहीं है/);
});
test('return slip excludes items without matching dispatch history and clamps return/missing quantities', () => {
  const code=sourceBetween('function printReturnSlip()', 'function calculateDashboardStockShortages');
  const area={dataset:{},style:{},innerHTML:''};
  const messages=[];
  const base={
    activeReturnBookingId:null, activeReturnBookingSource:'admin',
    document:{getElementById:id=>id==='returnBarcodeInput'?{value:'42'}:id==='printableSlipArea'?area:null},
    bookingSourceKey:()=> 'admin', showActionMessage:(...args)=>messages.push(args), escapeHtml:value=>String(value??''),
    getBookingDisplayNumber:()=>42, getStockHindiName:item=>item?.name==='Glass'?'गिलास':String(item?.name||''), rkPrintStampHtml:()=>''
  };
  const unmatched={...base,safeGetStorage:key=>key==='softwareBookings'?[{id:42,name:'Demo',items:[{name:'Glass',qty:100,returnedQty:90,missingQty:10}],dispatchEntries:[{itemIndex:9,qty:100}]}]:{}};
  vm.runInNewContext(code+'\nprintReturnSlip();',unmatched);
  assert.equal(area.innerHTML,'','an unmatched item index must not print a misleading dispatch, return, or missing quantity');
  assert.match(messages[0][0],/मेल खाती वास्तविक Dispatch History नहीं मिली/);
  const matched={...base,safeGetStorage:key=>key==='softwareBookings'?[{id:42,name:'Demo',items:[{name:'Glass',qty:100,returnedQty:90,missingQty:20}],dispatchEntries:[{itemIndex:0,qty:100}]}]:{}};
  vm.runInNewContext(code+'\nprintReturnSlip();',matched);
  assert.match(area.innerHTML,/<td>गिलास<\/td><td>100<\/td><td>90<\/td><td>10<\/td>/,
    'matched dispatch history must show actual 100 dispatched, 90 returned, and missing quantity clamped to 10');
});

test('return slip prints missing quantities only and never a missing charge', () => {
  const start = html.indexOf('function printReturnSlip()');
  const end = html.indexOf('function ', start + 20);
  const code = html.slice(start, end);
  assert.ok(code.includes('Missing Qty'));
  assert.ok(code.includes('<th>Dispatch Qty</th><th>Return Qty</th><th>Missing Qty</th>'));
  assert.match(code,/const returnRows=\(b\.items\|\|\[\]\)\.map/,'Return slip must build rows from per-item dispatch history');
  assert.match(code,/\.filter\(row=>row\.sent>0\)/,'items without matching actual dispatch must not appear on the slip');
  assert.match(code,/Math\.min\(Math\.max\(0,sent-returned\),Math\.max\(0,Number\(item\.missingQty\)\|\|0\)\)/,'missing quantity must not exceed the actual undistributed dispatch balance');
  assert.ok(!code.includes('मिसिंग चार्ज'));
});

test('dispatch slip refuses to print planned quantities when legacy dispatch history is absent', () => {
  const code = sourceBetween('function printDispatchSlip(id) {', 'function sendWhatsAppMessage');
  assert.match(code, /if\(!entries\.length\)/);
  assert.match(code, /वास्तविक Dispatch इतिहास उपलब्ध नहीं है/);
  assert.match(code, /Number\.isSafeInteger\(qty\)&&qty>0/);
  assert.doesNotMatch(code, /:\s*\(b\.items\|\|\[\]\)\.map/);
});

test('stock table escapes imported barcode values before rendering', () => {
  const start = html.indexOf('function loadRealStockList()');
  const end = html.indexOf('function printSingleBarcode', start);
  const code = html.slice(start, end);
  assert.match(code, /<code>\$\{escapeHtml\(s\.barcode\)\}<\/code>/);
});

test('dispatch slip uses actual dispatch entries, not full booking quantities', () => {
  const code = sourceBetween('function printDispatchSlip(id) {', 'function sendWhatsAppMessage');
  assert.match(code, /b\.dispatchEntries/);
  assert.match(code, /Dispatch Quantity/);
});

test('customer list shows correct customer identity and source-safe WhatsApp payment reminders', () => {
  const list=sourceBetween('function loadCustomerList()', 'function applyCustomerTableSearch()');
  assert.ok(list.includes('b.name||\'-\''));
  assert.ok(list.includes('phoneCallLink(b.mob)'));
  assert.ok(list.includes('b.address||\'-\''));
  assert.ok(list.includes('calculateBookingTotalRent(b)'));
  assert.ok(list.includes('getBookingPaidAmount(b)'));
  assert.ok(list.includes('WhatsApp Reminder'));
  const sender=sourceBetween('async function sendWhatsAppMessage(id, type, source)', 'function loadStockDropdowns');
  assert.ok(sender.includes('candidates.length>1'));
  assert.ok(sender.includes("type==='reminder'"));
  assert.ok(sender.includes('सत्यापित एडवांस'));
  assert.ok(sender.includes('जमा किश्तें'));
  assert.ok(sender.includes('बाकी बकाया'));
});
test('WhatsApp send calls backend endpoint and does not claim success before response', () => {
  const code = sourceBetween('async function sendWhatsAppMessage', 'function loadStockDropdowns');
  assert.match(code, /\/api\/whatsapp\/send/);
  assert.match(code, /if\(!response\.ok\)throw/);
});


test('login error toast stays above the blurred welcome overlay', () => {
  const toast = html.match(/#actionToast\s*\{[^}]*\}/s);
  assert.ok(toast);
  assert.match(toast[0], /z-index:\s*2147483001\s*!important/);
  assert.ok(html.includes('#welcomeOverlay{z-index:2147483000!important'));
});

test('return slip preview offers print and close actions without changing return data', () => {
  assert.ok(html.includes('function closePrintableSlipPreview()'));
  assert.ok(html.includes('onclick="closePrintableSlipPreview()"'));
  assert.ok(html.includes('onclick="printWithStampImages()" class="glass-btn-green"'));
  assert.match(html, /function closePrintableSlipPreview\(\)[\s\S]*?area\.innerHTML='';[\s\S]*?area\.style\.display='none';[\s\S]*?delete area\.dataset\.printRestore;/);
});

test('ERP menu contains 18 navigable modules and no Puja controls remain', () => {
  const menuCount = [...html.matchAll(/<li class="menu-item(?: active)?"(?=[^>]*onclick="switchTab)/g)].length;
  assert.equal(menuCount, 18);
  assert.ok(!html.includes('id="rkPujaMandir"'));
  assert.ok(!html.includes('id="rkPujaRoom"'));
  assert.ok(!html.includes('id="settingPujaImageFile"'));
  assert.ok(!html.includes('id="puja-mandir"'));
  assert.ok(html.includes('id="business-card"'));
  assert.ok(html.includes('id="documents"'));
  assert.ok(html.includes("quotationDatabase: 'quotations'"));
  assert.ok(html.includes("taxInvoiceDatabase: 'taxInvoices'"));
  assert.ok(html.includes('function saveBusinessCard()'));
  assert.ok(html.includes('async function saveBusinessDocument()'));
  assert.ok(html.includes('function changeBusinessDocumentType()'));
  assert.ok(html.includes("if(number)number.value=''"));
  assert.ok(html.includes('function printBusinessDocument()'));
  assert.ok(html.includes('Tax Invoice से पहले Business Card में सही 15-अक्षर GSTIN सेव करें'));
  assert.ok(html.includes("numberInput.value=number"));
});

test('tax invoice calculates intra-state CGST/SGST from the editable GST rate', () => {
  const code = sourceBetween('function businessDocumentTotals()', 'function renderBusinessDocumentItems()');
  const values = { docDiscount: '10', docOtherCharges: '5', docType: 'tax-invoice', docGstRate: '18', docTaxType: 'intra' };
  const context = {
    currentDocumentItems: [{ name: 'Chair', qty: 2, rate: 100 }],
    document: { getElementById: id => ({ value: values[id] }) },
    Math, Number, result: null
  };
  vm.runInNewContext(code + '\nresult=businessDocumentTotals();', context);
  const result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.subtotal, 200);
  assert.equal(result.taxable, 195);
  assert.equal(result.cgst, 17.55);
  assert.equal(result.sgst, 17.55);
  assert.equal(result.igst, 0);
  assert.equal(result.total, 230.1);
});

test('intra-state GST split preserves the exact rounded GST paise total', () => {
  const code = sourceBetween('function businessDocumentTotals()', 'function renderBusinessDocumentItems()');
  const values = { docDiscount: '0', docOtherCharges: '0', docType: 'tax-invoice', docGstRate: '5', docTaxType: 'intra' };
  const context = { currentDocumentItems: [{ name: 'Item', qty: 1, rate: 0.2 }], document: { getElementById: id => ({ value: values[id] }) }, Math, Number, result: null };
  vm.runInNewContext(code + '\nresult=businessDocumentTotals();', context);
  const result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.gst, 0.01);
  assert.equal(result.cgst + result.sgst, result.gst);
});

test('tax invoice supports per-item HSN and different GST rates with proportional discount', () => {
  const code = sourceBetween('function businessDocumentTotals()', 'function renderBusinessDocumentItems()');
  const values = { docDiscount: '20', docOtherCharges: '10', docType: 'tax-invoice', docGstRate: '12', docTaxType: 'intra' };
  const context = {
    currentDocumentItems: [
      { name: 'Chair', hsn: '9401', qty: 1, rate: 100, gstRate: 5 },
      { name: 'Light', hsn: '9405', qty: 1, rate: 100, gstRate: 18 }
    ],
    document: { getElementById: id => ({ value: values[id] }) },
    Math, Number, result: null
  };
  vm.runInNewContext(code + '\nresult=businessDocumentTotals();', context);
  const result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.subtotal, 200);
  assert.equal(result.taxable, 190);
  assert.equal(result.gst, 21.85);
  assert.equal(result.cgst + result.sgst, result.gst);
  assert.equal(result.total, 211.85);
  assert.ok(html.includes('HSN/SAC'));
  assert.ok(html.includes('item.gstRate??rate'));
});

test('tax invoice uses IGST for inter-state supply and quotation does not add GST', () => {
  const code = sourceBetween('function businessDocumentTotals()', 'function renderBusinessDocumentItems()');
  const values = { docDiscount: '0', docOtherCharges: '0', docType: 'tax-invoice', docGstRate: '18', docTaxType: 'inter' };
  const context = { currentDocumentItems: [{ name: 'Chair', qty: 1, rate: 100 }], document: { getElementById: id => ({ value: values[id] }) }, Math, Number, result: null };
  vm.runInNewContext(code + '\nresult=businessDocumentTotals();', context);
  let result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.igst, 18);
  assert.equal(result.cgst, 0);
  assert.equal(result.sgst, 0);
  values.docType = 'quotation';
  vm.runInNewContext(code + '\nresult=businessDocumentTotals();', context);
  result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.rate, 0);
  assert.equal(result.gst, 0);
  assert.equal(result.total, 100);
});

test('public customer stock catalog is loaded from backend without exposing rental prices', () => {
  assert.ok(html.includes("fetch(api+'/api/customer/stock'"));
  assert.ok(html.includes('publicCustomerStockCatalog'));
  assert.match(html,/const portalStock=Array\.isArray\(publicCustomerStockCatalog\)\?publicCustomerStockCatalog:\[\]/);
  assert.match(html,/cached\.filter\(item=>item&&Number\(item\.qty\)>0\)/);
  assert.doesNotMatch(html,/safeGetStorage\('realStockDatabase',\[\]\)\)\.find\(x=>String\(x\.name\)===String\(sel\.value\)\)/);
  assert.match(html,/if\(!Array\.isArray\(publicCustomerStockCatalog\)\|\|!publicCustomerStockCatalog\.length\)showActionMessage\('ग्राहक सामान सूची सर्वर से नहीं मिली:/);
  assert.ok(html.includes('let publicCustomerStockCatalog = null;'));
  assert.ok(html.includes("localStorage.setItem('publicCustomerStockCache'"));
  const dropdown=sourceBetween('function loadStockDropdowns()', 'async function refreshPublicCustomerStock');
  assert.doesNotMatch(dropdown,/singleRent|setRent|rentPrice|₹/);
  const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  const start = backend.indexOf("app.get('/api/customer/stock'");
  const end = backend.indexOf("app.get('/api/customer/bookings'", start);
  const route = backend.slice(start, end);
  assert.ok(route.includes("storeGet('tent_erp_data/stock')"));
  assert.ok(route.includes('toPublicCustomerStockItem'));
  const stockCatalog = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'stock-catalog.js'), 'utf8');
  assert.ok(stockCatalog.includes('nameHi'));
  assert.ok(stockCatalog.includes('गिलास'));
  assert.ok(stockCatalog.includes('qty'));
  assert.doesNotMatch(route,/singleRent|setRent|rentPrice|costPrice/);
  assert.doesNotMatch(stockCatalog,/singleRent|setRent|rentPrice|costPrice|vendorCost/);
});

test('customer booking item selector explains when no stock is available', () => {
  assert.match(html,/id==='portalStockSelect'&&!stock\.length/);
  assert.match(html,/अभी कोई सामान उपलब्ध नहीं है/);
});

test('customer stock catalog hides unavailable items and booking API calculates rent privately', () => {
  const start=backend.indexOf("app.get('/api/customer/stock'");
  const end=backend.indexOf("app.get('/api/customer/bookings'",start);
  const catalog=backend.slice(start,end);
  assert.match(catalog,/rows\.map\(toPublicCustomerStockItem\)\.filter\(Boolean\)/);
  const projection = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'stock-catalog.js'), 'utf8');
  assert.match(projection,/if\s*\(!name\s*\|\|\s*qty\s*<=\s*0\)\s*return null/);
  assert.doesNotMatch(catalog,/singleRent|setRent|rentPrice/);
  const bookingStart=backend.indexOf("app.post('/api/customer/bookings'");
  const bookingEnd=backend.indexOf("app.get('/api/customer/bookings'",bookingStart);
  const bookingRoute=backend.slice(bookingStart,bookingEnd);
  assert.match(bookingRoute,/const stockValue=await storeGet\('tent_erp_data\/stock'\)/);
  assert.match(bookingRoute,/Number\(stockItem\.singleRent\)/);
  assert.match(bookingRoute,/Number\(stockItem\.setRent\)/);
  assert.match(bookingRoute,/rentPrice=qty>=3&&setRent>0\?setRent:/);
  assert.match(bookingRoute,/return \{\.\.\.item,rentPrice,missingCharge:0/);
});

test('same-date customer and WhatsApp bookings remain pending for Admin vendor sourcing decision', () => {
  const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  const portalStart=backend.indexOf("app.post('/api/customer/bookings'");
  const portalEnd=backend.indexOf("app.get('/api/customer/bookings'",portalStart);
  const portal=backend.slice(portalStart,portalEnd);
  const whatsappStart=backend.indexOf('async function createWhatsAppPendingBooking');
  const whatsappEnd=backend.indexOf('\n}',whatsappStart);
  const whatsapp=backend.slice(whatsappStart,whatsappEnd);
  assert.match(portal,/status:'Pending Approval'/);
  assert.match(whatsapp,/status: 'Pending Approval'/);
  assert.match(portal,/Admin may fulfill a shortage from vendors/);
  assert.doesNotMatch(portal,/qty\s*\+\s*alreadyReserved\s*>\s*physicalAvailable/);
  assert.doesNotMatch(whatsapp,/qty\s*\+\s*alreadyReserved\s*>\s*available/);
});

test('customer booking rent and quantity are validated against server stock, not client values', () => {
  const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  assert.ok(backend.includes("storeGet('tent_erp_data/stock')"));
  assert.doesNotMatch(backend,/qty\s*\+\s*alreadyReserved\s*>\s*physicalAvailable/);
  assert.ok(backend.includes("return {...item,rentPrice,missingCharge:0,source:'admin',partyName:''}"));
  assert.ok(backend.includes("if(!adminDb)return res.status(503)"));
});


test('cash bookings allow an empty cart while online advance requires a selected stock item', () => {
  const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  assert.ok(backend.includes("items: z.array("));
  assert.ok(backend.includes(")).max(100)"));
  assert.ok(backend.includes("data.payMode !== 'UPI' || data.advanceAmount <= 0 || data.items.length > 0"));
  assert.ok(!backend.includes(")).max(100).default([])"));
  const code = sourceBetween('async function saveCustomerBooking(event)', 'function loadBookingsListTable()');
  assert.ok(code.includes("payMode==='UPI'&&advance>0&&customerCart.length===0"));
  assert.ok(code.includes('ऑनलाइन एडवांस भुगतान के लिए पहले कम-से-कम एक सामान चुनें'));
  assert.ok(code.includes('items:customerCart.map'));
});

test('customer online advance requires UTR and QR uses configured UPI ID plus exact amount', () => {
  const code = sourceBetween('function updateDynamicPaymentQR()', 'async function addItemToPendingBookingDispatch()');
  assert.ok(code.includes('settings.upiId'));
  assert.ok(code.includes('amount.toFixed(2)'));
  assert.ok(code.includes('portalQrHint'));
  assert.ok(!code.includes('8120727987@upi'));
  const booking = sourceBetween('async function saveCustomerBooking(event)', 'function loadBookingsListTable()');
  assert.ok(booking.includes('utrNumber.length<6'));
});

test('admin booking list displays UTR and payment verification controls', () => {
  assert.ok(html.includes('UTR नंबर'));
  assert.ok(html.includes('verifyCustomerAdvance'));
  assert.ok(html.includes('advancePaymentVerified'));
  assert.ok(html.includes('/advance'));
});

test('missing items are automatically charged from the stock entry rate', () => {
  assert.ok(html.includes('Missing Charge ₹'));
  assert.ok(html.includes('Missing Charge ₹'));
  assert.ok(html.includes('getMissingChargeTotal(b)'));
  assert.ok(html.includes('chargeAppliedAt'));
  assert.ok(!html.includes('शुल्क स्वीकृत करें'));
  assert.ok(!html.includes('approveMissingCharge('));
});

test('admin edits for customer portal bookings are sent to backend', () => {
  assert.ok(html.includes("method:'PUT'"));
  assert.ok(html.includes('/api/customer/bookings/'));
});




test('customer-facing booking number prefers bookingNo and falls back to legacy id', () => {
  const code = sourceBetween('function getBookingDisplayNumber(booking)', 'function getBookingPaidAmount(b)');
  const getNumber = vm.runInNewContext(code + '\ngetBookingDisplayNumber;', { String });
  assert.equal(getNumber({ bookingNo: 'BK-204', id: 12 }), 'BK-204');
  assert.equal(getNumber({ id: 12 }), '12');
});

test('ledger displays only eligible verified advances and resolves same-ID payment rows by source', () => {
  const helper=sourceBetween('function getVerifiedAdvanceAmount(b)', 'function getEffectiveMissingCharge(item)');
  const context={Math,Number,String,bookingSourceKey:b=>String(b?.source||'admin')};
  const values=vm.runInNewContext(helper+`
    result=[
      getVerifiedAdvanceAmount({source:'customer-portal',advanceAmount:500,advancePaymentVerified:false}),
      getVerifiedAdvanceAmount({source:'customer-portal',advanceAmount:500,advancePaymentVerified:true}),
      getVerifiedAdvanceAmount({source:'admin',payMode:'Cash',advanceAmount:300}),
      getVerifiedAdvanceAmount({source:'admin',payMode:'UPI',advanceAmount:300,advancePaymentVerified:false})
    ];`,context);
  assert.deepEqual(JSON.parse(JSON.stringify(values)),[0,500,300,0]);
  const ledger=sourceBetween('function loadMasterLedgerData()', 'function exportLedgerToExcel()');
  assert.ok(ledger.includes("bookingSourceKey(b)"));
  assert.ok(ledger.includes("b.advancePaymentVerified===true"));
  assert.ok(ledger.includes("bookingSourceKey(x)===String(p.bookingSource||'admin')"));
});
test('customer advances are only counted after admin verification', () => {
  const code = sourceBetween('function getBookingPaidAmount(b)', 'function getEffectiveMissingCharge(item)');
  assert.ok(code.includes("['customer-portal','whatsapp'].includes(String(b.source||''))"));
  assert.ok(code.includes("b.advancePaymentVerified === true"));
});

test('payment ledger counts admin cash advances even when later payment entries exist', () => {
  const start = html.indexOf('function loadPaymentLedgerTable()');
  const end = html.indexOf('function ', start + 10);
  const code = html.slice(start, end);
  assert.ok(code.includes("['customer-portal','whatsapp'].includes(bookingSourceKey(b))"));
  assert.ok(code.includes("b.advancePaymentVerified===true:(mode==='cash'||b.advancePaymentVerified===true)"));
  assert.ok(!code.includes('if(!ledger.some(p=>String(p.bookingId)===String(b.id))'));
});

test('vendor rent and missing replacement liability remain separate from customer charges', () => {
  assert.ok(html.includes('vendorRentRate'));
  assert.ok(html.includes('const vendorRentCost=vendorEntries.reduce'));
  assert.ok(html.includes('const vendorMissingLiability=bookings.reduce'));
  assert.ok(!html.includes('customerMissingRevenue'));
  assert.ok(html.includes('margin=customerRent-vendorCost'));
  assert.ok(html.includes('Missing सामान का स्वचालित ग्राहक शुल्क Booking Total में शामिल'));
  assert.ok(html.includes('Missing Vendor सामान की Replacement Liability'));
  assert.ok(html.includes('वास्तविक Dispatch × दिन'));
});

test('admin can add stock items to an itemless booking and append new items on repeat dispatch', () => {
  const code = sourceBetween('function completeDispatch(id)', 'function printDispatchSlip(id)');
  assert.ok(code.includes('ग्राहक ने सामान नहीं चुना'));
  assert.ok(code.includes('अतिरिक्त सामान जोड़ने'));
  assert.ok(code.includes('const catalog='));
  assert.ok(code.includes('b.items=items'));
  assert.ok(code.includes("source:'third-party'"));
});

test('booking edit validates ordinary Indian mobile numbers and ISO dates', () => {
  const code = sourceBetween('async function editBooking(id)', 'async function verifyCustomerAdvance');
  assert.ok(code.includes('/^\\+?[1-9]\\d{9,14}$/'));
  assert.ok(code.includes('/^\\d{4}-\\d{2}-\\d{2}$/'));
});

test('dispatch rent allocation stops returned quantities on each actual return date', () => {
  const start = html.indexOf('function getDispatchEntryRentalSlices(b)');
  const end = html.indexOf('        function calculateBookingTotalRent(b)', start);
  assert.ok(start >= 0 && end > start);
  const context = { Math, Number, Array, Date, result: null, booking: {
    date:'2026-11-01',returnDate:'2026-11-10',
    dispatchEntries:[{itemIndex:0,qty:3,date:'2026-11-01'},{itemIndex:0,qty:2,date:'2026-11-03'}],
    returnEntries:[{date:'2026-11-05',items:[{itemIndex:0,qty:4}]}]
  }};
  vm.runInNewContext(html.slice(start, end) + '\nresult=getDispatchEntryRentalSlices(booking);', context);
  assert.equal(context.result.reduce((sum,slice)=>sum+slice.qty,0),5);
  assert.equal(context.result.filter(slice=>slice.endDate==='2026-11-05').reduce((sum,slice)=>sum+slice.qty,0),4);
});

test('customer front page exposes booking only and keeps admin workspace separate', () => {
  const portal = html.slice(html.indexOf('<!-- Customer Portal -->'), html.indexOf('<!-- Admin Panel -->'));
  assert.ok(portal.includes('onsubmit="saveCustomerBooking(event)"'));
  assert.ok(portal.includes('id="portalCustName"'));
  assert.ok(portal.includes('id="portalEventDate"'));
  assert.ok(portal.includes('id="portalStockSelect"'));
  assert.ok(portal.includes('id="portalAdvanceAmount"'));
  assert.ok(!portal.includes('customerStatusQuery'));
  assert.ok(!portal.includes('checkCustomerBookingStatus'));
  assert.ok(!portal.includes('adminPanel'));
  assert.ok(portal.includes('class="rk-customer-brand"'));
  assert.ok(portal.includes('class="rk-customer-form"'));
  assert.ok(portal.includes('class="rk-customer-brand-mark" role="button" tabindex="0" aria-label="Secret Admin Login'), 'brand mark remains a non-clickable logo');
  assert.ok(!portal.includes('onclick="openCustomerLogin(event)"'), 'logo click must not open admin login');
  const backend = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  assert.ok(backend.includes("app.get('/api/customer/bookings/:id/status'"));
  assert.ok(backend.includes('const matchingMobile=byId.filter(') && backend.includes('row.mob||\'\''), 'private booking status endpoint must match the supplied mobile against the selected booking');
});

test('customer header buttons are removed without removing booking and tracker content', () => {
  assert.ok(html.includes('data-customer-view="home"'));
  assert.ok(html.includes("function setCustomerPanelView(view)"));
  assert.ok(html.includes("!['home','booking','track','developer'].includes(view)"), 'existing customer views remain supported');
  assert.ok(html.includes('id="rkDeveloperDetails"'), 'developer details remain in the portal');
  assert.ok(html.includes('<form class="rk-customer-form"'), 'customer booking form remains available');
  assert.ok(html.includes('class="rk-hero-cta rk-hero-booking-cta"') && html.includes('class="rk-hero-cta rk-hero-search-cta"'), 'hero booking call-to-action remains available');
  assert.ok(!html.includes('<nav class="rk-reference-nav"'), 'all four customer header navigation buttons are removed');
  assert.ok(!/class="rk-nav-(?:home|book|track|developer)"/.test(html), 'no customer header navigation button remains');
});

test('customer item selection uses configured stock rent and safely renders item names', () => {
  assert.ok(html.includes('function getItemRentRate(stock, quantity)'));
  assert.ok(html.includes('getItemRentRate(stock,combinedQty)'));
  assert.ok(html.includes('qty>=3 && bulk>0 ? bulk : (single>0 ? single : bulk)'));
  assert.ok(html.includes('missingCharge:Math.max(0,Number(stock.missingCharge)||0)'));
  assert.ok(!html.includes('rentPrice: 500 });'));
  assert.ok(html.includes('escapeHtml(i.name)'));
  assert.ok(html.includes('Number(i.qty)||0'));
});

test('dispatch slip identifies admin versus vendor stock and print is professional', () => {
  assert.ok(html.includes('Dispatch Quantity'));
  assert.ok(html.includes('@page { size: A4; margin: 10mm; }'));
  assert.ok(html.includes('display:table-header-group'));
});

test('admin status transitions wait for backend and cancelled bookings are not re-imported', () => {
  assert.ok(html.includes("if(remote.status==='Cancelled')"));
  assert.ok(html.includes("!await updateRemoteCustomerBookingStatus(bookingId,'Confirmed',bookingSourceKey(b))"));
  assert.ok(html.includes("!await updateRemoteCustomerBookingStatus(id,'Rejected',bookingSourceKey(b))"));
});

test('all inline frontend JavaScript blocks parse without syntax errors', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1]))
    .map(match => match[2])
    .filter(source => source.trim());
  assert.ok(scripts.length > 0);
  scripts.forEach((source,index) => {
    try { new Function(source); }
    catch (error) { throw new Error('Inline script ' + (index + 1) + ': ' + error.message); }
  });
});

test('dispatch, return, and missing recovery require confirmed Firebase persistence', () => {
  assert.match(html, /async function safeSetStorageBatchAndConfirmCloud\(entries\)/);
  assert.match(html, /const updates = \{\}/);
  assert.match(html, /await commitCloudSyncUpdates\(updates,expectedBaseline(?:,options)?\)/);
  assert.match(html, /await commitCloudSyncUpdates\(updates,expectedBaseline,options\)/);
  assert.match(html, /queuePendingCloudBatch\(entries,expectedBaseline\)/);
  assert.match(html, /if\(queuedBatchId\)/);
  assert.doesNotMatch(html, /syncToCloud\(key, oldValue\)/);
  assert.equal((html.match(/await persistInventoryBatch\(/g) || []).length, 5);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\]\]\)/);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\],\['missingItemsDatabase',missing\]\]\)/);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['missingItemsDatabase',missing\],\[stockKey,stock\]\]\)/);
});

test('Firebase Realtime Database uses the approved rktentonline project', () => {
  assert.match(html, /apiKey: "AIzaSyDBIhoTbqTSlOFdmjjOHk3AVyChjTmALR8"/);
  assert.ok(html.includes('authDomain: "rktentonline.firebaseapp.com"'));
  assert.match(html, /id="rkDeveloperDetails" class="rk-developer-footer"/);
  assert.doesNotMatch(html, /#customerFirstPortal \.rk-customer-eyebrow,#customerFirstPortal \.rk-customer-subtitle,#customerFirstPortal \.rk-developer-footer\{display:none!important\}/);
  assert.match(html, /databaseURL: "https:\/\/rktentonline-default-rtdb\.firebaseio\.com"/);
  assert.match(html, /projectId: "rktentonline"/);
  assert.match(html, /appId: "1:757846487046:web:1207debaa6b947523ad387"/);
  assert.doesNotMatch(html, /if \(!firebaseConfig\.databaseURL\) \{ console\.warn/);
  assert.match(html, /if \(!firebaseConfig\.databaseURL \|\| !navigator\.onLine/);
});

test('root and public app shells retain their own deployable markup', () => {
  const root = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  const pub = fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(root.includes('<html'));
  assert.ok(pub.includes('<html'));
  assert.ok(root.includes('rk-settings-premium-refresh-2026-11'));
  assert.ok(pub.includes('rk-settings-premium-refresh-2026-11'));
});

test('customer booking portal submits to the persistent public backend endpoint', () => {
  const code = sourceBetween('async function saveCustomerBooking(event)', 'function loadBookingsListTable()');
  assert.match(code, /\/api\/customer\/bookings/);
  assert.match(code, /getBackendApiUrl\(otpSettings\)/);
  assert.match(html, /async function syncCustomerBookingsFromBackend/);
  assert.match(html, /updateRemoteCustomerBookingStatus\(bookingId,'Confirmed',bookingSourceKey\(b\)\)/);
});

test('OCR uses a real OCR engine and does not fill fake stock values', () => {
  assert.match(html, /Tesseract\.recognize\(file,'eng\+hin'/);
  assert.doesNotMatch(html, /Scanned Tent Item/);
  assert.match(html, /stockOcrTextPreview/);
});

test('camera barcode scanning is wired to both dispatch and return fields', () => {
  assert.match(html, /startBarcodeCameraScan\('dispatchSearchId'\)/);
  assert.match(html, /startBarcodeCameraScan\('returnBarcodeInput'\)/);
  assert.match(html, /BarcodeDetector\.getSupportedFormats/);
});


test('closed barcode modal is excluded from unrelated invoice and slip print jobs', () => {
  assert.ok(html.includes('#barcodePrintModal, #barcodePrintModal * { visibility:hidden !important; }'));
  assert.ok(html.includes('#barcodePrintModal.barcode-print-active { position:absolute'));
  assert.ok(html.includes("modal.classList.add('barcode-print-active')"));
  assert.ok(html.includes("barcode.classList.remove('barcode-print-active')"));
});

test('barcode generation errors are shown instead of silently swallowed', () => {
  const code = sourceBetween('function printSingleBarcode(name, code)', 'function closeBarcodeModal()');
  assert.ok(code.includes("typeof JsBarcode!=='function'"));
  assert.ok(code.includes("showActionMessage('Barcode जनरेट नहीं हुआ: '"));
  assert.ok(code.includes("format:'CODE128'"));
});

test('existing stock rows receive unique barcodes and persist metadata without blocking table rendering', () => {
  const code = sourceBetween('function loadRealStockList()', 'function printSingleBarcode');
  assert.ok(code.includes('const usedBarcodes=new Set'));
  assert.ok(code.includes("item.barcode=code"));
  assert.ok(code.includes("Promise.resolve(safeSetStorageBatchAndConfirmCloud([['realStockDatabase',stock]]))"));
  assert.ok(!code.includes("await safeSetStorageBatchAndConfirmCloud([['realStockDatabase',stock]])"));
});

test('CSV stock import rejects invalid quantities and rates instead of inventing defaults', () => {
  const code = sourceBetween('function importStockFromCSV(event)', 'async function savePurchaseEntry(event)');
  assert.ok(code.includes('Number.isInteger(qty)'));
  assert.ok(code.includes('skipped++'));
  assert.ok(!code.includes('Number(cols[1]) || 10'));
  assert.ok(!code.includes('Number(cols[2]) || 500'));
});

test('purchase entry saves purchase and stock together through rollback-capable batch storage', () => {
  const code = sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  assert.ok(code.includes("if(!await safeSetStorageBatchAndConfirmCloud([['purchaseDatabase',pur],['realStockDatabase',nextStock]]))return"));
  const batch = sourceBetween('function safeSetStorageBatch(entries)', 'function showActionMessage(');
  assert.ok(batch.includes('const snapshots = new Map()'));
  assert.ok(batch.includes('for (const [key, previous] of snapshots)'));
});

test('daily expense form does not clear or claim success when local persistence fails', () => {
  const code = sourceBetween('async function saveDailyExpense(event)', 'function renderDashboardLineGraph()');
  assert.ok(code.includes("if(!await safeSetStorageBatchAndConfirmCloud([['incomeExpenseDatabase', list]]))return"));
  assert.ok(code.includes('event.target.reset()'));
});


test('print CSS selects exactly one active print target', () => {
  assert.ok(html.includes('#printableSlipArea { display:none !important; }'));
  assert.ok(html.includes('#printableSlipArea.print-area-active {'));
  assert.ok(html.includes('#barcodePrintModal, #barcodePrintModal * { visibility:hidden !important; }'));
  assert.ok(html.includes('#barcodePrintModal.barcode-print-active, #barcodePrintModal.barcode-print-active * { visibility:visible !important; }'));
});

test('invoice, dispatch, return and business document mark their print area active', () => {
  assert.ok(html.includes("area.dataset.printRestore='invoice'"));
  assert.ok(html.includes("area.dataset.printRestore='dispatch'"));
  assert.ok(html.includes("area.dataset.printRestore='return'"));
  assert.ok(html.includes("area.dataset.printRestore='document'"));
  assert.ok(html.includes("area.classList.add('print-area-active')"));
});


test('payment receipt and verification alerts are sent only after payment state is saved', () => {
  const sender=sourceBetween('async function sendWhatsAppMessage(id, type, source)', 'function loadStockDropdowns');
  assert.ok(sender.includes("['payment','payment-verified','payment-rejected'].includes(type)"));
  assert.ok(sender.includes('UTR सत्यापन लंबित है'));
  const save=sourceBetween('async function savePaymentEntry()', 'async function verifyLedgerPayment');
  assert.ok(save.includes("await safeSetStorageBatchAndConfirmCloud([[key,ledger],['softwareBookings',rows]])"));
  assert.ok(save.includes("sendWhatsAppMessage(b.id,'payment')"));
  const verify=sourceBetween('async function verifyLedgerPayment', 'function printReturnSlip');
  assert.ok(verify.includes("verified?'payment-verified':'payment-rejected'"));
  assert.ok(verify.includes('alertBooking?.mob'));
});


test('date-only daily and purchase records use the device local calendar date, not UTC date', () => {
  assert.ok(!html.includes("new Date().toISOString().slice(0,10)"));
  assert.ok(html.includes("new Date().toLocaleDateString('en-CA')"));
  const expense=sourceBetween('async function saveDailyExpense(event)', 'function renderDashboardLineGraph()');
  assert.ok(expense.includes("date: localISODate()"));
});


test('OTP verification has a dedicated brute-force rate limit', () => {
  assert.match(backend, /const otpVerifyLimiter = rateLimit\(\{ windowMs: 15 \* 60_000, limit: 10/);
  assert.match(backend, /app\.post\('\/api\/otp\/verify', otpVerifyLimiter, requireDurableStore/);
});

test('WhatsApp send endpoint has an explicit per-minute rate limit', () => {
  assert.match(backend, /const whatsappSendLimiter = rateLimit\(\{ windowMs: 60_000, limit: 20/);
  assert.match(backend, /app\.post\('\/api\/whatsapp\/send', whatsappSendLimiter, authAdmin/);
});


test('overlapping active bookings reserve stock while dispatched and returned bookings do not reserve twice', () => {
  const start = backend.indexOf('function getReservedAdminStockByItem(');
  const end = backend.indexOf('const customerBookingSchema', start);
  assert.ok(start >= 0 && end > start);
  const code = backend.slice(start, end);
  const context = { Map, Set, String, Number, Math };
  vm.runInNewContext(code + `
    result = getReservedAdminStockByItem([
      {id:1,status:'Confirmed',date:'2026-12-01',returnDate:'2026-12-03',items:[{name:'Chair',qty:20,source:'admin'}]},
      {id:2,status:'Pending Approval',date:'2026-12-03',returnDate:'2026-12-05',items:[{name:'Chair',qty:10,source:'admin'}]},
      {id:3,status:'Dispatched',date:'2026-12-02',returnDate:'2026-12-04',items:[{name:'Chair',qty:50,source:'admin'}]},
      {id:4,status:'Returned',date:'2026-12-01',returnDate:'2026-12-02',items:[{name:'Chair',qty:40,source:'admin'}]},
      {id:5,status:'Confirmed',date:'2026-12-01',returnDate:'2026-12-03',items:[{name:'Tent',qty:7,source:'third-party'}]}
    ],'2026-12-03','2026-12-04');
  `, context);
  assert.equal(context.result.get('chair'),30);
  assert.equal(context.result.has('tent'),false);
});

test('customer stock API uses the safe Hindi catalog projection without exposing rent', () => {
  assert.match(backend, /import \{ toPublicCustomerStockItem \} from '\.\/stock-catalog\.js'/);
  assert.match(backend, /rows\.map\(toPublicCustomerStockItem\)\.filter\(Boolean\)/);
});

test('customer booking intake always remains pending despite overlapping dates or stock shortage', () => {
  const routeStart = backend.indexOf("app.post('/api/customer/bookings'");
  const routeEnd = backend.indexOf("\napp.", routeStart + 10);
  const route = backend.slice(routeStart, routeEnd > routeStart ? routeEnd : undefined);
  assert.ok(routeStart >= 0, 'customer booking endpoint exists');
  assert.match(route, /status:'Pending Approval'/);
  assert.match(route, /Booking intake records customer demand, not final stock allocation/);
  assert.doesNotMatch(route, /alreadyReserved|physicalAvailable|stock availability|स्टॉक उपलब्ध नहीं है/);
  assert.match(route, /const adminBookingIds = new Set/);
  assert.match(route, /const bookingPath='erpData\/customerBookings\/'\+String\(id\)/);
  assert.match(route, /firebaseRestCreateIfAbsent\(bookingPath,booking\)/);
});


test('dispatch, return and missing recovery use rollback-capable multi-key persistence', () => {
  assert.match(html, /function safeSetStorageBatch\(entries\)/);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\]\]\)/);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['realStockDatabase',stock\],\['thirdPartyDatabase',thirdParty\],\['missingItemsDatabase',missing\]\]\)/);
  assert.match(html, /await persistInventoryBatch\(\[\['softwareBookings',bookings\],\['missingItemsDatabase',missing\],\[stockKey,stock\]\]\)/);
  assert.match(html, /Storage rollback failed/);
});

test('premium dark glass enterprise UI system is present and all served frontend copies stay in sync', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = html;
  assert.ok(root.includes('id="rk-premium-enterprise-visual-system"'));
  assert.ok(root.includes('--rk-bg:#090d16'));
  assert.ok(root.includes('inset 5px 5px 12px'));
  assert.ok(root.includes('inset 0 1px 0 rgba(255,255,255,.48)'));
  assert.ok(root.includes("font-family:'Manrope','DM Sans',sans-serif"));
  assert.ok(root.includes('prefers-reduced-motion:reduce'));
  assert.ok(root.includes('@media print'));
  for (const file of ['public/index.html','backend/public/index.html']) {
    assert.equal(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), root, file + ' must match root frontend');
  }
});


test('premium design loads after legacy styles and final admin controls override it safely', () => {
  const start = html.indexOf('<style id="rk-premium-enterprise-visual-system">');
  const end = html.indexOf('</style>', start);
  const adminStart = html.indexOf('<style id="rk-admin-dark-controls-final">');
  const finalStart = html.indexOf('<style id="rk-final-admin-and-hero-overrides">');
  const finalEnd = html.indexOf('</style>', finalStart);
  assert.ok(start > html.lastIndexOf('</style>', start - 1), 'premium layer is not duplicated');
  assert.ok(adminStart > end, 'admin dark controls must load after the premium design layer');
  assert.ok(finalStart > adminStart, 'final admin and hero overrides must load after all earlier styles');
  assert.ok(finalEnd > finalStart, 'final admin and hero override must be complete');
  assert.ok(html.slice(finalStart, finalEnd).includes('font-family:\'Amita\''), 'customer display typography must be part of the final override layer');
  assert.ok(html.slice(finalStart, finalEnd).includes('#rkCustomerConnectionDot.is-offline'), 'customer sync state colours must be part of the final override layer');
  assert.ok(start > html.lastIndexOf('</script>', start), 'premium layer must load after legacy scripts and styles');
});

test('admin login stays hidden and supports Firebase custom-token plus granted Google authentication', () => {
  assert.ok(html.includes('(e.ctrlKey||e.altKey)&&e.shiftKey'));
  assert.ok(html.includes('setTimeout(show,1200)'));
  assert.ok(html.includes('<div class="rk-customer-brand-mark" role="button" tabindex="0" aria-label="Secret Admin Login'), 'brand logo remains visible');
  assert.ok(!html.includes('onclick="openCustomerLogin(event)"'), 'visible logo must not act as a login button');
  assert.ok(html.includes("closest('.rk-customer-brand-mark')"));
  assert.ok(!html.includes("closest('.rk-customer-brand')"));
  assert.ok(html.includes('/api/admin/login'));
  assert.ok(html.includes('firebase.auth().signInWithCustomToken(data.customToken)'));
  assert.ok(html.includes('rkGoogleLoginBtn'));
  assert.ok(html.includes('handleGoogleAdminLogin(event)'));
  assert.ok(html.includes('signInWithRedirect'));
  assert.ok(html.includes('getRedirectResult'));
  assert.ok(html.includes('GoogleAuthProvider.credential(idToken)'));
  assert.ok(html.includes('__rkNativeGoogleAuthSuccess'));
  assert.ok(html.includes('__rkNativeGoogleAuthFailure'));
});

test('backend admin session validation is rate-limited and never returns the configured secret', () => {
  assert.match(backend, /const adminLoginLimiter = rateLimit\(\{ windowMs: 10 \* 60_000, limit: 20/);
  assert.match(backend, /app\.get\('\/api\/admin\/session', adminLoginLimiter, authAdmin/);
  assert.match(backend, /json\(\{ ok: true, scope: 'admin' \}\)/);
});
test('enterprise table and developer footer styling is applied in the final premium layer', () => {
  assert.ok(html.includes('.table-responsive thead{position:sticky'));
  assert.ok(html.includes('.table-responsive tbody tr:nth-child(even) td'));
  assert.ok(html.includes('.table-responsive td.table-actions'));
  assert.ok(html.includes('.table-search-toolbar'));
  assert.ok(html.includes('.table-search-count'));
  assert.ok(html.includes('इस टेबल में खोजें'));
  assert.ok(html.includes("count.textContent=q?visible+' / '+rows.length+' दिख रहे':'कुल '+rows.length"));
  assert.ok(html.includes('.rk-developer-footer{position:relative'));
  assert.ok(html.includes('.rk-admin-gate-card'));
});

test('premium customer booking page uses a responsive two-column desktop layout and single-column mobile layout', () => {
  const start = html.indexOf('<style id="rk-premium-enterprise-visual-system">');
  const end = html.indexOf('</style>', start);
  const css = html.slice(start, end);
  assert.ok(css.includes('.rk-customer-form{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))'));
  assert.ok(css.includes('@media(max-width:760px){.customer-scroll-wrap'));
  assert.ok(css.includes('grid-template-columns:minmax(0,1fr)!important'));
  assert.ok(css.includes('.rk-customer-submit{grid-column:1/-1'));
  assert.ok(css.includes('.rk-customer-brand{'));
});

test('dispatch, return and missing recovery await customer backend workflow sync and roll back local changes on failure', () => {
  assert.match(html, /async function completeDispatch\(id\)/);
  assert.match(html, /const remoteSaved=await syncCustomerBookingWorkflow\(b,false\)/);
  assert.match(html, /async function completeManualReturnProcess\(\)/);
  assert.match(html, /async function recoverMissingItem\(/);
  assert.match(html, /previousState\.bookings/);
  assert.match(html, /previousState\.missing/);
  assert.match(html, /previousState\.adminStock/);
  assert.match(html, /previousState\.vendorStock/);
  assert.ok(html.includes('if (previous === null) localStorage.removeItem(key)'));
  assert.match(html, /syncToCloud\(key, previous === null \? null : JSON\.parse\(previous\)\)/);
});

test('customer workflow sync failure rolls the Firebase inventory batch back with confirmation', () => {
  const dispatch=sourceBetween('async function completeDispatch(id)', 'function printDispatchSlip(id)');
  assert.match(dispatch,/if\(!remoteSaved\)\{const rollbackSaved=await persistInventoryBatch\(\[\['softwareBookings',previousState\.bookings\],\['realStockDatabase',previousState\.adminStock\],\['thirdPartyDatabase',previousState\.vendorStock\]\]\);/);
  assert.match(dispatch,/if\(!rollbackSaved\|\|globalThis\.__rkLastInventoryCloudConfirmed!==true\)\{showActionMessage\([\s\S]*?Firebase rollback अभी पुष्टि नहीं हुआ/);\n  const ret=sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');\n  assert.match(ret,/if\(!remoteSaved\)\{const rollbackSaved=await persistInventoryBatch\(/);\n  assert.match(ret,/if\(!rollbackSaved\|\|globalThis\.__rkLastInventoryCloudConfirmed!==true\)\{showActionMessage\([\s\S]*?Firebase rollback अभी पुष्टि नहीं हुआ/);\n  assert.doesNotMatch(ret,/if\(!remoteSaved\)\{safeSetStorageBatch\(/);
  assert.doesNotMatch(dispatch,/if\(!remoteSaved\)\{safeSetStorageBatch\(/);
});

test('dispatch and return reject impossible calendar dates before changing stock', () => {
  assert.match(html, /function isValidCalendarDate\(value\)/);
  const dispatch = sourceBetween('async function completeDispatch(id)', 'function printDispatchSlip(id)');
  assert.ok(dispatch.includes('!isValidCalendarDate(dispatchDate)'));
  const ret = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  assert.ok(ret.includes('!isValidCalendarDate(returnDate)'));
  assert.ok(ret.includes('const firstDispatchDate='), 'return date should compare with the first relevant dispatch, not the latest batch');
  assert.ok(ret.includes('returnDate<firstDispatchDate'));
});

test('calendar date validation rejects impossible dates and accepts leap days', () => {
  const start=html.indexOf('function isValidCalendarDate(value)');
  const end=html.indexOf('function calculateRentalDays',start);
  assert.ok(start>=0&&end>start);
  const context={Date,String,Number,result:null};
  vm.runInNewContext(html.slice(start,end)+`\nresult=['2026-02-28','2026-02-30','2024-02-29','2025-02-29','2026-13-01'].map(isValidCalendarDate);`,context);
  assert.deepEqual(Array.from(context.result),[true,false,true,false,false]);
});


test('customer booking admin actions confirm edit response and label soft-delete as cancellation', () => {
  const editStart=html.indexOf('async function editBooking(id)');
  const editEnd=html.indexOf('async function verifyCustomerAdvance(',editStart);
  const edit=html.slice(editStart,editEnd);
  assert.ok(edit.includes('data.ok!==true||!data.booking||String(data.booking.id)!==String(id)'), 'edit must verify the backend returned the selected booking');
  assert.ok(edit.includes('Object.assign(b,data.booking)'), 'local state must use the confirmed backend booking');
  assert.ok(html.includes('class="action-btn danger-action">रद्द करें</button>'), 'the action must be labelled Cancel because it preserves the record');
  assert.ok(html.includes('बुकिंग #${id} को रद्द करें? रिकॉर्ड, भुगतान, Advance और Ledger सुरक्षित रहेंगे।'), 'the confirmation must explain that cancellation retains financial history');
  const rejectStart=html.indexOf('async function rejectBooking(id)');
  const rejectEnd=html.indexOf('async function editBooking(id)',rejectStart);
  assert.ok(html.slice(rejectStart,rejectEnd).includes('चुनी गई बुकिंग सूची में नहीं मिली'), 'missing selected bookings must show an actionable error');
  const statusStart=backend.indexOf("app.patch('/api/customer/bookings/:id/status'");
  const statusEnd=backend.indexOf("app.post('/api/whatsapp/send'",statusStart);
  const statusRoute=backend.slice(statusStart,statusEnd);
  assert.ok(statusRoute.includes("z.enum(['Confirmed','Rejected','Cancelled'])"), 'backend must accept the cancellation status');
  assert.ok(statusRoute.includes('resolveCustomerBookingRecordPath(req.params.id,parsed.data.source)'), 'all status actions must resolve the source-specific Firebase child key');
});


test('uploaded customer hero images render crisp at full opacity', () => {
  assert.ok(html.includes('id="rk-customer-hero-crystal-glass-v1"'));
  assert.match(html, /#customerFirstPortal \.rk-customer-hero #rkCustomerHeroBackground\{\s*opacity:1!important/);
  assert.match(html, /filter:saturate\(1\.08\) contrast\(1\.04\)!important/);
});

test('booking table actions are moved below the table and operate on the selected row', () => {
  const bookingList = sourceBetween('function loadBookingsListTable()', '        async function approveBooking(id)');
  assert.match(bookingList, /data-booking-id/);
  assert.match(bookingList, /selectBookingActionRow/);
  assert.ok(html.includes('function runSelectedBookingAction(action)'));
  assert.doesNotMatch(bookingList, /onclick=.*(?:approveBooking|rejectBooking|editBooking|deleteBooking|verifyCustomerAdvance)/);
  assert.match(html, /id="bookingActionToolbar"/);
  for (const id of ['rkBookingConfirm','rkBookingReject','rkBookingEdit','rkBookingCancel','rkBookingVerifyUtr','rkBookingRejectUtr']) {
    assert.ok(html.includes('id="'+id+'"'));
  }
  assert.doesNotMatch(bookingList, /verifyAction|decisionActions/);
});

test('table hover keeps readable foreground and stable background', () => {
  assert.match(html, /rk-table-row-hover-readability-fix/);
  assert.match(html, /color:\s*#edf3ff\s*!important/);
  assert.match(html, /filter:\s*none\s*!important/);
});

test('WhatsApp inbox status audit captures the previous state before mutation', () => {
  const server = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
  const start = server.indexOf("app.post('/api/whatsapp/inbox/:id/status'");
  const end = server.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.ok(route.indexOf('const before={status:item.status}') < route.indexOf('item.status = parsed.data.status'));
  assert.match(route, /after:\{status:item\.status\}/);
});

test('WhatsApp Admin Inbox refreshes conversation and delivery status while open', () => {
  const start=html.indexOf('function startWhatsAppInboxAutoRefresh(){');
  const end=html.indexOf('async function loadWhatsAppOutbox(){',start);
  assert.ok(start>=0&&end>start,'WhatsApp Inbox auto-refresh controller must exist');
  const refresh=html.slice(start,end);
  assert.match(refresh,/setInterval\(refresh,15000\)/);
  assert.match(refresh,/details\.open/);
  assert.match(refresh,/document\.hidden/);
  assert.match(refresh,/navigator\.onLine/);
  assert.match(refresh,/loadWhatsAppInbox\(\),loadWhatsAppOutbox\(\)/);
  assert.ok(html.includes('startWhatsAppInboxAutoRefresh();'),'Admin sign-in must start the refresh controller');
});

test('customer booking confirmation resolves and updates the matching Firebase child transaction', () => {
  const start=backend.indexOf("app.patch('/api/customer/bookings/:id/status'");
  const end=backend.indexOf("app.post('/api/whatsapp/send'",start);
  const route=backend.slice(start,end);
  const helperStart=backend.indexOf('async function resolveCustomerBookingRecordPath(');
  const helperEnd=backend.indexOf('async function acquireOtpSendLock',helperStart);
  const helper=backend.slice(helperStart,helperEnd);
  assert.ok(helper.includes("const directPath=base+'/'+recordId"));
  assert.ok(helper.includes('sourceMatches(record)'));
  assert.ok(helper.includes('matches.length>1'), 'ambiguous source matches must fail closed');
  assert.ok(helper.includes("return {path:base+'/'+matches[0][0]}"));
  assert.ok(route.includes('resolveCustomerBookingRecordPath(req.params.id,parsed.data.source)'));
  assert.ok(route.includes('storeTransitionRecord(path,'), 'status changes must transact on the resolved source-specific record');
  assert.ok(route.includes('Booking changed concurrently. Refresh and retry.'));
  assert.ok(!route.includes('storeTransitionCustomerBooking(req.params.id,'));
});

test('customer booking edit and advance verification resolve legacy Firebase child keys atomically', () => {
  const advanceStart=backend.indexOf("app.patch('/api/customer/bookings/:id/advance'");
  const editStart=backend.indexOf("app.put('/api/customer/bookings/:id'",advanceStart);
  const workflowStart=backend.indexOf("app.put('/api/customer/bookings/:id/workflow'",editStart);
  const advance=backend.slice(advanceStart,editStart),edit=backend.slice(editStart,workflowStart);
  assert.ok(advance.includes('resolveCustomerBookingRecordPath(req.params.id,parsed.data.source)'));
  assert.ok(edit.includes('resolveCustomerBookingRecordPath(req.params.id,parsed.data.source)'));
  assert.ok(advance.includes('storeTransitionRecord(path,'));
  assert.ok(edit.includes('storeTransitionRecord(path,'));
  assert.ok(advance.includes("source:z.enum(['customer-portal','whatsapp'])"));
  assert.ok(edit.includes("source:z.enum(['customer-portal','whatsapp'])"));
});

test('customer booking workflow updates resolve legacy Firebase child keys atomically', () => {
  const routeStart=backend.indexOf("app.put('/api/customer/bookings/:id/workflow'");
  const routeEnd=backend.indexOf("app.get('/api/customer/bookings/:id/status'",routeStart);
  const route=backend.slice(routeStart,routeEnd);
  assert.ok(route.includes('resolveCustomerBookingRecordPath(req.params.id,parsed.data.source)'));
  assert.ok(route.includes('storeTransitionRecord(path,'));
  assert.ok(route.includes("source:z.enum(['customer-portal','whatsapp'])"));
  assert.ok(route.includes('Booking workflow changed concurrently. Refresh and retry.'));
});

test('backend rejects dispatch and return workflow quantities that cannot reconcile to the booking', () => {
  const start=backend.indexOf('function isValidIsoDate(');
  const isoEnd=backend.indexOf('function getReservedAdminStockByItem(',start);
  const helperStart=backend.indexOf('function validateBookingWorkflowConsistency(');
  const helperEnd=backend.indexOf("app.put('/api/customer/bookings/:id/workflow'",helperStart);
  assert.ok(start>=0&&isoEnd>start&&helperStart>isoEnd&&helperEnd>helperStart);
  const context={Date,Number,String,Array,Math};
  vm.runInNewContext(backend.slice(start,isoEnd)+'\n'+backend.slice(helperStart,helperEnd)+`
    result = {
      valid: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-03',items:[{name:'Chair',qty:5,source:'admin'}]},
        {status:'Partially Returned',lastDispatchDate:'2027-01-01',items:[{name:'Chair',qty:5,source:'admin',returnedQty:2,missingQty:0}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:5,date:'2027-01-01',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'PARTIAL',items:[{itemIndex:0,qty:2}]}]}
      ),
      excessDispatch: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-03',items:[{name:'Chair',qty:5,source:'admin'}]},
        {items:[{name:'Chair',qty:5,source:'admin'}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:6,date:'2027-01-01',source:'admin'}]}
      ),
      excessReturn: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-03',items:[{name:'Chair',qty:5,source:'admin'}]},
        {lastDispatchDate:'2027-01-01',items:[{name:'Chair',qty:5,source:'admin',returnedQty:6}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:5,date:'2027-01-01',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'FINAL',items:[{itemIndex:0,qty:6}]}]}
      ),
      incompleteFinal: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-03',items:[{name:'Chair',qty:5,source:'admin'}]},
        {status:'Returned',fullyReturnedAt:'2027-01-03T10:00:00.000Z',lastDispatchDate:'2027-01-01',items:[{name:'Chair',qty:5,source:'admin',returnedQty:2,missingQty:1}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:5,date:'2027-01-01',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'FINAL',items:[{itemIndex:0,qty:2}]}]}
      ),
      recoveredMissing: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-03',items:[{name:'Chair',qty:5,source:'admin'}]},
        {status:'Returned',fullyReturnedAt:'2027-01-03T10:00:00.000Z',lastDispatchDate:'2027-01-01',items:[{name:'Chair',qty:5,source:'admin',returnedQty:3,missingQty:2}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:5,date:'2027-01-01',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'FINAL',items:[{itemIndex:0,qty:2}]}]}
      ),
      historicalReturnThenNewDispatch: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-06',items:[{name:'Chair',qty:5,source:'admin'}]},
        {status:'Partially Returned',lastDispatchDate:'2027-01-04',items:[{name:'Chair',qty:5,source:'admin',returnedQty:1,missingQty:0}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:2,date:'2027-01-01',source:'admin'},{itemIndex:0,itemName:'Chair',qty:3,date:'2027-01-04',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'PARTIAL',items:[{itemIndex:0,qty:1}]}]}
      ),
      returnCannotUseFutureDispatch: validateBookingWorkflowConsistency(
        {date:'2027-01-01',returnDate:'2027-01-06',items:[{name:'Chair',qty:5,source:'admin'}]},
        {status:'Partially Returned',lastDispatchDate:'2027-01-04',items:[{name:'Chair',qty:5,source:'admin',returnedQty:4,missingQty:0}],dispatchEntries:[{itemIndex:0,itemName:'Chair',qty:2,date:'2027-01-01',source:'admin'},{itemIndex:0,itemName:'Chair',qty:3,date:'2027-01-04',source:'admin'}],returnEntries:[{date:'2027-01-02',mode:'PARTIAL',items:[{itemIndex:0,qty:4}]}]}
      )
    };
  `,context);
  assert.equal(context.result.valid,null);
  assert.match(context.result.excessDispatch,/Dispatch मात्रा/);
  assert.match(context.result.excessReturn,/Dispatch मात्रा/);
  assert.match(context.result.incompleteFinal,/Final Return/);
  assert.equal(context.result.recoveredMissing,null);
  assert.equal(context.result.historicalReturnThenNewDispatch,null);
  assert.match(context.result.returnCannotUseFutureDispatch,/उस तारीख तक Dispatch हुई मात्रा/);
});

test('customer workflow failures are queued and retried after reconnect or admin login', () => {
  assert.ok(html.includes('function savePendingCustomerWorkflow(booking,remove=false)'));
  assert.ok(html.includes("localStorage.setItem('rkPendingCustomerWorkflowSync',JSON.stringify(queue))"));
  assert.ok(html.includes('async function flushPendingCustomerWorkflowSync()'));
  assert.ok(html.includes("window.addEventListener('online', () => { flushPendingCloudSync(); flushPendingCustomerWorkflowSync(); })"));
  assert.ok(html.includes('await flushPendingCustomerWorkflowSync();'), 'pending customer workflow sync must run after Admin login');
  assert.ok(html.includes('const bookingSync=await syncCustomerBookingsFromBackend();'), 'customer booking sync result must be checked after Admin login');
  const dispatch=sourceBetween('async function completeDispatch(id)','function printDispatchSlip(id)');
  const ret=sourceBetween('async function completeManualReturnProcess()','let currentDocumentItems');
  const recover=sourceBetween('async function recoverMissingItem(','let currentDocumentItems');
  assert.ok(dispatch.includes('syncCustomerBookingWorkflow(b,false)'));
  assert.ok(ret.includes('syncCustomerBookingWorkflow(b,false)'));
  assert.ok(recover.includes('syncCustomerBookingWorkflow(b,false)'));
});
test('customer payment and installment changes await backend sync and retain retry state', () => {
  assert.ok(html.includes("if(['customer-portal','whatsapp'].includes(bookingSourceKey(b))){const remoteSaved=await syncCustomerBookingWorkflow(b,true)"));
  assert.ok(html.includes('async function savePaymentEntry()'));
  assert.ok(html.includes('async function verifyLedgerPayment(recordId,verified)'));
  assert.ok(html.includes('async function saveInstallment(id)'));
  assert.ok(html.includes('async function applyInvoiceAdjustments(quiet=false)'));
});

test('customer booking intake has no stock reservation lock that can block simultaneous pending requests', () => {
  assert.ok(!backend.includes('acquireBookingReservationLock'));
  assert.ok(!backend.includes('bookingReservationLocks'));
  const start=backend.indexOf("app.post('/api/customer/bookings'");
  const end=backend.indexOf("\napp.",start+10);
  const route=backend.slice(start,end>start?end:undefined);
  assert.ok(start>=0);
  assert.match(route,/status:'Pending Approval'/);
  assert.doesNotMatch(route,/दूसरी बुकिंग का स्टॉक सत्यापन चल रहा है/);
  assert.match(backend,/status: 'Pending Approval'/);
});


test('customer front page remains a booking-only portal with no admin controls exposed inside it', () => {
  const portal = sourceBetween('<!-- Customer Portal -->', '<!-- Admin Panel -->');
  assert.ok(portal.includes('onsubmit="saveCustomerBooking(event)"'));
  assert.ok(portal.includes('id="portalStockSelect"'));
  assert.ok(portal.includes('id="portalCustName"'));
  assert.ok(portal.includes('id="portalEventDate"'));
  assert.ok(portal.includes('id="portalReturnDate"'));
  assert.ok(portal.includes('id="portalAdvanceAmount"'));
  assert.ok(!portal.includes('switchTab('), 'customer portal must not expose admin module navigation');
  assert.ok(!portal.includes('adminPanel'), 'customer portal must remain separate from the admin panel');
});
test('premium customer and ERP visual system is scoped and mobile responsive', () => {
  assert.ok(html.includes('id="rk-enterprise-customer-and-erp-design"'));
  assert.ok(html.includes('#customerFirstPortal .rk-customer-brand'));
  assert.ok(html.includes('#customerFirstPortal .rk-customer-section'));
  assert.ok(html.includes('#customerFirstPortal .rk-customer-submit'));
  assert.ok(html.includes('inset 5px 5px 12px'), 'input fields should use inset depth');
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
  assert.ok(html.includes('@media(max-width:700px)'), 'customer layout must include a mobile breakpoint');
});


test('customer hero is responsive, admin-editable, and safely persisted with existing settings', () => {
  assert.ok(html.includes('id="settingCustomerHeroFile"'));
  assert.ok(html.includes("handleImageUpload(event, 'customerHeroImage')"));
  assert.ok(html.includes('function applyCustomerHeroSettings()'));
  assert.ok(html.includes("document.getElementById('rkCustomerHeroBackground')"));
  assert.ok(html.includes("background.id = 'rkCustomerHeroBackground'"));
  assert.ok(html.includes('id="rkCustomerHeroPreview"'));
  assert.ok(html.includes('function removeCustomerHeroImage()'));
  assert.ok(html.includes("delete settings.customerHeroImage"));
  assert.ok(html.includes("canvas.toDataURL('image/jpeg', quality)"));
  assert.ok(html.includes('while (dataUrl.length > 450000 && quality > 0.42)'));
  assert.ok(html.includes("settings[fieldName] = dataUrl"));
  assert.ok(html.includes("applyCustomerHeroSettings();"));
  assert.ok(html.includes('#rkCustomerHeroBackground{position:absolute!important'));
  assert.ok(html.includes('@media(max-width:720px)'));
  assert.ok(html.includes("if(view==='booking')setTimeout(()=>document.getElementById('portalCustName')?.focus({preventScroll:true}),220);"));
  assert.ok(html.includes('onsubmit="saveCustomerBooking(event)"'));
});


test('branded app icon is referenced by the public shell', () => {
  assert.ok(html.includes('<link rel="icon" href="./icon.svg" type="image/svg+xml">'));
  for (const path of ['icon.svg', 'public/icon.svg', 'backend/public/icon.svg']) {
    const icon = fs.readFileSync(require('node:path').join(__dirname, '..', path), 'utf8');
    assert.ok(icon.includes('Radhe Krishn'));
    assert.ok(icon.includes('TENT HOUSE'));
  }
});


test('bartan rental hero artwork is shipped with all three app shells', () => {
  assert.ok(html.includes('src="./bartan-hero.svg"'));
  for (const path of ['bartan-hero.svg', 'public/bartan-hero.svg', 'backend/public/bartan-hero.svg']) {
    const asset = fs.readFileSync(require('node:path').join(__dirname, '..', path), 'utf8');
    assert.ok(asset.includes('<svg'));
    assert.ok(asset.length > 1000);
  }
});


test('secret admin gate is reachable only through hidden keyboard and long-press gestures', () => {
  const secret = sourceBetween('<script id="rk-secret-admin-entry">', '</script>');
  assert.match(secret, /window\.revealAdminGate\(\)/);
  assert.match(secret, /\(e\.ctrlKey\|\|e\.altKey\)&&e\.shiftKey/);
  assert.match(secret, /closest\('\.rk-customer-brand-mark'\)/);
  assert.doesNotMatch(secret, /closest\('\.rk-customer-brand'\)/);
  assert.match(secret, /setTimeout\(show,1200\)/);
  assert.doesNotMatch(html, /onclick="openCustomerLogin\(event\)"/);
});

test('local Admin login reports server errors without exposing the password', () => {
  const login = sourceBetween('async function handleLocalAdminLogin(event)', 'function returnToCustomerPortal()');
  assert.ok(login.includes("'/api/admin/login'"));
  assert.ok(login.includes('firebase.auth().signInWithCustomToken(data.customToken)'));
  assert.ok(login.includes('console.error'));
  assert.ok(login.includes('showActionMessage(error.message'));
});

test('admin text fields override legacy light-theme and browser autofill styles', () => {
  assert.ok(html.includes('id="rk-admin-dark-controls-final"'));
  assert.ok(html.includes('#adminPanel input:not([type="checkbox"])'));
  assert.ok(html.includes('-webkit-text-fill-color:#edf5ff!important'));
  assert.ok(html.includes('background:linear-gradient(145deg,#0b1523 0%,#14243a 100%)!important'));
});

test('the primary HTML document is explicitly closed after the final style overrides', () => {
  assert.match(html, /<style id="rk-final-admin-and-hero-overrides">[\s\S]*?<\/style>[\s\S]*<script id="rk-google-identity-services-web-login">[\s\S]*?<\/script>\s*<\/body>\s*<\/html>\s*$/);
});


test('Web Admin Google login uses Google Identity Services credentials and retains developer diagnostics', () => {
  assert.equal((html.match(/id="rkGoogleLoginBtn"/g)||[]).length,1);
  assert.ok(html.includes('onclick="handleGoogleAdminLogin(event)"'));
  assert.ok(html.includes('accounts.google.com/gsi/client'));
  assert.ok(html.includes('google.accounts.id.initialize'));
  assert.ok(html.includes('google.accounts.id.renderButton'));
  assert.ok(html.includes('GoogleAuthProvider.credential(response.credential)'));
  assert.ok(html.includes('api/public/google-client-id'));
  assert.ok(html.includes('getRedirectResult'), 'Firebase redirect result handling remains for native fallback recovery');
  assert.ok(html.includes('id="rkLoginDeveloperDetails"'));
  assert.ok(html.includes('showAdminLoginDeveloperDetails(error,phase,httpStatus)'));
  assert.doesNotMatch(html, /phase='web-google-redirect'/, 'web Admin login must not use the failing cross-site redirect flow');
});

test('Google Admin redirect exchanges only a verified Google identity for the server-issued Admin session', () => {
  const start = backend.indexOf("app.post('/api/admin/google-login'");
  const end = backend.indexOf("app.get('/api/admin/session'", start);
  assert.ok(start >= 0 && end > start, 'Google Admin bootstrap endpoint must exist');
  const route = backend.slice(start, end);
  assert.ok(route.includes('authorization.match(') && route.includes('Bearer'), 'Google endpoint must parse a Bearer token');
  assert.match(route, /adminAuth\.verifyIdToken\(match\[1\], true\)/);
  assert.match(route, /decoded\.firebase\?\.sign_in_provider !== 'google\.com'/);
  assert.match(route, /decoded\.email_verified !== true/);
  assert.match(route, /process\.env\.ADMIN_BOOTSTRAP_EMAIL/);
  assert.match(route, /adminAuth\.createCustomToken\(decoded\.uid/);
  const loginStart = html.indexOf('async function completeAdminLogin(signedInUser)');
  const loginEnd = html.indexOf('Never send credentials', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.match(login, /claims\?\.firebase\?\.sign_in_provider==='google\.com'/);
  assert.match(login, /\/api\/admin\/google-login/);
  assert.match(login, /signInWithCustomToken\(googleData\.customToken\)/);
  assert.match(login, /\/api\/admin\/session/);
});

test('Web and Android Google Admin login use Firebase credentials and the server UID grant', () => {
  assert.match(html, /signInWithRedirect/);
  assert.match(html, /getRedirectResult/);
  assert.match(html, /GoogleAuthProvider\.credential\(idToken\)/);
  assert.match(html, /__rkNativeGoogleAuthSuccess/);
  assert.match(html, /__rkNativeGoogleAuthFailure/);
  assert.match(html, /firebase\.auth\(\)\.signInWithCustomToken\(data\.customToken\)/);
  assert.match(html, /authDomain: "rktentonline\.firebaseapp\.com"/);
});

test('WhatsApp webhook verification secret is never published in setup documentation', () => {
  const guide = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'SETUP_CREDENTIALS_HI.md'), 'utf8');
  const secretLines = guide.split(/\r?\n/).filter(line => /WHATSAPP_WEBHOOK_VERIFY_TOKEN|hub\.verify_token=/i.test(line));
  assert.ok(secretLines.length >= 2);
  assert.doesNotMatch(secretLines.join('\n'), /\b\d{10,}\b/);
  assert.match(guide, /पुरानी Git history/);
  assert.match(guide, /नया random/);
});


test('dashboard stock shortage counts only active un-dispatched reservations and separates vendor stock', () => {
  const start=html.indexOf('function calculateDashboardStockShortages(');
  const end=html.indexOf('function renderStockShortages()',start);
  assert.ok(start>=0&&end>start,'dashboard stock shortage calculator must exist');
  const context={Map,Set,String,Number,Math,Array,JSON};
  vm.runInNewContext(html.slice(start,end)+`
    result=calculateDashboardStockShortages([
      {id:1,name:'A',status:'Confirmed',items:[{name:'Chair',qty:6,source:'admin'}]},
      {id:2,name:'B',status:'Pending Approval',items:[{name:'chair',qty:5,source:'admin'}]},
      {id:3,name:'C',status:'Dispatched',items:[{name:'Chair',qty:100,source:'admin'}]},
      {id:4,name:'D',status:'Partially Returned',items:[{name:'Chair',qty:100,source:'admin'}]},
      {id:5,name:'E',status:'Returned',items:[{name:'Chair',qty:100,source:'admin'}]},
      {id:6,name:'F',status:'Cancelled',items:[{name:'Chair',qty:100,source:'admin'}]},
      {id:7,name:'Vendor One',status:'Confirmed',items:[{name:'Light',qty:8,source:'third-party',partyName:'Vendor One'}]},
      {id:8,name:'Vendor Two',status:'Confirmed',items:[{name:'Light',qty:3,source:'third-party',partyName:'Vendor Two'}]}
    ],[
      {name:'Chair',qty:4}
    ],[
      {item:'Light',partyName:'Vendor One',qty:10},
      {item:'Light',partyName:'Vendor Two',qty:1}
    ]);
  `,context);
  const rows=JSON.parse(JSON.stringify(context.result));
  assert.equal(rows.length,2);
  const admin=rows.find(row=>row.source==='admin');
  assert.equal(admin.qty,11);
  assert.equal(admin.available,4);
  assert.equal(admin.shortage,7);
  assert.deepEqual(admin.bookingIds,[1,2]);
  const vendor=rows.find(row=>row.source==='third-party');
  assert.equal(vendor.partyName,'Vendor Two');
  assert.equal(vendor.qty,3);
  assert.equal(vendor.available,1);
  assert.equal(vendor.shortage,2);
});

test('dashboard shortage calculation ignores zero, negative, fractional and malformed booking quantities', () => {
  const start=html.indexOf('function calculateDashboardStockShortages(');
  const end=html.indexOf('function renderStockShortages()',start);
  const context={Map,Set,String,Number,Math,Array,JSON};
  vm.runInNewContext(html.slice(start,end)+`
    result=calculateDashboardStockShortages([
      {id:1,status:'Confirmed',items:[
        {name:'Chair',qty:0},{name:'Chair',qty:-2},{name:'Chair',qty:1.5},
        {name:'Chair',qty:'bad'},{name:'Chair',qty:'2'}
      ]}
    ],[{name:'Chair',qty:1}],[]);
  `,context);
  const rows=JSON.parse(JSON.stringify(context.result));
  assert.equal(rows.length,1);
  assert.equal(rows[0].qty,2);
  assert.equal(rows[0].shortage,1);
});

test('dashboard renderer uses source-aware active reservation calculator', () => {
  const code=sourceBetween('function renderStockShortages()', 'function addShortageToParty');
  assert.ok(code.includes('calculateDashboardStockShortages(bookings,adminStock,vendorStock)'));
  assert.ok(code.includes('x.bookingIds.join'));
  assert.ok(code.includes('वेंडर: '));
});


test('master ledger counts only verified UPI payments as received', () => {
  const start=html.indexOf('function getMasterLedgerOnlinePaymentDisplay(');
  const end=html.indexOf('function loadMasterLedgerData()',start);
  assert.ok(start>=0&&end>start,'online payment display helper must exist');
  const context={Math,Number,String};
  vm.runInNewContext(html.slice(start,end)+`
    result=[
      getMasterLedgerOnlinePaymentDisplay({online:500,onlineStatus:'pending-verification'}),
      getMasterLedgerOnlinePaymentDisplay({online:500,onlineStatus:'verified'}),
      getMasterLedgerOnlinePaymentDisplay({online:500,onlineStatus:'rejected'}),
      getMasterLedgerOnlinePaymentDisplay({online:500})
    ];
  `,context);
  const rows=JSON.parse(JSON.stringify(context.result));
  assert.deepEqual(rows.map(x=>x.received),[0,500,0,0]);
  assert.deepEqual(rows.map(x=>x.status),[
    'UTR सत्यापन लंबित','UTR सत्यापित','UTR अस्वीकृत',
    'पुराना रिकॉर्ड: सत्यापन स्थिति उपलब्ध नहीं'
  ]);
  assert.ok(rows.every(x=>x.amount===500));
});

test('master ledger online transaction row uses verified amount and explicit UTR status', () => {
  const code=sourceBetween('function loadMasterLedgerData()', 'function exportLedgerToExcel()');
  assert.ok(code.includes('getMasterLedgerOnlinePaymentDisplay(p)'));
  assert.ok(code.includes('₹${display.received.toFixed(2)}'));
  assert.ok(code.includes('UTR सत्यापन लंबित')===false,'status is supplied by the payment-state helper, not hard-coded as received');
  assert.ok(code.includes('display.status'));
});


test('admin stock entry rejects fractional and invalid quantities without saving', () => {
  const code=sourceBetween('async function saveStockItemReal(event)', 'function mergeDuplicateStockRows');
  for(const qty of ['1.5','0','-2','abc','']) {
    let writes=0,reset=false;
    const values={stockItemName:'Chair',stockItemQty:qty,stockItemSetRent:'10',stockItemSingleRent:'5',stockItemMissing:'100'};
    const context={
      Number,Math,String,Array,Map,
      document:{getElementById:id=>({value:values[id]})},
      safeGetStorage:()=>[],
      safeSetStorage:()=>{writes++;return true;},
      showActionMessage:()=>{},
      confirm:()=>true,
      event:null
    };
    const event={preventDefault(){},target:{reset(){reset=true;}}};
    context.event=event;
    vm.runInNewContext(code+'\nresult=saveStockItemReal(event);',context);
    assert.equal(writes,0,'invalid admin stock quantity must not be saved');
    assert.equal(reset,false,'invalid form must retain entered values');
  }
});

test('vendor stock entry rejects fractional, negative and malformed quantities without saving', () => {
  const code=sourceBetween('async function saveThirdPartyEntry(event)', 'async function recordThirdPartyPayment');
  for(const qty of ['1.25','0','-4','bad','']) {
    let writes=0,reset=false;
    const values={tpPartyName:'Vendor A',tpItemName:'Chair',tpItemQty:qty,tpItemCost:'10',tpItemCharge:'20',tpVendorMissingCost:'5',tpMissingCharge:'30'};
    const context={
      Number,Math,String,Array,Date,
      document:{getElementById:id=>({value:values[id]})},
      safeGetStorage:()=>[],
      safeSetStorage:()=>{writes++;return true;},
      showActionMessage:()=>{},
      loadThirdPartyLedger:()=>{},loadThirdPartyDropdownsForDispatch:()=>{},
      event:null
    };
    const event={preventDefault(){},target:{reset(){reset=true;}}};
    context.event=event;
    vm.runInNewContext(code+'\nresult=saveThirdPartyEntry(event);',context);
    assert.equal(writes,0,'invalid vendor stock quantity must not be saved');
    assert.equal(reset,false,'invalid form must retain entered values');
  }
});

test('vendor stock entry rejects negative or non-numeric prices without saving', () => {
  const code=sourceBetween('async function saveThirdPartyEntry(event)', 'async function recordThirdPartyPayment');
  for(const field of ['tpItemCost','tpItemCharge','tpVendorMissingCost','tpMissingCharge']) {
    for(const value of ['-1','abc']) {
      let writes=0;
      const values={tpPartyName:'Vendor A',tpItemName:'Chair',tpItemQty:'3',tpItemCost:'10',tpItemCharge:'20',tpVendorMissingCost:'5',tpMissingCharge:'30'};
      values[field]=value;
      const context={Number,Math,String,Array,Date,document:{getElementById:id=>({value:values[id]})},safeGetStorage:()=>[],safeSetStorage:()=>{writes++;return true;},showActionMessage:()=>{},loadThirdPartyLedger:()=>{},loadThirdPartyDropdownsForDispatch:()=>{}};
      vm.runInNewContext(code+'\nresult=saveThirdPartyEntry({preventDefault(){},target:{reset(){}}});',context);
      assert.equal(writes,0,field+' must reject '+value);
    }
  }
});


test('income and expense totals ignore malformed, negative and unknown ledger rows', () => {
  const start=html.indexOf('function calculateIncomeExpenseTotals(rows)');
  const end=html.indexOf('function loadIncomeExpenseTable()',start);
  assert.ok(start>=0&&end>start,'income/expense totals calculator must exist');
  const context={Array,Number,String};
  vm.runInNewContext(html.slice(start,end)+`
    result=calculateIncomeExpenseTotals([
      {type:'Income',amount:1200},{type:'Expense',amount:450},
      {type:'income',amount:'300.50'},{type:'expense',amount:'bad'},
      {type:'Expense',amount:-50},{type:'Refund',amount:900},
      {type:'Income',amount:0}
    ]);
  `,context);
  const totals=JSON.parse(JSON.stringify(context.result));
  assert.equal(totals.income,1500.5);
  assert.equal(totals.expense,450);
  assert.equal(totals.net,1050.5);
  assert.equal(totals.validRows,4);
  assert.equal(totals.ignoredRows,3);
});

test('income and expense table summary uses the shared validated totals calculator', () => {
  const code=sourceBetween('function loadIncomeExpenseTable()', "window.addEventListener('resize'");
  assert.match(code,/calculateIncomeExpenseTotals\(list\)/);
  assert.match(code,/totalInc=totals\.income/);
  assert.match(code,/totalExp=totals\.expense/);
});


test('stock edit button opens the shared form instead of overriding it with prompts', () => {
  const matches=html.split('function editStockItem(index)').length-1;
  assert.equal(matches,1,'there must be exactly one stock edit handler');
  const code=sourceBetween('async function editStockItem(index)', 'function cancelStockEdit');
  const row={name:'Chair',nameHi:'कुर्सी',itemCode:'9401',qty:10,singleRent:5,setRent:20,missingCharge:100,quality:'अच्छा'};
  const fields={
    stockEditIndex:{value:''},stockItemName:{value:'',focus(){}},
    stockItemNameHi:{value:'',dataset:{}},stockItemCode:{value:''},stockItemQty:{value:''},stockItemSetRent:{value:''},stockItemSingleRent:{value:''},stockItemMissing:{value:''},stockItemQuality:{value:''},
    stockEntryHeading:{innerHTML:''},stockEntrySubmit:{textContent:''},
    stockEntryCancel:{style:{}},stockEntryForm:{scrollIntoView(){}}
  };
  const context={Number,String,safeGetStorage:()=>[row],
    document:{getElementById:id=>fields[id]}};
  vm.runInNewContext(code+String.fromCharCode(10)+'result=editStockItem(0);',context);
  assert.equal(fields.stockEditIndex.value,'0');
  assert.equal(fields.stockItemName.value,'Chair');
  assert.equal(fields.stockItemQty.value,10);
  assert.equal(fields.stockEntrySubmit.textContent,'अपडेट सेव करें');
});

test('stock form update uses authenticated optimistic-concurrency backend save', async () => {
  const code=sourceBetween('async function saveStockItemReal(event)', 'function mergeDuplicateStockRows');
  const row={name:'Chair',nameEn:'Chair',nameHi:'कुर्सी',itemCode:'9401',qty:10,singleRent:5,setRent:20,missingCharge:100,barcode:'ITM-CHAIR'};
  const values={
    stockItemName:{value:'Chair'},stockItemNameHi:{value:'कुर्सी',dataset:{manual:'true'}},
    stockItemCode:{value:'9402'},stockItemQty:{value:'12'},stockItemSetRent:{value:'22'},
    stockItemSingleRent:{value:'6'},stockItemMissing:{value:'110'},stockItemQuality:{value:'अच्छा'},
    stockEditIndex:{value:'0',dataset:{identity:'barcode:ITM-CHAIR',expectedItem:JSON.stringify(row)}}
  };
  let request=null,success='';
  const user={getIdToken:async()=> 'firebase-id-token'};
  const context={Number,String,Array,Map,Math,JSON,console,globalThis:{},navigator:{onLine:true},
    window:{firebase:{apps:[{}],auth:()=>({currentUser:user})}},firebase:{auth:()=>({currentUser:user})},
    document:{getElementById:id=>values[id]},autoFillStockHindiName(){},
    safeGetStorage:key=>key==='realStockDatabase'?[row]:key==='rkPendingCloudBatches'?[]:{},
    getBackendApiUrl:()=> 'https://erp.example.test',
    fetch:async(url,options)=>{request={url,options};return {ok:true,status:200,json:async()=>({ok:true,items:[{...row,qty:12,itemCode:'9402'}]})};},
    localStorage:{setItem(){}},cancelStockEdit(){},loadAllFirebaseData(){},
    showActionMessage(message){success=message;}};
  const event={preventDefault(){},target:{reset(){}}};
  context.event=event;
  await vm.runInNewContext(code+String.fromCharCode(10)+'result=saveStockItemReal(event);',context);
  assert.ok(request,'valid stock edit must call the authenticated backend');
  assert.match(request.url,/\/api\/admin\/stock\/save$/);
  assert.equal(request.options.headers.Authorization,'Bearer firebase-id-token');
  const payload=JSON.parse(request.options.body);
  assert.equal(payload.action,'update');
  assert.equal(payload.identity.value,'ITM-CHAIR');
  assert.equal(payload.expectedItem.qty,10);
  assert.equal(payload.item.qty,12);
  assert.equal(payload.item.itemCode,'9402');
  assert.equal(payload.item.setRent,22);
  assert.equal(payload.item.singleRent,6);
  assert.equal(payload.item.missingCharge,110);
  assert.ok(payload.changedFields.includes('setRent'));
  assert.ok(payload.changedFields.includes('singleRent'));
  assert.ok(payload.changedFields.includes('missingCharge'));
  assert.equal(Object.hasOwn(payload.item,'hsn'),false);
  assert.match(success,/Stock अपडेट सुरक्षित हुआ/);
});

test('stock reservation mutation lock lease outlives the serverless request window', () => {
  const start = backend.indexOf('async function acquireStockReservationLock()');
  const end = backend.indexOf('async function reserveCustomerBookingStock', start);
  assert.ok(start >= 0 && end > start);
  const lock = backend.slice(start, end);
  assert.match(lock, /expiresAt: Date\.now\(\) \+ 180_000/);
  assert.match(backend, /longer than the serverless request window/);
});

test('stock save retries a transient RTDB abort once from a fresh durable snapshot', () => {
  const start = backend.indexOf("app.post('/api/admin/stock/save'");
  const end = backend.indexOf("app.post('/api/admin/stock/delete'", start);
  assert.ok(start >= 0 && end > start, 'stock save route must exist');
  const route = backend.slice(start, end);
  assert.match(route, /for \(let attempt = 0; attempt < 2; attempt\+\+\)/);
  assert.match(route, /const retryDecision = applyStockItemMutation\(latest, parsed\.data\)/);
  assert.match(route, /stock_transaction_retry_exhausted/);
  assert.match(route, /if \(!decision\?\.ok \|\| attempt > 0\) break/);
});

test('admin table row hover is neutralized after all legacy styles', () => {
  const marker=html.lastIndexOf('id="rk-disable-table-row-hover-v2"');
  assert.ok(marker>0,'final hover override must be present after legacy styles');
  const css=html.slice(marker,html.indexOf('</style>',marker));
  assert.match(css,/filter:none!important/);
  assert.match(css,/outline:0!important/);
  assert.match(css,/background-image:none!important/);
});

test('purchase entry rejects fractional quantities before changing purchase or stock ledgers', () => {
  const code=sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  const values={purItemName:'Chair',purItemQty:'1.5',purItemPrice:'100',purSingleRent:'5',purSetRent:'20',purMissingCharge:'100',purDate:'2026-11-26',purSupplier:'Supplier'};
  let writes=0;
  const context={Number,Math,String,Date,document:{getElementById:id=>({value:values[id]})},safeGetStorage:()=>[],safeSetStorage:()=>{writes++;return true;},showActionMessage:()=>{},mergeDuplicateStockRows:rows=>rows};
  vm.runInNewContext(code+'\nresult=savePurchaseEntry({preventDefault(){},target:{reset(){}}});',context);
  assert.equal(writes,0);
});

test('purchase edit rejects fractional quantities before changing purchase or stock ledgers', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  const row={itemName:'Chair',qty:10,price:100};
  const answers=['Chair','2.5','100','Supplier'];
  let writes=0;
  const context={Number,Math,String,prompt:()=>answers.shift(),safeGetStorage:key=>key==='purchaseDatabase'?[row]:[{name:'Chair',qty:10}],safeSetStorage:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(code+'\nresult=editPurchase(0);',context);
  assert.equal(writes,0);
  assert.equal(row.qty,10);
});

test('income and expense edit rejects impossible calendar dates', () => {
  const helperStart=html.indexOf('function isValidCalendarDate(value)');
  const helperEnd=html.indexOf('function calculateRentalDays',helperStart);
  const code=sourceBetween('async function editIncomeExpense(index)', 'async function deleteIncomeExpense');
  const row={date:'2026-02-28',desc:'Rent',type:'Expense',amount:100};
  const answers=['2026-02-30','Rent','Expense','100'];
  let writes=0;
  const context={Date,String,Number,prompt:()=>answers.shift(),safeGetStorage:()=>[row],safeSetStorage:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(html.slice(helperStart,helperEnd)+'\n'+code+'\nresult=editIncomeExpense(0);',context);
  assert.equal(writes,0);
  assert.equal(row.date,'2026-02-28');
});


test('purchase edit applies only the quantity delta to stock for the same item', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  const store={purchaseDatabase:[{itemName:'Chair',qty:5,price:500,supplier:'A'}],realStockDatabase:[{name:'Chair',qty:7}]};
  const answers=['Chair','4','400','A'];
  let writes=0;
  const context={Number,Math,String,Array,Map,Date,prompt:()=>answers.shift(),safeGetStorage:key=>store[key],mergeDuplicateStockRows:rows=>rows,safeSetStorageBatch:entries=>{writes++;entries.forEach(([key,value])=>store[key]=value);return true;},safeSetStorageBatchAndConfirmCloud:async entries=>{writes++;entries.forEach(([key,value])=>store[key]=value);return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(code+'\nresult=editPurchase(0);',context);
  assert.equal(writes,1);
  assert.equal(store.realStockDatabase[0].qty,6);
  assert.equal(store.purchaseDatabase[0].qty,4);
});

test('purchase rename is blocked when old purchased stock has already been used', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  const store={purchaseDatabase:[{itemName:'Chair',qty:5,price:500,supplier:'A'}],realStockDatabase:[{name:'Chair',qty:3}]};
  const answers=['Table','5','500','A'];
  let writes=0;
  const context={Number,Math,String,Array,Map,Date,prompt:()=>answers.shift(),safeGetStorage:key=>store[key],mergeDuplicateStockRows:rows=>rows,safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(code+'\nresult=editPurchase(0);',context);
  assert.equal(writes,0);
  assert.equal(store.purchaseDatabase[0].itemName,'Chair');
  assert.equal(store.realStockDatabase[0].qty,3);
});

test('purchase deletion is blocked if the full purchased quantity is no longer in stock', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  const store={purchaseDatabase:[{itemName:'Chair',qty:5}],realStockDatabase:[{name:'Chair',qty:2}]};
  let writes=0;
  const context={Number,Math,String,Array,Map,Date,confirm:()=>true,safeGetStorage:key=>store[key],mergeDuplicateStockRows:rows=>rows,safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(code+'\nresult=deletePurchase(0);',context);
  assert.equal(writes,0);
  assert.equal(store.purchaseDatabase.length,1);
  assert.equal(store.realStockDatabase[0].qty,2);
});

test('purchase rename validates target stock quantity before adding purchased quantity', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  assert.match(code,/const targetQty=Number\(target\.qty\),combinedQty=targetQty\+nQty/);
  assert.match(code,/!Number\.isSafeInteger\(targetQty\).*!Number\.isSafeInteger\(combinedQty\)/);
});
test('vendor payment submission has a concurrency lock and releases it after persistence', () => {
  const code=sourceBetween('async function recordThirdPartyPayment(event)', 'function getVendorLedgerRate');
  assert.match(code,/__rkVendorPaymentInProgress/);
  assert.match(code,/finally\{globalThis\.__rkVendorPaymentInProgress=false;\}/);
});
test('Master Ledger export includes advances, cash/UPI payments and installments with CSV-safe cells', () => {
  const code=sourceBetween('function exportLedgerToExcel()', 'function buildGstr1TaxInvoiceRows');
  for(const token of ['rkPaymentLedger','partPayments','advanceAmount','csvSafeCell','Master_Ledger.csv']) assert.ok(code.includes(token),token+' missing');
});
test('purchase deletion atomically removes the record and its full available stock quantity', () => {
  const code=sourceBetween('function purchaseHasDispatchReference(', 'async function editIncomeExpense(index)');
  const store={purchaseDatabase:[{itemName:'Chair',qty:5}],realStockDatabase:[{name:'Chair',qty:8}]};
  let writes=0;
  const context={Number,Math,String,Array,Map,Date,confirm:()=>true,safeGetStorage:key=>store[key],mergeDuplicateStockRows:rows=>rows,safeSetStorageBatch:entries=>{writes++;entries.forEach(([key,value])=>store[key]=value);return true;},safeSetStorageBatchAndConfirmCloud:async entries=>{writes++;entries.forEach(([key,value])=>store[key]=value);return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{}};
  vm.runInNewContext(code+'\nresult=deletePurchase(0);',context);
  assert.equal(writes,1);
  assert.equal(store.purchaseDatabase.length,0);
  assert.equal(store.realStockDatabase[0].qty,3);
});


test('daily income entry confirms income and expense totals ignore invalid ledger rows', () => {
  const code=sourceBetween('function calculateIncomeExpenseTotals(rows) {','function loadIncomeExpenseTable()');
  const context={Array,Number,String};
  const result=vm.runInNewContext(code+';calculateIncomeExpenseTotals([{type:"Income",amount:100},{type:"Expense",amount:25},{type:"income",amount:10},{type:"Expense",amount:-5},{type:"Other",amount:500},{type:"Income",amount:"bad"}])',context);
  assert.equal(result.income,110);
  assert.equal(result.expense,25);
  assert.equal(result.net,85);
  assert.equal(result.validRows,3);
  assert.equal(result.ignoredRows,3);
  const save=sourceBetween('function saveDailyExpense(event) {','function renderDashboardLineGraph()');
  assert.match(save,/type==='Income'\?'आमदनी Firebase में सुरक्षित हुई':'खर्च Firebase में सुरक्षित हुआ'/);
});

test('daily income and expense form records the selected ledger type', () => {
  assert.match(html, /id="expenseType" required/);
  assert.match(html, /option value="Income">आमदनी/);
  assert.match(html, /option value="Expense">खर्च/);
  const code = sourceBetween('function saveDailyExpense(event) {', 'function renderDashboardLineGraph()');
  assert.match(code, /const type = document\.getElementById\('expenseType'\)\?\.value \|\| 'Expense'/);
  assert.match(code, /\['Income','Expense'\]\.includes\(type\)/);
  assert.match(code, /type, amount/);
});

test('vendor ledger shows advance credit when vendor payments exceed recorded liability', () => {
  const start = html.indexOf('function loadThirdPartyLedger()');
  const end = html.indexOf('let activeReturnBookingId', start);
  const code = html.slice(start, end);
  assert.match(code, /vendorAdvance=Math\.max\(0,paid-vendorCost\)/);
  assert.match(code, /बाकी देय:/);
  assert.match(code, /वेंडर के पास एडवांस क्रेडिट:/);
  assert.match(html, /const due=Math\.max\(0,vendorCost-paid\),vendorAdvance=Math\.max\(0,paid-vendorCost\)/);
});

test('vendor dispatch decrements only the selected vendor stock and records vendor liability rates', async () => {
  const store={
    softwareBookings:[{id:88,status:'Confirmed',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Chair',qty:3,rentPrice:100,source:'third-party',partyName:'Vendor A',vendorRentRate:10,vendorMissingCost:25}],dispatchEntries:[]}],
    realStockDatabase:[],
    thirdPartyDatabase:[{partyName:'Vendor A',item:'Chair',qty:5,costPrice:10,chargePrice:100,missingCharge:30}]
  };
  const answers=['2026-11-02','','3'];
  const context={
    Math,Number,String,Array,Date,JSON,
    isValidCalendarDate:value=>{const p=String(value||'').split('-').map(Number);if(p.length!==3)return false;const [y,m,d]=p,dt=new Date(y,m-1,d);return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d;},
    prompt:()=>answers.shift(),
    safeGetStorage:key=>store[key],
    safeSetStorage:(key,value)=>{store[key]=value;return true;},
    localStorage:mockStorageForBatch(store),syncToCloud:()=>{},console,
    showActionMessage:()=>{},loadAllFirebaseData:()=>{},sendWhatsAppMessage:()=>{},syncCustomerBookingWorkflow:()=>{}
  };
  const code=sourceBetween('async function completeDispatch(id)','function printDispatchSlip');
  vm.runInNewContext(storageBatchSource()+'\n'+code+'\nresult=completeDispatch(88);',context);
  await context.result;
  assert.equal(store.thirdPartyDatabase[0].qty,2);
  assert.equal(store.realStockDatabase.length,0);
  assert.equal(store.softwareBookings[0].dispatchEntries[0].source,'third-party');
  assert.equal(store.softwareBookings[0].dispatchEntries[0].partyName,'Vendor A');
  assert.equal(store.softwareBookings[0].dispatchEntries[0].vendorRentRate,10);
  assert.equal(store.softwareBookings[0].dispatchEntries[0].vendorMissingCost,25);
});

test('missing item recovery restores stock and reduces missing liability exactly once', async () => {
  const store={
    missingItemsDatabase:[{id:'b-0',bookingId:88,itemIndex:0,item:'Chair',source:'third-party',partyName:'Vendor A',qty:3,resolved:false}],
    softwareBookings:[{id:88,status:'Returned',items:[{name:'Chair',qty:5,returnedQty:2,missingQty:3,source:'third-party',partyName:'Vendor A'}],returnEntries:[]}],
    realStockDatabase:[],thirdPartyDatabase:[{partyName:'Vendor A',item:'Chair',qty:1}]
  };
  const messages=[];
  const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '2',safeGetStorage:key=>store[key],safeSetStorageBatch:entries=>{for(const [key,value] of entries)store[key]=value;return true;},safeSetStorageBatchAndConfirmCloud:async entries=>{for(const [key,value] of entries)store[key]=value;return true;},loadAllFirebaseData:()=>{},renderMissingItems:()=>{},showActionMessage:(m)=>messages.push(m)};
  const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  vm.runInNewContext(storageBatchSource()+'\n'+code+'\nresult=resolveMissingItem("b-0");',context);
  await context.result;
  assert.equal(store.thirdPartyDatabase[0].qty,3);
  assert.equal(store.softwareBookings[0].items[0].returnedQty,4);
  assert.equal(store.softwareBookings[0].items[0].missingQty,1);
  assert.equal(store.missingItemsDatabase[0].qty,1);
  assert.equal(store.missingItemsDatabase[0].resolved,false);
  assert.equal(store.softwareBookings[0].returnEntries[0].mode,'MISSING_RECOVERY');
});
test('missing recovery uses the exact item index and records the real recovery date for rental accounting', async () => {
  const store={
    missingItemsDatabase:[{id:'m-1',bookingId:92,itemIndex:1,item:'Chair',source:'admin',qty:2,resolved:false}],
    softwareBookings:[{id:92,source:'admin',items:[
      {name:'Chair',qty:2,returnedQty:2,missingQty:0,source:'admin'},
      {name:'Chair',qty:2,returnedQty:0,missingQty:2,source:'admin'}
    ],returnEntries:[]}],
    realStockDatabase:[{name:'Chair',qty:5}],thirdPartyDatabase:[]
  };
  const input={value:'1'};
  const context={
    Math,Number,String,Array,Date,JSON,console,activeReturnBookingId:92,
    document:{getElementById:id=>id==='recoverMissingQty_0'?input:{value:'92'}},
    safeGetStorage:key=>store[key],
    safeSetStorageBatch:entries=>{for(const [key,value] of entries)store[key]=value;return true;},
    loadAllFirebaseData:()=>{},loadReturnBookingForCounting:()=>{},showActionMessage:()=>{}
  };
  const code=sourceBetween('async function recoverMissingItem(', 'async function completeManualReturnProcess');
  assert.match(code,/const itemIndex=hasItemIndex\?Number\(m\.itemIndex\):matches\[0\]\.index/);
  assert.match(code,/String\(it\.name\)!==String\(m\.item\)/);
  assert.match(code,/m\.recoveryEntries\.push\(\{qty,date:recoveryDate,quality,createdAt:recoveredAt\}\)/);
  assert.match(code,/itemName:it\.name,source:it\.source==='third-party'\?'third-party':'admin',partyName:it\.partyName\|\|''/);
  assert.match(code,/mode:'MISSING_RECOVERY',items:\[\{itemIndex,itemName:it\.name,source:it\.source==='third-party'\?'third-party':'admin',partyName:it\.partyName\|\|'',qty,quality\}\]/);
  assert.match(code,/if\(quality==='Good'\)row\.qty=currentStockQty\+qty/);
  assert.match(code,/syncCustomerBookingWorkflow\(b,false\)/);
});

test('legacy missing recovery refuses ambiguous duplicate item identities', async () => {
  const store={missingItemsDatabase:[{id:'old',bookingId:90,item:'Chair',source:'admin',qty:1}],softwareBookings:[{id:90,items:[{name:'Chair',qty:1,returnedQty:0,missingQty:1,source:'admin'},{name:'Chair',qty:1,returnedQty:0,missingQty:1,source:'admin'}]}],realStockDatabase:[{name:'Chair',qty:0}],thirdPartyDatabase:[]};
  let writes=0;const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '1',safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},safeSetStorageBatchAndConfirmCloud:async()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},renderMissingItems:()=>{}};
  const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  vm.runInNewContext(code+'\nresult=resolveMissingItem("old");',context);
  await context.result;
  assert.equal(writes,0);assert.equal(store.realStockDatabase[0].qty,0);
});
test('missing recovery rejects a stale item index that points to a different item', async () => {
  const store={missingItemsDatabase:[{id:'stale',bookingId:91,itemIndex:0,item:'Chair',source:'admin',qty:1}],softwareBookings:[{id:91,items:[{name:'Table',qty:1,returnedQty:0,missingQty:0,source:'admin'}]}],realStockDatabase:[{name:'Chair',qty:0}],thirdPartyDatabase:[]};
  let writes=0;const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '1',safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},safeSetStorageBatchAndConfirmCloud:async()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},renderMissingItems:()=>{}};
  const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  vm.runInNewContext(code+'\nresult=resolveMissingItem("stale");',context);
  await context.result;
  assert.equal(writes,0);assert.equal(store.realStockDatabase[0].qty,0);
});
test('customer portal missing recovery rolls local stock and ledgers back when cloud sync fails', async () => {
  const store={missingItemsDatabase:[{id:'b-0',bookingId:88,itemIndex:0,item:'Chair',source:'admin',qty:1,resolved:false}],softwareBookings:[{id:88,source:'customer-portal',items:[{name:'Chair',qty:2,returnedQty:1,missingQty:1,source:'admin'}]}],realStockDatabase:[{name:'Chair',qty:4}],thirdPartyDatabase:[]};
  let reloads=0;const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '1',safeGetStorage:key=>store[key],localStorage:mockStorageForBatch(store),safeSetStorage:(key,value)=>{localStorage.setItem(key,JSON.stringify(value));return true;},safeSetStorageBatch:entries=>{for(const [key,value] of entries)store[key]=value;return true;},safeSetStorageBatchAndConfirmCloud:async entries=>{for(const [key,value] of entries)store[key]=value;return true;},syncCustomerBookingWorkflow:async()=>false,loadAllFirebaseData:()=>{reloads++},renderMissingItems:()=>{},showActionMessage:()=>{}};
  const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  vm.runInNewContext(code+'\nresult=resolveMissingItem("b-0");',context);
  await context.result;
  assert.equal(store.realStockDatabase[0].qty,4);
  assert.equal(store.softwareBookings[0].items[0].returnedQty,1);
  assert.equal(store.softwareBookings[0].items[0].missingQty,1);
  assert.equal(store.missingItemsDatabase[0].qty,1);
  assert.equal(reloads,1);
});
test('missing item recovery refuses to write if the source stock row is missing', async () => {
  const store={missingItemsDatabase:[{id:'b-0',bookingId:88,itemIndex:0,item:'Chair',source:'admin',qty:1}],softwareBookings:[{id:88,items:[{name:'Chair',qty:2,returnedQty:1,missingQty:1,source:'admin'}]}],realStockDatabase:[],thirdPartyDatabase:[]};
  let writes=0;const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '1',safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},loadAllFirebaseData:()=>{},renderMissingItems:()=>{},showActionMessage:()=>{}};
  const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  vm.runInNewContext(storageBatchSource()+'\n'+code+'\nresult=resolveMissingItem("b-0");',context);
  await context.result;
  assert.equal(writes,0);assert.equal(store.missingItemsDatabase[0].resolved,undefined);
});
test('vendor partial return adds only received quantity back to the matching vendor stock', async () => {
  const bookings=[{id:89,status:'Dispatched',date:'2026-11-01',returnDate:'2026-11-05',lastDispatchDate:'2026-11-01',
    items:[{name:'Light',qty:5,returnedQty:0,source:'third-party',partyName:'Vendor B'}],
    dispatchEntries:[{itemIndex:0,itemName:'Light',qty:5,date:'2026-11-01',source:'third-party',partyName:'Vendor B',vendorRentRate:12}]}];
  const store={softwareBookings:bookings,missingItemsDatabase:[],realStockDatabase:[],thirdPartyDatabase:[{partyName:'Vendor B',item:'Light',qty:0}]};
  const input={dataset:{returnIndex:'0'},value:'2'},section={style:{display:'block'}};
  const document={querySelectorAll:()=>[input],getElementById:id=>id==='returnManualCountingSection'?section:null};
  const answers=['2026-11-03','PARTIAL'];
  const context={activeReturnBookingId:89,Math,Number,String,Array,Date,
    isValidCalendarDate:value=>{const p=String(value||'').split('-').map(Number);if(p.length!==3)return false;const [y,m,d]=p,dt=new Date(y,m-1,d);return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d;},
    prompt:()=>answers.shift(),document,safeGetStorage:key=>store[key],safeSetStorage:(key,value)=>{store[key]=value;return true;},
    localStorage:mockStorageForBatch(store),syncToCloud:()=>{},console,showActionMessage:()=>{},loadAllFirebaseData:()=>{},renderMissingItems:()=>{}};
  const code=sourceBetween('async function completeManualReturnProcess()','        window.onload = function()');
  vm.runInNewContext(storageBatchSource()+'\n'+code+'\nresult=completeManualReturnProcess();',context);
  await context.result;
  assert.equal(store.thirdPartyDatabase[0].qty,2);
  assert.equal(store.realStockDatabase.length,0);
  assert.equal(store.softwareBookings[0].items[0].returnedQty,2);
  assert.equal(store.softwareBookings[0].items[0].missingQty||0,0);
  assert.equal(store.softwareBookings[0].status,'Partially Returned');
});

test('purchase entry rejects invalid quantities and amounts before writing', () => {
  const code=sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  for(const [field,values] of Object.entries({purItemQty:['1.5','0','-2','abc',''],purItemPrice:['','-1','abc'],purSingleRent:['-1','abc'],purSetRent:['-1','abc'],purMissingCharge:['-1','abc']})) {
    for(const value of values) {
      let writes=0,reset=false;
      const fields={purItemName:'Chair',purItemQty:'3',purItemPrice:'100',purSingleRent:'10',purSetRent:'20',purMissingCharge:'50',purDate:'2026-11-26',purSupplier:'Vendor'};
      fields[field]=value;
      const context={Number,Math,String,Array,Date,document:{getElementById:id=>({value:fields[id]})},safeGetStorage:()=>[],safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},event:null};
      const event={preventDefault(){},target:{reset(){reset=true;}}};context.event=event;
      vm.runInNewContext(code+'\nresult=savePurchaseEntry(event);',context);
      assert.equal(writes,0,field+' must reject '+value);assert.equal(reset,false);
    }
  }
});
test('purchase and stock are persisted through one rollback-capable batch', () => {
  const code=sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  assert.ok(code.includes("await safeSetStorageBatchAndConfirmCloud([['purchaseDatabase',pur],['realStockDatabase',nextStock]])"));
});

test('purchase entry ignores a second submit while the first save is pending', async () => {
  const code=sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  let reads=0;
  const context={globalThis:{__rkPurchaseSavePromise:Promise.resolve()},document:{getElementById(){reads++;return {value:'x'};}},Number,String,Math,Array,Date,Promise};
  const event={preventDefault(){},target:{reset(){}}};context.event=event;
  vm.runInNewContext(code+'\nresult=savePurchaseEntry(event);',context);
  await context.result;
  assert.equal(reads,0,'a duplicate submit must not read or mutate purchase/stock data');
});

test('new purchase entries receive a unique non-timestamp-only identifier', async () => {
  const code=sourceBetween('async function savePurchaseEntry(event)', 'function loadPurchaseTable()');
  const store={purchaseDatabase:[],realStockDatabase:[]};
  const fields={purItemName:'Chair',purItemQty:'3',purItemPrice:'100',purSingleRent:'10',purSetRent:'20',purMissingCharge:'50',purDate:'2026-12-08',purSupplier:'Vendor'};
  const form={querySelector(){return null;},reset(){}};
  const context={
    Number,String,Math,Array,Date,Promise,
    document:{getElementById:id=>({value:fields[id]??''})},
    safeGetStorage:key=>store[key]||[],
    mergeDuplicateStockRows:rows=>rows,
    safeSetStorageBatchAndConfirmCloud:async entries=>{entries.forEach(([key,value])=>{store[key]=value;});return true;},
    loadAllFirebaseData(){},showActionMessage(){}
  };
  const event={preventDefault(){},currentTarget:form,target:form};context.event=event;
  vm.runInNewContext(code+'\nresult=savePurchaseEntry(event);',context);
  await context.result;
  assert.match(String(store.purchaseDatabase[0].id),/^PUR-/);
  assert.notEqual(typeof store.purchaseDatabase[0].id,'number');
});
test('daily expense edit and delete stop when storage persistence fails', () => {
  const code=sourceBetween('async function editIncomeExpense(index)', 'function loadCustomerList()');
  assert.equal((code.match(/if\(!await safeSetStorageBatchAndConfirmCloud\(\[\['incomeExpenseDatabase',rows\]\]\)\)return/g)||[]).length,2);
});


test('barcode camera stops a stream that resolves after the user closes the scanner', async () => {
  const code=sourceBetween('async function startBarcodeCameraScan(targetInputId)', 'async function runOcrScan(event)');
  let resolveCamera,stopped=0;
  const permission=new Promise(resolve=>{resolveCamera=resolve;});
  const modal={style:{display:'none'}};
  const video={srcObject:null,readyState:0,play:async()=>{}};
  class MockBarcodeDetector { static async getSupportedFormats(){return ['code_128'];} constructor(){this.detect=async()=>[];} }
  const context={
    navigator:{mediaDevices:{getUserMedia:()=>permission}},
    window:{BarcodeDetector:MockBarcodeDetector},
    BarcodeDetector:MockBarcodeDetector,
    document:{getElementById:id=>id==='barcodeCameraModal'?modal:id==='barcodeCameraVideo'?video:null},
    barcodeCameraStream:null,barcodeCameraFrame:0,barcodeCameraActive:false,barcodeCameraTargetId:null,barcodeDetectorInstance:null,
    showActionMessage:()=>{},requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},String,Array,Promise,Error,console
  };
  vm.runInNewContext(code+'\nresult=startBarcodeCameraScan("dispatchSearchId");',context);
  const starting=context.result;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(context.barcodeCameraActive,true);
  context.stopBarcodeCameraScan();
  resolveCamera({getTracks:()=>[{stop(){stopped++;}}]});
  await starting;
  assert.equal(stopped,1);
  assert.equal(context.barcodeCameraActive,false);
  assert.equal(context.barcodeCameraStream,null);
  assert.equal(video.srcObject,null);
  assert.equal(modal.style.display,'none');
});


test('business document print keeps the print target visible until afterprint cleanup', () => {
  const code=sourceBetween('function printBusinessDocument()', 'window.onload = function()');
  assert.ok(code.includes('printWithStampImages()'));
  assert.ok(!code.includes('window.print()'));
  assert.ok(!code.includes("area.style.display='none'"));
  const clone={classList:{add(){}},querySelectorAll:()=>[],cloneNode:()=>clone};
  const preview={innerHTML:'<p>Quotation</p>',firstElementChild:{cloneNode:()=>clone}};
  const area={dataset:{},style:{display:'none'},replaceChildren(node){this.printNode=node;}};
  let printCalls=0;
  const context={document:{getElementById:id=>id==='businessDocumentPreview'?preview:id==='printableSlipArea'?area:null},printWithStampImages:()=>{printCalls++;},showActionMessage:()=>{}};
  vm.runInNewContext(code+'\nresult=printBusinessDocument();',context);
  assert.equal(printCalls,1);
  assert.equal(area.dataset.printRestore,'document');
  assert.equal(area.dataset.documentType,'quotation');
  assert.equal(area.style.display,'block');
  assert.equal(area.printNode,clone);
});

test('business card printing waits for images and cleans the shared print target after afterprint', () => {
  const card=sourceBetween('async function printBusinessCard()', 'function businessDocumentTotals()');
  assert.ok(card.includes("area.dataset.printRestore='card'"));
  assert.ok(card.includes('await printWithStampImages()'));
  assert.ok(!card.includes("area.style.display='none'"));
  assert.ok(html.includes("['invoice','return','dispatch','document','card'].includes(area.dataset.printRestore)"));
});


test('Firebase Realtime Database rules fail closed and allow only explicitly allowlisted admin UIDs', () => {
  const rules=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'..','database.rules.json'),'utf8')).rules;
  assert.equal(rules['.read'],false);
  assert.equal(rules['.write'],false);
  assert.equal(rules.tent_erp_data['.read'],rules.tent_erp_data['.write']);
  assert.ok(rules.tent_erp_data['.read'].includes('auth != null'));
  assert.ok(rules.tent_erp_data['.read'].includes("root.child('erp_admins').child(auth.uid).val() === true"));
  assert.equal(rules.erp_admins['$uid']['.read'],'auth != null && auth.uid === $uid');
  assert.equal(rules.erp_admins['$uid']['.write'],false);
});


test('all inline JavaScript in the deployable HTML parses successfully', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const executable = scripts.filter(([, attrs]) => {
    if (/\bsrc\s*=/.test(attrs)) return false;
    const type = (attrs.match(/\btype\s*=\s*["']([^"']+)["']/i) || [,''])[1].toLowerCase();
    return !type || ['text/javascript','application/javascript','module'].includes(type);
  });
  assert.ok(executable.length > 0, 'expected inline application scripts');
  for (const [index, match] of executable.entries()) {
    assert.doesNotThrow(() => new vm.Script(match[2], { filename: 'inline-script-' + index }), 'inline script ' + index + ' must parse');
  }
});


test('royal print theme is synchronized and covers customer-facing business documents', () => {
  const path = require('node:path');
  const cssFiles = [
    path.join(__dirname, '..', 'rk-reference-theme.css'),
    path.join(__dirname, '..', 'public', 'rk-reference-theme.css'),
    path.join(__dirname, '..', 'backend', 'public', 'rk-reference-theme.css')
  ];
  const styles = cssFiles.map(file => fs.readFileSync(file, 'utf8'));
  assert.equal(styles[0], styles[1]);
  assert.equal(styles[0], styles[2]);
  assert.match(styles[0], /Royal white-paper print system/);
  assert.match(styles[0], /#printableSlipArea \.rk-slip th/);
  assert.match(styles[0], /#printableSlipArea \.rk-slip td/);
  const dispatch = sourceBetween('function printDispatchSlip(id)', 'function printReturnSlip');
  assert.doesNotMatch(dispatch, /remark/i, 'Dispatch Slip must not contain a Remark field');
  assert.ok(html.includes('<th>मिसिंग मात्रा</th>'), 'Return Slip must retain the Missing Quantity column');
});


test('Royal admin dashboard KPIs are read-only, data-backed and quick actions reuse existing tabs', () => {
  for (const id of ['rkKpiBookings','rkKpiPending','rkKpiDispatch','rkKpiReturns','rkKpiStock','rkKpiVendor']) {
    assert.ok(html.includes('id="' + id + '"'));
  }
  const metrics=sourceBetween('function renderRoyalDashboardMetrics()', 'function renderDashboardLineGraph()');
  assert.match(metrics,/safeGetStorage\('softwareBookings'/);
  assert.match(metrics,/safeGetStorage\('realStockDatabase'/);
  assert.match(metrics,/safeGetStorage\('thirdPartyDatabase'/);
  assert.doesNotMatch(metrics,/safeSetStorage|safeSetStorageBatch|\.set\(/);
  assert.ok(html.includes("window.rkQuickNav=function(tabId)"));
  assert.ok(html.includes("switchTab(tabId,menu||null)"));
  assert.ok(html.includes("if(tabId==='dashboard' && typeof renderRoyalDashboardMetrics==='function')"));
  const path=require('node:path');
  const css=fs.readFileSync(path.join(__dirname,'..','rk-reference-theme.css'),'utf8');
  assert.match(css,/\.rk-admin-kpi-grid/);
  assert.match(css,/\.rk-admin-quick-actions/);
});


test('exactly five ZIP reference themes are selectable and persist across reloads', () => {
  for (const name of ['ref1','ref2','ref3','ref4','ref5']) {
    assert.ok(html.includes('data-rk-theme="'+name+'"'), 'Missing ZIP reference theme: '+name);
  }
  assert.equal((html.match(/data-rk-theme="ref[1-5]"/g)||[]).length,5);
  assert.match(html,/const themes=\['ref1','ref2','ref3','ref4','ref5'\]/);
  assert.match(html,/localStorage\.setItem\('rkDesignPreset',selected\)/);
  assert.match(html,/localStorage\.getItem\('rkDesignPreset'\)/);
  assert.match(html,/window\.applyRkDesign=\(name\)=>apply\(name,true\)/);
  const css=fs.readFileSync(require('node:path').join(__dirname,'..','rk-reference-theme.css'),'utf8');
  // The theme manager remains visible on screen; hiding it for print is intentional.
  assert.match(css,/.rk-design-manager\{display:flex!important/);
  assert.match(css,/html\.rk-ref1/);
  assert.match(css,/html\.rk-ref5/);
  assert.match(css,/#customerFirstPortal \.rk-customer-form/);
  assert.match(css,/#customerFirstPortal \.rk-booking-tracker/);
});



test('quantity-based item rent uses Single Rent for 1-2 pieces and Set/Bulk Rent for 3+ pieces', () => {
  assert.match(html,/function getItemRentRate\(stock, quantity\)/);
  assert.match(html,/qty>=3 && bulk>0 \? bulk : \(single>0 \? single : bulk\)/);
  assert.match(html,/getItemRentRate\(stock,combinedQty\)/);
  assert.match(backend,/qty>=3&&setRent>0\?setRent:\(singleRent>0\?singleRent:setRent\)/);
  assert.match(html,/rateMode:qty>=3\?'set':'single'/);
  assert.match(html,/getItemRentRate\(row,qty\)/);
  assert.match(html,/getItemRentRate\(row,items\[itemIndex\]\.qty\)/);
});


test('vendor ledger separates customer rent, vendor rent cost, missing liability, and payments', () => {
  const code=sourceBetween('function getVendorLedgerRate(', 'let activeReturnBookingId');
  const entry={itemIndex:0,itemName:'Chair',qty:3,date:'2026-11-01',unitRent:40,vendorRentRate:20,source:'third-party',partyName:'Vendor A'};
  const booking={id:7,date:'2026-11-01',items:[{name:'Chair',qty:3,missingQty:2,vendorMissingCost:25,source:'third-party',partyName:'Vendor A'}],dispatchEntries:[entry]};
  const elements={partyWiseTablesContainer:{innerHTML:''},thirdPartyPaymentBody:{innerHTML:''},tpPaymentParty:{value:''}};
  const context={
    safeGetStorage:key=>({
      thirdPartyDatabase:[{partyName:'Vendor A',item:'Chair',qty:4,purchasedQty:6,costPrice:20,chargePrice:40}],
      thirdPartyPayments:[{id:'p1',partyName:'Vendor A',amount:30,date:'2026-11-03',method:'Cash'}],
      softwareBookings:[booking]
    })[key]||[],
    getDispatchEntryRentalSlices:()=>[{entry,qty:3,endDate:'2026-11-03'}],
    calculateRentalDays:()=>2,escapeHtml:String,
    document:{getElementById:id=>elements[id]||null,querySelectorAll:()=>[]},
    Number,String,Math,Array,Set,Date
  };
  vm.runInNewContext(code+'\nloadThirdPartyLedger()',context);
  const html=elements.partyWiseTablesContainer.innerHTML;
  assert.ok(elements.thirdPartyPaymentBody.innerHTML.includes('Cash'),'vendor payment history should render separately');
  for(const amount of ['₹120.00','₹50.00','₹170.00','₹240.00','₹70.00','₹30.00','₹140.00']) {
    assert.ok(html.includes(amount),'vendor ledger should display '+amount);
  }
});

test('customer booking tracker looks up status through the mobile-verified public backend endpoint', () => {
  for (const id of ['rkTrackBookingId','rkTrackMobile','rkBookingTrackResult']) {
    assert.ok(html.includes('id="'+id+'"'));
  }
  const tracker=sourceBetween('async function lookupCustomerBookingStatus()', 'async function saveCustomerBooking(event)');
  assert.match(tracker,/async function lookupCustomerBookingStatus\(\)\s*\{\s*const id=/);
  assert.match(tracker,/\n\s*const mobile=/);
  assert.match(tracker,/api\/customer\/bookings\//);
  assert.match(tracker,/status\?mobile=/);
  assert.match(tracker,/escapeHtml\(b\.bookingNo\|\|b\.id\)/);
  assert.match(tracker,/escapeHtml\(item\.name/);
  assert.match(tracker,/escapeHtml\(advanceLabel\)/);
  assert.match(tracker,/cache:'no-store'/);
  assert.match(tracker,/b\.dispatchEntryCount/);
  assert.match(tracker,/b\.returnEntryCount/);
  assert.match(fs.readFileSync(require('node:path').join(__dirname,'..','rk-reference-theme.css'),'utf8'),/rk-booking-tracker/);
});


test('customer cart combines repeated item additions before choosing single or bulk rent', () => {
  const start=html.indexOf('function getItemRentRate(stock, quantity)');
  const rateEnd=html.indexOf('function addSelectedItemToCart()',start);
  const cartStart=rateEnd;
  const cartEnd=html.indexOf('function renderCustomerCart()',cartStart);
  assert.ok(start>=0&&rateEnd>start&&cartEnd>cartStart);
  const helper=html.slice(start,rateEnd);
  const fn=html.slice(cartStart,cartEnd);
  const stock={name:'Chair',qty:20,singleRent:10,setRent:7,missingCharge:50};
  const cart=[{name:'Chair',qty:1,rentPrice:10,rateMode:'single',source:'admin'}];
  const qtyInput={value:'2'};
  const select={value:'Chair'};
  const context={
    Math,Number,String,Array,
    publicCustomerStockCatalog:[stock],customerCart:cart,
    document:{getElementById:id=>id==='portalStockSelect'?select:id==='portalItemQty'?qtyInput:null},
    showActionMessage:()=>{},renderCustomerCart:()=>{}
  };
  vm.runInNewContext(helper+'\n'+fn+'\naddSelectedItemToCart();',context);
  assert.equal(cart.length,1);
  assert.equal(cart[0].qty,3);
  assert.equal(cart[0].rentPrice,7);
  assert.equal(cart[0].rateMode,'set');
  assert.equal(qtyInput.value,'');
});



test('missing recovery validates the outstanding balance and updates stock plus the rent timeline atomically', () => {
  const code = sourceBetween('async function recoverMissingItem(', 'async function completeManualReturnProcess()');
  assert.match(code, /qty<1\|\|qty>remaining/);
  assert.match(code, /String\(it\.name\)!==String\(m\.item\)/);
  assert.match(code, /it\.missingQty=Math\.max\(0,\(Number\(it\.missingQty\)\|\|0\)-qty\)/);
  assert.match(code, /it\.returnedQty=\(Number\(it\.returnedQty\)\|\|0\)\+qty/);
  assert.match(code, /m\.recoveryEntries\.push\(\{qty,date:recoveryDate/);
  assert.match(code,/mode:'MISSING_RECOVERY',items:\[\{itemIndex,itemName:it\.name,source:it\.source==='third-party'\?'third-party':'admin',partyName:it\.partyName\|\|'',qty,quality\}\]/);
  assert.match(code, /if\(quality==='Good'\)row\.qty=currentStockQty\+qty/);
  assert.match(code, /persistInventoryBatch\(\[\['softwareBookings',bookings\],\['missingItemsDatabase',missing\],\[stockKey,stock\]\]\)/);
});



test('dispatch refuses fractional existing stock without saving', async () => {
  const store={softwareBookings:[{id:401,status:'Confirmed',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Chair',qty:1,rentPrice:100,source:'admin'}],dispatchEntries:[]}],realStockDatabase:[{name:'Chair',qty:1.5}],thirdPartyDatabase:[]};
  let writes=0;
  const context={Math,Number,String,Array,Date,JSON,prompt:message=>String(message).includes('नंबर चुनें')?'':'1',isValidCalendarDate:()=>true,safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},sendWhatsAppMessage:()=>{},syncCustomerBookingWorkflow:()=>{}};
  const code=sourceBetween('async function completeDispatch(id)','function printDispatchSlip');
  vm.runInNewContext(code+'\nresult=completeDispatch(401);',context);await context.result;
  assert.equal(writes,0);assert.equal(store.softwareBookings[0].dispatchEntries.length,0);assert.equal(store.realStockDatabase[0].qty,1.5);
});

test('return refuses fractional existing stock without saving booking quantities', async () => {
  const store={softwareBookings:[{id:402,status:'Dispatched',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Chair',qty:2,returnedQty:0,source:'admin'}],dispatchEntries:[{itemIndex:0,qty:2,date:'2026-11-01'}]}],missingItemsDatabase:[],realStockDatabase:[{name:'Chair',qty:1.5}],thirdPartyDatabase:[]};
  const input={dataset:{returnIndex:'0'},value:'1'};let writes=0;
  const context={activeReturnBookingId:402,Math,Number,String,Array,Date,JSON,prompt:(()=>{const a=['2026-11-03','PARTIAL'];return()=>a.shift();})(),document:{querySelectorAll:()=>[input],getElementById:()=>({style:{display:'block'}})},isValidCalendarDate:()=>true,safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},safeSetStorageBatchAndConfirmCloud:async()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},renderMissingItems:()=>{}};
  const code=sourceBetween('async function completeManualReturnProcess()','        let currentDocumentItems = []');
  vm.runInNewContext(code+'\nresult=completeManualReturnProcess();',context);await context.result;
  assert.equal(writes,0);assert.equal(store.softwareBookings[0].items[0].returnedQty,0);assert.equal(store.realStockDatabase[0].qty,1.5);
});

test('missing recovery refuses fractional existing stock without changing the missing ledger', async () => {
  const store={softwareBookings:[{id:403,items:[{name:'Chair',qty:2,returnedQty:0,missingQty:1,source:'admin'}]}],missingItemsDatabase:[{id:'m1',bookingId:403,item:'Chair',qty:1,source:'admin'}],realStockDatabase:[{name:'Chair',qty:1.5}],thirdPartyDatabase:[]};
  const context={activeReturnBookingId:403,Math,Number,String,Array,Date,JSON,document:{getElementById:()=>({value:'1'})},safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{throw new Error('must not save');},showActionMessage:()=>{}};
  const code=sourceBetween('async function recoverMissingItem(','async function completeManualReturnProcess()');
  vm.runInNewContext(code+'\nresult=recoverMissingItem("m1",0);',context);await context.result;
  assert.equal(store.missingItemsDatabase[0].qty,1);assert.equal(store.realStockDatabase[0].qty,1.5);
});

test('return and missing recovery reject blank or malformed legacy stock quantities', async () => {
  for(const invalid of ['', 'bad', null]) {
    const store={softwareBookings:[{id:410,status:'Dispatched',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Chair',qty:2,returnedQty:0,source:'admin',missingQty:1}],dispatchEntries:[{itemIndex:0,qty:2,date:'2026-11-01'}]}],missingItemsDatabase:[{id:'m2',bookingId:410,item:'Chair',qty:1,source:'admin'}],realStockDatabase:[{name:'Chair',qty:invalid}],thirdPartyDatabase:[]};
    const input={dataset:{returnIndex:'0'},value:'1'};let writes=0;
    const returnContext={activeReturnBookingId:410,Math,Number,String,Array,Date,JSON,prompt:(()=>{const a=['2026-11-03','PARTIAL'];return()=>a.shift();})(),document:{querySelectorAll:()=>[input],getElementById:()=>({style:{display:'block'}})},isValidCalendarDate:()=>true,safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},safeSetStorageBatchAndConfirmCloud:async()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},renderMissingItems:()=>{}};
    const returnCode=sourceBetween('async function completeManualReturnProcess()','        window.onload = function()');
    vm.runInNewContext(returnCode+'\nresult=completeManualReturnProcess();',returnContext);await returnContext.result;
    assert.equal(writes,0,'return must reject '+String(invalid));
    assert.equal(store.softwareBookings[0].items[0].returnedQty,0);
    const recoverContext={activeReturnBookingId:410,Math,Number,String,Array,Date,JSON,document:{getElementById:()=>({value:'1'})},safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{}};
    const recoverCode=sourceBetween('async function recoverMissingItem(','async function completeManualReturnProcess()');
    vm.runInNewContext(recoverCode+'\nresult=recoverMissingItem("m2",0);',recoverContext);await recoverContext.result;
    assert.equal(writes,0,'missing recovery must reject '+String(invalid));
    assert.equal(store.missingItemsDatabase[0].qty,1);
  }
});

test('dispatch aggregates duplicate booking item rows before checking shared stock', async () => {
  const store={softwareBookings:[{id:404,status:'Confirmed',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Chair',qty:4,rentPrice:100,source:'admin'},{name:'Chair',qty:4,rentPrice:100,source:'admin'}],dispatchEntries:[]}],realStockDatabase:[{name:'Chair',qty:5}],thirdPartyDatabase:[]};
  let writes=0;const answers=['2026-11-02','','4','4'];
  const context={Math,Number,String,Array,Date,JSON,prompt:()=>answers.shift(),isValidCalendarDate:()=>true,safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},sendWhatsAppMessage:()=>{},syncCustomerBookingWorkflow:()=>{}};
  const code=sourceBetween('async function completeDispatch(id)','function printDispatchSlip');
  vm.runInNewContext(code+'\nresult=completeDispatch(404);',context);await context.result;
  assert.equal(writes,0);assert.equal(store.realStockDatabase[0].qty,5);assert.equal(store.softwareBookings[0].dispatchEntries.length,0);
});

test('dispatch aggregates duplicate vendor booking rows against the same vendor stock', async () => {
  const store={softwareBookings:[{id:405,status:'Confirmed',date:'2026-11-01',returnDate:'2026-11-05',items:[{name:'Light',qty:3,rentPrice:100,source:'third-party',partyName:'Vendor A'},{name:'Light',qty:3,rentPrice:100,source:'third-party',partyName:'Vendor A'}],dispatchEntries:[]}],realStockDatabase:[],thirdPartyDatabase:[{partyName:'Vendor A',item:'Light',qty:4}]};
  let writes=0;const answers=['2026-11-02','','3','3'];
  const context={Math,Number,String,Array,Date,JSON,prompt:()=>answers.shift(),isValidCalendarDate:()=>true,safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},showActionMessage:()=>{},loadAllFirebaseData:()=>{},sendWhatsAppMessage:()=>{},syncCustomerBookingWorkflow:()=>{}};
  const code=sourceBetween('async function completeDispatch(id)','function printDispatchSlip');
  vm.runInNewContext(code+'\nresult=completeDispatch(405);',context);await context.result;
  assert.equal(writes,0);assert.equal(store.thirdPartyDatabase[0].qty,4);assert.equal(store.softwareBookings[0].dispatchEntries.length,0);
});

test('legacy missing recovery refuses fractional or malformed source stock without changing ledgers', async () => {
  for (const invalid of [1.5, '', 'bad', null]) {
    const store={missingItemsDatabase:[{id:'legacy-'+String(invalid),bookingId:501,itemIndex:0,item:'Chair',source:'admin',qty:1,resolved:false}],softwareBookings:[{id:501,items:[{name:'Chair',qty:2,returnedQty:1,missingQty:1,source:'admin'}],returnEntries:[]}],realStockDatabase:[{name:'Chair',qty:invalid}],thirdPartyDatabase:[]};
    let writes=0;
    const context={Math,Number,String,Array,Date,JSON,console,prompt:()=> '1',safeGetStorage:key=>store[key],safeSetStorageBatch:()=>{writes++;return true;},loadAllFirebaseData:()=>{},renderMissingItems:()=>{},showActionMessage:()=>{}};
    const code=sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
    vm.runInNewContext(storageBatchSource()+'\n'+code+'\nresult=resolveMissingItem("legacy-'+String(invalid)+'");',context);
    await context.result;
    assert.equal(writes,0,'legacy missing recovery must reject '+String(invalid));
    assert.equal(store.realStockDatabase[0].qty,invalid);
    assert.equal(store.missingItemsDatabase[0].qty,1);
    assert.equal(store.softwareBookings[0].items[0].returnedQty,1);
  }
});


test('server audit log is append-only and records booking and payment mutations', () => {
  assert.match(backend,/async function appendAuditEvent/);
  assert.match(backend,/storeCreateIfAbsent\('erpData\/auditLogs\/' \+ id, event\)/);
  assert.match(backend,/app\.get\('\/api\/audit-log', authAdmin, requireDurableStore/);
  assert.match(backend,/customer_booking_workflow_updated/);
  assert.match(backend,/customer_booking_status_changed/);
  assert.match(backend,/customer_advance_verification/);
  assert.match(backend,/payment_verification/);
});


test('all 18 navigable Admin modules have a page section and their primary handlers', () => {
  const modules = {
    dashboard: ['renderRoyalDashboardMetrics', 'calculateDashboardStockShortages'],
    'master-ledger': ['loadMasterLedgerData', 'loadPaymentLedgerTable'],
    'customer-list': ['loadCustomerList'],
    'booking-list': ['loadBookingsListTable', 'approveBooking'],
    dispatch: ['completeDispatch', 'printDispatchSlip'],
    return: ['completeManualReturnProcess', 'printReturnSlip'],
    'missing-item': ['renderMissingItems', 'getMissingChargeTotal'],
    stock: ['saveStockItemReal', 'importStockFromCSV'],
    'third-party': ['saveThirdPartyEntry', 'recordThirdPartyPayment'],
    purchase: ['savePurchaseEntry', 'editPurchase', 'deletePurchase'],
    'income-expense': ['saveDailyExpense', 'calculateIncomeExpenseTotals'],
    installments: ['loadInstallmentsTable'],
    'payment-ledger': ['savePaymentEntry', 'verifyLedgerPayment'],
    'calendar-view': ['loadCalendarGrid', 'changeCalendarMonth'],
    bill: ['searchBillingCustomer', 'updatePaymentTotals', 'printInvoice'],
    'business-card': ['saveBusinessCard', 'printBusinessCard'],
    documents: ['saveBusinessDocument', 'printBusinessDocument'],
    setting: ['saveSettings', 'saveAdvancedSettings']
  };
  assert.equal((html.match(/class=["'][^"']*\bpage-section\b[^"']*["']/g) || []).length, 18);
  for (const [moduleId, handlers] of Object.entries(modules)) {
    assert.ok(html.includes('id="' + moduleId + '"'), 'missing Admin module section: ' + moduleId);
    for (const handler of handlers) {
      assert.match(html, new RegExp('function\\s+' + handler + '\\s*\\('), moduleId + ' handler missing: ' + handler);
    }
  }
});


test('synthetic Customer Booking → Dispatch → Final Return → Missing Charge → Accounting E2E', async () => {
  const store = {
    softwareBookings: [{
      id: 42, source: 'customer-portal', status: 'Confirmed',
      date: '2026-11-01', returnDate: '2026-11-05', name: 'Test Customer',
      items: [{ name: 'Chair', qty: 5, rentPrice: 100, missingCharge: 50, source: 'admin', returnedQty: 0 }],
      dispatchEntries: [], returnEntries: [], partPayments: []
    }],
    realStockDatabase: [{ name: 'Chair', qty: 5, singleRent: 100, missingCharge: 50 }],
    thirdPartyDatabase: [],
    missingItemsDatabase: []
  };
  const syncCalls = [];
  const dispatchPrompts = ['2026-11-01', '', '5'];
  const dispatchContext = {
    Math, Number, String, Array, Date, JSON, console,
    prompt: () => dispatchPrompts.shift(),
    safeGetStorage: key => store[key],
    safeSetStorage: (key, value) => { store[key] = value; return true; },
    localStorage: mockStorageForBatch(store),
    syncToCloud: () => {},
    syncCustomerBookingWorkflow: async booking => { syncCalls.push({stage:'dispatch',status:booking.status}); return true; },
    showActionMessage: () => {}, loadAllFirebaseData: () => {}, sendWhatsAppMessage: () => {},
    isValidCalendarDate: value => { const parts=String(value||'').split('-').map(Number); if(parts.length!==3||String(value||'').length!==10)return false; const [y,mo,d]=parts,dt=new Date(y,mo-1,d); return dt.getFullYear()===y&&dt.getMonth()===mo-1&&dt.getDate()===d; }
  };
  const dispatchCode = sourceBetween('async function completeDispatch(id)', 'function printDispatchSlip');
  vm.runInNewContext(storageBatchSource() + '\n' + dispatchCode + '\nresult=completeDispatch(42);', dispatchContext);
  await dispatchContext.result;
  assert.equal(store.realStockDatabase[0].qty, 0);
  assert.equal(store.softwareBookings[0].status, 'Dispatched');
  assert.equal(store.softwareBookings[0].dispatchEntries[0].qty, 5);

  const returnInput = { dataset: { returnIndex: '0' }, value: '2' };
  const returnSection = { style: { display: 'block' } };
  const returnPrompts = ['2026-11-03', 'FINAL'];
  const returnContext = {
    activeReturnBookingId: 42, activeReturnBookingSource: 'customer-portal', Math, Number, String, Array, Date, JSON, console,
    prompt: () => returnPrompts.shift(),
    document: { querySelectorAll: () => [returnInput], getElementById: id => id === 'returnManualCountingSection' ? returnSection : null },
    safeGetStorage: key => store[key],
    getEffectiveMissingCharge: item => Math.max(0, Number(item?.missingCharge ?? item?.missingUnitPrice) || 0),
    safeSetStorage: (key, value) => { store[key] = value; return true; },
    localStorage: mockStorageForBatch(store), syncToCloud: () => {},
    syncCustomerBookingWorkflow: async booking => { syncCalls.push({stage:'return',status:booking.status}); return true; },
    showActionMessage: () => {}, loadAllFirebaseData: () => {}, renderMissingItems: () => {},
    isValidCalendarDate: dispatchContext.isValidCalendarDate
  };
  const returnCode = sourceBetween('async function completeManualReturnProcess()', '        window.onload = function()');
  vm.runInNewContext(storageBatchSource() + '\n' + returnCode + '\nresult=completeManualReturnProcess();', returnContext);
  await returnContext.result;

  const booking = store.softwareBookings[0];
  const missing = store.missingItemsDatabase[0];
  assert.equal(booking.status, 'Returned');
  assert.equal(booking.items[0].returnedQty, 2);
  assert.equal(booking.items[0].missingQty, 3);
  assert.equal(store.realStockDatabase[0].qty, 2);
  assert.equal(missing.qty, 3);
  assert.equal(missing.unitCharge, 50);
  assert.equal(missing.penalty, 150);
  assert.equal(syncCalls.length, 2);

  booking.partPayments = [{ amount: 500, method: 'Cash', date: '2026-11-03' }];
  const total = runRentFunction('calculateBookingTotalRent', booking, store.missingItemsDatabase);
  const paidCode = sourceBetween('function getBookingPaidAmount(b)', 'function getEffectiveMissingCharge(item)');
  const paid = vm.runInNewContext(paidCode + '\ngetBookingPaidAmount(booking);', { booking, Math, Number, String, Array });
  assert.equal(total, 1150);
  assert.equal(paid, 500);
  assert.equal(total - paid, 650);
});


test('installments page lists only unpaid active bookings', () => {
  const code = sourceBetween('function loadInstallmentsTable()', 'function openDueInstallment(id)');
  const body = { innerHTML: '' };
  const bookings = [
    { id: 1, name: 'Due Customer', mob: '9999999999', status: 'Returned', total: 1000, paid: 400 },
    { id: 2, name: 'Paid Customer', mob: '8888888888', status: 'Returned', total: 500, paid: 500 },
    { id: 3, name: 'Cancelled Customer', mob: '7777777777', status: 'Cancelled', total: 700, paid: 0 }
  ];
  const context = {
    safeGetStorage: () => bookings,
    bookingSourceKey: booking => String(booking?.source||'admin'),
    document: { getElementById: id => id === 'installmentsTableBody' ? body : null },
    calculateBookingTotalRent: b => b.total, getBookingPaidAmount: b => b.paid,
    phoneCallLink: value => String(value), escapeHtml: value => String(value),
    Math, Number, String, Array
  };
  vm.runInNewContext(code + '\nloadInstallmentsTable();', context);
  assert.ok(body.innerHTML.includes('Due Customer'));
  assert.ok(!body.innerHTML.includes('Paid Customer'));
  assert.ok(!body.innerHTML.includes('Cancelled Customer'));
  assert.ok(body.innerHTML.includes('किस्त जमा करें'));
  assert.ok(body.innerHTML.includes('value="cash"'));
  assert.ok(body.innerHTML.includes('value="upi"'));
});

test('two concurrent installment clicks persist only one payment', async () => {
  const store={softwareBookings:[{id:71,source:'admin',status:'Returned',totalPaid:200,dueAmount:800,partPayments:[]}]};
  const input={value:'300',dataset:{bookingSource:'admin'},focus(){}},methodInput={value:'cash',focus(){}};
  let writes=0,releaseWrite;
  const writeGate=new Promise(resolve=>{releaseWrite=resolve;});
  const code=sourceBetween('async function saveInstallment(id)','function deleteBookingFromPaymentLedger');
  const context={
    Math,Number,String,Array,Date,JSON,console,
    document:{getElementById:id=>id==='inst_amt_71'?input:id==='inst_method_71'?methodInput:null},
    safeGetStorage:key=>JSON.parse(JSON.stringify(store[key]||[])),
    bookingSourceKey:b=>String(b?.source||'admin'),
    safeSetStorageBatchAndConfirmCloud:async entries=>{writes++;await writeGate;for(const [key,value] of entries)store[key]=value;return true;},
    getBookingPaidAmount:b=>Math.max(Number(b.totalPaid)||0,(b.partPayments||[]).reduce((n,p)=>n+(Number(p.amount)||0),0)),
    calculateBookingTotalRent:()=>1000,getBookingDisplayNumber:b=>String(b.id),
    loadCustomerList:()=>{},loadInstallmentsTable:()=>{},loadPaymentLedgerTable:()=>{},loadMasterLedgerData:()=>{},
    syncCustomerBookingWorkflow:async()=>true,showActionMessage:()=>{}
  };
  vm.runInNewContext(code+'\nfirst=saveInstallment(71);second=saveInstallment(71);',context);
  await context.second;
  assert.equal(writes,1,'second click must be rejected while first write is pending');
  releaseWrite();await context.first;
  assert.equal(store.softwareBookings[0].totalPaid,500);
  assert.equal(store.softwareBookings[0].partPayments.length,1);
  assert.equal(store.softwareBookings[0].partPayments[0].amount,300);
  assert.equal(context.__rkInstallmentInProgress,false,'installment lock must release after completion');
});

test('cash installments persist safely and update the booking due exactly once', async () => {
  const store = { softwareBookings: [{ id: 71, source: 'admin', status: 'Returned', totalPaid: 200, dueAmount: 800, partPayments: [] }] };
  const input = { value: '300', focus() {} }, methodInput = { value: 'cash', focus() {} };
  const messages = [];
  const code = sourceBetween('async function saveInstallment(id)', 'function printReturnSlip()');
  const context = {
    Math, Number, String, Array, Date, JSON, console,
    document: { getElementById: id => id === 'inst_amt_71' ? input : (id === 'inst_method_71' ? methodInput : ({paymentLedgerTableBody:{innerHTML:''},totalCashSum:{textContent:''},totalOnlineSum:{textContent:''},totalOnlinePendingSum:{textContent:''},ledgerBookingTableBody:{innerHTML:''}}[id] || null)), addEventListener: () => {} },
    safeGetStorage: key => JSON.parse(JSON.stringify(store[key] || [])),
    bookingSourceKey: booking => String(booking?.source||'admin'),
    safeSetStorageBatch: entries => { for (const [key,value] of entries) store[key] = value; return true; },
    safeSetStorageBatchAndConfirmCloud: async entries => { for (const [key,value] of entries) store[key] = value; return true; },
    getBookingPaidAmount: b => Math.max(Number(b.totalPaid)||0,(b.partPayments||[]).reduce((n,p)=>n+(Number(p.amount)||0),0)),
    getBookingDisplayNumber: b => String(b?.bookingNo || b?.id || ''),
    bookingSourceKey: b => String(b?.source || 'admin'),
    escapeHtml: value => String(value), phoneCallLink: value => String(value),
    calculateBookingTotalRent: b => 1000,
    syncCustomerBookingWorkflow: async () => true,
    loadCustomerList: () => {}, loadInstallmentsTable: () => {}, loadPaymentLedgerTable: () => {}, loadMasterLedgerData: () => {}, loadAllFirebaseData: () => {},
    showActionMessage: message => messages.push(message)
  };
  vm.runInNewContext(code + '\nresult=saveInstallment(71);', context);
  await context.result;
  assert.equal(store.softwareBookings[0].partPayments.length, 1);
  assert.equal(store.softwareBookings[0].partPayments[0].method, 'cash');
  assert.equal(store.softwareBookings[0].partPayments[0].amount, 300);
  assert.equal(store.softwareBookings[0].totalPaid, 500);
  assert.equal(store.softwareBookings[0].dueAmount, 500);
  assert.ok(messages.some(message => message.includes('किश्त जमा हो गई')));
});

test('UPI installments persist the selected method and update the booking due exactly once', async () => {
  const store = { softwareBookings: [{ id: 73, source: 'admin', status: 'Returned', totalPaid: 200, dueAmount: 800, partPayments: [] }] };
  const input = { value: '150', focus() {} }, methodInput = { value: 'upi', focus() {} };
  const messages = [];
  const code = sourceBetween('async function saveInstallment(id)', 'function printReturnSlip()');
  const context = {
    Math, Number, String, Array, Date, JSON, console,
    document: { getElementById: id => id === 'inst_amt_73' ? input : (id === 'inst_method_73' ? methodInput : null), addEventListener: () => {} },
    safeGetStorage: key => JSON.parse(JSON.stringify(store[key] || [])),
    bookingSourceKey: booking => String(booking?.source||'admin'),
    safeSetStorageBatch: entries => { for (const [key,value] of entries) store[key] = value; return true; },
    safeSetStorageBatchAndConfirmCloud: async entries => { for (const [key,value] of entries) store[key] = value; return true; },
    getBookingPaidAmount: b => Math.max(Number(b.totalPaid)||0,(b.partPayments||[]).reduce((n,p)=>n+(Number(p.amount)||0),0)),
    getBookingDisplayNumber: b => String(b?.bookingNo || b?.id || ''),
    escapeHtml: value => String(value), phoneCallLink: value => String(value),
    calculateBookingTotalRent: b => 1000,
    syncCustomerBookingWorkflow: async () => true,
    loadCustomerList: () => {}, loadInstallmentsTable: () => {}, loadPaymentLedgerTable: () => {}, loadMasterLedgerData: () => {}, loadAllFirebaseData: () => {},
    showActionMessage: message => messages.push(message)
  };
  vm.runInNewContext(code + '\nresult=saveInstallment(73);', context);
  await context.result;
  assert.equal(store.softwareBookings[0].partPayments[0].method, 'upi');
  assert.equal(store.softwareBookings[0].partPayments[0].amount, 150);
  assert.equal(store.softwareBookings[0].totalPaid, 350);
  assert.equal(store.softwareBookings[0].dueAmount, 650);
  assert.ok(messages.some(message => message.includes('किश्त जमा हो गई')));
});

test('failed installment persistence does not report success or mutate stored booking data', async () => {
  const original = { id: 72, source: 'admin', totalPaid: 100, dueAmount: 900, partPayments: [] };
  const store = { softwareBookings: [original] };
  const input = { value: '250', focus() {} }, methodInput = { value: 'cash', focus() {} };
  const messages = [];
  const code = sourceBetween('async function saveInstallment(id)', 'function printReturnSlip()');
  const context = {
    Math, Number, String, Array, Date, JSON, console,
    document: { getElementById: id => id === 'inst_amt_72' ? input : (id === 'inst_method_72' ? methodInput : null), addEventListener: () => {} },
    safeGetStorage: key => JSON.parse(JSON.stringify(store[key] || [])),
    bookingSourceKey: booking => String(booking?.source||'admin'),
    safeSetStorageBatch: () => false,
    safeSetStorageBatchAndConfirmCloud: async () => false,
    getBookingPaidAmount: b => Number(b.totalPaid)||0,
    calculateBookingTotalRent: () => 1000,
    syncCustomerBookingWorkflow: async () => true,
    loadCustomerList: () => {}, loadInstallmentsTable: () => {}, loadPaymentLedgerTable: () => {}, loadMasterLedgerData: () => {}, loadAllFirebaseData: () => {},
    showActionMessage: message => messages.push(message)
  };
  vm.runInNewContext(code + '\nresult=saveInstallment(72);', context);
  await context.result;
  assert.equal(store.softwareBookings[0].partPayments.length, 0);
  assert.equal(store.softwareBookings[0].totalPaid, 100);
  assert.ok(messages.some(message => message.includes('किस्त सेव नहीं हुई')));
  assert.ok(!messages.some(message => message.includes('किश्त जमा हो गई')));
});

test('payment and Master Ledgers include cash installments and do not misclassify legacy unknown methods', () => {
  const bookings = [{ id: 81, name: 'Ledger Customer', mob: '9999999999', total: 1000, paid: 350, partPayments: [
    { amount: 200, method: 'cash', date: '2026-11-20', source: 'installments-page' },
    { amount: 50, method: 'upi', date: '2026-11-21', source: 'installments-page' },
    { amount: 100, date: '2026-11-22', source: 'installments-page' }
  ] }];
  const ledgerBody = { innerHTML: '' }, cashTotal = { textContent: '' }, onlineTotal = { textContent: '' }, pendingTotal = { textContent: '' };
  const paymentCode = sourceBetween('function loadPaymentLedgerTable()', 'async function applyInvoiceAdjustments');
  const paymentContext = {
    safeGetStorage: key => key === 'softwareBookings' ? bookings : [],
    document: { getElementById: id => ({ paymentLedgerTableBody: ledgerBody, totalCashSum: cashTotal, totalOnlineSum: onlineTotal, totalOnlinePendingSum: pendingTotal }[id] || null) },
    escapeHtml: value => String(value), phoneCallLink: value => String(value),
    getBookingDisplayNumber: b => String(b?.bookingNo || b?.id || ''),
    Math, Number, String, Array
  };
  vm.runInNewContext(paymentCode + '\nloadPaymentLedgerTable();', paymentContext);
  assert.equal(cashTotal.textContent, '₹200.00');
  assert.equal(onlineTotal.textContent, '₹50.00');
  assert.ok(ledgerBody.innerHTML.includes('Cash किस्त'));
  assert.ok(ledgerBody.innerHTML.includes('UPI किस्त'));
  assert.ok(ledgerBody.innerHTML.includes('Manual किस्त · method दर्ज नहीं'));

  const masterBody = { innerHTML: '' };
  const masterCode = sourceBetween('function loadMasterLedgerData()', 'function exportLedgerToExcel()');
  const masterContext = {
    safeGetStorage: key => key === 'softwareBookings' ? bookings : [],
    document: { getElementById: id => id === 'ledgerBookingTableBody' ? masterBody : null },
    calculateBookingTotalRent: b => b.total, getBookingPaidAmount: b => b.paid,
    getBookingDisplayNumber: b => String(b?.bookingNo || b?.id || ''),
    escapeHtml: value => String(value), phoneCallLink: value => String(value),
    bookingSourceKey: b => String(b?.source||'admin'),
    Math, Number, String, Array
  };
  vm.runInNewContext(masterCode + '\nloadMasterLedgerData();', masterContext);
  assert.ok(masterBody.innerHTML.includes('Cash किस्त'));
  assert.ok(masterBody.innerHTML.includes('UPI किस्त'));
  assert.ok(masterBody.innerHTML.includes('Manual किस्त (method दर्ज नहीं)'));
});


test('bill discount and other-charge changes stop when booking persistence fails', async () => {
  const original = { id: 91, source: 'admin', discountAmount: 0, otherCharges: 0 };
  const messages = [];
  const values = { billSearchInput: { value: '91' }, billDiscountInput: { value: '100' }, billOtherChargesInput: { value: '50' } };
  const code = sourceBetween('async function applyInvoiceAdjustments(quiet=false)', '// Bill adjustment fields recalculate');
  const context = {
    document: { getElementById: id => values[id] || null },
    safeGetStorage: key => key === 'softwareBookings' ? [JSON.parse(JSON.stringify(original))] : {},
    resolveBookingByQuery: () => ({booking:JSON.parse(JSON.stringify(original)),ambiguous:false}),
    bookingSourceKey: booking => String(booking?.source||'admin'),
    calculateBookingBaseRent: () => 1000,
    safeSetStorage: () => false,
    safeSetStorageBatchAndConfirmCloud: async () => false,
    syncCustomerBookingWorkflow: async () => true,
    searchBillingCustomer: () => { throw new Error('must not refresh invoice after failed save'); },
    showActionMessage: message => messages.push(message),
    Math, Number, String, Array
  };
  vm.runInNewContext(code + '\nresult=applyInvoiceAdjustments();', context);
  await context.result;
  assert.equal(original.discountAmount, 0);
  assert.equal(original.otherCharges, 0);
  assert.ok(messages.some(message => message.includes('बिल बदलाव सेव नहीं हुआ')));
  assert.ok(!messages.some(message => message.includes('बिल में लागू हुए')));
});


test('calendar excludes cancelled bookings, ends early returns on the actual date and escapes customer names', () => {
  const code = sourceBetween('function loadCalendarGrid()', 'window.customerOtpVerifiedPhone=null');
  const title = { textContent: '' }, grid = { innerHTML: '' };
  const bookings = [
    { id: 1, status: 'Confirmed', date: '2026-11-02', returnDate: '2026-11-05', name: '<img src=x onerror=alert(1)>' },
    { id: 2, status: 'Cancelled', date: '2026-11-02', returnDate: '2026-11-05', name: 'Cancelled Customer' },
    { id: 3, status: 'Returned', date: '2026-11-01', returnDate: '2026-11-05', actualReturnDate: '2026-11-02', name: 'Early Return' },
    { id: 4, status: 'Rejected', date: '2026-11-02', returnDate: '2026-11-05', name: 'Rejected Customer' }
  ];
  const context = {
    currentCalendarDate: new Date(2026, 10, 1),
    document: { getElementById: id => id === 'calendarMonthTitle' ? title : id === 'calendarDaysContainer' ? grid : null },
    safeGetStorage: () => bookings,
    escapeHtml: value => String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;"),
    getBookingDisplayNumber: b => String(b?.bookingNo || b?.id || ''),
    Date, String, Array
  };
  vm.runInNewContext(code + '\nloadCalendarGrid();', context);
  assert.equal(title.textContent, 'नवंबर 2026');
  assert.ok(grid.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!grid.innerHTML.includes('<img src=x'));
  assert.ok(!grid.innerHTML.includes('Cancelled Customer'));
  assert.ok(!grid.innerHTML.includes('Rejected Customer'));
  const earlyReturnTagCount = (grid.innerHTML.match(/#3 Early Return/g)||[]).length;
  assert.equal(earlyReturnTagCount, 2, 'early return should occupy only Nov 1 and Nov 2');
  const day3 = grid.innerHTML.indexOf('<div class="calendar-day-number">3</div>');
  const day4 = grid.innerHTML.indexOf('<div class="calendar-day-number">4</div>', day3);
  assert.ok(day3 >= 0 && day4 > day3);
  assert.ok(!grid.innerHTML.slice(day3,day4).includes('#3 Early Return'));
});

test('dashboard and customer tracker derive dispatch and return counts from saved history arrays', () => {
  assert.ok(html.includes("Array.isArray(b.dispatchEntries)?b.dispatchEntries.length:(Number(b.dispatchEntryCount)||0)"));
  assert.ok(html.includes("Array.isArray(b.returnEntries)?b.returnEntries.length:(Number(b.returnEntryCount)||0)"));
  assert.ok(html.includes("Array.isArray(b.dispatchEntries)?b.dispatchEntries.length:Math.max(0,Number(b.dispatchEntryCount)||0)"));
});


test('stock save and delete validate reservations reconstructed from active booking records', () => {
  const saveStart = backend.indexOf("app.post('/api/admin/stock/save'");
  const deleteStart = backend.indexOf("app.post('/api/admin/stock/delete'");
  const providerStart = backend.indexOf("app.get('/api/diagnostics/providers'");
  const saveRoute = backend.slice(saveStart, deleteStart);
  const deleteRoute = backend.slice(deleteStart, providerStart);
  assert.match(saveRoute, /storeList\('erpData\/customerBookings'\)/);
  assert.match(saveRoute, /storeList\('tent_erp_data\/bookings'\)/);
  assert.match(saveRoute, /mergeStockReservationSources\(reservationValue, portalBookings, adminBookings\)/);
  assert.match(deleteRoute, /mergeStockReservationSources\(reservationValue, portalBookings, adminBookings\)/);
  assert.match(deleteRoute, /peakReservedQuantity\(itemName, reservations\)/);
});

test('stock deletion is blocked while admin or vendor dispatch quantities remain unreturned', () => {
  const helper=sourceBetween('function hasOpenStockReturnReference(', 'function deleteStockItem(index)');
  assert.match(helper,/entry\.itemIndex\)===index/);
  assert.match(helper,/dispatched>Math\.max\(0,Number\(item\.returnedQty\)\|\|0\)/);
  assert.match(helper,/openMissing/);
  const admin=sourceBetween('function deleteStockItem(index)', 'function loadDispatchTable()');
  assert.match(admin,/hasOpenStockReturnReference\('admin',item\.name\)/);
  const vendor=sourceBetween('function editThirdPartyEntry(', 'function deleteThirdPartyPayment(');
  assert.match(vendor,/hasOpenStockReturnReference\('third-party',itemName,partyName\)/);
});


test('shared table action toolbar removes action headings and trailing blank columns', () => {
  const start = html.indexOf('<script id="rk-shared-table-actions-v1-script">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start, 'shared table action script must exist');
  const code = html.slice(start, end);
  assert.ok(code.includes('actionHeaderIndexes'));
  assert.ok(code.includes("table.closest('#booking-list,[data-no-shared-row-actions]')"));
  assert.ok(!code.includes("table.closest('#dispatch,#booking-list"));
  assert.ok(code.includes('headerRows.forEach(row=>row.cells[index]?.remove())'));
  assert.ok(code.includes('legacy blank headings at the far right'));
});

test('stock table columns align and row actions remain outside the table', () => {
  const start = html.indexOf('<div id="stock" class="page-section">');
  const end = html.indexOf('<!-- Third Party -->', start);
  assert.ok(start >= 0 && end > start, 'stock section must exist');
  const section = html.slice(start, end);
  assert.doesNotMatch(section, /<th>एक्शन<\/th>/);
  const render = sourceBetween('function loadRealStockList()', 'function printSingleBarcode');
  assert.ok(render.includes("escapeHtml(s.quality||'-')"));
  assert.ok(render.includes('class="table-actions"'));
});

test('stock deletion seeds a cold RTDB transaction from the durable stock snapshot', () => {
  const start = backend.indexOf("app.post('/api/admin/stock/delete'");
  const end = backend.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start, 'stock delete route must exist');
  const route = backend.slice(start, end);
  assert.match(route, /const \[stockValue, reservationValue, adminBookings, portalBookings, missingValue\] = await Promise\.all/);
  assert.match(route, /if \(\(base === null \|\| base === undefined\) && firstCallback\) base = currentStock \?\? \[\]/);
  assert.match(route, /decision = applyStockItemDelete\(base, parsed\.data\)/);
});

test('stock delete retries a transient RTDB abort once from a fresh durable snapshot', () => {
  const start = backend.indexOf("app.post('/api/admin/stock/delete'");
  const end = backend.indexOf("// Reports presence/configuration only", start);
  assert.ok(start >= 0 && end > start, 'stock delete route must exist');
  const route = backend.slice(start, end);
  assert.match(route, /for \(let attempt = 0; attempt < 2; attempt\+\+\)/);
  assert.match(route, /const retryDecision = applyStockItemDelete\(latest, parsed\.data\)/);
  assert.match(route, /stock_delete_transaction_retry_exhausted/);
  assert.match(route, /if \(!decision\?\.ok \|\| attempt > 0\) break/);
});

test('Quotation and Tax Invoice document numbers are unique within their document series', () => {
  const code=sourceBetween('function isBusinessDocumentNumberTaken(', 'function businessDocumentTotals()');
  const context={String,Array,Date};
  const result=vm.runInNewContext(code+`
    ({
      taken:isBusinessDocumentNumberTaken('quotation','QTN-100',[{id:'a',documentNumber:'qtn-100'}],null),
      availableForEdit:isBusinessDocumentNumberTaken('quotation','QTN-100',[{id:'a',documentNumber:'QTN-100'}],'a'),
      generated:createUniqueBusinessDocumentNumber('quotation',[{id:'a',documentNumber:'QTN-'+new Date(123456789).toLocaleDateString('en-CA').replace(/-/g,'')+'-123456789'}],123456789)
    })`,context);
  assert.equal(result.taken,true);
  assert.equal(result.availableForEdit,false);
  assert.ok(result.generated.endsWith('-2'),'collision should receive a numeric suffix');
  assert.ok(result.generated.startsWith('QTN-'));
});
test('business document save rejects duplicate numbers and invalid stored item/tax values', () => {
  const save=sourceBetween('async function saveBusinessDocument()', 'function loadBusinessDocument(type,id)');
  assert.match(save,/isBusinessDocumentNumberTaken\(type,number,rows,editingBusinessDocumentId\)/);
  assert.match(save,/Number\.isSafeInteger\(Number\(item\.qty\)\)/);
  assert.match(save,/rawGst>28/);
  assert.match(save,/rawDiscount>subtotalCheck\+rawOther/);
  assert.match(save,/यह Document Number पहले से उपयोग में है/);
});
test('business document preview generates a collision-resistant full timestamp number', () => {
  const preview=sourceBetween('function renderBusinessDocumentPreview()', 'async function saveBusinessDocument()');
  assert.match(preview,/createUniqueBusinessDocumentNumber\(type,numberRows\)/);
  assert.doesNotMatch(preview,/String\(Date\.now\(\)\)\.slice\(-5\)/);
});


test('GSTR-1 working export uses saved tax invoices and their item GST rates, not bookings or a flat 18%', () => {
  const code=sourceBetween('function buildGstr1TaxInvoiceRows(', 'function exportGstr1Report()');
  const context={Array,Number,String,Math};
  const result=vm.runInNewContext(code+`
    buildGstr1TaxInvoiceRows([{
      id:'doc-1',date:'2026-11-27',documentNumber:'INV-1',customerName:'Buyer',customerGstin:'22ABCDE1234F1Z5',
      discount:100,otherCharges:100,taxType:'intra',gstRate:18,
      items:[{name:'Chair',qty:1,rate:1000,gstRate:5},{name:'Stage',qty:1,rate:1000,gstRate:18}]
    },{documentNumber:'INV-BAD',items:[],taxType:'intra'}])
  `,context);
  assert.equal(result.rows.length,1);
  assert.equal(result.skipped,1);
  assert.equal(result.rows[0].taxable,2000);
  assert.equal(result.rows[0].gst,230);
  assert.equal(result.rows[0].cgst,115);
  assert.equal(result.rows[0].sgst,115);
  assert.equal(result.rows[0].igst,0);
  assert.equal(result.rows[0].invoiceValue,2230);
});
test('GSTR-1 export escapes CSV formula injection and exports interstate IGST from saved invoices', () => {
  const code=sourceBetween('function buildGstr1TaxInvoiceRows(', 'function exportGstr1Report()');
  const context={Array,Number,String,Math};
  const result=vm.runInNewContext(code+`
    ({invoice:buildGstr1TaxInvoiceRows([{
      id:'doc-2',documentNumber:'=HYPERLINK("x")',customerName:'@Buyer',discount:0,otherCharges:0,taxType:'inter',gstRate:12,
      items:[{name:'Table',qty:2,rate:500,gstRate:null}]
    }]).rows[0],cell:csvSafeCell('=HYPERLINK("x")')})
  `,context);
  assert.equal(result.invoice.igst,120);
  assert.equal(result.invoice.cgst,0);
  assert.ok(result.cell.startsWith('"\'=HYPERLINK'));
  assert.ok(result.cell.includes('""x""'));
});
test('GSTR-1 CSV function no longer calculates GST from every booking at a flat 18 percent', () => {
  const exportCode=sourceBetween('function exportGstr1Report()', 'function loadInstallmentsTable()');
  assert.match(exportCode,/safeGetStorage\('taxInvoiceDatabase',\[\]\)/);
  assert.match(exportCode,/GSTR1_Tax_Invoice_Working_Register\.csv/);
  assert.doesNotMatch(exportCode,/safeGetStorage\('softwareBookings'/);
  assert.doesNotMatch(exportCode,/\*\s*18\s*\)\s*\/\s*100/);
});


test('GSTR-1 CSV includes a UTF-8 BOM and Windows-compatible row endings', () => {
  const exportCode=sourceBetween('function exportGstr1Report()', 'function loadInstallmentsTable()');
  assert.match(exportCode,/const csv='\\uFEFF'/);
  assert.match(exportCode,/join\('\\r\\n'\)/);
  assert.match(exportCode,/text\/csv;charset=utf-8/);
});


test('daily expense entries use timezone-local ISO dates and consistent positive rounded amounts', () => {
  const dateCode=sourceBetween('function localISODate(', 'async function saveDailyExpense(event)');
  const result=vm.runInNewContext(dateCode+`
    localISODate(new Date(2026,10,27,23,59,59))
  `,{Date,String});
  assert.equal(result,'2026-11-27');
  const save=sourceBetween('async function saveDailyExpense(event)', 'function renderRoyalDashboardMetrics()');
  assert.match(save,/date: localISODate\(\)/);
  assert.match(save,/Math\.round\(amount\*100\)\/100/);
  const edit=sourceBetween('async function editIncomeExpense(index)', 'async function deleteIncomeExpense(index)');
  assert.match(edit,/n<=0/);
  assert.match(edit,/Math\.round\(n\*100\)\/100/);
});


test('purchase history cannot be edited or deleted after related dispatch or unresolved missing records', () => {
  const helper=sourceBetween('function purchaseHasDispatchReference(', 'async function editPurchase(index)');
  assert.match(helper,/booking\.dispatchEntries/);
  assert.match(helper,/itemIndex\)===index/);
  assert.match(helper,/Partially Returned/);
  assert.match(helper,/missingItemsDatabase/);
  const edit=sourceBetween('async function editPurchase(index)', 'async function deletePurchase(index)');
  const del=sourceBetween('async function deletePurchase(index)', 'async function editIncomeExpense(index)');
  assert.match(edit,/purchaseHasDispatchReference\(p\.itemName\)/);
  assert.match(del,/purchaseHasDispatchReference\(p\.itemName\)/);
});


test('purchase dispatch guard blocks only matching admin stock references and unresolved missing rows', () => {
  const helper=sourceBetween('function purchaseHasDispatchReference(', 'async function editPurchase(index)');
  const context={String,Array,Number,safeGetStorage:(key)=>key==='softwareBookings'?[{
    status:'Partially Returned',items:[{name:'Chair',source:'admin'},{name:'Tent',source:'third-party'}],
    dispatchEntries:[{itemIndex:0,qty:4}]
  }]:key==='missingItemsDatabase'?[{item:'Table',qty:1,source:'admin',resolved:false}]:[]};
  const result=vm.runInNewContext(helper+`
    ({chair:purchaseHasDispatchReference('chair'),tent:purchaseHasDispatchReference('tent'),table:purchaseHasDispatchReference('table'),other:purchaseHasDispatchReference('Other')})
  `,context);
  assert.deepEqual({...result},{chair:true,tent:false,table:true,other:false});
});


test('vendor stock edit is blocked while dispatch or return is still open', () => {
  const edit=sourceBetween('async function editThirdPartyEntry(partyName,itemName)', 'async function deleteThirdPartyEntry(');
  assert.match(edit,/hasOpenStockReturnReference\('third-party',itemName,partyName\)/);
  assert.match(edit,/Dispatch\/Return अभी खुला है/);
});
test('adding vendor stock rejects invalid existing quantities and safe-integer overflow', () => {
  const save=sourceBetween('async function saveThirdPartyEntry(event)', 'async function recordThirdPartyPayment(event)');
  assert.match(save,/Number\.isSafeInteger\(currentQty\)/);
  assert.match(save,/Number\.isSafeInteger\(currentPurchased\)/);
  assert.match(save,/Number\.isSafeInteger\(currentQty\+qty\)/);
  assert.match(save,/Number\.isSafeInteger\(currentPurchased\+qty\)/);
  assert.match(save,/मौजूदा Vendor मात्रा सही नहीं है/);
});


test('adding vendor stock during open dispatch cannot rewrite historical vendor rates', () => {
  const save=sourceBetween('async function saveThirdPartyEntry(event)', 'async function recordThirdPartyPayment(event)');
  assert.match(save,/hasOpenStockReturnReference\('third-party',itemName,partyName\)/);
  assert.match(save,/const sameRates=/);
  assert.match(save,/नई खरीद जोड़ सकते हैं, लेकिन पुराने रिकॉर्ड की दरें बदल नहीं सकते/);
  assert.match(save,/existing\.costPrice=costPrice/);
  assert.match(save,/existing\.qty=currentQty\+qty/);
});


test('rental calculations construct ISO dates from local calendar fields, not locale formatting', () => {
  const slices=sourceBetween('function getDispatchEntryRentalSlices(b)', 'function calculateBookingTotalRent(b)');
  const total=sourceBetween('function calculateBookingTotalRent(b)', 'function loadAllFirebaseData()');
  assert.match(slices,/getFullYear\(\).*getMonth\(\).*getDate\(\)/s);
  assert.match(total,/getFullYear\(\).*getMonth\(\).*getDate\(\)/s);
  assert.doesNotMatch(slices,/toLocaleDateString\('en-CA'\)/);
  assert.doesNotMatch(total,/toLocaleDateString\('en-CA'\)/);
});


test('return stock prevalidation aggregates quantities by physical row before updating balances', () => {
  const code=sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems = []');
  assert.match(code,/const returnRequirements=new Map\(\)/);
  assert.match(code,/previous\[key\]\+=qty/);
  assert.match(code,/available\+requirement\.goodQty/);
  assert.match(code,/totals\.every\(Number\.isSafeInteger\)/);
  assert.ok(code.indexOf('for(const requirement of returnRequirements.values())')<code.indexOf('inputs.forEach(input=>'));
});


test('vendor ledger falls back to item and matching vendor rates for legacy zero snapshots', () => {
  const helper=sourceBetween('function getVendorLedgerRate(', 'function loadThirdPartyLedger()');
  const context={String,Array,Number};
  const result=vm.runInNewContext(helper+`
    ({
      rentFromItem:getVendorLedgerRate({vendorRentRate:0,itemName:'Chair',partyName:'Vendor A'},{name:'Chair',partyName:'Vendor A',vendorRentRate:12},[], 'rent'),
      rentFromVendor:getVendorLedgerRate({vendorRentRate:0,itemName:'Chair',partyName:'Vendor A'},{name:'Chair',partyName:'Vendor A',vendorRentRate:0},[{item:'Chair',partyName:'Vendor A',costPrice:15}],'rent'),
      missingFromVendor:getVendorLedgerRate(null,{name:'Chair',partyName:'Vendor A',vendorMissingCost:0},[{item:'Chair',partyName:'Vendor A',missingCost:700}],'missing'),
      noCrossVendor:getVendorLedgerRate(null,{name:'Chair',partyName:'Vendor A'},[{item:'Chair',partyName:'Vendor B',costPrice:99}],'rent')
    })
  `,context);
  assert.deepEqual({...result},{rentFromItem:12,rentFromVendor:15,missingFromVendor:700,noCrossVendor:0});
});
test('vendor ledger uses rate fallback for both rent expense and missing replacement liability', () => {
  const ledger=sourceBetween('function loadThirdPartyLedger()', 'let activeReturnBookingId');
  assert.match(ledger,/getVendorLedgerRate\(e,item,tpList,'rent'\)/);
  assert.match(ledger,/getVendorLedgerRate\(null,item,tpList,'missing'\)/);
  assert.doesNotMatch(ledger,/Number\(item\.vendorMissingCost\)\|\|0/);
});


test('invoice base rent and customer booking tracker use stable local ISO dates', () => {
  const baseRent=sourceBetween('function calculateBookingBaseRent(b)', 'function searchBillingCustomer()');
  const trackerStart=html.indexOf('const days=(start,end)=>');
  const trackerEnd=html.indexOf('let rental=0;',trackerStart);
  const tracker=html.slice(trackerStart,trackerEnd);
  assert.match(baseRent,/getFullYear\(\).*getMonth\(\).*getDate\(\)/s);
  assert.doesNotMatch(baseRent,/toLocaleDateString\('en-CA'\)/);
  assert.match(tracker,/getFullYear\(\).*getMonth\(\).*getDate\(\)/s);
  assert.doesNotMatch(tracker,/toLocaleDateString\('en-CA'\)/);
});

test('critical stock, booking, expense and payment writes wait for Firebase confirmation', () => {
  const expense = sourceBetween('async function saveDailyExpense(event)', '        function renderRoyalDashboardMetrics()');
  const stock = sourceBetween('async function saveStockItemReal(event)', '        function mergeDuplicateStockRows');
  const booking = sourceBetween('async function approveBooking(id)', '        async function editBooking(id)');
  const payment = sourceBetween('async function savePaymentEntry()', '        async function verifyLedgerPayment');
  const verify = sourceBetween('async function verifyLedgerPayment', '        function ');
  assert.match(expense, /await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /rkPaymentLedger:\s*'paymentLedger'/);
  assert.match(stock, /await fetch\(api\.replace/);
  assert.match(stock, /\/api\/admin\/stock\/save/);
  assert.match(booking, /await safeSetStorageBatchAndConfirmCloud/);
  assert.match(payment, /await safeSetStorageBatchAndConfirmCloud/);
  assert.match(verify, /await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /async function editStockItem[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /async function deleteStockItem[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
});
test('confirmed Firebase batch persistence restores local state when cloud confirmation fails', async () => {
  const code = sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        function safeSetStorageBatch(entries)');
  const store = { stock: [{ name: 'Chair', qty: 12 }] };
  const localStorage = {
    getItem: key => Object.prototype.hasOwnProperty.call(store, key) ? JSON.stringify(store[key]) : null,
    setItem: (key, value) => { store[key] = JSON.parse(value); },
    removeItem: key => { delete store[key]; }
  };
  const context = {
    Map, Promise, JSON, console, localStorage,
    navigator: { onLine: true },
    window: { firebase: true },
    firebase: { apps: [{}], auth: () => ({ currentUser: { uid: 'test-admin' } }) },
    firebaseConfig: { databaseURL: 'https://example.invalid' },
    CLOUD_KEY_MAP: { stock: 'stock' },
    compactPendingCloudQueue: () => false,
    sanitizeCloudValue: (_key, value) => value,
    dbRef: { update: async () => { throw new Error('simulated Firebase rejection'); } },
    safeGetStorage: (key, fallback) => {
      try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); }
      catch { return fallback; }
    },
    safeSetStorageBatch: entries => { for (const [key, value] of entries) store[key] = value; return true; },
    syncToCloud: async () => false,
    updateRkSyncStatus: () => {},
    showActionMessage: () => {}
  };
  const persist = vm.runInNewContext(code + ';safeSetStorageBatchAndConfirmCloud', context);
  const ok = await persist([['stock', [{ name: 'Chair', qty: 9 }]]]);
  assert.equal(ok, false);
  assert.deepEqual(store.stock, [{ name: 'Chair', qty: 12 }]);
});


test('purchase, vendor, income-expense, invoice and settings mutations require Firebase confirmation', () => {
  const checks = [
    ['async function savePurchaseEntry(event)', 'function loadPurchaseTable()', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function editPurchase(index)', 'async function deletePurchase(index)', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function deletePurchase(index)', 'async function editIncomeExpense(index)', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function editIncomeExpense(index)', 'async function deleteIncomeExpense(index)', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function deleteIncomeExpense(index)', 'function loadCustomerList()', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function saveThirdPartyEntry(event)', 'function getVendorLedgerRate', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function recordThirdPartyPayment(event)', 'function getVendorLedgerRate', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function saveBusinessDocument()', 'function loadBusinessDocument', /await safeSetStorageBatchAndConfirmCloud/],
    ['async function saveBusinessCard()', 'async function printBusinessCard()', /await safeSetStorageBatchAndConfirmCloud/]
  ];
  for (const [start, end, pattern] of checks) {
    const code = sourceBetween(start, end);
    assert.match(code, pattern, start + ' must await Firebase confirmation');
  }
  assert.match(html, /async function editThirdPartyEntry[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /async function deleteThirdPartyEntry[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /async function deleteThirdPartyPayment[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
  assert.match(html, /async function saveSettings[\s\S]*?await safeSetStorageBatchAndConfirmCloud/);
});


test('barcode generation and CSV stock import require confirmed Firebase persistence', () => {
  const barcode = sourceBetween('async function loadRealStockList()', '        function printSingleBarcode');
  const csv = sourceBetween('function importStockFromCSV(event)', '        async function savePurchaseEntry');
  assert.match(barcode, /Promise\.resolve\(safeSetStorageBatchAndConfirmCloud\(\[\['realStockDatabase',stock\]\]\)\)/);
  assert.doesNotMatch(barcode, /await safeSetStorageBatchAndConfirmCloud\(\[\['realStockDatabase',stock\]\]\)/);
  assert.match(barcode, /JSON\.stringify\(stock\)!==originalSnapshot/);
  assert.match(csv, /reader\.onload = async function/);
  assert.match(csv, /await safeSetStorageBatchAndConfirmCloud\(\[\['realStockDatabase',mergeDuplicateStockRows\(stock\)\]\]\)/);
});



test('admin stock supports Hindi and English names plus validated four-digit Item Codes', () => {
  assert.match(html, /id="stockItemName"[^>]*placeholder="Chair"/);
  assert.match(html, /id="stockItemNameHi"/);
  assert.match(html, /id="stockItemCode"[^>]*pattern="\[0-9\]\{4\}"/);
  const save = sourceBetween('async function saveStockItemReal(event)', '        function mergeDuplicateStockRows');
  assert.match(save, /nameHi/);
  assert.match(save, /itemCode/);
  assert.match(save, /\\d\{4\}/);
  assert.match(save, /nameEn:name/);
  assert.match(save, /delete item\.hsn/);
  const edit = sourceBetween('async function editStockItem(index)', '        function cancelStockEdit');
  assert.match(edit, /stockItemNameHi/);
  assert.match(edit, /stockItemCode/);
  assert.match(html, /s\.nameHi\|\|s\.name/);
  assert.match(html, /s\.itemCode/);
});

test('backup restore and uploaded settings images wait for confirmed Firebase persistence', () => {
  const restore = sourceBetween('function restoreFullBackup(event)', '        function resetAllSoftwareData');
  const image = sourceBetween('async function handleImageUpload(event, fieldName)', '        // Browser print may start');
  assert.match(restore, /reader\.onload=async/);
  assert.match(restore, /await safeSetStorageBatchAndConfirmCloud\(entries\)/);
  assert.match(image, /const readAndCompress = file => new Promise/);
  assert.match(image, /await readAndCompress\(file\)/);
  assert.match(image, /await safeSetStorageBatchAndConfirmCloud\(\[\['softwareSettings', settings\]\]\)/);
});


test('customer Hero upload uses exactly one multi-file handler and persists the image carousel', () => {
  const declarations = html.match(/function handleImageUpload\s*\(/g) || [];
  assert.equal(declarations.length, 1, 'a later legacy handler must not override the multi-image uploader');
  const upload = sourceBetween('async function handleImageUpload(event, fieldName)', '        // Browser print may start');
  assert.match(upload, /Array\.from\(input\.files\)/);
  assert.match(upload, /files\.length > 6/);
  assert.match(upload, /settings\.customerHeroImages = combined/);
  assert.match(upload, /getCustomerHeroImages\(settings\)/);
  for (const file of ['index.html', 'public/index.html', 'backend/public/index.html']) {
    const source = fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
    assert.equal((source.match(/function handleImageUpload\s*\(/g) || []).length, 1, file + ' must have exactly one upload handler');
    assert.match(source, /settings\.customerHeroImages = combined/);
  }
});

test('final-return missing records remain isolated by booking item index', () => {
  assert.ok(html.includes("m.itemIndex!==undefined&&m.itemIndex!==null&&Number(m.itemIndex)===idx"));
});

test('third-party payment entry is isolated to the vendor payment ledger', () => {
  const code = sourceBetween('function recordThirdPartyPayment(event)', 'function loadThirdPartyLedger()');
  assert.match(code, /safeSetStorageBatchAndConfirmCloud/);
  assert.match(code, /thirdPartyPayments/);
  assert.match(code, /vendor-payment/);
  assert.match(code, /tpPaymentParty/);
  assert.match(code, /tpPaymentAmount/);
  assert.doesNotMatch(code, /rkPaymentLedger/);
  assert.doesNotMatch(code, /softwareBookings/);
});

test('third-party ledger derives vendor costs, payment due and margin from actual dispatch data', () => {
  const ledgerStart = html.indexOf('function loadThirdPartyLedger()');
  const ledgerEnd = html.indexOf('let activeReturnBookingId', ledgerStart);
  assert.notEqual(ledgerStart, -1);
  assert.ok(ledgerEnd > ledgerStart);
  const code = html.slice(ledgerStart, ledgerEnd);
  assert.match(code, /getDispatchEntryRentalSlices\(booking\)/);
  assert.match(code, /getVendorLedgerRate\(e,item,tpList,'rent'\)/);
  assert.match(code, /getVendorLedgerRate\(null,item,tpList,'missing'\)/);
  assert.match(code, /const vendorCost=vendorRentCost\+vendorMissingLiability/);
  assert.match(code, /const due=Math\.max\(0,vendorCost-paid\)/);
  assert.match(code, /margin=customerRent-vendorCost/);
  assert.match(code, /वेंडर को कुल देय/);
  assert.match(code, /बाकी देय/);
  const vendorRentCost = 2 * 60 * 2;
  const vendorMissingLiability = 1 * 50;
  const vendorCost = vendorRentCost + vendorMissingLiability;
  const customerRent = 2 * 100 * 2;
  const paid = 100;
  assert.equal(vendorRentCost, 240);
  assert.equal(vendorMissingLiability, 50);
  assert.equal(vendorCost, 290);
  assert.equal(customerRent, 400);
  assert.equal(Math.max(0, vendorCost - paid), 190);
  assert.equal(customerRent - vendorCost, 110);
});

test('Android WebView uses the live production backend rather than the retired hostname', () => {
  assert.match(html, /const DEFAULT_BACKEND_API_URL = isHostedWebOrigin \? window\.location\.origin : 'https:\/\/tenthouse2026\.vercel\.app'/);
  assert.match(html, /configured === 'https:\/\/tenthouse2026\.vercel\.app' \? DEFAULT_BACKEND_API_URL : configured/);
  assert.doesNotMatch(html, /https:\/\/tenthouse\.vercel\.app/);
});

test('backend Node engine matches the Node version used by CI and Docker', () => {
  const packageJson = JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'package.json'), 'utf8'));
  const docker = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'Dockerfile'), 'utf8');
  const workflow = fs.readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  const circleci = fs.readFileSync(require('node:path').join(__dirname, '..', '.circleci', 'config.yml'), 'utf8');
  assert.equal(packageJson.engines.node, '24.x');
  assert.match(docker, /FROM node:24-alpine/);
  assert.match(workflow, /node-version: 24/);
  const emulatorJob = workflow.slice(workflow.indexOf('  firebase-emulator:'), workflow.indexOf('  android-build:'));
  assert.ok(emulatorJob.includes('node-version: 24'));

  assert.match(workflow, /npm install --prefix backend/);
  assert.ok(circleci.includes('image: cimg/node:24.12.0'));
});

test('Admin login diagnostics show total, customer-visible, and unrated stock counts', () => {
  assert.match(backend,/stockCatalog:\{total:stockRows\.length,withQuantity:stockWithQuantity\.length,customerVisible:ratedStock\.length,needsRentalRate:stockWithQuantity\.length-ratedStock\.length\}/);
  assert.match(backend,/Number\.isFinite\(single\)&&single>0/);
  assert.match(html,/const stockSummary=dataSummary\.stockCatalog\|\|\{\}/);
  assert.match(html,/ग्राहक सूची में:/);
  assert.match(html,/किराया दर बाकी:/);
});

test('deployment documentation matches the production Local Admin and Firebase security architecture', () => {
  const readme=fs.readFileSync(require('node:path').join(__dirname,'..','README_HI.md'),'utf8');
  const envExample=fs.readFileSync(require('node:path').join(__dirname,'..','backend','.env.example'),'utf8');
  assert.match(readme,/Local Admin Password/);
  assert.match(readme,/database\.rules\.json/);
  assert.match(readme,/Firebase custom-auth ID token/);
  assert.doesNotMatch(readme,/Admin का Google Login अभी Firebase client auth/);
  assert.doesNotMatch(readme,/OTP records और WhatsApp inbox अभी process memory में हैं/);
  assert.match(envExample,/^ADMIN_LOCAL_PASSWORD=/m);
  assert.match(envExample,/Optional shared-token fallback is development-only/);
  assert.match(backend,/if \(!isProd && localToken && configuredLocalToken\)/);
});

test('project boundaries are enforced for Tent House', () => {
  assert.doesNotMatch(html, /Shraddha|shraddha|श्रद्धा|ai-assistant|rk-ai-shell|aiCommandInput|aiAssistantResponse/i);
  assert.ok(!html.includes('/api/ai/'));
  assert.doesNotMatch(backend, /Shraddha|shraddha|श्रद्धा|TENTHOUSE_AI_TRAINING|aiActionProposals|AI_API_KEY|TTS_MODEL/i);
  assert.ok(!backend.includes('/api/ai/'));
});

test('local ADMIN login uses one masked password field and authenticates against the server', () => {
  const gate=sourceBetween('function refreshLocalAdminGate()', 'function returnToCustomerPortal()');
  const panel=html.slice(html.indexOf('id="rkLocalPasswordInput"')-250,html.indexOf('id="rkLocalPasswordInput"')+900);
  assert.match(panel,/id="rkLocalPasswordInput" type="password"/);
  assert.equal((html.match(/id="rkLocalPasswordInput"/g)||[]).length,1);
  assert.match(gate,/input\.maxLength=128/);
  assert.match(gate,/Admin Password दर्ज करें/);
  assert.match(gate,/\/api\/admin\/login/);
  assert.match(gate,/signInWithCustomToken/);
  assert.doesNotMatch(html,/rkLocalPrefixWrap|rkHashLocalPassword/);
});

test('all deployable HTML shells remain byte-identical after the AI chat integration', () => {
  assert.equal(fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'index.html'), 'utf8'), html);
  assert.equal(fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'public', 'index.html'), 'utf8'), html);
  assert.ok(!html.includes('#7fac e738'), 'AI chat CSS must not contain the malformed hex color token.');
});

test('SMS settings expose only providers implemented by the backend and persist the selected OTP channel', () => {
  const settingsStart = html.indexOf('<section class="rk-settings-card rk-settings-sms">');
  const settingsEnd = html.indexOf('</section>', settingsStart);
  assert.notEqual(settingsStart, -1);
  const settings = html.slice(settingsStart, settingsEnd);
  assert.match(settings, /value="msg91"/);
  assert.match(settings, /value="twilio"/);
  assert.doesNotMatch(settings, /value="(?:2factor|fast2sms|custom)"/);
  assert.match(backend, /const hasSavedProvider = Object\.prototype\.hasOwnProperty\.call\(settings, 'smsGatewayProvider'\)/);
  assert.match(backend, /otpSettings\.smsGatewayEnabled !== true/);
  assert.match(backend, /storeGet\('tent_erp_data\/settings'\)/);
  assert.match(backend, /otpSettings\.otpChannel/);
  assert.match(backend, /settings\.smsTemplateId \|\| process\.env\.MSG91_TEMPLATE_ID/);
});

test('settings show a fixed QR code for the Tent House website', () => {
  assert.match(html, /id="rkFixedHostingQrCanvas"/);
  assert.match(html, /value:'https:\/\/tenthouse2026\.vercel\.app'/);
  assert.match(html, /id="rkFixedHostingQrLink" href="https:\/\/tenthouse2026\.vercel\.app"/);
  assert.match(html, /function renderFixedHostingQr\(\)/);
  assert.match(html, /renderFixedHostingQr\(\);/);
  assert.equal((html.match(/id="rkFixedHostingQrCanvas"/g)||[]).length, 1);
});

test('payment gateway settings explain merchant onboarding and keep secrets out of browser storage', () => {
  const start = html.indexOf('<section class="rk-settings-card rk-settings-payment">');
  const end = html.indexOf('<section class="rk-settings-card rk-settings-sms">', start);
  assert.notEqual(start, -1);
  assert.ok(end > start);
  const settings = html.slice(start, end);
  assert.match(settings, /24×7 Advance Payment Verification Setup/);
  assert.match(settings, /razorpay\.com/);
  assert.match(settings, /cashfree\.com/);
  assert.match(settings, /Pending Verification/);
  assert.match(settings, /केवल UTR डालने से भुगतान/);
  assert.match(settings, /Webhook signature/);
  assert.match(settings, /Secret Key, Secret Token और Webhook Secret यहाँ न डालें/);
});


test('rental invoice and dispatch/return slips use GST-free A4 business print layouts with separate stamp dates',()=>{
  assert.match(html,/RENTAL INVOICE \/ किराया बिल/);assert.match(html,/Dispatch No\.:/);assert.match(html,/Return No\.:/);
  assert.match(html,/rkPrintStampHtml\(settings,'dispatchStamp','DISPATCH'/);assert.match(html,/rkPrintStampHtml\(settings,'returnStamp','RECEIVED'/);assert.match(html,/rkPrintStampHtml\(settings,'paidStamp','PAID'/);
  assert.match(html,/rkDefaultStampSvg\(kind,dateText\)/);assert.match(html,/rkDispatchStampPreview/);assert.match(html,/@page\s*\{\s*size:\s*A4\s*;\s*margin:\s*10mm/);
  assert.match(html,/@page\s*\{\s*size:A4 portrait/);const invoiceStart=html.indexOf('function searchBillingCustomer()'),invoiceEnd=html.indexOf('function ',invoiceStart+20);assert.doesNotMatch(html.slice(invoiceStart,invoiceEnd),/GSTIN\s*:/i);
});


test('owner rental inventory syncs all 26 requested items without overwriting existing Firebase quantities',()=>{
  assert.match(html,/const RK_INITIAL_RENTAL_STOCK = \[/);
  const expected=[["Ganji \+ Jhakni",9],["Glass",200],["Chawal Tap",7],["Kawcha",7],["Steel Balti",6],["Kalai Balti",6],["Chawal Chhanna",3],["Chulha",6],["Pani Drum",8],["Table",2],["Glainder Machine",1],["Dhama \+ Dhakkan",7],["Dawla",12],["Chammach",10],["Kadai",2],["RO Kent",2],["Thali Blue",200],["Thali White",300],["Pani Tray",1],["Tray Tin",4],["Tray Plastic",2],["Danda Ganji",4],["Katori",500],["Roti Tawa",1],["Carret",8],["1/2 Drum",2]];
  for(const [name,qty] of expected){assert.ok(html.includes('"name":"'+name+'"'),name+' is in initial stock');assert.ok(html.includes('"qty":'+qty),name+' has the requested quantity');}
  assert.equal((html.match(/"barcode":"ITM-RKSTK\d{3}"/g)||[]).length,26);
  assert.match(html,/if\(!key\|\|byName\.has\(key\)\)continue/);
  assert.match(html,/rows\.push\(item\)/);
  const mergeStart=html.indexOf('function mergeInitialRentalStockRows');
  const seedStart=html.indexOf('async function seedRentalStockOnlyWhenCloudIsEmpty',mergeStart);
  const seedEnd=html.indexOf('function initFirebaseConnection',seedStart);
  const seed=html.slice(mergeStart,seedEnd);
  assert.match(seed,/const rows=normalizeCloudCollection\(current\)/);
  assert.doesNotMatch(seed,/Array\.isArray\(current\) \? current\.slice\(\) : \[\]/);
  assert.match(seed,/markerRef=dbRef\.child\('_meta\/initialRentalStockSeedVersion'\)/);
  assert.match(seed,/const stockRef=dbRef\.child\('stock'\)/);
  assert.match(seed,/const existingRows=normalizeCloudCollection\(stockSnapshot\.val\(\)\)/);
  assert.match(seed,/Number\(markerSnapshot\.val\(\)\)>=1&&existingRows\.length\)return false/);
  assert.match(seed,/if\(Number\(markerSnapshot\.val\(\)\)>=1&&rows\.length\)return/);
  assert.match(seed,/markerRef\.transaction/);
  assert.match(html,/await seedRentalStockOnlyWhenCloudIsEmpty\(\)/);
});


test('initial rental stock merge preserves legacy Firebase rows, existing quantities, and intentional later deletions', () => {
  const context={Object,Array,JSON,Map,Set,String};
  vm.runInNewContext(sourceBetween('function normalizeCloudCollection(value)','function sanitizeCloudSettings(settings)'),context);
  vm.runInNewContext(sourceBetween('function mergeInitialRentalStockRows(current, initialRows)','async function seedRentalStockOnlyWhenCloudIsEmpty()'),context);
  const first=context.mergeInitialRentalStockRows({legacyStock:{name:'Legacy Steel',qty:4}},[
    {name:'Pani Drum',qty:8},{name:'Glass',qty:200}
  ]);
  const plainFirst=JSON.parse(JSON.stringify(first));
  assert.equal(plainFirst.find(row=>row.name==='Legacy Steel').qty,4);
  assert.equal(plainFirst.find(row=>row.name==='Legacy Steel').id,'legacyStock');
  assert.equal(plainFirst.find(row=>row.name==='Pani Drum').qty,8);
  plainFirst.find(row=>row.name==='Pani Drum').qty=6;
  const second=context.mergeInitialRentalStockRows(plainFirst,[
    {name:'Pani Drum',qty:8},{name:'Glass',qty:200},{name:'New Item',qty:1}
  ]);
  const plainSecond=JSON.parse(JSON.stringify(second));
  assert.equal(plainSecond.filter(row=>row.name==='Pani Drum').length,1);
  assert.equal(plainSecond.find(row=>row.name==='Pani Drum').qty,6);
  assert.equal(plainSecond.find(row=>row.name==='New Item').qty,1);
  const afterIntentionalDelete=plainSecond.filter(row=>row.name!=='Glass');
  const third=context.mergeInitialRentalStockRows(afterIntentionalDelete,[]);
  assert.equal(third.some(row=>row.name==='Glass'),false);
});

test('customer advance verification sends the matching WhatsApp payment alert after cloud confirmation', () => {
  const start = html.indexOf('async function verifyCustomerAdvance(');
  const end = html.indexOf('\n        async function editStockItem', start);
  assert.notEqual(start, -1, 'customer advance verification handler must exist');
  assert.ok(end > start, 'customer advance verification handler boundary must exist');
  const handler = html.slice(start, end);
  assert.ok(handler.includes("if(!await safeSetStorageBatchAndConfirmCloud([['softwareBookings',rows]]))return;"), 'alert must only run after Firebase write confirmation');
  assert.ok(handler.includes("if(b.mob)sendWhatsAppMessage(b.id,verified?'payment-verified':'payment-rejected');"), 'verified and rejected advance payments must notify the customer');
});

test('backend blocks switching a finalized customer booking decision until an admin edits the booking', () => {
  const start = backend.indexOf("app.patch('/api/customer/bookings/:id/status'");
  const end = backend.indexOf("app.post('/api/whatsapp/send'", start);
  assert.notEqual(start, -1, 'customer booking decision route must exist');
  assert.notEqual(end, -1, 'customer booking decision route must end before WhatsApp send route');
  const route = backend.slice(start, end);
  assert.match(route, /const finalDecisionStatuses\s*=\s*new Set\(\['Confirmed','Rejected'\]\)/,
    'the route must define the final decision states');
  assert.ok(route.includes('decisionConflict'));
  assert.ok(route.includes("finalDecisionStatuses.has(String(current.status||''))"),
    'the transition must reject switching away from an existing final decision');
  assert.ok(route.includes('Booking decision is already final'));
  assert.ok(backend.includes("status:'Pending',workflowRevision:nextBookingWorkflowRevision(current),updatedAt:new Date().toISOString()"),
    'admin booking edits must reopen the decision by resetting status to Pending and advance its concurrency revision');
});
test('GitHub Actions WhatsApp outbox endpoint strips the Bearer scheme before JWT verification', () => {
  const start = backend.indexOf("app.get('/api/cron/whatsapp-outbox/github-actions'");
  const end = backend.indexOf("app.get('/api/whatsapp/outbox'", start);
  assert.notEqual(start, -1, 'GitHub Actions outbox endpoint must exist');
  assert.notEqual(end, -1, 'GitHub Actions outbox endpoint must end before admin outbox route');
  const route = backend.slice(start, end);
  assert.match(route, /extractBearerToken\(req\.header\('authorization'\)\)/);
  const legacyStart = backend.indexOf("app.get('/api/cron/whatsapp-outbox'");
  const legacyEnd = backend.indexOf("app.get('/api/cron/whatsapp-outbox/github-actions'", legacyStart);
  const legacyRoute = backend.slice(legacyStart, legacyEnd);
  assert.match(legacyRoute, /extractBearerToken\(req\.header\('authorization'\)\)/,
    'the legacy CRON_SECRET endpoint must use the same Bearer parser');
  assert.match(backend, /extractBearerToken } from '\.\/whatsapp\.js'/,
    'the shared parser must accept only a Bearer scheme and whitespace separator');
});


test('offline pending sync never rebases a stale device over a changed Firebase snapshot', () => {
  const protocol=sourceBetween('function stableCloudJson(value)', 'async function commitCloudSyncUpdates');
  const context={Object,Array,JSON,Map,Set};
  vm.runInNewContext(sourceBetween('function normalizeCloudCollection(value)','function sanitizeCloudSettings(settings)'),context);
  vm.runInNewContext(protocol,context);
  const base={stock:[{id:'chair',qty:10,updatedAt:'2026-12-01T00:00:00.000Z'}]};
  const pending={stock:[{id:'chair',qty:7,updatedAt:'2026-12-02T00:00:00.000Z'}]};
  const unchangedRemote={stock:base.stock};
  const baseline={stock:base.stock};
  const queue={stock:pending.stock};
  assert.equal(context.reconcilePendingCloudSnapshot('stock',unchangedRemote.stock,queue,baseline),'safe-to-retry');
  assert.deepEqual({...baseline},{stock:base.stock});
  assert.deepEqual({...queue},{stock:pending.stock});

  const changedRemote=[{id:'chair',qty:8,updatedAt:'2026-12-03T00:00:00.000Z'}];
  const beforeBaseline=JSON.stringify(baseline);
  assert.equal(context.reconcilePendingCloudSnapshot('stock',changedRemote,queue,baseline),'conflict');
  assert.equal(JSON.stringify(baseline),beforeBaseline,'a conflict must not advance the old baseline');
  assert.deepEqual({...queue},{stock:pending.stock},'the offline payload must remain queued');

  const alreadyCommittedQueue={stock:changedRemote};
  const committedBaseline={stock:base.stock};
  assert.equal(context.reconcilePendingCloudSnapshot('stock',changedRemote,alreadyCommittedQueue,committedBaseline),'already-committed');
  assert.equal(Object.hasOwn(alreadyCommittedQueue,'stock'),false);
  assert.deepEqual({...committedBaseline},{stock:changedRemote});
});

test('Admin-origin dispatch and return use the authenticated server workflow and shared stock reservation ledger', () => {
  assert.match(backend,/app\.put\(\['\/api\/customer\/bookings\/:id\/workflow','\/api\/admin\/bookings\/:id\/workflow'\]/);
  const route=sourceBetween("app.put(['/api/customer/bookings/:id/workflow','/api/admin/bookings/:id/workflow']","app.get('/api/customer/bookings/:id/status'");
  assert.match(route,/source:z\.enum\(\['customer-portal','whatsapp','admin'\]\)/);
  assert.match(route,/resolveAdminBookingRecordPath\(req\.params\.id\)/);
  assert.match(route,/reserveCustomerBookingStock\(candidateWorkflowBooking, workflowSource\)/);
  assert.match(route,/if\(!sourceMatches\(current\)\)\{sourceMismatch=true;return false;\}/);
  assert.match(route,/releaseCustomerBookingStockReservation\(req\.params\.id, workflowSource\)/);
  const sync=sourceBetween('async function syncCustomerBookingWorkflow(booking,queueOnFailure=true)','async function flushPendingCustomerWorkflowSync()');
  assert.match(sync,/source==='admin'\?'\/api\/admin\/bookings\/'/);
  const dispatch=sourceBetween('async function completeDispatch(id)','function printDispatchSlip(id)');
  const ret=sourceBetween('async function completeManualReturnProcess()','let currentDocumentItems');
  assert.match(dispatch,/const remoteSaved=await syncCustomerBookingWorkflow\(b,false\)/);
  assert.match(ret,/const remoteSaved=await syncCustomerBookingWorkflow\(b,false\)/);
});

test('customer booking refresh accepts backend operational updates and preserves only omitted legacy fields', () => {\n  const sync=sourceBetween('async function syncCustomerBookingsFromBackend(options={})','async function loadWhatsAppInbox()');\n  assert.match(sync,/Object\.assign\(existing,remote,\{source:remote\.source\|\|existing\.source\|\|'customer-portal'\}\)/);\n  assert.doesNotMatch(sync,/const operational=\{/);\n  assert.doesNotMatch(sync,/for\(const \[field,value\] of Object\.entries\(operational\)\)/);\n  const existing={dispatchEntries:[{qty:1}],returnEntries:[],partPayments:[{id:'old',amount:10}],totalPaid:10};\n  const remote={dispatchEntries:[{qty:3}],returnEntries:[{items:[{qty:2}]}],partPayments:[{id:'new',amount:30}],totalPaid:30};\n  Object.assign(existing,remote);\n  assert.equal(existing.dispatchEntries[0].qty,3);\n  assert.equal(existing.returnEntries[0].items[0].qty,2);\n  assert.equal(existing.partPayments[0].id,'new');\n  assert.equal(existing.totalPaid,30);\n  const legacy={dispatchEntries:[{qty:4}]};Object.assign(legacy,{status:'Confirmed'});\n  assert.equal(legacy.dispatchEntries[0].qty,4);\n});\n\ntest('customer portal bookings refresh automatically on both authenticated admin devices without toast spam', () => {
  const sync=sourceBetween('async function syncCustomerBookingsFromBackend(options={})','async function loadWhatsAppInbox()');
  assert.match(sync,/window\.__rkCustomerBookingSyncInFlight/);
  assert.match(sync,/if\(!silent\|\|added\|\|updated\)showActionMessage/);
  assert.match(sync,/if\(added\|\|updated\|\|!Array\.isArray\(storedLocal\)\)/);
  assert.match(html,/function startCustomerBookingAutoSync\(\)/);
  assert.match(html,/setInterval\(\(\)=>\{/);
  assert.match(html,/\},20000\)/);
  assert.match(html,/syncCustomerBookingsFromBackend\(\{silent:true\}\)/);
  assert.match(html,/startCustomerBookingAutoSync\(\);/);
});

test('three-way sync merges distinct record additions and disjoint fields but rejects competing stock quantities', () => {
  const protocol=sourceBetween('function stableCloudJson(value)', 'async function commitCloudSyncUpdates');
  const context={Object,Array,JSON,Map,Set};
  vm.runInNewContext(sourceBetween('function normalizeCloudCollection(value)','function sanitizeCloudSettings(settings)'),context);
  vm.runInNewContext(protocol,context);
  const base=[{id:'chair',qty:10,note:'base'},{id:'table',qty:4}];
  const local=[{id:'chair',qty:10,note:'local note'},{id:'table',qty:4},{id:'offline-new',qty:2}];
  const remote=[{id:'chair',qty:10,note:'base',location:'warehouse'},{id:'table',qty:4},{id:'server-new',qty:3}];
  const merged=context.mergeCloudValuesThreeWay(base,local,remote);
  assert.equal(merged.ok,true);
  assert.deepEqual(Array.from(merged.value,row=>row.id).sort(),['chair','offline-new','server-new','table']);
  const chair=merged.value.find(row=>row.id==='chair');
  assert.equal(chair.note,'local note');
  assert.equal(chair.location,'warehouse');

  const legacyBase=context.normalizeCloudSyncMergeValue('stock',{
    chair:{name:'Chair',qty:10},table:{name:'Table',qty:4}
  });
  const legacyLocal=context.normalizeCloudSyncMergeValue('stock',[
    {id:'chair',name:'Chair',qty:10},{id:'table',name:'Table',qty:3}
  ]);
  const legacyRemote=context.normalizeCloudSyncMergeValue('stock',{
    chair:{name:'Chair',qty:9},table:{name:'Table',qty:4}
  });
  const legacyMerged=context.mergeCloudValuesThreeWay(legacyBase,legacyLocal,legacyRemote);
  assert.equal(legacyMerged.ok,true,'legacy object-shaped stock rows must normalize before merge');
  assert.equal(legacyMerged.value.find(row=>row.name==='Chair').qty,9);
  assert.equal(legacyMerged.value.find(row=>row.name==='Table').qty,3);

  const staleFormMerge=context.mergeCloudValuesThreeWay(
    [{id:'server-booking',status:'pending'}],
    [{id:'local-booking',status:'pending'}],
    [{id:'server-booking',status:'pending'}]
  );
  assert.equal(staleFormMerge.ok,true);
  assert.deepEqual(Array.from(staleFormMerge.value,row=>row.id).sort(),['local-booking','server-booking'],
    'a stale form snapshot must not delete a row added by another tab/device');

  const competing=context.mergeCloudValuesThreeWay(
    [{id:'chair',qty:10}],
    [{id:'chair',qty:7}],
    [{id:'chair',qty:8}]
  );
  assert.equal(competing.ok,false,'competing quantity changes must not be last-write-wins');
});

test('same-tab Firebase writes use the baseline captured when each local edit occurred', () => {
  assert.match(html,/const expectedBaseline=safeGetStorage\('rkCloudSyncBaseline',\{\}\);[\s\S]*?commitCloudSyncUpdates\(\{\[cloudKey\]:safeValue\},expectedBaseline\)/);
  assert.match(html,/function mergeCloudValuesThreeWay\(base, local, remote, options = \{\}\)/);
  assert.match(html,/normalizeCloudSyncMergeValue\(key,baseline\[key\]\)/);
});

test('failed inventory batch remains locally queued and never replays rollback snapshots', () => {
  const batch=sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        function safeSetStorageBatch(entries)');
  assert.match(batch,/queuePendingCloudBatch\(entries,expectedBaseline\)/);
  assert.match(batch,/if\(queuedBatchId\)/);
  assert.match(batch,/Firebase Sync Pending/);
  assert.doesNotMatch(batch,/syncToCloud\\(key, oldValue\\)/);
  assert.doesNotMatch(batch,/const oldValue = previous === null/);
});

test('offline inventory transitions remain one atomic queued batch until Firebase confirms the whole batch', () => {
  assert.match(html,/function queuePendingCloudBatch\(entries, expectedBaseline\)/);
  assert.match(html,/rkPendingCloudBatches/);
  const flush=sourceBetween('async function flushPendingCloudSync()', "window.addEventListener('online'");
  assert.ok(flush.indexOf("safeGetStorage('rkPendingCloudBatches',[])") < flush.indexOf("for(const [cloudKey,value] of Object.entries(q))"));
  assert.match(html,/commitCloudSyncUpdates\(batch\.updates\|\|\{\},batch\.baseline\|\|\{\}\)/);
  assert.match(html,/पूरा batch सुरक्षित रखा है; कोई आधा update नहीं किया/);
});

test('pending sync with no known baseline remains queued and cannot overwrite existing cloud data', () => {
  const protocol=sourceBetween('function stableCloudJson(value)', 'async function commitCloudSyncUpdates');
  const context={Object,Array,JSON};
  vm.runInNewContext(protocol,context);
  const queue={bookings:[{id:'offline-1'}]},baseline={};
  assert.equal(context.reconcilePendingCloudSnapshot('bookings',[{id:'server-1'}],queue,baseline),'baseline-missing');
  assert.deepEqual({...queue},{bookings:[{id:'offline-1'}]});
  assert.deepEqual({...baseline},{});
});


test('local Admin custom-token UID matches the protected Firebase Rules grant', () => {
  const rules = JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '..', 'database.rules.json'), 'utf8'));
  const loginStart = backend.indexOf("app.post('/api/admin/login'");
  const loginEnd = backend.indexOf("app.get('/api/admin/session'", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart, 'local Admin login route must exist');
  const login = backend.slice(loginStart, loginEnd);
  assert.match(login, /const uid = 'tenthouse-local-admin'/);
  assert.match(login, /ensureAdminGrant\(uid\)/);
  assert.doesNotMatch(login, /adminDb\.ref\('erp_admins\/' \+ uid\)\.set\(true\)/);
  const grantPolicy = fs.readFileSync(require('node:path').join(__dirname, '..', 'backend', 'src', 'admin-grants.js'), 'utf8');
  assert.match(grantPolicy, /current === null \? true : current/);
  assert.match(grantPolicy, /value === true/);
  assert.match(login, /adminAuth\.createCustomToken\(uid, \{ role: 'admin', authMethod: 'local-password' \}\)/);
  assert.equal(rules.rules.tent_erp_data['.read'], "auth != null && root.child('erp_admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.tent_erp_data['.write'], "auth != null && root.child('erp_admins').child(auth.uid).val() === true");
  assert.match(html, /firebase\.auth\(\)\.signInWithCustomToken\(data\.customToken\)/);
  assert.doesNotMatch(JSON.stringify(rules), /\.read"\s*:\s*true|\.write"\s*:\s*true/);
});

test('admin booking refresh preserves customer portal bookings and keeps source-scoped IDs distinct', () => {
  const context={Object,Array,Set,String};
  vm.runInNewContext(sourceBetween('function normalizeCloudCollection(value)','function sanitizeCloudSettings(settings)'),context);
  const admin=[{id:'1001',name:'Admin Customer'}];
  const current=[
    {id:'1001',name:'Portal Customer',source:'customer-portal'},
    {id:'1002',name:'WhatsApp Customer',source:'whatsapp'}
  ];
  const merged=context.mergeCustomerPortalBookings(admin,current);
  assert.equal(merged.length,3);
  assert.ok(merged.some(row=>row.id==='1001'&&row.name==='Admin Customer'));
  assert.ok(merged.some(row=>row.id==='1001'&&row.name==='Portal Customer'&&row.source==='customer-portal'));
  assert.ok(merged.some(row=>row.id==='1002'&&row.source==='whatsapp'));
  const refresh=html.slice(html.indexOf("dbRef.on('value'"),html.indexOf("function renderFixedHostingQr"));
  assert.match(refresh,/mergeCustomerPortalBookings\(normalized,safeGetStorage\('softwareBookings',\[\]\)\)/);
  assert.match(html,/mergeCustomerPortalBookings\(normalizedValue,safeGetStorage\('softwareBookings',\[\]\)\)/);
  assert.match(html,/const bookingKey=item=>\(\['customer-portal','whatsapp'\]/);
});


test('all deployed service workers stay synchronized and never cache dynamic ERP API data', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8'), root);
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'backend', 'public', 'sw.js'), 'utf8'), root);
  assert.match(root, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(root, /Never cache API or dynamic application data/);
  assert.match(root, /request\.mode === 'navigate'/);
  assert.match(root, /Promise\.allSettled/);
});


test('customer booking serials and durable writes use bounded Firebase REST compare-and-set', () => {
  assert.match(backend, /async function firebaseRestReadWithEtag\(/);
  assert.match(backend, /'X-Firebase-ETag': 'true'/);
  assert.match(backend, /headers\['If-Match'\] = etag/);
  assert.match(backend, /async function firebaseRestCreateIfAbsent\(/);
  assert.match(backend, /Booking serial allocation conflicted repeatedly/);
  const routeStart = backend.indexOf("app.post('/api/customer/bookings'");
  const routeEnd = backend.indexOf("\napp.", routeStart + 10);
  const route = backend.slice(routeStart, routeEnd > routeStart ? routeEnd : undefined);
  assert.match(route, /firebaseRestCreateIfAbsent\('erpPrivate\/utrIndex\//);
  assert.match(route, /firebaseRestCreateIfAbsent\(bookingPath,booking\)/);
  assert.match(route, /firebaseRestConditionalWrite\('erpData\/payments\/advance-/);
});
test('customer booking request IDs are atomically idempotent across concurrent submissions', () => {
  const routeStart=backend.indexOf("app.post('/api/customer/bookings'");
  const routeEnd=backend.indexOf("\napp.",routeStart+10);
  const route=backend.slice(routeStart,routeEnd>routeStart?routeEnd:undefined);
  assert.match(route,/erpPrivate\/customerBookingRequestIndex\/'\+phoneKey\(parsed\.data\.requestId\)/);
  assert.match(route,/const priorIndex=await storeGet\(requestIndexPath\)/);
  assert.match(route,/firebaseRestCreateIfAbsent\(requestIndexPath,\{bookingId:String\(id\),createdAt:booking\.createdAt\}\)/);
  assert.match(route,/idempotent:true/);
  assert.ok(route.indexOf('firebaseRestCreateIfAbsent(bookingPath,booking)')<route.indexOf('firebaseRestCreateIfAbsent(requestIndexPath,{bookingId:String(id),createdAt:booking.createdAt})'));
  assert.ok(route.indexOf("firebaseRestConditionalWrite('erpData/payments/advance-'")<route.indexOf("firebaseRestCreateIfAbsent(requestIndexPath,{bookingId:String(id),createdAt:booking.createdAt})"),
    'the idempotency key is claimed only after the optional payment write succeeds');
  assert.match(route,/firebaseRestDelete\('erpData\/payments\/advance-'\+id\)/);
});

test('new customer bookings queue pending WhatsApp template only after durable booking save', () => {
  const routeStart = backend.indexOf("app.post('/api/customer/bookings'");
  assert.notEqual(routeStart, -1, 'customer booking endpoint must exist');
  const saveIndex = backend.indexOf("const saved=await firebaseRestCreateIfAbsent(bookingPath,booking)", routeStart);
  const pendingAlertIndex = backend.indexOf("await queueCustomerWhatsAppTemplate(booking, 'booking-pending', 'pending', [", routeStart);
  const adminAlertIndex = backend.indexOf("await queueAdminBookingWhatsAppAlert(booking)", routeStart);
  assert.ok(saveIndex > routeStart, 'booking must be durably stored');
  assert.ok(pendingAlertIndex > saveIndex, 'customer pending WhatsApp template must be queued after the booking is stored');
  assert.ok(adminAlertIndex > saveIndex, 'admin booking alert must be queued after the booking is stored');
});

test('customer portal shows only a connectivity dot and keeps the Hindi shop name on one line', () => {
  const start = html.indexOf('id="customerFirstPortal"');
  const end = html.indexOf('id="adminPanel"', start);
  assert.ok(start >= 0 && end > start);
  const portal = html.slice(start, end);
  assert.match(portal, /id="rkCustomerConnectionDot"/);
  assert.match(portal, /class="rk-customer-connection-dot"/);
  assert.match(portal, /id="displayShopName">राधे कृष्ण टेंट हाउस/);
  assert.doesNotMatch(portal, /Online Local Mode|ऑनलाइन लोकल मोड/i);
  assert.match(html, /navigator\.onLine!==false/);
  assert.match(html, /rk-customer-connection-dot\.is-offline/);
  assert.match(html, /#customerFirstPortal #portalShopTitle #displayShopName[\s\S]*?white-space:nowrap/);
});

test('customer wordmark integrates a peacock feather and bansuri ornament on one line', () => {
  const start = html.lastIndexOf('<style id="rk-customer-peacock-flute-ornament-v2">');
  const end = html.indexOf('</style>', start);
  assert.ok(start >= 0 && end > start, 'devotional wordmark ornament styles must exist');
  const style = html.slice(start, end);
  assert.match(style, /#portalShopTitle:before/);
  assert.match(style, /#portalShopTitle:after/);
  assert.match(style, /viewBox='0 0 72 88'/, 'peacock feather SVG must be embedded');
  assert.match(style, /viewBox='0 0 120 38'/, 'bansuri SVG must be embedded');
  assert.match(style, /white-space:nowrap!important/);
  assert.match(style, /font-size:clamp\(12px,5\.9cqi,28px\)!important/);
  assert.match(style, /font-family:'Amita','Tillana','Yatra One'/, 'customer shop name must use Marathi-capable calligraphy fonts');
});

test('dispatch itemized controller is the single owner of booking selection, item table and actions', () => {
  const legacy=sourceBetween('<script id="rk-dispatch-return-billing-toolbar-v1-script">','</script>');
  assert.doesNotMatch(legacy,/dispatchTable|selectedDispatchId|__rkSelectDispatchBooking|completeDispatch|printDispatchSlip/);
  const itemized=sourceBetween('<script id="rk-dispatch-itemized-v2">','</script>');
  assert.match(itemized,/const selectedId=\(\)=>String\(\$\('dispatchSearchId'\)\?\.dataset\?\.selectedBookingId\|\|''\)/);
  assert.match(itemized,/window\.loadDispatchTable=renderItems/);
  assert.match(itemized,/window\.searchDispatchBooking=function\(\)/);
  assert.match(itemized,/function ensureActions\(\)/);
  assert.match(itemized,/completeDispatch\(id\)/);
  assert.match(itemized,/printDispatchSlip\(id\)/);
});

test('dispatch item table renders the selected booking and refreshes after persisted item changes', () => {
  const itemized=sourceBetween('<script id="rk-dispatch-itemized-v2">','</script>');
  assert.match(itemized,/const b=selectedBooking\(\)/);
  assert.match(itemized,/body\.innerHTML=items\.map/);
  assert.match(itemized,/window\.loadDispatchTable=renderItems/);
  const admin=sourceBetween('async function addItemToPendingBookingDispatch()','async function addThirdPartyItemToDispatch()');
  const vendor=sourceBetween('async function addThirdPartyItemToDispatch()','function searchDispatchBooking()');
  assert.match(admin,/safeSetStorageBatchAndConfirmCloud/);
  assert.match(vendor,/safeSetStorageBatchAndConfirmCloud/);
  assert.match(admin,/loadDispatchTable\(\)/);
  assert.match(vendor,/loadDispatchTable\(\)/);
});
test('missing recovery stores booking source and avoids cross-source ID collisions', () => {
  const code = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems = []');
  assert.ok(code.includes('const bookingSource=bookingSourceKey(b)'));
  assert.ok(code.includes("id:bookingSource+'-'+b.id+'-'+idx"));
  assert.ok(code.includes('findMissingBooking(bookings,m)===b'));
  assert.ok(html.includes('id="returnBookingSource"'));
  assert.ok(html.includes("candidates=candidates.filter(row=>bookingSourceKey(row)===selectedSource)"));
  assert.ok(code.includes('bookingSource,itemIndex'));
});

test('legacy missing recovery chooses the only matching booking source and refuses ambiguous duplicates', () => {
  const helper = sourceBetween('function bookingSourceKey(', 'let activeReturnBookingId');
  const bookings = [
    { id: 55, source: 'admin', items: [{ name: 'Chair', source: 'admin' }] },
    { id: 55, source: 'customer-portal', items: [{ name: 'Chair', source: 'admin' }] }
  ];
  const adminRecord = { bookingId: 55, bookingSource: 'admin', itemIndex: 0, item: 'Chair', source: 'admin' };
  const portalRecord = { bookingId: 55, bookingSource: 'customer-portal', itemIndex: 0, item: 'Chair', source: 'admin' };
  const ambiguousRecord = { bookingId: 55, item: 'Chair', source: 'admin' };
  const result = vm.runInNewContext(helper + ';[findMissingBooking(bookings,adminRecord)?.source,findMissingBooking(bookings,portalRecord)?.source,findMissingBooking(bookings,ambiguousRecord)];', {
    bookings, adminRecord, portalRecord, ambiguousRecord
  });
  assert.deepEqual(Array.from(result), ['admin', 'customer-portal', null]);
  assert.notEqual('admin-55-0', 'customer-portal-55-0');
});

test('every admin table uses one shared action toolbar below the table', () => {
  assert.ok(html.includes('/* id="rk-shared-table-actions-v1" */'));
  assert.ok(html.includes('id="rk-shared-table-actions-v1-script"'));
  assert.ok(html.includes('td.rk-row-action-empty{display:none!important}'));
  assert.ok(html.includes('selectRow(table,row)'));
  assert.ok(html.includes('bar.appendChild(control)'));
  assert.ok(html.includes('insertBefore(bar,wrap.nextSibling)'));
  assert.ok(html.includes('rk-action-row-selected'));
  assert.ok(html.includes("closest('#booking-list,[data-no-shared-row-actions]"));
  assert.ok(html.includes("classList.contains('rk-page-action-toolbar')"));
  assert.ok(html.indexOf('rk-shared-table-actions-v1-script') < html.indexOf('rk-final-admin-and-hero-overrides'));
});


test('booking confirm/reject actions are single-flight per booking and backend side effects run only after a committed transition', () => {
  const start = html.indexOf('async function approveBooking(id)');
  const end = html.indexOf('async function deleteBooking(id)', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handlers = html.slice(start, end);
  assert.equal((handlers.match(/decisionLocks\.add\(decisionKey\)/g) || []).length, 2);
  assert.equal((handlers.match(/finally\{decisionLocks\.delete\(decisionKey\);\}/g) || []).length, 2);
  assert.match(handlers, /\['Confirmed','Rejected'\]\.includes\(String\(b\.status\|\|''\)\)/);
  const routeStart = backend.indexOf("app.patch('/api/customer/bookings/:id/status'");
  const routeEnd = backend.indexOf("app.post('/api/whatsapp/send'", routeStart);
  const route = backend.slice(routeStart, routeEnd);
  assert.ok(route.includes("if(existing.status===parsed.data.status)return res.json({ok:true,booking:existing,idempotent:true});"));
  const transitionAt=route.indexOf('const booking=await storeTransitionRecord(path,');
  assert.ok(transitionAt>=0);
  assert.ok(route.indexOf("if (parsed.data.status === 'Confirmed')")>transitionAt);
  assert.ok(route.indexOf("} else if (parsed.data.status === 'Rejected')")>transitionAt);
});

test('Dispatch actions are outside the booking table and preserve selected booking ID resolution', () => {
  const table = sourceBetween('function loadDispatchTable()', 'async function completeDispatch(id)');
  assert.doesNotMatch(table, /completeDispatch\('\$\{escapeJs\(String\(b\.id\)\)\}'\)/);
  assert.doesNotMatch(table, /printDispatchSlip\('\$\{escapeJs\(String\(b\.id\)\)\}'\)/);
  assert.doesNotMatch(table, /sendWhatsAppMessage\('\$\{escapeJs\(String\(b\.id\)\)\}', 'dispatch'\)/);
  assert.match(html, /<thead><tr><th>बुकिंग आईडी<\/th><th>कस्टमर<\/th><th>मोबाइल \/ कॉल<\/th><th>सामान<\/th><th>स्टेटस<\/th><\/tr><\/thead>\s*<tbody id="dispatchTableBody">/);
  assert.match(html, /<tbody id="dispatchTableBody"><tr><td colspan="5"/);
  const toolbar = sourceBetween('function ensureActions(){', 'window.printDispatchSlip=function(id){');
  for (const id of ['rkDispatchComplete','rkDispatchPrint','rkDispatchWhatsApp']) assert.ok(toolbar.includes('id="'+id+'"'));
  assert.ok(toolbar.includes('selectedId()'));
  const resolver = sourceBetween('function resolveDispatchBookingQuery(', 'async function addItemToPendingBookingDispatch()');
  assert.ok(resolver.includes("String(row?.id??'')===String(selectedId)"));
  assert.ok(resolver.includes('row?.bookingNo'));
  assert.ok(resolver.includes('row?.mob'));
  assert.ok(resolver.includes('row?.mobile'));
  const admin = sourceBetween('async function addItemToPendingBookingDispatch()', 'async function addThirdPartyItemToDispatch()');
  const vendor = sourceBetween('async function addThirdPartyItemToDispatch()', 'function searchDispatchBooking()');
  assert.ok(admin.includes('resolveDispatchBookingQuery(searchId,selectedId)'));
  assert.ok(vendor.includes('resolveDispatchBookingQuery(searchId,selectedId)'));
  assert.ok(admin.includes('resolved.multiple') && vendor.includes('resolved.multiple'));
});

test('Return rejects empty PARTIAL entries and prints the selected source booking by ID, booking number, or mobile', () => {
  const ret = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  assert.ok(ret.includes("mode==='PARTIAL'&&!inputs.some(input=>Number(input.value)>0)"));
  const slip = sourceBetween('function printReturnSlip()', 'function calculateDashboardStockShortages');
  assert.ok(slip.includes("String(x.bookingNo||'')===id"));
  assert.ok(slip.includes("bookingSourceKey(x)===selectedSource"));
  assert.ok(slip.includes('candidates.length>1'))
});

test('billing, payment and missing charges resolve bookings by source without cross-source collisions', () => {
  assert.ok(html.includes('function resolveBookingByQuery(query,source=\'\',returnedOnly=false)'));
  assert.ok(html.includes('resolveBookingByQuery(q,selectedSource,true)'));
  assert.ok(html.includes('resolveBookingByQuery(id,source,true)'));
  assert.ok(html.includes('bookingSource:bookingSourceKey(b)'));
  assert.ok(html.includes("bookingSourceKey(x)===String(p.bookingSource||'admin')"));
  const missing=html.slice(html.indexOf('function getMissingChargeTotal('),html.indexOf('function getDispatchEntryRentalSlices('));
  assert.ok(missing.includes('findMissingBooking([booking],row)===booking'));
  const billingSearch=sourceBetween('function searchBillingCustomer()', 'function currentPaymentBooking()');
  assert.ok(billingSearch.includes('findMissingBooking([b],row)===b'));
  const identityHelpers=html.slice(html.indexOf('function bookingSourceKey('),html.indexOf('let activeReturnBookingId='));
  const fixtureBooking={id:'invoice-e2e',source:'customer-portal',items:[{name:'Steel Thali',source:'admin',partyName:''}]};
  const fixtureMissing=[{bookingId:'invoice-e2e',bookingSource:'customer-portal',itemIndex:0,item:'Steel Thali',source:'admin',partyName:'',qty:2,unitCharge:20,penalty:40,resolved:false}];
  const context={safeGetStorage:(key,fallback)=>key==='softwareBookings'?[JSON.parse(JSON.stringify(fixtureBooking))]:key==='missingItemsDatabase'?[JSON.parse(JSON.stringify(fixtureMissing[0]))]:fallback};
  vm.runInNewContext(identityHelpers+'\n'+missing,context);
  assert.equal(context.getMissingChargeTotal(fixtureBooking),40,
    'missing charge matching must work when each localStorage read returns a fresh object graph');
  const invoice=html.slice(html.indexOf('async function applyInvoiceAdjustments('),html.indexOf('// Bill adjustment fields'));
  assert.ok(invoice.includes('bookingSourceKey(x)===bookingSourceKey(b)'));
  assert.ok(invoice.includes("['customer-portal','whatsapp'].includes(bookingSourceKey(b))"));
});

test('billing source selector exposes Admin, Customer Portal and WhatsApp without guessing ambiguous matches', () => {
  assert.ok(html.includes('id="billBookingSource"'));
  assert.ok(html.includes('एक से अधिक बुकिंग मिली हैं। कृपया Booking Source चुनें।'));
  assert.ok(html.includes('id="paymentBookingSource"'));
});

test('online UTR backend requires an existing booking with a matching source', () => {
  const start=backend.indexOf("app.post('/api/payments/record-utr'");
  const end=backend.indexOf("app.get('/api/payments/pending'",start);
  const route=backend.slice(start,end);
  assert.ok(route.includes("bookingSource:z.enum(['admin','customer-portal','whatsapp'])"));
  assert.ok(route.includes("storeList(collection)"));
  assert.ok(route.includes("bookingMatches.length!==1"));
  assert.ok(route.includes("bookingSource||'admin'"));
});


test('dispatch search and add use one normalized booking resolver and retain the selected booking identity', () => {
  const resolver=sourceBetween('function normalizeDispatchBookingLookup(value)', 'async function addItemToPendingBookingDispatch()');
  assert.match(resolver,/bookingNumber/);
  assert.match(resolver,/booking_id/);
  assert.match(resolver,/phones/);
  const search=sourceBetween('function searchDispatchBooking()', '// Offline-capable English-to-Hindi phonetic transliteration');
  assert.match(search,/resolveDispatchBookingQuery\(q\)/);
  assert.match(search,/dataset\.selectedBookingId/);
  const admin=sourceBetween('async function addItemToPendingBookingDispatch()', 'async function addThirdPartyItemToDispatch()');
  const vendor=sourceBetween('async function addThirdPartyItemToDispatch()', 'function searchDispatchBooking()');
  assert.match(admin,/resolveDispatchBookingQuery\(searchId,selectedId\)/);
  assert.match(vendor,/resolveDispatchBookingQuery\(searchId,selectedId\)/);
});

test('stock edits allow zero on-hand quantity while new stock still requires a positive quantity', () => {
  const edit=sourceBetween('function editStockItem(index)', 'function hasOpenStockReturnReference');
  const cancel=sourceBetween('function cancelStockEdit()', 'function hasOpenStockReturnReference');
  const save=sourceBetween('async function saveStockItemReal(event)', 'function mergeDuplicateStockRows');
  assert.ok(edit.includes("document.getElementById('stockItemQty').min='0'"));
  assert.ok(cancel.includes("document.getElementById('stockItemQty').min='1'"));
  assert.match(save,/const minimumQty=editIndex===''\?1:0/);
  assert.match(save,/qty<minimumQty/);
  assert.match(save,/\/api\/admin\/stock\/save/);
  assert.match(save,/expectedItem/);
  assert.match(save,/Stock किसी दूसरे डिवाइस से बदल चुका है/);
});

test('Admin login card uses the customer hero artwork and collapsed sidebar hides its label', () => {
  assert.ok(html.includes("url('./bartan-hero.svg') center/cover no-repeat"));
  assert.ok(html.includes('<img src="./radhe-krishna-logo.svg" alt="राधे कृष्ण टेंट हाउस">'));
  assert.ok(html.includes('#adminPanel .admin-container.sidebar-collapsed #overlayShopName'));
  assert.ok(html.includes('<div class="sidebar-panel-label" aria-label="Admin Panel">Admin Panel</div>'));
  assert.ok(!html.includes('👑 ADMIN PANEL'));
});


test('customer shop name uses final one-line Marathi Devanagari calligraphy styling', () => {
  assert.match(html, /<link href="https:\/\/fonts\.googleapis\.com\/css2\?family=.*Yatra\+One.*display=swap" rel="stylesheet">/);
  const start=html.lastIndexOf('<style id="rk-customer-shop-name-calligraphy-final">');
  const end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'final customer calligraphy style must exist');
  const style=html.slice(start,end);
  assert.match(style, /font-family:'Amita','Tillana','Yatra One','Tiro Devanagari Hindi',serif!important/);
  assert.match(style, /font-size:clamp\(20px,9\.5cqi,40px\)!important/);
  assert.match(style, /white-space:nowrap!important/);
  assert.match(style, /text-overflow:clip!important/);
  assert.match(style, /container-type:inline-size!important/);
});

test('customer payment defaults to Cash and reveals advance amount or QR only for the selected mode', () => {
  const portal=sourceBetween('<!-- Customer Portal -->', '<!-- Admin Panel -->');
  const updater=sourceBetween('function updateDynamicPaymentQR()', 'function togglePaymentFields()');
  const toggler=sourceBetween('function togglePaymentFields()', 'function normalizeDispatchBookingLookup');
  assert.match(portal, /<select id="portalPayMode" onchange="togglePaymentFields\(\)"><option value="Cash"[^>]*>नकद \(Cash\)<\/option><option value="UPI">ऑनलाइन \(UPI\/QR\)<\/option><option value="Advance">एडवांस पेमेंट \(नकद\)<\/option><\/select>/);
  assert.match(portal, /id="onlinePaymentSection" hidden aria-hidden="true"/);
  assert.match(updater, /onlineSelected=document\.getElementById\('portalPayMode'\)\?\.value==='UPI'/);
  assert.match(updater, /section\.hidden=!onlineSelected/);
  assert.match(updater, /utr\.required=shouldRequireUtr/);
  assert.match(toggler, /amountField\.hidden=!amountSelected/);
  assert.match(toggler, /sec\.hidden=!onlineSelected/);
  assert.match(toggler, /sec\.style\.display=onlineSelected\?'block':'none'/);
  assert.match(portal, /id="portalAdvanceAmountField" hidden/);
  assert.match(html, /#onlinePaymentSection\[hidden\]\{display:none!important\}/);
});

test('Admin dashboard branding is displayed once in the responsive top banner', () => {
  const dashboard=sourceBetween('<div id="dashboard" class="page-section active">', '<!-- Master Ledger -->');
  assert.ok(html.includes('class="rk-admin-top-brand"'));
  assert.ok(html.includes('<h1>बर्तन किराया प्रबंधन</h1>'));
  assert.ok(html.includes('राधे कृष्ण टेंट हाउस'));
  assert.ok(html.includes('src="./bartan-hero.svg"'));
  assert.ok(!dashboard.includes('class="rk-admin-hero"'), 'duplicate lower hero must stay removed');
});

test('Customer booking and search actions live in the hero and switch exclusive views', () => {
  assert.ok(html.includes('class="rk-hero-actions"'));
  assert.ok(html.includes('class="rk-hero-cta rk-hero-booking-cta" onclick="setCustomerPanelView(\'booking\')"'));
  assert.ok(html.includes('class="rk-hero-cta rk-hero-search-cta" onclick="setCustomerPanelView(\'track\')"'));
  assert.doesNotMatch(html, /<div class="rk-customer-search-row">/);
  assert.match(html, /portal\.classList\.remove\('rk-view-home','rk-view-booking','rk-view-track','rk-view-developer'\)/);
  assert.match(html, /rk-view-booking \.rk-booking-tracker[\s\S]*?rk-view-track \.rk-customer-form\{\s*display:none!important\}/);
});

test('Customer booking lookup page stays compact and responsive in the final CSS cascade', () => {
  const start=html.lastIndexOf('<style id="rk-customer-view-mode-final-2026-12-15">');
  const end=html.indexOf('</style>',start);
  assert.ok(start>html.lastIndexOf('rk-customer-panel-final-layout-2026-12-15'));
  assert.ok(end>start);
  const css=html.slice(start,end);
  assert.match(css, /rk-view-booking \.rk-booking-tracker\{\s*display:none!important/);
  assert.match(css, /rk-view-track \.rk-customer-form\{\s*display:none!important/);
  assert.match(css, /rk-view-track \.rk-booking-tracker\{[\s\S]*?max-width:660px!important/);
  assert.match(css, /rk-view-track \.rk-tracker-fields\{[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
  assert.match(css, /rk-view-track \.rk-tracker-result:empty\{[\s\S]*?display:none!important/);
});

test('whole app adds keyboard activation, focus visibility, Escape handling and mobile input modes', () => {
  assert.ok(html.includes('id="rk-full-software-keyboard-access-2026"'));
  assert.ok(html.includes("el.setAttribute('tabindex','0')"));
  assert.ok(html.includes("el.setAttribute('role','button')"));
  assert.ok(html.includes("event.key!=='Enter'&&event.key!==' '"));
  assert.ok(html.includes("event.key==='Escape'"));
  assert.ok(html.includes("input.setAttribute('inputmode','tel')"));
  assert.ok(html.includes(':focus-visible'));
});

test('Admin-origin bookings use the same server-side date-aware stock reservation before confirmation', () => {
  assert.match(backend, /app\.patch\('\/api\/admin\/bookings\/:id\/status', authAdmin/);
  assert.match(backend, /reserveCustomerBookingStock\(existing, 'admin'\)/);
  assert.match(backend, /releaseCustomerBookingStockReservation\(req\.params\.id, 'admin'\)/);
  assert.match(html, /async function updateRemoteAdminBookingStatus/);
  const approve=sourceBetween('async function approveBooking(id)', 'async function rejectBooking(id)');
  const reject=sourceBetween('async function rejectBooking(id)', 'async function deleteBooking(id)');
  assert.match(approve, /updateRemoteAdminBookingStatus\(bookingId,'Confirmed'\)/);
  assert.match(reject, /updateRemoteAdminBookingStatus\(id,'Rejected'\)/);
});


test('WhatsApp bookings sync advance verification, dispatch, return and missing recovery to the backend', () => {
  const advance = sourceBetween('async function verifyCustomerAdvance(id,verified)', 'async function editStockItem(index)');
  const dispatch = sourceBetween('async function completeDispatch(id)', 'function printDispatchSlip(id)');
  const recovery = sourceBetween('async function recoverMissingItem(', 'async function completeManualReturnProcess');
  const legacyRecovery = sourceBetween('async function resolveMissingItem(', 'function exportFullBackup()');
  const ret = sourceBetween('async function completeManualReturnProcess()', 'let currentDocumentItems');
  const sourceCheck = /if\(\['customer-portal','whatsapp'\]\.includes\(String\(b\.source\|\|''\)\.trim\(\)\.toLowerCase\(\)\)\)/;
  assert.match(advance, sourceCheck);
  assert.match(dispatch, sourceCheck);
  assert.match(recovery, sourceCheck);
  assert.match(legacyRecovery, /if\(\['customer-portal','whatsapp'\]\.includes\(String\(booking\.source\|\|''\)\.trim\(\)\.toLowerCase\(\)\)\)/);
  assert.match(ret, sourceCheck);
  assert.match(backend, /source:z\.enum\(\['customer-portal','whatsapp'\]\)/);
});


test('hero image uploads do not silently discard newly selected images beyond the six-image limit', () => {
  const heroUpload = sourceBetween('async function handleImageUpload(event, fieldName)', 'function rkDefaultStampSvg(kind,dateText)');
  assert.match(heroUpload, /if\s*\(combined\.length\s*>\s*6\)/);
  assert.match(heroUpload, /पहले से .*Hero फोटो सेव हैं/);
  assert.doesNotMatch(heroUpload, /filter\(\(src, index, all\) => all\.indexOf\(src\) === index\)\.slice\(0,\s*6\)/);
});


test('stock list still renders when barcode metadata cannot be synced to Firebase', () => {
  const start=html.indexOf('async function loadRealStockList()');
  const end=html.indexOf('function printSingleBarcode', start);
  assert.notEqual(start,-1,'stock list renderer must exist');
  assert.notEqual(end,-1,'stock list renderer boundary must exist');
  const renderer=html.slice(start,end);
  assert.ok(renderer.includes('Barcode/स्टॉक परिवर्तन Firebase में सुरक्षित नहीं हुआ; सूची फिर भी दिखाई जा रही है। बाद में दोबारा सेव करें।'), 'barcode sync failure should warn without hiding stock rows');
  assert.ok(renderer.indexOf('let tbody = document.getElementById(\'stockTableBody\')') > renderer.indexOf('safeSetStorageBatchAndConfirmCloud'), 'table rendering must continue after the best-effort barcode save');
  const barcodeSaveStart=renderer.indexOf('if(JSON.stringify(stock)!==originalSnapshot');
  const barcodeSaveEnd=renderer.indexOf('// An older async render',barcodeSaveStart);
  assert.ok(barcodeSaveStart>=0&&barcodeSaveEnd>barcodeSaveStart,'barcode save branch must exist');
  assert.ok(!renderer.slice(barcodeSaveStart,barcodeSaveEnd).includes('return;'),'barcode sync failure must not abort stock list rendering');
});

test('legacy pending queue compaction preserves earliest baselines and latest dataset values before local booking writes', () => {
  const compact=sourceBetween('function compactPendingCloudQueue()', '        function queuePendingCloudBatch(entries, expectedBaseline)');
  assert.match(html,/compactPendingCloudQueue\(\);/);
  assert.match(compact,/stableCloudJson\(value\)===stableCloudJson\(latestUpdates\[key\]\)/);
  assert.match(compact,/if\(!baselineSeen\.has\(key\)\)[\s\S]*?baselineSeen\.add\(key\)[\s\S]*?baseline\[key\]=batch\.baseline\[key\]/);
  assert.match(compact,/updates\[key\]=value/);
  assert.match(compact,/localStorage\.setItem\('rkPendingCloudBatches',JSON\.stringify\(compacted\)\)/);
  const batch=sourceBetween('async function safeSetStorageBatchAndConfirmCloud(entries)', '        // Best-effort multi-key persistence');
  assert.ok(batch.indexOf('compactPendingCloudQueue();') < batch.indexOf('safeSetStorageBatch(entries)'));
});

test('dispatch save failures expose the actual local storage cause instead of a misleading Firebase-only error', () => {
  assert.match(html,/globalThis\.__rkLastStorageError = \{ key, name: e && e\.name/);
  assert.match(html,/failure\.name==='QuotaExceededError'/);
  assert.ok(!html.includes('सामान Firebase में सेव नहीं हुआ; Dispatch सूची अपडेट नहीं की गई।'));
  assert.ok(!html.includes('वेंडर सामान Firebase में सेव नहीं हुआ; Dispatch सूची अपडेट नहीं की गई।'));
});

test('atomic dispatch batches store each dataset payload once and show queued batch keys as pending', () => {
  const queue=sourceBetween('function queuePendingCloudBatch(entries, expectedBaseline)', '        // Keep local writes immediate');
  assert.ok(queue.includes('delete pending[cloudKey];delete pendingBase[cloudKey]'));
  assert.match(queue,/rkPendingCloudBatches/);
  assert.ok(queue.includes('crypto.randomUUID'));
  assert.ok(queue.includes('QuotaExceededError'));
  const status=sourceBetween('function updateRkSyncStatus()', '        // Serialize writes to the same dataset');
  assert.match(status,/rkPendingCloudBatches/);
  assert.ok(status.includes('pendingKeys.add(key)'));
});


test('pending queue compaction never substitutes a later baseline for a missing first baseline', () => {
  const compact=sourceBetween('function compactPendingCloudQueue()', '        function queuePendingCloudBatch(entries, expectedBaseline)');
  const storage=new Map();
  const initial=[
    {id:'first',updates:{stock:{items:[1]}},baseline:{} ,createdAt:'first-time'},
    {id:'second',updates:{stock:{items:[1,2]}},baseline:{stock:{items:[1]}},createdAt:'second-time'}
  ];
  storage.set('rkPendingCloudBatches',JSON.stringify(initial));
  storage.set('rkPendingCloudSync','{}');
  storage.set('rkPendingCloudBase','{}');
  const context={
    safeGetStorage:(key,fallback)=>storage.has(key)?JSON.parse(storage.get(key)):fallback,
    stableCloudJson:value=>JSON.stringify(value),
    localStorage:{setItem:(key,value)=>storage.set(key,String(value))},
    console:{warn:()=>{}},Date
  };
  vm.runInNewContext(compact+'; compactPendingCloudQueue();',context);
  const compacted=JSON.parse(storage.get('rkPendingCloudBatches'));
  assert.equal(compacted.length,1);
  assert.deepEqual(compacted[0].updates.stock,{items:[1,2]});
  assert.equal(Object.prototype.hasOwnProperty.call(compacted[0].baseline,'stock'),false,
    'a later baseline must not replace the missing baseline from the first stock batch');

  const earliest={items:[0]};
  storage.set('rkPendingCloudBatches',JSON.stringify([
    {id:'first',updates:{stock:{items:[1]}},baseline:{stock:earliest}},
    {id:'second',updates:{stock:{items:[1,2]}},baseline:{stock:{items:[1]}}}
  ]));
  vm.runInNewContext(compact+'; compactPendingCloudQueue();',context);
  const secondCompaction=JSON.parse(storage.get('rkPendingCloudBatches'));
  assert.deepEqual(secondCompaction[0].baseline.stock,earliest,
    'the earliest available baseline must be retained unchanged');
});

test('dispatch never invents a ₹500 rent when the stock item has no configured rate',()=>{
  const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/rentPrice:chosenRate, missingCharge:/);
  assert.doesNotMatch(html,/rentPrice:chosenRate>0\?chosenRate:500/);
  assert.doesNotMatch(html,/id="stockItemSetRent"[^>]*placeholder="500"/);
  assert.doesNotMatch(html,/id="stockItemSingleRent"[^>]*placeholder="700"/);
});

test('invoice print removes no-print blocks as DOM nodes instead of truncating nested markup', () => {
  assert.ok(html.includes("const invoiceClone=source.cloneNode(true);"));
  assert.ok(html.includes("invoiceClone.querySelectorAll('.no-print,[data-no-print]')"));
  assert.ok(html.includes('area.replaceChildren(invoiceClone);'));
  assert.doesNotMatch(html, /area\.innerHTML=source\.innerHTML\.replace\(/);
});

test('A4 invoice print preserves readable scale and slip preview hover effects are neutralized', () => {
  const printFn=sourceBetween('async function printWithStampImages(format)', '// Customer login opener');
  assert.match(printFn,/Never shrink an A4 invoice/);
  assert.doesNotMatch(printFn,/availableHeight|availableWidth|fitScale|area\.style\.zoom=String/);
  const cssStart=html.indexOf('<style id="rk-admin-document-visual-system-2026-12-16">');
  const cssEnd=html.indexOf('</style>',cssStart);
  assert.ok(cssStart>=0&&cssEnd>cssStart);
  const css=html.slice(cssStart,cssEnd);
  assert.ok(css.includes('#printableSlipArea .rk-print-document :is(*:hover,*:focus,*:active)'));
  assert.ok(css.includes('font-size:9pt!important;line-height:1.35!important'));
});

test('invoice and slip print use the authoritative isolated document stylesheet', () => {
  const match=html.match(/<style id="rk-admin-document-visual-system-2026-12-16">([\s\S]*?)<\/style>/);
  assert.ok(match,'authoritative document stylesheet exists');
  const css=match[1];
  assert.match(css, /body\.rk-print-isolated>#printableSlipArea\{[^}]*display:block!important/);
  assert.match(css, /body\.rk-print-isolated>#printableSlipArea thead\{display:table-header-group!important/);
  assert.match(css, /body\.rk-print-isolated>#printableSlipArea tr\{break-inside:avoid!important;page-break-inside:avoid!important/);
  assert.match(css, /body\.rk-print-isolated>#printableSlipArea\.rk-print-thermal-80/);
  assert.match(css, /body\.rk-print-isolated>#printableSlipArea\.rk-print-thermal-58/);
  assert.equal((css.split('@media print').length-1),1,'one authoritative document print block');
  assert.doesNotMatch(html, /id="rk-reliable-invoice-slip-print-fix"/);
});


test('TEST booking generates matching dispatch and return slip previews without touching saved bookings', () => {
  const booking={id:'TEST-BOOKING-001',bookingNo:'TEST-001',name:'TEST CUSTOMER',address:'TEST ADDRESS',mob:'9999999999',date:'15/12/2026',actualReturnDate:'15/12/2026',items:[{name:'TEST Thali',qty:2,returnedQty:1,missingQty:0}],dispatchEntries:[{itemIndex:0,itemName:'TEST Thali',qty:2,source:'admin',date:'15/12/2026'}]};
  const area={dataset:{},style:{display:'none'},innerHTML:''};
  const storage={softwareBookings:[booking],softwareSettings:{businessName:'TEST TENT HOUSE',address:'TEST SHOP ADDRESS',contactNo:'9999999999'}};
  const base={safeGetStorage:key=>storage[key]||[],bookingSourceKey:()=> 'admin',escapeHtml:value=>String(value??''),getBookingDisplayNumber:b=>b.bookingNo,getStockHindiName:item=>item.name,rkPrintStampHtml:()=>'<span>TEST STAMP</span>',showActionMessage:()=>{},document:{getElementById:id=>id==='printableSlipArea'?area:null}};
  const dispatch=sourceBetween('function printDispatchSlip(id) {','async function sendWhatsAppMessage');
  const dispatchContext={...base};
  vm.runInNewContext(dispatch+'\nprintDispatchSlip("TEST-BOOKING-001","admin");',dispatchContext);
  assert.equal(area.dataset.printRestore,'dispatch');
  assert.match(area.innerHTML,/DISPATCH SLIP/);
  assert.match(area.innerHTML,/TEST CUSTOMER/);
  assert.match(area.innerHTML,/TEST Thali/);
  assert.ok(area.innerHTML.includes('15/12/2026'));
  const returnCode=sourceBetween('function printReturnSlip(){','function calculateDashboardStockShortages');
  const returnContext={...base,activeReturnBookingId:'TEST-BOOKING-001',activeReturnBookingSource:'admin'};
  vm.runInNewContext(returnCode+'\nprintReturnSlip();',returnContext);
  assert.equal(area.dataset.printRestore,'return');
  assert.match(area.innerHTML,/RETURN RECEIVED SLIP/);
  assert.match(area.innerHTML,/TEST CUSTOMER/);
  assert.match(area.innerHTML,/TEST Thali/);
  assert.ok(area.innerHTML.includes('<td>2</td><td>1</td><td>0</td>'));
  assert.equal(storage.softwareBookings[0],booking,'test rendering must not mutate the saved booking');
});
