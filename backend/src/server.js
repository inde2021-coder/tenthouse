/**
 * DEVELOPER NOTE (हिंदी): यह backend का मुख्य Express API entry point है।
 * यहाँ middleware/security headers, Firebase Admin initialization, request validation,
 * authentication/authorization और HTTP routes एक साथ wire होते हैं।
 * बदलाव से पहले route का method/path, Zod schema, auth middleware, database path,
 * response/error status और backend-api/business regression tests खोजें।
 * इस file को छोटा module समझकर isolated replace न करें; इसमें legacy API contracts हैं।
 */
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { parseWhatsAppBookingMessage, whatsappMenuPayload, applyWhatsAppDeliveryStatus, buildWhatsAppProviderError, isWhatsAppProviderAccessBlocked, normalizeWhatsAppPhone, extractBearerToken, buildWhatsAppTemplateComponents, getWhatsAppManualRetryAuditStatus } from './whatsapp.js';
import { isAllowedGitHubActionsClaims } from './github-oidc.js';
import { toPublicCustomerStockItem } from './stock-catalog.js';
import { applyStockItemMutation, applyStockItemDelete, normalizeStockRows, stockIdentity, checkStockReservationAvailability, getUndispatchedReservationItems, checkStockQuantityAgainstReservations, peakReservedQuantity, mergeStockReservationLedger, mergeStockReservationSources, removeUndefinedValues, stockMutationNeedsReservationCheck } from './stock-write.js';
import { grantIfUninitialized, isActiveAdminGrant } from './admin-grants.js';
import { getBookingNotificationBillAmounts } from './booking-billing.js';
import { getWhatsAppPaymentReminderStages, getWhatsAppPaymentReminderDelivery } from './whatsapp-reminders.js';
import { decodeWhatsAppPdfBase64, safeWhatsAppPdfFilename } from './whatsapp-documents.js';
import { getBusinessDate } from './business-date.js';
import { registerAgentRoutes } from './agent-workflows.js';
import { createProviderOrder, fetchProviderOrderStatus, getGatewayCredentialStatus, getGatewayWebhookCredentialStatus, getGatewayWebhookSecret, verifyCashfreeWebhookSignature, verifyPhonePeBasicWebhook, verifyRazorpayWebhookSignature } from './payment-gateways.js';
import { evaluateRequestIdClaim, completeRequestIdClaim, releaseRequestIdClaim } from './request-idempotency.js';
import { createWhatsAppOutboxManualRetryHandler } from './whatsapp-outbox-retry-route.js';
import { createWhatsAppOutboxDocumentDownloadHandler } from './whatsapp-outbox-document-route.js';
import { isWhatsAppOutboxAutomationEnabled } from './whatsapp-automation.js';
import { createWhatsAppOutboxSweepHandler } from './whatsapp-automation-route.js';

const app = express();
const port = Number(process.env.PORT || 8080);
const isProd = process.env.NODE_ENV === 'production';
const deploymentEnvironment = process.env.VERCEL_ENV || (isProd ? 'production' : 'development');
app.disable('x-powered-by');
// Vercel terminates TLS/proxies requests; trust the single platform proxy so rate-limit
// keys use the client address instead of throwing on X-Forwarded-For.
app.set('trust proxy', 1);
// The legacy ERP uses inline scripts and handlers. Google Identity Services (GIS)
// supplies the web Google credential that Firebase exchanges for the Admin session.
// Keep the provider origins explicitly allowed while retaining Helmet protections.
app.use(helmet({
  // Web Admin sign-in uses Google Identity Services and Firebase credential exchange; Android uses Credential Manager.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      fontSrc: ["'self'", 'https:', 'data:'],
      formAction: ["'self'", 'https://wa.me'],
      frameAncestors: ["'self'"],
      frameSrc: ["'self'", 'https://*.firebaseapp.com', 'https://accounts.google.com'],
      imgSrc: ["'self'", 'https:', 'data:', 'blob:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://www.gstatic.com', 'https://cdn.jsdelivr.net', 'https://accounts.google.com', 'https://rktentonline-default-rtdb.firebaseio.com'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com', 'https://accounts.google.com'],
      connectSrc: [
        "'self'",
        'https://*.firebaseio.com', 'wss://*.firebaseio.com',
        'https://*.firebasedatabase.app', 'wss://*.firebasedatabase.app',
        'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com',
        'https://www.googleapis.com', 'https://*.googleapis.com', 'https://accounts.google.com', 'https://oauth2.googleapis.com',
        'https://firebasestorage.googleapis.com',
        'https://generativelanguage.googleapis.com', 'https://graph.facebook.com'
      ],
      mediaSrc: ["'self'", 'https:', 'blob:'],
      workerSrc: ["'self'", 'blob:']
    }
  }
}));
const configuredOrigins = (process.env.PUBLIC_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
// Android WebViewAssetLoader serves the packaged app from this HTTPS origin.
// Firebase ID-token requests still require the server-verified admin UID grant.
const allowedOrigins = new Set([...configuredOrigins, 'https://appassets.androidplatform.net']);
app.use(cors({ origin(origin, cb) { if (!origin || allowedOrigins.has(origin)) return cb(null, true); return cb(null, false); }, methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization'] }));
app.use(express.json({ limit: '4.3mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
const configuredApiLimit = Number.parseInt(process.env.API_RATE_LIMIT_MAX || '60', 10);
const apiRateLimitMax = Number.isSafeInteger(configuredApiLimit) && configuredApiLimit > 0 ? configuredApiLimit : 60;
app.use('/api/', rateLimit({ windowMs: 60_000, limit: apiRateLimitMax, standardHeaders: 'draft-7', legacyHeaders: false }));
// Vercel project root is /backend, so serve the committed frontend from backend/public.
const backendDir = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.resolve(backendDir, '../public'), { index: 'index.html', maxAge: 0 }));
const memoryStore = new Map();
let adminApp = null;
let adminDb = null;
let adminAuth = null;
let adminCredential = null;
let firebaseDatabaseURL = '';
const configuredFirebaseProjectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
const configuredFirebaseStorageBucket = String(process.env.FIREBASE_STORAGE_BUCKET || '').trim();
const isFirebaseDatabaseEmulator = process.env.NODE_ENV !== 'production' && Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST) && configuredFirebaseProjectId.startsWith('demo-');
try {
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const databaseURL = process.env.FIREBASE_DATABASE_URL;
  // Support both a single JSON credential and the split variables already used
  // by the existing Vercel production project. Never log or expose credential data.
  const serviceAccount = serviceAccountJson
    ? JSON.parse(serviceAccountJson)
    : (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
      ? {
          project_id: process.env.FIREBASE_PROJECT_ID,
          client_email: process.env.FIREBASE_CLIENT_EMAIL,
          private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
        }
      : null);
  if (serviceAccount?.project_id && configuredFirebaseProjectId && serviceAccount.project_id !== configuredFirebaseProjectId) {
    throw new Error('Firebase service-account project_id does not match FIREBASE_PROJECT_ID.');
  }
  if (serviceAccount && databaseURL) {
    const storageBucket = configuredFirebaseStorageBucket || String(serviceAccount.storage_bucket || serviceAccount.storageBucket || '').trim();
    adminApp = getApps().length ? getApps()[0] : initializeApp({ credential: cert(serviceAccount), databaseURL, ...(storageBucket ? { storageBucket } : {}) });
    adminCredential = adminApp.options.credential;
    firebaseDatabaseURL = databaseURL.replace(/\/+$/, '');
    adminDb = getDatabase(adminApp);
    adminAuth = getAuth(adminApp);
  } else if (databaseURL && isFirebaseDatabaseEmulator) {
    // Demo-project emulator runs do not need a production service-account key.
    adminApp = getApps().length ? getApps()[0] : initializeApp({ projectId: configuredFirebaseProjectId, databaseURL });
    firebaseDatabaseURL = databaseURL.replace(/\/+$/, '');
    adminDb = getDatabase(adminApp);
    adminAuth = getAuth(adminApp);
  }
} catch (error) {
  console.error('Firebase Admin initialization failed:', error.message);
}

function firebaseStorageBucketName() {
  return configuredFirebaseStorageBucket || String(adminApp?.options?.storageBucket || '').trim();
}

// Use the authenticated HTTPS REST endpoint for small serverless reads. The
// Admin SDK's realtime transport can remain pending for minutes on cold Vercel
// instances; a bounded one-shot request avoids tying up customer requests.
async function firebaseRestGet(path, { timeoutMs = 12000, query = {} } = {}) {
  // Demo-project emulator reads use the Admin SDK directly; they must not request Google OAuth tokens.
  if (isFirebaseDatabaseEmulator) {
    if (!adminDb) throw new Error('Firebase database emulator is not configured.');
    let timeout;
    try {
      const snapshot = await Promise.race([
        adminDb.ref(path).get(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`Firebase database read timed out after ${timeoutMs}ms.`)), timeoutMs);
        })
      ]);
      return snapshot.exists() ? snapshot.val() : null;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (!adminCredential || !firebaseDatabaseURL) throw new Error('Firebase database is not configured.');
  const tokenResult = await adminCredential.getAccessToken();
  const accessToken = tokenResult?.access_token;
  if (!accessToken) throw new Error('Firebase service-account access token is unavailable.');
  const safePath = String(path).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const url = new URL(`${firebaseDatabaseURL}/${safePath}.json`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Firebase database read failed (HTTP ${response.status}).`);
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`Firebase database read timed out after ${timeoutMs}ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
const normalizeOtpPhone = value => { const digits=String(value||'').replace(/\D/g,''); return digits.length===10?'+91'+digits:'+'+digits; };
const phoneKey = value => crypto.createHash('sha256').update(String(value)).digest('hex');
async function firebaseRestWrite(path, value, { method = 'PUT', timeoutMs = 12000 } = {}) {
  if (!adminCredential || !firebaseDatabaseURL) throw new Error('Firebase database is not configured.');
  const tokenResult = await adminCredential.getAccessToken();
  const accessToken = tokenResult?.access_token;
  if (!accessToken) throw new Error('Firebase service-account access token is unavailable.');
  const safePath = String(path).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const url = new URL(`${firebaseDatabaseURL}/${safePath}.json`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', ...(method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }) },
      ...(method === 'DELETE' ? {} : { body: JSON.stringify(value === undefined ? null : value) }),
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Firebase database write failed (HTTP ${response.status})${detail ? ': ' + detail.slice(0, 240) : ''}`);
    }
    return method === 'DELETE' ? undefined : await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`Firebase database write timed out after ${timeoutMs}ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
async function storeGet(path) {
  // Use bounded authenticated REST reads on serverless runtimes. Admin SDK
  // realtime .get() can leave a Vercel invocation pending until its 300s timeout.
  if (adminDb) return await firebaseRestGet(path, { timeoutMs: 12000 });
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  return memoryStore.has(path) ? memoryStore.get(path) : null;
}
async function storeSet(path, value) {
  if (adminDb && isFirebaseDatabaseEmulator) { await adminDb.ref(path).set(value); return value; }
  if (adminDb) { await firebaseRestWrite(path, value, { method: 'PUT', timeoutMs: 12000 }); return value; }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  memoryStore.set(path, value); return value;
}
async function storeDelete(path) {
  if (adminDb && isFirebaseDatabaseEmulator) { await adminDb.ref(path).remove(); return; }
  if (adminDb) { await firebaseRestWrite(path, null, { method: 'DELETE', timeoutMs: 12000 }); return; }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  memoryStore.delete(path);
}
async function storeList(path) {
  const value = await storeGet(path);
  if (value && typeof value === 'object') return Object.values(value);
  // The in-memory development adapter stores full paths as flat keys, unlike RTDB.
  if (!adminDb && !isProd) {
    const prefix = String(path).replace(/\/+$/, '') + '/';
    return [...memoryStore.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, record]) => record);
  }
  return [];
}
function findCustomerBookingEntry(collection, requestedId) {
  const wanted = String(requestedId);
  // Firebase REST can return a numeric-keyed collection as an array.
  // The array index is the actual Realtime Database child key; row.id is
  // only an application identifier and must never be used as the storage key.
  const entries = Array.isArray(collection)
    ? collection.map((row, index) => [String(index), row])
    : collection && typeof collection === 'object'
      ? Object.entries(collection)
      : [];
  return entries.find(([key, row]) =>
    String(key) === wanted ||
    String(row?.id ?? '') === wanted ||
    String(row?.bookingNo ?? '') === wanted
  ) || null;
}
async function resolveCustomerBookingRecordPath(id, source) {
  const base='erpData/customerBookings',recordId=String(id);
  const directPath=base+'/'+recordId,direct=await storeGet(directPath);
  const sourceMatches=record=>!source||String(record?.source||'customer-portal')===String(source);
  const directIdentityMatches=!!direct&&String(direct.id??recordId)===recordId;
  if(directIdentityMatches&&sourceMatches(direct))return {path:directPath};
  const collection=await storeGet(base);
  let entries=Array.isArray(collection)?collection.map((record,index)=>[String(index),record]):Object.entries(collection||{});
  if(!collection&&!adminDb&&!isProd){const prefix=base+'/';entries=[...memoryStore.entries()].filter(([key])=>key.startsWith(prefix)).map(([key,record])=>[key.slice(prefix.length),record]);}
  const matches=entries.filter(([key,record])=>record&&typeof record==='object'&&String(record.id??key)===recordId&&sourceMatches(record));
  if(matches.length===1)return {path:base+'/'+matches[0][0]};
  if(matches.length>1)return {path:null,ambiguous:true};
  if(direct&&!directIdentityMatches)return {path:null,ambiguous:true};
  return direct?{path:directPath,sourceMismatch:!!source}:null;
}
async function listCustomerBookingRecords() {
  const base='erpData/customerBookings',collection=await storeGet(base);
  if(collection&&typeof collection==='object'){
    const entries=Array.isArray(collection)?collection.map((record,index)=>[String(index),record]):Object.entries(collection);
    return entries.filter(([,record])=>record&&typeof record==='object').map(([key,record])=>({...record,id:record.id??key}));
  }
  return (await storeList(base)).filter(record=>record&&typeof record==='object');
}
async function findCustomerBookingByRequestId(requestId) {
  const wanted=String(requestId||'');
  if(!wanted)return null;
  const base='erpData/customerBookings';
  let matches;
  if(isFirebaseDatabaseEmulator){
    const snapshot=await adminDb.ref(base).orderByChild('requestId').equalTo(wanted).limitToFirst(2).get();
    matches=snapshot.exists()?snapshot.val():null;
  }else if(adminDb){
    matches=await firebaseRestGet(base,{timeoutMs:12000,query:{
      orderBy:'"requestId"',equalTo:JSON.stringify(wanted),limitToFirst:'2'
    }});
  }else{
    matches=await storeGet(base);
  }
  const entries=Array.isArray(matches)?matches.map((record,index)=>[String(index),record]):Object.entries(matches||{});
  const rows=entries.filter(([,record])=>record&&typeof record==='object'&&String(record.requestId||'')===wanted);
  if(rows.length>1)throw new Error('इस booking request ID से एक से अधिक रिकॉर्ड मिले; Admin जाँच आवश्यक है।');
  return rows.length?{...rows[0][1],id:rows[0][1].id??rows[0][0]}:null;
}

async function acquireOtpSendLock(phone) {
  const path = 'erpPrivate/otpSendLocks/' + phoneKey(phone);
  const owner = crypto.randomUUID();
  const expiresAt = Date.now() + 30000;
  if (adminDb) {
    const ref = adminDb.ref(path);
    const result = await ref.transaction(current => {
      if (current && Number(current.expiresAt) > Date.now()) return;
      return { owner, expiresAt };
    });
    if (!result.committed) return null;
    return async () => {
      await ref.transaction(current => current?.owner === owner ? null : undefined);
    };
  }
  const current = memoryStore.get(path);
  if (current && Number(current.expiresAt) > Date.now()) return null;
  memoryStore.set(path, { owner, expiresAt });
  return async () => {
    if (memoryStore.get(path)?.owner === owner) memoryStore.delete(path);
  };
}
async function claimOtpSendWindow(phone) {
  const path='erpPrivate/otpSendLimits/'+phoneKey(phone),now=Date.now();
  const next=current=>{
    const start=Number(current?.windowStartedAt)||now;
    const sends=Number(current?.sends)||0;
    if(Number(current?.nextAllowedAt)>now)return {allowed:false,reason:'cooldown'};
    if(now-start>=15*60_000)return {allowed:true,record:{windowStartedAt:now,sends:1,nextAllowedAt:now+30_000}};
    if(sends>=5)return {allowed:false,reason:'limit'};
    return {allowed:true,record:{windowStartedAt:start,sends:sends+1,nextAllowedAt:now+30_000}};
  };
  if(adminDb){
    let decision={allowed:false,reason:'conflict'};
    const result=await adminDb.ref(path).transaction(current=>{decision=next(current);return decision.allowed?decision.record:undefined;});
    return result.committed?{allowed:true}:{allowed:false,reason:decision.reason};
  }
  if(isProd)throw new Error('Persistent Firebase database is not configured.');
  const decision=next(memoryStore.get(path));
  if(decision.allowed)memoryStore.set(path,decision.record);
  return {allowed:decision.allowed,reason:decision.reason};
}
async function consumeOtpAttempt(path, expectedDigest) {
  const now = Date.now();
  const matches = record => {
    if (!record || typeof record.digest !== 'string' || !/^[a-f0-9]{64}$/i.test(record.digest)) return false;
    const actual = Buffer.from(record.digest, 'hex');
    const expected = Buffer.from(expectedDigest, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  };
  if (adminDb) {
    let decision = 'missing';
    const result = await adminDb.ref(path).transaction(current => {
      if (!current) { decision = 'missing'; return; }
      if (Number(current.expires) < now) { decision = 'expired'; return null; }
      if (Number(current.tries || 0) >= 5) { decision = 'locked'; return null; }
      if (matches(current)) { decision = 'verified'; return null; }
      decision = 'invalid';
      return { ...current, tries: Number(current.tries || 0) + 1 };
    });
    if (!result.committed) return { status: result.snapshot?.exists() ? 'conflict' : 'missing' };
    return { status: decision };
  }
  const current = memoryStore.get(path);
  if (!current) return { status: 'missing' };
  if (Number(current.expires) < now) { memoryStore.delete(path); return { status: 'expired' }; }
  if (Number(current.tries || 0) >= 5) { memoryStore.delete(path); return { status: 'locked' }; }
  if (matches(current)) { memoryStore.delete(path); return { status: 'verified' }; }
  memoryStore.set(path, { ...current, tries: Number(current.tries || 0) + 1 });
  return { status: 'invalid' };
}
async function storeTransitionPendingPayment(path, update) {
  if (adminDb) {
    const result = await adminDb.ref(path).transaction(current => {
      if (!current || current.status !== 'pending-verification') return;
      return update(current);
    });
    return result.committed ? result.snapshot.val() : null;
  }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  const current = memoryStore.get(path);
  if (!current || current.status !== 'pending-verification') return null;
  const next = update(current);
  memoryStore.set(path, next);
  return next;
}
async function transactCustomerBookingRequest(path, updater) {
  // Prime the transaction from the durable database. On short-lived Vercel
  // instances the Admin SDK can first invoke an updater with an empty local
  // cache even though the request key already exists in RTDB.
  const transactionSeed = await firebaseRestGet(path, { timeoutMs: 12000 });
  let initialCacheFallbackAvailable = true;
  return adminDb.ref(path).transaction(current => {
    let transactionCurrent = current;
    if ((transactionCurrent === null || transactionCurrent === undefined) && initialCacheFallbackAvailable && transactionSeed !== null) {
      transactionCurrent = transactionSeed;
    }
    initialCacheFallbackAvailable = false;
    return updater(transactionCurrent);
  }, undefined, false);
}

async function claimCustomerBookingRequest(requestId, bookingId) {
  const path = 'erpPrivate/customerBookingRequests/' + requestId;
  const owner = crypto.randomUUID();
  const claim = { bookingId: String(bookingId), owner };
  if (adminDb) {
    const result = await transactCustomerBookingRequest(path, current => {
      const decision = evaluateRequestIdClaim(current, claim);
      return decision.claimed ? decision.record : undefined;
    });
    return { claimed: result.committed, record: result.snapshot?.val() || null, owner, path };
  }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  const decision = evaluateRequestIdClaim(memoryStore.get(path) || null, claim);
  if (decision.claimed) memoryStore.set(path, decision.record);
  return { claimed: decision.claimed, record: decision.record, owner, path };
}
async function completeCustomerBookingRequest(claim) {
  if (!claim) return false;
  if (adminDb) {
    const result = await transactCustomerBookingRequest(claim.path, current =>
      completeRequestIdClaim(current, claim.owner));
    return result.committed;
  }
  const next = completeRequestIdClaim(memoryStore.get(claim.path), claim.owner);
  if (!next) return false;
  memoryStore.set(claim.path, next);
  return true;
}
async function releaseCustomerBookingRequest(claim) {
  if (!claim) return false;
  if (adminDb) {
    const result = await transactCustomerBookingRequest(claim.path, current =>
      releaseRequestIdClaim(current, claim.owner));
    return result.committed;
  }
  const next = releaseRequestIdClaim(memoryStore.get(claim.path), claim.owner);
  if (next === undefined) return false;
  if (next === null) memoryStore.delete(claim.path);
  else memoryStore.set(claim.path, next);
  return true;
}

async function storeCreateIfAbsent(path, value) {
  if (adminDb) {
    const result = await adminDb.ref(path).transaction(current => current === null ? value : undefined);
    return result.committed;
  }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  if (memoryStore.has(path)) return false;
  memoryStore.set(path, value); return true;
}

async function storeTransitionRecord(path, predicate, update) {
  if (adminDb) {
    // Prime the transaction from the authenticated REST read. On Vercel's
    // short-lived instances the Admin SDK may first invoke the updater with
    // an empty local cache even though the record exists in RTDB.
    const transactionSeed = await firebaseRestGet(path, { timeoutMs: 12000 });
    if (!transactionSeed || typeof transactionSeed !== 'object') return null;
    let initialCacheFallbackAvailable = true;
    const result = await adminDb.ref(path).transaction(current => {
      let transactionCurrent = current;
      if ((!transactionCurrent || typeof transactionCurrent !== 'object') && initialCacheFallbackAvailable) {
        initialCacheFallbackAvailable = false;
        transactionCurrent = transactionSeed;
      } else {
        initialCacheFallbackAvailable = false;
      }
      if (!transactionCurrent || typeof transactionCurrent !== 'object' || !predicate(transactionCurrent)) return;
      return update(transactionCurrent);
    });
    return result.committed ? result.snapshot.val() : null;
  }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  const current = memoryStore.get(path);
  if (!predicate(current)) return null;
  const next = update(current);
  memoryStore.set(path, next);
  return next;
}
async function storeTransitionCustomerBooking(requestedId, predicate, update) {
  const collectionPath = 'erpData/customerBookings';
  if (adminDb) {
    // Customer booking IDs are also the Firebase child keys. Read that exact
    // child first: a collection-level REST/SDK read can represent numeric keys
    // as an array (or return a shape that does not preserve the original key),
    // causing a false "not found" even though the direct record path exists.
    const directRef = adminDb.ref(collectionPath + '/' + String(requestedId));
    let bookingRef = directRef;
    // Use the same authenticated REST reader as the public booking lookup;
    // do not depend on an unprimed Admin SDK listener cache in serverless.
    let childValue = await firebaseRestGet(collectionPath + '/' + String(requestedId), { timeoutMs: 12000 });
    let childExists = !!(childValue && typeof childValue === 'object');

    // Compatibility fallback for legacy records whose Firebase child key is
    // different from booking.id, or when the caller supplied a display number.
    if (!childExists) {
      const collectionValue = await firebaseRestGet(collectionPath, { timeoutMs: 12000 });
      const match = findCustomerBookingEntry(collectionValue, requestedId);
      if (!match) return { committed: false, outcome: 'missing', booking: null };
      const [key, initialBooking] = match;
      if (!initialBooking || typeof initialBooking !== 'object') {
        return { committed: false, outcome: 'missing', booking: null };
      }
      bookingRef = adminDb.ref(collectionPath + '/' + key);
      childValue = await firebaseRestGet(collectionPath + '/' + key, { timeoutMs: 12000 });
      childExists = !!(childValue && typeof childValue === 'object');
    }
    if (!childExists) return { committed: false, outcome: 'missing', booking: null };

    // The Admin SDK may invoke a transaction updater once with an empty
    // local cache before it fetches the server value. Seed that first callback
    // from the server read above; if the server subsequently reports null, do
    // not reuse the seed (the record may have been deleted concurrently).
    const transactionSeed = childValue;
    let initialCacheFallbackAvailable = true;
    let beforeStatus = 'unchanged';
    const result = await bookingRef.transaction(current => {
      let transactionCurrent = current;
      if ((!transactionCurrent || typeof transactionCurrent !== 'object') && initialCacheFallbackAvailable) {
        initialCacheFallbackAvailable = false;
        transactionCurrent = transactionSeed;
      } else {
        initialCacheFallbackAvailable = false;
      }
      if (!transactionCurrent || typeof transactionCurrent !== 'object') {
        beforeStatus = 'missing';
        return;
      }
      beforeStatus = 'unchanged';
      if (!predicate(transactionCurrent)) return;
      beforeStatus = 'updated';
      return update(transactionCurrent);
    });
    const booking = result.snapshot?.val() ?? null;
    return {
      committed: result.committed,
      outcome: booking ? beforeStatus : 'missing',
      booking: booking && typeof booking === 'object' ? booking : null
    };
  }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  const prefix = collectionPath + '/';
  const entries = [...memoryStore.entries()].filter(([key]) => key.startsWith(prefix));
  const match = entries.find(([key, booking]) =>
    key.slice(prefix.length) === String(requestedId) ||
    String(booking?.id ?? '') === String(requestedId) ||
    String(booking?.bookingNo ?? '') === String(requestedId)
  );
  if (!match) return { committed: false, outcome: 'missing', booking: null };
  const [path, current] = match;
  if (!predicate(current)) return { committed: false, outcome: 'unchanged', booking: current };
  const booking = update(current);
  memoryStore.set(path, booking);
  return { committed: true, outcome: 'updated', booking };
}

function auditBookingSummary(booking) {
  if (!booking || typeof booking !== 'object') return null;
  return {
    status: booking.status || null,
    advancePaymentStatus: booking.advancePaymentStatus || null,
    advanceAmount: Number(booking.advanceAmount) || 0,
    totalPaid: Number(booking.totalPaid ?? booking.paidAmt) || 0,
    dueAmount: Number(booking.dueAmount) || 0,
    itemCount: Array.isArray(booking.items) ? booking.items.length : 0,
    dispatchedQty: Array.isArray(booking.dispatchEntries) ? booking.dispatchEntries.reduce((n, row) => n + Math.max(0, Number(row.qty) || 0), 0) : 0,
    returnedQty: Array.isArray(booking.items) ? booking.items.reduce((n, row) => n + Math.max(0, Number(row.returnedQty) || 0), 0) : 0,
    missingQty: Array.isArray(booking.items) ? booking.items.reduce((n, row) => n + Math.max(0, Number(row.missingQty) || 0), 0) : 0
  };
}
async function appendAuditEvent({ action, entityType, entityId, phase = 'completed', before = null, after = null, source = 'admin-api', note = '', actor = null }) {
  const id = crypto.randomUUID();
  const event = {
    id, action: String(action).slice(0, 80), entityType: String(entityType).slice(0, 60),
    entityId: String(entityId).slice(0, 100), phase, source,
    actorType: actor?.type || 'system', actorId: actor?.id || null,
    before: before && typeof before === 'object' ? before : null,
    after: after && typeof after === 'object' ? after : null,
    note: String(note || '').slice(0, 300), createdAt: new Date().toISOString()
  };
  const created = await storeCreateIfAbsent('erpData/auditLogs/' + id, event);
  if (!created) throw new Error('Audit event could not be appended.');
  return event;
}

const requireDurableStore = (_req, res, next) => {
  if (!adminDb && isProd) return res.status(503).json({ error: 'Production database is not configured. Set FIREBASE_DATABASE_URL and either FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY before using data APIs.' });
  next();
};
const otpLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, message: { error: 'बहुत अधिक OTP अनुरोध; कुछ देर बाद प्रयास करें।' } });
const otpVerifyLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, message: { verified: false, error: 'बहुत अधिक OTP सत्यापन प्रयास; कुछ देर बाद नया OTP लें।' } });
const whatsappSendLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'WhatsApp संदेश सीमा पूरी हुई; एक मिनट बाद प्रयास करें।' } });
const adminLoginLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 20, skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'बहुत अधिक असफल व्यवस्थापक लॉगिन प्रयास; 10 मिनट बाद पुनः प्रयास करें।' } });
const phoneSchema = z.string().regex(/^\+?[1-9]\d{9,14}$/);
const moneySchema = z.number().finite().positive().max(10_000_000);
// Provision an admin UID only once. A false/revoked grant must never be
// silently re-enabled by signing in again; re-authorization is an explicit
// database-admin action.
async function ensureAdminGrant(uid) {
  const result = await adminDb.ref('erp_admins/' + uid).transaction(current =>
    grantIfUninitialized(current)
  );
  return isActiveAdminGrant(result.snapshot?.val());
}

