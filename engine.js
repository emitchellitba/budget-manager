// Motor de presupuesto: funciones puras, sin DOM ni almacenamiento.
// Montos en la moneda original; `rate` = cuántos USD vale 1 unidad de esa moneda.
const DAY = 86400000;
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
export const range = (a, b) => { const r = []; for (let d = a; d <= b; d = addDays(d, 1)) r.push(d); return r; };
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const emptyState = () => ({
  v: 1,
  settings: {
    start: localDate(), end: addDays(localDate(), 30), total: 0, buffer: 0, nightEstimate: 40,
    rates: { USD: 1, EUR: 1.0695, GBP: 1.2775, CHF: 1.1563 }, ratesDate: '2026-12-24',
    cityFactors: {}, lastExport: null, lastCur: 'EUR', lastPay: 'tarjeta', lastCat: 'comida',
  },
  nights: {},    // fecha -> {type: free|paid|transit|tbd, city, amount, cur, rate?, status: pending|paid|pre}
  bookings: [],  // {id, name, date, amount, cur, rate?, status}
  transfers: [], // {id, date, amount, cur, rate, dir: toCash|toWallet}: mueve plata, no la gasta
  expenses: [],  // {id, date, amount, cur, rate, cat, pay, note, owed?, settled?}
});

// Coma o punto decimal; el último separador manda si aparecen los dos.
export function parseAmount(s) {
  s = String(s).trim().replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(s)) return NaN;
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (c >= 0 && p >= 0) {
    const dec = c > p ? ',' : '.', mil = dec === ',' ? '.' : ',';
    s = s.split(mil).join('').replace(dec, '.');
  } else {
    const sep = c >= 0 ? ',' : '.', parts = s.split(sep);
    // "1.500" y "1.500.000" son miles; "12.50" y "0.125" son decimales.
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && /^[1-9]\d{0,2}$/.test(parts[0]))) s = parts.join('');
    else s = s.replace(',', '.');
  }
  return s === '' || s === '.' ? NaN : Number(s);
}

const usd = (x, rates) => (x.amount || 0) * (x.rate ?? rates[x.cur] ?? 1);
export const toUSD = usd;

export function nightOf(state, date) {
  return state.nights[date] || { type: 'tbd', city: '' };
}
export function nightCost(state, n) {
  if (n.type === 'tbd') return state.settings.nightEstimate || 0;
  return n.type === 'paid' && n.status !== 'pre' ? usd(n, state.settings.rates) : 0;
}
export function cityOn(state, date) {
  const { start } = state.settings;
  for (let d = date; d >= start; d = addDays(d, -1)) if (state.nights[d]?.city) return state.nights[d].city;
  return '';
}

