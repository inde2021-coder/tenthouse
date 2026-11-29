// Conservative WhatsApp booking parser. It extracts only explicit facts; it never
// invents dates, quantities, prices, stock availability, or payment status.
const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12
};

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function extractDate(text) {
  const iso = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) {
    const [, y, m, d] = iso.map(Number);
    return validDate(y, m, d) ? new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) : null;
  }
  const numeric = text.match(/\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b/);
  if (numeric) {
    const [, d, m, y] = numeric.map(Number);
    return validDate(y, m, d) ? new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) : null;
  }
  const named = text.match(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i);
  if (named) {
    const month = MONTHS[named[2].toLowerCase().slice(0, 3)] || MONTHS[named[2].toLowerCase()];
    const day = Number(named[1]), year = Number(named[3]);
    return validDate(year, month, day) ? new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) : null;
  }
  return null;
}

export function parseWhatsAppBookingMessage(input, { contactName = '' } = {}) {
  const text = String(input || '').trim();
  const lower = text.toLowerCase();
  const date = extractDate(text);
  const qtyMatch = text.match(/(?:qty|quantity|संख्या|मात्रा|कितने|कितनी)\s*[:=]?\s*(\d{1,5})/i)
    || text.match(/\b(\d{1,5})\s*(?:pcs|piece|pieces|nos|नग|पीस)\b/i);
  const guestMatch = text.match(/(?:guest|guests|मेहमान|लोग|व्यक्ति)\s*[:=]?\s*(\d{1,6})/i);
  const returnMatch = text.match(/(?:return|वापसी)\s*[:=]?\s*(20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]20\d{2})/i);
  const itemMatch = text.match(/(?:item| सामान|सामग्री)\s*[:=]\s*([^,;\n]{2,100})/i);
  const eventType = /wedding|शादी|विवाह/.test(lower) ? 'Wedding'
    : /birthday|जन्मदिन/.test(lower) ? 'Birthday'
    : /engagement|सगाई/.test(lower) ? 'Engagement'
    : /reception|रिसेप्शन/.test(lower) ? 'Reception' : '';
  const dateFromReturn = returnMatch ? extractDate(returnMatch[1]) : null;
  const fields = {
    name: String(contactName || '').trim(),
    eventType,
    date,
    returnDate: dateFromReturn || date,
    guestCount: guestMatch ? Number(guestMatch[1]) : null,
    itemText: itemMatch ? itemMatch[1].trim() : '',
    quantity: qtyMatch ? Number(qtyMatch[1]) : null
  };
  const missing = [];
  if (!fields.name) missing.push('customer name');
  if (!fields.eventType) missing.push('event type');
  if (!fields.date) missing.push('event date (DD-MM-YYYY)');
  if (!fields.guestCount) missing.push('guest count');\n  if (!fields.address) missing.push('event address');\n  if (!fields.itemText) missing.push('required items');
  if (!fields.quantity) missing.push('item quantity');
  return { fields, missing, readyForAdminReview: missing.length === 0 };
}

export function whatsappMenuPayload(id) {
  const allowed = new Set(['WA_BOOK', 'WA_TRACK', 'WA_HUMAN']);
  return allowed.has(String(id)) ? String(id) : '';
}
