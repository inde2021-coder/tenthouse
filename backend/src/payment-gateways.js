/**
 * Server-only adapters for Razorpay, Cashfree and PhonePe Standard Checkout V2.
 * Secrets are read only from environment variables; never pass them to the browser.
 */
import crypto from 'node:crypto';

const clean = value => String(value ?? '').trim();
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left ?? ''));
  const b = Buffer.from(String(right ?? ''));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};
const jsonRequest = async (url, options = {}) => {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(20000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data?.error?.description || data?.message || data?.error || `Payment provider returned HTTP ${response.status}`;
    throw new Error(String(detail).slice(0, 300));
  }
  return data;
};
const envFor = (provider, mode) => {
  const suffix = mode === 'live' ? 'LIVE' : 'TEST';
  const get = key => clean(process.env[`${provider}_${suffix}_${key}`] || process.env[`${provider}_${key}`]);
  return get;
};

let phonePeToken = null;
export function resetPhonePeTokenCacheForTests() { phonePeToken = null; }

export function getGatewayCredentialStatus(provider, mode = 'test') {
  const get = envFor(String(provider).toUpperCase(), mode);
  if (provider === 'razorpay') return { configured: !!(get('KEY_ID') && get('KEY_SECRET')), publicKey: get('KEY_ID') };
  if (provider === 'cashfree') return { configured: !!(get('APP_ID') && get('SECRET_KEY')), publicKey: get('APP_ID') };
  if (provider === 'phonepe') return { configured: !!(get('CLIENT_ID') && get('CLIENT_SECRET') && get('CLIENT_VERSION')), publicKey: '' };
  return { configured: false, publicKey: '' };
}

async function createRazorpayOrder({ amountPaise, receipt, mode }) {
  const get = envFor('RAZORPAY', mode), keyId = get('KEY_ID'), secret = get('KEY_SECRET');
  if (!keyId || !secret) throw new Error('Razorpay server credentials are not configured for the selected mode.');
  const data = await jsonRequest('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(keyId + ':' + secret).toString('base64'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt: String(receipt).slice(0, 40), notes: { source: 'tenthouse-erp' } })
  });
  if (!data.id || Number(data.amount) !== amountPaise || data.currency !== 'INR') throw new Error('Razorpay returned an invalid order response.');
  return { provider: 'razorpay', providerOrderId: data.id, checkout: { keyId, orderId: data.id, amount: amountPaise, currency: 'INR' } };
}

async function createCashfreeOrder({ amount, orderId, customer, mode, origin }) {
  const get = envFor('CASHFREE', mode), appId = get('APP_ID'), secret = get('SECRET_KEY');
  if (!appId || !secret) throw new Error('Cashfree server credentials are not configured for the selected mode.');
  const sandbox = mode !== 'live';
  const data = await jsonRequest(`https://${sandbox ? 'sandbox.' : 'api.'}cashfree.com/pg/orders`, {
    method: 'POST',
    headers: { 'x-client-id': appId, 'x-client-secret': secret, 'x-api-version': '2025-01-01', 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      order_id: orderId, order_amount: amount, order_currency: 'INR',
      customer_details: { customer_id: String(customer.id).slice(0, 50), customer_phone: String(customer.phone).replace(/\D/g, '').slice(-10) },
      order_meta: { return_url: `${origin}/?payment_return=cashfree&order_id={order_id}`, notify_url: `${origin}/api/payments/webhook/cashfree` }
    })
  });
  if (!data.cf_order_id || !data.payment_session_id || data.order_id !== orderId) throw new Error('Cashfree returned an invalid order response.');
  return { provider: 'cashfree', providerOrderId: data.cf_order_id, checkout: { orderId, paymentSessionId: data.payment_session_id, mode: sandbox ? 'sandbox' : 'production' } };
}

