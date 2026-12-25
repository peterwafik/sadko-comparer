/* ============================================================================
   SADKO full report: one period (week, month, quarter or year) of sales,
   marketing, visitors, products, operations and website support.

   Pure: compare-server.mjs reportData() reads the stores, this turns the rows
   into the numbers the page shows (assets/js/admin/pages-report.js). No
   customer name, phone, e-mail or address leaves slimOrder(), and tickets
   carry no reporter, so the report can be handed over as it is.

   · Periods follow Egypt's calendar and clock; a week runs Saturday to Friday.
   · A period still running is compared with the same number of days of the one
     before it.
   · A number is compared only if it was already being recorded for the whole
     earlier period: otherwise the launch of a counter would look like growth.
   ========================================================================== */
import { productInsights, outOf, cleanName } from './insights.mjs';

export const KINDS = ['week', 'month', 'quarter', 'year'];
const DAY = 86400000;
const PARTS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const cairo = t => Object.fromEntries(PARTS.formatToParts(new Date(t)).map(x => [x.type, +x.value]));
/* the moment a day begins in Cairo (month may run past 0..11). When clocks go
   forward at midnight the day begins at 01:00. */
export function cairoDay(y, m, d) {
  const want = Date.UTC(y, m, d);
  for (const h of [3, 2]) { const t = want - h * 3600000, c = cairo(t); if (Date.UTC(c.year, c.month - 1, c.day) === want) return t; }
  return want - 2 * 3600000;
}
const dayKey = t => { const c = cairo(t); return c.year + '-' + String(c.month).padStart(2, '0') + '-' + String(c.day).padStart(2, '0'); };

/* back = 0 is the period running now, 1 the last finished one, and so on */
export function periodOf(kind, back, now = Date.now()) {
  const k = KINDS.includes(kind) ? kind : 'month', b = Math.min(520, Math.max(0, Math.round(Number(back)) || 0)), c = cairo(now), y = c.year, m = c.month - 1;
  const starts = n => {
    if (k === 'week') { const sat = (new Date(Date.UTC(y, m, c.day)).getUTCDay() + 1) % 7; return cairoDay(y, m, c.day - sat - 7 * n); }
    if (k === 'month') return cairoDay(y, m - n, 1);
    if (k === 'quarter') return cairoDay(y, Math.floor(m / 3) * 3 - 3 * n, 1);
    return cairoDay(y - n, 0, 1);
  };
  const from = starts(b), end = starts(b - 1), running = end > now, to = running ? now : end, prevFrom = starts(b + 1);
  return { kind: k, back: b, from, to, end, running, prevFrom, prevTo: running ? Math.min(from, prevFrom + (to - from)) : from, first: dayKey(from), last: dayKey(end - 1), days: Math.round((end - from) / DAY) };
}

/* the slots of the charts: days for a week or month, weeks for a quarter, months for a year */
export function buckets(P) {
  const c = cairo(P.from), out = [];
  for (let i = 0; i < 400; i++) {
    const at = P.kind === 'year' ? cairoDay(c.year, i, 1) : cairoDay(c.year, c.month - 1, c.day + i * (P.kind === 'quarter' ? 7 : 1));
    if (at >= P.end) break;
    out.push({ at, key: dayKey(at) });
  }
  return out;
}
const slot = (list, t) => { let i = list.length - 1; while (i > 0 && list[i].at > t) i--; return i; };

const OFF = new Set(['CANCELLED', 'REFUNDED']);
/* An Ecwid order, without who placed it. `who` only tells buyers apart inside
   this module and is not part of the report. */
