const STOCK_HINDI_NAMES = Object.freeze({
  'Ganji + Jhakni':'गंजी + झकनी','Glass':'गिलास','Chawal Tap':'चावल टप','Kawcha':'कड़छा',
  'Steel Balti':'स्टील बाल्टी','Kalai Balti':'कलई बाल्टी','Chawal Chhanna':'चावल छन्ना',
  'Chulha':'चूल्हा','Pani Drum':'पानी ड्रम','Table':'मेज','Glainder Machine':'ग्राइंडर मशीन',
  'Dhama + Dhakkan':'धामा + ढक्कन','Dawla':'डावला','Chammach':'चम्मच','Kadai':'कड़ाही',
  'RO Kent':'आरओ केंट','Thali Blue':'नीली थाली','Thali White':'सफेद थाली','Pani Tray':'पानी की ट्रे',
  'Tray Tin':'टिन की ट्रे','Tray Plastic':'प्लास्टिक की ट्रे','Danda Ganji':'डंडा गंजी',
  'Katori':'कटोरी','Roti Tawa':'रोटी तवा','Carret':'क्रेट','1/2 Drum':'आधा ड्रम',
  'Chair':'कुर्सी','Plastic Chair':'प्लास्टिक कुर्सी','Steel Chair':'स्टील कुर्सी',
  'Plate':'प्लेट','Steel Plate':'स्टील की थाली','Plastic Plate':'प्लास्टिक की प्लेट',
  'Steel Thali':'स्टील थाली','Plastic Thali':'प्लास्टिक थाली',
  'Steel Glass':'स्टील गिलास','Plastic Glass':'प्लास्टिक गिलास',
  'Bowl':'कटोरी','Steel Bowl':'स्टील कटोरी','Serving Bowl':'परोसने की कटोरी',
  'Jug':'जग','Steel Jug':'स्टील जग','Water Jug':'पानी का जग',
  'Bucket':'बाल्टी','Steel Bucket':'स्टील बाल्टी','Serving Vessel':'परोसने का बर्तन',
  'Large Cooking Pot':'बड़ी गंजी','Cooking Pot':'गंजी','Big Pot':'बड़ी गंजी',
  'Grinder Machine':'ग्राइंडर मशीन','Small Grinder Machine':'छोटी ग्राइंडर मशीन',
  'Spoon':'चम्मच','Steel Spoon':'स्टील चम्मच','Plastic Spoon':'प्लास्टिक चम्मच',
  'Kadhai':'कड़ाही','Steel Tray':'स्टील ट्रे','Plastic Tray':'प्लास्टिक ट्रे',
  'Serving Tray':'परोसने की ट्रे','Rice Strainer':'चावल छन्ना','Water Can':'पानी का कैन',
  'Ganji':'गंजी','Jhakni':'झकनी'
});

export function toPublicCustomerStockItem(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const name = String(row.name || row.item || '').trim();
  const qty = Math.max(0, Number(row.qty) || 0);
  if (!name || qty <= 0) return null;
  const nameEn = String(row.nameEn || row.name || row.item || '').trim();
  const knownHindi = STOCK_HINDI_NAMES[name] || STOCK_HINDI_NAMES[nameEn]
    || Object.entries(STOCK_HINDI_NAMES).find(([key]) => key.toLowerCase() === name.toLowerCase() || key.toLowerCase() === nameEn.toLowerCase())?.[1]
    || '';
  const nameHi = String(row.nameHi || knownHindi || '').trim();
  // Never expose rental rates, missing charges, vendor cost, or internal metadata.
  return { name, nameEn, nameHi, qty };
}
