/**
 * DEVELOPER NOTE (हिंदी): Stock data normalization, mutation, reservation और concurrency rules।
 * Firebase writes से पहले nested undefined values हटाना आवश्यक है। Stock identity,
 * reserved/undispatched quantity और available quantity एक ही invariant से calculate हों।
 * किसी mutation में transaction/expected snapshot checks bypass न करें।
 * Tests: backend/test/stock-write.test.js, backend/test/stock-reservations.test.js,
 * tests/stock-list-regression.test.cjs और tests/dispatch-stock-regression.test.cjs.
 */
// Firebase Realtime Database rejects undefined at any depth. Sanitize the
// complete stock snapshot before transaction writes, including untouched legacy rows.
export function removeUndefinedValues(value) {
  if (Array.isArray(value)) return value.map(entry => entry === undefined ? null : removeUndefinedValues(entry));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, removeUndefinedValues(entry)]));
  }
  return value;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
}

// Match the browser's legacy Firebase object-map normalization exactly.
export function normalizeStockRows(value) {
  if (Array.isArray(value)) return value.map(row => row && typeof row === 'object' ? { ...row } : row);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).map(([key, record]) => {
    if (record && typeof record === 'object' && !Array.isArray(record)) {
      return { ...record, id: record.id === undefined || record.id === null ? key : record.id, name: String(record.name || record.item || record.nameEn || key) };
    }
    return { id: key, name: key, nameEn: key, qty: record };
  });
}

export function stockIdentity(row, identity) {
  if (!row || typeof row !== 'object' || !identity) return false;
  const value = String(identity.value ?? '');
  if (!value) return false;
  if (identity.type === 'barcode') return String(row.barcode || '') === value;
  if (identity.type === 'id') return String(row.id ?? '') === value;
  if (identity.type === 'name') return String(row.name || row.nameEn || row.item || '').trim().toLowerCase() === value.trim().toLowerCase();
  return false;
}

// Reservation scans and the global booking/stock lease are required only when a
// mutation can change inventory availability. Rental-rate/metadata-only edits
// cannot affect booking holds and should not wait for full booking collections.
export function stockMutationNeedsReservationCheck(input) {
  if (!input || input.action === 'create') return true;
  if (input.action !== 'update') return true;
  if (!Array.isArray(input.changedFields)) return true; // backward-compatible clients
  return input.changedFields.includes('name') || input.changedFields.includes('qty');
}