const authAdmin = async (req, res, next) => {
  try {
    const authorization = String(req.header('authorization') || '');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    const localToken = String(req.header('x-admin-token') || '');
    const configuredLocalToken = String(process.env.ADMIN_API_TOKEN || '');
    if (!isProd && localToken && configuredLocalToken) {
      const supplied = Buffer.from(localToken), configured = Buffer.from(configuredLocalToken);
      if (supplied.length === configured.length && crypto.timingSafeEqual(supplied, configured)) {
        req.actor = { type: 'admin-api-token', id: crypto.createHash('sha256').update(localToken).digest('hex').slice(0, 16) };
        return next();
      }
    }
    if (!match) return res.status(401).json({ error: 'Admin login required.' });
    if (!adminAuth || !adminDb) return res.status(503).json({ error: 'Firebase Admin Auth/Database is not configured.' });
    const decoded = await adminAuth.verifyIdToken(match[1], true);
    const provider = String(decoded.firebase?.sign_in_provider || '');
    const isLocalAdmin = provider === 'custom' && decoded.role === 'admin';
    const isGoogleAdmin = provider === 'google.com' && decoded.email_verified === true;
    if (!isLocalAdmin && !isGoogleAdmin) {
      return res.status(401).json({ error: 'A verified Google or local Admin session is required.' });
    }
    // Only the explicitly configured, verified owner email may bootstrap its own UID.
    // The transaction creates a grant only when the path is absent; it never upgrades
    // an existing false/revoked grant and never trusts a client-supplied email.
    if (isGoogleAdmin) {
      const bootstrapEmail = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
      const verifiedEmail = String(decoded.email || '').trim().toLowerCase();
      if (bootstrapEmail && verifiedEmail && verifiedEmail === bootstrapEmail) {
        await adminDb.ref('erp_admins/' + decoded.uid).transaction(current => current === null ? true : current);
      }
    }
    // Google sign-in is authentication only. A separate server-side UID grant
    // is mandatory before any account can access ERP data or Admin APIs.
    const grant = await firebaseRestGet('erp_admins/' + decoded.uid, { timeoutMs: 8000 });
    if (grant !== true) return res.status(403).json({ error: 'यह Google अकाउंट ERP Admin के रूप में अधिकृत नहीं है। Firebase RTDB में erp_admins/' + decoded.uid + ' पर true grant आवश्यक है।' });
    req.actor = { type: 'firebase-admin', id: decoded.uid, email: null };
    return next();
  } catch (error) {
    const code = String(error?.code || '');
    const status = code.startsWith('auth/') ? 401 : 500;
    if (status === 500) console.error('Admin authentication failed:', error.message);
    return res.status(status).json({ error: status === 401 ? 'Invalid or expired Admin session.' : 'Admin authentication failed.' });
  }
};

// Free Firebase-backed read-only workflow agents; all writes remain on audited ERP routes.
registerAgentRoutes(app, { authAdmin, requireDurableStore, storeGet });

// Test-only payment fixtures are never mounted in production.
if (!isProd && process.env.TENTHOUSE_ENABLE_TEST_FIXTURES === '1') {
  app.post('/__test/seed-payment-booking', authAdmin, async (req,res) => {
    const parsed=z.object({fixture:z.enum(['primary','concurrent','source'])}).strict().safeParse(req.body);
    if(!parsed.success)return res.status(400).json({error:'Invalid test booking fixture.'});
    const fixtures={
      primary:{id:'1234567890123',source:'admin',key:'payment-primary'},
      concurrent:{id:'concurrent-payment-review',source:'admin',key:'payment-concurrent'},
      source:{id:'source-scope-payment',source:'customer-portal',key:'payment-source'}
    };
    const selected=fixtures[parsed.data.fixture];
    const collection=selected.source==='admin'?'tent_erp_data/bookings':'erpData/customerBookings';
    const booking={id:selected.id,source:selected.source,status:'Returned',fullyReturnedAt:new Date().toISOString(),name:'Payment test booking',mob:'9876543210',advanceAmount:0,items:[],partPayments:[]};
    try{
      const created=await storeCreateIfAbsent(collection+'/'+selected.key,booking);
      if(!created)return res.status(409).json({error:'Test booking fixture already exists.'});
      return res.status(201).json({ok:true,booking});
    }catch(error){return res.status(503).json({error:error.message});}
  });
}
// Test-only customer booking fixture; it is never mounted in production.
if (!isProd && process.env.TENTHOUSE_ENABLE_TEST_FIXTURES === '1') {
  app.post('/__test/seed-customer-booking', authAdmin, async (req,res) => {
    const parsed=z.object({id:z.string().regex(/^\d{10,16}$/),source:z.enum(['customer-portal','whatsapp']).default('customer-portal'),recordKey:z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).optional()}).strict().safeParse(req.body);
    if(!parsed.success)return res.status(400).json({error:'Invalid test booking fixture.'});
    const booking={id:parsed.data.id,source:parsed.data.source,name:'Test booking',mob:'9876543210',status:'Pending Approval',advanceAmount:500,items:[],dispatchEntries:[],returnEntries:[],partPayments:[]};
    try{
      const created=await storeCreateIfAbsent('erpData/customerBookings/'+String(parsed.data.recordKey||parsed.data.id),booking);
      if(!created)return res.status(409).json({error:'Test booking fixture already exists.'});
      return res.status(201).json({ok:true,booking});
    }catch(error){return res.status(503).json({error:error.message});}
  });
}
const healthCheck = (_req, res) => res.json({ ok: true, service: 'rk-tent-house-erp-api', time: new Date().toISOString() });
app.get('/health', healthCheck);
app.get('/api/health', healthCheck);
const readinessCheck = async (_req, res) => {
  // In production, verify a real read against RTDB. An initialized Admin
  // Database handle alone does not prove that service-account credentials work.
  let persistentDatabaseReady = false;
  let databaseProbe = 'not_configured';
  if (adminDb) {
    if (!isProd) {
      persistentDatabaseReady = true;
      databaseProbe = 'skipped_non_production';
    } else {
      try {
        await firebaseRestGet('tent_erp_data/stock', { timeoutMs: 12000 });
        persistentDatabaseReady = true;
        databaseProbe = 'passed';
      } catch (error) {
        databaseProbe = 'failed';
        console.error('Firebase readiness probe failed:', error.message);
      }
    }
  }
  const ready = !isProd || persistentDatabaseReady;
  res.status(ready ? 200 : 503).set('Cache-Control', 'no-store').json({
    ok: ready,
    service: 'rk-tent-house-erp-api',
    persistentDatabaseReady,
    databaseProbe,
    environment: deploymentEnvironment
  });
};
app.get('/ready', readinessCheck);
app.get('/api/ready', readinessCheck);
// The Google OAuth Web Client ID is public by design; never expose client secrets here.
app.get('/api/public/google-client-id', (_req, res) => {
  const clientId = String(process.env.GOOGLE_WEB_CLIENT_ID || '').trim();
  if (!clientId || !clientId.endsWith('.apps.googleusercontent.com')) {
    return res.status(503).set('Cache-Control', 'no-store').json({ error: 'GOOGLE_WEB_CLIENT_ID is not configured on the server.' });
  }
  return res.set('Cache-Control', 'no-store').json({ clientId });
});

// Password is stored only as a sensitive Vercel environment variable, never in browser storage or Firebase data.
app.post('/api/admin/login', adminLoginLimiter, async (req, res) => {
  try {
    const expectedPassword = String(process.env.ADMIN_LOCAL_PASSWORD || '');
    if (!expectedPassword || expectedPassword.length < 12) {
      return res.status(503).set('Cache-Control', 'no-store').json({ error: 'ADMIN_LOCAL_PASSWORD is not configured on the Production server.' });
    }
    if (!adminAuth || !adminDb) {
      return res.status(503).set('Cache-Control', 'no-store').json({ error: 'Firebase Admin Auth/Database is not configured.' });
    }
    const suppliedPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const supplied = Buffer.from(suppliedPassword, 'utf8');
    const expected = Buffer.from(expectedPassword, 'utf8');
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      return res.status(401).set('Cache-Control', 'no-store').json({ error: 'Admin Password is incorrect.' });
    }
    const uid = 'tenthouse-local-admin';
    if (!(await ensureAdminGrant(uid))) {
      return res.status(403).set('Cache-Control', 'no-store').json({ error: 'यह Local Admin UID पहले revoke किया गया है। इसे Firebase में स्पष्ट रूप से authorize करें।' });
    }
    const customToken = await adminAuth.createCustomToken(uid, { role: 'admin', authMethod: 'local-password' });
    return res.set('Cache-Control', 'no-store').json({ ok: true, customToken });
  } catch (error) {
    console.error('Local Admin login failed:', error.message);
    return res.status(500).set('Cache-Control', 'no-store').json({ error: 'Admin Login could not be completed.' });
  }
});

// Bootstrap only the verified owner Google identity into the existing custom Admin session.
app.post('/api/admin/google-login', adminLoginLimiter, async (req, res) => {
  try {
    if (!adminAuth || !adminDb) {
      return res.status(503).set('Cache-Control', 'no-store').json({ error: 'Firebase Admin Auth/Database is not configured.' });
    }
    const authorization = String(req.header('authorization') || '');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).set('Cache-Control', 'no-store').json({ error: 'Google sign-in token is required.' });
    const decoded = await adminAuth.verifyIdToken(match[1], true);
    const allowedEmail = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
    const email = String(decoded.email || '').trim().toLowerCase();
    if (!allowedEmail) {
      return res.status(503).set('Cache-Control', 'no-store').json({ error: 'ADMIN_BOOTSTRAP_EMAIL is not configured on the Production server.' });
    }
    if (decoded.firebase?.sign_in_provider !== 'google.com' || decoded.email_verified !== true || !email || email !== allowedEmail) {
      return res.status(403).set('Cache-Control', 'no-store').json({ error: 'यह Google account Admin के लिए अधिकृत नहीं है।' });
    }
    if (!(await ensureAdminGrant(decoded.uid))) {
      return res.status(403).set('Cache-Control', 'no-store').json({ error: 'यह Google Admin UID पहले revoke किया गया है। इसे Firebase में स्पष्ट रूप से authorize करें।' });
    }
    const customToken = await adminAuth.createCustomToken(decoded.uid, { role: 'admin', authMethod: 'google' });
    return res.set('Cache-Control', 'no-store').json({ ok: true, customToken });
  } catch (error) {
    const code = String(error?.code || '');
    const status = code.startsWith('auth/') ? 401 : 500;
    if (status === 500) console.error('Google Admin login failed:', error.message);
    return res.status(status).set('Cache-Control', 'no-store').json({ error: status === 401 ? 'Google sign-in token अमान्य या समाप्त हो गया है।' : 'Google Admin Login पूरा नहीं हो सका।' });
  }
});

// Admin API access requires a Firebase custom-auth ID token and erp_admins/{uid} grant.
// The grant read is performed through bounded REST by authAdmin above.
app.get('/api/admin/session', adminLoginLimiter, authAdmin, (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, scope: 'admin' }));
// Read the shared ERP snapshot through the Admin credential. This is a
// read-only fallback for devices whose Firebase client listener is denied by
// a stale/mismatched RTDB client grant; no database records are changed.
app.get('/api/admin/erp-data', authAdmin, requireDurableStore, async (_req, res) => {
  try {
    const data = await firebaseRestGet('tent_erp_data', { timeoutMs: 20000 });
    return res.set('Cache-Control', 'no-store').json({ ok: true, data: data && typeof data === 'object' ? data : {} });
  } catch (error) {
    console.error('Admin ERP snapshot read failed:', error.message);
    return res.status(503).set('Cache-Control', 'no-store').json({ error: 'Firebase ERP data could not be read by the Admin service.' });
  }
});
app.get('/api/admin/diagnostics/data-summary', authAdmin, requireDurableStore, async (_req, res) => {
  try {
    const [erp, portalBookings] = await Promise.all([
      storeGet('tent_erp_data'),
      storeGet('erpData/customerBookings')
    ]);
    const count = value => Array.isArray(value)
      ? value.length
      : value && typeof value === 'object' ? Object.keys(value).length : 0;
    const type = value => Array.isArray(value) ? 'array'
      : value && typeof value === 'object' ? 'object'
      : value === null || value === undefined ? 'missing' : typeof value;
    const datasets = {};
    for (const key of ['bookings','stock','thirdParty','thirdPartyPayments','purchase','income','settings','missingItems','quotations','taxInvoices','paymentLedger']) {
      const value = erp && typeof erp === 'object' ? erp[key] : null;
      datasets[key] = { exists: value !== null && value !== undefined, type: type(value), count: count(value) };
    }
    const stockValue=erp&&typeof erp==='object'?erp.stock:null;
    const stockRows=Array.isArray(stockValue)?stockValue:Object.values(stockValue||{});
    const stockWithQuantity=stockRows.filter(row=>row&&typeof row==='object'&&Number(row.qty)>0);
    const ratedStock=stockWithQuantity.filter(row=>{
      const single=Number(row.singleRent),bulk=Number(row.setRent);
      return (Number.isFinite(single)&&single>0)||(Number.isFinite(bulk)&&bulk>0);
    });
    return res.set('Cache-Control', 'no-store').json({
      ok: true,
      firebaseRootExists: !!(erp && typeof erp === 'object'),
      datasets,
      stockCatalog:{total:stockRows.length,withQuantity:stockWithQuantity.length,customerVisible:ratedStock.length,needsRentalRate:stockWithQuantity.length-ratedStock.length},
      customerPortalBookings: { exists: portalBookings !== null && portalBookings !== undefined, type: type(portalBookings), count: count(portalBookings) }
    });
  } catch (error) {
    console.error('Admin data summary failed:', error.message);
    return res.status(503).set('Cache-Control', 'no-store').json({ error: 'Firebase data summary could not be read.' });
  }
});
// Stock edits go through a server-side RTDB transaction. The client sends the
// exact row snapshot it edited; stale edits are rejected instead of replacing
// another device's newer quantity or rental rates.
app.post('/api/admin/stock/save', authAdmin, requireDurableStore, async (req, res) => {
  const itemSchema = z.object({
    id: z.union([z.string(), z.number()]).optional(),
    barcode: z.string().trim().min(1).max(80).optional(),
    name: z.string().trim().min(1).max(120),
    nameEn: z.string().trim().min(1).max(120),
    nameHi: z.string().max(120).default(''),
    itemCode: z.string().regex(/^(?:\d{4})?$/).optional(),
    hsn: z.string().max(8).optional(),
    qty: z.number().int().min(0).max(1000000),
    setRent: z.number().finite().min(0).max(1000000),
    singleRent: z.number().finite().min(0).max(1000000),
    missingCharge: z.number().finite().min(0).max(1000000),
    missingUnitPrice: z.number().finite().min(0).max(1000000),
    quality: z.enum(['अच्छा','सामान्य','मरम्मत योग्य','खराब']),
    qualityOptions: z.array(z.string()).max(10).optional()
  }).passthrough();
  const parsed = z.object({
    action: z.enum(['create','update']),
    identity: z.object({ type: z.enum(['barcode','id','name']), value: z.string().min(1).max(120) }).optional(),
    expectedItem: z.record(z.string(), z.unknown()).optional(),
    changedFields: z.array(z.enum(['name','nameEn','nameHi','itemCode','hsn','qty','setRent','singleRent','missingCharge','missingUnitPrice','quality','qualityOptions'])).max(20).optional(),
    item: itemSchema
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Stock विवरण सही नहीं हैं।', details: parsed.error.flatten() });
  if (parsed.data.action === 'update' && (!parsed.data.identity || !parsed.data.expectedItem)) {
    return res.status(400).json({ error: 'पुराना Stock snapshot और पहचान आवश्यक है।' });
  }
  if (parsed.data.action === 'create' && (parsed.data.identity || parsed.data.expectedItem)) {
    return res.status(400).json({ error: 'नए Stock record के साथ पुरानी पहचान नहीं भेजें।' });
  }
  let releaseStockLock = null;
  const needsReservationCheck = stockMutationNeedsReservationCheck(parsed.data);
  try {
    // Price/quality/code-only edits do not affect stock availability. Avoid
    // serializing them behind booking mutations or downloading both full
    // booking collections and the reservation ledger on every save.
    if (needsReservationCheck) {
      releaseStockLock = await acquireStockReservationLock();
      if (!releaseStockLock) return res.status(409).set('Cache-Control','no-store').json({ error: 'अभी Booking/Stock update चल रहा है। कुछ सेकंड बाद फिर प्रयास करें।', code: 'stock_busy' });
    }
    const [currentStockSnapshot, reservationValue, portalBookings, adminBookings] = await Promise.all([
      storeGet('tent_erp_data/stock'),
      needsReservationCheck ? storeGet('erpPrivate/stockReservations') : Promise.resolve(null),
      needsReservationCheck ? storeList('erpData/customerBookings') : Promise.resolve([]),
      needsReservationCheck ? storeList('tent_erp_data/bookings') : Promise.resolve([])
    ]);
    const reservations = needsReservationCheck
      ? mergeStockReservationSources(reservationValue, portalBookings, adminBookings)
      : [];
    let currentStock = currentStockSnapshot;
    if (parsed.data.action === 'update') {
      const existing = (Array.isArray(currentStock) ? currentStock : Object.values(currentStock || {})).find(row => stockIdentity(row, parsed.data.identity));
      if (existing) {
        const oldName = String(existing.name || existing.nameEn || existing.item || '').trim();
        const newName = String(parsed.data.item.name || '').trim();
        if (oldName.toLowerCase() !== newName.toLowerCase() && peakReservedQuantity(oldName, reservations) > 0) {
          return res.status(409).set('Cache-Control','no-store').json({ error: 'इस सामान की Confirmed Booking पहले से आरक्षित है। Booking पूरी होने तक सामान का नाम न बदलें।', code: 'stock_name_reserved' });
        }
      }
    }
    if (needsReservationCheck) {
      const quantityCheck = checkStockQuantityAgainstReservations(parsed.data.item.name, parsed.data.item.qty, reservations);
      if (!quantityCheck.ok) return res.status(409).set('Cache-Control','no-store').json({ error: quantityCheck.error, code: quantityCheck.code, reserved: quantityCheck.reserved });
    }
    let decision = null, saved = null;
    const stockRef = adminDb.ref('tent_erp_data/stock');
    // Seed each cold transaction attempt from a durable REST snapshot. If RTDB
    // aborts without a field-level conflict, refresh once and retry while the
    // stock mutation lock is still held. The mutation helper rechecks edited
    // fields on every callback, so a real concurrent edit is never overwritten.
    for (let attempt = 0; attempt < 2; attempt++) {
      let firstStockCallback = true;
      const transaction = await stockRef.transaction(current => {
        let base = current;
        if ((base === null || base === undefined) && firstStockCallback) base = currentStock ?? [];
        firstStockCallback = false;
        decision = applyStockItemMutation(base, parsed.data);
        if (!decision.ok) return;
        return removeUndefinedValues(decision.items);
      }, undefined, false);
      if (transaction.committed) {
        saved = transaction.snapshot?.val() ?? null;
        break;
      }
      if (!decision?.ok || attempt > 0) break;
      const latest = await storeGet('tent_erp_data/stock');
      const retryDecision = applyStockItemMutation(latest, parsed.data);
      if (!retryDecision.ok) {
        decision = retryDecision;
        break;
      }
      currentStock = latest;
      console.warn('Stock transaction did not commit on first attempt; retrying after fresh snapshot.');
    }
    if (!saved) {
      const latest = await storeGet('tent_erp_data/stock');
      const finalDecision = applyStockItemMutation(latest, parsed.data);
      return res.status(409).set('Cache-Control','no-store').json({
        error: finalDecision.ok ? 'Stock update transaction did not commit after retry. Refresh and try again.' : finalDecision.error,
        code: finalDecision.ok ? 'stock_transaction_retry_exhausted' : finalDecision.code || 'concurrent_change'
      });
    }
    const savedItem = parsed.data.action === 'update'
      ? saved.find(row => stockIdentity(row, parsed.data.identity))
      : saved.find(row => row && String(row.barcode || '') === parsed.data.item.barcode);
    try {
      await appendAuditEvent({
        actor: req.actor, action: parsed.data.action === 'create' ? 'stock_item_created' : 'stock_item_updated',
        entityType: 'stock_item', entityId: String(savedItem?.barcode || savedItem?.id || savedItem?.name || ''),
        before: parsed.data.action === 'update' ? { qty: parsed.data.expectedItem.qty, name: parsed.data.expectedItem.name } : null,
        after: { qty: savedItem?.qty, name: savedItem?.name, barcode: savedItem?.barcode },
        note: 'Stock saved through optimistic-concurrency protected server transaction'
      });
    } catch (auditError) {
      console.error('Stock committed but audit append failed:', auditError.message);
    }
    return res.set('Cache-Control','no-store').json({ ok: true, item: savedItem || null, items: saved });
  } catch (error) {
    console.error('Admin stock save failed:', error.message);
    return res.status(503).json({ error: 'Stock Firebase में सुरक्षित नहीं हो सका। कृपया Sync स्थिति जाँचें।' });
  } finally {
    if (releaseStockLock) { try { await releaseStockLock(); } catch (lockError) { console.error('Stock lock release failed:', lockError.message); } }
  }
});

// Stock deletion is a server-side transaction too. It checks the exact row
// snapshot, active reservations and unfinished dispatch/return records before
// removing anything from Firebase.
app.post('/api/admin/stock/delete', authAdmin, requireDurableStore, async (req, res) => {
  const parsed = z.object({
    identity: z.object({ type: z.enum(['barcode','id','name']), value: z.string().min(1).max(120) }),
    expectedItem: z.record(z.string(), z.unknown())
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Stock पहचान और पुराना रिकॉर्ड आवश्यक है।' });
  let releaseStockLock = null;
  try {
    releaseStockLock = await acquireStockReservationLock();
    if (!releaseStockLock) return res.status(409).set('Cache-Control','no-store').json({ error: 'अभी Booking/Stock update चल रहा है। कुछ सेकंड बाद फिर प्रयास करें।', code: 'stock_busy' });
    const [stockValue, reservationValue, adminBookings, portalBookings, missingValue] = await Promise.all([
      storeGet('tent_erp_data/stock'),
      storeGet('erpPrivate/stockReservations'),
      storeList('tent_erp_data/bookings'),
      storeList('erpData/customerBookings'),
      storeGet('tent_erp_data/missingItems')
    ]);
    const reservations = mergeStockReservationSources(reservationValue, portalBookings, adminBookings);
    const currentRows = normalizeStockRows(stockValue);
    const target = currentRows.filter(row => stockIdentity(row, parsed.data.identity));
    if (target.length !== 1) return res.status(409).set('Cache-Control','no-store').json({ error: 'स्टॉक रिकॉर्ड नहीं मिला या पहचान दोहराई गई है। सूची रीफ्रेश करें।', code: target.length ? 'ambiguous_identity' : 'not_found' });
    const itemName = String(target[0].name || target[0].nameEn || target[0].item || '').trim().toLowerCase();
    if (peakReservedQuantity(itemName, reservations) > 0) {
      return res.status(409).set('Cache-Control','no-store').json({ error: 'इस सामान की Confirmed Booking/Stock Reservation अभी खुली है। Dispatch और Return पूरा होने के बाद ही हटाएँ।', code: 'stock_reserved' });
    }
    const bookings = [...adminBookings, ...portalBookings];
    const openDispatch = bookings.some(booking => (Array.isArray(booking?.items) ? booking.items : []).some((entry, index) => {
      if (String(entry?.source || 'admin') === 'third-party' || String(entry?.name || '').trim().toLowerCase() !== itemName) return false;
      const dispatched = Array.isArray(booking.dispatchEntries)
        ? booking.dispatchEntries.filter(row => Number(row.itemIndex) === index).reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0)
        : (['Dispatched','Partially Returned'].includes(String(booking.status)) ? Math.max(0, Number(entry.qty) || 0) : 0);
      return dispatched > Math.max(0, Number(entry.returnedQty) || 0);
    }));
    const missingRows = Array.isArray(missingValue) ? missingValue : Object.values(missingValue || {});
    const openMissing = missingRows.some(row => !row?.resolved && Number(row?.qty) > 0 && String(row?.source || 'admin') !== 'third-party' && String(row?.item || row?.name || '').trim().toLowerCase() === itemName);
    if (openDispatch || openMissing) {
      return res.status(409).set('Cache-Control','no-store').json({ error: 'इस सामान का Dispatch/मिसिंग Return अभी खुला है। पहले Return या Missing Recovery पूरी करें।', code: 'stock_return_open' });
    }
    let decision = null, savedValue = null, committed = false, currentStock = stockValue;
    const stockRef = adminDb.ref('tent_erp_data/stock');
    // A transient RTDB transaction abort can occur while the lock is held and the
    // durable REST snapshot is still valid. Refresh once and retry the exact delete;
    // applyStockItemDelete rechecks the caller's expected row before any write.
    for (let attempt = 0; attempt < 2; attempt++) {
      let firstCallback = true;
      const transaction = await stockRef.transaction(current => {
        let base = current;
        if ((base === null || base === undefined) && firstCallback) base = currentStock ?? [];
        firstCallback = false;
        decision = applyStockItemDelete(base, parsed.data);
        if (!decision.ok) return;
        return removeUndefinedValues(decision.items);
      }, undefined, false);
      if (transaction.committed) {
        committed = true;
        savedValue = transaction.snapshot?.val() ?? null;
        break;
      }
      if (!decision?.ok || attempt > 0) break;
      const latest = await storeGet('tent_erp_data/stock');
      const retryDecision = applyStockItemDelete(latest, parsed.data);
      if (!retryDecision.ok) {
        decision = retryDecision;
        break;
      }
      currentStock = latest;
      console.warn('Stock delete transaction did not commit on first attempt; retrying after fresh snapshot.');
    }
    if (!committed) {
      const latest = await storeGet('tent_erp_data/stock');
      const finalDecision = applyStockItemDelete(latest, parsed.data);
      return res.status(409).set('Cache-Control','no-store').json({
        error: finalDecision.ok ? 'Stock delete transaction did not commit after retry. Refresh and try again.' : finalDecision.error,
        code: finalDecision.ok ? 'stock_delete_transaction_retry_exhausted' : finalDecision.code || 'concurrent_change'
      });
    }
    // RTDB represents an empty array as null after the final row is deleted.
    const saved = savedValue === null ? [] : normalizeStockRows(savedValue);
    try {
      await appendAuditEvent({
        actor: req.actor, action: 'stock_item_deleted', entityType: 'stock_item',
        entityId: String(target[0].barcode || target[0].id || target[0].name || ''),
        before: { name: target[0].name, qty: target[0].qty, barcode: target[0].barcode },
        after: null, note: 'Stock deleted through reservation-checked Firebase transaction'
      });
    } catch (auditError) {
      console.error('Stock delete committed but audit append failed:', auditError.message);
    }
    return res.set('Cache-Control','no-store').json({ ok: true, item: target[0], items: normalizeStockRows(saved) });
  } catch (error) {
    console.error('Admin stock delete failed:', error.message);
    return res.status(503).json({ error: 'Stock Firebase से हटाया नहीं जा सका। कृपया Sync स्थिति जाँचें।' });
  } finally {
    if (releaseStockLock) { try { await releaseStockLock(); } catch (lockError) { console.error('Stock lock release failed:', lockError.message); } }
  }
});

// Reports presence/configuration only; never returns secret values.
app.get('/api/diagnostics/providers', authAdmin, async (_req, res) => {
  const otpSettings=await storeGet('tent_erp_data/settings').catch(()=>null);
  const whatsappPhoneNumberId=String(otpSettings?.waPhoneId||process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim();
  const whatsappAccessTokenConfigured=!!String(process.env.WHATSAPP_ACCESS_TOKEN||'').trim();
  const whatsappDocumentArchiveConfigured=!!(adminApp&&firebaseStorageBucketName());
  const provider = String(otpSettings?.smsGatewayProvider || process.env.OTP_PROVIDER || 'none').toLowerCase();
  const secretOk = (process.env.OTP_HMAC_SECRET || '').length >= 32 && !/replace_with|unsafe-dev/i.test(process.env.OTP_HMAC_SECRET || '');
  const templateId=String(otpSettings?.smsTemplateId || process.env.MSG91_TEMPLATE_ID || '').trim();
  const smsEnabled=otpSettings?.smsGatewayEnabled===true;
  const otpReady = provider === 'twilio'
    ? !!(smsEnabled && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER && secretOk)
    : provider === 'msg91'
      ? !!(smsEnabled && process.env.MSG91_AUTH_KEY && templateId && secretOk)
      : provider === 'demo' ? !isProd : false;
  res.json({ ok: true, environment: deploymentEnvironment, otp: { channel:String(otpSettings?.otpChannel||'off'), smsProvider:provider, smsEnabled, verificationTokenRequired:String(otpSettings?.otpChannel||'off')!=='off' }, checks: {
    firebaseAdminAuthReady: !!(adminAuth && adminDb),
    otpHmacSecret: secretOk,
    otpProvider: provider,
    smsOtpReady: otpReady,
    whatsappSendReady: !!(whatsappAccessTokenConfigured && whatsappPhoneNumberId),
    whatsappOtpReady: !!(whatsappAccessTokenConfigured && whatsappPhoneNumberId && (otpSettings?.waOtpTemplate || process.env.WHATSAPP_OTP_TEMPLATE_NAME)),
    whatsappDocumentReady: !!(whatsappAccessTokenConfigured && whatsappPhoneNumberId && adminApp && adminDb),
    whatsappDocumentArchiveReady: whatsappDocumentArchiveConfigured,
    whatsappWebhookReady: !!(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET),
    publicOriginConfigured: allowedOrigins.length > 0,
    persistentDatabaseReady: !!adminDb
  }});
});

async function sendWhatsAppButtons(to, body, buttons, phoneIdOverride) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = String(phoneIdOverride || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneId) throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: String(to).replace(/\D/g, ''),
      type: 'interactive', interactive: {
        type: 'button', body: { text: body },
        action: { buttons: buttons.slice(0, 3).map(button => ({
          type: 'reply', reply: { id: button.id, title: button.title.slice(0, 20) }
        })) }
      }
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw buildWhatsAppProviderError(data, response.status);
  return data;
}

async function sendWhatsAppText(to, body, phoneIdOverride) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN, phoneId = String(phoneIdOverride || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneId) throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/\D/g,''), type: 'text', text: { preview_url: false, body } })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw buildWhatsAppProviderError(data, response.status);
  return data;
}
async function uploadWhatsAppDocumentMedia(buffer, filename, phoneIdOverride) {
  const token=process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId=String(phoneIdOverride||process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim();
  if(!token||!phoneId)throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version=process.env.WHATSAPP_API_VERSION||'v23.0';
  const form=new FormData();
  form.set('messaging_product','whatsapp');
  form.set('type','application/pdf');
  form.set('file',new Blob([buffer],{type:'application/pdf'}),filename);
  const response=await fetch(`https://graph.facebook.com/${version}/${phoneId}/media`,{
    method:'POST',signal:AbortSignal.timeout(45000),
    headers:{Authorization:`Bearer ${token}`},body:form
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.id)throw buildWhatsAppProviderError(data,response.status);
  return data.id;
}
async function downloadWhatsAppOutboxDocument(item) {
  const document = item?.document || {};
  const storagePath = String(document.storagePath || '');
  if (document.archiveSaved === true && /^whatsapp-documents\/[A-Za-z0-9_-]+\/(?:booking-slip|invoice|dispatch-slip|return-slip|quotation|tax-invoice)\/[a-f0-9]{64}\.pdf$/i.test(storagePath)) {
    try {
      const [buffer] = await getStorage(adminApp).bucket(firebaseStorageBucketName() || undefined).file(storagePath).download();
      return buffer;
    } catch (error) {
      console.warn('WhatsApp PDF archive download failed; trying Meta media fallback:', String(error?.message || error).slice(0, 200));
    }
  }
  const mediaId = String(document.mediaId || '').trim();
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!mediaId || !token) throw new Error('PDF Meta media is unavailable and no Firebase archive exists.');
  const version = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const metadataResponse = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000)
  });
  const metadata = await metadataResponse.json().catch(() => ({}));
  if (!metadataResponse.ok || !metadata.url) throw buildWhatsAppProviderError(metadata, metadataResponse.status);
  const fileResponse = await fetch(metadata.url, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000)
  });
  if (!fileResponse.ok) throw new Error('Meta PDF media download failed with HTTP ' + fileResponse.status + '.');
  return Buffer.from(await fileResponse.arrayBuffer());
}

