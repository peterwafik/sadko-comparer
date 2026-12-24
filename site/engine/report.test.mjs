// The owner's full report: Egypt's calendar, fair comparisons, no personal data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { periodOf, buckets, slimOrder, buildReport, ticketReport, changesByArea, cairoDay } from './report.mjs';
import { openAnalytics } from './analytics.mjs';
import { sectionOf } from './admin-perms.mjs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const NOW = Date.parse('2026-12-24T21:30:00Z');           // Thursday 24 Dec, 23:30 in Cairo
const span = p => [p.first, p.last, p.days];

test('periods follow Egypt’s calendar, weeks run Saturday to Friday', () => {
  assert.deepEqual(span(periodOf('week', 0, NOW)), ['2026-12-19', '2026-12-25', 7]);
  assert.deepEqual(span(periodOf('week', 1, NOW)), ['2026-12-12', '2026-12-18', 7]);
  assert.deepEqual(span(periodOf('month', 1, NOW)), ['2026-11-01', '2026-11-30', 30]);
  assert.deepEqual(span(periodOf('quarter', 1, NOW)), ['2026-07-01', '2026-09-30', 92]);
  assert.deepEqual(span(periodOf('year', 1, NOW)), ['2025-01-01', '2025-12-31', 365]);
  assert.deepEqual(span(periodOf('month', 12, NOW)), ['2025-12-01', '2025-12-31', 31]);
  assert.equal(periodOf('nonsense', 'x', NOW).kind, 'month');
  // half past midnight in Cairo on 1 January is already the new year
  assert.equal(periodOf('year', 0, Date.parse('2026-12-31T22:30:00Z')).first, '2027-01-01');
  assert.equal(new Date(cairoDay(2026, 0, 1)).toISOString(), '2025-12-31T22:00:00.000Z');
  assert.equal(new Date(cairoDay(2026, 6, 1)).toISOString(), '2026-06-30T21:00:00.000Z');   // summer time
  assert.equal(new Date(cairoDay(2026, 3, 24)).toISOString(), '2026-04-23T22:00:00.000Z');  // clocks go forward at that midnight
});
test('periods join up, and a running one is compared with the same number of days', () => {
  for (const k of ['week', 'month', 'quarter', 'year']) for (let b = 0; b < 9; b++) { const p = periodOf(k, b, NOW), o = periodOf(k, b + 1, NOW); assert.equal(o.end, p.from, k + b); assert.equal(p.prevFrom, o.from); assert.ok(p.prevTo <= p.from); }
  const p = periodOf('month', 0, NOW); assert.equal(p.running, true); assert.equal(p.to, NOW); assert.equal(p.prevTo - p.prevFrom, p.to - p.from);
  assert.equal(periodOf('month', 1, NOW).running, false);
});
test('chart slots', () => { for (const [k, n] of [['week', 7], ['month', 30], ['quarter', 14], ['year', 12]]) assert.equal(buckets(periodOf(k, 1, NOW)).length, n, k); });

const P = periodOf('month', 1, NOW), order = (o = {}) => ({ createDate: '2026-11-10 10:00:00 +0000', total: 1000, paymentStatus: 'PAID', fulfillmentStatus: 'DELIVERED', paymentMethod: 'كاش', email: 'private@example.com', shippingPerson: { name: 'Secret Name', phone: '01000000000', street: 'Secret Street', stateOrProvinceName: 'القاهرة' }, items: [{ productId: 7, name: 'ثلاجة&nbsp;كبيرة', quantity: 2, price: 500 }], ...o });
const base = { period: P, categories: { c: 'ثلاجات' }, catalogue: [{ id: '7', title: 'ثلاجة&nbsp;كبيرة', brand: 'LG', categoryId: 'c', price: 500 }], orders: null, prevOrders: null, now: null, prev: null, firsts: null, behaviour: null, prevBehaviour: null, firstView: null, searches: null, tickets: null, messages: null, users: null, changes: null, problems: null, coupons: null };
test('sales: cancelled and returned orders are not counted, groups add up', () => {
  const r = buildReport({ ...base, orders: [order(), order({ total: 3000, externalOrderId: 'SDK-ABC123' }), order({ paymentStatus: 'CANCELLED' }), order({ fulfillmentStatus: 'RETURNED' })].map(slimOrder), prevOrders: [order()].map(slimOrder) }), S = r.sales;
  assert.deepEqual([S.orders, S.revenue, S.average, S.units, S.cancelled, S.cancelledValue, S.buyers, S.repeat], [2, 4000, 2000, 4, 2, 2000, 1, 1]);
  assert.deepEqual([S.prev.orders, S.prev.revenue], [1, 1000]);
  assert.equal(S.series.reduce((n, s) => n + s.revenue, 0), 4000); assert.equal(S.series[9].orders, 2);
  assert.deepEqual(S.brands, [{ key: 'LG', n: 4, value: 2000 }]); assert.equal(S.categories[0].key, 'ثلاجات'); assert.equal(S.products[0].title, 'ثلاجة كبيرة');
  assert.deepEqual(S.channels.map(c => [c.key, c.n]), [['website', 1], ['other', 1]]);
});
test('no customer detail and no ticket reporter leaves the report', () => {
  const tickets = { tickets: [{ id: 1, title: 'T', type: 'bug', priority: 'high', status: 'new', created_at: '2026-11-05T00:00:00Z', reporter: 'staff@example.com' }], moves: [] };
  const s = JSON.stringify(buildReport({ ...base, orders: [slimOrder(order())], tickets }));
  assert.doesNotMatch(s, /private@example|Secret|01000000000|staff@example/);
});
test('every part missing still makes a report', () => { const r = buildReport(base); assert.equal(r.sales, null); assert.equal(r.marketing, null); assert.equal(r.support, null); assert.ok(Array.isArray(r.next)); });