export function applyStockItemMutation(current, input, now = new Date().toISOString()) {
  const rows = normalizeStockRows(current).filter(row => row && typeof row === 'object');
  const item = input?.item;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { ok: false, code: 'invalid_item', error: 'Stock item details are invalid.' };
  }
  const name = String(item.name || '').trim();
  if (!name) return { ok: false, code: 'invalid_name', error: 'सामान का नाम आवश्यक है।' };
  if (item.itemCode !== undefined && (typeof item.itemCode !== 'string' || !/^(?:\d{4})?$/.test(item.itemCode))) {
    return { ok: false, code: 'invalid_item_code', error: 'Item Code खाली या ठीक 4 अंकों का होना चाहिए।' };
  }

  if (input.action === 'update') {
    const matches = rows.map((row, index) => ({ row, index })).filter(({ row }) => stockIdentity(row, input.identity));
    if (matches.length !== 1) return { ok: false, code: matches.length ? 'ambiguous_identity' : 'not_found', error: 'स्टॉक रिकॉर्ड नहीं मिला या पहचान दोहराई गई है। सूची रीफ्रेश करें।' };
    const { row: existing, index } = matches[0];
    if (Array.isArray(input.changedFields)) {
      const editableFields = ['name','nameEn','nameHi','itemCode','hsn','qty','setRent','singleRent','missingCharge','missingUnitPrice','quality','qualityOptions'];
      const requestedFields = new Set(input.changedFields);
      if (input.changedFields.some(key => !editableFields.includes(key))) {
        return { ok: false, code: 'invalid_changed_fields', error: 'स्टॉक अपडेट के फ़ील्ड सही नहीं हैं।' };
      }
      // Iterate the server-owned allowlist, never a client-provided property name.
      // Compare only edited fields so unrelated concurrent changes are preserved.
      const conflicts = editableFields.filter(key => requestedFields.has(key) &&
        JSON.stringify(stableValue(existing[key])) !== JSON.stringify(stableValue(input.expectedItem?.[key]))
      );
      if (conflicts.length) {
        return { ok: false, code: 'stale_fields', fields: conflicts, error: 'आपके बदले जा रहे फ़ील्ड किसी दूसरे डिवाइस से बदल चुके हैं। नवीनतम स्टॉक खोलकर फिर प्रयास करें।' };
      }
    } else if (!input.expectedItem || JSON.stringify(stableValue(existing)) !== JSON.stringify(stableValue(input.expectedItem))) {
      // Backward compatibility for older clients that do not send field-level edits.
      return { ok: false, code: 'stale_record', error: 'यह स्टॉक किसी दूसरे डिवाइस से बदल चुका है। नवीनतम रिकॉर्ड लोड करके फिर संपादन करें।' };
    }
    if (rows.some((row, i) => i !== index && String(row?.name || row?.nameEn || row?.item || '').trim().toLowerCase() === name.toLowerCase())) {
      return { ok: false, code: 'duplicate_name', error: 'इस नाम का दूसरा स्टॉक रिकॉर्ड पहले से मौजूद है।' };
    }
    const updated = { ...existing };
    if (Array.isArray(input.changedFields)) {
      const editableFields = ['name','nameEn','nameHi','itemCode','hsn','qty','setRent','singleRent','missingCharge','missingUnitPrice','quality','qualityOptions'];
      const requestedFields = new Set(input.changedFields);
      for (const key of editableFields) {
        if (!requestedFields.has(key)) continue;
        if (item[key] === undefined) delete updated[key];
        else updated[key] = item[key];
      }
    } else Object.assign(updated, item);
    updated.barcode = existing.barcode || item.barcode;
    updated.updatedAt = now;
    // Legacy stock rows may not have an id. Never write an explicit undefined
    // value to Firebase Realtime Database; retain a real id only when present.
    const resolvedId = existing.id ?? item.id;
    if (resolvedId !== undefined && resolvedId !== null) updated.id = resolvedId;
    else delete updated.id;
    rows[index] = updated;
    return { ok: true, items: rows, item: updated };
  }

  if (input.action !== 'create') return { ok: false, code: 'invalid_action', error: 'Stock operation is invalid.' };
  if (rows.some(row => String(row?.name || row?.nameEn || row?.item || '').trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, code: 'duplicate_name', error: 'इस नाम का सामान पहले से मौजूद है। नवीनतम स्टॉक खोलकर उसी रिकॉर्ड को अपडेट करें।' };
  }
  const barcode = String(item.barcode || '').trim();
  if (!barcode || rows.some(row => String(row?.barcode || '') === barcode)) {
    return { ok: false, code: 'duplicate_barcode', error: 'Unique Barcode नहीं बन पाया। फिर प्रयास करें।' };
  }
  const created = { ...item, barcode, createdAt: now, updatedAt: now };
  rows.push(created);
  return { ok: true, items: rows, item: created };
}

export function applyStockItemDelete(current, input) {
  const rows = normalizeStockRows(current).filter(row => row && typeof row === 'object');
  const matches = rows.map((row, index) => ({ row, index })).filter(({ row }) => stockIdentity(row, input?.identity));
  if (matches.length !== 1) return { ok: false, code: matches.length ? 'ambiguous_identity' : 'not_found', error: 'स्टॉक रिकॉर्ड नहीं मिला या पहचान दोहराई गई है। सूची रीफ्रेश करें।' };
  const { row, index } = matches[0];
  if (!input?.expectedItem || JSON.stringify(stableValue(row)) !== JSON.stringify(stableValue(input.expectedItem))) {
    return { ok: false, code: 'stale_record', error: 'यह स्टॉक किसी दूसरे डिवाइस से बदल चुका है। नवीनतम रिकॉर्ड लोड करके फिर हटाएँ।' };
  }
  return { ok: true, items: rows.filter((_, rowIndex) => rowIndex !== index), item: row };
}

