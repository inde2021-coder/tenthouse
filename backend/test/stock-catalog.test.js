/** DEVELOPER NOTE (हिंदी): Public customer stock projection tests; invalid rows, quantity filtering और Hindi labels के behavior को verify करती हैं। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toPublicCustomerStockItem } from '../src/stock-catalog.js';

test('customer stock API projection supplies Hindi names for existing Tenthouse catalog items', () => {
  const names = [
    ['Ganji + Jhakni','गंजी + झकनी'],['Glass','गिलास'],['Chawal Tap','चावल टप'],
    ['Kawcha','कड़छा'],['Steel Balti','स्टील बाल्टी'],['Kalai Balti','कलई बाल्टी'],
    ['Chawal Chhanna','चावल छन्ना'],['Chulha','चूल्हा'],['Pani Drum','पानी ड्रम'],
    ['Table','मेज'],['Glainder Machine','ग्राइंडर मशीन'],['Dhama + Dhakkan','धामा + ढक्कन'],
    ['Dawla','डावला'],['Chammach','चम्मच'],['Kadai','कड़ाही'],['RO Kent','आरओ केंट'],
    ['Thali Blue','नीली थाली'],['Thali White','सफेद थाली'],['Pani Tray','पानी की ट्रे'],
    ['Tray Tin','टिन की ट्रे'],['Tray Plastic','प्लास्टिक की ट्रे'],['Danda Ganji','डंडा गंजी'],
    ['Katori','कटोरी'],['Roti Tawa','रोटी तवा'],['Carret','क्रेट'],['1/2 Drum','आधा ड्रम']
  ];
  for (const [name, expectedHindi] of names) {
    const item = toPublicCustomerStockItem({ name, qty: 2, singleRent: 99, setRent: 199, missingCharge: 300, vendorCost: 50 });
    assert.deepEqual(item, { name, nameEn: name, nameHi: expectedHindi, qty: 2 });
  }
});

test('customer stock projection preserves Admin-corrected Hindi names and supports name-only catalog records', () => {
  assert.deepEqual(
    toPublicCustomerStockItem({ item: 'Glass', nameEn: 'Glass', nameHi: 'काँच का गिलास', qty: '4' }),
    { name: 'Glass', nameEn: 'Glass', nameHi: 'काँच का गिलास', qty: 4 }
  );
});

test('customer stock projection rejects invalid rows and never exposes prices', () => {
  assert.equal(toPublicCustomerStockItem(null), null);
  assert.equal(toPublicCustomerStockItem({ name: 'Empty', qty: 0, singleRent: 10 }), null);
  assert.equal(toPublicCustomerStockItem({ name: '', qty: 2 }), null);
  const item = toPublicCustomerStockItem({ name: 'Unknown Item', qty: 1, singleRent: 10, setRent: 20 });
  assert.deepEqual(Object.keys(item).sort(), ['name','nameEn','nameHi','qty']);
  assert.equal(item.nameHi, '');
});