export function slimOrder(o) {
  const p = o.shippingPerson || o.billingPerson || {};
  return { id: String(o.id || ''), at: Date.parse(String(o.createDate || '').replace(' +0000', 'Z').replace(' ', 'T')) || (o.createTimestamp || 0) * 1000,
    total: Number(o.total) || 0, status: o.fulfillmentStatus || null, off: OFF.has(o.paymentStatus) || ['WILL_NOT_DELIVER', 'RETURNED'].includes(o.fulfillmentStatus),
    method: cleanName(o.paymentMethod), area: cleanName(p.stateOrProvinceName || p.city), who: String(o.email || p.phone || '').trim().toLowerCase() || null,
    website: !!o.externalOrderId || /SDK-[A-Z0-9]{6}/.test(String(o.orderComments || '')), discount: (Number(o.couponDiscount) || 0), coupon: o.discountCoupon ? o.discountCoupon.code || null : null,
    delivery: o.shippingOption ? Number(o.shippingOption.shippingRate) || 0 : 0,
    lines: (o.items || []).map(i => ({ id: i.productId ? String(i.productId) : null, name: cleanName(i.name), qty: Number(i.quantity) || 1, price: Number(i.price) || 0 })) };
}

const round = n => Math.round(n), median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const tally = (rows, key, value) => { const m = new Map(); for (const r of rows) { const k = key(r); const x = m.get(k) || { key: k, n: 0, value: 0 }; x.n++; x.value += value ? value(r) : 0; m.set(k, x); } return [...m.values()].map(x => ({ ...x, value: round(x.value) })).sort((a, b) => b.value - a.value || b.n - a.n); };

function salesOf(orders) {
  const good = orders.filter(o => !o.off), value = good.reduce((n, o) => n + o.total, 0), buyers = tally(good.filter(o => o.who), o => o.who);
  return { orders: good.length, revenue: round(value), average: good.length ? round(value / good.length) : null, units: good.reduce((n, o) => n + o.lines.reduce((a, l) => a + l.qty, 0), 0),
    cancelled: orders.length - good.length, cancelledValue: round(orders.filter(o => o.off).reduce((n, o) => n + o.total, 0)), buyers: buyers.length, repeat: buyers.filter(b => b.n > 1).length };
}

/* what state each ticket was in at the end of the period */
export function ticketReport({ tickets, moves }, P) {
  const at = s => Date.parse(s), DONE = ['done', 'wontdo'];
  const list = tickets.map(t => {
    const mine = moves.filter(m => m.ticket_id === t.id), last = mine[mine.length - 1], status = last ? last.to_value : 'new';
    const closed = DONE.includes(status) ? at(last.at) : null, opened = at(t.created_at);
    return { id: t.id, title: t.title, type: t.type, priority: t.priority, status, opened: t.created_at, closed: closed ? last.at : null, days: closed ? Math.max(0, Math.round((closed - opened) / DAY * 10) / 10) : null,
      isNew: opened >= P.from, isClosed: !!closed && closed >= P.from, touched: mine.some(m => at(m.at) >= P.from) };
  });
  const open = list.filter(t => !t.closed), shut = list.filter(t => t.isClosed), fixed = shut.filter(t => t.status === 'done');
  return { opened: list.filter(t => t.isNew).length, closed: shut.length, fixed: fixed.length, open: open.length, waiting: open.filter(t => ['info', 'check'].includes(t.status)).length,
    medianDays: median(fixed.map(t => t.days)), types: tally(list.filter(t => t.isNew), t => t.type).map(({ key, n }) => ({ key, n })),
    list: list.filter(t => t.isNew || t.isClosed || t.touched || !t.closed).map(({ touched, ...t }) => t).reverse() };
}

/* staff work in the portal, by area */
const AREA = [[/product|image\.upload|leftover/, 'products'], [/order/, 'orders'], [/\.ad\.|^ad/, 'banners'], [/coupon/, 'coupons'], [/deliver|shipping|payment/, 'delivery'], [/categor|shop|rail|brand/, 'shop'], [/content|setting|scene|upload/, 'content'], [/admin/, 'team']];
export function changesByArea(rows) {
  const m = {};
  for (const r of rows) { if (/sync/.test(r.action)) continue; const a = (AREA.find(x => x[0].test(r.action)) || [0, 'other'])[1]; m[a] = (m[a] || 0) + r.n; }
  return Object.entries(m).map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
}