export function compute(state, today) {
  const s = state.settings, days = range(s.start, s.end), nights = days.slice(0, -1);
  let notesOut = 0; // lo pagado con billetes, en USD
  const byCash = (x, v) => { if (x.pay === 'efectivo') notesOut += v; };
  let lodgingPaid = 0, lodgingPending = 0, tbd = 0, unconfirmed = 0;
  const count = { free: 0, paid: 0, transit: 0, tbd: 0 };
  for (const d of nights) {
    const n = nightOf(state, d), c = nightCost(state, n);
    count[n.type]++;
    if (n.type === 'tbd') tbd += c;
    if (n.type === 'paid' && n.status === 'paid') { lodgingPaid += c; byCash(n, c); } else lodgingPending += c;
    if (d < today && (n.type === 'tbd' || (n.type === 'paid' && n.status === 'pending'))) unconfirmed++;
  }
  let bookPaid = 0, bookPending = 0;
  for (const b of state.bookings) {
    if (b.status === 'pre') continue;
    if (b.status === 'paid') { bookPaid += usd(b, s.rates); byCash(b, usd(b, s.rates)); } else bookPending += usd(b, s.rates);
  }
  // Presupuesto diario: solo mi parte. Caja: también lo que me deben y no devolvieron.
  let before = 0, spentToday = 0, owed = 0, spent = 0;
  for (const e of state.expenses) {
    const debt = Math.min(e.owed || 0, e.amount) * e.rate, mine = e.amount * e.rate - debt;
    spent += mine;
    if (!e.settled) owed += debt;
    byCash(e, mine + (e.settled ? 0 : debt));
    if (e.date < today || e.date < s.start) before += mine;
    else if (e.date === today) spentToday += mine;
  }
  // Fechas posteriores a hoy: ya se gastaron, así que también se descuentan.
  const future = spent - before - spentToday;
  const daily = s.total - s.buffer - lodgingPaid - lodgingPending - bookPaid - bookPending;
  const phase = today < s.start ? 'before' : today > s.end ? 'after' : 'during';
  const weight = d => s.cityFactors?.[cityOn(state, d)] || 1;
  const left = phase === 'after' ? [] : days.filter(d => d >= today);
  const wLeft = left.reduce((a, d) => a + weight(d), 0), wAll = days.reduce((a, d) => a + weight(d), 0);
  const available = daily - before - future;
  const ref = phase === 'before' ? s.start : today;
  const perDay = left.length ? available * weight(ref) / wLeft : 0;
  const after = left.filter(d => d > ref);
  const wAfter = after.reduce((a, d) => a + weight(d), 0);
  const tomorrow = after.length ? (available - spentToday) * weight(after[0]) / wAfter : 0;
  const expected = phase === 'before' ? 0 : daily * (wAll - wLeft) / wAll;
  const cash = s.total - lodgingPaid - bookPaid - spent - owed;
  const moved = (state.transfers || []).reduce((a, x) => a + (x.dir === 'toCash' ? 1 : -1) * x.amount * x.rate, 0);
  // `notes` = efectivo; el resto de la plata está en la billetera. Sin contar el efectivo todavía: null.
  const counted = typeof s.cashStart === 'number';
  const notes = (counted ? s.cashStart : 0) + moved - notesOut;
  return {
    counted, notes, wallet: cash - notes,
    phase, daysTotal: days.length, daysLeft: left.length, dayNumber: days.length - left.length + 1,
    nights: nights.length, count, lodgingPaid, lodgingPending, tbdReserve: tbd, unconfirmed,
    bookPaid, bookPending, spent, spentToday, owed, cash, daily, available,
    perDay, leftToday: perDay - spentToday, tomorrow,
    pace: phase === 'during' ? expected - before - future : 0,
    freeMoney: daily - spent, // lo que sobra para el día a día, colchón aparte
  };
}

export function validate(x) {
  const date = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d));
  const num = n => typeof n === 'number' && isFinite(n) && n >= 0;
  const cur = c => ['USD', 'EUR', 'GBP', 'CHF'].includes(c), status = v => ['pending', 'paid', 'pre'].includes(v);
  const rate = r => r === undefined || (num(r) && r > 0), id = i => typeof i === 'string' && /^[\w-]+$/.test(i);
  const s = x?.settings;
  const ok = x?.v === 1 && s && date(s.start) && date(s.end) && s.start < s.end && diffDays(s.start, s.end) <= 366
    && num(s.total) && num(s.buffer) && num(s.nightEstimate)
    && ['USD', 'EUR', 'GBP', 'CHF'].every(c => num(s.rates?.[c]) && s.rates[c] > 0)
    && x.nights && typeof x.nights === 'object' && !Array.isArray(x.nights)
    && Object.entries(x.nights).every(([d, n]) => date(d) && ['free', 'paid', 'transit', 'tbd'].includes(n?.type)
      && (n.type !== 'paid' || (num(n.amount) && cur(n.cur) && status(n.status) && rate(n.rate))))
    && Array.isArray(x.bookings) && x.bookings.every(b => id(b?.id) && date(b.date) && num(b.amount) && cur(b.cur) && status(b.status) && rate(b.rate))
    && Array.isArray(x.expenses) && x.expenses.every(e => id(e?.id) && date(e.date) && num(e.amount) && cur(e.cur) && num(e.rate) && e.rate > 0);
  const pay = p => p === undefined || ['efectivo', 'tarjeta'].includes(p);
  return !!ok && (s.cashStart == null || Number.isFinite(s.cashStart))
    && [...Object.values(x.nights), ...x.bookings, ...x.expenses].every(o => pay(o.pay))
    && (x.transfers === undefined || (Array.isArray(x.transfers) && x.transfers.every(m => id(m?.id) && date(m.date)
      && num(m.amount) && cur(m.cur) && num(m.rate) && m.rate > 0 && ['toCash', 'toWallet'].includes(m.dir))));
}
