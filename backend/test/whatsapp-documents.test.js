import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWhatsAppPdfBase64, safeWhatsAppPdfFilename, MAX_WHATSAPP_PDF_BYTES } from '../src/whatsapp-documents.js';

const validPdf=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(120,0x20)]);

test('accepts a bounded PDF and preserves its bytes',()=>{
  const decoded=decodeWhatsAppPdfBase64(validPdf.toString('base64'));
  assert.deepEqual(decoded,validPdf);
});

test('rejects malformed base64 and non-PDF payloads',()=>{
  assert.throws(()=>decodeWhatsAppPdfBase64('not-base64!'),/base64/);
  assert.throws(()=>decodeWhatsAppPdfBase64(Buffer.from('plain text that is definitely not a pdf and more than 100 bytes'.padEnd(140,'x')).toString('base64')),/valid file/);
});

test('rejects PDFs larger than the upload limit',()=>{
  const tooLarge=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(MAX_WHATSAPP_PDF_BYTES)]);
  assert.throws(()=>decodeWhatsAppPdfBase64(tooLarge.toString('base64')),/up to 10 MB/);
});

test('sanitizes filenames and always appends the PDF extension',()=>{
  assert.equal(safeWhatsAppPdfFilename('../../invoice final'), 'invoice_final.pdf');
  assert.equal(safeWhatsAppPdfFilename('dispatch.pdf'), 'dispatch.pdf');
});
