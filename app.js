import { emptyState, compute, addDays, range, localDate, parseAmount, validate, nightOf, nightCost, cityOn, toUSD, balances, zeroFunds, upgrade, CUR, PLACES } from './engine.js';

// La clave anterior (viaje.v1) no se borra: queda como respaldo de la versión 1.
const KEY = 'viaje.v2', OLD = 'viaje.v1', PREVIEW = typeof sample === 'function';
const CURS = { USD: 'USD', EUR: '€', GBP: '£', CHF: 'CHF' };
const CATS = { comida: 'Comer afuera', super: 'Súper', transporte: 'Transporte', salidas: 'Salidas', entradas: 'Entradas', compras: 'Compras', otros: 'Otros' };
// La clave `tarjeta` viene de la primera versión; se conserva para no migrar datos.
const PAYS = { efectivo: 'Efectivo', tarjeta: 'Billetera virtual' };
const NTYPES = { free: 'Gratis', paid: 'Paga', transit: 'En viaje', tbd: 'Sin definir' };
const STATUS = { pending: 'Falta pagar', paid: 'Ya lo pagué', pre: 'No sale de este presupuesto' };

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nf = d => new Intl.NumberFormat('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
const n0 = x => nf(0).format(Math.round(x) || 0), n2 = x => nf(Number.isInteger(x) ? 0 : 2).format(x);
// Todo se calcula en USD; `disp` es solo la moneda en la que se muestra.
const disp = () => CURS[state.settings.display] ? state.settings.display : 'USD';
const conv = x => x / state.settings.rates[disp()];
const unit = () => CURS[disp()];
const usd = x => `<span class="num">${disp() === 'GBP' ? `£ ${n0(conv(x))}` : `${n0(conv(x))} ${unit()}`}</span>`;
const spentIn = e => e.cur === disp() ? e.amount : conv(e.amount * e.rate);
const picker = sep => `<label class="disp"><span>Ver en</span><select id="disp">${Object.keys(CURS).map(k => `<option value="${k}" ${k === disp() && !(sep && state.settings.split) ? 'selected' : ''}>${k}</option>`).join('')}${sep ? `<option value="sep" ${state.settings.split ? 'selected' : ''}>Cada una</option>` : ''}</select></label>`;
const money = (x, c) => c === 'EUR' ? `${n2(x)} €` : c === 'GBP' ? `£ ${n2(x)}` : `${n2(x)} ${c}`;
const inputNum = x => x ? String(x).replace('.', ',') : '';
const fdate = (d, o) => new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', ...o }).format(new Date(d + 'T00:00:00Z'));
const long = d => { const s = fdate(d, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', ''); return s[0].toUpperCase() + s.slice(1); };
const short = d => fdate(d, { day: 'numeric', month: 'short' });
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

let dirty = false, state, view = 'hoy', payFilter = 'todos', simDate = null, storageError = '', updateReady = null, undo = null, toastTimer;
const today = () => simDate || localDate();

/* ---------- Almacenamiento ---------- */
function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY) || (PREVIEW ? null : localStorage.getItem(OLD)); } catch { storageError = 'Este navegador no deja guardar datos. Lo que cargues se pierde al cerrar.'; }
  if (!raw) return PREVIEW ? sample() : emptyState();
  try { const x = JSON.parse(raw); const y = upgrade(x); if (y) return y; } catch {}
  // Nunca pisar datos ilegibles: se apartan para poder recuperarlos.
  try { localStorage.setItem('viaje.danado.' + Date.now(), raw); } catch {}
  storageError = 'No se pudieron leer los datos guardados. Se apartó una copia; importá tu último respaldo desde Ajustes.';
  return emptyState();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
  catch { storageError = 'No se pudo guardar el último cambio. Exportá una copia desde Ajustes ahora.'; return false; }
}
const commit = () => { save(); render(); };
addEventListener('storage', e => { if (e.key === KEY && e.newValue) { state = load(); render(); } });

function toast(msg, action, fn) {
  clearTimeout(toastTimer); undo = fn || null;
  $('#toast').innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-act="toast">${esc(action)}</button>` : ''}`;
  $('#toast').className = 'on';
  toastTimer = setTimeout(() => $('#toast').className = '', action ? 7000 : 3000);
}

/* ---------- Pantallas ---------- */
const expenseRow = e => `<li><button class="row" data-act="edit-expense" data-id="${esc(e.id)}">
  <span><b>${esc(e.note || CATS[e.cat] || 'Gasto')}</b><small>${esc(e.note ? (CATS[e.cat] || 'Gasto') + ', ' : '')}${esc((PAYS[e.pay] || '').toLowerCase())}</small></span>
  <span class="num">${esc(money(e.amount, e.cur))}${e.cur !== disp() && !(view === 'gastos' && state.settings.split) ? `<small>${money(+spentIn(e).toFixed(2), disp())}</small>` : ''}</span></button></li>`;

function notices(c) {
  const out = [], s = state.settings;
  if (storageError) out.push(`<p class="note bad">${esc(storageError)}</p>`);
  if (updateReady) out.push('<div class="note"><p>Hay una versión nueva de la app. Tus datos no se tocan.</p><button class="btn" data-act="update">Actualizar</button></div>');
  if (c.unconfirmed) out.push(`<div class="note"><p>${c.unconfirmed === 1 ? 'Una noche que ya pasó sigue sin confirmar.' : `${c.unconfirmed} noches que ya pasaron siguen sin confirmar.`} Marcá si las pagaste para que la plata disponible sea exacta.</p><button class="btn" data-go="noches">Revisar noches</button></div>`);
  const first = state.expenses.reduce((a, e) => e.date < a ? e.date : a, '9999-12-31');
  if (!PREVIEW && state.expenses.length && addDays(s.lastExport || first, 7) <= today())
    out.push(`<div class="note"><p>${s.lastExport ? `Tu última copia es del ${short(s.lastExport)}.` : 'Todavía no guardaste ninguna copia.'} Exportá una por si perdés el celular.</p><button class="btn" data-act="export">Exportar copia</button></div>`);
  return out.join('');
}

