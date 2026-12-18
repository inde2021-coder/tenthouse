/**
 * DEVELOPER NOTE (हिंदी): WhatsApp Cloud API payload/error helpers और conservative booking parser।
 * Parser को अस्पष्ट message से तारीख, quantity, rent या stock invent नहीं करना चाहिए।
 * Date validation, bearer token extraction, delivery status और provider error mapping अलग
 * concerns हैं। Webhook signature/token handling बदलने पर backend/test/whatsapp.test.js
 * तथा tests/backend-api.test.cjs भी चलाएँ।
 */
// Conservative WhatsApp booking parser: never invents dates, quantities, rates or stock.
const MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, sept:9, oct:10, nov:11, dec:12 };
function validDate(y,m,d) {
  const date = new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear()===y && date.getUTCMonth()===m-1 && date.getUTCDate()===d;
}
function extractDate(text) {
  let match=String(text).match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if(match){const y=+match[1],m=+match[2],d=+match[3];return validDate(y,m,d)?new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10):null;}
  match=String(text).match(/\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b/);
  if(match){const d=+match[1],m=+match[2],y=+match[3];return validDate(y,m,d)?new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10):null;}
  match=String(text).match(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i);
  if(match){const d=+match[1],m=MONTHS[match[2].slice(0,3).toLowerCase()],y=+match[3];return validDate(y,m,d)?new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10):null;}
  return null;
}
function parseItemList(text) {
  return String(text||'').split('|').map(part=>{
    const match=part.trim().match(/^(.+?)\s*(?:x|×|qty\s*[:=]?)\s*(\d{1,5})$/i);
    return match ? {name:match[1].trim(),qty:Number(match[2])} : null;
  }).filter(item=>item && item.name && Number.isInteger(item.qty) && item.qty>0);
}
export function parseWhatsAppBookingMessage(input,{contactName='',contactPhone=''}={}) {
  const text=String(input||'').trim(), lower=text.toLowerCase();
  const date=extractDate(text);
  const returnMatch=text.match(/(?:return\s*date|return|वापसी\s*तारीख|वापसी)\s*[:=]?\s*(20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]20\d{2})/i);
  const qtyMatch=text.match(/(?:qty|quantity|संख्या|मात्रा|कितने|कितनी)\s*[:=]?\s*(\d{1,5})/i)||text.match(/\b(\d{1,5})\s*(?:pcs|piece|pieces|nos|नग|पीस)\b/i);
  const guestMatch=text.match(/(?:guest|guests|मेहमान|लोग|व्यक्ति)\s*[:=]?\s*(\d{1,6})/i);
  const nameMatch=text.match(/(?:customer\s*name|name|नाम)\s*[:=]\s*([^,;\n]{2,80})/i);
  const itemsMatch=text.match(/(?:items|सामान सूची|सामान|सामग्री)\s*[:=]\s*([^;\n]{2,500})/i);
  const itemMatch=text.match(/(?:item|सामान|सामग्री)\s*[:=]\s*([^,;\n]{2,100})/i);
  const addressMatch=text.match(/(?:address|पता)\s*[:=]\s*([^;\n]{5,300}?)(?=,\s*(?:items?|item|सामान|qty|quantity|मात्रा)\s*[:=]|;|\n|$)/i);
  const eventType=/wedding|शादी|विवाह/.test(lower)?'Wedding':/birthday|जन्मदिन/.test(lower)?'Birthday':/engagement|सगाई/.test(lower)?'Engagement':/reception|रिसेप्शन/.test(lower)?'Reception':'';
  let items=itemsMatch?parseItemList(itemsMatch[1]):[];
  if(!items.length && itemMatch && qtyMatch) items=[{name:itemMatch[1].trim(),qty:Number(qtyMatch[1])}];
  const fields={
    name:String(nameMatch?.[1]||contactName||'').trim(),mob:String(contactPhone||'').replace(/\D/g,''),
    eventType,date,returnDate:returnMatch?extractDate(returnMatch[1]):null,
    guestCount:guestMatch?Number(guestMatch[1]):null,
    address:addressMatch?addressMatch[1].trim():'',
    items,
    itemText:items[0]?.name||'',
    quantity:items[0]?.qty||null
  };
  const missing=[];
  if(fields.name.length<2)missing.push('customer name');
  if(!fields.eventType)missing.push('event type');
  if(!fields.date)missing.push('event date (DD-MM-YYYY)');
  if(!fields.returnDate)missing.push('return date (DD-MM-YYYY)');
  if(!fields.guestCount)missing.push('guest count');
  if(fields.address.length<5)missing.push('event address');
  if(!fields.items.length)missing.push('items with quantities (e.g. Plastic Chair x 100 | Round Table x 10)');
  if(!/^\d{10,15}$/.test(fields.mob))missing.push('valid WhatsApp mobile');
  return {fields,missing,readyForAdminReview:missing.length===0};
}
export function whatsappMenuPayload(id) {
  const allowed=new Set(['WA_BOOK','WA_TRACK','WA_HUMAN','WA_CONFIRM','WA_EDIT','WA_CANCEL']);
  return allowed.has(String(id))?String(id):'';
}