export function buildReport(x) {
  const P = x.period, slots = buckets(P), by = new Map(x.catalogue.map(p => [String(p.id), p])), before = iso => !!iso && Date.parse(iso) <= P.prevFrom;
  const F = x.firsts || {}, was = (k, v) => (before(F[k]) && x.prev ? v() : null);

  /* ---- sales: every order in Ecwid, or the website's own record if Ecwid cannot be read ---- */
  const S = x.orders ? salesOf(x.orders) : x.now ? { orders: x.now.raw.totals.orders, revenue: x.now.raw.totals.revenue, average: x.now.raw.totals.orders ? round(x.now.raw.totals.revenue / x.now.raw.totals.orders) : null } : null;
  const SP = x.orders ? (x.prevOrders ? salesOf(x.prevOrders) : null) : was('purchase', () => ({ orders: x.prev.raw.totals.orders, revenue: x.prev.raw.totals.revenue }));
  let sales = null;
  if (S) {
    const series = slots.map(s => ({ key: s.key, orders: 0, revenue: 0 }));
    sales = { source: x.orders ? 'ecwid' : 'site', ...S, prev: SP, series: x.orders ? series : null };
    if (x.orders) {
      const good = x.orders.filter(o => !o.off), lines = good.flatMap(o => o.lines);
      for (const o of good) { const s = series[slot(slots, o.at)]; s.orders++; s.revenue += o.total; }
      series.forEach(s => { s.revenue = round(s.revenue); });
      const top = new Map();
      for (const l of lines) { const p = by.get(l.id), k = l.id || l.name, r = top.get(k) || { title: (p && cleanName(p.title)) || l.name, brand: (p && p.brand) || null, units: 0, value: 0 }; r.units += l.qty; r.value += l.qty * l.price; top.set(k, r); }
      const group = f => { const m = new Map(); for (const l of lines) { const p = by.get(l.id), k = (p && cleanName(f === 'category' ? (x.categories || {})[p.categoryId] : p[f])) || null, r = m.get(k) || { key: k, n: 0, value: 0 }; r.n += l.qty; r.value += l.qty * l.price; m.set(k, r); } return [...m.values()].map(r => ({ ...r, value: round(r.value) })).sort((a, b) => b.value - a.value).slice(0, 8); };
      Object.assign(sales, { products: [...top.values()].map(r => ({ ...r, value: round(r.value) })).sort((a, b) => b.value - a.value).slice(0, 10), brands: group('brand'), categories: group('category'),
        methods: tally(good, o => o.method, o => o.total).slice(0, 8), areas: tally(good, o => o.area, o => o.total).slice(0, 10), channels: tally(good, o => (o.website ? 'website' : 'other'), o => o.total),
        statuses: tally(x.orders, o => (o.off ? 'OFF' : o.status), o => o.total).sort((a, b) => b.n - a.n), delivery: round(good.reduce((n, o) => n + o.delivery, 0)),
        coupons: tally(good.filter(o => o.coupon), o => o.coupon, o => o.discount),
        reasons: x.reasons ? tally(x.orders.filter(o => o.off), o => (x.reasons.get(o.id) || {}).reason || null, o => o.total).sort((a, b) => b.n - a.n) : null });
    }
  }

  /* ---- marketing: where visitors came from and how far they got ---- */
  let marketing = null, products = null;
  if (x.now) {
    const T = x.now.traffic, R = x.now.raw, V = slots.map(s => ({ key: s.key, who: new Set() }));
    x.now.visits.forEach((v, i) => V[slot(slots, Date.parse(v.at))].who.add(v.vid || 'a' + i));
    marketing = { since: F.visit || null, visitors: T.totals.visitors, visits: T.totals.visits, viewers: R.totals.viewers, savers: R.totals.savers, carted: R.totals.carted, checkouts: x.now.checkouts, orders: R.totals.orders,
      prev: { visitors: was('visit', () => x.prev.traffic.totals.visitors), visits: was('visit', () => x.prev.traffic.totals.visits), viewers: was('view', () => x.prev.raw.totals.viewers), savers: was('save', () => x.prev.raw.totals.savers),
        carted: was('add_to_cart', () => x.prev.raw.totals.carted), checkouts: was('checkout_start', () => x.prev.checkouts), orders: was('purchase', () => x.prev.raw.totals.orders) },
      series: V.map(v => ({ key: v.key, visitors: v.who.size })), sources: T.sources.slice(0, 10), campaigns: T.campaigns.slice(0, 10), landings: T.landings.slice(0, 8) };
    const I = productInsights({ days: P.days, ...R }, x.catalogue), pick = r => ({ title: r.title, out: r.out, views: r.views, saves: r.saves, carts: r.carts, orders: r.orders, check: r.check });
    products = { viewed: I.rows.filter(r => r.views && r.title).slice(0, 10).map(pick), stuck: I.rows.filter(r => r.stuck).slice(0, 8).map(pick), wanted: I.rows.filter(r => r.out && r.title && r.views >= 5).slice(0, 8).map(pick), left: { ...I.left, items: I.left.items.slice(0, 8).map(({ id, ...i }) => i) }, reasons: I.reasons, notes: I.notes.slice(0, 8).map(n => n.note) };
  }

  /* ---- how people use the site ---- */
  let visitors = null;
  if (x.behaviour) {
    const B = x.behaviour, B0 = before(x.firstView) ? x.prevBehaviour : null, cut = b => ({ views: b.views, people: b.people, fresh: b.fresh, sessions: b.sessions, pagesPerVisit: b.pagesPerVisit, avgSecs: b.avgSecs, bounced: b.bounced, phone: b.phone, whatsapp: b.whatsapp });
    visitors = { ...cut(B), since: x.firstView || null, prev: B0 ? cut(B0) : null, devices: B.devices, browsers: B.browsers.slice(0, 5), hours: B.hours, week: B.week, pages: B.pages.slice(0, 10), searches: B.searches.slice(0, 10), missing: x.searches ? { rows: x.searches.rows.slice(0, 10), none: x.searches.none, all: x.searches.all } : null };
  }

  /* ---- operations ---- */
  const live = x.catalogue.filter(p => p.enabled !== false), pics = p => (Array.isArray(p.images) ? p.images.length : p.image ? 1 : 0), inP = m => Date.parse(m.at) >= P.from;
  const late = x.orders ? x.orders.filter(o => !o.off && o.status === 'AWAITING_PROCESSING' && P.to - o.at > 2 * DAY).length : null;
  const operations = {
    catalogue: x.catalogue.length ? { live: live.length, hidden: x.catalogue.length - live.length, out: live.filter(outOf).length, nophoto: live.filter(p => !pics(p)).length, thin: live.filter(p => String(p.description || '').trim().length < 80).length } : null,
    late, messages: x.messages ? { got: x.messages.filter(inP).length, kinds: tally(x.messages.filter(inP), m => m.kind).map(({ key, n }) => ({ key, n })), waiting: x.messages.filter(m => m.status === 'new').length } : null,
    users: x.users, changes: x.changes ? changesByArea(x.changes) : null, problems: x.problems, coupons: x.coupons ? x.coupons.filter(c => c.status === 'ACTIVE').length : null };
  const support = x.tickets ? ticketReport(x.tickets, P) : null;

  /* ---- what to do next: only what the numbers above show ---- */
  const next = [], add = (code, n, more) => { if (n) next.push({ code, n, ...more }); }, names = l => l.slice(0, 3).map(r => r.title);
  const M = operations.messages, faults = (x.problems || []).filter(p => !/^bad-/.test(p.code)).reduce((n, p) => n + p.n, 0);
  add('faults', faults); add('late', late); add('messages', M && M.waiting);
  if (products) { add('restock', products.wanted.length, { items: names(products.wanted) }); add('stuck', products.stuck.length, { items: names(products.stuck) }); add('carts', products.left.n, { value: products.left.value, reason: (products.reasons.find(r => r.reason !== 'none') || {}).reason || null }); }
  if (visitors && visitors.missing) add('searches', visitors.missing.none, { items: visitors.missing.rows.slice(0, 4).map(r => r.key) });
  if (operations.catalogue) add('photos', operations.catalogue.nophoto);
  add('tickets', support && support.waiting);

  return { period: P, made: new Date().toISOString(), sales, marketing, products, visitors, operations, support, next };
}
