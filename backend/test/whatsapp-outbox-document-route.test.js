import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppOutboxDocumentDownloadHandler } from '../src/whatsapp-outbox-document-route.js';

const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(120, 0x20)]);
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\\n'), Buffer.alloc(120, 0x20)]);

function response() {
  return {
    statusCode: 200, headers: {}, body: null,
    status(code) { this.statusCode = code; return this; },
    set(key, value) { this.headers[key] = value; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; }
  };
}

test('downloads a PDF for an authenticated outbox record with a safe filename', async () => {
  let downloaded = false;
  const handler = createWhatsAppOutboxDocumentDownloadHandler({
    storeGet: async path => {
      assert.equal(path, 'erpData/whatsappOutbox/' + id);
      return { document: { mediaId: 'meta-media-id', filename: '../../Invoice final.pdf' } };
    },
    downloadDocument: async item => { downloaded = item.document.mediaId === 'meta-media-id'; return pdf; }
  });
  const res = response();
  await handler({ params: { id } }, res);
  assert.equal(downloaded, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.headers['Content-Disposition'], 'attachment; filename="Invoice_final.pdf"');
  assert.deepEqual(res.body, pdf);
});

test('rejects malformed IDs without reading the Outbox', async () => {
  let read = false;
  const handler = createWhatsAppOutboxDocumentDownloadHandler({
    storeGet: async () => { read = true; },
    downloadDocument: async () => pdf
  });
  const res = response();
  await handler({ params: { id: 'bad' } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(read, false);
});

test('does not expose records without a Meta media ID', async () => {
  const handler = createWhatsAppOutboxDocumentDownloadHandler({
    storeGet: async () => ({ document: { filename: 'invoice.pdf' } }),
    downloadDocument: async () => pdf
  });
  const res = response();
  await handler({ params: { id } }, res);
  assert.equal(res.statusCode, 404);
});

test('rejects invalid or oversized PDF bytes', async () => {
  const handler = createWhatsAppOutboxDocumentDownloadHandler({
    storeGet: async () => ({ document: { mediaId: 'meta-media-id' } }),
    downloadDocument: async () => Buffer.from('not a PDF'.padEnd(140, 'x'))
  });
  const res = response();
  await handler({ params: { id } }, res);
  assert.equal(res.statusCode, 502);
});
