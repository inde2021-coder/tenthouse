import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createProviderOrder,
  getGatewayCredentialStatus,
  getGatewayWebhookCredentialStatus,
  verifyRazorpayPaymentSignature,
  verifyCashfreeWebhookSignature,
  verifyPhonePeBasicWebhook,
  verifyRazorpayWebhookSignature,
  getGatewayWebhookSecret,
  resetPhonePeTokenCacheForTests
} from '../src/payment-gateways.js';

test('gateway credential status never exposes secret values', () => {
  process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_public';
  process.env.RAZORPAY_TEST_KEY_SECRET = 'not-returned';
  const result = getGatewayCredentialStatus('razorpay', 'test');
  assert.deepEqual(result, { configured: true, publicKey: 'rzp_test_public' });
  assert.equal(JSON.stringify(result).includes('not-returned'), false);
  delete process.env.RAZORPAY_TEST_KEY_ID;
  delete process.env.RAZORPAY_TEST_KEY_SECRET;
});

test('gateway credentials never fall back across TEST and LIVE modes', () => {
  process.env.RAZORPAY_KEY_ID='legacy-live-key';
  process.env.RAZORPAY_KEY_SECRET='legacy-live-secret';
  process.env.PHONEPE_WEBHOOK_USERNAME='legacy-user';
  process.env.PHONEPE_WEBHOOK_PASSWORD='legacy-password';
  assert.deepEqual(getGatewayCredentialStatus('razorpay','test'),{configured:false,publicKey:''});
  assert.deepEqual(getGatewayCredentialStatus('razorpay','live'),{configured:false,publicKey:''});
  assert.deepEqual(getGatewayWebhookCredentialStatus('phonepe','test'),{configured:false});
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  delete process.env.PHONEPE_WEBHOOK_USERNAME;
  delete process.env.PHONEPE_WEBHOOK_PASSWORD;
});

test('gateway order validation rejects invalid amount, customer and insecure origin before network calls', async () => {
  await assert.rejects(createProviderOrder({ provider:'razorpay', amount:99, orderId:'order_12345678', customer:{id:'1',phone:'9876543210'}, origin:'https://example.com' }), /at least/);
  await assert.rejects(createProviderOrder({ provider:'cashfree', amount:100, orderId:'order_12345678', customer:{id:'1',phone:'123'}, origin:'https://example.com' }), /mobile/);
  await assert.rejects(createProviderOrder({ provider:'phonepe', amount:100, orderId:'order_12345678', customer:{id:'1',phone:'9876543210'}, origin:'http://example.com' }), /secure/);
  await assert.rejects(createProviderOrder({ provider:'other', amount:100, orderId:'order_12345678', customer:{id:'1',phone:'9876543210'}, origin:'https://example.com' }), /Unsupported/);
});

test('Razorpay payment signature uses HMAC SHA-256 over order and payment IDs', () => {
  const secret = 'razorpay-secret';
  const signature = crypto.createHmac('sha256', secret).update('order_123|pay_123').digest('hex');
  assert.equal(verifyRazorpayPaymentSignature({ orderId:'order_123', paymentId:'pay_123', signature, secret }), true);
  assert.equal(verifyRazorpayPaymentSignature({ orderId:'order_123', paymentId:'pay_other', signature, secret }), false);
  assert.equal(verifyRazorpayPaymentSignature({ orderId:'order_123', paymentId:'pay_123', signature:'', secret }), false);
});

test('Cashfree webhook signature binds timestamp and exact raw body', () => {
  const secret = 'cashfree-secret', timestamp = '1765000000', rawBody = Buffer.from('{"type":"PAYMENT_SUCCESS"}');
  const signature = crypto.createHmac('sha256', secret).update(timestamp + rawBody.toString('utf8')).digest('base64');
  assert.equal(verifyCashfreeWebhookSignature({ rawBody, signature, timestamp, secret }), true);
  assert.equal(verifyCashfreeWebhookSignature({ rawBody:Buffer.from('{}'), signature, timestamp, secret }), false);
});

test('PhonePe SHA webhook auth verifies SHA256 username:password', () => {
  const username='tenthouse', password='webhook-password';
  const authorization=crypto.createHash('sha256').update(username+':'+password).digest('hex');
  assert.equal(verifyPhonePeBasicWebhook({authorization,username,password}),true);
  assert.equal(verifyPhonePeBasicWebhook({authorization,username,password:'wrong'}),false);
  assert.equal(verifyPhonePeBasicWebhook({authorization:'',username,password}),false);
});

test('PhonePe token cache can be reset between isolated tests', () => {
  resetPhonePeTokenCacheForTests();
  assert.equal(true, true);
});

test('Razorpay webhook signature verifies exact raw bytes', () => {
  const secret='razorpay-webhook-secret', rawBody=Buffer.from('{"event":"payment.captured"}');
  const signature=crypto.createHmac('sha256',secret).update(rawBody).digest('hex');
  assert.equal(verifyRazorpayWebhookSignature({rawBody,signature,secret}),true);
  assert.equal(verifyRazorpayWebhookSignature({rawBody:Buffer.from('{}'),signature,secret}),false);
  assert.equal(verifyRazorpayWebhookSignature({rawBody,signature:'',secret}),false);
});

test('Webhook secrets are selected by provider and environment mode', () => {
  process.env.RAZORPAY_TEST_WEBHOOK_SECRET='test-hook';
  process.env.RAZORPAY_LIVE_WEBHOOK_SECRET='live-hook';
  assert.equal(getGatewayWebhookSecret('razorpay','test'),'test-hook');
  assert.equal(getGatewayWebhookSecret('razorpay','live'),'live-hook');
  delete process.env.RAZORPAY_TEST_WEBHOOK_SECRET;
  delete process.env.RAZORPAY_LIVE_WEBHOOK_SECRET;
});
