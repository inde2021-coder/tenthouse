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
import { parseWhatsAppBookingMessage, whatsappMenuPayload } from './whatsapp.js';

const app = express();
const port = Number(process.env.PORT || 8080);
const isProd = process.env.NODE_ENV === 'production';
const deploymentEnvironment = process.env.VERCEL_ENV || (isProd ? 'production' : 'development');
app.disable('x-powered-by');
// Vercel terminates TLS/proxies requests; trust the single platform proxy so rate-limit
// keys use the client address instead of throwing on X-Forwarded-For.
app.set('trust proxy', 1);
// The legacy ERP currently uses inline scripts and inline event handlers, plus the
// Firebase and CDN assets listed below. Keep a strict source allowlist and retain
// the other Helmet protections; remove unsafe-inline after a nonce/hash migration.
app.use(helmet({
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
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://www.gstatic.com', 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com'],
      connectSrc: [
        "'self'",
        'https://*.firebaseio.com', 'wss://*.firebaseio.com',
        'https://*.firebasedatabase.app', 'wss://*.firebasedatabase.app',
        'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com',
        'https://www.googleapis.com', 'https://*.googleapis.com',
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
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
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
  if (serviceAccount && databaseURL) {
    adminApp = getApps().length ? getApps()[0] : initializeApp({ credential: cert(serviceAccount), databaseURL });
    adminCredential = adminApp.options.credential;
    firebaseDatabaseURL = databaseURL.replace(/\/+$/, '');
    adminDb = getDatabase(adminApp);
    adminAuth = getAuth(adminApp);
  }
} catch (error) {
  console.error('Firebase Admin initialization failed:', error.message);
}

// Use the authenticated HTTPS REST endpoint for small serverless reads. The
// Admin SDK's realtime transport can remain pending for minutes on cold Vercel
// instances; a bounded one-shot request avoids tying up customer requests.
async function firebaseRestGet(path, { timeoutMs = 12000, query = {} } = {}) {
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
const phoneKey = value => crypto.createHash('sha256').update(String(value)).digest('hex');
async function storeGet(path) {
  if (adminDb) { const snapshot = await adminDb.ref(path).get(); return snapshot.exists() ? snapshot.val() : null; }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  return memoryStore.has(path) ? memoryStore.get(path) : null;
}
async function storeSet(path, value) {
  if (adminDb) { await adminDb.ref(path).set(value); return value; }
  if (isProd) throw new Error('Persistent Firebase database is not configured.');
  memoryStore.set(path, value); return value;
}
async function storeDelete(path) {
  if (adminDb) { await adminDb.ref(path).remove(); return; }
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
    const result = await adminDb.ref(path).transaction(current => {
      if (!predicate(current)) return;
      return update(current);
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
const authAdmin = async (req, res, next) => {
  try {
    const authorization = String(req.header('authorization') || '');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    // Local-only compatibility for API integration tests and local development.
    // This path is unreachable in production, where Gmail ID-token verification
    // and the erp_admins/{uid} grant remain mandatory.
    const localToken = String(req.header('x-admin-token') || '');
    const configuredLocalToken = String(process.env.ADMIN_API_TOKEN || '');
    if (!isProd && localToken && configuredLocalToken) {
      const supplied = Buffer.from(localToken), configured = Buffer.from(configuredLocalToken);
      if (supplied.length === configured.length && crypto.timingSafeEqual(supplied, configured)) {
        req.actor = { type: 'admin-api-token', id: crypto.createHash('sha256').update(localToken).digest('hex').slice(0, 16) };
        return next();
      }
    }
    // Reject an absent credential as unauthorized even when Firebase Admin is
    // temporarily misconfigured. This avoids leaking infrastructure state.
    if (!match) return res.status(401).json({ error: 'Gmail sign-in required.' });
    if (!adminAuth || !adminDb) return res.status(503).json({ error: 'Firebase Admin Auth/Database is not configured.' });
    const decoded = await adminAuth.verifyIdToken(match[1], true);
    const grant = await adminDb.ref('erp_admins/' + decoded.uid).get();
    if (grant.val() !== true) return res.status(403).json({ error: 'This Google account is not authorized as an ERP administrator.' });
    req.actor = { type: 'firebase-admin', id: decoded.uid, email: decoded.email || null };
    return next();
  } catch (error) {
    const code = String(error?.code || '');
    const status = code.startsWith('auth/') ? 401 : 500;
    if (status === 500) console.error('Admin authentication failed:', error.message);
    return res.status(status).json({ error: status === 401 ? 'Invalid or expired Gmail session.' : 'Admin authentication failed.' });
  }
};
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
// Admin API access requires a verified Firebase ID token and erp_admins/{uid} grant.
app.get('/api/admin/session', adminLoginLimiter, authAdmin, (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, scope: 'admin' }));
// Reports presence/configuration only; never returns secret values.
app.get('/api/diagnostics/providers', authAdmin, (_req, res) => {
  const provider = (process.env.OTP_PROVIDER || 'none').toLowerCase();
  const secretOk = (process.env.OTP_HMAC_SECRET || '').length >= 32 && !/replace_with|unsafe-dev/i.test(process.env.OTP_HMAC_SECRET || '');
  const otpReady = provider === 'twilio'
    ? !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER && secretOk)
    : provider === 'msg91'
      ? !!(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID && secretOk)
      : provider === 'demo' ? !isProd : false;
  res.json({ ok: true, environment: deploymentEnvironment, checks: {
    firebaseAdminAuthReady: !!(adminAuth && adminDb),
    otpHmacSecret: secretOk,
    otpProvider: provider,
    smsOtpReady: otpReady,
    whatsappSendReady: !!(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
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
  if (!response.ok) throw new Error(data?.error?.message || `WhatsApp provider returned ${response.status}`);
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
  if (!response.ok) throw new Error(data?.error?.message || `WhatsApp provider returned ${response.status}`);
  return data;
}
async function sendWhatsAppTemplate(to, templateName, parameters = [], language = 'hi') {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneId) throw new Error('WhatsApp Cloud API credentials are not configured on the server.');
  const version = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method:'POST', signal:AbortSignal.timeout(20000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({
      messaging_product:'whatsapp', recipient_type:'individual', to:String(to).replace(/\D/g,''),
      type:'template', template:{
        name:templateName, language:{code:language},
        ...(parameters.length?{components:[{type:'body',parameters:parameters.map(value=>({type:'text',text:String(value).slice(0,500)}))}]}:{})
      }
    })
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data?.error?.message||`WhatsApp provider returned ${response.status}`);
  return data;
}
async function queueBookingWhatsAppAlert(booking, eventKey, message) {
  if (!booking || booking.source !== 'whatsapp' || !booking.whatsappFrom) return { skipped:true };
  const templateName=String(process.env.WHATSAPP_BOOKING_TEMPLATE_NAME||'').trim();
  if (templateName) {
    return queueWhatsAppMessage('booking-alert:'+booking.id+':'+eventKey, booking.whatsappFrom, message, null, {
      templateName, templateParams:[booking.bookingNo||booking.id,message,booking.date||'']
    });
  }
  return queueWhatsAppMessage('booking-alert:'+booking.id+':'+eventKey, booking.whatsappFrom, message);
}

async function queueWhatsAppMessage(idempotencyKey, to, body, buttons = null, template = null) {
  const id = phoneKey(String(idempotencyKey));
  const path = 'erpData/whatsappOutbox/' + id;
  const record = {
    id, idempotencyKey: String(idempotencyKey), to: String(to).replace(/\D/g, ''),
    body: String(body || '').slice(0, 4000), buttons: Array.isArray(buttons) ? buttons.slice(0,3) : null, template: template && typeof template === 'object' ? template : null,
    status: 'queued', attempts: 0, nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const inserted = await storeCreateIfAbsent(path, record);
  if (!inserted) return { id, duplicate: true };
  await deliverWhatsAppOutboxItem(id);
  return { id, duplicate: false };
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
    const provider = item.template?.templateName
      ? await sendWhatsAppTemplate(item.to, item.template.templateName, item.template.templateParams || [], process.env.WHATSAPP_BOOKING_TEMPLATE_LANGUAGE || 'hi')
      : Array.isArray(item.buttons) && item.buttons.length
        ? await sendWhatsAppButtons(item.to, item.body, item.buttons)
        : await sendWhatsAppText(item.to, item.body);
    const providerMessageId = provider?.messages?.[0]?.id || provider?.message_id || provider?.id || null;
    await storeSet(path, { ...item, status:'sent', providerMessageId, sentAt:new Date().toISOString(), updatedAt:new Date().toISOString(), leaseUntil:null });
    return { sent:true, providerMessageId };
  } catch (error) {
    const attempts = Number(item.attempts || 0) + 1;
    const terminal = attempts >= 7;
    const delayMs = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 8)));
    await storeSet(path, {
      ...item, status:terminal?'dead-letter':'retry', attempts,
      nextAttemptAt:terminal?null:new Date(Date.now()+delayMs).toISOString(),
      lastError:String(error?.message || error).slice(0,500),
      updatedAt:new Date().toISOString(), leaseUntil:null
    });
    return { sent:false, terminal, attempts };
  }
}

async function sendOtpProvider(phone, otp, channel, settings = {}) {
  const hasSavedProvider = Object.prototype.hasOwnProperty.call(settings, 'smsGatewayProvider');
  const provider = String(hasSavedProvider ? settings.smsGatewayProvider : (process.env.OTP_PROVIDER || 'none')).trim().toLowerCase();
  const msg = `आपका Radha Krishna Tent House verification OTP ${otp} है। यह ${process.env.OTP_TTL_SECONDS || 300} सेकंड में समाप्त होगा। इसे किसी से साझा न करें।`;
  if (channel === 'whatsapp') return sendWhatsAppText(phone, msg, settings.waPhoneId);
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
  const otpRecord = { digest, expires: Date.now() + Number(process.env.OTP_TTL_SECONDS || 300) * 1000, tries: 0 };
  let releaseSendLock = null;
  try {
    releaseSendLock = await acquireOtpSendLock(phone);
    if (!releaseSendLock) return res.status(409).json({ error: 'इस मोबाइल नंबर पर OTP भेजने का अनुरोध पहले से चल रहा है; कुछ सेकंड बाद पुनः प्रयास करें।' });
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
    if (result.status === 'verified') return res.json({ verified: true });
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
  if (!/^\\d{10,15}$/.test(String(sender || ''))) throw new Error('ग्राहक का WhatsApp मोबाइल नंबर सही नहीं है।');
  if (!data.name || !data.address || !data.eventType || !data.guestCount || !data.date || !data.returnDate || !data.itemText || !data.quantity) throw new Error('बुकिंग की सभी जरूरी जानकारी उपलब्ध नहीं है।');
  if (!isValidIsoDate(data.date) || !isValidIsoDate(data.returnDate) || data.date < new Date().toISOString().slice(0,10) || data.returnDate < data.date) throw new Error('कार्यक्रम और वापसी की तारीख सही/भविष्य की होनी चाहिए।');
  const release = await acquireBookingReservationLock();
  if (!release) throw new Error('दूसरी बुकिंग का स्टॉक सत्यापन चल रहा है; थोड़ी देर बाद CONFIRM भेजें।');
  try {
    const stockValue = await storeGet('tent_erp_data/stock');
    const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
    const requestedName = String(data.itemText).trim().toLowerCase();
    const stockItem = stockRows.find(row => String(row?.name || row?.item || '').trim().toLowerCase() === requestedName);
    if (!stockItem) throw new Error('"' + data.itemText + '" नाम का सामान Admin stock catalog में exact match नहीं हुआ। सही stock item name भेजें।');
    const qty = Math.floor(Number(data.quantity));
    if (!Number.isInteger(qty) || qty < 1) throw new Error('सामान की मात्रा सही नहीं है।');
    const [portalBookings, adminBookings] = await Promise.all([storeList('erpData/customerBookings'), storeList('tent_erp_data/bookings')]);
    const reserved = getReservedAdminStockByItem([...adminBookings, ...portalBookings], data.date, data.returnDate);
    const available = Math.max(0, Number(stockItem.qty) || 0), alreadyReserved = reserved.get(requestedName) || 0;
    if (qty + alreadyReserved > available) throw new Error('इस तारीख में पर्याप्त स्टॉक उपलब्ध नहीं है। उपलब्ध ' + Math.max(0, available - alreadyReserved) + ', माँगा ' + qty + '।');
    const rentPrice = qty >= 3 && Number(stockItem.setRent) > 0 ? Number(stockItem.setRent) : Number(stockItem.singleRent || stockItem.setRent || 0);
    if (!Number.isFinite(rentPrice) || rentPrice < 0) throw new Error('Stock catalog में इस सामान का किराया सही नहीं है।');
    const existing = portalBookings.find(row => row?.source === 'whatsapp' && row?.whatsappFrom === sender && row?.whatsappInboxId === inboxId);
    if (existing) return existing;
    const adminIds = new Set(adminBookings.map(row => String(row?.id ?? '')).filter(Boolean));
    let id = Date.now() * 1000 + crypto.randomInt(0, 1000);
    while (adminIds.has(String(id)) || await storeGet('erpData/customerBookings/' + String(id))) id++;
    const [bookingNo] = await allocateBookingDisplayNumbers(1);
    const booking = {
      id, bookingNo, requestId: crypto.randomUUID(), name: String(data.name).trim(), mob: '+' + sender,
      address: String(data.address).trim(), eventType: String(data.eventType), guestCount: Number(data.guestCount),
      date: data.date, returnDate: data.returnDate, advanceAmount: 0, payMode: 'Cash', utrNumber: '',
      items: [{ name: String(stockItem.name || stockItem.item).trim(), qty, rentPrice, missingCharge: 0, source: 'admin', partyName: '' }],
      status: 'Pending Approval', partPayments: [], advancePaymentVerified: false, advancePaymentStatus: 'not-applicable',
      createdAt: new Date().toISOString(), source: 'whatsapp', whatsappFrom: sender, whatsappInboxId: inboxId
    };
    if (!await storeCreateIfAbsent('erpData/customerBookings/' + String(id), booking)) throw new Error('Booking record सुरक्षित नहीं हो पाया; कृपया फिर प्रयास करें।');
    await appendAuditEvent({ actor: null, action: 'whatsapp_customer_booking_created', entityType: 'customer_booking', entityId: String(id), before: null, after: auditBookingSummary(booking), source: 'whatsapp', note: 'Customer explicitly confirmed WhatsApp booking; awaiting admin approval' });
    return booking;
  } finally { await release(); }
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
        await storeSet('erpData/whatsappDelivery/' + statusId, {
          messageId: status.id || '', status: status.status || 'unknown',
          recipientId: status.recipient_id || '', timestamp: status.timestamp || '',
          errors: Array.isArray(status.errors) ? status.errors.map(e => ({ code: e.code, title: e.title, message: e.message })) : [],
          updatedAt: new Date().toISOString()
        });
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
            else if (menuChoice === 'WA_BOOK') reply = 'नाम, Event type, event date, return date, guests, address, exact stock item name और quantity भेजें।';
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
            } else if (menuChoice === 'WA_HUMAN') reply = 'आपका संदेश Admin टीम को भेज दिया गया है। कृपया अपना नाम और संपर्क विवरण लिखें।';
            else if (/^(hi|hello|namaste|नमस्ते|menu|start)$/i.test(textBody.trim())) {
              useButtons = true; reply = 'Radhe Krishna Tent House में आपका स्वागत है। कृपया विकल्प चुनें:';
              buttons = [{id:'WA_BOOK',title:'Booking Now'},{id:'WA_TRACK',title:'Track Booking'},{id:'WA_HUMAN',title:'Contact Admin'}];
            } else if (parsedBooking.readyForAdminReview) {
              const draft = { status:'pending-confirmation', fields:parsedBooking.fields, inboxId:record.id, sourceMessageId:msg.id, createdAt:new Date().toISOString() };
              await storeSet(draftPath, draft);
              useButtons = true;
              reply = 'कृपया विवरण जाँचें: ' + parsedBooking.fields.eventType + ', ' + parsedBooking.fields.date + ' से ' + parsedBooking.fields.returnDate + ', ' + parsedBooking.fields.itemText + ' × ' + parsedBooking.fields.quantity + ', मेहमान ' + parsedBooking.fields.guestCount + ', पता ' + parsedBooking.fields.address + '. Confirm करने पर यह Admin approval में जाएगी; अभी final नहीं है।';
              buttons = [{id:'WA_CONFIRM',title:'Confirm Booking'},{id:'WA_EDIT',title:'Edit Details'},{id:'WA_CANCEL',title:'Cancel'}];
            } else reply = 'बुकिंग के लिए ये जानकारी भेजें: ' + parsedBooking.missing.join(', ') + '. उदाहरण: नाम: Ramesh, शादी, तारीख 15-12-2026, वापसी 16-12-2026, मेहमान 250, पता Civil Lines Jabalpur, सामान: Plastic Chair, मात्रा: 100।';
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
app.post('/api/cron/whatsapp-outbox', requireDurableStore, async (req,res) => {
  const secret = String(process.env.CRON_SECRET || process.env.WHATSAPP_CRON_SECRET || '');
  const supplied = String(req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  if (secret.length < 32 || supplied.length !== secret.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    return res.sendStatus(401);
  }
  try {
    const due = (await storeList('erpData/whatsappOutbox'))
      .filter(item => ['queued','retry'].includes(item?.status) || (item?.status === 'processing' && Number(item.leaseUntil || 0) <= Date.now()))
      .filter(item => !item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now())
      .slice(0, 50);
    const results = [];
    for (const item of due) results.push({ id:item.id, ...(await deliverWhatsAppOutboxItem(item.id)) });
    res.set('Cache-Control','no-store').json({ ok:true, processed:results.length, results });
  } catch (error) { res.status(503).json({ error:error.message }); }
});

app.get('/api/whatsapp/inbox', authAdmin, requireDurableStore, async (_req, res) => {
  try {
    const requests = (await storeList('erpData/whatsappInbox')).sort((a,b) => String(b.receivedAt||'').localeCompare(String(a.receivedAt||''))).slice(0,200);
    res.json({ requests });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/whatsapp/inbox/:id/status', authAdmin, requireDurableStore, async (req, res) => {
  const parsed = z.object({ status: z.enum(['pending-review','approved','rejected']), note: z.string().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid status is required.' });
  try {
    const path = 'erpData/whatsappInbox/' + req.params.id;
    const item = await storeGet(path);
    if (!item) return res.status(404).json({ error: 'WhatsApp booking request not found.' });
    item.status = parsed.data.status;
    if (parsed.data.note !== undefined) item.note = parsed.data.note;
    const before={status:item.status};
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
  })).max(100)
}).refine(data => data.payMode !== 'UPI' || data.advanceAmount <= 0 || data.items.length > 0, { message: 'ऑनलाइन एडवांस भुगतान के लिए कम-से-कम एक सामान चुनना आवश्यक है।', path: ['items'] })
  .refine(data => data.returnDate >= data.date, { message: 'Return date must not be before booking date.', path: ['returnDate'] })
  .refine(data => isValidIsoDate(data.date) && isValidIsoDate(data.returnDate), { message: 'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।', path: ['date'] })
  .refine(data => data.payMode !== 'UPI' || data.advanceAmount === 0 || String(data.utrNumber || '').trim().length >= 6, { message: 'UTR is required for online advance payment.', path: ['utrNumber'] });

async function acquireBookingReservationLock(database=adminDb) {
  if (!database) return async () => {};
  const ref = database.ref('erpPrivate/bookingReservationLock');
  const owner = crypto.randomUUID();
  const result = await ref.transaction(current => {
    if (current && Number(current.expiresAt) > Date.now()) return;
    return { owner, expiresAt: Date.now() + 60000 };
  });
  if (!result.committed) return null;
  return async () => {
    await ref.transaction(current => current && current.owner === owner ? null : undefined);
  };
}

app.post('/api/customer/bookings', bookingLimiter, requireDurableStore, async (req,res) => {
  const parsed=customerBookingSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'बुकिंग विवरण सही भरें।',details:parsed.error.flatten()});
  if(parsed.data.date < new Date().toISOString().slice(0,10))return res.status(400).json({error:'बुकिंग तारीख आज या भविष्य की होनी चाहिए।'});
  let releaseReservationLock=null;
  try{
    // Serialize overlapping customer booking checks and the durable booking write.
    releaseReservationLock=await acquireBookingReservationLock();
    if(!releaseReservationLock)return res.status(409).json({error:'दूसरी बुकिंग का स्टॉक सत्यापन चल रहा है; कुछ सेकंड बाद पुनः प्रयास करें।'});
    if(parsed.data.requestId){
      const prior=(await storeList('erpData/customerBookings')).find(row=>String(row?.requestId||'')===parsed.data.requestId);
      if(prior)return res.status(200).json({ok:true,booking:prior,idempotent:true,message:'यह बुकिंग पहले ही सुरक्षित हो चुकी है।'});
    }
    let customerItems=parsed.data.items;
    if(customerItems.length){
      if(!adminDb)return res.status(503).json({error:'सामान और सही किराया सत्यापित करने के लिए Firebase stock catalog उपलब्ध नहीं है।'});
      const stockValue=await storeGet('tent_erp_data/stock');
      const stockRows=Array.isArray(stockValue)?stockValue:Object.values(stockValue||{});
      // Reserve un-dispatched bookings for overlapping rental dates so two customers
      // cannot both book the same physical stock before dispatch updates inventory.
      const [portalBookings, adminBookings] = await Promise.all([
        storeList('erpData/customerBookings'),
        storeList('tent_erp_data/bookings')
      ]);
      // Keep admin and customer-portal collections separate: their numeric IDs
      // are generated independently and may legitimately collide.
      const allBookings = [...adminBookings, ...portalBookings];
      const reservedByName = getReservedAdminStockByItem(allBookings, parsed.data.date, parsed.data.returnDate);
      const requestedByName=new Map();
      for(const item of customerItems){
        if(item.source==='third-party')return res.status(400).json({error:'Customer portal से केवल Admin stock चुना जा सकता है।'});
        const key=String(item.name||'').trim().toLowerCase();
        requestedByName.set(key,(requestedByName.get(key)||0)+item.qty);
      }
      for(const [key,qty] of requestedByName){
        const stockItem=stockRows.find(row=>String(row.name||row.item||'').trim().toLowerCase()===key);
        if(!stockItem)return res.status(409).json({error:'चुना गया सामान अब stock catalog में उपलब्ध नहीं है: '+key});
        const physicalAvailable=Math.max(0,Number(stockItem.qty)||0);
        const alreadyReserved=reservedByName.get(key)||0;
        if(qty+alreadyReserved>physicalAvailable)return res.status(409).json({error:'चुनी गई तारीखों में सामान उपलब्ध नहीं है: '+key+' (स्टॉक '+physicalAvailable+', पहले से बुक '+alreadyReserved+')'});
      }
      customerItems=customerItems.map(item=>{
        const stockItem=stockRows.find(row=>String(row.name||row.item||'').trim().toLowerCase()===String(item.name||'').trim().toLowerCase());
        const setRent=Number(stockItem.setRent)||0,singleRent=Number(stockItem.singleRent)||0;
        const qty=Math.max(0,Number(item.qty)||0);const rentPrice=qty>=3&&setRent>0?setRent:(singleRent>0?singleRent:setRent);
        if(!Number.isFinite(rentPrice)||rentPrice<0)throw new Error('Stock catalog में किराया दर सही नहीं है: '+item.name);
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
    const booking={id,bookingNo,...parsed.data,items:customerItems,status:'Pending Approval',partPayments:[],advancePaymentVerified:false,
      advancePaymentStatus:parsed.data.advanceAmount>0?(parsed.data.payMode==='UPI'?'pending-verification':'pending-admin-confirmation'):'not-applicable',
      createdAt:new Date().toISOString(),source:'customer-portal'};
    let utrKey=null;
    if(parsed.data.payMode==='UPI'&&parsed.data.advanceAmount>0){
      utrKey=phoneKey(parsed.data.utrNumber.trim().toLowerCase());
      const unique=await storeCreateIfAbsent('erpPrivate/utrIndex/'+utrKey,{bookingId:String(id),createdAt:new Date().toISOString()});
      if(!unique)return res.status(409).json({error:'यह UTR पहले किसी भुगतान में दर्ज हो चुका है।'});
    }
    const saved=await storeCreateIfAbsent('erpData/customerBookings/'+String(id),booking);
    if(!saved){if(utrKey)await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});return res.status(409).json({error:'बुकिंग ID दोबारा बन गई; कृपया फिर प्रयास करें।'});}
    if(utrKey){
      try{await storeSet('erpData/payments/advance-'+id,{id:'advance-'+id,bookingId:String(id),amount:parsed.data.advanceAmount,utr:parsed.data.utrNumber.trim(),method:'upi',phone:parsed.data.mob,status:'pending-verification',createdAt:booking.createdAt});}
      catch(error){await storeDelete('erpData/customerBookings/'+String(id)).catch(()=>{});await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});throw error;}
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_created',entityType:'customer_booking',entityId:String(id),before:null,after:auditBookingSummary(booking),source:'customer-portal',note:'New customer portal booking'});
    res.status(201).json({ok:true,booking,message:'बुकिंग Admin Panel में approval के लिए भेज दी गई। Advance payment UTR सत्यापन के लिए Pending है।'});
  }catch(error){res.status(503).json({error:error.message});}
  finally{if(releaseReservationLock){try{await releaseReservationLock();}catch(lockError){console.error('Customer booking reservation lock release failed:',lockError.message);}}}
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

app.get('/api/customer/stock', requireDurableStore, async (_req,res) => {
  try {
    const value=isProd
      ? await firebaseRestGet('tent_erp_data/stock', { timeoutMs: 12000 })
      : await storeGet('tent_erp_data/stock');
    const rows=Array.isArray(value)?value:Object.values(value||{});
    const items=rows.filter(row=>row&&typeof row==='object'&&String(row.name||row.item||'').trim()&&Math.max(0,Number(row.qty)||0)>0)
      .map(row=>({
        name:String(row.name||row.item).trim(),
        nameEn:String(row.nameEn||row.name||row.item).trim(),
        nameHi:String(row.nameHi||'').trim(),
        hsn:String(row.hsn||'').trim(),
        qty:Math.max(0,Number(row.qty)||0),
        singleRent:Math.max(0,Number(row.singleRent)||0),
        setRent:Math.max(0,Number(row.setRent)||0)
      }));
    res.set('Cache-Control','no-store');
    res.json({items});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.get('/api/customer/bookings', authAdmin, requireDurableStore, async (_req,res) => {
  try{
    const bookings=(await storeList('erpData/customerBookings')).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    res.json({bookings});
  }catch(error){res.status(503).json({error:error.message});}
});
app.patch('/api/customer/bookings/:id/advance', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({verified:z.boolean(),note:z.string().max(300).optional()}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'verified boolean required.'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false,noAdvance=false;
    const booking=await storeTransitionRecord(path,
      current=>{
        notFound=false;noAdvance=false;
        if(!current){notFound=true;return false;}
        if(!(Number(current.advanceAmount)>0)){noAdvance=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>({...current,advancePaymentVerified:parsed.data.verified,advancePaymentStatus:parsed.data.verified?'verified':'rejected',
        advancePaymentNote:parsed.data.note||'',updatedAt:new Date().toISOString()})
    );
    if(!booking){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(noAdvance)return res.status(400).json({error:'No advance payment was submitted.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    const paymentPath='erpData/payments/advance-'+req.params.id,payment=await storeGet(paymentPath);
    if(payment){payment.status=parsed.data.verified?'verified':'rejected';payment.note=booking.advancePaymentNote;payment.verifiedAt=booking.updatedAt;await storeSet(paymentPath,payment);}
    await appendAuditEvent({ actor: req.actor,action:'customer_advance_verification',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking),note:parsed.data.verified?'Advance verified':'Advance rejected'});
    if (booking.source === 'whatsapp') {
      try {
        await queueBookingWhatsAppAlert(booking, 'advance-' + (parsed.data.verified ? 'verified' : 'rejected'),
          parsed.data.verified
            ? 'आपकी बुकिंग #' + (booking.bookingNo || booking.id) + ' का एडवांस भुगतान Admin द्वारा सत्यापित कर दिया गया है।'
            : 'आपकी बुकिंग #' + (booking.bookingNo || booking.id) + ' का एडवांस भुगतान सत्यापित नहीं हुआ। कृपया Admin से संपर्क करें।');
      } catch (notifyError) { console.error('WhatsApp advance alert queue failed:', notifyError.message); }
    }
    res.json({ok:true,booking});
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
    items:z.array(z.object({name:z.string().trim().min(1).max(120),qty:z.number().int().positive().max(100000),rentPrice:z.number().finite().min(0).max(1000000),source:z.enum(['admin','third-party']).optional(),partyName:z.string().max(120).optional()})).max(100).optional()
  }).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking edits.',details:parsed.error.flatten()});
  if([parsed.data.date,parsed.data.returnDate].filter(Boolean).some(date=>!isValidIsoDate(date)))return res.status(400).json({error:'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false,dateError=false;
    const next=await storeTransitionRecord(path,
      current=>{
        notFound=false;dateError=false;
        if(!current){notFound=true;return false;}
        const candidate={...current,...parsed.data};
        if(candidate.returnDate<candidate.date){dateError=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>({...current,...parsed.data,updatedAt:new Date().toISOString()})
    );
    if(!next){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(dateError)return res.status(400).json({error:'Return date must not be before dispatch date.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_edited',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(next)});
    res.json({ok:true,booking:next});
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
      if (!Number.isInteger(qty) || qty < 0) return 'Return मात्रा सही पूर्ण संख्या होनी चाहिए।';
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
    items:z.array(z.object({itemIndex:z.number().int().min(0),qty:z.number().int().min(0)})).max(100),
    createdAt:z.string().optional()
  });
  const parsed=z.object({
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
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,validationError=null,notFound=false;
    const updated=await storeTransitionRecord(path,
      current=>{
        notFound=false;validationError=null;
        if(!current){notFound=true;return false;}
        validationError=validateBookingWorkflowConsistency(current,parsed.data);
        if(validationError)return false;
        before=auditBookingSummary(current);
        return true;
      },
      current=>({...current,...parsed.data,updatedAt:new Date().toISOString()})
    );
    if(!updated){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(validationError)return res.status(400).json({error:validationError});
      return res.status(409).json({error:'Booking workflow changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_workflow_updated',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(updated),note:'Workflow, dispatch, return or payment fields updated'});
    if (updated.source === 'whatsapp') {
      const afterSummary = auditBookingSummary(updated);
      const eventSuffix = String(updated.updatedAt || Date.now());
      const alerts = [];
      if (afterSummary.dispatchedQty > Number(before?.dispatchedQty || 0))
        alerts.push(['dispatch-' + eventSuffix, 'आपकी बुकिंग #' + (updated.bookingNo || updated.id) + ' का सामान Dispatch कर दिया गया है।']);
      if (afterSummary.returnedQty > Number(before?.returnedQty || 0))
        alerts.push(['return-' + eventSuffix, 'आपकी बुकिंग #' + (updated.bookingNo || updated.id) + ' का Return दर्ज कर लिया गया है।']);
      if (afterSummary.missingQty > Number(before?.missingQty || 0))
        alerts.push(['missing-' + eventSuffix, 'आपकी बुकिंग #' + (updated.bookingNo || updated.id) + ' में कुछ सामान Missing दर्ज हुआ है। कृपया Admin से विवरण लें।']);
      if (Number(updated.dueAmount || 0) > 0 && Number(updated.dueAmount || 0) !== Number(before?.dueAmount || 0))
        alerts.push(['due-' + eventSuffix, 'आपकी बुकिंग #' + (updated.bookingNo || updated.id) + ' का बकाया भुगतान ₹' + Number(updated.dueAmount || 0) + ' है।']);
      for (const [key, message] of alerts) {
        try { await queueBookingWhatsAppAlert(updated, key, message); }
        catch (notifyError) { console.error('WhatsApp workflow alert queue failed:', notifyError.message); }
      }
    }
    res.json({ok:true,booking:updated});
  }catch(error){res.status(503).json({error:error.message});}
});

app.get('/api/customer/bookings/:id/status', customerLookupLimiter, requireDurableStore, async (req,res) => {
  if(!/^\d{1,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking number.'});
  const mobile=String(req.query.mobile||'').replace(/\D/g,'').slice(-10);
  if(!/^\d{10}$/.test(mobile))return res.status(400).json({error:'बुकिंग मोबाइल नंबर दर्ज करें।'});
  try{
    let booking=await storeGet('erpData/customerBookings/'+req.params.id);
    if(!booking){booking=(await storeList('erpData/customerBookings')).find(row=>String(row?.bookingNo||'')===String(req.params.id))||null;}
    if(!booking||String(booking.mob||'').replace(/\D/g,'').slice(-10)!==mobile)return res.status(404).json({error:'बुकिंग ID और मोबाइल नंबर का मिलान नहीं हुआ।'});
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
      advanceAmount:Math.max(0,Number(booking.advanceAmount)||0),
      advancePaymentStatus:booking.advancePaymentStatus||'not-applicable',advancePaymentVerified:booking.advancePaymentVerified===true,
      payMode:booking.payMode||'',partPayments:safePayments,updatedAt:booking.updatedAt||booking.createdAt
    };
    res.set('Cache-Control','no-store');
    res.json({ok:true,booking:safeBooking});
  }catch(error){res.status(503).json({error:error.message});}
});

app.patch('/api/customer/bookings/:id/status', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({status:z.enum(['Confirmed','Rejected','Cancelled'])}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking status.'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false;
    const booking=await storeTransitionRecord(path,
      current=>{notFound=false;if(!current){notFound=true;return false;}before=auditBookingSummary(current);return true;},
      current=>{const updatedAt=new Date().toISOString();return {...current,status:parsed.data.status,updatedAt,...(parsed.data.status==='Confirmed'?{confirmedAt:updatedAt}:{})};}
    );
    if(!booking){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_status_changed',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking)});
    if (booking.source === 'whatsapp') {
      const alertText = parsed.data.status === 'Confirmed'
        ? 'बधाई! आपकी Tent House बुकिंग #' + (booking.bookingNo || booking.id) + ' Admin द्वारा APPROVED कर दी गई है। कार्यक्रम तारीख: ' + booking.date + '.'
        : parsed.data.status === 'Rejected'
          ? 'आपकी Tent House बुकिंग #' + (booking.bookingNo || booking.id) + ' Admin द्वारा REJECT की गई है। अधिक जानकारी के लिए संपर्क करें।'
          : 'आपकी Tent House बुकिंग #' + (booking.bookingNo || booking.id) + ' CANCEL कर दी गई है।';
      try { await queueBookingWhatsAppAlert(booking, 'status-' + parsed.data.status.toLowerCase(), alertText); }
      catch (notifyError) { console.error('WhatsApp booking status alert queue failed:', notifyError.message); }
    }
    res.json({ok:true,booking});
  }catch(error){res.status(503).json({error:error.message});}
});

app.post('/api/whatsapp/send', whatsappSendLimiter, authAdmin, async (req,res) => {
  const parsed = z.object({ to: phoneSchema, message: z.string().min(1).max(4000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid to and message are required.' });
  try { const provider = await sendWhatsAppText(parsed.data.to, parsed.data.message); await appendAuditEvent({ actor: req.actor,action:'whatsapp_message_sent',entityType:'whatsapp_message',entityId:String(provider?.messageId || provider?.id || crypto.randomUUID()),before:null,after:{provider:provider?.provider||null,status:'accepted'},note:'Provider accepted outbound message; delivery receipt is separate'}); res.json({ ok: true, provider }); }
  catch(e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/audit-log', authAdmin, requireDurableStore, async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
  try {
    const events = (await storeList('erpData/auditLogs')).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, limit);
    res.set('Cache-Control', 'no-store').json({ events });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/payments/record-utr', authAdmin, requireDurableStore, async (req,res) => {
  const parsed = z.object({ bookingId:z.string().min(1).max(100), amount:moneySchema, utr:z.string().min(6).max(80), method:z.enum(['upi','online','cash']).default('upi'), phone:phoneSchema.optional() }).safeParse(req.body);
  if(!parsed.success) return res.status(400).json({ error:'Booking ID, amount and UTR are required.' });
  try {
    const id=crypto.randomUUID(), utrKey=phoneKey(parsed.data.utr.trim().toLowerCase());
    const utrIndexPath='erpPrivate/utrIndex/'+utrKey;
    const unique=await storeCreateIfAbsent(utrIndexPath,{id,createdAt:new Date().toISOString()});
    if(!unique){
      // A client may lose the response after the payment record was committed.
      // Return that same record for an exact retry instead of making the user
      // create a new UTR or treating a successful first request as a duplicate.
      const indexed=await storeGet(utrIndexPath);
      const existing=indexed?.id?await storeGet('erpData/payments/'+indexed.id):null;
      if(existing&&String(existing.bookingId)===String(parsed.data.bookingId)&&Number(existing.amount)===Number(parsed.data.amount)&&String(existing.method||'upi')===String(parsed.data.method)&&String(existing.phone||'')===String(parsed.data.phone||'')){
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

  const id = phoneKey(String(idempotencyKey));
  const path = 'erpData/whatsappOutbox/' + id;
  const record = {
    id, idempotencyKey: String(idempotencyKey), to: String(to).replace(/\D/g, ''),
    body: String(body || '').slice(0, 4000), buttons: Array.isArray(buttons) ? buttons.slice(0,3) : null,
    status: 'queued', attempts: 0, nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const inserted = await storeCreateIfAbsent(path, record);
  if (!inserted) return { id, duplicate: true };
  await deliverWhatsAppOutboxItem(id);
  return { id, duplicate: false };
}

async function deliverWhatsAppOutboxItem(id) {
  const path = 'erpData/whatsappOutbox/' + id;
  const now = Date.now();
  let claimed = false;
  const item = await storeTransitionRecord(path,
    current => {
      if (!current || !['queued','retry'].includes(current.status)) return false;
      if (current.nextAttemptAt && Date.parse(current.nextAttemptAt) > now) return false;
      if (Number(current.attempts || 0) >= 7) return false;
      return true;
    },
    current => { claimed = true; return { ...current, status:'processing', leaseUntil:now+45000, updatedAt:new Date().toISOString() }; }
  );
  if (!item || !claimed) return { skipped:true };
  try {
    const provider = Array.isArray(item.buttons) && item.buttons.length
      ? await sendWhatsAppButtons(item.to, item.body, item.buttons)
      : await sendWhatsAppText(item.to, item.body);
    const providerMessageId = provider?.messages?.[0]?.id || provider?.message_id || provider?.id || null;
    await storeSet(path, { ...item, status:'sent', providerMessageId, sentAt:new Date().toISOString(), updatedAt:new Date().toISOString(), leaseUntil:null });
    return { sent:true, providerMessageId };
  } catch (error) {
    const attempts = Number(item.attempts || 0) + 1;
    const terminal = attempts >= 7;
    const delayMs = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 8)));
    await storeSet(path, {
      ...item, status:terminal?'dead-letter':'retry', attempts,
      nextAttemptAt:terminal?null:new Date(Date.now()+delayMs).toISOString(),
      lastError:String(error?.message || error).slice(0,500),
      updatedAt:new Date().toISOString(), leaseUntil:null
    });
    return { sent:false, terminal, attempts };
  }
}

async function sendOtpProvider(phone, otp, channel, settings = {}) {
  const hasSavedProvider = Object.prototype.hasOwnProperty.call(settings, 'smsGatewayProvider');
  const provider = String(hasSavedProvider ? settings.smsGatewayProvider : (process.env.OTP_PROVIDER || 'none')).trim().toLowerCase();
  const msg = `आपका Radha Krishna Tent House verification OTP ${otp} है। यह ${process.env.OTP_TTL_SECONDS || 300} सेकंड में समाप्त होगा। इसे किसी से साझा न करें।`;
  if (channel === 'whatsapp') return sendWhatsAppText(phone, msg, settings.waPhoneId);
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
  const otpRecord = { digest, expires: Date.now() + Number(process.env.OTP_TTL_SECONDS || 300) * 1000, tries: 0 };
  let releaseSendLock = null;
  try {
    releaseSendLock = await acquireOtpSendLock(phone);
    if (!releaseSendLock) return res.status(409).json({ error: 'इस मोबाइल नंबर पर OTP भेजने का अनुरोध पहले से चल रहा है; कुछ सेकंड बाद पुनः प्रयास करें।' });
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
    if (result.status === 'verified') return res.json({ verified: true });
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
  if (!/^\\d{10,15}$/.test(String(sender || ''))) throw new Error('ग्राहक का WhatsApp मोबाइल नंबर सही नहीं है।');
  if (!data.name || !data.address || !data.eventType || !data.guestCount || !data.date || !data.returnDate || !data.itemText || !data.quantity) throw new Error('बुकिंग की सभी जरूरी जानकारी उपलब्ध नहीं है।');
  if (!isValidIsoDate(data.date) || !isValidIsoDate(data.returnDate) || data.date < new Date().toISOString().slice(0,10) || data.returnDate < data.date) throw new Error('कार्यक्रम और वापसी की तारीख सही/भविष्य की होनी चाहिए।');
  const release = await acquireBookingReservationLock();
  if (!release) throw new Error('दूसरी बुकिंग का स्टॉक सत्यापन चल रहा है; थोड़ी देर बाद CONFIRM भेजें।');
  try {
    const stockValue = await storeGet('tent_erp_data/stock');
    const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
    const requestedName = String(data.itemText).trim().toLowerCase();
    const stockItem = stockRows.find(row => String(row?.name || row?.item || '').trim().toLowerCase() === requestedName);
    if (!stockItem) throw new Error('"' + data.itemText + '" नाम का सामान Admin stock catalog में exact match नहीं हुआ। सही stock item name भेजें।');
    const qty = Math.floor(Number(data.quantity));
    if (!Number.isInteger(qty) || qty < 1) throw new Error('सामान की मात्रा सही नहीं है।');
    const [portalBookings, adminBookings] = await Promise.all([storeList('erpData/customerBookings'), storeList('tent_erp_data/bookings')]);
    const reserved = getReservedAdminStockByItem([...adminBookings, ...portalBookings], data.date, data.returnDate);
    const available = Math.max(0, Number(stockItem.qty) || 0), alreadyReserved = reserved.get(requestedName) || 0;
    if (qty + alreadyReserved > available) throw new Error('इस तारीख में पर्याप्त स्टॉक उपलब्ध नहीं है। उपलब्ध ' + Math.max(0, available - alreadyReserved) + ', माँगा ' + qty + '।');
    const rentPrice = qty >= 3 && Number(stockItem.setRent) > 0 ? Number(stockItem.setRent) : Number(stockItem.singleRent || stockItem.setRent || 0);
    if (!Number.isFinite(rentPrice) || rentPrice < 0) throw new Error('Stock catalog में इस सामान का किराया सही नहीं है।');
    const existing = portalBookings.find(row => row?.source === 'whatsapp' && row?.whatsappFrom === sender && row?.whatsappInboxId === inboxId);
    if (existing) return existing;
    const adminIds = new Set(adminBookings.map(row => String(row?.id ?? '')).filter(Boolean));
    let id = Date.now() * 1000 + crypto.randomInt(0, 1000);
    while (adminIds.has(String(id)) || await storeGet('erpData/customerBookings/' + String(id))) id++;
    const [bookingNo] = await allocateBookingDisplayNumbers(1);
    const booking = {
      id, bookingNo, requestId: crypto.randomUUID(), name: String(data.name).trim(), mob: '+' + sender,
      address: String(data.address).trim(), eventType: String(data.eventType), guestCount: Number(data.guestCount),
      date: data.date, returnDate: data.returnDate, advanceAmount: 0, payMode: 'Cash', utrNumber: '',
      items: [{ name: String(stockItem.name || stockItem.item).trim(), qty, rentPrice, missingCharge: 0, source: 'admin', partyName: '' }],
      status: 'Pending Approval', partPayments: [], advancePaymentVerified: false, advancePaymentStatus: 'not-applicable',
      createdAt: new Date().toISOString(), source: 'whatsapp', whatsappFrom: sender, whatsappInboxId: inboxId
    };
    if (!await storeCreateIfAbsent('erpData/customerBookings/' + String(id), booking)) throw new Error('Booking record सुरक्षित नहीं हो पाया; कृपया फिर प्रयास करें।');
    await appendAuditEvent({ actor: null, action: 'whatsapp_customer_booking_created', entityType: 'customer_booking', entityId: String(id), before: null, after: auditBookingSummary(booking), source: 'whatsapp', note: 'Customer explicitly confirmed WhatsApp booking; awaiting admin approval' });
    return booking;
  } finally { await release(); }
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
        await storeSet('erpData/whatsappDelivery/' + statusId, {
          messageId: status.id || '', status: status.status || 'unknown',
          recipientId: status.recipient_id || '', timestamp: status.timestamp || '',
          errors: Array.isArray(status.errors) ? status.errors.map(e => ({ code: e.code, title: e.title, message: e.message })) : [],
          updatedAt: new Date().toISOString()
        });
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
        const inserted = await storeCreateIfAbsent('erpData/whatsappInbox/' + record.id, record);
        if (!inserted) continue;
        if (msg.from && (textBody || menuChoice)) {
          const draftPath = 'erpData/whatsappDrafts/' + phoneKey(msg.from);
          let reply = '', useButtons = false, buttons = [];
          try {
            if (menuChoice === 'WA_CONFIRM') {
              const draft = await storeGet(draftPath);
              if (!draft || draft.status !== 'pending-confirmation') reply = 'कोई Pending WhatsApp booking draft नहीं मिला। Booking Now चुनकर विवरण दोबारा भेजें।';
              else {
                const booking = await createWhatsAppPendingBooking(draft, msg.from, draft.inboxId);
                await storeSet(draftPath, { ...draft, status: 'submitted', bookingId: String(booking.id), bookingNo: booking.bookingNo, updatedAt: new Date().toISOString() });
                reply = 'धन्यवाद! आपकी बुकिंग #' + booking.bookingNo + ' Admin की मंजूरी के लिए Pending Approval में भेज दी गई है। Admin के approve/reject करने पर WhatsApp संदेश मिलेगा।';
              }
            } else if (menuChoice === 'WA_CANCEL') {
              const draft = await storeGet(draftPath);
              if (draft) await storeSet(draftPath, { ...draft, status: 'cancelled', updatedAt: new Date().toISOString() });
              reply = 'आपकी WhatsApp booking request रद्द कर दी गई है।';
            } else if (menuChoice === 'WA_EDIT') reply = 'कृपया सही/बदली हुई पूरी जानकारी एक ही संदेश में भेजें।';
            else if (menuChoice === 'WA_BOOK') reply = 'नाम, Event type, event date, return date, guests, address, exact stock item name और quantity भेजें।';
            else if (menuChoice === 'WA_TRACK') reply = 'Booking track करने के लिए अपना Booking ID भेजें।';
            else if (menuChoice === 'WA_HUMAN') reply = 'आपका संदेश Admin टीम को भेज दिया गया है। कृपया अपना नाम और संपर्क विवरण लिखें।';
            else if (/^(hi|hello|namaste|नमस्ते|menu|start)$/i.test(textBody.trim())) {
              useButtons = true; reply = 'Radhe Krishna Tent House में आपका स्वागत है। कृपया विकल्प चुनें:';
              buttons = [{id:'WA_BOOK',title:'Booking Now'},{id:'WA_TRACK',title:'Track Booking'},{id:'WA_HUMAN',title:'Contact Admin'}];
            } else if (parsedBooking.readyForAdminReview) {
              const draft = { status:'pending-confirmation', fields:parsedBooking.fields, inboxId:record.id, sourceMessageId:msg.id, createdAt:new Date().toISOString() };
              await storeSet(draftPath, draft);
              useButtons = true;
              reply = 'कृपया विवरण जाँचें: ' + parsedBooking.fields.eventType + ', ' + parsedBooking.fields.date + ' से ' + parsedBooking.fields.returnDate + ', ' + parsedBooking.fields.itemText + ' × ' + parsedBooking.fields.quantity + ', मेहमान ' + parsedBooking.fields.guestCount + ', पता ' + parsedBooking.fields.address + '. Confirm करने पर यह Admin approval में जाएगी; अभी final नहीं है।';
              buttons = [{id:'WA_CONFIRM',title:'Confirm Booking'},{id:'WA_EDIT',title:'Edit Details'},{id:'WA_CANCEL',title:'Cancel'}];
            } else reply = 'बुकिंग के लिए ये जानकारी भेजें: ' + parsedBooking.missing.join(', ') + '. उदाहरण: नाम: Ramesh, शादी, तारीख 15-12-2026, वापसी 16-12-2026, मेहमान 250, पता Civil Lines Jabalpur, सामान: Plastic Chair, मात्रा: 100।';
            if (reply) await queueWhatsAppMessage('inbound-reply:' + msg.id, msg.from, reply, useButtons ? buttons : null);
          } catch (sendError) {
            console.error('WhatsApp reply queue failed:', sendError.message);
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
app.post('/api/cron/whatsapp-outbox', requireDurableStore, async (req,res) => {
  const secret = String(process.env.WHATSAPP_CRON_SECRET || '');
  const supplied = String(req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  if (secret.length < 32 || supplied.length !== secret.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    return res.sendStatus(401);
  }
  try {
    const due = (await storeList('erpData/whatsappOutbox'))
      .filter(item => ['queued','retry'].includes(item?.status) && (!item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now()))
      .slice(0, 50);
    const results = [];
    for (const item of due) results.push({ id:item.id, ...(await deliverWhatsAppOutboxItem(item.id)) });
    res.set('Cache-Control','no-store').json({ ok:true, processed:results.length, results });
  } catch (error) { res.status(503).json({ error:error.message }); }
});

app.get('/api/whatsapp/inbox', authAdmin, requireDurableStore, async (_req, res) => {
  try {
    const requests = (await storeList('erpData/whatsappInbox')).sort((a,b) => String(b.receivedAt||'').localeCompare(String(a.receivedAt||''))).slice(0,200);
    res.json({ requests });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/whatsapp/inbox/:id/status', authAdmin, requireDurableStore, async (req, res) => {
  const parsed = z.object({ status: z.enum(['pending-review','approved','rejected']), note: z.string().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid status is required.' });
  try {
    const path = 'erpData/whatsappInbox/' + req.params.id;
    const item = await storeGet(path);
    if (!item) return res.status(404).json({ error: 'WhatsApp booking request not found.' });
    item.status = parsed.data.status;
    if (parsed.data.note !== undefined) item.note = parsed.data.note;
    const before={status:item.status};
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
  })).max(100)
}).refine(data => data.payMode !== 'UPI' || data.advanceAmount <= 0 || data.items.length > 0, { message: 'ऑनलाइन एडवांस भुगतान के लिए कम-से-कम एक सामान चुनना आवश्यक है।', path: ['items'] })
  .refine(data => data.returnDate >= data.date, { message: 'Return date must not be before booking date.', path: ['returnDate'] })
  .refine(data => isValidIsoDate(data.date) && isValidIsoDate(data.returnDate), { message: 'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।', path: ['date'] })
  .refine(data => data.payMode !== 'UPI' || data.advanceAmount === 0 || String(data.utrNumber || '').trim().length >= 6, { message: 'UTR is required for online advance payment.', path: ['utrNumber'] });

async function acquireBookingReservationLock(database=adminDb) {
  if (!database) return async () => {};
  const ref = database.ref('erpPrivate/bookingReservationLock');
  const owner = crypto.randomUUID();
  const result = await ref.transaction(current => {
    if (current && Number(current.expiresAt) > Date.now()) return;
    return { owner, expiresAt: Date.now() + 60000 };
  });
  if (!result.committed) return null;
  return async () => {
    await ref.transaction(current => current && current.owner === owner ? null : undefined);
  };
}

app.post('/api/customer/bookings', bookingLimiter, requireDurableStore, async (req,res) => {
  const parsed=customerBookingSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'बुकिंग विवरण सही भरें।',details:parsed.error.flatten()});
  if(parsed.data.date < new Date().toISOString().slice(0,10))return res.status(400).json({error:'बुकिंग तारीख आज या भविष्य की होनी चाहिए।'});
  let releaseReservationLock=null;
  try{
    // Serialize overlapping customer booking checks and the durable booking write.
    releaseReservationLock=await acquireBookingReservationLock();
    if(!releaseReservationLock)return res.status(409).json({error:'दूसरी बुकिंग का स्टॉक सत्यापन चल रहा है; कुछ सेकंड बाद पुनः प्रयास करें।'});
    if(parsed.data.requestId){
      const prior=(await storeList('erpData/customerBookings')).find(row=>String(row?.requestId||'')===parsed.data.requestId);
      if(prior)return res.status(200).json({ok:true,booking:prior,idempotent:true,message:'यह बुकिंग पहले ही सुरक्षित हो चुकी है।'});
    }
    let customerItems=parsed.data.items;
    if(customerItems.length){
      if(!adminDb)return res.status(503).json({error:'सामान और सही किराया सत्यापित करने के लिए Firebase stock catalog उपलब्ध नहीं है।'});
      const stockValue=await storeGet('tent_erp_data/stock');
      const stockRows=Array.isArray(stockValue)?stockValue:Object.values(stockValue||{});
      // Reserve un-dispatched bookings for overlapping rental dates so two customers
      // cannot both book the same physical stock before dispatch updates inventory.
      const [portalBookings, adminBookings] = await Promise.all([
        storeList('erpData/customerBookings'),
        storeList('tent_erp_data/bookings')
      ]);
      // Keep admin and customer-portal collections separate: their numeric IDs
      // are generated independently and may legitimately collide.
      const allBookings = [...adminBookings, ...portalBookings];
      const reservedByName = getReservedAdminStockByItem(allBookings, parsed.data.date, parsed.data.returnDate);
      const requestedByName=new Map();
      for(const item of customerItems){
        if(item.source==='third-party')return res.status(400).json({error:'Customer portal से केवल Admin stock चुना जा सकता है।'});
        const key=String(item.name||'').trim().toLowerCase();
        requestedByName.set(key,(requestedByName.get(key)||0)+item.qty);
      }
      for(const [key,qty] of requestedByName){
        const stockItem=stockRows.find(row=>String(row.name||row.item||'').trim().toLowerCase()===key);
        if(!stockItem)return res.status(409).json({error:'चुना गया सामान अब stock catalog में उपलब्ध नहीं है: '+key});
        const physicalAvailable=Math.max(0,Number(stockItem.qty)||0);
        const alreadyReserved=reservedByName.get(key)||0;
        if(qty+alreadyReserved>physicalAvailable)return res.status(409).json({error:'चुनी गई तारीखों में सामान उपलब्ध नहीं है: '+key+' (स्टॉक '+physicalAvailable+', पहले से बुक '+alreadyReserved+')'});
      }
      customerItems=customerItems.map(item=>{
        const stockItem=stockRows.find(row=>String(row.name||row.item||'').trim().toLowerCase()===String(item.name||'').trim().toLowerCase());
        const setRent=Number(stockItem.setRent)||0,singleRent=Number(stockItem.singleRent)||0;
        const qty=Math.max(0,Number(item.qty)||0);const rentPrice=qty>=3&&setRent>0?setRent:(singleRent>0?singleRent:setRent);
        if(!Number.isFinite(rentPrice)||rentPrice<0)throw new Error('Stock catalog में किराया दर सही नहीं है: '+item.name);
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
    const booking={id,bookingNo,...parsed.data,items:customerItems,status:'Pending Approval',partPayments:[],advancePaymentVerified:false,
      advancePaymentStatus:parsed.data.advanceAmount>0?(parsed.data.payMode==='UPI'?'pending-verification':'pending-admin-confirmation'):'not-applicable',
      createdAt:new Date().toISOString(),source:'customer-portal'};
    let utrKey=null;
    if(parsed.data.payMode==='UPI'&&parsed.data.advanceAmount>0){
      utrKey=phoneKey(parsed.data.utrNumber.trim().toLowerCase());
      const unique=await storeCreateIfAbsent('erpPrivate/utrIndex/'+utrKey,{bookingId:String(id),createdAt:new Date().toISOString()});
      if(!unique)return res.status(409).json({error:'यह UTR पहले किसी भुगतान में दर्ज हो चुका है।'});
    }
    const saved=await storeCreateIfAbsent('erpData/customerBookings/'+String(id),booking);
    if(!saved){if(utrKey)await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});return res.status(409).json({error:'बुकिंग ID दोबारा बन गई; कृपया फिर प्रयास करें।'});}
    if(utrKey){
      try{await storeSet('erpData/payments/advance-'+id,{id:'advance-'+id,bookingId:String(id),amount:parsed.data.advanceAmount,utr:parsed.data.utrNumber.trim(),method:'upi',phone:parsed.data.mob,status:'pending-verification',createdAt:booking.createdAt});}
      catch(error){await storeDelete('erpData/customerBookings/'+String(id)).catch(()=>{});await storeDelete('erpPrivate/utrIndex/'+utrKey).catch(()=>{});throw error;}
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_created',entityType:'customer_booking',entityId:String(id),before:null,after:auditBookingSummary(booking),source:'customer-portal',note:'New customer portal booking'});
    res.status(201).json({ok:true,booking,message:'बुकिंग Admin Panel में approval के लिए भेज दी गई। Advance payment UTR सत्यापन के लिए Pending है।'});
  }catch(error){res.status(503).json({error:error.message});}
  finally{if(releaseReservationLock){try{await releaseReservationLock();}catch(lockError){console.error('Customer booking reservation lock release failed:',lockError.message);}}}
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

app.get('/api/customer/stock', requireDurableStore, async (_req,res) => {
  try {
    const value=isProd
      ? await firebaseRestGet('tent_erp_data/stock', { timeoutMs: 12000 })
      : await storeGet('tent_erp_data/stock');
    const rows=Array.isArray(value)?value:Object.values(value||{});
    const items=rows.filter(row=>row&&typeof row==='object'&&String(row.name||row.item||'').trim()&&Math.max(0,Number(row.qty)||0)>0)
      .map(row=>({
        name:String(row.name||row.item).trim(),
        nameEn:String(row.nameEn||row.name||row.item).trim(),
        nameHi:String(row.nameHi||'').trim(),
        hsn:String(row.hsn||'').trim(),
        qty:Math.max(0,Number(row.qty)||0),
        singleRent:Math.max(0,Number(row.singleRent)||0),
        setRent:Math.max(0,Number(row.setRent)||0)
      }));
    res.set('Cache-Control','no-store');
    res.json({items});
  } catch(error) { res.status(503).json({error:error.message}); }
});
app.get('/api/customer/bookings', authAdmin, requireDurableStore, async (_req,res) => {
  try{
    const bookings=(await storeList('erpData/customerBookings')).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    res.json({bookings});
  }catch(error){res.status(503).json({error:error.message});}
});
app.patch('/api/customer/bookings/:id/advance', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({verified:z.boolean(),note:z.string().max(300).optional()}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'verified boolean required.'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false,noAdvance=false;
    const booking=await storeTransitionRecord(path,
      current=>{
        notFound=false;noAdvance=false;
        if(!current){notFound=true;return false;}
        if(!(Number(current.advanceAmount)>0)){noAdvance=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>({...current,advancePaymentVerified:parsed.data.verified,advancePaymentStatus:parsed.data.verified?'verified':'rejected',
        advancePaymentNote:parsed.data.note||'',updatedAt:new Date().toISOString()})
    );
    if(!booking){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(noAdvance)return res.status(400).json({error:'No advance payment was submitted.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    const paymentPath='erpData/payments/advance-'+req.params.id,payment=await storeGet(paymentPath);
    if(payment){payment.status=parsed.data.verified?'verified':'rejected';payment.note=booking.advancePaymentNote;payment.verifiedAt=booking.updatedAt;await storeSet(paymentPath,payment);}
    await appendAuditEvent({ actor: req.actor,action:'customer_advance_verification',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking),note:parsed.data.verified?'Advance verified':'Advance rejected'});
    res.json({ok:true,booking});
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
    items:z.array(z.object({name:z.string().trim().min(1).max(120),qty:z.number().int().positive().max(100000),rentPrice:z.number().finite().min(0).max(1000000),source:z.enum(['admin','third-party']).optional(),partyName:z.string().max(120).optional()})).max(100).optional()
  }).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking edits.',details:parsed.error.flatten()});
  if([parsed.data.date,parsed.data.returnDate].filter(Boolean).some(date=>!isValidIsoDate(date)))return res.status(400).json({error:'बुकिंग और वापसी की तारीख वास्तविक कैलेंडर तारीख होनी चाहिए।'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false,dateError=false;
    const next=await storeTransitionRecord(path,
      current=>{
        notFound=false;dateError=false;
        if(!current){notFound=true;return false;}
        const candidate={...current,...parsed.data};
        if(candidate.returnDate<candidate.date){dateError=true;return false;}
        before=auditBookingSummary(current);return true;
      },
      current=>({...current,...parsed.data,updatedAt:new Date().toISOString()})
    );
    if(!next){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(dateError)return res.status(400).json({error:'Return date must not be before dispatch date.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_edited',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(next)});
    res.json({ok:true,booking:next});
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
      if (!Number.isInteger(qty) || qty < 0) return 'Return मात्रा सही पूर्ण संख्या होनी चाहिए।';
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
    items:z.array(z.object({itemIndex:z.number().int().min(0),qty:z.number().int().min(0)})).max(100),
    createdAt:z.string().optional()
  });
  const parsed=z.object({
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
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,validationError=null,notFound=false;
    const updated=await storeTransitionRecord(path,
      current=>{
        notFound=false;validationError=null;
        if(!current){notFound=true;return false;}
        validationError=validateBookingWorkflowConsistency(current,parsed.data);
        if(validationError)return false;
        before=auditBookingSummary(current);
        return true;
      },
      current=>({...current,...parsed.data,updatedAt:new Date().toISOString()})
    );
    if(!updated){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      if(validationError)return res.status(400).json({error:validationError});
      return res.status(409).json({error:'Booking workflow changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_workflow_updated',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(updated),note:'Workflow, dispatch, return or payment fields updated'});
    res.json({ok:true,booking:updated});
  }catch(error){res.status(503).json({error:error.message});}
});

app.get('/api/customer/bookings/:id/status', customerLookupLimiter, requireDurableStore, async (req,res) => {
  if(!/^\d{1,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking number.'});
  const mobile=String(req.query.mobile||'').replace(/\D/g,'').slice(-10);
  if(!/^\d{10}$/.test(mobile))return res.status(400).json({error:'बुकिंग मोबाइल नंबर दर्ज करें।'});
  try{
    let booking=await storeGet('erpData/customerBookings/'+req.params.id);
    if(!booking){booking=(await storeList('erpData/customerBookings')).find(row=>String(row?.bookingNo||'')===String(req.params.id))||null;}
    if(!booking||String(booking.mob||'').replace(/\D/g,'').slice(-10)!==mobile)return res.status(404).json({error:'बुकिंग ID और मोबाइल नंबर का मिलान नहीं हुआ।'});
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
      advanceAmount:Math.max(0,Number(booking.advanceAmount)||0),
      advancePaymentStatus:booking.advancePaymentStatus||'not-applicable',advancePaymentVerified:booking.advancePaymentVerified===true,
      payMode:booking.payMode||'',partPayments:safePayments,updatedAt:booking.updatedAt||booking.createdAt
    };
    res.set('Cache-Control','no-store');
    res.json({ok:true,booking:safeBooking});
  }catch(error){res.status(503).json({error:error.message});}
});

app.patch('/api/customer/bookings/:id/status', authAdmin, requireDurableStore, async (req,res) => {
  if(!/^\d{10,16}$/.test(req.params.id))return res.status(400).json({error:'Invalid booking ID.'});
  const parsed=z.object({status:z.enum(['Confirmed','Rejected','Cancelled'])}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid booking status.'});
  try{
    const path='erpData/customerBookings/'+req.params.id;
    let before=null,notFound=false;
    const booking=await storeTransitionRecord(path,
      current=>{notFound=false;if(!current){notFound=true;return false;}before=auditBookingSummary(current);return true;},
      current=>{const updatedAt=new Date().toISOString();return {...current,status:parsed.data.status,updatedAt,...(parsed.data.status==='Confirmed'?{confirmedAt:updatedAt}:{})};}
    );
    if(!booking){
      if(notFound)return res.status(404).json({error:'Customer booking not found.'});
      return res.status(409).json({error:'Booking changed concurrently. Refresh and retry.'});
    }
    await appendAuditEvent({ actor: req.actor,action:'customer_booking_status_changed',entityType:'customer_booking',entityId:req.params.id,before,after:auditBookingSummary(booking)});
    res.json({ok:true,booking});
  }catch(error){res.status(503).json({error:error.message});}
});

app.post('/api/whatsapp/send', whatsappSendLimiter, authAdmin, async (req,res) => {
  const parsed = z.object({ to: phoneSchema, message: z.string().min(1).max(4000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid to and message are required.' });
  try { const provider = await sendWhatsAppText(parsed.data.to, parsed.data.message); await appendAuditEvent({ actor: req.actor,action:'whatsapp_message_sent',entityType:'whatsapp_message',entityId:String(provider?.messageId || provider?.id || crypto.randomUUID()),before:null,after:{provider:provider?.provider||null,status:'accepted'},note:'Provider accepted outbound message; delivery receipt is separate'}); res.json({ ok: true, provider }); }
  catch(e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/audit-log', authAdmin, requireDurableStore, async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
  try {
    const events = (await storeList('erpData/auditLogs')).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, limit);
    res.set('Cache-Control', 'no-store').json({ events });
  } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/payments/record-utr', authAdmin, requireDurableStore, async (req,res) => {
  const parsed = z.object({ bookingId:z.string().min(1).max(100), amount:moneySchema, utr:z.string().min(6).max(80), method:z.enum(['upi','online','cash']).default('upi'), phone:phoneSchema.optional() }).safeParse(req.body);
  if(!parsed.success) return res.status(400).json({ error:'Booking ID, amount and UTR are required.' });
  try {
    const id=crypto.randomUUID(), utrKey=phoneKey(parsed.data.utr.trim().toLowerCase());
    const utrIndexPath='erpPrivate/utrIndex/'+utrKey;
    const unique=await storeCreateIfAbsent(utrIndexPath,{id,createdAt:new Date().toISOString()});
    if(!unique){
      // A client may lose the response after the payment record was committed.
      // Return that same record for an exact retry instead of making the user
      // create a new UTR or treating a successful first request as a duplicate.
      const indexed=await storeGet(utrIndexPath);
      const existing=indexed?.id?await storeGet('erpData/payments/'+indexed.id):null;
      if(existing&&String(existing.bookingId)===String(parsed.data.bookingId)&&Number(existing.amount)===Number(parsed.data.amount)&&String(existing.method||'upi')===String(parsed.data.method)&&String(existing.phone||'')===String(parsed.data.phone||'')){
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
