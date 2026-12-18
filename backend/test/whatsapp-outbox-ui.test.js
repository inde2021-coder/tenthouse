import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('manual WhatsApp Outbox action downloads and shares stored PDF documents', () => {
  assert.match(html, /row\?\.documentAvailable===true/);
  assert.match(html, /api\+'\/api\/whatsapp\/outbox\/'\+encodeURIComponent\(String\(row\.id\)\)\+'\/document'/);
  assert.match(html, /navigator\.share&&navigator\.canShare&&navigator\.canShare\(\{files:\[pdfFile\]\}\)/);
  assert.match(html, /WhatsApp चैट खोलकर इसे Attach करके भेजें/);
});

test('manual WhatsApp Outbox text messages still open a prefilled WhatsApp chat', () => {
  assert.match(html, /window\.open\('https:\/\/wa\.me\/'\+phone/);
});
