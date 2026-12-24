// Products & lost sales, previous-period arrows and alerts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openAnalytics } from './analytics.mjs';
import { openBehaviour } from './behaviour.mjs';
import { openAlerts, rules } from './alerts.mjs';
import { productInsights, reasonsToCheck, cleanName } from './insights.mjs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const DAY = 86400000, ago = d => new Date(Date.now() - d * DAY).toISOString();
const make = async fn => { const an = await openAnalytics(':memory:'); try {
  const put = (days, type, vid, id, meta) => an.raw.prepare('INSERT INTO events (at,vid,product_id,type,meta_json) VALUES (?,?,?,?,?)').run(ago(days), vid, id ?? null, type, meta ? JSON.stringify(meta) : null);
  await fn(an, put); } finally { an.close(); } };

test('product report: people for views, distinct orders, units and money', () => make(async (an, put) => {
  await put(1, 'view', 'a', '1'); await put(1, 'view', 'a', '1'); await put(1, 'view', 'b', '1'); await put(1, 'save', 'b', '1');
  await put(1, 'add_to_cart', 'a', '1', { qty: 2 }); await put(0.9, 'purchase', 'a', '1', { qty: 2, price: 100, ref: 'R1' }); await put(0.9, 'purchase', 'a', '2', { qty: 1, price: 50, ref: 'R1' });
  await put(40, 'view', 'z', '9');
  const r = await an.products(30);
  assert.deepEqual(r.rows.find(x => x.id === '1'), { id: '1', view: 2, save: 1, add_to_cart: 1, units: 2, revenue: 200, orders: 1 });
  assert.deepEqual(r.totals, { viewers: 2, savers: 1, carted: 1, orders: 1, revenue: 250 });
  assert.ok(!r.rows.some(x => x.id === '9'));
}));

test('left carts: a day old, no order since; ordering empties it', () => make(async (an, put) => {
  await put(3, 'add_to_cart', 'left', '1', { qty: 1 }); await put(3, 'add_to_cart', 'left', '1', { qty: 1 }); await put(2.9, 'checkout_start', 'left');
  await put(3, 'add_to_cart', 'bought', '1'); await put(2, 'purchase', 'bought', '1', { ref: 'R', price: 1 });
  await put(0.1, 'add_to_cart', 'still', '1');
  await an.recordAbandon({ vid: 'left', reason: 'price', value: 900, note: null }); await an.recordAbandon({ vid: 'x', reason: 'other', value: 100, note: 'غالى' });
  const raw = await an.products(7);
  assert.deepEqual(raw.leftCarts, [{ checkout: true, items: [{ id: '1', qty: 1 }] }]);
  assert.deepEqual(raw.reasons.map(r => [r.reason, r.n, r.value]).sort(), [['other', 1, 100], ['price', 1, 900]]);
  assert.equal(raw.notes[0].note, 'غالى');
  const out = productInsights(raw, [{ id: '1', title: 'ثلاجة', price: 900 }]);
  assert.deepEqual([out.left.n, out.left.value, out.left.atCheckout, out.left.items[0].title], [1, 900, 1, 'ثلاجة']);
}));

test('viewed, not bought: flagged only with enough viewers, and says what to check', () => {
  const row = (id, view, add_to_cart, orders) => ({ id, view, save: 0, add_to_cart, orders, units: orders, revenue: 0 });
  const raw = { days: 30, totals: {}, prev: null, leftCarts: [], reasons: [], notes: [], rows: [row('good', 100, 30, 5), row('stuck', 60, 1, 0), row('few', 10, 0, 0), row('sells', 50, 0, 1)] };
  const cat = [1, 2, 3].map(i => ({ id: 'o' + i, categoryId: 'c', price: 100 })).concat([{ id: 'stuck', title: 'S', categoryId: 'c', price: 200, images: ['a'], description: 'x', stockTracked: true, quantity: 0 }]);
  const out = productInsights(raw, cat);
  assert.deepEqual(out.rows.filter(r => r.stuck).map(r => r.id), ['stuck']);
  assert.deepEqual(out.rows.find(r => r.id === 'stuck').check, ['stock', 'onephoto', 'details', 'price']);
  assert.deepEqual(reasonsToCheck(null), ['gone']);
  assert.equal(cleanName('كولدير&nbsp;2  حنفية &amp; ثلاجة'), 'كولدير 2 حنفية & ثلاجة');
});

test('arrows: compared only when the earlier period was really being counted', () => make(async (an, put) => {
  await put(3, 'visit', 'a', null, {}); await put(3, 'view', 'a', '1');
  assert.equal((await an.traffic(7)).prev, null); assert.equal((await an.products(7)).prev, null);
  await put(20, 'visit', 'old', null, {}); await put(10, 'visit', 'b', null, {}); await put(10, 'visit', 'c', null, {});
  const r = await an.traffic(7);
  assert.equal(r.totals.visitors, 1); assert.equal(r.prev.visitors, 2);
  assert.equal(r.prev.viewers, null, 'product views were not counted back then');
  assert.equal(r.prev.orders, null);
  const db = an.raw, B = await openBehaviour(db);
  await B.record({ id: 'aaaaaaaa', page: '/', dev: 'phone', vid: 'vaaaaaa', sid: 'saaaaaa' });
  assert.equal((await B.report(7)).prev, null);
  await db.prepare("INSERT INTO page_views (id,at,seen,page,dev,vid,sid) VALUES ('o1',?,?,'/','phone','v1','s1'),('o2',?,?,'/','phone','v2','s2')").run(ago(15), ago(15), ago(9), ago(9));
  assert.equal((await B.report(7)).prev.views, 1);
  assert.equal((await B.report(7)).views, 1);
}));