export function checkStockReservationAvailability(stockValue, reservations, candidate) {
  const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
  const start = String(candidate?.date || '');
  const end = String(candidate?.returnDate || candidate?.date || '');
  if (!isValidReservationDate(start) || !isValidReservationDate(end) || end < start) {
    return { ok: false, code: 'invalid_dates', conflicts: [], error: 'बुकिंग और वापसी की तारीख सही नहीं है।' };
  }
  const requested = new Map();
  for (const item of Array.isArray(candidate?.items) ? candidate.items : []) {
    if (item?.source === 'third-party') continue;
    const name = String(item?.name || '').trim();
    const qty = Number(item?.qty);
    if (!name || !Number.isSafeInteger(qty) || qty < 1) {
      return { ok: false, code: 'invalid_item', conflicts: [], error: 'बुकिंग में सामान या मात्रा सही नहीं है।' };
    }
    const key = name.toLowerCase();
    requested.set(key, (requested.get(key) || 0) + qty);
  }
  const candidateId = String(candidate?.id ?? candidate?.bookingId ?? '');
  const candidateSource = String(candidate?.source || '');
  const conflicts = [];
  for (const [key, qty] of requested) {
    const matches = stockRows.filter(item => String(item?.name || item?.nameEn || item?.item || '').trim().toLowerCase() === key);
    if (!matches.length) {
      conflicts.push({ name: key, requested: qty, available: 0, reserved: 0 });
      continue;
    }
    // Customer booking and reservation records identify stock by name. If legacy
    // data contains duplicate names, choosing the first row can undercount stock
    // or apply the wrong rental rate. Fail closed until Admin reconciles the rows.
    if (matches.length > 1) {
      return {
        ok: false, code: 'ambiguous_stock_identity',
        conflicts: [{ name: key, requested: qty, available: 0, reserved: 0, duplicateRows: matches.length }],
        error: 'स्टॉक में इस सामान के नाम की एक से अधिक प्रविष्टियाँ हैं। Admin पहले duplicate stock रिकॉर्ड ठीक करें।'
      };
    }
    const row = matches[0];
    const total = Math.max(0, Math.floor(Number(row.qty) || 0));
    const reserved = (Array.isArray(reservations) ? reservations : []).reduce((sum, reservation) => {
      if (!reservation || (candidateId && String(reservation.bookingId) === candidateId && String(reservation.source || candidateSource) === candidateSource)) return sum;
      if (reservation.status && !['Confirmed','Dispatched','Partially Returned'].includes(String(reservation.status))) return sum;
      const otherStart = String(reservation.date || '');
      const otherEnd = String(reservation.returnDate || reservation.date || '');
      if (!otherStart || !otherEnd || start > otherEnd || otherStart > end) return sum;
      return sum + (Array.isArray(reservation.items) ? reservation.items : []).reduce((itemSum, reservedItem) => {
        if (reservedItem?.source === 'third-party') return itemSum;
        return String(reservedItem?.name || '').trim().toLowerCase() === key
          ? itemSum + Math.max(0, Math.floor(Number(reservedItem.qty) || 0))
          : itemSum;
      }, 0);
    }, 0);
    const available = Math.max(0, total - reserved);
    if (qty > available) conflicts.push({ name: String(row.name || row.nameEn || key), requested: qty, available, reserved });
  }
  return conflicts.length
    ? { ok: false, code: 'stock_unavailable', conflicts, error: 'चुनी गई तारीखों में पर्याप्त सामान उपलब्ध नहीं है।' }
    : { ok: true, conflicts: [] };
}

export function getUndispatchedReservationItems(booking) {
  const items = Array.isArray(booking?.items) ? booking.items : [];
  const dispatchEntries = Array.isArray(booking?.dispatchEntries) ? booking.dispatchEntries : [];
  return items.map((item, index) => {
    const total = Math.max(0, Math.floor(Number(item?.qty) || 0));
    const dispatched = dispatchEntries.reduce((sum, entry) => {
      if (Number(entry?.itemIndex) !== index) return sum;
      const expectedSource = item?.source === 'third-party' ? 'third-party' : 'admin';
      const entrySource = entry?.source === 'third-party' ? 'third-party' : 'admin';
      if (expectedSource !== entrySource) return sum;
      return sum + Math.max(0, Math.floor(Number(entry?.qty) || 0));
    }, 0);
    return { ...item, qty: Math.max(0, total - dispatched) };
  }).filter(item => item.qty > 0);
}

/**
 * Rebuild the active reservation view from both the durable ledger and booking
 * records. Booking snapshots override stale ledger entries for the same source
 * and ID, so legacy confirmed bookings cannot be ignored by stock edits/deletes.
 */
