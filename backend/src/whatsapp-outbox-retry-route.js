/**
 * Dependency-injected handler for the Admin-only WhatsApp outbox retry route.
 * Keeping persistence, delivery and audit as injected dependencies lets tests
 * exercise the real route logic without Firebase credentials or Meta requests.
 */
export function createWhatsAppOutboxManualRetryHandler({
  storeGet,
  storeTransitionRecord,
  deliverWhatsAppOutboxItem,
  appendAuditEvent,
  getWhatsAppManualRetryAuditStatus
}) {
  return async function handleWhatsAppOutboxManualRetry(req, res) {
    if (!/^[a-f0-9]{64}$/i.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid WhatsApp outbox ID.' });
    }
    try {
      const path = 'erpData/whatsappOutbox/' + req.params.id;
      const previous = await storeGet(path);
      const item = await storeTransitionRecord(
        path,
        current => !!current && ['dead-letter', 'retry', 'failed'].includes(String(current.status || '')),
        current => ({
          ...current,
          status: 'retry',
          attempts: 0,
          nextAttemptAt: new Date().toISOString(),
          lastError: '',
          updatedAt: new Date().toISOString()
        })
      );
      if (!item) {
        return res.status(404).json({ error: 'Retryable WhatsApp message not found.' });
      }
      const result = await deliverWhatsAppOutboxItem(req.params.id);
      await appendAuditEvent({
        actor: req.actor,
        action: 'whatsapp_outbox_manual_retry',
        entityType: 'whatsapp_message',
        entityId: req.params.id,
        before: {
          status: previous?.status || null,
          attempts: Number(previous?.attempts || 0)
        },
        after: { status: getWhatsAppManualRetryAuditStatus(result) },
        note: 'Admin manually retried WhatsApp outbox message'
      });
      return res.json({ ok: true, result });
    } catch (error) {
      return res.status(503).json({ error: error.message });
    }
  };
}
