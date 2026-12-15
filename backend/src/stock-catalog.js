/**
 * DEVELOPER NOTE (हिंदी): Admin stock rows से सुरक्षित public customer stock projection बनाता है।
 * Hindi-name map display labels के लिए है; public row sanitizer invalid/empty/zero stock
 * को रोकता है। यहाँ private/admin-only fields ग्राहक payload में expose न करें।
 * Tests: backend/test/stock-catalog.test.js और tests/dispatch-stock-regression.test.cjs.
 */
const STOCK_HINDI_NAMES = Object.freeze({
  'Ganji + Jhakni':'गंजी + झकनी','Glass':'गिलास','Chawal Tap':'चावल टप','Kawcha':'कड़छा',
  'Steel Balti':'स्टील बाल्टी','Kalai Balti':'कलई बाल्टी','Chawal Chhanna':'चावल छन्ना',
  'Chulha':'चूल्हा','Pani Drum':'पानी ड्रम','Table':'मेज','Glainder Machine':'ग्राइंडर मशीन',
  'Dhama + Dhakkan':'धामा + ढक्कन','Dawla':'डावला','Chammach':'चम्मच','Kadai':'कड़ाही',
  'RO Kent':'आरओ केंट','Thali Blue':'नीली थाली','Thali White':'सफेद थाली','Pani Tray':'पानी की ट्रे',
  'Tray Tin':'टिन की ट्रे','Tray Plastic':'प्लास्टिक की ट्रे','Danda Ganji':'डंडा गंजी',
  'Katori':'कटोरी','Roti Tawa':'रोटी तवा','Carret':'क्रेट','1/2 Drum':'आधा ड्रम'
});

export function toPublicCustomerStockItem(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const name = String(row.name || row.item || '').trim();
  const qty = Math.max(0, Number(row.qty) || 0);
  if (!name || qty <= 0) return null;
  const nameEn = String(row.nameEn || row.name || row.item || '').trim();
  const nameHi = String(row.nameHi || STOCK_HINDI_NAMES[name] || STOCK_HINDI_NAMES[nameEn] || '').trim();
  // Never expose rental rates, missing charges, vendor cost, or internal metadata.
  return { name, nameEn, nameHi, qty };
}
