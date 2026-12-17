/** Validate and name PDF files before they enter private Firebase Storage or Meta media upload. */
export const MAX_WHATSAPP_PDF_BYTES = 10 * 1024 * 1024;

export function decodeWhatsAppPdfBase64(value) {
  const encoded=String(value||'').replace(/^data:application\/pdf;base64,/i,'');
  if(!encoded || encoded.length%4!==0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new Error('PDF data is not valid base64.');
  }
  const buffer=Buffer.from(encoded,'base64');
  if(buffer.length<100 || buffer.length>MAX_WHATSAPP_PDF_BYTES || buffer.subarray(0,5).toString('ascii')!=='%PDF-') {
    throw new Error('PDF must be a valid file up to 10 MB.');
  }
  return buffer;
}

export function safeWhatsAppPdfFilename(value) {
  const leaf=String(value||'document').normalize('NFKC').split(/[\\/]/).pop();
  const name=leaf.replace(/[^A-Za-z0-9._-]+/g,'_').replace(/^\.+/,'').slice(0,100) || 'document';
  return name.toLowerCase().endsWith('.pdf') ? name : name+'.pdf';
}
