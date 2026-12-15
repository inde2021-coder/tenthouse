/** DEVELOPER NOTE (हिंदी): Admin-grant module के source-level/unit tests। Revocation sticky रहने और केवल uninitialized grant initialize होने के invariants यहाँ verify करें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { grantIfUninitialized, isActiveAdminGrant } from './admin-grants.js';

test('only an absent Admin grant can be bootstrapped', () => {
  assert.equal(grantIfUninitialized(null), true);
  assert.equal(grantIfUninitialized(true), true);
  assert.equal(grantIfUninitialized(false), false);
});

test('revoked and non-boolean grants never authorize Admin access', () => {
  assert.equal(isActiveAdminGrant(true), true);
  for (const value of [false, null, undefined, 1, 'true', {}, []]) {
    assert.equal(isActiveAdminGrant(value), false);
  }
});