function potsTable(c) {
  const used = CUR.filter(k => PLACES.some(p => Math.abs(c.pots[p][k]) >= .005)), cols = used.length ? used : ['USD'];
  const cell = x => `<td class="${x < -.005 ? 'bad' : ''}">${n0(x)}</td>`, neg = cols.some(k => PLACES.some(p => c.pots[p][k] < -.5));
  return `<table class="pots"><thead><tr><td></td>${cols.map(k => `<th scope="col">${CURS[k]}</th>`).join('')}</tr></thead><tbody>
    ${PLACES.map(p => `<tr><th scope="row">${PLACE[p]}</th>${cols.map(k => cell(c.pots[p][k])).join('')}</tr>`).join('')}
    <tr class="sum"><th scope="row">Total</th>${cols.map(k => cell(c.pots.tarjeta[k] + c.pots.efectivo[k])).join('')}</tr></tbody></table>
    ${neg ? '<p class="bad" style="margin-top:10px">Hay un saldo negativo. Anotá el cambio de moneda que falte o corregí tus saldos.</p>' : ''}
    <div class="btns"><button class="btn" data-act="transfer">Mover o cambiar</button><button class="btn" data-act="funds">Editar saldos</button></div>`;
}

function viewHoy() {
  const c = compute(state, today()), s = state.settings, t = today();
  if (!s.ready) return `<section class="hero"><p class="big" style="font-size:34px;letter-spacing:-.01em;line-height:1.15">¿Con cuánta plata viajás?</p>
    <p>Podés cambiar todo después en Ajustes.</p>
    <form class="plain" data-form="setup">
      <div class="two"><label>Primer día<input type="date" name="start" value="${s.start}" required></label><label>Último día<input type="date" name="end" value="${s.end}" required></label></div>
      <p>Poné lo que tenés <b>ahora</b>, cada moneda por separado.</p>${fundsFields(state.funds)}
      <label>Colchón en USD<small>Se aparta para imprevistos y no entra en el gasto diario</small><input name="buffer" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      <label>Costo estimado por noche sin definir, en USD<small>Se reserva hasta que marques dónde dormís</small><input name="nightEstimate" inputmode="decimal" autocomplete="off" value="${esc(inputNum(s.nightEstimate))}"></label>
      <p class="err"></p><button class="btn">Calcular mi gasto diario</button>
    </form><p style="margin-top:14px"><button class="btn" type="button" data-act="import">Importar una copia</button></p></section>${notices(c)}`;

  const city = cityOn(state, t), lc = disp() !== 'USD' ? 'USD' : s.lastCur !== 'USD' ? s.lastCur : null;
  const inCur = x => lc ? ` (${money(Math.floor(x / s.rates[lc]), lc)})` : '';
  const over = c.leftToday < -.5, broke = c.perDay < 0;
  let hero;
  if (c.phase === 'after') hero = `<div class="top"><p>El viaje terminó el ${short(s.end)}</p>${picker()}</div><p class="q">${c.freeMoney >= 0 ? 'Te sobraron' : 'Te pasaste por'}</p><p class="big">${n0(Math.abs(conv(c.freeMoney)))}<span>${unit()}</span></p><p>Gastaste ${usd(c.spent)} en el día a día.</p>`;
  else if (broke) hero = `<div class="top"><p>${esc(long(t))}${city ? ', ' + esc(city) : ''}</p>${picker()}</div><p class="q">Para llegar al final te faltan</p><p class="big">${n0(-conv(c.available - c.spentToday))}<span>${unit()}</span></p><p>Lo reservado para noches, pasajes y colchón supera lo que queda. Bajá alguna reserva o usá parte del colchón.</p>`;
  else if (c.phase === 'before') { const d = c.daysTotal, f = Math.round((Date.parse(s.start) - Date.parse(t)) / 864e5);
    hero = `<div class="top"><p>${f === 1 ? 'Falta un día' : `Faltan ${f} días`} para salir</p>${picker()}</div><p class="q">Vas a poder gastar por día</p><p class="big">${n0(Math.floor(conv(c.perDay)))}<span>${unit()}</span></p><p>Durante ${d} días, con noches y pasajes ya apartados${inCur(c.perDay)}.</p>`; }
  else hero = `<div class="top"><p>${esc(long(t))}${city ? ', ' + esc(city) : ''}</p>${picker()}</div>
    <p class="q">${over ? 'Hoy te pasaste por' : 'Te queda para hoy'}</p>
    <p class="big">${n0(over ? Math.ceil(-conv(c.leftToday)) : Math.max(0, Math.floor(conv(c.leftToday))))}<span>${unit()}</span></p>
    <div class="meter"><i style="width:${Math.min(100, c.perDay ? c.spentToday / c.perDay * 100 : 100)}%"></i></div>
    <p>Gastaste ${usd(c.spentToday)} de ${usd(c.perDay)}${inCur(c.perDay)}.${c.daysLeft > 1 ? (c.tomorrow >= 0 ? ` Si frenás acá, mañana tenés ${usd(c.tomorrow)}.` : ' Ya no queda plata para mañana.') : ' Es el último día.'}</p>`;

  const parts = [['Para el día a día', Math.max(0, c.available - c.spentToday), 'var(--accent)'], ['Noches por pagar', c.lodgingPending, 'var(--deep)'], ['Pasajes y reservas por pagar', c.bookPending, 'var(--mid)'], ['Colchón', s.buffer, 'var(--line)']];
  const sum = parts.reduce((a, p) => a + p[1], 0) || 1;
  const list = state.expenses.filter(e => e.date === t).reverse();
  return `<section class="hero${over ? ' over' : ''}">${hero}</section>${notices(c)}
    <h2>${c.phase === 'after' ? 'Plata que quedó' : 'Plata que tenés'}</h2><p class="total ${c.cash < 0 ? 'bad' : ''}">${usd(c.cash)}</p>
    ${c.phase === 'during' && Math.abs(c.pace) >= 1 ? `<p class="soft">${c.pace > 0 ? `Venís gastando ${usd(c.pace)} menos de lo planeado.` : `Venís gastando ${usd(-c.pace)} más de lo planeado.`}</p>` : ''}
    ${potsTable(c)}
    <h2>Para qué está</h2><div class="stack" aria-hidden="true">${parts.filter(p => p[1] > 0).map(p => `<i style="flex:${p[1] / sum};background:${p[2]}"></i>`).join('')}</div>
    <ul>${parts.map(p => `<li class="row"><span class="key" style="--k:${p[2]}">${p[0]}</span>${usd(p[1])}</li>`).join('')}</ul>
    ${c.phase === 'during' ? `<h2>Gastos de hoy</h2>${list.length ? `<ul>${list.map(expenseRow).join('')}</ul>` : '<p class="soft">Todavía no cargaste nada. Tocá el + para anotar el primero.</p>'}` : ''}`;
}

