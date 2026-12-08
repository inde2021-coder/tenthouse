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
      if (!reservation || (
        String(reservation.bookingId) === String(candidate.bookingId) &&
        String(reservation.source || '') === String(candidate.source || '')
      )) return sum;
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


function nextISODate(value) {
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function maximumReservedQuantity(itemName, reservations) {
  const key = String(itemName || '').trim().toLowerCase();
  if (!key) return 0;
  const events = [];
  for (const reservation of Array.isArray(reservations) ? reservations : []) {
    if (!reservation || reservation.status && !['Confirmed','Dispatched','Partially Returned'].includes(String(reservation.status))) continue;
    const start = String(reservation.date || '');
    const end = String(reservation.returnDate || reservation.date || '');
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(start) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(end) || end < start) continue;
    const qty = (Array.isArray(reservation.items) ? reservation.items : []).reduce((sum, item) => {
      return item?.source === 'third-party' ? sum : String(item?.name || '').trim().toLowerCase() === key
        ? sum + Math.max(0, Math.floor(Number(item.qty) || 0))
        : sum;
    }, 0);
    if (!qty) continue;
    events.push({ date: start, delta: qty });
    events.push({ date: nextISODate(end) || end, delta: -qty });
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || b.delta - a.delta);
  let current = 0, maximum = 0;
  for (const event of events) {
    current += event.delta;
    maximum = Math.max(maximum, current);
  }
  return maximum;
}

export function checkStockQuantityAgainstReservations(itemName, nextQuantity, reservations) {
  const quantity = Number(nextQuantity);
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    return { ok: false, code: 'invalid_quantity', reserved: 0, error: 'स्टॉक की मात्रा सही नहीं है।' };
  }
  const reserved = maximumReservedQuantity(itemName, reservations);
  if (quantity < reserved) {
    return {
      ok: false, code: 'stock_below_reserved', reserved, available: quantity,
      error: String(itemName || 'सामान') + ' की ' + reserved + ' मात्रा पहले से Confirm bookings में आरक्षित है। मात्रा इससे कम नहीं कर सकते।'
    };
  }
  return { ok: true, reserved, available: quantity - reserved };
}
