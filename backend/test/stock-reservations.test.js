/** DEVELOPER NOTE (हिंदी): Stock reservation invariants tests; reserved/undispatched quantity, availability और concurrent reservation cases cover करें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  peakReservedQuantity,
  checkStockQuantityAgainstReservations,
  checkStockReservationAvailability,
  getUndispatchedReservationItems,
  mergeStockReservationLedger,
  mergeStockReservationSources,
  applyStockItemMutation
} from '../src/stock-write.js';

const active = (bookingId, date, returnDate, qty, status = 'Confirmed', source = 'admin') => ({
  bookingId, date, returnDate, status,
  items: [{ name: 'Steel Plate', qty, source }]
});

test('peak reservation counts overlapping inclusive event and return dates', () => {
  const rows = [
    active('a', '2026-12-10', '2026-12-12', 6),
    active('b', '2026-12-12', '2026-12-14', 5),
    active('c', '2026-12-15', '2026-12-16', 4)
  ];
  assert.equal(peakReservedQuantity('Steel Plate', rows), 11);
});

test('peak reservation ignores rejected and third-party quantities', () => {
  const rows = [
    active('a', '2026-12-10', '2026-12-12', 6, 'Rejected'),
    active('b', '2026-12-10', '2026-12-12', 5, 'Confirmed', 'third-party')
  ];
  assert.equal(peakReservedQuantity('Steel Plate', rows), 0);
});

test('stock quantity cannot be reduced below peak confirmed reservations', () => {
  const rows = [
    active('a', '2026-12-10', '2026-12-12', 6),
    active('b', '2026-12-12', '2026-12-14', 5)
  ];
  assert.deepEqual(checkStockQuantityAgainstReservations('Steel Plate', 10, rows), {
    ok: false, code: 'stock_below_reserved', reserved: 11, available: 10,
    error: 'Steel Plate की 11 मात्रा पहले से Confirmed bookings में आरक्षित है। स्टॉक इससे कम नहीं किया जा सकता।'
  });
  assert.equal(checkStockQuantityAgainstReservations('Steel Plate', 11, rows).ok, true);
});

test('reservation availability rejects impossible calendar dates instead of treating them as valid holds', () => {
  const stock = [{ name: 'Steel Plate', qty: 10 }];
  const invalid = checkStockReservationAvailability(stock, [], {
    date: '2027-02-30', returnDate: '2027-03-02',
    items: [{ name: 'Steel Plate', qty: 1 }]
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'invalid_dates');
  const invalidReturn = checkStockReservationAvailability(stock, [], {
    date: '2027-02-28', returnDate: '2027-02-29',
    items: [{ name: 'Steel Plate', qty: 1 }]
  });
  assert.equal(invalidReturn.ok, false);
  assert.equal(invalidReturn.code, 'invalid_dates');
});

test('reservation fails closed when legacy stock has duplicate customer-visible names', () => {
  const result = checkStockReservationAvailability([
    { name: 'Steel Plate', qty: 10, singleRent: 2 },
    { name: 'Steel Plate', qty: 5, singleRent: 3 }
  ], [], {
    id: 'booking-duplicate', source: 'customer-portal',
    date: '2026-12-20', returnDate: '2026-12-21',
    items: [{ name: 'Steel Plate', qty: 8 }]
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ambiguous_stock_identity');
  assert.equal(result.conflicts[0].duplicateRows, 2);
});

test('reservation availability blocks overlapping demand but allows non-overlapping dates', () => {
  const stock = [{ name: 'Steel Plate', qty: 10 }];
  const rows = [active('a', '2026-12-10', '2026-12-12', 7)];
  const overlap = checkStockReservationAvailability(stock, rows, {
    id: 'b', date: '2026-12-12', returnDate: '2026-12-13',
    items: [{ name: 'Steel Plate', qty: 4 }]
  });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.conflicts[0].reserved, 7);
  const separate = checkStockReservationAvailability(stock, rows, {
    id: 'c', date: '2026-12-13', returnDate: '2026-12-14',
    items: [{ name: 'Steel Plate', qty: 10 }]
  });
  assert.equal(separate.ok, true);
});

test('undispatched reservation quantity decreases only by matching dispatch source', () => {
  const result = getUndispatchedReservationItems({
    items: [{ name: 'Steel Plate', qty: 10, source: 'admin' }],
    dispatchEntries: [
      { itemIndex: 0, qty: 3, source: 'admin' },
      { itemIndex: 0, qty: 2, source: 'third-party' }
    ]
  });
  assert.equal(result[0].qty, 7);
});


test('reservation ledger merge preserves a concurrent hold missing from a stale booking snapshot', () => {
  const concurrentHold = active('booking-a', '2026-12-10', '2026-12-12', 6);
  concurrentHold.source = 'customer-portal';
  const currentLedger = { 'customer-portal:booking-a': concurrentHold };
  const staleSeed = {};
  const candidate = {
    id: 'booking-b', source: 'admin', date: '2026-12-12', returnDate: '2026-12-13',
    items: [{ name: 'Steel Plate', qty: 5, source: 'admin' }]
  };
  const result = mergeStockReservationLedger(currentLedger, staleSeed, 'admin:booking-b', candidate, [{ name: 'Steel Plate', qty: 10 }]);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stock_unavailable');
  assert.equal(result.conflicts[0].reserved, 6);
  assert.equal(currentLedger['customer-portal:booking-a'].items[0].qty, 6);
});

test('reservation ledger merge keeps concurrent holds when adding a valid new reservation', () => {
  const concurrentHold = active('booking-a', '2026-12-10', '2026-12-12', 4);
  concurrentHold.source = 'customer-portal';
  const currentLedger = { 'customer-portal:booking-a': concurrentHold };
  const candidate = {
    id: 'booking-b', source: 'admin', date: '2026-12-12', returnDate: '2026-12-13',
    items: [{ name: 'Steel Plate', qty: 5, source: 'admin' }]
  };
  const result = mergeStockReservationLedger(currentLedger, {}, 'admin:booking-b', candidate, [{ name: 'Steel Plate', qty: 10 }]);
  assert.equal(result.ok, true);
  assert.equal(result.ledger['customer-portal:booking-a'].items[0].qty, 4);
  assert.equal(result.ledger['admin:booking-b'].items[0].qty, 5);
});


test('revalidating the same booking does not count its existing reservation twice', () => {
  const existing = active('booking-a', '2026-12-10', '2026-12-12', 6);
  const candidate = {
    bookingId: 'booking-a', source: 'admin', date: '2026-12-10', returnDate: '2026-12-12',
    items: [{ name: 'Steel Plate', qty: 6, source: 'admin' }]
  };
  const result = checkStockReservationAvailability([{ name: 'Steel Plate', qty: 6 }], [existing], candidate);
  assert.equal(result.ok, true);
});


test('legacy reservation without a status is conservatively treated as active', () => {
  const legacy = { bookingId: 'legacy-a', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 8 }] };
  assert.equal(peakReservedQuantity('Steel Plate', [legacy]), 8);
  assert.equal(checkStockQuantityAgainstReservations('Steel Plate', 7, [legacy]).ok, false);
});


test('updating a legacy stock row without an id never writes undefined to Firebase', () => {
  const legacy = { name: 'Steel Plate', nameEn: 'Steel Plate', qty: 20, barcode: 'legacy-plate-1', singleRent: 2, setRent: 20 };
  const result = applyStockItemMutation([legacy], {
    action: 'update',
    identity: { type: 'barcode', value: 'legacy-plate-1' },
    expectedItem: legacy,
    item: { name: 'Steel Plate', nameEn: 'Steel Plate', qty: 20, singleRent: 3, setRent: 25 }
  });
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result.item, 'id'), false);
  assert.equal(JSON.stringify(result.items).includes('undefined'), false);
});

test('stock reservation checks merge active booking snapshots over stale ledger entries', () => {
  const stale = { bookingId: 'portal-a', source: 'customer-portal', status: 'Confirmed',
    date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 2 }] };
  const portal = [
    { id: 'portal-a', source: 'customer-portal', status: 'Confirmed', date: '2026-12-10', returnDate: '2026-12-12',
      items: [{ name: 'Steel Plate', qty: 7 }] },
    { id: 'portal-cancelled', source: 'customer-portal', status: 'Cancelled', date: '2026-12-10', returnDate: '2026-12-12',
      items: [{ name: 'Steel Plate', qty: 9 }] }
  ];
  const admin = [
    { id: 'admin-b', status: 'Dispatched', date: '2026-12-11', returnDate: '2026-12-13',
      items: [{ name: 'Steel Plate', qty: 10 }], dispatchEntries: [{ itemIndex: 0, qty: 4, source: 'admin' }] }
  ];
  const merged = mergeStockReservationSources({ 'customer-portal:portal-a': stale }, portal, admin);
  assert.equal(merged.length, 2);
  const portalReservation = merged.find(row => row.bookingId === 'portal-a');
  const adminReservation = merged.find(row => row.bookingId === 'admin-b');
  assert.equal(portalReservation.items[0].qty, 7, 'fresh booking snapshot must replace stale ledger quantity');
  assert.equal(adminReservation.items[0].qty, 6, 'dispatched quantity must be excluded from pending reservation');
  assert.equal(peakReservedQuantity('Steel Plate', merged), 13);
});
