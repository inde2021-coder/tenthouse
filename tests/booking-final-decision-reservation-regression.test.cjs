/** DEVELOPER NOTE (हिंदी): Final booking decisions must be rejected before stock reservation side effects. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('customer booking final-decision conflict is checked before stock reservation', () => {
  const root = path.resolve(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  const start = source.indexOf("app.patch('/api/customer/bookings/:id/status'");
  const end = source.indexOf("app.post('/api/whatsapp/send'", start);
  assert.ok(start >= 0 && end > start, 'customer booking status route must exist');
  const route = source.slice(start, end);
  const finalDecisionCheck = route.indexOf('if(finalDecisionStatuses.has(String(existing.status||\'\'))');
  const reservation = route.indexOf('reserveCustomerBookingStock(existing, parsed.data.source)');
  assert.ok(finalDecisionCheck >= 0, 'final-decision guard must exist');
  assert.ok(reservation > finalDecisionCheck, 'final-decision guard must run before reservation side effects');
  assert.match(route.slice(finalDecisionCheck, reservation), /Booking decision is already final/);
});

test('Admin booking final-decision conflict is checked before stock reservation', () => {
  const root = path.resolve(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'backend/src/server.js'), 'utf8');
  const start = source.indexOf("app.patch('/api/admin/bookings/:id/status'");
  const nextRoute = source.indexOf('\napp.', start + 1);
  const end = nextRoute < 0 ? source.length : nextRoute;
  assert.ok(start >= 0 && end > start, 'Admin booking status route must exist');
  const route = source.slice(start, end);
  const finalDecisionCheck = route.indexOf('if (finalStatuses.has(String(existing.status || \'\'))');
  const reservation = route.indexOf("reserveCustomerBookingStock(existing, 'admin')");
  assert.ok(finalDecisionCheck >= 0 && reservation > finalDecisionCheck);
});
