import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkStockReservationAvailability,
  checkStockQuantityAgainstReservations,
  maximumReservedQuantity
} from '../src/stock-write.js';

const reservations = [
  { bookingId: 'a', source: 'admin', status: 'Confirmed', date: '2026-12-10', returnDate: '2026-12-12', items: [{ name: 'Steel Plate', qty: 3 }] },
  { bookingId: 'b', source: 'customer-portal', status: 'Dispatched', date: '2026-12-11', returnDate: '2026-12-14', items: [{ name: 'steel plate', qty: 4 }] },
  { bookingId: 'c', source: 'admin', status: 'Confirmed', date: '2026-12-20', returnDate: '2026-12-21', items: [{ name: 'Steel Plate', qty: 8 }] }
];

test('maximum reserved quantity counts only overlapping booking dates', () => {
  assert.equal(maximumReservedQuantity('Steel Plate', reservations), 8);
});

test('stock quantity cannot be reduced below simultaneous confirmed reservations', () => {
  const blocked = checkStockQuantityAgainstReservations('Steel Plate', 6, reservations);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'stock_below_reserved');
  assert.equal(blocked.reserved, 8);
  assert.equal(checkStockQuantityAgainstReservations('Steel Plate', 8, reservations).ok, true);
  assert.equal(checkStockQuantityAgainstReservations('Steel Plate', 9, reservations).available, 1);
});

test('rejected, cancelled and third-party items do not reserve owned stock', () => {
  const rows = [
    ...reservations,
    { bookingId: 'd', status: 'Rejected', date: '2026-12-11', returnDate: '2026-12-11', items: [{ name: 'Steel Plate', qty: 50 }] },
    { bookingId: 'e', status: 'Confirmed', date: '2026-12-11', returnDate: '2026-12-11', items: [{ name: 'Steel Plate', qty: 50, source: 'third-party' }] }
  ];
  assert.equal(maximumReservedQuantity('Steel Plate', rows), 8);
});

test('an idempotent reservation excludes only the same source and booking ID', () => {
  const stock = [{ name: 'Steel Plate', qty: 5 }];
  const ownReservation = {
    bookingId: '1234567890123', source: 'customer-portal', status: 'Confirmed',
    date: '2026-12-10', returnDate: '2026-12-10',
    items: [{ name: 'Steel Plate', qty: 5 }]
  };
  const candidate = {
    bookingId: '1234567890123', source: 'customer-portal',
    date: '2026-12-10', returnDate: '2026-12-10',
    items: [{ name: 'Steel Plate', qty: 5 }]
  };
  assert.equal(checkStockReservationAvailability(stock, [ownReservation], candidate).ok, true);
  const otherSource = { ...ownReservation, source: 'admin' };
  assert.equal(checkStockReservationAvailability(stock, [otherSource], candidate).ok, false);
});

test('invalid stock quantity is rejected', () => {
  assert.equal(checkStockQuantityAgainstReservations('Steel Plate', -1, []).code, 'invalid_quantity');
});
