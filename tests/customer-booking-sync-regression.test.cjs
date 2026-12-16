/** DEVELOPER NOTE (हिंदी): जब Backend updatedAt नया हो, उसी रिकॉर्ड के Dispatch/Return/Payment operational fields authoritative हैं। केवल Backend में अनुपस्थित legacy fields को local से बचाएँ। */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'backend', 'public', 'index.html'), 'utf8');

test('newer backend booking sync replaces stale local Dispatch, Return and Payment fields', () => {
  const start = html.indexOf('async function syncCustomerBookingsFromBackend');
  const end = html.indexOf('function startCustomerBookingAutoSync', start);
  assert.ok(start >= 0 && end > start, 'booking sync function must exist');
  const sync = html.slice(start, end);
  assert.match(sync, /else if\(remote\.updatedAt&&\(!existing\.updatedAt\|\|remote\.updatedAt>existing\.updatedAt\)\)/);
  assert.match(sync, /Object\.assign\(existing,remote/);
  assert.match(sync, /if\(value!==undefined&&!Object\.prototype\.hasOwnProperty\.call\(remote,field\)\)existing\[field\]=value/);
  assert.doesNotMatch(sync, /if\(value!==undefined\)existing\[field\]=value/,
    'stale local operational fields must not overwrite newer backend data');
});

test('cancelled backend bookings are imported on a fresh Admin device for searchable history', () => {
  const start = html.indexOf('async function syncCustomerBookingsFromBackend');
  const end = html.indexOf('function startCustomerBookingAutoSync', start);
  const sync = html.slice(start, end);
  assert.doesNotMatch(sync, /if\\(remote\\.status===['"]Cancelled['"]\\)/,
    'cancelled records must use the same import/merge path as other booking statuses');
  assert.match(sync, /if\\(!existing\\)\\{[\\s\\S]*?local\\.push\\(imported\\);byId\\.set\\(key,imported\\);added\\+\\+/);
  assert.match(sync, /Object\\.assign\\(existing,remote/);
});
