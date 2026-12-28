// Motor de presupuesto: funciones puras, sin DOM ni almacenamiento.
// Montos en la moneda original; `rate` = cuántos USD vale 1 unidad de esa moneda.
const DAY = 86400000;
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
export const range = (a, b) => { const r = []; for (let d = a; d <= b; d = addDays(d, 1)) r.push(d); return r; };
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const CUR = ['USD', 'EUR', 'GBP', 'CHF'], PLACES = ['tarjeta', 'efectivo']; // `tarjeta` = billetera virtual
export const zeroFunds = () => ({ tarjeta: { USD: 0, EUR: 0, GBP: 0, CHF: 0 }, efectivo: { USD: 0, EUR: 0, GBP: 0, CHF: 0 } });

export const emptyState = () => ({
  v: 2,
  // Saldos iniciales, cada uno en su moneda. El saldo actual sale de restarles lo pagado.
  funds: zeroFunds(),
  settings: {
    start: localDate(), end: addDays(localDate(), 30), ready: false, buffer: 0, nightEstimate: 40,
    rates: { USD: 1, EUR: 1.0695, GBP: 1.2775, CHF: 1.1563 }, ratesDate: '2026-12-24',
    cityFactors: {}, lastExport: null, lastCur: 'EUR', lastPay: 'tarjeta', lastCat: 'comida',
  },
  nights: {},    // fecha -> {type: free|paid|transit|tbd, city, amount, cur, rate?, status: pending|paid|pre}
  bookings: [],  // {id, name, date, amount, cur, rate?, status}
  // Lo pagado sale de un saldo: `pay` (lugar) y `from` (moneda). Si `from` no es `cur`, `debit` es lo descontado.
  transfers: [], // {id, date, a: {place, cur, amount}, b: {place, cur, amount}}: de `a` a `b`, no es gasto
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

export function balances(state) {
  const b = structuredClone(state.funds);
  const out = (x, back = 0) => {
    const from = x.from || x.cur, v = from === x.cur ? x.amount : x.debit;
    b[x.pay || 'tarjeta'][from] -= v * (1 - back);
  };
  for (const d of range(state.settings.start, addDays(state.settings.end, -1))) {
    const n = state.nights[d]; if (n?.type === 'paid' && n.status === 'paid') out(n);
  }
  for (const x of state.bookings) if (x.status === 'paid') out(x);
  for (const e of state.expenses) out(e, e.settled && e.amount ? Math.min(e.owed || 0, e.amount) / e.amount : 0);
  for (const { a, b: to } of state.transfers) { b[a.place][a.cur] -= a.amount; b[to.place][to.cur] += to.amount; }
  for (const p of PLACES) for (const k of CUR) b[p][k] = Math.round(b[p][k] * 1e6) / 1e6;
  return b;
}

export function compute(state, today) {
  const s = state.settings, days = range(s.start, s.end), nights = days.slice(0, -1);
  let lodgingPaid = 0, lodgingPending = 0, tbd = 0, unconfirmed = 0;
  const count = { free: 0, paid: 0, transit: 0, tbd: 0 };
  for (const d of nights) {
    const n = nightOf(state, d), c = nightCost(state, n);
    count[n.type]++;
    if (n.type === 'tbd') tbd += c;
    if (n.type === 'paid' && n.status === 'paid') lodgingPaid += c; else lodgingPending += c;
    if (d < today && (n.type === 'tbd' || (n.type === 'paid' && n.status === 'pending'))) unconfirmed++;
  }
  let bookPaid = 0, bookPending = 0;
  for (const b of state.bookings) {
    if (b.status === 'pre') continue;
    if (b.status === 'paid') bookPaid += usd(b, s.rates); else bookPending += usd(b, s.rates);
  }
  // Presupuesto diario: solo mi parte. Caja: también lo que me deben y no devolvieron.
  let before = 0, spentToday = 0, owed = 0, spent = 0;
  for (const e of state.expenses) {
    const debt = Math.min(e.owed || 0, e.amount) * e.rate, mine = e.amount * e.rate - debt;
    spent += mine;
    if (!e.settled) owed += debt;
    if (e.date < today || e.date < s.start) before += mine;
    else if (e.date === today) spentToday += mine;
  }
  // Fechas posteriores a hoy: ya se gastaron, así que también se descuentan.
  const future = spent - before - spentToday;
  const pots = balances(state);
  const cash = PLACES.reduce((a, p) => a + CUR.reduce((x, k) => x + pots[p][k] * s.rates[k], 0), 0);
  // Se parte de la plata real de hoy: así pesan los cambios de moneda y la cotización de cada saldo.
  const available = cash + owed - lodgingPending - bookPending - s.buffer + spentToday;
  const daily = available + before + future;
  const phase = today < s.start ? 'before' : today > s.end ? 'after' : 'during';
  const weight = d => s.cityFactors?.[cityOn(state, d)] || 1;
  const left = phase === 'after' ? [] : days.filter(d => d >= today);
  const wLeft = left.reduce((a, d) => a + weight(d), 0), wAll = days.reduce((a, d) => a + weight(d), 0);
  const ref = phase === 'before' ? s.start : today;
  const perDay = left.length ? available * weight(ref) / wLeft : 0;
  const after = left.filter(d => d > ref);
  const wAfter = after.reduce((a, d) => a + weight(d), 0);
  const tomorrow = after.length ? (available - spentToday) * weight(after[0]) / wAfter : 0;
  const expected = phase === 'before' ? 0 : daily * (wAll - wLeft) / wAll;
  return {
    pots,
    phase, daysTotal: days.length, daysLeft: left.length, dayNumber: days.length - left.length + 1,
    nights: nights.length, count, lodgingPaid, lodgingPending, tbdReserve: tbd, unconfirmed,
    bookPaid, bookPending, spent, spentToday, owed, cash, daily, available,
    perDay, leftToday: perDay - spentToday, tomorrow,
    pace: phase === 'during' ? expected - before - future : 0,
    freeMoney: daily - spent, // lo que sobra para el día a día, colchón aparte
  };
}

const isDate = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d));
const num = n => typeof n === 'number' && isFinite(n) && n >= 0;
const isCur = c => CUR.includes(c), isId = i => typeof i === 'string' && /^[\w-]+$/.test(i);
const obj = o => !!o && typeof o === 'object' && !Array.isArray(o);

