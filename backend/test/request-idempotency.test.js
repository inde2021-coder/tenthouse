import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRequestIdClaim,
  completeRequestIdClaim,
  releaseRequestIdClaim
} from '../src/request-idempotency.js';

test('only one concurrent customer submit can claim the same request ID', () => {
  const first = evaluateRequestIdClaim(null, { bookingId: '1001', owner: 'owner-a' }, 1000);
  assert.equal(first.claimed, true);
  const simultaneousRetry = evaluateRequestIdClaim(first.record, { bookingId: '1002', owner: 'owner-b' }, 1001);
  assert.equal(simultaneousRetry.claimed, false);
  assert.equal(simultaneousRetry.record.bookingId, '1001');
  assert.equal(simultaneousRetry.record.owner, 'owner-a');
});

test('completed request IDs remain permanently claimed', () => {
  const claim = evaluateRequestIdClaim(null, { bookingId: '1001', owner: 'owner-a' }, 1000);
  const completed = completeRequestIdClaim(claim.record, 'owner-a', 1100);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.expiresAt, null);
  assert.equal(evaluateRequestIdClaim(completed, { bookingId: '1002', owner: 'owner-b' }, 999999).claimed, false);
});

test('an expired unfinished request can be reclaimed after a crashed submission', () => {
  const expired = { bookingId: '1001', owner: 'owner-a', status: 'pending', expiresAt: 1000 };
  const retry = evaluateRequestIdClaim(expired, { bookingId: '1002', owner: 'owner-b' }, 1001);
  assert.equal(retry.claimed, true);
  assert.equal(retry.record.bookingId, '1002');
  assert.equal(retry.record.owner, 'owner-b');
});

test('only the owning request can complete or release its claim', () => {
  const claim = evaluateRequestIdClaim(null, { bookingId: '1001', owner: 'owner-a' }, 1000);
  assert.equal(completeRequestIdClaim(claim.record, 'owner-b', 1100), undefined);
  assert.equal(releaseRequestIdClaim(claim.record, 'owner-b'), undefined);
  assert.equal(releaseRequestIdClaim(claim.record, 'owner-a'), null);
});
