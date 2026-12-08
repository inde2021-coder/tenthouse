import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkStockReservationAvailability,
  checkStockReservationsAgainstInventory
} from '../src/stock-write.js';

const stock = [{ name: 'Steel Plate', qty: 10 }];
const reservation = {
  bookingId: 'booking-a',
  source: 'customer-portal',
  status: 'Confirmed',
  date: '2026-12-20',
  returnDate: '2026-12-21',
  items: [{ name: 'Steel Plate', qty: 7, source: 'admin' }]
};

test('re-confirming the same booking does not count its own reservation twice', () => {
  const result = checkStockReservationAvailability(stock, [reservation], {
    bookingId: 'booking-a',
    source: 'customer-portal',
    date: reservation.date,
    returnDate: reservation.returnDate,
    items: [{ name: 'Steel Plate', qty: 7 }]
  });
  assert.equal(result.ok, true);
});

test('overlapping bookings cannot reserve more than physical stock', () => {
  const result = checkStockReservationAvailability(stock, [reservation], {
    bookingId: 'booking-b',
    source: 'admin',
    date: '2026-12-21',
    returnDate: '2026-12-22',
    items: [{ name: 'Steel Plate', qty: 4 }]
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stock_unavailable');
  assert.deepEqual(result.conflicts[0], {
    name: 'Steel Plate', requested: 4, available: 3, reserved: 7
  });
});

test('bookings on non-overlapping dates can reuse the same physical stock', () => {
  const result = checkStockReservationAvailability(stock, [reservation], {
    bookingId: 'booking-b',
    source: 'admin',
    date: '2026-12-22',
    returnDate: '2026-12-23',
    items: [{ name: 'Steel Plate', qty: 10 }]
  });
  assert.equal(result.ok, true);
});

test('rejects impossible calendar dates rather than accepting regex-shaped dates', () => {
  const result = checkStockReservationAvailability(stock, [], {
    bookingId: 'booking-b',
    date: '2026-02-30',
    returnDate: '2026-03-01',
    items: [{ name: 'Steel Plate', qty: 1 }]
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid_dates');
});

test('stock quantity cannot be reduced below active reservation requirements', () => {
  const result = checkStockReservationsAgainstInventory(
    [{ name: 'Steel Plate', qty: 5 }],
    [reservation]
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stock_unavailable');
  assert.equal(result.conflicts[0].available, 5);
  assert.equal(result.conflicts[0].requested, 7);
});

test('inventory validation accepts stock that still covers all reservations', () => {
  const result = checkStockReservationsAgainstInventory(stock, [reservation]);
  assert.equal(result.ok, true);
});
