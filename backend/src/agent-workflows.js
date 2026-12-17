/**
 * Free, Vercel-native Tenthouse workflow agents.
 *
 * This is a deterministic, read-only orchestration layer: it uses the existing
 * Firebase Realtime Database adapter and existing Admin authentication. It
 * deliberately does not create bookings, mutate stock, approve payments, or
 * send WhatsApp messages. Those actions remain on the existing, audited ERP
 * routes and require explicit Admin intent.
 */
import crypto from 'node:crypto';

const AGENTS = [
  { id: 'booking', name: 'Booking Agent', actions: ['booking-search', 'booking-summary'] },
  { id: 'stock', name: 'Stock Agent', actions: ['stock-search', 'stock-summary'] },
  { id: 'billing', name: 'Billing Agent', actions: ['due-summary'] },
  { id: 'whatsapp', name: 'WhatsApp Agent', actions: ['whatsapp-queue-summary'] },
  { id: 'admin', name: 'Admin Audit Agent', actions: ['business-summary'] }
];

const asRows = value => {
  if (Array.isArray(value)) return value.filter(row => row && typeof row === 'object');
  if (value && typeof value === 'object') return Object.values(value).filter(row => row && typeof row === 'object');
  return [];
};
const amount = value => Math.max(0, Number(value) || 0);
const text = value => String(value ?? '').trim();
const lower = value => text(value).toLocaleLowerCase('en-IN');
export function extractAgentSearchTerm(input) {
  return lower(input)
    .replace(/\b(booking|bookings|search|find|show|stock|item|items|please|the|for|customer|summary|status)\b/gi, ' ')
    .replace(/बुकिंग|खोजो|खोज|दिखाओ|स्टॉक|सामान|बर्तन|ग्राहक|की|का|के|में|कितना|कितनी/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectAgentIntent(input) {
  const q = lower(input);
  if (!q) return { agent: 'admin', action: 'business-summary' };
  if (/whatsapp|वाट्स?ऐप|मैसेज|message|outbox|संदेश/.test(q)) return { agent: 'whatsapp', action: 'whatsapp-queue-summary' };
  if (/stock|स्टॉक|सामान|बर्तन|inventory|इन्वेंटरी/.test(q)) return { agent: 'stock', action: /कितना|कितने|कुल|summary|स्थिति|सारांश/.test(q) || !extractAgentSearchTerm(q) ? 'stock-summary' : 'stock-search' };
  if (/due|बाकी|बकाया|पेमेंट|payment|बिल|billing|रकम/.test(q)) return { agent: 'billing', action: 'due-summary' };
  if (/booking|बुकिंग|ग्राहक|कस्टमर|बुकिंग नंबर/.test(q)) return { agent: 'booking', action: /कितनी|कुल|summary|सारांश/.test(q) || !extractAgentSearchTerm(q) ? 'booking-summary' : 'booking-search' };
  return { agent: 'admin', action: 'business-summary' };
}

export function summarizeBooking(row) {
  const items = Array.isArray(row?.items) ? row.items : [];
  const phone = text(row?.mobile || row?.phone || row?.customerMobile);
  return {
    id: text(row?.id || row?.bookingNo || row?.bookingId),
    customer: text(row?.customerName || row?.name || row?.customer || 'ग्राहक'),
    mobileLast4: phone.replace(/\D/g, '').slice(-4) || null,
    status: text(row?.status || 'pending'),
    eventDate: text(row?.eventDate || row?.bookingDate || row?.date) || null,
    returnDate: text(row?.returnDate) || null,
    total: amount(row?.totalAmount ?? row?.total),
    paid: amount(row?.totalPaid ?? row?.paidAmt ?? row?.advanceAmount),
    due: amount(row?.dueAmount),
    itemCount: items.length
  };
}

export function runAgentAction({ action, query = '', data = {} }) {
  const stock = asRows(data.stock);
  const bookings = [...asRows(data.bookings), ...asRows(data.customerBookings)];
  const outbox = asRows(data.whatsappOutbox);
  const q = extractAgentSearchTerm(query);

  switch (action) {
    case 'business-summary': {
      const dueBookings = bookings.filter(row => amount(row.dueAmount) > 0);
      return {
        agent: 'admin', action, readOnly: true,
        summary: {
          stockItems: stock.length,
          bookings: bookings.length,
          bookingsWithDue: dueBookings.length,
          totalDue: dueBookings.reduce((sum, row) => sum + amount(row.dueAmount), 0),
          whatsappQueued: outbox.filter(row => lower(row.status) === 'queued').length
        }
      };
    }
    case 'booking-summary':
      return { agent: 'booking', action, readOnly: true, count: bookings.length, bookings: bookings.slice(0, 100).map(summarizeBooking) };
    case 'booking-search': {
      const found = bookings.filter(row => {
        const haystack = [row.id, row.bookingNo, row.bookingId, row.customerName, row.name, row.mobile, row.phone, row.customerMobile].map(lower).join(' ');
        return q && haystack.includes(q);
      }).slice(0, 20);
      return { agent: 'booking', action, readOnly: true, count: found.length, bookings: found.map(summarizeBooking) };
    }
    case 'stock-summary': {
      const totalQty = stock.reduce((sum, row) => sum + amount(row.quantity ?? row.qty ?? row.stock), 0);
      return { agent: 'stock', action, readOnly: true, itemCount: stock.length, totalQty };
    }
    case 'stock-search': {
      const found = stock.filter(row => [row.name, row.item, row.itemName, row.code, row.hsn].map(lower).join(' ').includes(q)).slice(0, 50);
      return { agent: 'stock', action, readOnly: true, count: found.length, items: found.map(row => ({
        name: text(row.name || row.itemName || row.item),
        code: text(row.code || row.hsn) || null,
        quantity: amount(row.quantity ?? row.qty ?? row.stock),
        reserved: amount(row.reservedQty ?? row.reserved),
        available: Math.max(0, amount(row.quantity ?? row.qty ?? row.stock) - amount(row.reservedQty ?? row.reserved))
      })) };
    }
    case 'due-summary': {
      const due = bookings.filter(row => amount(row.dueAmount) > 0);
      return { agent: 'billing', action, readOnly: true, count: due.length, totalDue: due.reduce((sum, row) => sum + amount(row.dueAmount), 0), bookings: due.slice(0, 100).map(summarizeBooking) };
    }
    case 'whatsapp-queue-summary': {
      const counts = {};
      for (const row of outbox) {
        const status = lower(row.status) || 'unknown';
        counts[status] = (counts[status] || 0) + 1;
      }
      return { agent: 'whatsapp', action, readOnly: true, total: outbox.length, counts };
    }
    default:
      return null;
  }
}

export function registerAgentRoutes(app, { authAdmin, requireDurableStore, storeGet }) {
  app.get('/api/agents/status', authAdmin, requireDurableStore, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      mode: 'free-deterministic',
      provider: 'firebase-realtime-database',
      readOnly: true,
      agents: AGENTS
    });
  });

  app.post('/api/agents/run', authAdmin, requireDurableStore, async (req, res) => {
    const requestText = text(req.body?.query).slice(0, 240);
    const requestedAction = text(req.body?.action);
    const detected = detectAgentIntent(requestText);
    const action = requestedAction || detected.action;
    const allowed = AGENTS.some(agent => agent.actions.includes(action));
    if (!allowed) return res.status(400).json({ error: 'यह Agent action उपलब्ध नहीं है।', availableAgents: AGENTS });
    if (action === 'booking-search' || action === 'stock-search') {
      if (!requestText) return res.status(400).json({ error: 'खोजने के लिए नाम, आइटम या Booking ID दें।' });
    }

    try {
      const paths = {
        stock: 'tent_erp_data/stock',
        bookings: 'tent_erp_data/bookings',
        customerBookings: 'erpData/customerBookings',
        whatsappOutbox: 'erpData/whatsappOutbox'
      };
      const needed = action.startsWith('stock-') ? ['stock']
        : action.startsWith('booking-') || action === 'due-summary' ? ['bookings', 'customerBookings']
          : action === 'whatsapp-queue-summary' ? ['whatsappOutbox']
            : Object.keys(paths);
      const values = await Promise.all(needed.map(key => storeGet(paths[key])));
      const data = Object.fromEntries(needed.map((key, index) => [key, values[index]]));
      const result = runAgentAction({ action, query: requestText, data });
      if (!result) return res.status(400).json({ error: 'Agent action not supported.' });
      const runId = crypto.randomUUID();
      return res.set('Cache-Control', 'no-store').json({
        ok: true, runId, detectedAgent: detected.agent, result
      });
    } catch (error) {
      console.error('Tenthouse agent run failed:', error.message);
      return res.status(503).json({ error: 'Agent डेटा नहीं पढ़ सका। Firebase connection जाँचें।' });
    }
  });
}
