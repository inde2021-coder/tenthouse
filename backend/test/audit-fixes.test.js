import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const whatsapp = readFileSync(new URL('../src/whatsapp.js', import.meta.url), 'utf8');

test('Admin Firebase reads subscribe per dataset instead of downloading the whole ERP root on every change', () => {
  assert.doesNotMatch(html, /dbRef\.on\('value'/);
  assert.match(html, /const childRef=dbRef\.child\(cloudKey\)/);
  assert.match(html, /processFirebaseChildSnapshot\(localKey,cloudKey,snapshot\)/);
  assert.match(html, /cloudInitialLoadedKeys\.size>=Object\.keys\(CLOUD_KEY_MAP\)\.length/);
  assert.match(html, /function renderCloudDataset\(localKey\)/);
  assert.match(html, /RK_CLOUD_DATASET_RENDERERS/);
  assert.match(html, /if\(localMerged\)renderCloudDataset\(key\)/);
});

test('Firebase child snapshot keeps the mapped local dataset key in scope through initial sync and render', () => {
  const start = html.indexOf('async function processFirebaseChildSnapshot(localKey,changedCloudKey,snapshot){');
  const end = html.indexOf('\n        }', start);
  assert.ok(start >= 0 && end > start);
  const handler = html.slice(start, end);
  assert.ok(handler.indexOf('const mappedLocalKey=localKey;') < handler.indexOf('applyingCloudSnapshot=true;'));
  assert.ok(handler.includes('localStorage.getItem(mappedLocalKey)'));
  assert.ok(handler.includes('renderCloudDataset(mappedLocalKey)'));
  assert.doesNotMatch(handler, /try\{\s*const mappedLocalKey=localKey;/);
});

test('server Firebase writes use bounded authenticated REST requests in production', () => {
  assert.match(server, /async function firebaseRestWrite\(path, value, \{ method = 'PUT', timeoutMs = 12000 \} = \{\}\)/);
  assert.match(server, /const controller = new AbortController\(\)/);
  assert.match(server, /Firebase database write timed out/);
  assert.match(server, /if \(adminDb\) \{ await firebaseRestWrite\(path, value, \{ method: 'PUT', timeoutMs: 12000 \}\); return value; \}/);
  assert.match(server, /if \(adminDb\) \{ await firebaseRestWrite\(path, null, \{ method: 'DELETE', timeoutMs: 12000 \}\); return; \}/);
});

test('customer WhatsApp templates require explicit names and exact parameter counts', () => {
  assert.match(server, /envName:'WHATSAPP_TEMPLATE_PENDING'/);
  assert.match(server, /reason:'template-not-configured'/);
  assert.match(server, /reason:'template-parameter-count-mismatch'/);
  assert.match(server, /requiredParameters:definition\.parameterCount/);
  assert.doesNotMatch(server, /booking_confirmation_|booking_reject_|bill_inovice|item_dispached/);
  assert.match(html, /s\.whatsappTemplates\[key\]/);
  assert.match(html, /settingWaTemplatePending/);
  assert.match(html, /settingWaTemplateDispatched/);
});

test('WhatsApp PDF sends continue when the Firebase Storage archive bucket is unavailable', () => {
  const start = server.indexOf("app.post('/api/whatsapp/document'");
  const end = server.indexOf("app.post('/api/whatsapp/send'", start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /let archiveSaved=false,archiveError=null/);
  assert.match(route, /catch\(storageError\)/);
  assert.match(route, /const mediaId=await uploadWhatsAppDocumentMedia/);
  assert.match(route, /sent:retried\.sent===true/);
  assert.match(route, /const sent=queued\.sent===true/);
  assert.match(route, /archiveSaved,archiveError/);
  assert.match(route, /\['sent','delivered','read'\]/);
});

test('WhatsApp manual-send UI reports success only when Meta accepted the message', () => {
  assert.match(html, /if\(result\.sent===true\)/);
  assert.match(html, /if\(data\.sent===true\)/);
  assert.match(html, /PDF अभी WhatsApp पर नहीं पहुँची/);
  assert.match(html, /WhatsApp संदेश अभी नहीं भेजा गया/);
});

test('Admin diagnostics report Meta template approval and Storage readiness without exposing secrets', () => {
  const start = server.indexOf("app.get('/api/admin/whatsapp/diagnostics'");
  const end = server.indexOf("app.get('/api/whatsapp/outbox'", start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /WHATSAPP_BUSINESS_ACCOUNT_ID/);
  assert.match(route, /message_templates\?fields=name,status,language,category/);
  assert.match(route, /bucket\.exists\(\)/);
  assert.match(route, /accessTokenConfigured/);
  assert.match(route, /settings\.waBusinessAccountId/);
  assert.match(html, /settingWaBusinessAccountId/);
  assert.doesNotMatch(route, /accessToken:\s*token/);
});

test('WhatsApp PDF idempotency is scoped to recipient and preserves legacy same-recipient retries', () => {
  const start = server.indexOf("app.post('/api/whatsapp/document'");
  const end = server.indexOf("app.post('/api/whatsapp/send'", start);
  const route = server.slice(start, end);
  assert.match(route, /legacyIdempotencyKey\+':'\+normalizedTo/);
  assert.match(route, /normalizeWhatsAppPhone\(legacyExisting\.to\)===normalizedTo/);
  assert.match(route, /existingId=legacyId/);
});

test('Admin-configured WhatsApp Phone Number ID is used by OTP, PDF upload, and queued delivery', () => {
  assert.match(server, /settings\.waPhoneId\);/);
  assert.match(server, /waSettings\.waPhoneId \|\| process\.env\.WHATSAPP_PHONE_NUMBER_ID/);
  assert.match(server, /sendWhatsAppDocument\(item\.to, item\.document\.mediaId, item\.document\.filename \|\| 'document\.pdf', item\.body, item\.phoneNumberId\)/);
  assert.match(server, /sendWhatsAppTemplate\(item\.to, item\.template\.templateName, item\.template\.templateParams \|\| \[\], item\.template\.language \|\| process\.env\.WHATSAPP_BOOKING_TEMPLATE_LANGUAGE \|\| 'hi', item\.phoneNumberId\)/);
  assert.match(server, /uploadWhatsAppDocumentMedia\(buffer,filename,phoneNumberId\)/);
  assert.match(server, /settings\.waPhoneId\|\|process\.env\.WHATSAPP_PHONE_NUMBER_ID/);
});

test('Booking confirmation, Dispatch, Return and bill adjustment automatically send their PDF documents', () => {
  const approve = html.slice(html.indexOf('async function approveBooking('), html.indexOf('async function rejectBooking('));
  const dispatch = html.slice(html.indexOf('async function completeDispatch('), html.indexOf('// Apply Hindi stock labels'));
  const invoice = html.slice(html.indexOf('async function applyInvoiceAdjustments('), html.indexOf('// Bill adjustment fields'));
  const returned = html.slice(html.indexOf('async function completeManualReturnProcess('), html.indexOf('let currentDocumentItems'));
  assert.match(approve, /void sendSelectedBookingSlipPdf\(\)/);
  assert.match(dispatch, /void sendWhatsAppPdfDocument\('dispatch-slip'/);
  assert.match(invoice, /void sendCurrentInvoiceWhatsAppPdf\(\)/);
  assert.match(returned, /void sendWhatsAppPdfDocument\('return-slip'/);
  assert.match(returned, /printReturnSlip\(\)/);
});

test('WhatsApp PDF supports approved DOCUMENT-header templates outside the customer-service text window', () => {
  assert.match(server, /async function sendWhatsAppTemplate\([\s\S]*documentHeader = null/);
  assert.match(server, /buildWhatsAppTemplateComponents\(parameters,documentHeader\)/);
  assert.match(whatsapp, /type: 'header'/);
  assert.match(whatsapp, /type: 'document'/);
  assert.match(server, /item\.document\?\.mediaId && item\.template\?\.documentHeader === true/);
  assert.match(server, /configuredDocumentTemplate\.documentHeader===true/);
  assert.match(server, /templateParams\.length!==definition\.parameterCount/);
  assert.match(server, /supportsDocumentHeader=String\(header\?\.format\|\|''\)\.toUpperCase\(\)==='DOCUMENT'/);
  assert.match(html, /getWhatsAppPdfTemplateParams\(documentType,booking\)/);
  assert.match(html, /templateParams:getWhatsAppPdfTemplateParams\(documentType,booking\)/);
  assert.match(html, /settingWaTemplateConfirmationDocumentHeader/);
  assert.match(html, /settingWaTemplateBillDocumentHeader/);
  assert.match(html, /settingWaTemplateDispatchedDocumentHeader/);
  assert.match(html, /settingWaTemplateReturnedDocumentHeader/);
  assert.match(html, /documentHeader:documentHeader\?\.checked===true/);
  assert.match(html, /documentHeader\.checked=config\.documentHeader===true/);
  assert.match(server, /documentHeaderReady=template\.documentHeaderConfigured===true&&template\.supportsDocumentHeader===true/);
  assert.match(server, /bodyParameterIndexes=\[\.\.\.bodyText\.matchAll/);
  assert.match(server, /parameterCountMatches=template\.actualBodyParameters===template\.requiredBodyParameters/);
  assert.match(server, /value\.parameterCountMatches===true/);
  assert.match(html, /Body Params:/);
});

test('confirmed Firebase batches re-render only the datasets they changed', () => {
  const start = html.indexOf('async function safeSetStorageBatchAndConfirmCloud(entries)');
  const end = html.indexOf('// Best-effort multi-key persistence', start);
  const body = html.slice(start, end);
  assert.match(body, /entries\.forEach\(\(\[key\]\)=>renderCloudDataset\(key\)\)/);
  assert.doesNotMatch(body, /if\(localWasMerged\)loadAllFirebaseData\(\)/);
  assert.match(body, /Firebase में बदलाव की पुष्टि नहीं मिली/);
  assert.doesNotMatch(body, /Inventory batch सुरक्षित queue नहीं हो सका/);
});

test('WhatsApp PDF send readiness is independent from Firebase Storage archive readiness', () => {
  assert.match(server, /configuredFirebaseStorageBucket = String\(process\.env\.FIREBASE_STORAGE_BUCKET \|\| ''\)/);
  assert.match(server, /whatsappPhoneNumberId=String\(otpSettings\?\.waPhoneId\|\|process\.env\.WHATSAPP_PHONE_NUMBER_ID/);
  assert.match(server, /whatsappDocumentReady: !!\(whatsappAccessTokenConfigured && whatsappPhoneNumberId && adminApp && adminDb\)/);
  assert.match(server, /whatsappDocumentArchiveReady: whatsappDocumentArchiveConfigured/);
  assert.match(server, /function firebaseStorageBucketName\(\)/);
  assert.doesNotMatch(server, /FIREBASE_STORAGE_BUCKET \|\| 'rktentonline\.firebasestorage\.app'/);
});