test('searches with no result are listed beside the total', () => make(async an => {
  const B = await openBehaviour(an.raw), rec = (i, acts) => B.record({ id: 'search0' + i, page: '/shop', dev: 'phone', acts });
  await rec(1, [{ k: 'search', v: 'Dishwasher' }, { k: 'search0', v: 'Dishwasher' }]); await rec(2, [{ k: 'search', v: 'dishwasher' }, { k: 'search0', v: 'dishwasher' }]); await rec(3, [{ k: 'search', v: 'ثلاجة' }]);
  await rec(4, [{ k: 'search0', v: '01001234567' }]);                       // looks like a phone number: never kept
  assert.deepEqual(await B.noResults(30), { rows: [{ key: 'dishwasher', n: 2 }], none: 2, all: 3 });
}));

const now = Date.now(), quiet = { now, orders: null, problems: [], checkout: { started: 0, orders: 0 }, products: [], store: null }, ids = o => rules({ ...quiet, ...o }).map(a => a.id + ':' + a.level);
test('alerts: orders stopping, judged by the shop’s own pace', () => {
  const o = (days, recent) => ({ orders: { last: new Date(now - days * DAY).toISOString(), recent, visitors: 40 } });
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids(o(0.8, 56)), []);
  assert.deepEqual(ids(o(1.1, 56)), ['no-orders:warn']);                    // two a day, then nothing for a day
  assert.deepEqual(ids(o(2, 56)), ['no-orders:bad']);
  assert.deepEqual(ids(o(5, 7)), []);                                       // one every 4 days: 5 days is normal
  assert.deepEqual(ids(o(9, 7)), ['no-orders:warn']);
});
test('alerts: checkout, stock and store', () => {
  assert.deepEqual(ids({ problems: [{ code: 'unavailable', n: 1 }, { code: 'bad-phone', n: 4 }] }), ['checkout-fault:bad']);
  assert.deepEqual(ids({ problems: [{ code: 'bad-phone', n: 5 }] }), ['checkout-block:warn']);
  assert.deepEqual(ids({ checkout: { started: 12, orders: 0 } }), ['stuck:bad']);
  assert.deepEqual(ids({ checkout: { started: 12, orders: 1 } }), []);
  const p = (id, people, product) => ({ id, people, product });
  const r = rules({ ...quiet, products: [p('1', 9, { title: 'A', inStock: false }), p('2', 9, { title: 'B', inStock: true }), p('3', 2, { inStock: false }), p('4', 9, { inStock: false, enabled: false }), p('5', 9, null)] });
  assert.deepEqual(r.map(a => [a.id, a.items.map(i => i.title)]), [['stock', ['A']]]);
  assert.deepEqual(ids({ store: { failing: 'ecwid-403', parked: 2 } }), ['store:bad', 'parked:bad']);
  for (const a of r) for (const v of [a.title, a.text]) { assert.equal(v.length, 2); assert.doesNotMatch(v.join(), /—|undefined|NaN/); }
});
test('alerts store: codes only, real pace from orders, each alert e-mailed once until it clears', () => make(async (an, put) => {
  const A = await openAlerts(an.raw);
  await A.problem(503, 'unavailable'); await A.problem(500, undefined); await A.problem(400, 'something private'); await A.problem(401, 'x'); await A.problem(200, 'unavailable');
  assert.deepEqual((await an.raw.prepare('SELECT code FROM order_problems ORDER BY code').all()).map(r => r.code), ['crash', 'unavailable']);
  await put(5, 'purchase', 'a', '1', { ref: 'A' }); await put(5, 'purchase', 'a', '2', { ref: 'A' }); for (let i = 0; i < 27; i++) await put(6 + i / 2, 'purchase', 'b' + i, '1', { ref: 'B' + i });
  const list = await A.check({ catalogue: [], store: null });
  assert.deepEqual(list.map(a => a.id), ['checkout-fault', 'no-orders']);
  assert.match(list[1].text[1], /28 orders per 28 days/);                   // one order with two lines counts once
  assert.equal((await A.fresh(list)).length, 2); await A.markSent(list); assert.equal((await A.fresh(list)).length, 0);
  await A.fresh([]); assert.equal((await A.fresh(list)).length, 2);
}));

test('wiring: saves, searches, the leave question, order errors and permissions', () => {
  const nav = read('assets/js/nav.js'), tags = read('assets/js/tags.js'), srv = read('compare-server.mjs'), track = read('assets/js/track.js'), pg = read('assets/js/admin/pages-insights.js');
  assert.match(read('assets/js/store.js'), /skEmit\('save'/); assert.match(tags, /on\('save'/);
  assert.match(read('assets/js/shop.js'), /skEmit\('search', \{ q: state\.q, found:/); assert.match(nav, /typing: true/); assert.doesNotMatch(tags, /searchEvent/);
  assert.match(nav, /\/assets\/js\/track\.js\?v=/); assert.match(nav, /setItem\('sadko-cart-touch'/);
  assert.doesNotMatch(track, /skTrack\.event\('checkout_start'\)/);         // opening the cart is not starting checkout
  for (const k of [...track.matchAll(/\{ k: '(\w+)'/g)].map(m => m[1])) assert.match(pg, new RegExp('\\b' + k + ': \\['), k);
  assert.match(srv, /ALERTS\.problem\(res\.statusCode, res\.skError\)/);
  assert.match(srv, /rest === 'analytics\/products'/); assert.match(srv, /rest === 'analytics\/alerts'/);
  assert.match(srv, /if \(process\.env\.SADKO_ALERT_TO\) setInterval/);     // no e-mail unless someone is named
  assert.match(read('engine/admin-perms.mjs'), /seg\[0\] === 'analytics'\) return 'products'/);
});