const transferRow = m => `<li><button class="row" data-act="transfer" data-id="${esc(m.id)}"><span><b>${m.a.cur !== m.b.cur ? 'Cambio de moneda' : m.b.place === 'efectivo' ? 'Saqué efectivo' : 'Cargué la billetera'}</b><small>${PLACE[m.a.place]}${m.a.place === m.b.place ? '' : ' a ' + PLACE[m.b.place].toLowerCase()}</small></span><span class="num soft">−${esc(money(+m.a.amount.toFixed(2), m.a.cur))}<small>+${esc(money(+m.b.amount.toFixed(2), m.b.cur))}</small></span></button></li>`;
const sumOf = (l, f) => +l.reduce((a, e) => a + f(e), 0).toFixed(2);
const daySum = l => !l.length ? '' : state.settings.split
  ? CUR.filter(k => l.some(e => e.cur === k)).map(k => `<span>${money(sumOf(l.filter(e => e.cur === k), e => e.amount), k)}</span>`).join('') : money(sumOf(l, spentIn), disp());
function viewGastos() {
  const days = {}, moves = {}, shows = e => payFilter === 'todos' || e.pay === payFilter;
  for (const e of state.expenses) if (shows(e)) (days[e.date] ??= []).push(e);
  for (const m of state.transfers) { days[m.date] ??= []; (moves[m.date] ??= []).push(m); }
  const keys = Object.keys(days).sort().reverse(), any = state.expenses.length || state.transfers.length;
  return `<div class="top"><h1>Gastos</h1>${any ? picker(true) : ''}</div>${any ? chips('payFilter', { todos: 'Todos', efectivo: 'Efectivo', tarjeta: 'Billetera' }, payFilter) : ''}${keys.length ? keys.map(d => `<h2 style="display:flex;justify-content:space-between;gap:12px"><span>${esc(long(d))}</span><span class="num daysum">${daySum(days[d])}</span></h2><ul>${days[d].slice().reverse().map(expenseRow).join('')}${(moves[d] || []).map(transferRow).join('')}</ul>`).join('')
    : any ? '<p class="soft" style="margin-top:20px">No hay gastos con este medio de pago.</p>' : '<p>Acá vas a ver todo lo que gastes, día por día.</p><div class="btns"><button class="btn main" data-act="new-expense">Cargar gasto</button></div>'}`;
}

