const test = require('node:test');
const assert = require('node:assert/strict');

let checkStockReservationAvailability;
test.before(async () => {
  ({ checkStockReservationAvailability } = await import('../backend/src/stock-write.js'));
});

test('rejects overlapping confirmed bookings that exceed available stock', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Steel Plate', qty: 100 }],
    [{ bookingId: 'old', status: 'Confirmed', date: '2027-01-10', returnDate: '2027-01-12', items: [{ name: 'Steel Plate', qty: 70 }] }],
    { id: 'new', date: '2027-01-11', returnDate: '2027-01-13', items: [{ name: 'Steel Plate', qty: 40 }] }
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stock_unavailable');
  assert.deepEqual(result.conflicts[0], { name: 'Steel Plate', requested: 40, available: 30, reserved: 70 });
});

test('allows bookings whose rental dates do not overlap', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Steel Plate', qty: 100 }],
    [{ bookingId: 'old', status: 'Dispatched', date: '2027-01-10', returnDate: '2027-01-12', items: [{ name: 'Steel Plate', qty: 100 }] }],
    { id: 'new', date: '2027-01-13', returnDate: '2027-01-14', items: [{ name: 'Steel Plate', qty: 100 }] }
  );
  assert.equal(result.ok, true);
});

test('sums duplicate item lines and ignores rejected or third-party reservations', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Glass', qty: 50 }],
    [
      { bookingId: 'rejected', status: 'Rejected', date: '2027-01-10', returnDate: '2027-01-12', items: [{ name: 'Glass', qty: 50 }] },
      { bookingId: 'vendor', status: 'Confirmed', date: '2027-01-10', returnDate: '2027-01-12', items: [{ name: 'Glass', qty: 50, source: 'third-party' }] }
    ],
    { id: 'new', date: '2027-01-10', returnDate: '2027-01-11', items: [{ name: 'Glass', qty: 30 }, { name: 'Glass', qty: 25 }] }
  );
  assert.equal(result.ok, false);
  assert.equal(result.conflicts[0].requested, 55);
  assert.equal(result.conflicts[0].available, 50);
});

test('does not count the booking against its own existing reservation on edit', () => {
  const result = checkStockReservationAvailability(
    [{ name: 'Chair', qty: 80 }],
    [{ bookingId: 'same', status: 'Confirmed', date: '2027-02-01', returnDate: '2027-02-03', items: [{ name: 'Chair', qty: 70 }] }],
    { id: 'same', date: '2027-02-01', returnDate: '2027-02-03', items: [{ name: 'Chair', qty: 80 }] }
  );
  assert.equal(result.ok, true);
});
