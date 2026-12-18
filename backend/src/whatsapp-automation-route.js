import { isWhatsAppOutboxAutomationEnabled } from './whatsapp-automation.js';

// Shared by the Express cron route and HTTP integration tests. The gate is
// deliberately evaluated before any reminder sweep, outbox read, or delivery.
export function createWhatsAppOutboxSweepHandler({ getSettings, env = process.env, runSweep }) {
  if (typeof getSettings !== 'function' || typeof runSweep !== 'function') {
    throw new TypeError('getSettings and runSweep dependencies are required.');
  }
  return async function handleWhatsAppOutboxSweep(_req, res) {
    try {
      const settings = await getSettings() || {};
      if (!isWhatsAppOutboxAutomationEnabled(settings, env)) {
        return res.set('Cache-Control', 'no-store').json({
          ok: true,
          disabled: true,
          reason: 'whatsapp-automation-disabled',
          processed: 0,
          results: [],
          paymentReminders: { considered: 0, results: [] }
        });
      }
      return await runSweep(res);
    } catch (error) {
      return res.status(503).json({ error: String(error?.message || error).slice(0, 300) });
    }
  };
}
