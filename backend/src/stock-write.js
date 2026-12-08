function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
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

export function applyStockItemMutation(current, input, now = new Date().toISOString()) {
  const rows = Array.isArray(current)
    ? current.map(row => row && typeof row === 'object' ? { ...row } : row)
    : current && typeof current === 'object'
      ? Object.values(current).filter(row => row && typeof row === 'object').map(row => ({ ...row }))
      : [];
  const item = input?.item;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { ok: false, code: 'invalid_item', error: 'Stock item details are invalid.' };
  }
  const name = String(item.name || '').trim();
  if (!name) return { ok: false, code: 'invalid_name', error: 'सामान का नाम आवश्यक है।' };

  if (input.action === 'update') {
    const matches = rows.map((row, index) => ({ row, index })).filter(({ row }) => stockIdentity(row, input.identity));
    if (matches.length !== 1) return { ok: false, code: matches.length ? 'ambiguous_identity' : 'not_found', error: 'स्टॉक रिकॉर्ड नहीं मिला या पहचान दोहराई गई है। सूची रीफ्रेश करें।' };
    const { row: existing, index } = matches[0];
    if (!input.expectedItem || JSON.stringify(stableValue(existing)) !== JSON.stringify(stableValue(input.expectedItem))) {
      return { ok: false, code: 'stale_record', error: 'यह स्टॉक किसी दूसरे डिवाइस से बदल चुका है। नवीनतम रिकॉर्ड लोड करके फिर संपादन करें।' };
    }
    if (rows.some((row, i) => i !== index && String(row?.name || row?.nameEn || row?.item || '').trim().toLowerCase() === name.toLowerCase())) {
      return { ok: false, code: 'duplicate_name', error: 'इस नाम का दूसरा स्टॉक रिकॉर्ड पहले से मौजूद है।' };
    }
    const updated = { ...existing, ...item, id: existing.id ?? item.id, barcode: existing.barcode || item.barcode, updatedAt: now };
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

export function checkStockReservationAvailability(stockValue, reservations, candidate) {
  const stockRows = Array.isArray(stockValue) ? stockValue : Object.values(stockValue || {});
  const start = String(candidate?.date || '');
  const end = String(candidate?.returnDate || candidate?.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) {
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
  const conflicts = [];
  for (const [key, qty] of requested) {
    const row = stockRows.find(item => String(item?.name || item?.nameEn || item?.item || '').trim().toLowerCase() === key);
    if (!row) {
      conflicts.push({ name: key, requested: qty, available: 0, reserved: 0 });
      continue;
    }
    const total = Math.max(0, Math.floor(Number(row.qty) || 0));
    const reserved = (Array.isArray(reservations) ? reservations : []).reduce((sum, reservation) => {
      if (!reservation || String(reservation.bookingId) === String(candidate.id)) return sum;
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

export function checkStockCapacityAgainstReservations(stockValue, reservations) {
  const active = (Array.isArray(reservations) ? reservations : []).filter(reservation =>
    reservation && ['Confirmed', 'Dispatched', 'Partially Returned'].includes(String(reservation.status || ''))
  );
  for (const reservation of active) {
    const candidate = {
      id: String(reservation.bookingId ?? reservation.id ?? ''),
      date: reservation.date,
      returnDate: reservation.returnDate,
      items: Array.isArray(reservation.items) ? reservation.items : []
    };
    const result = checkStockReservationAvailability(stockValue, active, candidate);
    if (!result.ok) {
      return {
        ok: false,
        code: 'reserved_stock',
        conflicts: result.conflicts || [],
        error: 'यह मात्रा पहले से Confirmed बुकिंग में आरक्षित है। Stock घटाने से पहले संबंधित बुकिंग/आरक्षण जाँचें।'
      };
    }
  }
  return { ok: true, conflicts: [] };
}