export function mergeStockReservationSources(ledgerValue, portalBookings, adminBookings) {
  const ledger = Array.isArray(ledgerValue) ? ledgerValue
    : ledgerValue && typeof ledgerValue === 'object' ? Object.values(ledgerValue) : [];
  const portalRows = Array.isArray(portalBookings) ? portalBookings : [];
  const adminRows = Array.isArray(adminBookings) ? adminBookings : [];
  const bookingReservations = [
    ...portalRows.map(row => ({ ...row, source: String(row?.source || 'customer-portal') })),
    ...adminRows.map(row => ({ ...row, source: 'admin' }))
  ].filter(row => row && row.id !== undefined && ACTIVE_RESERVATION_STATUSES.has(String(row.status || '')))
    .map(row => ({
      bookingId: String(row.id), source: row.source, status: String(row.status),
      date: row.date, returnDate: row.returnDate,
      items: getUndispatchedReservationItems(row).map(item => ({
        name: String(item?.name || ''), qty: Number(item?.qty) || 0,
        source: item?.source === 'third-party' ? 'third-party' : 'admin'
      }))
    }));
  const merged = new Map();
  for (const reservation of [...ledger, ...bookingReservations]) {
    if (!reservation || reservation.bookingId === undefined || reservation.bookingId === null) continue;
    const key = String(reservation.source || '') + ':' + String(reservation.bookingId);
    merged.set(key, reservation);
  }
  return [...merged.values()];
}


const ACTIVE_RESERVATION_STATUSES = new Set(['Confirmed', 'Dispatched', 'Partially Returned']);
function isValidReservationDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const [year, month, day] = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function nextUtcDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/**
 * Returns the maximum quantity of one stock item reserved at the same time.
 * Reservations are inclusive of both event and return dates.
 */
export function peakReservedQuantity(itemName, reservations) {
  const wanted = String(itemName || '').trim().toLowerCase();
  if (!wanted) return 0;
  const events = new Map();
  for (const reservation of Array.isArray(reservations) ? reservations : Object.values(reservations || {})) {
    if (!reservation || (reservation.status && !ACTIVE_RESERVATION_STATUSES.has(String(reservation.status)))) continue;
    const start = String(reservation.date || '');
    const end = String(reservation.returnDate || start);
    if (!isValidReservationDate(start) || !isValidReservationDate(end) || end < start) continue;
    const qty = (Array.isArray(reservation.items) ? reservation.items : []).reduce((sum, item) => {
      if (item?.source === 'third-party' || String(item?.name || '').trim().toLowerCase() !== wanted) return sum;
      const value = Number(item.qty);
      return sum + (Number.isSafeInteger(value) && value > 0 ? value : 0);
    }, 0);
    if (!qty) continue;
    events.set(start, (events.get(start) || 0) + qty);
    const afterEnd = nextUtcDate(end);
    events.set(afterEnd, (events.get(afterEnd) || 0) - qty);
  }
  let active = 0, peak = 0;
  for (const day of [...events.keys()].sort()) {
    active += events.get(day);
    peak = Math.max(peak, active);
  }
  return peak;
}

export function checkStockQuantityAgainstReservations(itemName, proposedQty, reservations) {
  const qty = Number(proposedQty);
  if (!String(itemName || '').trim() || !Number.isSafeInteger(qty) || qty < 0) {
    return { ok: false, code: 'invalid_stock_quantity', reserved: 0, error: 'स्टॉक की मात्रा सही पूर्ण संख्या होनी चाहिए।' };
  }
  const reserved = peakReservedQuantity(itemName, reservations);
  if (qty < reserved) {
    return {
      ok: false, code: 'stock_below_reserved', reserved, available: qty,
      error: String(itemName) + ' की ' + reserved + ' मात्रा पहले से Confirmed bookings में आरक्षित है। स्टॉक इससे कम नहीं किया जा सकता।'
    };
  }
  return { ok: true, reserved };
}


/**
 * Merge a fresh booking snapshot into the reservation ledger without deleting
 * entries committed concurrently after that snapshot was read.
 */
export function mergeStockReservationLedger(current, seed, reservationKey, candidate, stockValue) {
  const ledger = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
  for (const [key, reservation] of Object.entries(seed || {})) ledger[key] = reservation;
  const alreadyReserved = Object.prototype.hasOwnProperty.call(ledger, reservationKey);
  const decision = checkStockReservationAvailability(stockValue, Object.values(ledger), candidate);
  if (!decision.ok) return { ...decision, alreadyReserved, ledger: current || null };
  ledger[reservationKey] = candidate;
  return { ok: true, alreadyReserved, ledger, conflicts: [] };
}