async function getPhonePeAccessToken(mode) {
  if (phonePeToken && phonePeToken.mode === mode && phonePeToken.expiresAt > Date.now() + 60_000) return phonePeToken.value;
  const get = envFor('PHONEPE', mode), clientId = get('CLIENT_ID'), clientSecret = get('CLIENT_SECRET'), clientVersion = get('CLIENT_VERSION');
  if (!clientId || !clientSecret || !clientVersion) throw new Error('PhonePe server credentials are not configured for the selected mode.');
  const base = mode === 'live' ? 'https://api.phonepe.com/apis/identity-manager' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
  const form = new URLSearchParams({ client_id: clientId, client_version: clientVersion, client_secret: clientSecret, grant_type: 'client_credentials' });
  const data = await jsonRequest(base + '/v1/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  if (!data.access_token) throw new Error('PhonePe did not return an access token.');
  phonePeToken = { mode, value: data.access_token, expiresAt: Number(data.expires_at || 0) * 1000 || Date.now() + 5 * 60_000 };
  return phonePeToken.value;
}

async function createPhonePeOrder({ amountPaise, orderId, mode, origin }) {
  const token = await getPhonePeAccessToken(mode);
  const base = mode === 'live' ? 'https://api.phonepe.com/apis/pg' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
  const data = await jsonRequest(base + '/checkout/v2/pay', {
    method: 'POST', headers: { Authorization: 'O-Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      merchantOrderId: orderId, amount: amountPaise, expireAfter: 1200,
      paymentFlow: { type: 'PG_CHECKOUT', message: 'Tent House booking payment', merchantUrls: { redirectUrl: `${origin}/?payment_return=phonepe&order_id=${encodeURIComponent(orderId)}` } },
      metaInfo: { udf1: 'tenthouse-erp', udf2: orderId }
    })
  });
  if (!data.redirectUrl || data.merchantOrderId && data.merchantOrderId !== orderId) throw new Error('PhonePe returned an invalid checkout response.');
  return { provider: 'phonepe', providerOrderId: data.orderId || orderId, checkout: { orderId, redirectUrl: data.redirectUrl, state: data.state || 'PENDING' } };
}