async function sendWhatsAppDocument(to, mediaId, filename, caption='', phoneIdOverride) {
  const token=process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId=String(phoneIdOverride||process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim();
  if(!token||!phoneId)throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version=process.env.WHATSAPP_API_VERSION||'v23.0';
  const response=await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`,{
    method:'POST',signal:AbortSignal.timeout(20000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:String(to).replace(/\D/g,''),type:'document',document:{id:mediaId,filename:String(filename).slice(0,120),...(caption?{caption:String(caption).slice(0,1024)}:{})}})
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw buildWhatsAppProviderError(data,response.status);
  return data;
}
async function sendWhatsAppTemplate(to, templateName, parameters = [], language = 'hi', phoneIdOverride, documentHeader = null) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = String(phoneIdOverride || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneId) throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method:'POST', signal:AbortSignal.timeout(20000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({
      messaging_product:'whatsapp', recipient_type:'individual', to:String(to).replace(/\D/g,''),
      type:'template', template:{
        name:templateName, language:{code:language},
        ...((documentHeader?.mediaId||parameters.length)?{components:buildWhatsAppTemplateComponents(parameters,documentHeader)}:{})
      }
    })
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw buildWhatsAppProviderError(data,response.status);
  return data;
}
// Meta template names are configurable because each business account has its own
// approved names. Defaults preserve the existing account configuration.
const CUSTOMER_WHATSAPP_TEMPLATES = Object.freeze({
  pending: { envName:'WHATSAPP_TEMPLATE_PENDING', languageEnv:'WHATSAPP_TEMPLATE_PENDING_LANGUAGE', defaultLanguage:'en', parameterCount:3 },
  confirmation: { envName:'WHATSAPP_TEMPLATE_CONFIRMATION', languageEnv:'WHATSAPP_TEMPLATE_CONFIRMATION_LANGUAGE', defaultLanguage:'en', parameterCount:2 },
  due: { envName:'WHATSAPP_TEMPLATE_DUE', languageEnv:'WHATSAPP_TEMPLATE_DUE_LANGUAGE', defaultLanguage:'hi', parameterCount:3 },
  rejected: { envName:'WHATSAPP_TEMPLATE_REJECTED', languageEnv:'WHATSAPP_TEMPLATE_REJECTED_LANGUAGE', defaultLanguage:'en', parameterCount:4 },
  bill: { envName:'WHATSAPP_TEMPLATE_BILL', languageEnv:'WHATSAPP_TEMPLATE_BILL_LANGUAGE', defaultLanguage:'hi', parameterCount:5 },
  returned: { envName:'WHATSAPP_TEMPLATE_RETURNED', languageEnv:'WHATSAPP_TEMPLATE_RETURNED_LANGUAGE', defaultLanguage:'hi', parameterCount:4 },
  dispatched: { envName:'WHATSAPP_TEMPLATE_DISPATCHED', languageEnv:'WHATSAPP_TEMPLATE_DISPATCHED_LANGUAGE', defaultLanguage:'hi', parameterCount:3 }
});
async function queueCustomerWhatsAppTemplate(booking, eventKey, templateKey, parameters) {
  if (!booking || !booking.id) return { skipped:true, reason:'missing-booking' };
  const to=normalizeWhatsAppPhone(booking.mob || booking.whatsappFrom);
  if (!to) return { skipped:true, reason:'invalid-customer-mobile' };
  const definition=CUSTOMER_WHATSAPP_TEMPLATES[templateKey];
  if (!definition) return { skipped:true, reason:'unknown-template' };
  let settings={};
  try { settings=await storeGet('tent_erp_data/settings') || {}; }
  catch (error) { console.error('WhatsApp template settings read failed:',error.message); return { skipped:true, reason:'template-settings-unavailable' }; }
  const saved=settings.whatsappTemplates && typeof settings.whatsappTemplates==='object' ? settings.whatsappTemplates[templateKey] || {} : {};
  const templateName=String(saved.name || process.env[definition.envName] || '').trim();
  const language=String(saved.language || process.env[definition.languageEnv] || definition.defaultLanguage).trim();
  if (!templateName) {
    console.warn('WhatsApp customer template skipped: no approved template configured for',templateKey);
    return { skipped:true, reason:'template-not-configured', templateKey, requiredParameters:definition.parameterCount };
  }
  if (!/^[a-z0-9_]{1,512}$/i.test(templateName) || !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(language)) {
    console.warn('WhatsApp customer template skipped: invalid template name/language for',templateKey);
    return { skipped:true, reason:'invalid-template-configuration', templateKey };
  }
  if (!Array.isArray(parameters) || parameters.length !== definition.parameterCount) {
    console.warn('WhatsApp customer template skipped: body parameter count mismatch for',templateKey);
    return { skipped:true, reason:'template-parameter-count-mismatch', templateKey, requiredParameters:definition.parameterCount };
  }
  return queueWhatsAppMessage(
    'customer-template:'+String(booking.id)+':'+String(eventKey),
    to,
    'Tent House booking update',
    null,
    { templateName, templateParams:parameters.map(value=>String(value ?? '-')), language }
  );
}
async function queueBookingWhatsAppAlert(booking, eventKey, message) {
  if (!booking || (booking.source !== 'whatsapp' && !booking.whatsappFrom) || !booking.whatsappFrom) return { skipped:true };
  const templateName=String(process.env.WHATSAPP_BOOKING_TEMPLATE_NAME||'').trim();
  if (templateName) {
    return queueWhatsAppMessage('booking-alert:'+booking.id+':'+eventKey, booking.whatsappFrom, message, null, {
      templateName, templateParams:[booking.bookingNo||booking.id,message,booking.date||''],
      language:String(process.env.WHATSAPP_BOOKING_TEMPLATE_LANGUAGE||'hi')
    });
  }
  return queueWhatsAppMessage('booking-alert:'+booking.id+':'+eventKey, booking.whatsappFrom, message);
}

// Admin alerts are sent only after the customer booking is durably stored.
// Settings are read from the shared Firebase ERP settings node on every booking,
// so changes made in the Admin panel take effect without a backend redeploy.
async function queueAdminBookingWhatsAppAlert(booking) {
  if (!booking || !booking.id) return { skipped:true, reason:'missing-booking' };
  const settings = await storeGet('tent_erp_data/settings');
  if (!settings || settings.bookingWhatsAppAlertEnabled !== true) return { skipped:true, reason:'disabled' };
  const to = normalizeWhatsAppPhone(settings.bookingWhatsAppAlertNumber);
  if (!to) return { skipped:true, reason:'invalid-admin-number' };
  const templateName = String(process.env.WHATSAPP_ADMIN_ALERT_TEMPLATE_NAME || process.env.WHATSAPP_TEMPLATE_PENDING || settings.whatsappTemplates?.pending?.name || '').trim();
  if (!templateName) return { skipped:true, reason:'admin-alert-template-not-configured' };
  const language = String(process.env.WHATSAPP_ADMIN_ALERT_TEMPLATE_LANGUAGE || settings.whatsappTemplates?.pending?.language || process.env.WHATSAPP_TEMPLATE_PENDING_LANGUAGE || 'en').trim();
  const message = [
    'नई Tent House बुकिंग',
    'Booking: ' + String(booking.bookingNo || booking.id),
    'नाम: ' + String(booking.name || '-'),
    'मोबाइल: ' + String(booking.mob || '-'),
    'कार्यक्रम: ' + String(booking.date || '-'),
    'वापसी: ' + String(booking.returnDate || '-')
  ].join(' | ').slice(0, 900);
  return queueWhatsAppMessage(
    'admin-booking-alert:' + String(booking.id),
    to,
    message,
    null,
    { templateName, templateParams:[String(booking.name || 'Customer'), String(booking.bookingNo || booking.id), String(booking.date || '-')], language }
  );
}

async function queueWhatsAppMessage(idempotencyKey, to, body, buttons = null, template = null, document = null) {
  const normalizedTo = normalizeWhatsAppPhone(to);
  if (!normalizedTo) throw new Error('WhatsApp ग्राहक का मोबाइल नंबर सही नहीं है।');
  const id = phoneKey(String(idempotencyKey));
  const path = 'erpData/whatsappOutbox/' + id;
  const waSettings = await storeGet('tent_erp_data/settings').catch(() => ({})) || {};
  const phoneNumberId = String(waSettings.waPhoneId || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const record = {
    id, idempotencyKey: String(idempotencyKey), to: normalizedTo,
    body: String(body || '').slice(0, 4000), buttons: Array.isArray(buttons) ? buttons.slice(0,3) : null, template: template && typeof template === 'object' ? template : null, document: document && typeof document === 'object' ? document : null,
    phoneNumberId,
    status: 'queued', attempts: 0, nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const inserted = await storeCreateIfAbsent(path, record);
  if (!inserted) return { id, duplicate: true };
  const delivery = await deliverWhatsAppOutboxItem(id);
  return { id, duplicate: false, ...delivery };
}

async function deliverWhatsAppOutboxItem(id) {
  const path = 'erpData/whatsappOutbox/' + id;
  const now = Date.now();
  let claimed = false;
  const item = await storeTransitionRecord(path,
    current => {
      if (!current || !['queued','retry','processing'].includes(current.status)) return false;
      if (current.status === 'processing' && Number(current.leaseUntil || 0) > now) return false;
      if (current.nextAttemptAt && Date.parse(current.nextAttemptAt) > now) return false;
      if (Number(current.attempts || 0) >= 7) return false;
      return true;
    },
    current => { claimed = true; return { ...current, status:'processing', leaseUntil:now+45000, updatedAt:new Date().toISOString() }; }
  );
  if (!item || !claimed) return { skipped:true };
  try {
    const provider = item.document?.mediaId && item.template?.documentHeader === true
      ? await sendWhatsAppTemplate(item.to, item.template.templateName, item.template.templateParams || [], item.template.language || process.env.WHATSAPP_BOOKING_TEMPLATE_LANGUAGE || 'hi', item.phoneNumberId, {mediaId:item.document.mediaId,filename:item.document.filename || 'document.pdf'})
      : item.document?.mediaId
        ? await sendWhatsAppDocument(item.to, item.document.mediaId, item.document.filename || 'document.pdf', item.body, item.phoneNumberId)
        : item.template?.templateName
          ? await sendWhatsAppTemplate(item.to, item.template.templateName, item.template.templateParams || [], item.template.language || process.env.WHATSAPP_BOOKING_TEMPLATE_LANGUAGE || 'hi', item.phoneNumberId)
          : Array.isArray(item.buttons) && item.buttons.length
        ? await sendWhatsAppButtons(item.to, item.body, item.buttons, item.phoneNumberId)
        : await sendWhatsAppText(item.to, item.body, item.phoneNumberId);
    const providerMessageId = provider?.messages?.[0]?.id || provider?.message_id || provider?.id || null;
    await storeSet(path, { ...item, status:'sent', providerMessageId, lastProviderStatusKey:null, sentAt:new Date().toISOString(), updatedAt:new Date().toISOString(), leaseUntil:null });
    if (providerMessageId) {
      const earlyReceipt = await storeGet('erpData/whatsappDelivery/' + phoneKey(providerMessageId));
      if (earlyReceipt) {
        const sentRecord = await storeGet(path);
        const applied = applyWhatsAppDeliveryStatus(sentRecord, { ...earlyReceipt, id: providerMessageId }, new Date().toISOString());
        if (applied.changed) await storeSet(path, applied.item);
        if (['retry','dead-letter'].includes(String(applied.item?.status || ''))) {
          return { sent:false, terminal:applied.item.status === 'dead-letter', attempts:Number(applied.item.attempts || 0), error:applied.item.lastError || 'Meta reported message delivery failure.' };
        }
      }
    }
    return { sent:true, providerMessageId };
  } catch (error) {
    const attempts = Number(item.attempts || 0) + 1;
    // Meta's 5258005 "API access blocked" is an account/app-level restriction.
    // Repeating delivery attempts cannot fix it; dead-letter for Admin retry
    // after the Meta account restriction has been resolved.
    const terminal = isWhatsAppProviderAccessBlocked(error) || attempts >= 7;
    const delayMs = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 8)));
    await storeSet(path, {
      ...item, status:terminal?'dead-letter':'retry', attempts,
      nextAttemptAt:terminal?null:new Date(Date.now()+delayMs).toISOString(),
      lastError:String(error?.message || error).slice(0,500),
      updatedAt:new Date().toISOString(), leaseUntil:null
    });
    return { sent:false, terminal, attempts, error:String(error?.message || error).slice(0,500) };
  }
}

async function sendOtpProvider(phone, otp, channel, settings = {}) {
  const hasSavedProvider = Object.prototype.hasOwnProperty.call(settings, 'smsGatewayProvider');
  const provider = String(hasSavedProvider ? settings.smsGatewayProvider : (process.env.OTP_PROVIDER || 'none')).trim().toLowerCase();
  const otpTtlSeconds=Math.min(600,Math.max(60,Number(process.env.OTP_TTL_SECONDS)||300));
  const msg = `आपका Radha Krishna Tent House verification OTP ${otp} है। यह ${otpTtlSeconds} सेकंड में समाप्त होगा। इसे किसी से साझा न करें।`;
  if (channel === 'whatsapp') {
    const templateName=String(settings.waOtpTemplate || process.env.WHATSAPP_OTP_TEMPLATE_NAME || '').trim();
    if(!templateName)throw new Error('Meta में approved OTP message template चुनें और Settings या WHATSAPP_OTP_TEMPLATE_NAME में उसका नाम सेट करें।');
    return sendWhatsAppTemplate(phone,templateName,[otp],String(settings.waOtpTemplateLanguage||process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE||'hi'),settings.waPhoneId);
  }
  if (provider === 'twilio') {
    const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM_NUMBER;
    if (!sid || !token || !from) throw new Error('Twilio SMS credentials are not configured.');
    const form = new URLSearchParams({ To: phone, From: from, Body: msg });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method:'POST', signal:AbortSignal.timeout(20_000), headers:{ Authorization:'Basic '+Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type':'application/x-www-form-urlencoded' }, body:form });
    if (!r.ok) throw new Error('SMS provider rejected the request.'); return r.json();
  }
  if (provider === 'msg91') {
    const key = process.env.MSG91_AUTH_KEY, template = String(settings.smsTemplateId || process.env.MSG91_TEMPLATE_ID || '').trim();
    if (!key || !template) throw new Error('MSG91 Auth Key and approved template ID are required.');
    const r = await fetch('https://control.msg91.com/api/v5/otp', { method:'POST', signal:AbortSignal.timeout(20_000), headers:{ authkey:key, 'Content-Type':'application/json' }, body:JSON.stringify({ template_id:template, mobile:phone.replace('+',''), otp }) });
    if (!r.ok) throw new Error('MSG91 rejected the request.'); return r.json();
  }
  if (provider === 'demo' && !isProd) {
    const testDelay = Math.min(500, Math.max(0, Number(process.env.OTP_DEMO_DELAY_MS) || 0));
    if (testDelay) await new Promise(resolve => setTimeout(resolve, testDelay));
    return { demo: true };
  }
  throw new Error('OTP provider is not configured. Select MSG91 or Twilio and configure its server credentials.');
}
app.post('/api/otp/send', otpLimiter, requireDurableStore, async (req, res) => {
  const parsed = z.object({ phone: phoneSchema, channel: z.enum(['sms','whatsapp','both']).default('sms') }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid international phone number and channel are required.' });
  const { phone, channel } = parsed.data;
  let otpSettings = null;
  try { otpSettings = await storeGet('tent_erp_data/settings'); }
  catch { return res.status(503).json({ error: 'OTP configuration could not be loaded from the persistent settings store.' }); }
  if (otpSettings && typeof otpSettings === 'object') {
    const configuredChannel = String(otpSettings.otpChannel || 'off').toLowerCase();
    if (configuredChannel === 'off' || configuredChannel === 'demo' || configuredChannel !== channel) {
      return res.status(409).json({ error: 'ग्राहक OTP चैनल Settings में सक्रिय नहीं है या अनुरोध चुने गए चैनल से मेल नहीं खाता।' });
    }
    if ((channel === 'sms' || channel === 'both') && otpSettings.smsGatewayEnabled !== true) {
      return res.status(503).json({ error: 'SMS Gateway Settings में सक्रिय नहीं है।' });
    }
    if ((channel === 'sms' || channel === 'both') && !['msg91','twilio'].includes(String(otpSettings.smsGatewayProvider || '').toLowerCase())) {
      return res.status(503).json({ error: 'चुना गया SMS provider समर्थित नहीं है। MSG91 या Twilio चुनें।' });
    }
  }
  const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6,'0');
  const hmacSecret = process.env.OTP_HMAC_SECRET || '';
  if (hmacSecret.length < 32 || /replace_with|unsafe-dev/i.test(hmacSecret)) return res.status(503).json({ error: 'OTP_HMAC_SECRET सेट नहीं है या बहुत कमजोर है; कम-से-कम 32 अक्षरों का अलग secret सेट करें।' });
  const digest = crypto.createHmac('sha256', hmacSecret).update(`${phone}:${otp}`).digest('hex');
  const otpPath = 'erpPrivate/otp/' + phoneKey(phone);
  const otpTtlSeconds=Math.min(600,Math.max(60,Number(process.env.OTP_TTL_SECONDS)||300));
  const otpRecord = { digest, expires: Date.now() + otpTtlSeconds * 1000, tries: 0 };
  let releaseSendLock = null;
  try {
    releaseSendLock = await acquireOtpSendLock(phone);
    if (!releaseSendLock) return res.status(409).json({ error: 'इस मोबाइल नंबर पर OTP भेजने का अनुरोध पहले से चल रहा है; कुछ सेकंड बाद पुनः प्रयास करें।' });
    const sendWindow=await claimOtpSendWindow(phone);
    if(!sendWindow.allowed){res.set('Retry-After',sendWindow.reason==='cooldown'?'30':'900');return res.status(429).json({error:sendWindow.reason==='cooldown'?'OTP दोबारा भेजने से पहले 30 सेकंड प्रतीक्षा करें।':'इस मोबाइल नंबर पर 15 मिनट में अधिकतम 5 OTP अनुरोध की सीमा पूरी हुई।'});}
    // Persist the verifier BEFORE sending so a delivered OTP can never arrive
    // before its matching digest is available for verification.
    await storeSet(otpPath, otpRecord);
    const channels = channel === 'both' ? ['sms','whatsapp'] : [channel];
    const outcomes = await Promise.allSettled(channels.map(ch => sendOtpProvider(phone, otp, ch, otpSettings || {})));
    const sent = outcomes.map((o, i) => ({ channel: channels[i], ok: o.status === 'fulfilled', error: o.status === 'rejected' ? o.reason?.message : undefined }));
    if (!sent.some(x => x.ok)) {
      // Do not leave a code active when every delivery channel failed. Only
      // remove our own record so a newer concurrent request is not erased.
      if (adminDb) {
        await adminDb.ref(otpPath).transaction(current => current?.digest === digest ? null : undefined);
      } else if (memoryStore.get(otpPath)?.digest === digest) {
        memoryStore.delete(otpPath);
      }
      throw new Error(sent.map(x => `${x.channel}: ${x.error || 'failed'}`).join('; '));
    }
    const out = { ok: true, sent, message: sent.every(x => x.ok) ? 'OTP भेज दिया गया।' : 'OTP कम-से-कम एक चुने हुए चैनल से भेजा गया; आंशिक विफलता देखें।' };
    if (process.env.OTP_PROVIDER === 'demo' && !isProd) out.demoOtp = otp; // Never enabled in production.
    res.json(out);
  } catch (e) { res.status(503).json({ error: e.message }); }
  finally {
    if (releaseSendLock) {
      try { await releaseSendLock(); }
      catch (lockError) { console.error('OTP send lock release failed:', lockError.message); }
    }
  }
});
app.post('/api/otp/verify', otpVerifyLimiter, requireDurableStore, async (req, res) => {
  const parsed = z.object({ phone: phoneSchema, otp: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ verified: false, error: 'फोन और 6 अंकों का OTP आवश्यक है।' });
  const { phone, otp } = parsed.data;
  const path = 'erpPrivate/otp/' + phoneKey(phone);
  const hmacSecret = process.env.OTP_HMAC_SECRET || '';
  if (hmacSecret.length < 32 || /replace_with|unsafe-dev/i.test(hmacSecret)) return res.status(503).json({ verified: false, error: 'OTP_HMAC_SECRET सही तरह configured नहीं है।' });
  const expectedDigest = crypto.createHmac('sha256', hmacSecret).update(`${phone}:${otp}`).digest('hex');
  try {
    const result = await consumeOtpAttempt(path, expectedDigest);
    if (result.status === 'verified') {
      const verificationToken=crypto.randomBytes(32).toString('base64url');
      const tokenDigest=crypto.createHmac('sha256',hmacSecret).update(verificationToken).digest('hex');
      const tokenPath='erpPrivate/otpVerifiedTokens/'+tokenDigest;
      const saved=await storeCreateIfAbsent(tokenPath,{phone:normalizeOtpPhone(phone),expires:Date.now()+10*60_000,used:false,createdAt:new Date().toISOString()});
      if(!saved)return res.status(503).json({verified:false,error:'OTP सत्यापन टिकट सुरक्षित नहीं हो पाया। कृपया नया OTP लें।'});
      return res.set('Cache-Control','no-store').json({verified:true,verificationToken,expiresIn:600});
    }
    if (result.status === 'invalid') return res.status(400).json({ verified: false, error: 'OTP गलत है।' });
    if (result.status === 'conflict') return res.status(409).json({ verified: false, error: 'OTP सत्यापन में टकराव हुआ; कृपया पुनः प्रयास करें।' });
    return res.status(400).json({ verified: false, error: 'OTP समाप्त हो गया या उपलब्ध नहीं है।' });
  } catch (error) {
    return res.status(503).json({ verified: false, error: error.message });
  }
});
// Meta WhatsApp Cloud API webhook: configure this HTTPS URL in Meta App Dashboard.
const verifyWhatsAppWebhook = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  const supplied = typeof token === 'string' ? Buffer.from(token) : Buffer.alloc(0);
  const configured = Buffer.from(expected);
  const tokenMatches = configured.length > 0 && supplied.length === configured.length && crypto.timingSafeEqual(supplied, configured);
  if (mode === 'subscribe' && tokenMatches && typeof challenge === 'string') return res.status(200).type('text/plain').send(challenge);
  return res.sendStatus(403);
};
// Keep both paths available: the already-verified production Meta callback
// and the newer explicit webhook path used by the audit preview.
app.get('/api/webhook', verifyWhatsAppWebhook);
app.get('/webhooks/whatsapp', verifyWhatsAppWebhook);
async function createWhatsAppPendingBooking(draft, sender, inboxId) {
  const data = draft?.fields || {};
  if (!adminDb) throw new Error('WhatsApp booking के लिए Firebase stock database उपलब्ध नहीं है।');
  if (!/^\d{10,15}$/.test(String(sender || ''))) throw new Error('ग्राहक का WhatsApp मोबाइल नंबर सही नहीं है।');
  const requestedItems = Array.isArray(data.items) ? data.items : [];
  if (!data.name || !data.address || !data.eventType || !data.guestCount || !data.date || !data.returnDate || !requestedItems.length) {
    throw new Error('बुकिंग की सभी जरूरी जानकारी उपलब्ध नहीं है।');
  }
  if (!isValidIsoDate(data.date) || !isValidIsoDate(data.returnDate) || data.date < getBusinessDate() || data.returnDate < data.date) {
    throw new Error('कार्यक्रम और वापसी की तारीख सही/भविष्य की होनी चाहिए।');
  }
  const stockValue = await storeGet('tent_erp_data/stock');
    const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
    const [portalBookings, adminBookings] = await Promise.all([
      storeList('erpData/customerBookings'), storeList('tent_erp_data/bookings')
    ]);
    // Check idempotency before availability: a repeated CONFIRM must return the
    // already-created booking even though that booking now reserves the stock.
    const existing = portalBookings.find(row => row?.source === 'whatsapp' && row?.whatsappFrom === sender && row?.whatsappInboxId === inboxId);
    if (existing) return existing;
    // Booking requests are demand records, not stock reservations. Keep every
    // request Pending Approval so Admin can arrange vendor/third-party stock.
    const resolvedItems = requestedItems.map(requested => {
      const name = String(requested?.name || '').trim();
      const key = name.toLowerCase();
      const qty = Math.floor(Number(requested?.qty));
      if (!name || !Number.isInteger(qty) || qty < 1) throw new Error('सामान का नाम और मात्रा सही दर्ज करें।');
      const stockItem = stockRows.find(row =>
        [row?.name, row?.item, row?.nameEn, row?.nameHi].some(value => String(value || '').trim().toLowerCase() === key)
      );
      if (!stockItem) throw new Error('"' + name + '" नाम का सामान Admin stock catalog में exact match नहीं हुआ। सही stock item name भेजें।');
      const rentPrice = qty >= 3 && Number(stockItem.setRent) > 0
        ? Number(stockItem.setRent) : Number(stockItem.singleRent || stockItem.setRent || 0);
      if (!Number.isFinite(rentPrice) || rentPrice < 0) throw new Error('Stock catalog में किराया दर सही नहीं है: ' + name);
      return { name:String(stockItem.name || stockItem.item).trim(), qty, rentPrice, missingCharge:0, source:'admin', partyName:'' };
    });
    const adminIds = new Set(adminBookings.map(row => String(row?.id ?? '')).filter(Boolean));
    let id = Date.now() * 1000 + crypto.randomInt(0, 1000);
    while (adminIds.has(String(id)) || await storeGet('erpData/customerBookings/' + String(id))) id++;
    const [bookingNo] = await allocateBookingDisplayNumbers(1);
    const booking = {
      id, bookingNo, requestId: crypto.randomUUID(), name: String(data.name).trim(), mob: '+' + sender,
      address: String(data.address).trim(), eventType: String(data.eventType), guestCount: Number(data.guestCount),
      date: data.date, returnDate: data.returnDate, advanceAmount: 0, payMode: 'Cash', utrNumber: '',
      items: resolvedItems, status: 'Pending Approval', partPayments: [], advancePaymentVerified: false,
      advancePaymentStatus: 'not-applicable', createdAt: new Date().toISOString(),
      source: 'whatsapp', whatsappFrom: sender, whatsappInboxId: inboxId
    };
    if (!await storeCreateIfAbsent('erpData/customerBookings/' + String(id), booking)) throw new Error('Booking record सुरक्षित नहीं हो पाया; कृपया फिर प्रयास करें।');
    await appendAuditEvent({
      actor: null, action: 'whatsapp_customer_booking_created', entityType: 'customer_booking',
      entityId: String(id), before: null, after: auditBookingSummary(booking), source: 'whatsapp',
      note: 'Customer explicitly confirmed WhatsApp booking; awaiting admin approval'
    });
    return booking;
}

const receiveWhatsAppWebhook = async (req, res) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const signature = req.get('x-hub-signature-256') || '';
  if (!appSecret || !req.rawBody || !signature.startsWith('sha256=')) return res.sendStatus(401);
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);
  try {
    const payload = req.body;
    if (payload?.object !== 'whatsapp_business_account') return res.sendStatus(200);
    for (const entry of payload.entry || []) for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      const contacts = value.contacts || [];
      for (const status of value.statuses || []) {
        // Persist provider delivery receipts so accepted, delivered, read and failed
        // messages can be distinguished in the admin audit trail.
        const statusId = phoneKey(status.id || crypto.randomUUID());
        const deliveryPath = 'erpData/whatsappDelivery/' + statusId;
        const previousDelivery = await storeGet(deliveryPath);
        const deliveryRank = { sent: 1, delivered: 2, read: 3 };
        const incomingStatus = String(status.status || 'unknown').toLowerCase();
        const previousRank = deliveryRank[String(previousDelivery?.status || '').toLowerCase()] || 0;
        if (previousRank < 2 && !(previousRank > (deliveryRank[incomingStatus] || 0) && incomingStatus !== 'failed')) {
          await storeSet(deliveryPath, {
            messageId: status.id || '', status: incomingStatus,
            recipientId: status.recipient_id || '', timestamp: status.timestamp || '',
            errors: Array.isArray(status.errors) ? status.errors.map(e => ({ code: e.code, title: e.title, message: e.message })) : [],
            updatedAt: new Date().toISOString()
          });
        }
        if (status.id && ['sent','delivered','read','failed'].includes(incomingStatus)) {
          const queued = (await storeList('erpData/whatsappOutbox')).find(item => item?.providerMessageId === status.id);
          if (queued) {
            const outboxPath = 'erpData/whatsappOutbox/' + queued.id;
            await storeTransitionRecord(outboxPath,
              current => {
                if (String(current?.providerMessageId || '') !== String(status.id)) return false;
                const applied = applyWhatsAppDeliveryStatus(current, status, new Date().toISOString());
                return applied.changed;
              },
              current => applyWhatsAppDeliveryStatus(current, status, new Date().toISOString()).item
            );
          }
        }
      }
      for (const msg of value.messages || []) {
        if (!msg.id) continue;
        const messageKey = phoneKey(msg.id);
        const contact = contacts.find(c => c.wa_id === msg.from) || contacts[0] || {};
        const textBody = msg.type === 'text' ? (msg.text?.body || '')
          : msg.type === 'interactive' ? (msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '') : '';
        const menuChoice = msg.type === 'interactive'
          ? whatsappMenuPayload(msg.interactive?.button_reply?.id || msg.interactive?.list_reply?.id) : '';
        const parsedBooking = parseWhatsAppBookingMessage(textBody, { contactName: contact.profile?.name || '', contactPhone: msg.from || '' });
        const record = {
          id: 'wa-' + messageKey, whatsappMessageId: msg.id,
          from: msg.from || '', name: contact.profile?.name || 'WhatsApp ग्राहक',
          messageType: msg.type || 'unknown', message: textBody, menuChoice,
          parsedBooking: parsedBooking.fields, missingFields: parsedBooking.missing,
          receivedAt: new Date(Number(msg.timestamp || Math.floor(Date.now()/1000))*1000).toISOString(),
          status: 'pending-review',
          note: textBody ? (parsedBooking.readyForAdminReview
            ? 'विवरण निकाले गए हैं; Admin को तारीख, स्टॉक और किराया सत्यापित करना है।'
            : 'ग्राहक से कुछ विवरण माँगे जाने हैं: ' + parsedBooking.missing.join(', '))
            : 'गैर-टेक्स्ट संदेश मिला; मैन्युअल समीक्षा आवश्यक।'
        };
        const inboxPath = 'erpData/whatsappInbox/' + record.id;
        const inserted = await storeCreateIfAbsent(inboxPath, record);
        if (!inserted) {
          const previousInbox = await storeGet(inboxPath);
          if (previousInbox?.replyQueuedAt) continue;
        }
        if (msg.from && (textBody || menuChoice)) {
          const draftPath = 'erpData/whatsappDrafts/' + phoneKey(msg.from);
          let reply = '', useButtons = false, buttons = [];
          try {
            if (menuChoice === 'WA_CONFIRM') {
              const draft = await storeGet(draftPath);
              if (draft?.status === 'submitted' && draft.bookingId) {
                reply = 'आपकी बुकिंग #' + (draft.bookingNo || draft.bookingId) + ' पहले ही Admin approval के लिए भेजी जा चुकी है।';
              } else if (!draft || draft.status !== 'pending-confirmation') {
                reply = 'कोई Pending WhatsApp booking draft नहीं मिला। Booking Now चुनकर विवरण दोबारा भेजें।';
              } else {
                try {
                  const booking = await createWhatsAppPendingBooking(draft, msg.from, draft.inboxId);
                  await storeSet(draftPath, { ...draft, status: 'submitted', bookingId: String(booking.id), bookingNo: booking.bookingNo, updatedAt: new Date().toISOString() });
                  await storeSet('erpData/whatsappInbox/' + draft.inboxId, { ...(await storeGet('erpData/whatsappInbox/' + draft.inboxId) || {}), erpBookingId:String(booking.id), erpBookingNo:booking.bookingNo, note:'ग्राहक ने WhatsApp पर पुष्टि की; ERP booking Admin approval में Pending है।' });
                  reply = 'धन्यवाद! आपकी बुकिंग #' + booking.bookingNo + ' Admin की मंजूरी के लिए Pending Approval में भेज दी गई है। Admin के approve/reject करने पर WhatsApp संदेश मिलेगा।';
                } catch (bookingError) {
                  reply = 'अभी बुकिंग नहीं बनी: ' + String(bookingError.message || bookingError) + ' कृपया सही जानकारी भेजकर दोबारा प्रयास करें।';
                }
              }
            } else if (menuChoice === 'WA_CANCEL') {
              const draft = await storeGet(draftPath);
              if (draft) await storeSet(draftPath, { ...draft, status: 'cancelled', updatedAt: new Date().toISOString() });
              reply = 'आपकी WhatsApp booking request रद्द कर दी गई है।';
            } else if (menuChoice === 'WA_EDIT') reply = 'कृपया सही/बदली हुई पूरी जानकारी एक ही संदेश में भेजें।';
            else if (menuChoice === 'WA_BOOK') reply = 'नाम, Event type, event date, return date, guests, address और items सूची भेजें। उदाहरण: items: Plastic Chair x 100 | Round Table x 10';
            else if (menuChoice === 'WA_TRACK') reply = 'Booking track करने के लिए अपना Booking ID भेजें।';
            else if (/^[0-9]{3,16}$/.test(textBody.trim())) {
              const lookupId = textBody.trim();
              const bookings = await storeList('erpData/customerBookings');
              const mobile = String(msg.from).replace(/\D/g, '').slice(-10);
              const found = bookings.find(row =>
                (String(row.id) === lookupId || String(row.bookingNo || '') === lookupId) &&
                String(row.mob || '').replace(/\D/g, '').slice(-10) === mobile
              );
              reply = found
                ? 'Booking #' + (found.bookingNo || found.id) + ' की स्थिति: ' + found.status + '. कार्यक्रम तारीख: ' + found.date + '.'
                : 'इस Booking ID और आपके WhatsApp नंबर का मिलान नहीं हुआ। कृपया सही Booking ID भेजें या Admin से संपर्क करें।';
            } else if (menuChoice === 'WA_HUMAN') reply = 'आपका संदेश WhatsApp inbox में दर्ज हो गया है। Admin team समीक्षा करेगी। कृपया अपना नाम और समस्या लिखें।';
            else if (/^(hi|hello|namaste|नमस्ते|menu|start)$/i.test(textBody.trim())) {
              useButtons = true; reply = 'Radhe Krishna Tent House में आपका स्वागत है। कृपया विकल्प चुनें:';
              buttons = [{id:'WA_BOOK',title:'Booking Now'},{id:'WA_TRACK',title:'Track Booking'},{id:'WA_HUMAN',title:'Contact Admin'}];
            } else if (parsedBooking.readyForAdminReview) {
              const draft = { status:'pending-confirmation', fields:parsedBooking.fields, inboxId:record.id, sourceMessageId:msg.id, createdAt:new Date().toISOString() };
              await storeSet(draftPath, draft);
              useButtons = true;
              reply = 'कृपया विवरण जाँचें: ' + parsedBooking.fields.eventType + ', ' + parsedBooking.fields.date + ' से ' + parsedBooking.fields.returnDate + ', सामान ' + parsedBooking.fields.items.map(item => item.name + ' × ' + item.qty).join(', ') + ', मेहमान ' + parsedBooking.fields.guestCount + ', पता ' + parsedBooking.fields.address + '. Confirm करने पर यह Admin approval में जाएगी; अभी final नहीं है।';
              buttons = [{id:'WA_CONFIRM',title:'Confirm Booking'},{id:'WA_EDIT',title:'Edit Details'},{id:'WA_CANCEL',title:'Cancel'}];
            } else reply = 'बुकिंग के लिए ये जानकारी भेजें: ' + parsedBooking.missing.join(', ') + '. उदाहरण: नाम Ramesh, शादी, तारीख 15-12-2026, वापसी 16-12-2026, मेहमान 250, पता Civil Lines Jabalpur, items: Plastic Chair x 100 | Round Table x 10।';
            if (reply) await queueWhatsAppMessage('inbound-reply:' + msg.id, msg.from, reply, useButtons ? buttons : null);
            await storeSet(inboxPath, { ...(await storeGet(inboxPath) || record), replyQueuedAt:new Date().toISOString() });
          } catch (sendError) {
            console.error('WhatsApp reply queue failed:', sendError.message);
            throw sendError;
          }
        }
      }
    }
    return res.sendStatus(200);
  } catch (err) {
    console.error('WhatsApp webhook processing error:', err.message);
    return res.sendStatus(500);
  }
};
app.post('/api/webhook', requireDurableStore, receiveWhatsAppWebhook);
app.post('/webhooks/whatsapp', requireDurableStore, receiveWhatsAppWebhook);
let githubOidcJwksCache = { expiresAt: 0, keys: [] };
async function verifyGitHubActionsOidcToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch { return false; }
  if (header.alg !== 'RS256' || !header.kid ||
      !isAllowedGitHubActionsClaims(claims)) return false;
  try {
    if (githubOidcJwksCache.expiresAt <= Date.now()) {
      const response = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store'
      });
      if (!response.ok) return false;
      const body = await response.json();
      if (!Array.isArray(body.keys)) return false;
      githubOidcJwksCache = { keys: body.keys, expiresAt: Date.now() + 5 * 60_000 };
    }
    const jwk = githubOidcJwksCache.keys.find(key => key.kid === header.kid && key.kty === 'RSA');
    if (!jwk) return false;
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, Buffer.from(parts[2], 'base64url'));
  } catch (error) {
    console.error('GitHub Actions OIDC verification failed:', error.message);
    return false;
  }
}
async function runWhatsAppPaymentReminderSweep() {
  const today = getBusinessDate();
  const [customerBookings, adminBookings] = await Promise.all([
    listCustomerBookingRecords(),
    storeList('tent_erp_data/bookings')
  ]);
  const bookings = [...customerBookings, ...adminBookings];
  const results = [];
  for (const booking of bookings) {
    if (!booking || booking.id == null) continue;
    const stages = getWhatsAppPaymentReminderStages(booking, today);
    if (!stages.length) continue;
    const { due } = getBookingNotificationBillAmounts(booking);
    if (!(due > 0.009)) continue;
    const recipient = normalizeWhatsAppPhone(booking.whatsappFrom || booking.mob);
    if (!recipient) continue;
    const bookingLabel = String(booking.bookingNo || booking.id);
    const dueText = due.toFixed(2);
    for (const stage of stages) {
      const eventKey = 'automatic-payment-reminder-' + stage;
      try {
        const queued = await queueCustomerWhatsAppTemplate(
          { ...booking, mob: recipient },
          eventKey,
          'due',
          [booking.name || 'Customer', bookingLabel, dueText]
        );
        const existingOutboxItem = queued.duplicate === true
          ? await storeGet('erpData/whatsappOutbox/' + queued.id)
          : null;
        const delivery = getWhatsAppPaymentReminderDelivery(queued, existingOutboxItem);
        results.push({
          bookingId: String(booking.id), stage,
          status: delivery.status,
          sent: delivery.sent,
          reason: delivery.reason || null
        });
      } catch (error) {
        results.push({ bookingId:String(booking.id), stage, status:'error', error:String(error.message || error).slice(0,300) });
      }
    }
  }
  return results;
}

async function runWhatsAppOutboxSweep(res) {
  try {
    const reminders = await runWhatsAppPaymentReminderSweep();
    const due = (await storeList('erpData/whatsappOutbox'))
      .filter(item => ['queued','retry'].includes(item?.status) || (item?.status === 'processing' && Number(item.leaseUntil || 0) <= Date.now()))
      .filter(item => !item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now())
      .slice(0, 50);
    const results = [];
    for (const item of due) results.push({ id:item.id, ...(await deliverWhatsAppOutboxItem(item.id)) });
    res.set('Cache-Control','no-store').json({
      ok:true, processed:results.length, results,
      paymentReminders:{ considered:reminders.length, results:reminders }
    });
  } catch (error) { res.status(503).json({ error:error.message }); }
}
const handleWhatsAppOutboxSweep = createWhatsAppOutboxSweepHandler({
  getSettings: () => storeGet('tent_erp_data/settings'),
  env: process.env,
  runSweep: res => runWhatsAppOutboxSweep(res)
});
app.get('/api/cron/whatsapp-outbox', requireDurableStore, async (req,res) => {
  const secret = String(process.env.CRON_SECRET || process.env.WHATSAPP_CRON_SECRET || '');
  const supplied = extractBearerToken(req.header('authorization'));
  if (secret.length < 32 || supplied.length !== secret.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) return res.sendStatus(401);
  await handleWhatsAppOutboxSweep(req,res);
});
app.get('/api/cron/whatsapp-outbox/github-actions', requireDurableStore, async (req,res) => {
  const token = extractBearerToken(req.header('authorization'));
  if (!(await verifyGitHubActionsOidcToken(token))) return res.sendStatus(401);
  await handleWhatsAppOutboxSweep(req,res);
});

app.get('/api/admin/whatsapp/diagnostics', authAdmin, requireDurableStore, async (_req,res) => {
  const result={
    ok:true,
    credentials:{accessTokenConfigured:!!String(process.env.WHATSAPP_ACCESS_TOKEN||'').trim(),phoneNumberIdConfigured:!!String(process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim(),appSecretConfigured:!!String(process.env.WHATSAPP_APP_SECRET||'').trim(),webhookVerifyTokenConfigured:!!String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN||'').trim()},
    phoneNumber:{checked:false,ok:false},
    storage:{bucket:firebaseStorageBucketName()||null,checked:false,exists:false},
    automation:{deploymentGateEnabled:process.env.WHATSAPP_OUTBOX_AUTOMATION_ENABLED==='true',adminEnabled:false,enabled:false},
    templates:{}
  };
  try{
    const settings=await storeGet('tent_erp_data/settings')||{};
    result.automation.adminEnabled=settings.whatsappOutboxAutomationEnabled===true;
    result.automation.enabled=isWhatsAppOutboxAutomationEnabled(settings);
    const wabaId=String(settings.waBusinessAccountId||process.env.WHATSAPP_BUSINESS_ACCOUNT_ID||'').trim();
    const version=process.env.WHATSAPP_API_VERSION||'v23.0';
    const token=String(process.env.WHATSAPP_ACCESS_TOKEN||'').trim();
    const phoneId=String(settings.waPhoneId||process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim();
    result.credentials.phoneNumberIdConfigured=!!phoneId;
    if(token&&phoneId){
      result.phoneNumber.checked=true;
      try{
        const response=await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneId)}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(12000)});
        const data=await response.json().catch(()=>({}));
        result.phoneNumber={checked:true,ok:response.ok,id:data.id||null,displayPhoneNumber:data.display_phone_number||null,verifiedName:data.verified_name||null,qualityRating:data.quality_rating||null,codeVerificationStatus:data.code_verification_status||null,error:response.ok?null:{message:data.error?.message||'Meta phone-number lookup failed.',code:data.error?.code||null,errorSubcode:data.error?.error_subcode||null}};
      }catch(error){result.phoneNumber={checked:true,ok:false,error:{message:String(error.message||error).slice(0,300)}};}
    }
    try{
      const bucketName=firebaseStorageBucketName();
      if(!bucketName)throw new Error('FIREBASE_STORAGE_BUCKET is not configured and the service account has no default storage_bucket.');
      const bucket=getStorage(adminApp).bucket(bucketName);
      const [exists]=await bucket.exists();
      result.storage={bucket:bucketName,checked:true,exists:exists===true,error:exists?null:'Configured Firebase Storage bucket does not exist or is not accessible.'};
    }catch(error){result.storage={bucket:firebaseStorageBucketName()||null,checked:true,exists:false,error:String(error.message||error).slice(0,300)};}
    const templateKeys=Object.keys(CUSTOMER_WHATSAPP_TEMPLATES);
    for(const key of templateKeys){
      const definition=CUSTOMER_WHATSAPP_TEMPLATES[key];
      const saved=settings.whatsappTemplates?.[key]||{};
      const name=String(saved.name||process.env[definition.envName]||'').trim();
      const language=String(saved.language||process.env[definition.languageEnv]||definition.defaultLanguage).trim();
      result.templates[key]={configured:!!name,name:name||null,language,requiredBodyParameters:definition.parameterCount,actualBodyParameters:null,parameterCountMatches:false,documentHeaderConfigured:saved.documentHeader===true,supportsDocumentHeader:false,status:name?'approval-not-checked':'not-configured'};
    }
    const otpName=String(settings.waOtpTemplate||process.env.WHATSAPP_OTP_TEMPLATE_NAME||'').trim();
    result.templates.otp={configured:!!otpName,name:otpName||null,language:String(settings.waOtpTemplateLanguage||process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE||'hi'),requiredBodyParameters:1,actualBodyParameters:null,parameterCountMatches:false,status:otpName?'approval-not-checked':'not-configured'};
    if(wabaId&&token){
      try{
        const response=await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(wabaId)}/message_templates?fields=name,status,language,category,components&limit=100`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(15000)});
        const data=await response.json().catch(()=>({}));
        if(response.ok&&Array.isArray(data.data)){
          const approved=data.data;
          for(const template of Object.values(result.templates)){
            if(!template.name)continue;
            const match=approved.find(item=>String(item.name).toLowerCase()===String(template.name).toLowerCase()&&String(item.language)===String(template.language));
            template.status=match?.status||'not-found-or-language-mismatch';
            if(match)template.category=match.category||null;
            template.components=Array.isArray(match.components)?match.components:[];
            const body=template.components.find(component=>String(component.type||'').toUpperCase()==='BODY');
            const bodyText=String(body?.text||'');
            const bodyParameterIndexes=[...bodyText.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map(match=>Number(match[1]));
            const uniqueBodyParameterIndexes=[...new Set(bodyParameterIndexes)].sort((a,b)=>a-b);
            template.actualBodyParameters=uniqueBodyParameterIndexes.length;
            template.parameterCountMatches=template.actualBodyParameters===template.requiredBodyParameters&&uniqueBodyParameterIndexes.every((value,index)=>value===index+1);
            const header=template.components.find(component=>String(component.type||'').toUpperCase()==='HEADER');
            template.supportsDocumentHeader=String(header?.format||'').toUpperCase()==='DOCUMENT';
            template.documentHeaderReady=template.documentHeaderConfigured===true&&template.supportsDocumentHeader===true;
          }
          result.templateCatalog={checked:true,count:approved.length,templates:approved.map(item=>({name:item.name,status:item.status,language:item.language,category:item.category,components:Array.isArray(item.components)?item.components:[]}))};
        }else result.templateCatalog={checked:true,ok:false,error:data.error?.message||'Meta template catalog lookup failed.',code:data.error?.code||null};
      }catch(error){result.templateCatalog={checked:true,ok:false,error:String(error.message||error).slice(0,300)};}
    }else result.templateCatalog={checked:false,reason:'Set WHATSAPP_BUSINESS_ACCOUNT_ID to verify Meta approval and language status.'};
    result.whatsappReady=result.credentials.accessTokenConfigured&&result.credentials.phoneNumberIdConfigured&&result.phoneNumber.ok===true;
    result.pdfSendReady=result.whatsappReady;
    result.pdfArchiveReady=result.storage.exists===true;
    result.templateReady=Object.fromEntries(Object.entries(result.templates).map(([key,value])=>[key,value.configured&&value.status==='APPROVED'&&value.parameterCountMatches===true&&(!value.documentHeaderConfigured||value.supportsDocumentHeader===true)]));
    res.set('Cache-Control','no-store').json(result);
  }catch(error){res.status(503).json({ok:false,error:'WhatsApp diagnostics could not be completed.',detail:String(error.message||error).slice(0,300)});}
});