test('tickets are shown as they stood at the end of the period', () => {
  const t = (id, created_at) => ({ id, title: 'T' + id, type: 'bug', priority: 'normal', status: 'done', created_at }), m = (ticket_id, at, to_value) => ({ ticket_id, at, to_value });
  const r = ticketReport({ tickets: [t(1, '2026-10-20T00:00:00Z'), t(2, '2026-11-02T00:00:00Z'), t(3, '2026-11-20T00:00:00Z'), t(4, '2026-10-01T00:00:00Z')],
    moves: [m(1, '2026-11-01T00:00:00Z', 'done'), m(2, '2026-11-05T00:00:00Z', 'done'), m(3, '2026-11-25T00:00:00Z', 'check'), m(4, '2026-10-02T00:00:00Z', 'done')] }, P);
  assert.deepEqual([r.opened, r.closed, r.fixed, r.open, r.waiting, r.medianDays], [2, 2, 2, 1, 1, 7.5]);
  assert.deepEqual(r.list.map(x => [x.id, x.status]), [[3, 'check'], [2, 'done'], [1, 'done']]);       // #4 was finished before
});
test('staff changes by area; the automatic sync is not a change', () => assert.deepEqual(changesByArea([{ action: 'ecwid.ad.create', n: 8 }, { action: 'ecwid.order.edit', n: 2 }, { action: 'order.status', n: 6 }, { action: 'ecwid.sync', n: 9 }]), [{ key: 'banners', n: 8 }, { key: 'orders', n: 8 }]));

test('marketing: numbers are of the period only, arrows only when the earlier one was recorded', async () => {
  const an = await openAnalytics(':memory:'); const put = (at, type, vid, id, meta) => an.raw.prepare('INSERT INTO events (at,vid,product_id,type,meta_json) VALUES (?,?,?,?,?)').run(at, vid, id ?? null, type, JSON.stringify(meta || {}));
  try {
    await put('2026-10-15T10:00:00Z', 'visit', 'old'); await put('2026-10-15T10:00:00Z', 'view', 'old', '7');
    await put('2026-10-31T21:59:00Z', 'visit', 'edge-before'); await put('2026-10-31T22:01:00Z', 'visit', 'edge-in');   // midnight in Cairo
    await put('2026-11-03T10:00:00Z', 'visit', 'a', null, { src: 'google', med: 'organic', land: '/' }); await put('2026-11-03T10:01:00Z', 'view', 'a', '7'); await put('2026-11-03T10:02:00Z', 'add_to_cart', 'a', '7', { qty: 1 });
    await put('2026-12-02T10:00:00Z', 'add_to_cart', 'late', '7', { qty: 1 });
    const grab = async (a, b) => ({ traffic: await an.trafficWindow((b - a) / 86400000, b), raw: await an.productsBetween(a, b), visits: await an.visitsBetween(a, b), checkouts: await an.people('checkout_start', a, b) });
    const x = { ...base, now: await grab(P.from, P.to), prev: await grab(P.prevFrom, P.prevTo), firsts: await an.firsts() }, r = buildReport(x), M = r.marketing;
    assert.deepEqual([M.visitors, M.viewers, M.carted, M.checkouts, M.orders], [2, 1, 1, 0, 0]);
    assert.equal(M.prev.visitors, null, 'October was only half recorded'); assert.equal(M.series[0].visitors, 1); assert.equal(M.series[2].visitors, 1);
    assert.deepEqual([r.products.left.n, r.products.left.value], [1, 500]);
    assert.equal(buildReport({ ...x, firsts: { ...x.firsts, visit: '2026-09-01T00:00:00Z' } }).marketing.prev.visitors, 2);
  } finally { an.close(); }
});

test('wiring: owner only, on the server and in the menu; every suggestion is worded', () => {
  const srv = read('compare-server.mjs'), pg = read('assets/js/admin/pages-report.js'), eng = read('engine/report.mjs');
  assert.equal(sectionOf('report'), 'master'); assert.match(srv, /rest === 'report'[^\n]+\n\s+if \(!me\.owner\) return json\(403/);
  assert.match(pg, /perm: 'owner'/); assert.match(read('assets/js/admin/core.js'), /section === 'owner'\) return !!\(ME && ME\.owner\)/);
  for (const m of eng.matchAll(/\badd\('(\w+)'/g)) assert.match(pg, new RegExp('[{, ]' + m[1] + ': n =>'), m[1]);
  assert.match(read('admin.html'), /pages-report\.js/); assert.match(pg, /sadko-logo\.png/); assert.doesNotMatch(pg, /—/);
});
