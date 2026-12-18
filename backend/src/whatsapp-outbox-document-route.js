import { safeWhatsAppPdfFilename } from './whatsapp-documents.js';

export function createWhatsAppOutboxDocumentDownloadHandler({ storeGet, downloadDocument }) {
  return async function handleWhatsAppOutboxDocumentDownload(req, res) {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9]{64}$/i.test(id)) return res.status(400).json({ error: 'Invalid WhatsApp outbox ID.' });
    try {
      const item = await storeGet('erpData/whatsappOutbox/' + id);
      if (!item || !item.document || !item.document.mediaId) {
        return res.status(404).json({ error: 'PDF document is not available in this Outbox record.' });
      }
      const buffer = await downloadDocument(item);
      if (!Buffer.isBuffer(buffer) || buffer.length < 100 || buffer.length > 3 * 1024 * 1024 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return res.status(502).json({ error: 'Stored WhatsApp document is not a valid PDF.' });
      }
      const filename = safeWhatsAppPdfFilename(item.document.filename || 'document.pdf');
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Length', String(buffer.length));
      res.set('Content-Disposition', 'attachment; filename="' + filename.replace(/["\\\\\r\n]/g, '_') + '"');
      res.set('Cache-Control', 'private, no-store, max-age=0');
      return res.send(buffer);
    } catch (error) {
      return res.status(503).json({ error: String(error?.message || error).slice(0, 300) });
    }
  };
}