export function extractBearerToken(value) {
  const authorization = String(value || '').trim();
  const match = authorization.match(/^Bearer[ \t]+([^\s]+)$/i);
  return match ? match[1] : '';
}


/**
 * Apply a Meta delivery receipt without allowing an older receipt to move a
 * message backwards (for example, a delayed "sent" receipt after "delivered").
 */
export function applyWhatsAppDeliveryStatus(current, receipt, now = new Date().toISOString()) {
  if (!current || !receipt || !receipt.id || String(current.providerMessageId || '') !== String(receipt.id)) {
    return { changed: false, item: current || null };
  }
  const status = String(receipt.status || '').toLowerCase();
  const rank = { sent: 1, delivered: 2, read: 3 };
  const receiptKey = [status, String(receipt.timestamp || ''), ...(Array.isArray(receipt.errors) ? receipt.errors.map(error => error?.code || error?.title || '') : [])].join(':');
  if (current.lastProviderStatusKey === receiptKey) return { changed: false, item: current };
  if (String(current.lastProviderStatusKey || '').startsWith('failed:') && status !== 'failed') return { changed: false, item: current };
  const currentRank = rank[String(current.status || '').toLowerCase()] || 0;
  if (status === 'failed') {
    if (currentRank >= rank.delivered) return { changed: false, item: current };
    const attempts = Number(current.attempts || 0) + 1;
    const terminal = attempts >= 7;
    const delayMs = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 8)));
    const errors = Array.isArray(receipt.errors) ? receipt.errors : [];
    const lastError = errors.map(error => error?.title || error?.message || error?.code).filter(Boolean).join('; ').slice(0, 500) || 'Meta reported message delivery failure.';
    return {
      changed: true,
      item: {
        ...current, status: terminal ? 'dead-letter' : 'retry', attempts, lastProviderStatusKey: receiptKey,
        nextAttemptAt: terminal ? null : new Date(Date.parse(now) + delayMs).toISOString(),
        lastError, updatedAt: now, leaseUntil: null
      }
    };
  }
  if (!rank[status] || rank[status] <= currentRank) return { changed: false, item: current };
  const timestamp = receipt.timestamp || now;
  return {
    changed: true,
    item: {
      ...current, status, lastProviderStatusKey: receiptKey,
      ...(status === 'sent' ? { sentAt: timestamp } : {}),
      ...(status === 'delivered' ? { deliveredAt: timestamp } : {}),
      ...(status === 'read' ? { readAt: timestamp } : {}),
      updatedAt: now, leaseUntil: null
    }
  };
}


/** Preserve useful Meta error diagnostics for authenticated Admin troubleshooting. */
export function buildWhatsAppProviderError(data, httpStatus) {
  const detail = data?.error && typeof data.error === 'object' ? data.error : {};
  const parts = [String(detail.message || `WhatsApp provider returned HTTP ${Number(httpStatus) || 0}`)];
  if (detail.code !== undefined) parts.push(`code=${String(detail.code).slice(0,40)}`);
  if (detail.error_subcode !== undefined) parts.push(`subcode=${String(detail.error_subcode).slice(0,40)}`);
  if (detail.type) parts.push(`type=${String(detail.type).slice(0,80)}`);
  if (detail.fbtrace_id) parts.push(`trace=${String(detail.fbtrace_id).slice(0,100)}`);
  return new Error(parts.join(' | ').slice(0,500));
}


/** Detect Meta's account/app-level API block; retrying cannot restore revoked access. */
export function isWhatsAppProviderAccessBlocked(error) {
  const message = String(error?.message || error || '');
  return /API access blocked\./i.test(message) || /subcode\s*=\s*5258005\b/i.test(message);
}

/** Normalize an Indian mobile or international E.164-style WhatsApp recipient to digits. */
export function normalizeWhatsAppPhone(value) {
  let digits = String(value || '').split('').filter(char => char >= '0' && char <= '9').join('');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  return digits.length >= 10 && digits.length <= 15 && digits[0] !== '0' ? digits : '';
}

export function buildWhatsAppTemplateComponents(parameters = [], documentHeader = null) {
  const components = [];
  if (documentHeader?.mediaId) {
    components.push({
      type: 'header',
      parameters: [{
        type: 'document',
        document: {
          id: String(documentHeader.mediaId),
          filename: String(documentHeader.filename || 'document.pdf').slice(0, 120)
        }
      }]
    });
  }
  if (Array.isArray(parameters) && parameters.length) {
    components.push({
      type: 'body',
      parameters: parameters.map(value => ({ type: 'text', text: String(value).slice(0, 500) }))
    });
  }
  return components;
}


/** Map the immediate manual-retry result to the durable audit status. */
export function getWhatsAppManualRetryAuditStatus(result = {}) {
  if (result.sent === true) return 'sent';
  if (result.terminal === true) return 'dead-letter';
  if (result.skipped === true) return 'skipped';
  return 'retry';
}
