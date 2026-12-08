const DELIVERY_RANK = Object.freeze({ sent: 1, delivered: 2, read: 3 });

export function mergeWhatsAppDeliveryReceipt(current, incoming) {
  const previous = current && typeof current === 'object' ? current : {};
  const next = incoming && typeof incoming === 'object' ? incoming : {};
  const previousStatus = String(previous.status || '');
  const nextStatus = String(next.status || 'unknown');
  const previousRank = DELIVERY_RANK[previousStatus] || 0;
  const nextRank = DELIVERY_RANK[nextStatus] || 0;

  // Provider webhooks can be duplicated or arrive out of order. Never let a
  // late "sent" or "delivered" receipt downgrade a message already marked read.
  // A later delivered/read receipt may, however, supersede an earlier failure.
  if (previousRank > nextRank || (previousStatus === 'failed' && nextRank === 0)) {
    return { ...previous, lastWebhookAt: next.updatedAt || previous.lastWebhookAt || null };
  }
  return { ...previous, ...next };
}

export function applyWhatsAppDeliveryReceipt(item, receipt, now = Date.now()) {
  if (!item || typeof item !== 'object' || !receipt || typeof receipt !== 'object') return item;
  const status = String(receipt.status || '');
  const currentStatus = String(item.status || '');
  const currentRank = DELIVERY_RANK[currentStatus] || 0;
  const incomingRank = DELIVERY_RANK[status] || 0;
  if (currentRank > incomingRank) return item;
  if (status === 'failed') {
    if (currentRank >= DELIVERY_RANK.delivered) return item;
    const attempts = Number(item.attempts || 0) + 1;
    const terminal = attempts >= 7;
    const delayMs = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 8)));
    const errors = Array.isArray(receipt.errors) ? receipt.errors : [];
    return {
      ...item,
      status: terminal ? 'dead-letter' : 'retry',
      attempts,
      nextAttemptAt: terminal ? null : new Date(now + delayMs).toISOString(),
      lastError: errors.map(error => error.title || error.message || error.code).filter(Boolean).join('; ').slice(0, 500) || 'WhatsApp provider reported delivery failure.',
      deliveryStatus: 'failed',
      deliveryErrors: errors,
      updatedAt: new Date(now).toISOString()
    };
  }
  if (!incomingRank) return item;
  return {
    ...item,
    status,
    deliveryStatus: status,
    ...(status === 'delivered' || status === 'read' ? { deliveredAt: receipt.timestamp || item.deliveredAt || null } : {}),
    ...(status === 'read' ? { readAt: receipt.timestamp || item.readAt || null } : {}),
    updatedAt: new Date(now).toISOString()
  };
}