function common(x) {
  const status = v => ['pending', 'paid', 'pre'].includes(v), rate = r => r === undefined || (num(r) && r > 0);
  const pay = p => p === undefined || PLACES.includes(p), s = x?.settings;
  return obj(x) && obj(s) && isDate(s.start) && isDate(s.end) && s.start < s.end && diffDays(s.start, s.end) <= 366
    && num(s.buffer) && num(s.nightEstimate) && CUR.every(c => num(s.rates?.[c]) && s.rates[c] > 0)
    && obj(x.nights) && Object.entries(x.nights).every(([d, n]) => isDate(d) && ['free', 'paid', 'transit', 'tbd'].includes(n?.type)
      && (n.type !== 'paid' || (num(n.amount) && isCur(n.cur) && status(n.status) && rate(n.rate) && pay(n.pay))))
    && Array.isArray(x.bookings) && x.bookings.every(b => isId(b?.id) && isDate(b.date) && num(b.amount) && isCur(b.cur) && status(b.status) && rate(b.rate) && pay(b.pay))
    && Array.isArray(x.expenses) && x.expenses.every(e => isId(e?.id) && isDate(e.date) && num(e.amount) && isCur(e.cur) && num(e.rate) && e.rate > 0 && pay(e.pay));
}

export function validate(x) {
  const src = o => (o.from === undefined || isCur(o.from)) && (!o.from || o.from === o.cur || num(o.debit));
  const side = m => obj(m) && PLACES.includes(m.place) && isCur(m.cur) && num(m.amount);
  return x?.v === 2 && common(x)
    && obj(x.funds) && PLACES.every(p => obj(x.funds[p]) && CUR.every(c => Number.isFinite(x.funds[p][c])))
    && [...Object.values(x.nights), ...x.bookings, ...x.expenses].every(src)
    && Array.isArray(x.transfers) && x.transfers.every(m => isId(m?.id) && isDate(m.date) && side(m.a) && side(m.b));
}

// Versión 1: un solo total en USD. Todo lo pagado se descuenta de los saldos en USD, así los totales no cambian.
export function upgrade(x) {
  if (validate(x)) return x;
  if (x?.v !== 1 || !common(x) || !num(x.settings.total)) return null;
  const y = structuredClone(x), s = y.settings, notes = Number.isFinite(s.cashStart) ? s.cashStart : 0;
  y.v = 2; y.funds = zeroFunds(); y.funds.efectivo.USD = notes; y.funds.tarjeta.USD = s.total - notes;
  s.ready = s.total > 0; delete s.total; delete s.cashStart;
  const pin = o => { if (o.cur !== 'USD') { o.from = 'USD'; o.debit = o.amount * (o.rate ?? s.rates[o.cur]); o.auto = true; } };
  Object.values(y.nights).forEach(n => { if (n.type === 'paid' && n.status === 'paid') pin(n); });
  y.bookings.forEach(b => { if (b.status === 'paid') pin(b); });
  y.expenses.forEach(pin);
  y.transfers = (Array.isArray(x.transfers) ? x.transfers : []).map(m => {
    const w = { place: 'tarjeta', cur: 'USD', amount: m.amount * m.rate }, c = { ...w, place: 'efectivo' };
    return { id: m.id, date: m.date, ...(m.dir === 'toCash' ? { a: w, b: c } : { a: c, b: w }) };
  });
  return validate(y) ? y : null;
}