export async function createProviderOrder({ provider, mode = 'test', amount, orderId, customer, origin }) {
  if (!['test', 'live'].includes(mode)) throw new Error('Unsupported payment mode.');
  if (!Number.isSafeInteger(amount) || amount < 100) throw new Error('Payment amount must be at least ₹1.00.');
  if (!/^[A-Za-z0-9_-]{8,63}$/.test(String(orderId))) throw new Error('Invalid merchant order ID.');
  if (!customer?.id || !/^\d{10}$/.test(String(customer.phone || '').replace(/\D/g, '').slice(-10))) throw new Error('Valid customer ID and Indian mobile number are required.');
  if (!/^https:\/\//i.test(String(origin))) throw new Error('A secure public application origin is required.');
  if (provider === 'razorpay') return createRazorpayOrder({ amountPaise: amount, receipt: orderId, mode });
  if (provider === 'cashfree') return createCashfreeOrder({ amount: amount / 100, orderId, customer, mode, origin });
  if (provider === 'phonepe') return createPhonePeOrder({ amountPaise: amount, orderId, mode, origin });
  throw new Error('Unsupported payment gateway provider.');
}

export async function fetchProviderOrderStatus({ provider, mode = 'test', orderId, providerOrderId }) {
  if (provider === 'razorpay') {
    const get = envFor('RAZORPAY', mode), keyId = get('KEY_ID'), secret = get('KEY_SECRET');
    if (!keyId || !secret) throw new Error('Razorpay credentials are not configured.');
    const data = await jsonRequest(`https://api.razorpay.com/v1/orders/${encodeURIComponent(providerOrderId)}/payments`, {
      headers: { Authorization: 'Basic ' + Buffer.from(keyId + ':' + secret).toString('base64') }
    });
    const payments = Array.isArray(data.items) ? data.items : [];
    const captured = payments.find(item => item.status === 'captured' && item.captured === true);
    return captured ? { paid:true, transactionId:captured.id, amount:Number(captured.amount), currency:captured.currency, method:captured.method||'razorpay', status:captured.status } : { paid:false, status:payments.some(item=>item.status==='authorized')?'authorized':'pending' };
  }
  if (provider === 'cashfree') {
    const get = envFor('CASHFREE', mode), appId = get('APP_ID'), secret = get('SECRET_KEY');
    if (!appId || !secret) throw new Error('Cashfree credentials are not configured.');
    const base = mode === 'live' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const payments = await jsonRequest(`${base}/orders/${encodeURIComponent(orderId)}/payments`, {
      headers: { 'x-client-id':appId, 'x-client-secret':secret, 'x-api-version':'2025-01-01', Accept:'application/json' }
    });
    const rows = Array.isArray(payments) ? payments : [];
    const paid = rows.find(item => item.payment_status === 'SUCCESS');
    return paid ? { paid:true, transactionId:String(paid.cf_payment_id), amount:Math.round(Number(paid.payment_amount)*100), currency:paid.payment_currency||'INR', method:paid.payment_group||'cashfree', status:paid.payment_status } : { paid:false, status:rows.some(item=>item.payment_status==='PENDING')?'pending':'failed-or-pending' };
  }
  if (provider === 'phonepe') {
    const token = await getPhonePeAccessToken(mode);
    const base = mode === 'live' ? 'https://api.phonepe.com/apis/pg' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
    const data = await jsonRequest(`${base}/checkout/v2/order/${encodeURIComponent(orderId)}/status?details=true`, {
      headers: { Authorization:'O-Bearer '+token, Accept:'application/json' }
    });
    const paid = data.state === 'COMPLETED';
    const transaction = Array.isArray(data.paymentDetails) ? data.paymentDetails.find(item=>item.state==='COMPLETED') : null;
    return paid ? { paid:true, transactionId:String(transaction?.transactionId||data.orderId||orderId), amount:Number(data.amount), currency:'INR', method:'phonepe', status:data.state } : { paid:false, status:data.state||'PENDING' };
  }
  throw new Error('Unsupported payment gateway provider.');
}

export function getGatewayWebhookCredentialStatus(provider, mode = 'test') {
  const suffix = mode === 'live' ? 'LIVE' : 'TEST';
  const read = name => clean(process.env[name]);
  if (provider === 'phonepe') {
    const username = read(`PHONEPE_${suffix}_WEBHOOK_USERNAME`) || read('PHONEPE_WEBHOOK_USERNAME');
    const password = read(`PHONEPE_${suffix}_WEBHOOK_PASSWORD`) || read('PHONEPE_WEBHOOK_PASSWORD');
    return { configured: !!(username && password) };
  }
  const secret = getGatewayWebhookSecret(provider, mode);
  return { configured: !!secret };
}

export function getGatewayWebhookSecret(provider, mode = 'test') {
  const get = envFor(String(provider).toUpperCase(), mode);
  return get('WEBHOOK_SECRET');
}

export function verifyRazorpayWebhookSignature({ rawBody, signature, secret }) {
  if (!rawBody || !signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(Buffer.from(rawBody)).digest('hex');
  return safeEqual(expected, signature);
}

export function isCashfreeWebhookTimestampFresh(timestamp, now = Date.now(), toleranceMs = 5 * 60_000) {
  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric) || numeric <= 0) return false;
  const milliseconds = numeric < 1e12 ? numeric * 1000 : numeric;
  return Math.abs(now - milliseconds) <= toleranceMs;
}

export function verifyRazorpayPaymentSignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqual(expected, signature);
}

export function verifyCashfreeWebhookSignature({ rawBody, signature, timestamp, secret }) {
  if (!rawBody || !signature || !timestamp || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(String(timestamp) + Buffer.from(rawBody).toString('utf8')).digest('base64');
  return safeEqual(expected, signature);
}

export function verifyPhonePeBasicWebhook({ authorization, username, password }) {
  if (!authorization || !username || !password) return false;
  const expected = crypto.createHash('sha256').update(`${username}:${password}`).digest('hex');
  return safeEqual(expected, authorization);
}
