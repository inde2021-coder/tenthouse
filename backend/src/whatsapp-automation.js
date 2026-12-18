// Scheduled delivery is opt-in at two independent layers: an environment kill switch
// controlled by deployment owners and an explicit Admin setting in durable Firebase data.
export function isWhatsAppOutboxAutomationEnabled(settings, env = process.env) {
  return env.WHATSAPP_OUTBOX_AUTOMATION_ENABLED === 'true' &&
    settings?.whatsappOutboxAutomationEnabled === true;
}
