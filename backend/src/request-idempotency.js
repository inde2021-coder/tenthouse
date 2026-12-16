/** Atomic idempotency decisions for customer booking submission. */
export function evaluateRequestIdClaim(current, claim, now = Date.now(), ttlMs = 120_000) {
  if (current && (current.status === 'completed' || Number(current.expiresAt) > now)) {
    return { claimed: false, record: current };
  }
  return {
    claimed: true,
    record: {
      bookingId: String(claim.bookingId),
      owner: String(claim.owner),
      status: 'pending',
      createdAt: now,
      expiresAt: now + ttlMs
    }
  };
}

export function completeRequestIdClaim(current, owner, completedAt = Date.now()) {
  if (!current || current.owner !== owner) return undefined;
  return { ...current, status: 'completed', completedAt, expiresAt: null };
}

export function releaseRequestIdClaim(current, owner) {
  if (!current || current.owner !== owner) return undefined;
  return null;
}