const sameNight = (a, b) => ['type', 'city', 'amount', 'cur', 'status', 'rate', 'pay', 'from', 'debit'].every(k => (a[k] ?? '') === (b[k] ?? ''));
function viewNoches() {
  const s = state.settings, c = compute(state, today()), nights = range(s.start, addDays(s.end, -1));
  const lead = (new Date(s.start + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const cells = nights.map((d, i) => { const n = nightOf(state, d);
    const sub = { free: 'gratis', transit: 'viaje', tbd: '?', paid: n0(conv(toUSD(n, s.rates))) }[n.type];
    const day = +d.slice(8), m = i === 0 || day === 1 ? ' ' + fdate(d, { month: 'short' }) : '';
    return `<button class="${n.type}${d === today() ? ' now' : ''}" data-act="night" data-d="${d}" aria-label="${esc(long(d))}: ${NTYPES[n.type]}${n.city ? ', ' + esc(n.city) : ''}">${day}${m ? `<small>${esc(m.trim())}</small>` : ''}<small>${sub}</small></button>`; });
  const blocks = [];
  for (const d of nights) { const n = nightOf(state, d), b = blocks.at(-1); if (b && sameNight(b.n, n)) { b.to = d; b.k++; } else blocks.push({ from: d, to: d, k: 1, n }); }
  const colors = { paid: 'var(--mid)', free: 'var(--tile)', transit: 'var(--accent)' };
  return `<div class="top"><h1>Noches</h1>${picker()}</div>
    <div class="cal">${['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'].map(x => `<span>${x}</span>`).join('')}${'<i></i>'.repeat(lead)}${cells.join('')}</div>
    <ul class="legend">${['free', 'paid', 'transit'].map(k => `<li class="key" style="--k:${colors[k]}">${NTYPES[k]}: ${c.count[k]}</li>`).join('')}<li>? Sin definir: ${c.count.tbd}</li></ul>
    ${c.count.tbd ? `<p class="soft" style="margin-top:10px">Las noches sin definir reservan ${usd(s.nightEstimate)} cada una.</p>` : ''}
    <h2>Estadías</h2><ul>${blocks.map(b => `<li><button class="row" data-act="night" data-d="${b.from}" data-to="${b.to}"><span><b>${esc(b.n.city || NTYPES[b.n.type])}</b><small>${plural(b.k, 'noche', 'noches')} desde el ${short(b.from)}${b.n.city ? ', ' + NTYPES[b.n.type].toLowerCase() : ''}</small></span><span class="num">${b.n.type === 'paid' ? `${esc(money(b.n.amount, b.n.cur))} por noche<small>${STATUS[b.n.status]}</small>` : b.n.type === 'tbd' ? `<small>${usd(b.k * nightCost(state, b.n))} estimados</small>` : ''}</span></button></li>`).join('')}</ul>
    <h2>Pasajes y reservas</h2>
    <p class="soft">Trenes, vuelos y entradas caras. Se apartan enteros, así un gasto grande no te arruina el día.</p>
    <ul>${state.bookings.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(b => `<li><button class="row" data-act="booking" data-id="${esc(b.id)}"><span><b>${esc(b.name)}</b><small>${short(b.date)}</small></span><span class="num">${esc(money(b.amount, b.cur))}<small>${STATUS[b.status]}</small></span></button></li>`).join('')}</ul>
    <div class="btns"><button class="btn main" data-act="booking">Agregar pasaje o reserva</button></div>`;
}

function viewAjustes() {
  const s = state.settings;
  return `<h1>Ajustes</h1><p style="margin-bottom:26px"><button class="btn main" data-act="funds">Editar mis saldos</button></p><form class="plain" data-form="settings">
    <div class="two"><label>Colchón, en USD<input name="buffer" inputmode="decimal" autocomplete="off" value="${esc(inputNum(s.buffer))}"></label>
    <label>Noche sin definir<input name="nightEstimate" inputmode="decimal" autocomplete="off" value="${esc(inputNum(s.nightEstimate))}"></label></div>
    <div class="two"><label>Primer día<input type="date" name="start" value="${s.start}" required></label><label>Último día<input type="date" name="end" value="${s.end}" required></label></div>
    <fieldset><legend>Cuántos USD vale cada moneda, para sumar todo</legend><div class="two" style="grid-template-columns:repeat(3,minmax(0,1fr))">${['EUR', 'GBP', 'CHF'].map(k => `<label>${k}<input name="r${k}" inputmode="decimal" autocomplete="off" value="${esc(inputNum(s.rates[k]))}"></label>`).join('')}</div>
    <p class="soft" style="margin-top:8px">${s.ratesManual ? 'Las cargaste vos' : `Banco Central Europeo, ${short(s.ratesDate)}`}. Tu tarjeta puede cobrar otra. Los gastos ya cargados no cambian.</p></fieldset>
    <p class="err"></p><div class="btns" style="margin:0"><button class="btn main">Guardar ajustes</button>${PREVIEW ? '' : '<button class="btn" type="button" data-act="rates">Actualizar cotización</button>'}</div></form>
    <h2>Copia de seguridad</h2>
    ${PREVIEW ? '<p class="soft">Disponible en la app instalada.</p>' : `<p class="soft">Tus datos están solo en este celular. ${s.lastExport ? `Última copia: ${short(s.lastExport)}.` : 'Todavía no exportaste ninguna copia.'} Guardala en Drive o mandátela por mail.</p>
    <div class="btns"><button class="btn main" data-act="export">Exportar copia</button><button class="btn" data-act="import">Importar copia</button></div>`}
    <h2>Empezar de cero</h2><div class="btns" style="margin:0"><button class="btn del" data-act="reset">Borrar todo</button></div>`;
}

function render() {
  dirty = false;
  const html = { hoy: viewHoy, gastos: viewGastos, noches: viewNoches, ajustes: viewAjustes }[view]();
  $('#view').innerHTML = (PREVIEW ? `<div class="preview">Versión de prueba con datos inventados.<label>Simular el día <input type="date" id="sim" value="${today()}"></label></div>` : '') + html;
  document.querySelectorAll('nav [data-go]').forEach(b => b.dataset.go === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}

/* ---------- Formularios ---------- */
const chips = (name, opts, val) => `<div class="chips">${Object.entries(opts).map(([k, v]) => `<label><input type="radio" name="${name}" value="${k}" ${k === val ? 'checked' : ''}><span>${v}</span></label>`).join('')}</div>`;
function sheet(title, form, body, data = {}) {
  const d = $('#sheet'); d.className = '';
  d.innerHTML = `<form data-form="${form}" novalidate ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}><div class="bar"><button class="btn" type="button" data-act="close">Cancelar</button><h2 id="sheet-title">${title}</h2><button class="btn main">Guardar</button></div><div class="body"><p class="err" role="alert"></p>${body}</div></form>`;
  d.showModal(); d.scrollTop = 0;
}
function ask(title, text, yes, fn) {
  const d = $('#sheet'); if (d.open) d.close(); d.className = 'small';
  d.innerHTML = `<h2 id="sheet-title">${title}</h2><p>${text}</p><div class="btns"><button class="btn del" id="yes">${yes}</button><button class="btn" data-act="close">Cancelar</button></div>`;
  $('#yes').onclick = () => { d.close(); fn(); }; d.showModal();
}
const amountField = v => `<div class="money"><label>Monto<input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(inputNum(v))}"></label></div>`;

function openExpense(id) {
  const s = state.settings, e = state.expenses.find(x => x.id === id) || { cur: s.lastCur, pay: s.lastPay, cat: s.lastCat, date: today() };
  sheet(id ? 'Editar gasto' : 'Nuevo gasto', 'expense', `${amountField(e.amount)}
    <fieldset><legend>Moneda</legend>${chips('cur', CURS, e.cur)}</fieldset>
    <fieldset><legend>Categoría</legend>${chips('cat', CATS, e.cat)}</fieldset>
    ${payFields(e, 'Medio de pago')}
    <div class="two"><label>Fecha<input type="date" name="date" value="${e.date}"></label><label>Nota<input name="note" maxlength="80" autocomplete="off" placeholder="Opcional" value="${esc(e.note)}"></label></div>
    ${id ? `<button class="btn del" type="button" data-act="del-expense" data-id="${esc(id)}">Borrar gasto</button>` : ''}`, { id: id || '' });
  syncSource(); if (!id) $('#sheet [name=amount]').focus();
}
function openNight(d, to) {
  const n = nightOf(state, d), last = addDays(state.settings.end, -1), lim = `min="${state.settings.start}" max="${last}"`;
  sheet('Dónde dormís', 'night', `<div class="two"><label>Primera noche<input type="date" name="since" ${lim} value="${d}"></label><label>Última noche<input type="date" name="to" ${lim} value="${to || d}"></label></div>
    <fieldset><legend>Hospedaje</legend>${chips('type', { free: 'Gratis', paid: 'Pago', transit: 'En viaje', tbd: 'Sin definir' }, n.type === 'tbd' ? 'free' : n.type)}</fieldset>
    <label>Ciudad<input name="city" maxlength="40" autocomplete="off" value="${esc(n.city)}"></label>
    <div id="pay" style="display:grid;gap:20px">${amountField(n.amount).replace('Monto', 'Precio por noche')}<fieldset><legend>Moneda</legend>${chips('cur', CURS, n.cur || 'EUR')}</fieldset><fieldset><legend>Estado</legend>${chips('status', STATUS, n.status || 'pending')}</fieldset>${payFields(n, 'Con qué lo pagaste')}</div>`);
  togglePay();
}
const PLACE = { tarjeta: 'Billetera virtual', efectivo: 'Efectivo' };
const side = (k, m) => `<fieldset><legend>${k === 'a' ? 'Sale de' : 'Entra en'}</legend>${chips(k + 'place', PLACE, m.place)}${chips(k + 'cur', CURS, m.cur)}</fieldset>`;
function openTransfer(id) {
  const m = state.transfers.find(x => x.id === id) || { a: { place: 'tarjeta', cur: 'USD' }, b: { place: 'efectivo', cur: 'EUR' }, date: today() };
  sheet(id ? 'Editar movimiento' : 'Mover o cambiar', 'transfer', `${side('a', m.a)}
    ${amountField(m.a.amount).replace('Monto', 'Cuánto salió')}${side('b', m.b)}
    <label>Cuánto entró<small>Lo que recibiste de verdad, así queda tu cotización</small><input name="got" inputmode="decimal" autocomplete="off" value="${esc(inputNum(m.b.amount))}"></label>
    ${id ? '' : '<label>Comisión<small>En la moneda que salió. Se anota como gasto</small><input name="fee" inputmode="decimal" autocomplete="off" placeholder="Opcional"></label>'}
    <label>Fecha<input type="date" name="date" value="${m.date}"></label>
    ${id ? `<button class="btn del" type="button" data-act="del-transfer" data-id="${esc(id)}">Borrar movimiento</button>` : ''}`, { id: id || '' });
  syncGot();
}
const checked = n => $(`#sheet [name=${n}]:checked`)?.value;
function syncGot() { // Misma moneda: entra lo mismo que sale. Distinta: se sugiere según la cotización de referencia.
  const g = $('#sheet [name=got]'); if (!g) return;
  const x = parseAmount($('#sheet [name=amount]').value), r = state.settings.rates;
  g.placeholder = x > 0 ? (checked('acur') === checked('bcur') ? n2(x) : 'Aprox. ' + n2(+(x * r[checked('acur')] / r[checked('bcur')]).toFixed(2))) : '';
}
const fundsFields = b => PLACES.map(p => `<fieldset><legend>${PLACE[p]}</legend><div class="two" style="margin-top:8px">${CUR.map(k => `<label>${k}<input name="f_${p}_${k}" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(inputNum(+b[p][k].toFixed(2)))}"></label>`).join('')}</div></fieldset>`).join('');
// Lee los saldos del formulario; devuelve el nombre del campo si alguno no es un número. Se admite negativo (descubierto).
function readFunds(v) {
  const o = zeroFunds();
  for (const p of PLACES) for (const k of CUR) { const n = `f_${p}_${k}`, t = v[n].trim(), neg = /^[-−]/.test(t), x = t ? parseAmount(t.replace(/^[-−]/, '')) : 0; if (Number.isNaN(x)) return n; o[p][k] = neg ? -x : x; }
  return o;
}
function openFunds() {
  sheet('Mis saldos', 'funds', `<p>Poné lo que tenés <b>ahora</b> en cada lugar y moneda. Usalo para empezar, para sumar plata o si algo no coincide.</p><p class="soft">Si te falta cargar algún gasto, cargalo antes.</p>${fundsFields(balances(state))}`);
}

/* Con qué se pagó: lugar, saldo del que sale y, si es otra moneda, cuánto descontaron. */
let source = null; // {from, old}: `from` queda fijo cuando la persona lo elige
function payFields(o, title) {
  source = { from: o.id || o.status === 'paid' ? o.from || o.cur : null, old: o };
  return `<div id="paid-with" style="display:grid;gap:20px"><fieldset><legend>${title}</legend>${chips('pay', PAYS, o.pay || 'tarjeta')}</fieldset>
    <fieldset id="from"></fieldset><label id="debit"><span></span><small>Miralo en tu billetera. Si lo dejás vacío, se estima</small><input name="debit" inputmode="decimal" autocomplete="off" value="${o.debit && !o.auto ? esc(inputNum(+o.debit.toFixed(2))) : ''}"></label></div>`;
}
function estimate(amt, cur, from) {
  const o = source?.old, r = state.settings.rates;
  return o?.debit && o.cur === cur && o.from === from && o.amount ? amt * o.debit / o.amount : amt * r[cur] / r[from];
}
function syncSource() {
  const box = $('#from'); if (!box) return;
  const pay = checked('pay'), cur = checked('cur'), r = state.settings.rates, pot = balances(state)[pay];
  const has = CUR.filter(k => pot[k] > .005);
  const from = source.from || (pot[cur] > .005 || !has.length ? cur : has.reduce((a, k) => pot[k] * r[k] > pot[a] * r[a] ? k : a));
  const opts = CUR.filter(k => k === cur || k === from || has.includes(k));
  box.innerHTML = `<legend>Sale de tu saldo en</legend>${chips('from', Object.fromEntries(opts.map(k => [k, `${CURS[k]}<small>${n0(pot[k])}</small>`])), from)}`;
  box.hidden = opts.length < 2; syncDebit();
}
function syncDebit() {
  const l = $('#debit'); if (!l) return;
  const cur = checked('cur'), from = checked('from'), x = parseAmount($('#sheet [name=amount]').value);
  l.hidden = from === cur; l.querySelector('span').textContent = `Cuánto te descontaron, en ${from}`;
  l.querySelector('input').placeholder = x > 0 ? 'Aprox. ' + n2(+estimate(x, cur, from).toFixed(2)) : '';
}
// Devuelve {pay, from?, debit?, auto?, rate}, o null si lo descontado no es un número. `rate` sale de lo que se pagó de verdad.
function paidFrom(v, amt, old) {
  const r = state.settings.rates, from = v.from || v.cur;
  if (from === v.cur) return { pay: v.pay, rate: old?.cur === v.cur && old.rate && !old.debit ? old.rate : r[v.cur] };
  const auto = !v.debit.trim(), debit = auto ? estimate(amt, v.cur, from) : parseAmount(v.debit);
  if (!(debit > 0)) return null;
  const same = old?.debit && old.cur === v.cur && old.from === from && auto;
  return { pay: v.pay, from, debit, ...(auto ? { auto } : {}), rate: same && old.rate ? old.rate : debit * r[from] / amt };
}
const togglePay = () => {
  const w = $('#paid-with'); if (w) if ($('#sheet [name=status]')) w.style.display = checked('status') === 'paid' ? 'grid' : 'none'; syncSource();
  const p = $('#pay'); if (p) p.style.display = $('#sheet [name=type]:checked')?.value === 'paid' ? 'grid' : 'none'; };
function openBooking(id) {
  const b = state.bookings.find(x => x.id === id) || { cur: 'EUR', status: 'pending', date: today() < state.settings.start ? state.settings.start : today() };
  sheet(id ? 'Editar reserva' : 'Nueva reserva', 'booking', `<label>Qué es<input name="name" maxlength="60" autocomplete="off" placeholder="Tren, vuelo, excursión" value="${esc(b.name)}"></label>${amountField(b.amount)}
    <fieldset><legend>Moneda</legend>${chips('cur', CURS, b.cur)}</fieldset><fieldset><legend>Estado</legend>${chips('status', STATUS, b.status)}</fieldset>${payFields(b, 'Con qué lo pagaste')}
    <label>Fecha<input type="date" name="date" value="${b.date}"></label>
    ${id ? `<button class="btn del" type="button" data-act="del-booking" data-id="${esc(id)}">Borrar reserva</button>` : ''}`, { id: id || '' });
  togglePay();
}
document.addEventListener('submit', ev => {
  const f = ev.target.closest('[data-form]'); if (!f) return; ev.preventDefault();
  const v = Object.fromEntries(new FormData(f)), kind = f.dataset.form, s = state.settings;
  const fail = (msg, name) => { f.querySelector('.err').textContent = msg; const i = name && f.elements[name]; if (i?.focus) { i.setAttribute('aria-invalid', 'true'); i.focus(); } };
  f.querySelectorAll('[aria-invalid]').forEach(i => i.removeAttribute('aria-invalid'));
  const amt = v.amount !== undefined ? parseAmount(v.amount) : 0;

  if (kind === 'expense') {
    if (!(amt > 0)) return fail('Escribí un monto mayor que cero.', 'amount');
    if (!v.date) return fail('Elegí una fecha.', 'date');
    const old = state.expenses.find(x => x.id === f.dataset.id);
    const w = paidFrom(v, amt, old); if (!w) return fail('Escribí un monto válido o dejalo vacío.', 'debit');
    const e = { id: old?.id || uid(), date: v.date, amount: amt, cur: v.cur, cat: v.cat, note: v.note.trim(), ...(old?.owed ? { owed: old.owed, settled: old.settled } : {}), ...w };
    if (old) state.expenses[state.expenses.indexOf(old)] = e; else { state.expenses.push(e); Object.assign(s, { lastCur: v.cur, lastPay: v.pay, lastCat: v.cat }); }
    $('#sheet').close(); commit(); toast(`Gasto guardado: ${money(amt, v.cur)}`);
  } else if (kind === 'night') {
    const last = addDays(s.end, -1);
    if (!v.since || !v.to || v.since > v.to) return fail('La última noche tiene que ser igual o posterior a la primera.', 'to');
    if (v.since < s.start || v.to > last) return fail(`Elegí noches entre el ${short(s.start)} y el ${short(last)}.`, 'since');
    if (v.type === 'paid' && !(amt > 0)) return fail('Escribí el precio por noche.', 'amount');
    const pays = v.type === 'paid' && v.status === 'paid', w = pays ? paidFrom(v, amt, source.old) : {};
    if (!w) return fail('Escribí un monto válido o dejalo vacío.', 'debit');
    for (const d of range(v.since, v.to)) {
      const n = { type: v.type, city: v.city.trim() };
      state.nights[d] = v.type === 'paid' ? { ...n, amount: amt, cur: v.cur, status: v.status, ...w } : n;
    }
    $('#sheet').close(); commit(); toast('Noches guardadas');
  } else if (kind === 'booking') {
    if (!v.name.trim()) return fail('Escribí qué es.', 'name');
    if (!(amt > 0)) return fail('Escribí un monto mayor que cero.', 'amount');
    if (!v.date) return fail('Elegí una fecha.', 'date');
    const old = state.bookings.find(x => x.id === f.dataset.id), w = v.status === 'paid' ? paidFrom(v, amt, old) : {};
    if (!w) return fail('Escribí un monto válido o dejalo vacío.', 'debit');
    const b = { id: old?.id || uid(), name: v.name.trim(), date: v.date, amount: amt, cur: v.cur, status: v.status, ...w };
    if (old) state.bookings[state.bookings.indexOf(old)] = b; else state.bookings.push(b);
    $('#sheet').close(); commit(); toast('Reserva guardada');
  } else if (kind === 'transfer') {
    const fee = v.fee?.trim() ? parseAmount(v.fee) : 0, est = v.acur === v.bcur ? amt : amt * s.rates[v.acur] / s.rates[v.bcur], got = v.got.trim() ? parseAmount(v.got) : est;
    if (v.aplace === v.bplace && v.acur === v.bcur) return fail('Elegí un destino distinto del origen.');
    if (!(amt > 0)) return fail('Escribí cuánto salió.', 'amount');
    if (!(got > 0)) return fail('Escribí un número válido.', 'got');
    if (Number.isNaN(fee)) return fail('Escribí un número válido o dejá la comisión vacía.', 'fee');
    if (!v.date) return fail('Elegí una fecha.', 'date');
    const old = state.transfers.find(x => x.id === f.dataset.id);
    const m = { id: old?.id || uid(), date: v.date, a: { place: v.aplace, cur: v.acur, amount: amt }, b: { place: v.bplace, cur: v.bcur, amount: got } };
    if (old) state.transfers[state.transfers.indexOf(old)] = m; else state.transfers.push(m);
    if (fee > 0) state.expenses.push({ id: uid(), date: v.date, amount: fee, cur: v.acur, rate: s.rates[v.acur], cat: 'otros', pay: v.aplace, note: 'Comisión' });
    $('#sheet').close(); commit(); toast('Movimiento guardado');
  } else if (kind === 'funds') {
    const want = readFunds(v); if (typeof want === 'string') return fail('Escribí un número válido.', want);
    const now = balances(state);
    for (const p of PLACES) for (const k of CUR) if (want[p][k] !== +now[p][k].toFixed(2)) state.funds[p][k] += want[p][k] - now[p][k];
    $('#sheet').close(); commit(); toast('Saldos actualizados');
  } else {
    const o = { buffer: v.buffer.trim() ? parseAmount(v.buffer) : 0, nightEstimate: v.nightEstimate.trim() ? parseAmount(v.nightEstimate) : 0 };
    for (const k of ['buffer', 'nightEstimate']) if (Number.isNaN(o[k])) return fail('Escribí un número válido.', k);
    if (!v.start || !v.end || v.start >= v.end) return fail('El último día tiene que ser posterior al primero.', 'end');
    if (addDays(v.start, 366) < v.end) return fail('El viaje puede durar hasta un año.', 'end');
    Object.assign(o, { start: v.start, end: v.end });
    if (kind === 'settings') {
      const rates = { USD: 1 };
      for (const k of ['EUR', 'GBP', 'CHF']) { rates[k] = Number(v['r' + k].trim().replace(',', '.')); if (!(rates[k] > 0 && rates[k] < 1e4)) return fail('Escribí una cotización mayor que cero.', 'r' + k); }
      if (['EUR', 'GBP', 'CHF'].some(k => rates[k] !== s.rates[k])) s.ratesManual = true;
      Object.assign(o, { rates });
    }
    if (kind === 'setup') {
      const w = readFunds(v); if (typeof w === 'string') return fail('Escribí un número válido.', w);
      if (!PLACES.some(p => CUR.some(k => w[p][k] > 0))) return fail('Escribí cuánta plata tenés en al menos una moneda.', 'f_tarjeta_USD');
      const now = balances(state); for (const p of PLACES) for (const k of CUR) state.funds[p][k] += w[p][k] - now[p][k];
      s.ready = true;
    }
    Object.assign(s, o); if (kind === 'setup') navigator.storage?.persist?.().catch(() => {});
    commit(); toast(kind === 'setup' ? 'Listo. Ahora marcá dónde dormís en Noches.' : 'Ajustes guardados'); scrollTo(0, 0);
  }
});

document.addEventListener('input', ev => { if (ev.target.closest('main form')) dirty = true; if (ev.target.name === 'amount') { syncDebit(); syncGot(); } });

/* ---------- Copias y cotización ---------- */
async function exportCopy() {
  const copy = structuredClone(state); copy.settings.lastExport = localDate();
  const text = JSON.stringify(copy, null, 1), name = `viaje-${localDate()}`;
  const file = [['.json', 'application/json'], ['.txt', 'text/plain']].map(([x, type]) => new File([text], name + x, { type }))
    .find(f => navigator.canShare?.({ files: [f] }));
  try {
    if (file && matchMedia('(pointer:coarse)').matches) await navigator.share({ files: [file] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  } catch (e) { if (e.name !== 'AbortError') toast('No se pudo exportar. Probá de nuevo.'); return; }
  state.settings.lastExport = localDate(); commit(); toast('Copia exportada');
}
$('#file').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  let x; try { x = upgrade(JSON.parse(await f.text())); } catch {}
  if (!x) return toast('Ese archivo no es una copia de esta app.');
  const go = () => { const prev = state; state = x; storageError = ''; view = 'hoy'; commit(); toast('Copia importada', 'Deshacer', () => { state = prev; commit(); }); };
  if (!state.settings.ready && !state.expenses.length) return go();
  ask('¿Reemplazar los datos?', `La copia tiene ${plural(x.expenses.length, 'gasto', 'gastos')}. Reemplaza los ${state.expenses.length} que hay ahora en el celular.`, 'Reemplazar', go);
});
async function fetchRates(manual) {
  if (PREVIEW || (!manual && (state.settings.ratesManual || state.settings.ratesChecked === localDate()))) return;
  try {
    const r = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,GBP,CHF', { signal: AbortSignal.timeout(8000) });
    const j = await r.json(), rates = { USD: 1 };
    for (const k of ['EUR', 'GBP', 'CHF']) { rates[k] = +(1 / j.rates[k]).toFixed(4); if (!(rates[k] > .2 && rates[k] < 5)) throw 0; }
    if (!/^\d{4}-\d\d-\d\d$/.test(j.date)) throw 0;
    Object.assign(state.settings, { rates, ratesDate: j.date, ratesManual: false, ratesChecked: localDate() }); save();
    if (manual || (view !== 'ajustes' && !document.activeElement?.closest('form'))) render();
    if (manual) toast('Cotización actualizada');
  } catch { if (manual) toast('Sin conexión con el servicio. Se mantiene la cotización guardada.'); }
}

/* ---------- Acciones ---------- */
const go = v => { view = v; render(); scrollTo(0, 0); };
function remove(list, id, msg) {
  const i = state[list].findIndex(x => x.id === id), item = state[list][i]; if (i < 0) return;
  state[list].splice(i, 1); $('#sheet').close(); commit();
  toast(msg, 'Deshacer', () => { state[list].splice(i, 0, item); commit(); });
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-go],[data-act]'); if (!b) return;
  if (b.dataset.go) return go(b.dataset.go);
  const { act, id, d, to } = b.dataset;
  ({
    'new-expense': () => openExpense(), 'edit-expense': () => openExpense(id), 'del-expense': () => remove('expenses', id, 'Gasto borrado'),
    night: () => openNight(d, to), booking: () => openBooking(id), 'del-booking': () => remove('bookings', id, 'Reserva borrada'),
    transfer: () => openTransfer(id), funds: openFunds, 'del-transfer': () => remove('transfers', id, 'Movimiento borrado'),
    close: () => $('#sheet').close(), export: exportCopy, import: () => $('#file').click(), rates: () => fetchRates(true),
    toast: () => { $('#toast').className = ''; undo?.(); undo = null; },
    update: () => updateReady?.postMessage('skip'),
    reset: () => ask('¿Borrar todo?', 'Se borran presupuesto, noches, reservas y gastos de este celular.', 'Borrar todo', () => { const prev = state; state = emptyState(); view = 'hoy'; commit(); toast('Datos borrados', 'Deshacer', () => { state = prev; commit(); }); }),
  })[act]?.();
});
document.addEventListener('change', ev => {
  if (ev.target.id === 'disp') { const x = ev.target.value; if (x === 'sep') state.settings.split = true; else { state.settings.display = x; if (view === 'gastos') state.settings.split = false; } commit(); $('#disp')?.focus({ preventScroll: true }); }
  if (ev.target.name === 'payFilter') { payFilter = ev.target.value; render(); $('[name=payFilter]:checked')?.focus({ preventScroll: true }); }
  if (['type', 'status'].includes(ev.target.name)) togglePay();
  if (['pay', 'cur'].includes(ev.target.name) && source) { source.from = null; syncSource(); }
  if (ev.target.name === 'from') { source.from = ev.target.value; syncDebit(); }
  if (['acur', 'bcur'].includes(ev.target.name)) syncGot();
  if (ev.target.name === 'since') { const t = $('#sheet [name=to]'); if (t.value < ev.target.value) t.value = ev.target.value; }
  if (ev.target.id === 'sim' && ev.target.value) { simDate = ev.target.value; render(); }
});
/* ---------- Deslizar entre pantallas ---------- */
const ORDER = ['hoy', 'gastos', 'noches', 'ajustes'];
{
  const main = $('#view'), calm = matchMedia('(prefers-reduced-motion:reduce)');
  let g = null, busy = false; // g: gesto en curso {x, y, t, dx, on}
  const put = x => main.style.transform = x ? `translateX(${x}px)` : '';
  const slide = (a, b, ms, easing) => calm.matches ? Promise.resolve()
    : main.animate([{ transform: `translateX(${a}px)` }, { transform: `translateX(${b}px)` }], { duration: ms, easing }).finished.catch(() => {});
  const back = async dx => { busy = true; put(0); await slide(dx, 0, 160, 'ease-out'); busy = false; };
  main.addEventListener('touchstart', e => {
    const t = e.touches[0];
    // Los bordes quedan para el gesto "atrás" del sistema; los campos, para mover el cursor.
    g = busy || e.touches.length > 1 || t.clientX < 24 || t.clientX > innerWidth - 24 || e.target.closest('input,select') ? null
      : { x: t.clientX, y: t.clientY, t: e.timeStamp, dx: 0, on: false };
  }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (!g) return;
    if (e.touches.length > 1) { if (g.on) back(g.dx); g = null; return; }
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { g = null; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      g.on = true;
    }
    if (e.cancelable) e.preventDefault();
    g.dx = ORDER[ORDER.indexOf(view) + (dx < 0 ? 1 : -1)] ? dx : dx / 4; // en los extremos ofrece resistencia
    put(g.dx);
  }, { passive: false });
  main.addEventListener('touchend', async e => {
    const s = g; g = null; if (!s?.on) return;
    const to = ORDER[ORDER.indexOf(view) + (s.dx < 0 ? 1 : -1)], fast = Math.abs(s.dx) / (e.timeStamp - s.t) > .4;
    if (!to || !(Math.abs(s.dx) > innerWidth * .28 || (fast && Math.abs(s.dx) > 40))) return back(s.dx);
    if (dirty) { back(s.dx); return toast('Guardá los cambios antes de pasar de pantalla.'); }
    busy = true; const w = Math.sign(s.dx) * innerWidth;
    await slide(s.dx, w, 110, 'ease-in'); put(0); go(to); await slide(-w * .6, 0, 170, 'ease-out'); busy = false;
  });
  main.addEventListener('touchcancel', () => { if (g?.on) back(g.dx); g = null; });
}

// Al volver a la app puede haber cambiado el día.
let shown = today();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (today() !== shown) { shown = today(); if (view !== 'ajustes') render(); } fetchRates(); } });

if (PREVIEW) simDate = SAMPLE_DAY;
state = load(); render(); fetchRates();
if (!PREVIEW && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => {
    const check = w => { if (w && navigator.serviceWorker.controller) { updateReady = w; if (view === 'hoy' && !$('#sheet').open) render(); } };
    check(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => w.state === 'installed' && check(w)); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
}