app.get('/api/whatsapp/outbox', authAdmin, requireDurableStore, async (_req,res) => {
  try {
    const messages = (await storeList('erpData/whatsappOutbox'))
      .sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))
      .slice(0,200)
      .map(item=>({
        id:item.id, to:item.to||'', body:item.body||'', toLast4:String(item.to||'').slice(-4), status:item.status,
        documentAvailable:!!item.document?.mediaId, documentType:item.document?.documentType||'', filename:item.document?.filename||'document.pdf',
        attempts:Number(item.attempts||0), lastError:item.lastError||'',
        providerMessageId:item.providerMessageId||null,
        createdAt:item.createdAt||null, updatedAt:item.updatedAt||null,
        sentAt:item.sentAt||null, deliveredAt:item.deliveredAt||null, readAt:item.readAt||null, direction:item.direction||'outgoing', nextAttemptAt:item.nextAttemptAt||null
      }));
    res.set('Cache-Control','no-store').json({messages});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.post('/api/whatsapp/outbox/:id/retry', authAdmin, requireDurableStore, createWhatsAppOutboxManualRetryHandler({
  storeGet, storeTransitionRecord, deliverWhatsAppOutboxItem, appendAuditEvent, getWhatsAppManualRetryAuditStatus
}));
app.get('/api/whatsapp/outbox/:id/document', authAdmin, requireDurableStore, createWhatsAppOutboxDocumentDownloadHandler({
  storeGet, downloadDocument: downloadWhatsAppOutboxDocument
}));

app.get('/api/whatsapp/inbox', authAdmin, requireDurableStore, async (_req, res) => {
  try {
    const requests = (await storeList('erpData/whatsappInbox')).sort((a,b) => String(b.receivedAt||'').localeCompare(String(a.receivedAt||''))).slice(0,200);
    res.json({ requests });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/whatsapp/inbox/:id/reply', authAdmin, requireDurableStore, async (req, res) => {
  const parsed = z.object({ message: z.string().trim().min(1).max(1000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Reply must contain 1–1000 characters.' });
  if (!/^wa-[a-f0-9]{64}$/i.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Invalid WhatsApp conversation ID.' });
  try {
    const inboxPath = 'erpData/whatsappInbox/' + req.params.id;
    const inbox = await storeGet(inboxPath);
    if (!inbox || !/^\d{10,15}$/.test(String(inbox.from || ''))) return res.status(404).json({ error: 'WhatsApp conversation or customer number not found.' });
    const conversationMessages = await storeList('erpData/whatsappInbox');
    const latestInboundAt = conversationMessages
      .filter(message => String(message?.from || '') === String(inbox.from))
      .map(message => Date.parse(message?.receivedAt || ''))
      .filter(Number.isFinite)
      .reduce((latest, timestamp) => Math.max(latest, timestamp), Date.parse(inbox.receivedAt || ''));
    const receivedAt = latestInboundAt;
    if (!Number.isFinite(receivedAt) || Date.now() - receivedAt > 24 * 60 * 60 * 1000 || receivedAt > Date.now() + 5 * 60 * 1000) {
      return res.status(409).json({ error: 'WhatsApp की 24 घंटे की customer-service window समाप्त है। Approved message template से संपर्क करें।' });
    }
    const queued = await queueWhatsAppMessage('admin-inbox-reply:' + req.params.id + ':' + crypto.randomUUID(), inbox.from, parsed.data.message);
    const outboxPath = 'erpData/whatsappOutbox/' + queued.id;
    const outbox = await storeGet(outboxPath);
    if (outbox) await storeSet(outboxPath, { ...outbox, direction: 'admin-reply', inboxId: req.params.id, updatedAt: new Date().toISOString() });
    await appendAuditEvent({ actor: req.actor, action: 'whatsapp_admin_reply_queued', entityType: 'whatsapp_message', entityId: queued.id, before: null, after: { inboxId: req.params.id, status: outbox?.status || 'queued' }, note: 'Admin replied to the customer from the WhatsApp Inbox' });
    res.json({ ok: true, outboxId: queued.id, status: outbox?.status || 'queued' });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/whatsapp/inbox/:id/status', authAdmin, requireDurableStore, async (req, res) => {
  const parsed = z.object({ status: z.enum(['pending-review','approved','rejected']), note: z.string().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid status is required.' });
  try {
    const path = 'erpData/whatsappInbox/' + req.params.id;
    const item = await storeGet(path);
    if (!item) return res.status(404).json({ error: 'WhatsApp booking request not found.' });
    const before={status:item.status};
    item.status = parsed.data.status;
    if (parsed.data.note !== undefined) item.note = parsed.data.note;
    item.updatedAt = new Date().toISOString();
    await storeSet(path, item);
    await appendAuditEvent({ actor: req.actor,action:'whatsapp_booking_request_reviewed',entityType:'whatsapp_booking_request',entityId:req.params.id,before,after:{status:item.status},note:'WhatsApp booking request status changed'});
    res.json({ ok: true, request: item });
  } catch (error) { res.status(503).json({ error: error.message }); }
});

const bookingLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const customerLookupLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'बहुत अधिक Booking Status खोज प्रयास हुए हैं। 15 मिनट बाद फिर प्रयास करें।' } });
function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

function getReservedAdminStockByItem(bookings, date, returnDate) {
  const reserved = new Map();
  const activeStatuses = new Set(['Pending Approval', 'Confirmed']);
  for (const booking of bookings || []) {
    if (!booking || !activeStatuses.has(String(booking.status || ''))) continue;
    const start = String(booking.date || ''), end = String(booking.returnDate || start);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
    if (start > returnDate || end < date) continue;
    for (const item of booking.items || []) {
      if (item?.source === 'third-party') continue;
      const key = String(item?.name || '').trim().toLowerCase();
      const qty = Math.max(0, Math.floor(Number(item?.qty) || 0));
      if (key && qty) reserved.set(key, (reserved.get(key) || 0) + qty);
    }
  }
  return reserved;
}

const customerBookingSchema = z.object({
  requestId: z.string().uuid().optional(),
  otpVerificationToken: z.string().max(256).optional().default(''),
  name: z.string().trim().min(2).max(120),
  mob: phoneSchema,
  address: z.string().trim().min(2).max(500),
  eventType: z.string().trim().min(1).max(80),
  guestCount: z.number().int().min(1).max(100000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  advanceAmount: z.number().finite().min(0).max(10000000),
  payMode: z.string().trim().min(1).max(40),
  utrNumber: z.string().max(80).optional().default(''),
  items: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    qty: z.number().int().positive().max(100000),
    rentPrice: z.number().finite().min(0).max(1000000).default(500),
    missingCharge: z.number().finite().min(0).max(1000000).optional().default(0),
    vendorRentRate: z.number().finite().min(0).max(1000000).optional().default(0),
    source: z.enum(['admin','third-party']).optional().default('admin'),
    partyName: z.string().max(120).optional().default('')
  })).min(1).max(100)
}).refine(data => data.payMode !== 'UPI' || data.advanceAmount <= 0 || data.items.length > 0, { message: 'ऑनलाइन एडवांस भुगतान के लिए कम-से-कम एक सामान चुनना आवश्यक है।', path: ['items'] })
  .refine(data => data.returnDate >= data.date, { message: 'Return date must not be before booking date.', path: ['returnDate'] })
  .refine(data => isValidIsoDate(data.date) && isValidIsoDate(data.returnDate), { message: 'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।', path: ['date'] })
  .refine(data => data.payMode !== 'UPI' || data.advanceAmount === 0 || String(data.utrNumber || '').trim().length >= 6, { message: 'UTR is required for online advance payment.', path: ['utrNumber'] });

app.post('/api/customer/bookings', bookingLimiter, requireDurableStore, async (req,res) => {
  const parsed=customerBookingSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'बुकिंग विवरण सही भरें।',details:parsed.error.flatten()});
  if(parsed.data.date < getBusinessDate())return res.status(400).json({error:'बुकिंग तारीख आज या भविष्य की होनी चाहिए।'});
  let requestClaim = null, bookingPersisted = false, utrKey = null;
  try{
    if(parsed.data.requestId){
      const indexed=await storeGet('erpPrivate/customerBookingRequests/'+parsed.data.requestId);
      if(indexed?.bookingId){
        const indexedBooking=await storeGet('erpData/customerBookings/'+String(indexed.bookingId));
        if(indexedBooking)return res.status(200).json({ok:true,booking:indexedBooking,idempotent:true,message:'यह बुकिंग पहले ही सुरक्षित हो चुकी है।'});
      }
      // Use Firebase's indexed requestId query for legacy recovery too. Avoid
      // downloading the entire customer booking collection on every new submit.
      const prior=await findCustomerBookingByRequestId(parsed.data.requestId);
      if(prior)return res.status(200).json({ok:true,booking:prior,idempotent:true,message:'यह बुकिंग पहले ही सुरक्षित हो चुकी है।'});
    }
    const otpSettings=await storeGet('tent_erp_data/settings');
    const otpChannel=String(otpSettings?.otpChannel||'off').toLowerCase();
    if(otpChannel!=='off'){
      if(otpChannel==='demo'&&isProd)return res.status(503).json({error:'Production में Demo OTP स्वीकार नहीं है। वास्तविक SMS या WhatsApp OTP सक्रिय करें।'});
      const verificationToken=String(parsed.data.otpVerificationToken||'');
      if(!verificationToken)return res.status(403).json({error:'बुकिंग से पहले मोबाइल OTP सत्यापन आवश्यक है।',code:'otp_verification_required'});
      const hmacSecret=process.env.OTP_HMAC_SECRET||'';
      if(hmacSecret.length<32||/replace_with|unsafe-dev/i.test(hmacSecret))return res.status(503).json({error:'OTP सुरक्षा secret सर्वर पर सही तरह configured नहीं है।'});
      const tokenDigest=crypto.createHmac('sha256',hmacSecret).update(verificationToken).digest('hex');
      const tokenPath='erpPrivate/otpVerifiedTokens/'+tokenDigest;
      const consumed=await storeTransitionRecord(tokenPath,
        record=>record?.phone===normalizeOtpPhone(parsed.data.mob)&&!record.used&&Number(record.expires)>Date.now(),
        record=>({...record,used:true,usedAt:new Date().toISOString()}));
      if(!consumed)return res.status(403).json({error:'OTP सत्यापन समाप्त, उपयोग किया हुआ या इस मोबाइल नंबर से मेल नहीं खाता। दोबारा OTP verify करें।',code:'otp_verification_invalid'});
    }
    let customerItems=parsed.data.items;
    if(customerItems.length){
      if(!adminDb)return res.status(503).json({error:'सामान और सही किराया सत्यापित करने के लिए Firebase stock catalog उपलब्ध नहीं है।'});
      const stockValue=await storeGet('tent_erp_data/stock');
      const stockRows=Array.isArray(stockValue)?stockValue:Object.values(stockValue||{});
      // Booking intake records customer demand, not final stock allocation.
      // Admin may fulfill a shortage from vendors; never auto-reject for availability.
      for(const item of customerItems){
        if(item.source==='third-party')return res.status(400).json({error:'Customer portal से केवल Admin stock चुना जा सकता है।'});
        const key=String(item.name||'').trim().toLowerCase();
        const stockMatches=stockRows.filter(row=>String(row.name||row.nameEn||row.item||'').trim().toLowerCase()===key);
        if(!stockMatches.length)return res.status(409).json({error:'चुना गया सामान अब stock catalog में उपलब्ध नहीं है: '+key});
        if(stockMatches.length>1)return res.status(409).json({error:'इस सामान के नाम की एक से अधिक stock प्रविष्टियाँ हैं। Admin पहले duplicate stock रिकॉर्ड ठीक करें: '+key,code:'ambiguous_stock_identity'});
        const stockItem=stockMatches[0];
        const singleRent=Number(stockItem.singleRent),setRent=Number(stockItem.setRent);
        if(!(Number.isFinite(singleRent)&&singleRent>0)&&!(Number.isFinite(setRent)&&setRent>0))
          return res.status(409).json({error:'इस सामान का किराया Admin ने अभी तय नहीं किया है: '+key});
      }
      customerItems=customerItems.map(item=>{
        const key=String(item.name||'').trim().toLowerCase();
        const stockItem=stockRows.find(row=>String(row.name||row.nameEn||row.item||'').trim().toLowerCase()===key);
        if(!stockItem)throw new Error('चुना गया सामान अब stock catalog में उपलब्ध नहीं है: '+key);
        const setRent=Number(stockItem.setRent)||0,singleRent=Number(stockItem.singleRent)||0;
        const qty=Math.max(0,Number(item.qty)||0);const rentPrice=qty>=3&&setRent>0?setRent:(singleRent>0?singleRent:setRent);
        if(!Number.isFinite(rentPrice)||rentPrice<=0)throw new Error('Stock catalog में किराया दर सही नहीं है: '+item.name);
        return {...item,rentPrice,missingCharge:0,source:'admin',partyName:''};
      });
    }
    // Admin bookings and portal bookings share one local UI list, but are stored in
    // separate RTDB collections. Never allocate a portal ID that collides with an
    // existing admin booking ID: the client merges both collections by ID.
    const adminBookingIds = new Set((await storeList('tent_erp_data/bookings')).map(row => String(row?.id ?? '')).filter(Boolean));
    // Add a cryptographically random suffix so a portal booking is extremely
    // unlikely to share the millisecond timestamp ID generated by the admin UI.
    let id=Date.now()*1000+crypto.randomInt(0,1000);
    while(adminBookingIds.has(String(id)) || await storeGet('erpData/customerBookings/'+String(id)))id++;
    const [bookingNo]=await allocateBookingDisplayNumbers(1);
    if(parsed.data.requestId){
      requestClaim=await claimCustomerBookingRequest(parsed.data.requestId,id);
      if(!requestClaim.claimed){
        const existing=requestClaim.record?.bookingId
          ? await storeGet('erpData/customerBookings/'+String(requestClaim.record.bookingId))
          : null;
        if(existing)return res.status(200).json({ok:true,booking:existing,idempotent:true,message:'यह बुकिंग पहले ही सुरक्षित हो चुकी है।'});
        res.set('Retry-After','2');
        return res.status(409).json({error:'यह बुकिंग पहले से सुरक्षित की जा रही है। कृपया कुछ सेकंड बाद स्थिति जाँचें।',code:'booking_request_in_progress'});
      }
    }
    const {otpVerificationToken:_otpVerificationToken,...bookingInput}=parsed.data;
    const booking={id,bookingNo,...bookingInput,items:customerItems,status:'Pending Approval',partPayments:[],advancePaymentVerified:false,
      advancePaymentStatus:parsed.data.advanceAmount>0?(parsed.data.payMode==='UPI'?'pending-verification':(parsed.data.payMode==='Gateway'?'pending-gateway-verification':'pending-admin-confirmation')):'not-applicable',
      createdAt:new Date().toISOString(),source:'customer-portal'};
        if(parsed.data.payMode==='UPI'&&parsed.data.advanceAmount>0){
      utrKey=phoneKey(parsed.data.utrNumber.trim().toLowerCase());
      const unique=await storeCreateIfAbsent('erpPrivate/utrIndex/'+utrKey,{bookingId:String(id),createdAt:new Date().toISOString()});
      if(!unique){
        await releaseCustomerBookingRequest(requestClaim).catch(()=>{});
        requestClaim=null;
        return res.status(409).json({error:'यह UTR पहले किसी भुगतान में दर्ज हो चुका है।'});
      }
    }
    const saved=await storeCreateIfAbsent('erpData/customerBookings/'+String(id),booking);
    if(!saved){
      if(utrKey)await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});
      await releaseCustomerBookingRequest(requestClaim).catch(()=>{});
      requestClaim=null;
      return res.status(409).json({error:'बुकिंग ID दोबारा बन गई; कृपया फिर प्रयास करें。'});
    }
    bookingPersisted=true;
    if(utrKey){
      try{await storeSet('erpData/payments/advance-'+id,{id:'advance-'+id,bookingId:String(id),amount:parsed.data.advanceAmount,utr:parsed.data.utrNumber.trim(),method:'upi',phone:parsed.data.mob,status:'pending-verification',createdAt:booking.createdAt});}
      catch(error){
        await storeDelete('erpData/customerBookings/'+String(id)).catch(()=>{});
        await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});
        bookingPersisted=false;
        await releaseCustomerBookingRequest(requestClaim).catch(()=>{});
        requestClaim=null;
        throw error;
      }
    }
    // Complete the request key only after the booking AND its optional advance
    // payment record are durable. If payment persistence fails, the catch path
    // can still release this pending claim so a safe retry is possible.
    if(requestClaim){
      await completeCustomerBookingRequest(requestClaim).catch(error=>console.error('Customer booking idempotency completion failed:',error.message));
    }
    // The booking is already durable at this point. Audit logging is secondary:
    // an audit write failure must never turn a successfully saved booking into an
    // HTTP error, because the customer would retry and see a false failure.
    try {
      await appendAuditEvent({ actor: req.actor,action:'customer_booking_created',entityType:'customer_booking',entityId:String(id),before:null,after:auditBookingSummary(booking),source:'customer-portal',note:'New customer portal booking'});
    } catch (auditError) {
      console.error('Customer booking saved but audit event append failed:', auditError.message);
    }
    const notificationResults = await Promise.allSettled([
      (async () => await queueCustomerWhatsAppTemplate(booking, 'booking-pending', 'pending', [
        booking.name || 'Customer', booking.bookingNo || booking.id, booking.date || '-'
      ]))(),
      (async () => await queueAdminBookingWhatsAppAlert(booking))()
    ]);
    if (notificationResults[0].status === 'rejected') {
      console.error('WhatsApp pending booking template failed:', notificationResults[0].reason?.message || notificationResults[0].reason);
    }
    if (notificationResults[1].status === 'rejected') {
      // Notification failures must never undo or hide a booking that is already saved.
      console.error('Admin new-booking WhatsApp alert failed:', notificationResults[1].reason?.message || notificationResults[1].reason);
    }
    res.status(201).json({ok:true,booking,message:'बुकिंग Admin Panel में approval के लिए भेज दी गई। Advance payment UTR सत्यापन के लिए Pending है।'});
  }catch(error){
    if(!bookingPersisted){
      if(utrKey)await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});
      await releaseCustomerBookingRequest(requestClaim).catch(()=>{});
    }
    res.status(503).json({error:error.message});
  }
});
async function allocateBookingDisplayNumbers(count=1) {
  const amount=Math.max(1,Math.min(100,Math.floor(Number(count)||1)));
  if(!adminDb)throw new Error('Booking serial counter database is unavailable.');
  const ref=adminDb.ref('erpPrivate/bookingDisplayCounter');
  const result=await ref.transaction(current=>{
    const last=Number.isSafeInteger(Number(current))&&Number(current)>=999?Number(current):999;
    return last+amount;
  });
  if(!result.committed)throw new Error('Booking serial allocation could not be committed.');
  const last=Number(result.snapshot.val());
  return Array.from({length:amount},(_,index)=>last-amount+index+1);
}

