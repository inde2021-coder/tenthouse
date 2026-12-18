import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const html = await readFile(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');

test('Admin settings exposes the WhatsApp scheduled automation permission switch', () => {
  assert.match(html, /<input type="checkbox" id="whatsappOutboxAutomationEnabled">/);
  assert.match(html, /WHATSAPP_OUTBOX_AUTBOX_AUTOMATION_ENABLED/);
  assert.match(html, /डिफ़ॉल्ट रूप से बंद रहेगा/);
});

test('Admin settings reload restores the saved automation permission', () => {
  assert.match(html, /waAutomation\.checked=s\.whatsappOutboxAutomationEnabled===true/);
});

test('Admin settings save captures the switch and waits for confirmed cloud persistence', () => {
  assert.match(html, /s\.whatsappOutboxAutomationEnabled=waAutomation\.checked===true/);
  assert.match(html, /safeSetStorageBatchAndConfirmCloud\(\[\['softwareSettings',s\]\]\)/);
  assert.match(html, /if\(!await safeSetStorageBatchAndConfirmCloud\(\[\['softwareSettings',s\]\]\)\)return false/);
});
