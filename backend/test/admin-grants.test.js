/** DEVELOPER NOTE (हिंदी): Admin grant helpers की Node test runner suite; revoked grant को silently re-enable न होने देने का contract verify करती है। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { grantIfUninitialized, isActiveAdminGrant } from '../src/admin-grants.js';

test('a missing admin grant can be provisioned once', () => {
  assert.equal(grantIfUninitialized(null), true);
  assert.equal(isActiveAdminGrant(grantIfUninitialized(null)), true);
});

test('an active admin grant stays active', () => {
  assert.equal(grantIfUninitialized(true), true);
  assert.equal(isActiveAdminGrant(grantIfUninitialized(true)), true);
});

test('a revoked admin grant cannot be restored by another login', () => {
  assert.equal(grantIfUninitialized(false), false);
  assert.equal(isActiveAdminGrant(grantIfUninitialized(false)), false);
});

test('unexpected non-boolean grant values fail closed', () => {
  assert.equal(isActiveAdminGrant(grantIfUninitialized('true')), false);
});