app.post('/api/bookings/allocate-display-numbers', authAdmin, requireDurableStore, async (req,res) => {
  const parsed=z.object({count:z.number().int().min(1).max(100)}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'1 से 100 तक सही booking count भेजें।'});
  try{
    const bookingNumbers=await allocateBookingDisplayNumbers(parsed.data.count);
    res.set('Cache-Control','no-store').json({ok:true,bookingNumbers});
  }catch(error){res.status(503).json({error:error.message});}
});

// Expose only the customer OTP channel switch; never return private SMS/WhatsApp credentials.
app.get('/api/customer/otp-settings', requireDurableStore, async (_req,res) => {
  try {
    const settings = await storeGet('tent_erp_data/settings') || {};
    const configured = String(settings.otpChannel || 'off').toLowerCase();
    const otpChannel = ['sms','whatsapp','both','demo'].includes(configured) ? configured : 'off';
    return res.set('Cache-Control','no-store').json({ ok:true, otpChannel });
  } catch (error) {
    console.error('Public customer OTP settings read failed:', error.message);
    return res.status(503).set('Cache-Control','no-store').json({ error:'Customer OTP settings are temporarily unavailable.' });
  }
});
// Expose only the public shop contact number used by the Customer Panel Developer footer.
app.get('/api/customer/developer-contact', requireDurableStore, async (_req,res) => {
  try {
    const settings = await storeGet('tent_erp_data/settings') || {};
    const contactNo = String(settings.contactNo || '').trim().slice(0, 32);
    const digits = contactNo.replace(/\\D/g, '');
    const safeContactNo = digits.length >= 10 && digits.length <= 15 ? contactNo : '';
    return res.set('Cache-Control','no-store').json({ ok:true, contactNo:safeContactNo });
  } catch (error) {
    console.error('Public customer developer contact read failed:', error.message);
    return res.status(503).set('Cache-Control','no-store').json({ error:'Customer contact details are temporarily unavailable.' });
  }
});
app.get('/api/customer/stock', requireDurableStore, async (_req,res) => {
  try {
    const value=isProd
      ? await firebaseRestGet('tent_erp_data/stock', { timeoutMs: 12000 })
      : await storeGet('tent_erp_data/stock');
    const rows=Array.isArray(value)?value:Object.values(value||{});
    // Public customer catalog exposes stock identity and available quantity only.
    // Rental rates remain private and are resolved from Firebase stock on booking submit.
    const items=rows.map(toPublicCustomerStockItem).filter(Boolean);
    res.set('Cache-Control','no-store');
    res.json({items});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.get('/api/customer/bookings', authAdmin, requireDurableStore, async (_req,res) => {
  try{
    const bookings=(await listCustomerBookingRecords()).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    res.json({bookings});
  }catch(error){res.status(503).json({error:error.message});}
});
const activeStockReservationStatuses = new Set(['Confirmed','Dispatched','Partially Returned']);
function stockReservationKey(source, id) { return String(source) + ':' + String(id); }

// Serialize stock quantity edits and booking reservations through one short
// Firebase lease. This prevents an inventory reduction racing a new booking hold.
async function acquireStockReservationLock() {
  if (!adminDb) throw new Error('Stock reservation database is unavailable.');
  const path = 'erpPrivate/stockReservationMutationLock';
  const owner = crypto.randomUUID();
  const ref = adminDb.ref(path);
  const result = await ref.transaction(current => {
    if (current && Number(current.expiresAt) > Date.now()) return;
    return { owner, expiresAt: Date.now() + 60_000 };
  }, undefined, false);
  if (!result.committed) return null;
  return async () => {
    await ref.transaction(current => current?.owner === owner ? null : undefined, undefined, false);
  };
}
async function reserveCustomerBookingStock(booking, source) {
  const reservationItems = String(booking?.status || '') === 'Confirmed'
    ? (Array.isArray(booking?.items) ? booking.items : [])
    : getUndispatchedReservationItems(booking);
  const ownStockItems = reservationItems.filter(item => item?.source !== 'third-party' && Number(item?.qty) > 0);
  if (!ownStockItems.length) {
    await releaseCustomerBookingStockReservation(booking.id, source);
    return { ok: true, created: false, skipped: true };
  }
  if (!adminDb) throw new Error('Stock reservation database is unavailable.');
  const releaseLock = await acquireStockReservationLock();
  if (!releaseLock) return { ok: false, code: 'stock_busy', error: 'अभी दूसरी Booking/Stock update चल रही है। कुछ सेकंड बाद फिर Confirm करें।' };
  try {
    const [stockValue, portalBookings, adminBookings] = await Promise.all([
      storeGet('tent_erp_data/stock'),
      storeList('erpData/customerBookings'),
      storeList('tent_erp_data/bookings')
    ]);
    const candidate = {
      bookingId: String(booking.id), source, status: 'Confirmed',
      date: booking.date, returnDate: booking.returnDate,
      items: reservationItems.map(item => ({
        name: String(item.name || ''), qty: Number(item.qty) || 0,
        source: item.source === 'third-party' ? 'third-party' : 'admin'
      }))
    };
    const allBookings = [
      ...portalBookings.map(row => ({ ...row, __source: String(row?.source || 'customer-portal') })),
      ...adminBookings.map(row => ({ ...row, __source: 'admin' }))
    ];
    const activeRows = allBookings.filter(row =>
      row && row.id !== undefined && activeStockReservationStatuses.has(String(row.status || ''))
    );
    const seed = {};
    for (const row of activeRows) {
      const entryKey = stockReservationKey(row.__source, row.id);
      if (entryKey === stockReservationKey(source, booking.id)) continue;
      seed[entryKey] = {
        bookingId: String(row.id), source: row.__source, status: String(row.status),
        date: row.date, returnDate: row.returnDate,
        items: getUndispatchedReservationItems(row).map(item => ({
          name: String(item?.name || ''), qty: Number(item?.qty) || 0,
          source: item?.source === 'third-party' ? 'third-party' : 'admin'
        }))
      };
    }
    const key = stockReservationKey(source, booking.id);
    let decision = null, alreadyReserved = false;
    const result = await adminDb.ref('erpPrivate/stockReservations').transaction(current => {
      const merged = mergeStockReservationLedger(current, seed, key, candidate, stockValue);
      decision = merged;
      if (!merged.ok) return;
      alreadyReserved = merged.alreadyReserved;
      return merged.ledger;
    }, undefined, false);
    if (!result.committed) {
      return { ok: false, created: false, ...(decision || { code: 'reservation_conflict', error: 'Stock reservation changed concurrently. Refresh and retry.' }) };
    }
    return { ok: true, created: !alreadyReserved, reservation: candidate };
  } finally {
    await releaseLock().catch(error => console.error('Stock reservation lock release failed:', error.message));
  }
}
async function releaseCustomerBookingStockReservation(bookingId, source) {
  if (!adminDb) return false;
  const key = stockReservationKey(source, bookingId);
  const result = await adminDb.ref('erpPrivate/stockReservations').transaction(current => {
    if (!current || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, key)) return;
    const next = { ...current };
    delete next[key];
    return Object.keys(next).length ? next : null;
  }, undefined, false);
  return result.committed;
}

async function resolveAdminBookingRecordPath(requestedId) {
  const base = 'tent_erp_data/bookings';
  const id = String(requestedId);
  const direct = await storeGet(base + '/' + id);
  if (direct && typeof direct === 'object' && String(direct.id ?? id) === id) return base + '/' + id;
  const collection = await storeGet(base);
  const match = findCustomerBookingEntry(collection, id);
  return match ? base + '/' + match[0] : null;
}

app.patch('/api/admin/bookings/:id/status', authAdmin, requireDurableStore, async (req, res) => {
  if (!/^\d{10,16}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid booking ID.' });
  const parsed = z.object({
    status: z.enum(['Confirmed','Rejected','Cancelled']),
    reason: z.string().trim().max(300).optional()
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid Admin booking decision.' });
  try {
    const path = await resolveAdminBookingRecordPath(req.params.id);
    if (!path) return res.status(404).json({ error: 'Admin booking not found.' });
    const existing = await storeGet(path);
    if (!existing) return res.status(404).json({ error: 'Admin booking not found.' });
    if (existing.status === parsed.data.status) return res.json({ ok: true, booking: existing, idempotent: true });
    const finalStatuses = new Set(['Confirmed','Rejected']);
    if (finalStatuses.has(String(existing.status || '')) && finalStatuses.has(parsed.data.status)) {
      return res.status(409).json({ error: 'Booking decision is already final. Update the booking before making a new decision.' });
    }
    let reservation = null;
    if (parsed.data.status === 'Confirmed') {
      reservation = await reserveCustomerBookingStock(existing, 'admin');
      if (!reservation.ok) {
        return res.status(409).set('Cache-Control','no-store').json({
          error: reservation.error || 'चुनी गई तारीखों में पर्याप्त स्टॉक उपलब्ध नहीं है।',
          code: reservation.code || 'stock_unavailable',
          conflicts: reservation.conflicts || []
        });
      }
    }
    let before = null;
    const updated = await storeTransitionRecord(path,
      current => {
        if (!current || String(current.id ?? req.params.id) !== String(req.params.id)) return false;
        if (current.status === parsed.data.status) return false;
        if (finalStatuses.has(String(current.status || '')) && finalStatuses.has(parsed.data.status)) return false;
        before = auditBookingSummary(current);
        return true;
      },
      current => ({
        ...current, id: current.id ?? req.params.id, status: parsed.data.status,
        updatedAt: new Date().toISOString(),
        ...(parsed.data.status === 'Confirmed' ? { confirmedAt: new Date().toISOString() } : {}),
        ...(parsed.data.status === 'Rejected' ? { rejectedAt: new Date().toISOString(), rejectionReason: parsed.data.reason || '' } : {}),
        ...(parsed.data.status === 'Cancelled' ? { cancelledAt: new Date().toISOString() } : {})
      })
    );
    if (!updated) {
      const latest = await storeGet(path);
      if (latest?.status === parsed.data.status) return res.json({ ok: true, booking: latest, idempotent: true });
      if (reservation?.created && latest?.status !== 'Confirmed') {
        await releaseCustomerBookingStockReservation(req.params.id, 'admin').catch(() => {});
      }
      return res.status(409).json({ error: 'Booking changed concurrently. Refresh and retry.' });
    }
    if (parsed.data.status === 'Rejected' || parsed.data.status === 'Cancelled') {
      await releaseCustomerBookingStockReservation(req.params.id, 'admin').catch(error =>
        console.error('Admin booking stock reservation release failed:', error.message)
      );
    }
    try {
      await appendAuditEvent({
        actor: req.actor, action: 'admin_booking_status_changed', entityType: 'booking',
        entityId: req.params.id, before, after: auditBookingSummary(updated),
        note: 'Admin booking decision committed with shared stock reservation check'
      });
    } catch (auditError) {
      console.error('Admin booking decision committed but audit append failed:', auditError.message);
    }
    return res.set('Cache-Control','no-store').json({ ok: true, booking: updated });
  } catch (error) {
    console.error('Admin booking status update failed:', error.message);
    return res.status(503).json({ error: 'Admin booking decision could not be saved.' });
  }
});

app.patch('/api/customer/bookings/:id/advance', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({verified:z.boolean(),source:z.enum(['customer-portal','whatsapp']),note:z.string().max(300).optional()}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'verified boolean required.'});
  try{
    const resolved=await resolveCustomerBookingRecordPath(req.params.id,parsed.data.source);
    if(resolved?.ambiguous)return res.status(409).json({error:'Multiple customer booking records match this ID and source. Manual reconciliation is required.'});
    const path=resolved?.path;
    if(!path)return res.status(404).json({error:'Customer booking not found.'});
    const desiredStatus=parsed.data.verified?'verified':'rejected';
    let before=null,notFound=false,noAdvance=false,sourceMismatch=false,gatewayManaged=false,finalStatus=null,idempotent=false;
    let booking=await storeTransitionRecord(path,
      current=>{
        notFound=false;noAdvance=false;sourceMismatch=false;gatewayManaged=false;finalStatus=null;
        if(!current){notFound=true;return false;}
        if(String(current.source||'customer-portal')!==parsed.data.source){sourceMismatch=true;return false;}
        if(!(Number(current.advanceAmount)>0)){noAdvance=true;return false;}
        if(String(current.payMode||'').toLowerCase()==='gateway'&&current.advancePaymentVerified!==true){gatewayManaged=true;return false;}
        const currentStatus=String(current.advancePaymentStatus||'').toLowerCase();
        if(currentStatus===desiredStatus){finalStatus=currentStatus;return false;}
        if(['verified','rejected'].includes(currentStatus)||(current.advancePaymentVerified===true&&desiredStatus==='rejected')){
          finalStatus=currentStatus||'verified';return false;
        }
        before=auditBookingSummary(current);return true;
      },
      current=>({...current,id:current.id??req.params.id,advancePaymentVerified:parsed.data.verified,advancePaymentStatus:desiredStatus,
        advancePaymentNote:parsed.data.note||'',updatedAt:new Date().toISOString()})
    );
    if(!booking){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(sourceMismatch)return res.status(409).json({error:'Booking Source does not match this record.'});
      if(noAdvance)return res.status(400).json({error:'No advance payment was submitted.'});
      if(gatewayManaged)return res.status(409).json({error:'यह advance Gateway से verify होगा। Manual verification disabled है।'});
      if(finalStatus===desiredStatus){
        booking=await storeGet(path);
        if(!booking)return res.status(404).json({error:'Customer booking not found.'});
        idempotent=true;
      }else if(finalStatus==='verified'||finalStatus==='rejected'){
        return res.status(409).json({error:'Advance payment has already been reviewed with a different decision.'});
      }else return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    // Repair the companion payment record even on an idempotent retry. This
    // recovers safely if the booking update committed but the payment write timed out.
    const paymentPath='erpData/payments/advance-'+req.params.id,payment=await storeGet(paymentPath);
    if(payment){
      payment.status=desiredStatus;payment.note=booking.advancePaymentNote||parsed.data.note||'';
      payment.verifiedAt=booking.updatedAt||new Date().toISOString();await storeSet(paymentPath,payment);
    }
    if(!idempotent){
      let auditWarning=false;
      try {
        await appendAuditEvent({ actor: req.actor,action:'customer_advance_verification',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking),note:parsed.data.verified?'Advance verified':'Advance rejected'});
      } catch(auditError) {
        auditWarning=true;
        console.error('Customer advance verification committed but audit append failed:',auditError.message);
      }
      if (booking.source === 'whatsapp') {
        try {
          await queueBookingWhatsAppAlert(booking, 'advance-' + (parsed.data.verified ? 'verified' : 'rejected'),
            parsed.data.verified
              ? 'आपकी बुकिंग #' + (booking.bookingNo || booking.id) + ' का एडवांस भुगतान Admin द्वारा सत्यापित कर दिया गया है।'
              : 'आपकी बुकिंग #' + (booking.bookingNo || booking.id) + ' का एडवांस भुगतान सत्यापित नहीं हुआ। कृपया Admin से संपर्क करें।');
        } catch (notifyError) { console.error('WhatsApp advance alert queue failed:', notifyError.message); }
      }
      return res.json({ok:true,booking,...(auditWarning?{auditWarning:true}:{})});
    }
    return res.json({ok:true,booking,idempotent:true});
  }catch(error){res.status(503).json({error:error.message});}
});

app.put('/api/customer/bookings/:id', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({
    name:z.string().trim().min(2).max(120).optional(),
    mob:phoneSchema.optional(),
    address:z.string().trim().min(2).max(500).optional(),
    eventType:z.string().trim().min(1).max(80).optional(),
    guestCount:z.number().int().min(1).max(100000).optional(),
    date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    returnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    items:z.array(z.object({name:z.string().trim().min(1).max(120),qty:z.number().int().positive().max(100000),rentPrice:z.number().finite().min(0).max(1000000),source:z.enum(['admin','third-party']).optional(),partyName:z.string().max(120).optional()})).max(100).optional(),
    source:z.enum(['customer-portal','whatsapp'])
  }).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking edits.',details:parsed.error.flatten()});
  if([parsed.data.date,parsed.data.returnDate].filter(Boolean).some(date=>!isValidIsoDate(date)))return res.status(400).json({error:'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।'});
  try{
    const resolved=await resolveCustomerBookingRecordPath(req.params.id,parsed.data.source);
    if(resolved?.ambiguous)return res.status(409).json({error:'Multiple customer booking records match this ID and source. Manual reconciliation is required.'});
    const path=resolved?.path;
    if(!path)return res.status(404).json({error:'Customer booking not found.'});
    let before=null,notFound=false,dateError=false,sourceMismatch=false;
    const next=await storeTransitionRecord(path,
      current=>{
        notFound=false;dateError=false;sourceMismatch=false;
        if(!current){notFound=true;return false;}
        if(String(current.source||'customer-portal')!==parsed.data.source){sourceMismatch=true;return false;}
        const candidate={...current,...parsed.data};
        if(candidate.returnDate<candidate.date){dateError=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>{const {confirmedAt,rejectedAt,cancelledAt,...preserved}=current;return {...preserved,id:current.id??req.params.id,...parsed.data,status:'Pending',updatedAt:new Date().toISOString()};}
    );
    if(!next){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(sourceMismatch)return res.status(409).json({error:'Booking Source does not match this record.'});
      if(dateError)return res.status(400).json({error:'Return date must not be before dispatch date.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    try { await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source); }
    catch (releaseError) { console.error('Stock reservation release after booking edit failed:', releaseError.message); }
    let auditWarning=false;
    try {
      await appendAuditEvent({ actor: req.actor,action:'customer_booking_edited',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(next)});
    } catch(auditError) {
      auditWarning=true;
      console.error('Customer booking edit committed but audit append failed:',auditError.message);
    }
    res.json({ok:true,booking:next,...(auditWarning?{auditWarning:true}:{})});
  }catch(error){res.status(503).json({error:error.message});}
});


function validateBookingWorkflowConsistency(currentBooking, updates) {
  const booking = { ...(currentBooking || {}), ...(updates || {}) };
  const items = Array.isArray(booking.items) ? booking.items : [];
  const dispatchEntries = Array.isArray(booking.dispatchEntries) ? booking.dispatchEntries : [];
  const returnEntries = Array.isArray(booking.returnEntries) ? booking.returnEntries : [];
  const dispatched = items.map(() => 0);
  const returnedInEntries = items.map(() => 0);
  const firstDispatchDates = items.map(() => null);
  const dispatchTimeline = items.map(() => []);
  const returnTimeline = items.map(() => []);
  for (const entry of dispatchEntries) {
    const index = Number(entry?.itemIndex);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) return 'Dispatch entry में सामान का संदर्भ गलत है।';
    const item = items[index];
    if (String(entry.itemName || '').trim().toLowerCase() !== String(item.name || '').trim().toLowerCase()) return 'Dispatch entry का सामान Booking item से मेल नहीं खाता।';
    const source = entry.source === 'third-party' ? 'third-party' : 'admin';
    const itemSource = item.source === 'third-party' ? 'third-party' : 'admin';
    if (source !== itemSource || (source === 'third-party' && String(entry.partyName || '') !== String(item.partyName || ''))) return 'Dispatch entry का stock source Booking item से मेल नहीं खाता।';
    const qty = Number(entry.qty);
    if (!Number.isInteger(qty) || qty <= 0) return 'Dispatch मात्रा सही पूर्ण संख्या होनी चाहिए।';
    dispatched[index] += qty;
    dispatchTimeline[index].push({ date: String(entry.date || ''), qty });
    if (!firstDispatchDates[index] || entry.date < firstDispatchDates[index]) firstDispatchDates[index] = entry.date;
    if (dispatched[index] > Math.max(0, Number(item.qty) || 0)) return 'कुल Dispatch मात्रा Booking में तय मात्रा से अधिक नहीं हो सकती।';
    if (booking.date && entry.date < booking.date) return 'Dispatch तारीख Booking तारीख से पहले नहीं हो सकती।';
    if (booking.returnDate && entry.date > booking.returnDate) return 'Dispatch तारीख Booking की वापसी तारीख के बाद नहीं हो सकती।';
  }
  for (const entry of returnEntries) {
    const date = String(entry?.date || '');
    if (!isValidIsoDate(date)) return 'Return entry में वास्तविक तारीख दर्ज करें।';
    for (const returned of entry.items || []) {
      const index = Number(returned?.itemIndex), qty = Number(returned?.qty);
      if (!Number.isInteger(index) || index < 0 || index >= items.length) return 'Return entry में सामान का संदर्भ गलत है।';
      const bookingItem = items[index];
      if (returned?.itemName && String(returned.itemName).trim().toLowerCase() !== String(bookingItem.name || '').trim().toLowerCase()) {
        return 'Return entry का सामान Booking item से मेल नहीं खाता।';
      }
      // Source/vendor identity must be checked even when a legacy client omits
      // the optional itemName. Otherwise a forged Return can credit the wrong stock.
      const returnedSource = returned.source === 'third-party' ? 'third-party' : 'admin';
      const bookingSource = bookingItem.source === 'third-party' ? 'third-party' : 'admin';
      if (returnedSource !== bookingSource || (bookingSource === 'third-party' && String(returned.partyName || '') !== String(bookingItem.partyName || ''))) {
        return 'Return entry का stock source Booking item से मेल नहीं खाता।';
      }
      if (!Number.isInteger(qty) || qty < 0) return 'Return मात्रा सही पूर्ण संख्या होनी चाहिए।';
      if (returned?.quality !== undefined && !['Good','Damaged','Needs Repair'].includes(String(returned.quality))) return 'Return सामान की गुणवत्ता सही दर्ज होनी चाहिए।';
      if (firstDispatchDates[index] && date < firstDispatchDates[index]) return 'Return तारीख उस सामान के पहले Dispatch से पहले नहीं हो सकती।';
      returnedInEntries[index] += qty;
      returnTimeline[index].push({ date, qty });
      if (returnedInEntries[index] > dispatched[index]) return 'कुल Return मात्रा वास्तविक Dispatch मात्रा से अधिक नहीं हो सकती।';
    }
  }
  // A return can only reconcile against stock already dispatched on or before that return date.
  // Checking only the booking-wide total would incorrectly allow future dispatches to justify an earlier return.
  for (let index = 0; index < items.length; index++) {
    const events = [
      ...dispatchTimeline[index].map(event => ({ ...event, kind: 'dispatch' })),
      ...returnTimeline[index].map(event => ({ ...event, kind: 'return' }))
    ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'dispatch' ? -1 : 1));
    let cumulativeDispatched = 0, cumulativeReturned = 0;
    for (const event of events) {
      if (event.kind === 'dispatch') cumulativeDispatched += event.qty;
      else {
        cumulativeReturned += event.qty;
        if (cumulativeReturned > cumulativeDispatched) return 'किसी तारीख तक दर्ज Return मात्रा, उस तारीख तक Dispatch हुई मात्रा से अधिक नहीं हो सकती।';
      }
    }
  }
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const returned = Math.max(0, Number(item.returnedQty) || 0);
    const missing = Math.max(0, Number(item.missingQty) || 0);
    if (returned > dispatched[index]) return 'वापस आई मात्रा Dispatch मात्रा से अधिक नहीं हो सकती।';
    if (returned < returnedInEntries[index]) return 'Return entries और Booking की returned quantity में अंतर है।';
    if (missing > dispatched[index] - returned) return 'Missing मात्रा Dispatch के बाद बची हुई मात्रा से अधिक नहीं हो सकती।';
  }
  const finalReturnEntries = returnEntries.filter(entry => String(entry?.mode || '').toUpperCase() === 'FINAL');
  if (finalReturnEntries.length > 1) return 'एक Booking में केवल एक authoritative Final Return रिकॉर्ड हो सकता है।';
  if (booking.status === 'Returned' && finalReturnEntries.length !== 1) return 'Returned स्थिति के लिए Final Return entry आवश्यक है।';
  if (finalReturnEntries.length === 1) {
    const finalDate = String(finalReturnEntries[0].date || '');
    const latestNonRecoveryDate = returnEntries.filter(entry => String(entry?.mode || '').toUpperCase() !== 'MISSING_RECOVERY').map(entry => String(entry?.date || '')).sort().at(-1) || '';
    if (booking.status !== 'Returned') return 'Final Return के साथ Booking स्थिति Returned होनी चाहिए।';
    if (latestNonRecoveryDate !== finalDate) return 'Final Return सबसे अंतिम सामान्य Return तारीख पर दर्ज होना चाहिए।';
    if (String(booking.actualReturnDate || '') !== finalDate) return 'वास्तविक अंतिम वापसी तारीख Final Return entry से मेल नहीं खाती।';
    if (String(booking.fullyReturnedAt || '').slice(0, 10) !== finalDate) return 'पूरी वापसी का समय Final Return entry की तारीख से मेल नहीं खाता।';

    for (let index = 0; index < items.length; index++) {
      const returned = Math.max(0, Number(items[index].returnedQty) || 0);
      const missing = Math.max(0, Number(items[index].missingQty) || 0);
      if (returned !== returnedInEntries[index]) return 'Final Return में दर्ज वास्तविक लौटाई गई मात्रा Booking की returned quantity से मेल नहीं खाती।';
      if (returned + missing !== dispatched[index]) return 'Final Return में हर Dispatch मात्रा Returned या Missing के रूप में दर्ज होनी चाहिए।'
    }
  }
  if (booking.fullyReturnedAt) {
    if (booking.status !== 'Returned') return 'पूरी वापसी का समय केवल Returned स्थिति में दर्ज हो सकता है।';
    for (let index = 0; index < items.length; index++) {
      const returned = Math.max(0, Number(items[index].returnedQty) || 0);
      const missing = Math.max(0, Number(items[index].missingQty) || 0);
      if (returned + missing !== dispatched[index]) return 'Final Return में हर Dispatch मात्रा Returned या Missing के रूप में दर्ज होनी चाहिए।';
    }
  } else if (booking.status === 'Returned') {
    return 'Returned स्थिति के लिए Final Return रिकॉर्ड आवश्यक है।';
  }
  return null;
}

app.put('/api/customer/bookings/:id/workflow', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const itemSchema=z.object({
    name:z.string().trim().min(1).max(120),qty:z.number().int().positive().max(100000),
    rentPrice:z.number().finite().min(0).max(1000000),missingCharge:z.number().finite().min(0).max(1000000).optional().default(0),
    vendorRentRate:z.number().finite().min(0).max(1000000).optional().default(0),
    source:z.enum(['admin','third-party']).optional().default('admin'),partyName:z.string().max(120).optional().default(''),
    returnedQty:z.number().int().min(0).optional().default(0),missingQty:z.number().int().min(0).optional().default(0),
    lastReturnDate:z.string().optional()
  });
  const dispatchSchema=z.object({
    itemIndex:z.number().int().min(0),itemName:z.string().max(120),qty:z.number().int().positive().max(100000),
    date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),unitRent:z.number().finite().min(0),
    vendorRentRate:z.number().finite().min(0).optional().default(0),source:z.enum(['admin','third-party']).optional().default('admin'),
    partyName:z.string().max(120).optional().default(''),createdAt:z.string().optional()
  });
  const returnSchema=z.object({
    date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),mode:z.enum(['FINAL','PARTIAL','MISSING_RECOVERY']),
    items:z.array(z.object({itemIndex:z.number().int().min(0),itemName:z.string().max(120).optional().default(''),source:z.enum(['admin','third-party']).optional().default('admin'),partyName:z.string().max(120).optional().default(''),qty:z.number().int().min(0),quality:z.enum(['Good','Damaged','Needs Repair']).optional().default('Good')})).max(100),
    createdAt:z.string().optional()
  });
  const parsed=z.object({
    source:z.enum(['customer-portal','whatsapp']),
    status:z.enum(['Pending Approval','Confirmed','Dispatched','Partially Returned','Returned','Rejected','Cancelled']).optional(),
    items:z.array(itemSchema).max(100).optional(),dispatchEntries:z.array(dispatchSchema).max(1000).optional(),
    returnEntries:z.array(returnSchema).max(1000).optional(),actualReturnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    lastDispatchDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),lastReturnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    fullyReturnedAt:z.string().nullable().optional(),returnProcessedAt:z.string().nullable().optional(),
    otherCharges:z.number().finite().min(0).optional(),discountAmount:z.number().finite().min(0).optional(),
    partPayments:z.array(z.object({amount:z.number().finite().positive(),method:z.string().max(40).optional(),date:z.string().optional(),note:z.string().max(300).optional()})).max(500).optional(),
    totalPaid:z.number().finite().min(0).optional(),paidAmt:z.number().finite().min(0).optional(),dueAmount:z.number().finite().min(0).optional()
  }).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking workflow update.',details:parsed.error.flatten()});
  const workflowDates=[parsed.data.actualReturnDate,parsed.data.lastDispatchDate,parsed.data.lastReturnDate,...(parsed.data.dispatchEntries||[]).map(entry=>entry.date),...(parsed.data.returnEntries||[]).map(entry=>entry.date),...(parsed.data.items||[]).map(item=>item.lastReturnDate)].filter(Boolean);
  if(workflowDates.some(date=>!isValidIsoDate(date)))return res.status(400).json({error:'Workflow में वास्तविक कैलेंडर तारीख दर्ज करें।'});
  try{
    const resolved=await resolveCustomerBookingRecordPath(req.params.id,parsed.data.source);
    if(resolved?.ambiguous)return res.status(409).json({error:'Multiple customer booking records match this ID and source. Manual reconciliation is required.'});
    const path=resolved?.path;
    if(!path)return res.status(404).json({error:'Customer booking not found.'});
    const existingWorkflowBooking = await storeGet(path);
    if (!existingWorkflowBooking) return res.status(404).json({error:'Customer booking not found.'});
    if (String(existingWorkflowBooking.source || 'customer-portal') !== parsed.data.source) return res.status(409).json({error:'Booking Source does not match this record.'});
    if (Array.isArray(parsed.data.returnEntries)) {
      const finals = parsed.data.returnEntries.filter(entry => String(entry?.mode || '').toUpperCase() === 'FINAL');
      if (finals.length === 1) {
        const date = String(finals[0].date || '');
        parsed.data.actualReturnDate = date;
        parsed.data.lastReturnDate = parsed.data.returnEntries.map(entry => String(entry?.date || '')).sort().at(-1) || '';
        parsed.data.fullyReturnedAt = date;
      }
    }
    const candidateWorkflowBooking = { ...existingWorkflowBooking, ...parsed.data };
    let workflowReservationPrepared = false;
    if (activeStockReservationStatuses.has(String(candidateWorkflowBooking.status || ''))) {
      const reservation = await reserveCustomerBookingStock(candidateWorkflowBooking, parsed.data.source);
      if (!reservation.ok) return res.status(409).set('Cache-Control','no-store').json({
        error: reservation.error || 'चुनी गई तारीखों में पर्याप्त स्टॉक उपलब्ध नहीं है।',
        code: reservation.code || 'stock_unavailable', conflicts: reservation.conflicts || []
      });
      workflowReservationPrepared = true;
    }
    let before=null,validationError=null,notFound=false,sourceMismatch=false;
    const updated=await storeTransitionRecord(path,
      current=>{
        notFound=false;validationError=null;sourceMismatch=false;
        if(!current){notFound=true;return false;}
        if(String(current.source||'customer-portal')!==parsed.data.source){sourceMismatch=true;return false;}
        if (String(current.updatedAt || current.createdAt || '') !== String(existingWorkflowBooking.updatedAt || existingWorkflowBooking.createdAt || '')) return false;
        validationError=validateBookingWorkflowConsistency(current,parsed.data);
        if(validationError)return false;
        before=auditBookingSummary(current);
        return true;
      },
      current=>({...current,id:current.id??req.params.id,...parsed.data,updatedAt:new Date().toISOString()})
    );
    if(!updated){
      if (workflowReservationPrepared) {
        const latestBooking = await storeGet(path);
        if (latestBooking && activeStockReservationStatuses.has(String(latestBooking.status || ''))) {
          await reserveCustomerBookingStock(latestBooking, parsed.data.source).catch(error => console.error('Stock reservation reconciliation failed:', error.message));
        } else {
          await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source).catch(error => console.error('Stock reservation rollback failed:', error.message));
        }
      }
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(sourceMismatch)return res.status(409).json({error:'Booking Source does not match this record.'});
      if(validationError)return res.status(400).json({error:validationError});
      return res.status(409).json({error:'Booking workflow changed concurrently. Refresh and retry.'});
    }
    if (!activeStockReservationStatuses.has(String(updated.status || ''))) {
      try { await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source); }
      catch (releaseError) { console.error('Stock reservation release after workflow update failed:', releaseError.message); }
    }
    let auditWarning=false;
    try {
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_workflow_updated',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(updated),note:'Workflow, dispatch, return or payment fields updated'});
    } catch(auditError) {
      auditWarning=true;
      console.error('Customer booking workflow committed but audit append failed:',auditError.message);
    }
    {
      const afterSummary = auditBookingSummary(updated);
      const eventSuffix = String(updated.updatedAt || Date.now());
      const bookingLabel = updated.bookingNo || updated.id;
      if (afterSummary.dispatchedQty > Number(before?.dispatchedQty || 0)) {
        const dispatchedItems = (Array.isArray(updated.dispatchEntries) ? updated.dispatchEntries : [])
          .map(entry => String(entry.itemName || 'सामान') + ' × ' + String(entry.qty || 0)).join(', ') || 'डिस्पैच सामान';
        try {
          await queueCustomerWhatsAppTemplate(updated, 'dispatch-' + eventSuffix, 'dispatched', [
            updated.name || 'Customer', bookingLabel, dispatchedItems
          ]);
        } catch (notifyError) { console.error('WhatsApp dispatch template failed:', notifyError.message); }
      }
      if (afterSummary.returnedQty > Number(before?.returnedQty || 0) || afterSummary.missingQty > Number(before?.missingQty || 0)) {
        const receivedItems = (Array.isArray(updated.returnEntries) ? updated.returnEntries : [])
          .flatMap(entry => (entry.items || []).map(row => {
            const item = (updated.items || [])[Number(row.itemIndex)];
            return item ? String(item.name || 'सामान') + ' × ' + String(row.qty || 0) : '';
          })).filter(Boolean).join(', ') || 'रिटर्न दर्ज सामान';
        const missingItems = (Array.isArray(updated.items) ? updated.items : [])
          .filter(item => Number(item.missingQty || 0) > 0)
          .map(item => String(item.name || 'सामान') + ' × ' + String(item.missingQty)).join(', ') || 'कोई नहीं';
        try {
          await queueCustomerWhatsAppTemplate(updated, 'return-' + eventSuffix, 'returned', [
            updated.name || 'Customer', bookingLabel, receivedItems, missingItems
          ]);
        } catch (notifyError) { console.error('WhatsApp return template failed:', notifyError.message); }
      }
      const { total: billTotal, paid, due: dueNow } = getBookingNotificationBillAmounts(updated);
      const dueBefore = Number(before?.dueAmount || 0);
      if (dueNow > 0 && dueNow !== dueBefore) {
        try {
          await queueCustomerWhatsAppTemplate(updated, 'due-' + eventSuffix, 'due', [
            updated.name || 'Customer', bookingLabel, dueNow.toFixed(2)
          ]);
        } catch (notifyError) { console.error('WhatsApp due reminder template failed:', notifyError.message); }
        try {
          await queueCustomerWhatsAppTemplate(updated, 'bill-' + eventSuffix, 'bill', [
            updated.name || 'Customer', bookingLabel, billTotal.toFixed(2), paid.toFixed(2), dueNow.toFixed(2)
          ]);
        } catch (notifyError) { console.error('WhatsApp bill template failed:', notifyError.message); }
      }
    }
    res.json({ok:true,booking:updated,auditWarning});
  }catch(error){res.status(503).json({error:error.message});}
});

