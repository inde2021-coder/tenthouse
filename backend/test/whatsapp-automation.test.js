import test from 'node:test';
import assert from 'node:assert/strict';
import { isWhatsAppOutboxAutomationEnabled } from '../src/whatsapp-automation.js';

test('scheduled WhatsApp automation is disabled by default', () => {
  assert.equal(isWhatsAppOutboxAutomationEnabled({}, {}), false);
  assert.equal(isWhatsAppOutboxAutomationEnabled({ whatsappOutboxAutomationEnabled: true }, {}), false);
  assert.equal(isWhatsAppOutboxAutomationEnabled({}, { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' }), false);
});

test('scheduled WhatsApp automation requires both deployment and Admin opt-in', () => {
  const env = { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'true' };
  assert.equal(isWhatsAppOutboxAutomationEnabled({ whatsappOutboxAutomationEnabled: true }, env), true);
  assert.equal(isWhatsAppOutboxAutomationEnabled({ whatsappOutboxAutomationEnabled: false }, env), false);
  assert.equal(isWhatsAppOutboxAutomationEnabled({ whatsappOutboxAutomationEnabled: true }, { WHATSAPP_OUTBOX_AUTOMATION_ENABLED: 'false' }), false);
});
