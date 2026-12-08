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

export function shouldAdvanceWhatsAppDeliveryStatus(currentStatus, incomingStatus) {
  const rank = { sent: 1, delivered: 2, read: 3 };
  const current = String(currentStatus || '').toLowerCase();
  const incoming = String(incomingStatus || '').toLowerCase();
  if (incoming === 'failed') return !['delivered', 'read'].includes(current);
  return Number(rank[incoming] || 0) > Number(rank[current] || 0);
}