app.get('/api/customer/bookings/:id/status', customerLookupLimiter, requireDurableStore, async (req,res) => {
  if(!/^\d{1,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking number.'});
  const mobile=String(req.query.mobile||'').replace(/\D/g,'').slice(-10);
  if(!/^\d{10}$/.test(mobile))return res.status(400).json({error:'बुकिंग मोबाइल नंबर दर्ज करें।'});
  try{
    const collection=await storeGet('erpData/customerBookings');
    let entries=Array.isArray(collection)?collection.map((record,index)=>[String(index),record]):Object.entries(collection||{});
    if(!collection&&!adminDb&&!isProd){const prefix='erpData/customerBookings/';entries=[...memoryStore.entries()].filter(([key])=>key.startsWith(prefix)).map(([key,row])=>[key.slice(prefix.length),row]);}
    const byId=entries.filter(([key,row])=>row&&String(row.id??key)===String(req.params.id));
    const matchingMobile=byId.filter(([,row])=>String(row.mob||'').replace(/\D/g,'').slice(-10)===mobile);
    if(matchingMobile.length>1)return res.status(409).json({error:'इस Booking ID और मोबाइल से एक से अधिक रिकॉर्ड मिले। Admin से मिलान कराएँ।'});
    let booking=matchingMobile.length===1?{...matchingMobile[0][1],id:matchingMobile[0][1].id??matchingMobile[0][0]}:null;
    if(!booking){
      const displayMatches=entries.filter(([,row])=>row&&String(row.bookingNo||'')===String(req.params.id)&&String(row.mob||'').replace(/\D/g,'').slice(-10)===mobile);
      if(displayMatches.length>1)return res.status(409).json({error:'इस Booking Number और मोबाइल से एक से अधिक रिकॉर्ड मिले। Admin से मिलान कराएँ।'});
      booking=displayMatches.length?{...displayMatches[0][1],id:displayMatches[0][1].id??displayMatches[0][0]}:null;
    }
    if(!booking)return res.status(404).json({error:'बुकिंग ID और मोबाइल नंबर का मिलान नहीं हुआ।'});
    const safeItems=Array.isArray(booking.items)?booking.items.map(item=>({
      name:String(item?.name||'सामान').slice(0,120),
      qty:Math.max(0,Math.floor(Number(item?.qty)||0))
    })):[];
    const safePayments=Array.isArray(booking.partPayments)?booking.partPayments.map(payment=>({
      amount:Math.max(0,Number(payment?.amount)||0),
      date:String(payment?.date||'').slice(0,32)
    })):[];
    const safeBooking={
      id:booking.id,bookingNo:booking.bookingNo||null,name:String(booking.name||'').slice(0,120),date:booking.date,returnDate:booking.returnDate,eventType:booking.eventType,
      guestCount:booking.guestCount,status:booking.status,items:safeItems,
      dispatchEntryCount:Array.isArray(booking.dispatchEntries)?booking.dispatchEntries.length:0,
      returnEntryCount:Array.isArray(booking.returnEntries)?booking.returnEntries.length:0,
      actualReturnDate:booking.actualReturnDate||null,fullyReturnedAt:booking.fullyReturnedAt||null,
      lastDispatchDate:booking.lastDispatchDate||null,lastReturnDate:booking.lastReturnDate||null,
      advanceAmount:Math.max(0,Number(booking.advanceAmount)||0),dueAmount:Math.max(0,Number(booking.dueAmount)||0),
      advancePaymentStatus:booking.advancePaymentStatus||'not-applicable',advancePaymentVerified:booking.advancePaymentVerified===true,
      payMode:booking.payMode||'',partPayments:safePayments,updatedAt:booking.updatedAt||booking.createdAt
    };
    res.set('Cache-Control','no-store');
    res.json({ok:true,booking:safeBooking});
  }catch(error){res.status(503).json({error:error.message});}
});

app.patch('/api/customer/bookings/:id/status', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({status:z.enum(['Confirmed','Rejected','Cancelled']),source:z.enum(['customer-portal','whatsapp']),reason:z.string().trim().max(300).optional()}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking status.'});
  try{
    const resolved=await resolveCustomerBookingRecordPath(req.params.id,parsed.data.source);
    if(resolved?.ambiguous)return res.status(409).json({error:'Multiple customer booking records match this ID and source. Manual reconciliation is required.'});
    const path=resolved?.path;
    if(!path)return res.status(404).json({error:'Customer booking not found.'});
    // A prior request may have committed the RTDB status change but lost its
    // HTTP response (or failed while writing the audit event). Treat retries
    // of the same decision as successful instead of reporting a false failure.
    const existing=await storeGet(path);
    if(!existing)return res.status(404).json({error:'Customer booking not found.'});
    if(parsed.data.source&&String(existing.source||'customer-portal')!==parsed.data.source)return res.status(409).json({error:'Booking Source does not match this record.'});
    if(existing.status===parsed.data.status)return res.json({ok:true,booking:existing,idempotent:true});
    const finalDecisionStatuses = new Set(['Confirmed','Rejected']);
    if(finalDecisionStatuses.has(String(existing.status||'')) &&
       finalDecisionStatuses.has(parsed.data.status) &&
       existing.status!==parsed.data.status)
      return res.status(409).json({error:'Booking decision is already final. Update the booking before making a new decision.'});
    // Reject a conflicting final decision before touching the stock reservation
    // ledger. Reserving first would leak stock when Rejected -> Confirmed is denied.
    let stockReservation = null;
    if (String(parsed.data.status) === 'Confirmed') {
      stockReservation = await reserveCustomerBookingStock(existing, parsed.data.source);
      if (!stockReservation.ok) {
        return res.status(409).set('Cache-Control','no-store').json({
          error: stockReservation.error || 'चुनी गई तारीखों में पर्याप्त स्टॉक उपलब्ध नहीं है।',
          code: stockReservation.code || 'stock_unavailable',
          conflicts: stockReservation.conflicts || []
        });
      }
    }
    let before=null,notFound=false,decisionConflict=false;
    const booking=await storeTransitionRecord(path,
      current=>{
        notFound=false;decisionConflict=false;
        if(!current){notFound=true;return false;}
        if(parsed.data.source&&String(current.source||'customer-portal')!==parsed.data.source){decisionConflict=true;return false;}
        if(current.status===parsed.data.status){before=null;return false;}
        if(finalDecisionStatuses.has(String(current.status||'')) &&
           finalDecisionStatuses.has(parsed.data.status) &&
           current.status!==parsed.data.status){decisionConflict=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>{const updatedAt=new Date().toISOString();const {confirmedAt,rejectedAt,cancelledAt,...preserved}=current;return {...preserved,id:current.id??req.params.id,status:parsed.data.status,updatedAt,...(parsed.data.status==='Confirmed'?{confirmedAt:updatedAt}:{}),...(parsed.data.status==='Rejected'?{rejectedAt:updatedAt}:{}),...(parsed.data.status==='Cancelled'?{cancelledAt:updatedAt}:{})};}
    );
    if(!booking){
      const latest=await storeGet(path);
      if(notFound||!latest)return res.status(404).json({error:'Customer booking not found.'});
      if(latest.status===parsed.data.status)return res.json({ok:true,booking:latest,idempotent:true});
      if(parsed.data.source&&String(latest.source||'customer-portal')!==parsed.data.source)return res.status(409).json({error:'Booking Source does not match this record.'});
      if(decisionConflict || (finalDecisionStatuses.has(String(latest.status||'')) &&
         finalDecisionStatuses.has(parsed.data.status) && latest.status!==parsed.data.status)) {
        if (stockReservation?.created && latest.status !== 'Confirmed') {
          await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source).catch(() => {});
        }
        return res.status(409).json({error:'Booking decision is already final. Update the booking before making a new decision.'});
      }
      if (stockReservation?.created && latest.status !== 'Confirmed') {
        await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source).catch(() => {});
      }
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    let auditWarning=false;
    try{
      await appendAuditEvent({ actor: req.actor,action:'customer_booking_status_changed',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking)});
    }catch(auditError){
      auditWarning=true;
      console.error('Customer booking status committed but audit append failed:',auditError.message);
    }
    if (parsed.data.status === 'Rejected' || parsed.data.status === 'Cancelled') {
      try { await releaseCustomerBookingStockReservation(req.params.id, parsed.data.source); }
      catch (releaseError) { console.error('Stock reservation release failed:', releaseError.message); }
    }
    if (parsed.data.status === 'Confirmed') {
      try {
        await queueCustomerWhatsAppTemplate(booking, 'booking-confirmed', 'confirmation', [
          booking.bookingNo || booking.id, booking.date || '-'
        ]);
      } catch (notifyError) { console.error('WhatsApp confirmation template failed:', notifyError.message); }
    } else if (parsed.data.status === 'Rejected') {
      try {
        await queueCustomerWhatsAppTemplate(booking, 'booking-rejected', 'rejected', [
          booking.name || 'Customer', booking.bookingNo || booking.id, booking.date || '-',
          parsed.data.reason || 'तारीख पर सामान उपलब्ध नहीं है'
        ]);
      } catch (notifyError) { console.error('WhatsApp rejection template failed:', notifyError.message); }
    }
    res.json({ok:true,booking,...(auditWarning?{auditWarning:true}:{})});
  }catch(error){res.status(503).json({error:error.message});}
});

app.post('/api/whatsapp/document', whatsappSendLimiter, authAdmin, requireDurableStore, async (req,res) => {
  const parsed=z.object({
    to:phoneSchema,
    bookingId:z.string().trim().min(1).max(100).optional(),
    documentId:z.string().trim().min(1).max(100).optional(),
    documentType:z.enum(['booking-slip','invoice','dispatch-slip','return-slip','quotation','tax-invoice']),
    filename:z.string().trim().min(1).max(120),
    pdfBase64:z.string().min(100).max(4_300_000),
    caption:z.string().trim().max(1024).optional(),
    templateParams:z.array(z.string().max(500)).max(10).optional()
  }).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Valid recipient, document reference, document type, filename and PDF are required.'});
  const referenceId=parsed.data.documentId||parsed.data.bookingId;
  if(!referenceId)return res.status(400).json({error:'Booking ID or saved document ID is required.'});
  let buffer;
  try{
    const normalizedTo=normalizeWhatsAppPhone(parsed.data.to);
    if(!normalizedTo)return res.status(400).json({error:'Valid WhatsApp mobile number is required.'});
    const base64=parsed.data.pdfBase64.replace(/^data:application\/pdf;base64,/i,'');
    if(!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)||base64.length%4!==0)return res.status(400).json({error:'PDF data is not valid base64.'});
    buffer=decodeWhatsAppPdfBase64(base64);
    if(!adminApp)throw new Error('Firebase Admin is not configured.');
    const waSettings=await storeGet('tent_erp_data/settings').catch(()=>({}))||{};
    const phoneNumberId=String(waSettings.waPhoneId||process.env.WHATSAPP_PHONE_NUMBER_ID||'').trim();
    const documentTemplateKey=({ 'booking-slip':'confirmation', invoice:'bill', 'dispatch-slip':'dispatched', 'return-slip':'returned' })[parsed.data.documentType];
    const configuredDocumentTemplate=waSettings.whatsappTemplates?.[documentTemplateKey]||{};
    let documentTemplate=null;
    if(configuredDocumentTemplate.documentHeader===true){
      const definition=CUSTOMER_WHATSAPP_TEMPLATES[documentTemplateKey];
      const templateName=String(configuredDocumentTemplate.name||process.env[definition.envName]||'').trim();
      const language=String(configuredDocumentTemplate.language||process.env[definition.languageEnv]||definition.defaultLanguage).trim();
      const templateParams=Array.isArray(parsed.data.templateParams)?parsed.data.templateParams:[];
      if(!templateName)throw new Error('इस PDF के लिए Approved Document Header Template सेट नहीं है।');
      if(templateParams.length!==definition.parameterCount)throw new Error('Document Template में '+definition.parameterCount+' Body Parameters आवश्यक हैं।');
      documentTemplate={templateName,templateParams,language,documentHeader:true};
    }
    const safeFilename=safeWhatsAppPdfFilename(parsed.data.filename);
    const digest=crypto.createHash('sha256').update(buffer).digest('hex');
    const legacyIdempotencyKey='whatsapp-document:'+referenceId+':'+parsed.data.documentType+':'+digest;
    const idempotencyKey=legacyIdempotencyKey+':'+normalizedTo;
    let existingId=phoneKey(idempotencyKey);
    let existing=await storeGet('erpData/whatsappOutbox/'+existingId);
    if(!existing){
      const legacyId=phoneKey(legacyIdempotencyKey);
      const legacyExisting=await storeGet('erpData/whatsappOutbox/'+legacyId);
      if(legacyExisting&&normalizeWhatsAppPhone(legacyExisting.to)===normalizedTo){existing=legacyExisting;existingId=legacyId;}
    }
    if(existing){
      if(['sent','delivered','read'].includes(String(existing.status||''))){
        return res.json({ok:true,duplicate:true,sent:true,outboxId:existingId,status:existing.status,providerMessageId:existing.providerMessageId||null,archiveSaved:existing.document?.archiveSaved===true});
      }
      if(existing.document?.mediaId && ['queued','retry'].includes(String(existing.status||''))){
        await storeTransitionRecord('erpData/whatsappOutbox/'+existingId,
          current=>!!current && ['queued','retry'].includes(String(current.status||'')),
          current=>({...current,...(documentTemplate?{template:documentTemplate}:{}),phoneNumberId:phoneNumberId||current.phoneNumberId,nextAttemptAt:new Date().toISOString(),updatedAt:new Date().toISOString()})
        );
        const retried=await deliverWhatsAppOutboxItem(existingId);
        const latest=await storeGet('erpData/whatsappOutbox/'+existingId);
        return res.status(retried.sent?200:202).json({ok:true,duplicate:true,sent:retried.sent===true,outboxId:existingId,status:latest?.status||existing.status,providerMessageId:latest?.providerMessageId||null,error:retried.error||latest?.lastError||null,archiveSaved:latest?.document?.archiveSaved===true,archiveError:latest?.document?.archiveError||null});
      }
      return res.status(202).json({ok:true,duplicate:true,sent:false,outboxId:existingId,status:existing.status,providerMessageId:existing.providerMessageId||null,error:existing.lastError||'यह दस्तावेज़ Outbox में पहले से processing/retry स्थिति में है।',archiveSaved:existing.document?.archiveSaved===true,archiveError:existing.document?.archiveError||null});
    }
    const objectPath='whatsapp-documents/'+String(referenceId).replace(/[^A-Za-z0-9_-]/g,'_')+'/'+parsed.data.documentType+'/'+digest+'.pdf';
    let archiveSaved=false,archiveError=null;
    try{
      const bucket=getStorage(adminApp).bucket(firebaseStorageBucketName()||undefined);
      await bucket.file(objectPath).save(buffer,{resumable:false,metadata:{contentType:'application/pdf',cacheControl:'private, no-store',metadata:{documentRef:String(referenceId),documentType:parsed.data.documentType,sha256:digest}}});
      archiveSaved=true;
    }catch(storageError){
      archiveError=String(storageError?.message||storageError).slice(0,300);
      console.error('WhatsApp PDF Firebase Storage archive failed:',archiveError);
    }
    const filename=safeFilename.endsWith('.pdf')?safeFilename:safeFilename+'.pdf';
    const mediaId=await uploadWhatsAppDocumentMedia(buffer,filename,phoneNumberId);
    const queued=await queueWhatsAppMessage(idempotencyKey,normalizedTo,parsed.data.caption||'',null,documentTemplate,{
      mediaId,filename,storagePath:archiveSaved?objectPath:null,archiveSaved,archiveError,documentType:parsed.data.documentType,sha256:digest
    });
    const item=await storeGet('erpData/whatsappOutbox/'+queued.id);
    const sent=queued.sent===true;
    await appendAuditEvent({actor:req.actor,action:'whatsapp_document_queued',entityType:'whatsapp_document',entityId:queued.id,before:null,after:{documentRef:String(referenceId),documentType:parsed.data.documentType,status:item?.status||'queued',sent,archiveSaved},note:'PDF uploaded to Meta and WhatsApp delivery tracked in durable Outbox; Firebase Storage archive status recorded separately'});
    res.status(sent?200:202).json({ok:true,sent,outboxId:queued.id,status:item?.status||'queued',providerMessageId:item?.providerMessageId||null,error:queued.error||item?.lastError||null,archiveSaved,archiveError,storagePath:archiveSaved?objectPath:null});
  }catch(error){
    console.error('WhatsApp PDF document send failed:',error.message);
    res.status(502).json({error:error.message||'PDF WhatsApp delivery failed.'});
  }
});

app.post('/api/whatsapp/send', whatsappSendLimiter, authAdmin, requireDurableStore, async (req,res) => {
  const parsed = z.object({ to: phoneSchema, message: z.string().trim().min(1).max(4000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid to and message are required.' });
  try {
    const to = normalizeWhatsAppPhone(parsed.data.to);
    if (!to) return res.status(400).json({ error: 'Valid WhatsApp mobile number is required.' });
    const queued = await queueWhatsAppMessage('admin-send:' + crypto.randomUUID(), to, parsed.data.message);
    const item = await storeGet('erpData/whatsappOutbox/' + queued.id);
    await appendAuditEvent({ actor:req.actor,action:'whatsapp_message_queued',entityType:'whatsapp_message',entityId:queued.id,before:null,after:{status:item?.status||'queued',providerMessageId:item?.providerMessageId||null,sent:queued.sent===true},note:'Admin outbound WhatsApp message queued with durable retry and delivery tracking' });
    res.status(queued.sent===true?200:202).json({ ok:true, sent:queued.sent===true, outboxId:queued.id, status:item?.status||'queued', providerMessageId:item?.providerMessageId||null, error:queued.error||item?.lastError||null });
  } catch(e) { res.status(502).json({ error:e.message }); }
});

app.get('/api/audit-log', authAdmin, requireDurableStore, async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
  try {
    const events = (await storeList('erpData/auditLogs')).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, limit);
    res.set('Cache-Control', 'no-store').json({ events });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.get('/api/admin/payments/gateway-status', authAdmin, requireDurableStore, async (_req,res) => {
  try {
    const settings = await storeGet('tent_erp_data/settings') || {};
    const provider = String(settings.paymentGatewayProvider || 'none').toLowerCase();
    const mode = String(settings.paymentGatewayMode || 'test').toLowerCase();
    const enabled = settings.paymentGatewayEnabled === true;
    const credentials = getGatewayCredentialStatus(provider, mode);
    const webhookCredentials = getGatewayWebhookCredentialStatus(provider, mode);
    const supported = ['razorpay','cashfree','phonepe'].includes(provider);
    return res.set('Cache-Control','no-store').json({
      ok:true, provider, mode, enabled,
      ready: enabled && supported && credentials.configured && webhookCredentials.configured,
      serverCredentialsConfigured: credentials.configured,
      webhookCredentialsConfigured: webhookCredentials.configured,
      publicKeyConfigured: !!(settings.payGatewayKey || credentials.publicKey),
      message: !enabled ? 'Payment gateway is disabled in Admin Settings.'
        : !supported ? 'Select Razorpay, Cashfree or PhonePe in Admin Settings.'
        : !credentials.configured ? 'Selected gateway server credentials are missing for this mode.'
        : !webhookCredentials.configured ? 'Selected gateway webhook credentials are missing for this mode.'
        : 'API and webhook credentials are present. Complete provider sandbox checkout before enabling live payments.'
    });
  } catch (error) {
    return res.status(503).json({ error:'Gateway configuration could not be checked.' });
  }
});
async function reconcileGatewayOrder(orderPath, order) {
  const result=await fetchProviderOrderStatus({provider:order.provider,mode:order.mode,orderId:order.id,providerOrderId:order.providerOrderId});
  if(!result.paid)return {verified:false,status:result.status||'pending'};
  if(result.currency!=='INR'||Number(result.amount)!==Math.round(Number(order.amount)*100))
    throw new Error('Provider payment amount/currency does not match this booking order.');
  const paymentId='gateway-'+order.id, paymentPath='erpData/payments/'+paymentId;
  const payment={
    id:paymentId,bookingId:String(order.bookingId),bookingSource:'customer-portal',
    amount:Number(order.amount),method:String(result.method||order.provider),status:'verified',
    provider:order.provider,providerOrderId:order.providerOrderId,
    providerPaymentId:String(result.transactionId||'').slice(0,120),
    verifiedAt:new Date().toISOString(),createdAt:order.createdAt
  };
  const existingPayment=await storeGet(paymentPath);
  if(existingPayment&&(existingPayment.status!=='verified'||Number(existingPayment.amount)!==payment.amount||String(existingPayment.providerPaymentId)!==payment.providerPaymentId))
    throw new Error('A conflicting payment ledger entry already exists for this order.');
  if(!existingPayment)await storeCreateIfAbsent(paymentPath,payment);
  const bookingPath='erpData/customerBookings/'+String(order.bookingKey);
  const bookingBefore=await storeGet(bookingPath);
  if(!bookingBefore||String(bookingBefore.id??order.bookingKey)!==String(order.bookingId))
    throw new Error('The booking linked to this payment order could not be confirmed.');
  const updatedBooking=await storeTransitionRecord(
    bookingPath,
    current=>current&&String(current.id??order.bookingKey)===String(order.bookingId)&&!(Array.isArray(current.gatewayPaymentIds)&&current.gatewayPaymentIds.includes(paymentId)),
    current=>{
      const now=new Date().toISOString();
      if(order.paymentKind==='advance'){
        if(current.advancePaymentVerified===true||Number(current.advanceAmount)+0.001<Number(order.amount))return current;
        return {...current,advancePaymentVerified:true,advancePaymentStatus:'verified',
          gatewayPaymentIds:[...(Array.isArray(current.gatewayPaymentIds)?current.gatewayPaymentIds:[]),paymentId],updatedAt:now};
      }
      const due=Math.max(0,Number(current.dueAmount)||0);
      if(due+0.001<Number(order.amount))return current;
      const paid=Math.max(0,Number(current.totalPaid??current.paidAmt)||0)+Number(order.amount);
      return {...current,totalPaid:Math.round(paid*100)/100,paidAmt:Math.round(paid*100)/100,
        dueAmount:Math.max(0,Math.round((due-Number(order.amount))*100)/100),
        partPayments:[...(Array.isArray(current.partPayments)?current.partPayments:[]),{amount:Number(order.amount),date:now,method:payment.method,source:'gateway',paymentId,transactionId:payment.providerPaymentId}],
        gatewayPaymentIds:[...(Array.isArray(current.gatewayPaymentIds)?current.gatewayPaymentIds:[]),paymentId],updatedAt:now};
    }
  );
  const bookingAfter=updatedBooking||await storeGet(bookingPath);
  if(!bookingAfter||!Array.isArray(bookingAfter.gatewayPaymentIds)||!bookingAfter.gatewayPaymentIds.includes(paymentId))
    throw new Error('Payment verified by provider but booking ledger update needs retry.');
  await storeTransitionRecord(orderPath,current=>current&&current.status==='created',current=>({...current,status:'paid',providerPaymentId:payment.providerPaymentId,paidAt:payment.verifiedAt,updatedAt:payment.verifiedAt}));
  await appendAuditEvent({action:'gateway_payment_verified',entityType:'payment',entityId:paymentId,before:{status:'created',amount:payment.amount},after:{status:'verified',amount:payment.amount,provider:order.provider},source:'payment-provider',note:'Provider API confirmed captured/successful payment; booking due updated'});
  return {verified:true,status:'paid',amount:payment.amount,paymentKind:order.paymentKind,dueAmount:Number(bookingAfter.dueAmount)||0,advancePaymentVerified:bookingAfter.advancePaymentVerified===true};
}
const gatewayOrderLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'बहुत अधिक payment प्रयास; कुछ देर बाद प्रयास करें।' } });
app.post('/api/customer/payments/gateway/create-order', gatewayOrderLimiter, requireDurableStore, async (req,res) => {
  const parsed = z.object({
    bookingId:z.string().trim().min(1).max(40),
    mobile:z.string().trim().regex(/^\+?[1-9]\d{9,14}$/),
    amount:z.number().finite().positive().max(10_000_000),
    idempotencyKey:z.string().trim().regex(/^[A-Za-z0-9_-]{12,100}$/)
  }).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Booking ID, registered mobile, payment amount and unique request key are required.'});
  let claimedIdemPath=null;
  try {
    const mobile=parsed.data.mobile.replace(/\D/g,'').slice(-10);
    const collection=await storeGet('erpData/customerBookings');
    const entries=Array.isArray(collection)?collection.map((row,index)=>[String(index),row]):Object.entries(collection||{});
    const matches=entries.filter(([key,row])=>row&&String(row.id??key)===parsed.data.bookingId&&String(row.mob||'').replace(/\D/g,'').slice(-10)===mobile);
    if(matches.length!==1)return res.status(matches.length?409:404).json({error:'Booking ID और registered mobile का मिलान नहीं हुआ।'});
    const [bookingKey,booking]=matches[0];
    const settings=await storeGet('tent_erp_data/settings')||{};
    const provider=String(settings.paymentGatewayProvider||'none').toLowerCase();
    const mode=String(settings.paymentGatewayMode||'test').toLowerCase();
    if(settings.paymentGatewayEnabled!==true||!['razorpay','cashfree','phonepe'].includes(provider))
      return res.status(409).json({error:'Online gateway अभी Admin Settings में enabled नहीं है।'});
    const credentialStatus=getGatewayCredentialStatus(provider,mode);
    if(!credentialStatus.configured)return res.status(503).json({error:'Selected gateway के server credentials इस mode में configure नहीं हैं।'});
    const balanceDue=Math.max(0,Number(booking.dueAmount)||0);
    const advanceDue=booking.advancePaymentVerified===true?0:Math.max(0,Number(booking.advanceAmount)||0);
    const paymentKind=balanceDue>0?'balance':'advance';
    const due=balanceDue>0?balanceDue:advanceDue;
    const amount=Math.round(parsed.data.amount*100)/100;
    if(!(due>0))return res.status(409).json({error:'इस booking में अभी payable advance या due amount उपलब्ध नहीं है। Admin से bill/due update कराएँ।'});
    if(amount>due+0.001||(paymentKind==='advance'&&Math.abs(amount-due)>0.001))return res.status(400).json({error:paymentKind==='advance'?'Advance gateway payment पूरी advance राशि का होना चाहिए।':'Payment amount booking के payable amount से अधिक नहीं हो सकता।',dueAmount:due});
    if(['Rejected','Cancelled'].includes(String(booking.status||'')))return res.status(409).json({error:'Cancelled या rejected booking पर payment स्वीकार नहीं है।'});
    const idemHash=phoneKey(parsed.data.idempotencyKey);
    const idemPath='erpPrivate/paymentGatewayRequests/'+idemHash;
    const prior=await storeGet(idemPath);
    if(prior?.orderId){
      const existing=await storeGet('erpData/paymentGatewayOrders/'+prior.orderId);
      if(existing&&existing.bookingId===parsed.data.bookingId&&Number(existing.amount)===amount&&existing.provider===provider&&existing.status==='created')
        return res.set('Cache-Control','no-store').json({ok:true,order:{id:existing.id,provider,mode,amount,currency:'INR',status:'created'},checkout:existing.checkout,idempotent:true});
      return res.status(409).json({error:'यह payment request key पहले उपयोग हो चुकी है या process हो रही है। नई कोशिश के लिए नया request key बनाएँ।'});
    }
    const orderId='th_'+Date.now().toString(36)+'_'+crypto.randomBytes(8).toString('hex');
    const claimed=await storeCreateIfAbsent(idemPath,{orderId,status:'creating',bookingId:parsed.data.bookingId,amount,provider,createdAt:new Date().toISOString()});
    if(!claimed)return res.status(409).json({error:'यह payment request पहले ही process हो रही है।'});
    claimedIdemPath=idemPath;
    const vercelHost=String(process.env.VERCEL_URL||'').replace(/^https?:\/\//i,'').split('/')[0];
    const deploymentOrigin=vercelHost?'https://'+vercelHost:'';
    const origin=String(deploymentEnvironment==='production'
      ? (process.env.PUBLIC_APP_URL||process.env.APP_BASE_URL||'https://tenthouse2026.vercel.app')
      : (deploymentOrigin||process.env.PREVIEW_APP_URL||process.env.APP_BASE_URL||'https://tenthouse2026.vercel.app')).replace(/\/$/,'');
    const providerOrder=await createProviderOrder({
      provider,mode,amount:Math.round(amount*100),orderId,
      customer:{id:parsed.data.bookingId,phone:mobile},origin
    });
    const record={
      id:orderId,bookingId:parsed.data.bookingId,bookingKey,bookingSource:'customer-portal',
      amount,currency:'INR',provider,mode,paymentKind,status:'created',
      providerOrderId:providerOrder.providerOrderId,checkout:providerOrder.checkout,
      customerMobileHash:phoneKey(mobile),idempotencyHash:idemHash,
      createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()
    };
    const saved=await storeCreateIfAbsent('erpData/paymentGatewayOrders/'+orderId,record);
    if(!saved)return res.status(409).json({error:'Payment order ID collision; कृपया पुनः प्रयास करें।'});
    await storeSet(idemPath,{orderId,status:'created',bookingId:parsed.data.bookingId,amount,provider,createdAt:record.createdAt});
    claimedIdemPath=null;
    await appendAuditEvent({action:'gateway_payment_order_created',entityType:'payment_gateway_order',entityId:orderId,after:{provider,mode,amount,status:record.status},source:'customer-portal',note:'Provider order created; payment not yet verified'});
    return res.status(201).set('Cache-Control','no-store').json({ok:true,order:{id:orderId,provider,mode,amount,currency:'INR',status:'created'},checkout:providerOrder.checkout});
  } catch(error) {
    if(claimedIdemPath)await storeDelete(claimedIdemPath).catch(()=>{});
    console.error('Gateway order creation failed:',error.message);
    return res.status(502).json({error:'Payment order create नहीं हो पाया। कुछ देर बाद पुनः प्रयास करें।'});
  }
});
app.get('/api/customer/payments/gateway/:id', gatewayOrderLimiter, requireDurableStore, async (req,res) => {
  if(!/^th_[a-z0-9_]{10,60}$/i.test(req.params.id))return res.status(400).json({error:'Invalid payment order ID.'});
  const mobile=String(req.query.mobile||'').replace(/\D/g,'').slice(-10);
  if(!/^\d{10}$/.test(mobile))return res.status(400).json({error:'Registered mobile is required.'});
  try {
    const order=await storeGet('erpData/paymentGatewayOrders/'+req.params.id);
    if(!order||order.bookingSource!=='customer-portal'||order.customerMobileHash!==phoneKey(mobile))
      return res.status(404).json({error:'Payment order not found.'});
    return res.set('Cache-Control','no-store').json({ok:true,order:{id:order.id,bookingId:order.bookingId,amount:order.amount,currency:order.currency,provider:order.provider,status:order.status,createdAt:order.createdAt,paidAt:order.paidAt||null}});
  } catch(error){return res.status(503).json({error:'Payment status is temporarily unavailable.'});}
});
app.post('/api/customer/payments/gateway/:id/verify-status', gatewayOrderLimiter, requireDurableStore, async (req,res) => {
  const mobile=String(req.body?.mobile||'').replace(/\D/g,'').slice(-10);
  if(!/^\d{10}$/.test(mobile))return res.status(400).json({error:'Registered mobile is required.'});
  if(!/^th_[a-z0-9_]{10,60}$/i.test(req.params.id))return res.status(400).json({error:'Invalid payment order ID.'});
  try {
    const orderPath='erpData/paymentGatewayOrders/'+req.params.id;
    const order=await storeGet(orderPath);
    if(!order||order.bookingSource!=='customer-portal'||order.customerMobileHash!==phoneKey(mobile))
      return res.status(404).json({error:'Payment order not found.'});
    if(order.status==='paid')return res.set('Cache-Control','no-store').json({ok:true,status:'paid',idempotent:true});
    if(order.status!=='created')return res.status(409).json({error:'Payment order is not in a verifiable state.',status:order.status});
    const result=await reconcileGatewayOrder(orderPath,order);
    return res.set('Cache-Control','no-store').json({ok:true,...result});
  } catch(error) {
    console.error('Gateway payment verification failed:',error.message);
    return res.status(503).json({error:'Payment status verify नहीं हो पाया। भुगतान दोबारा न करें; कुछ देर बाद status फिर जाँचें।'});
  }
});
const paymentWebhookLimiter = rateLimit({windowMs:15*60_000,limit:60,standardHeaders:'draft-7',legacyHeaders:false});
app.post('/api/payments/webhook/:provider', paymentWebhookLimiter, requireDurableStore, async (req,res) => {
  const provider=String(req.params.provider||'').toLowerCase();
  if(!['razorpay','cashfree','phonepe'].includes(provider))return res.status(404).json({error:'Unsupported payment provider.'});
  try {
    const rawBody=req.rawBody;
    if(!rawBody||!Buffer.isBuffer(rawBody))return res.status(400).json({error:'Raw webhook body is unavailable.'});
    const body=JSON.parse(rawBody.toString('utf8'));
    let merchantOrderId='', providerOrderId='';
    if(provider==='razorpay'){
      const payment=body?.payload?.payment?.entity||{};
      if(!['payment.captured','order.paid'].includes(String(body.event||'')))return res.status(200).json({ok:true,ignored:true});
      providerOrderId=String(payment.order_id||body?.payload?.order?.entity?.id||'');
    }else if(provider==='cashfree'){
      const data=body?.data||{};
      if(String(body.type||'')!=='PAYMENT_SUCCESS_WEBHOOK')return res.status(200).json({ok:true,ignored:true});
      merchantOrderId=String(data.order?.order_id||data.payment?.order_id||'');
    }else{
      const data=body?.payload||body?.data||{};
      merchantOrderId=String(data.orderId||data.merchantOrderId||data.merchant_order_id||body.merchantOrderId||'');
      if(String(body.event||'')!=='checkout.order.completed'||String(data.state||'').toUpperCase()!=='COMPLETED')return res.status(200).json({ok:true,ignored:true});
    }
    let order=null;
    if(merchantOrderId)order=await storeGet('erpData/paymentGatewayOrders/'+merchantOrderId);
    if(!order&&providerOrderId){
      const all=await storeList('erpData/paymentGatewayOrders');
      order=all.find(item=>item&&item.provider===provider&&item.providerOrderId===providerOrderId)||null;
    }
    if(!order||order.provider!==provider||order.status==='paid')return res.status(200).json({ok:true,ignored:true});
    const secret=getGatewayWebhookSecret(provider,order.mode);
    let valid=false;
    if(provider==='razorpay')valid=verifyRazorpayWebhookSignature({rawBody,signature:req.get('x-razorpay-signature'),secret});
    if(provider==='cashfree'){
      const timestamp=req.get('x-webhook-timestamp');
      valid=verifyCashfreeWebhookSignature({rawBody,signature:req.get('x-webhook-signature'),timestamp,secret});
    }
    if(provider==='phonepe'){
      const prefix=order.mode==='live'?'PHONEPE_LIVE_':'PHONEPE_TEST_';
      const username=String(process.env[prefix+'WEBHOOK_USERNAME']||'');
      const password=String(process.env[prefix+'WEBHOOK_PASSWORD']||'');
      valid=verifyPhonePeBasicWebhook({authorization:req.get('authorization'),username,password});
    }
    if(!valid)return res.status(401).json({error:'Invalid payment webhook signature/authentication.'});
    const eventId=String(req.get('x-razorpay-event-id')||req.get('x-idempotency-key')||body.eventId||body.event_id||crypto.createHash('sha256').update(rawBody).digest('hex')).slice(0,180);
    const eventKey=phoneKey(provider+':'+eventId);
    const eventPath='erpPrivate/paymentWebhookEvents/'+eventKey;
    const eventRecord={provider,eventId,orderId:order.id,eventType:String(body.event||body.type||'payment.update').slice(0,100),
      receivedAt:new Date().toISOString(),payloadHash:crypto.createHash('sha256').update(rawBody).digest('hex'),status:'pending'};
    const accepted=await storeCreateIfAbsent(eventPath,eventRecord);
    if(!accepted){
      const previous=await storeGet(eventPath);
      if(previous?.status==='processed')return res.status(200).json({ok:true,duplicate:true});
      if(previous?.orderId!==order.id||previous?.payloadHash!==eventRecord.payloadHash)return res.status(409).json({error:'Webhook event identifier conflicts with an existing event.'});
    }
    const orderPath='erpData/paymentGatewayOrders/'+order.id;
    await storeTransitionRecord(orderPath,current=>current&&current.status==='created',current=>({...current,webhookReceivedAt:new Date().toISOString(),webhookEventId:eventId,updatedAt:new Date().toISOString()}));
    const refreshed=await storeGet(orderPath);
    const result=await reconcileGatewayOrder(orderPath,refreshed||order);
    if(!result.verified)return res.status(500).json({error:'Provider has not confirmed the payment yet; webhook retry is required.',status:result.status});
    await storeSet(eventPath,{...eventRecord,status:'processed',processedAt:new Date().toISOString(),resultStatus:result.status});
    return res.status(200).json({ok:true,...result});
  }catch(error){
    console.error('Payment webhook processing failed:',provider,error.message);
    return res.status(500).json({error:'Payment webhook processing failed; provider may retry.'});
  }
});
app.post('/api/payments/record-utr', authAdmin, requireDurableStore, async (req,res) => {
  const parsed = z.object({ bookingId:z.string().min(1).max(100), bookingSource:z.enum(['admin','customer-portal','whatsapp']).default('admin'), amount:moneySchema, utr:z.string().min(6).max(80), method:z.enum(['upi','online','cash']).default('upi'), phone:phoneSchema.optional() }).safeParse(req.body);
  if(!parsed.success) return res.status(400).json({ error:'Booking ID, source, amount and UTR are required.' });
  try {
    const collection=parsed.data.bookingSource==='admin'?'tent_erp_data/bookings':'erpData/customerBookings';
    const sourceMatches=row=>parsed.data.bookingSource==='admin'?(!row?.source||String(row.source)==='admin'):String(row?.source||(parsed.data.bookingSource==='customer-portal'?'customer-portal':''))===parsed.data.bookingSource;
    const bookingMatches=(await storeList(collection)).filter(row=>row&&String(row.id)===String(parsed.data.bookingId)&&sourceMatches(row));
    if(bookingMatches.length>1)return res.status(409).json({error:'Multiple bookings match this ID and source. Payment was not recorded.'});
    if(bookingMatches.length!==1)return res.status(404).json({error:'Booking ID and source do not match an existing booking. Payment was not recorded.'});
    const id=crypto.randomUUID(), utrKey=phoneKey(parsed.data.utr.trim().toLowerCase());
    const utrIndexPath='erpPrivate/utrIndex/'+utrKey;
    const unique=await storeCreateIfAbsent(utrIndexPath,{id,createdAt:new Date().toISOString()});
    if(!unique){
      // A client may lose the response after the payment record was committed.
      // Return that same record for an exact retry instead of making the user
      // create a new UTR or treating a successful first request as a duplicate.
      const indexed=await storeGet(utrIndexPath);
      const existing=indexed?.id?await storeGet('erpData/payments/'+indexed.id):null;
      if(existing&&String(existing.bookingId)===String(parsed.data.bookingId)&&String(existing.bookingSource||'admin')===String(parsed.data.bookingSource)&&Number(existing.amount)===Number(parsed.data.amount)&&String(existing.method||'upi')===String(parsed.data.method)&&String(existing.phone||'')===String(parsed.data.phone||'')){
        return res.status(200).set('Cache-Control','no-store').json({ok:true,payment:existing,idempotent:true,message:'यह UTR पहले ही इसी बुकिंग के लिए सुरक्षित हो चुका है।'});
      }
      return res.status(409).json({error:'This UTR has already been submitted for a different payment.'});
    }
    const record={id,...parsed.data,status:'pending-verification',createdAt:new Date().toISOString()};
    try { await storeSet('erpData/payments/'+id,record); }
    catch(error) { await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{}); throw error; }
    await appendAuditEvent({ actor: req.actor,action:'payment_utr_submitted',entityType:'payment',entityId:id,before:null,after:{status:record.status,amount:record.amount,method:record.method},note:'UTR submitted; not treated as verified settlement'});
    res.status(201).json({ok:true,payment:record,message:'Payment entry saved for manual/provider verification. UTR is not proof of settlement by itself.'});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.get('/api/payments/pending', authAdmin, requireDurableStore, async (_req,res) => {
  try { res.json({payments:(await storeList('erpData/payments')).filter(p=>p.status==='pending-verification')}); }
  catch(error) { res.status(503).json({error:error.message}); }
});
app.post('/api/payments/:id/verify', authAdmin, requireDurableStore, async (req,res) => {
  const parsed=z.object({verified:z.boolean(),note:z.string().max(300).optional()}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'verified boolean required'});
  try {
    const path='erpData/payments/'+req.params.id;
    const desiredStatus=parsed.data.verified?'verified':'rejected';
    const paymentBefore=await storeGet(path);
    if(!paymentBefore)return res.status(404).json({error:'Payment not found'});
    // Verification retries must be safe after a timeout or a client-side sync
    // failure. The same final decision returns the existing record without
    // creating a duplicate audit event; a conflicting decision stays blocked.
    if(paymentBefore.status!=='pending-verification'){
      if(paymentBefore.status===desiredStatus)return res.json({ok:true,payment:paymentBefore,idempotent:true});
      return res.status(409).json({error:'Payment has already been reviewed with a different decision.'});
    }
    const payment=await storeTransitionPendingPayment(path,current=>({
      ...current,
      status:desiredStatus,
      note:parsed.data.note||'',
      verifiedAt:new Date().toISOString()
    }));
    if(!payment){
      const existing=await storeGet(path);
      if(!existing)return res.status(404).json({error:'Payment not found'});
      if(existing.status===desiredStatus)return res.json({ok:true,payment:existing,idempotent:true});
      return res.status(409).json({error:'Payment has already been reviewed with a different decision.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'payment_verification',entityType:'payment',entityId:req.params.id,before:{status:paymentBefore.status,amount:Number(paymentBefore.amount)||0},after:{status:payment.status,amount:Number(payment.amount)||0},note:parsed.data.verified?'Payment verified':'Payment rejected'});
    res.json({ok:true,payment});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.use((err,_req,res,_next) => { console.error(err.message); res.status(500).json({ error: isProd ? 'Internal server error' : err.message }); });
// Export the Express application for Vercel's Express adapter. Start a local
// HTTP listener only when running this file directly outside Vercel.
export default app;
if (!process.env.VERCEL) {
  app.listen(port, () => console.log(`ERP API listening on :${port}`));
}
