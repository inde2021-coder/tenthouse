import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

test('Customer Panel developer contact is driven by the saved Settings contact number', () => {
  assert.match(html, /id="rkDeveloperContact"/);
  assert.match(html, /id="rkDeveloperWhatsApp"/);
  assert.match(html, /id="rkDeveloperCall"/);
  assert.match(html, /id="rkDeveloperNumber"/);
  assert.doesNotMatch(html, /wa\.me\/918120727987|tel:\+918120727987|\+91 81207 27987/);
  assert.match(html, /\/api\/customer\/developer-contact/);
  assert.match(html, /applyCustomerDeveloperContact\(s\.contactNo\)/);
  assert.match(html, /loadPublicCustomerDeveloperContact\(\)/);
});

test('public developer contact endpoint exposes only a validated contactNo from ERP Settings', () => {
  const start = server.indexOf("app.get('/api/customer/developer-contact'");
  const end = server.indexOf("app.get('/api/customer/stock'", start);
  assert.ok(start >= 0 && end > start, 'public developer contact endpoint must be registered before customer stock');
  const route = server.slice(start, end);
  assert.match(route, /storeGet\('tent_erp_data\/settings'\)/);
  assert.match(route, /settings\.contactNo/);
  assert.match(route, /digits\.length >= 10 && digits\.length <= 15/);
  assert.match(route, /Cache-Control','no-store'/);
  assert.match(route, /json\(\{ ok:true, contactNo:safeContactNo \}\)/);
  assert.doesNotMatch(route, /waAccessToken|smsApiKey|password|secret/i);
});
