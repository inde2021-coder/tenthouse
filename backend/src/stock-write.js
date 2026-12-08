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
