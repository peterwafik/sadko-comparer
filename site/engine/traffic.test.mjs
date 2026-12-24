// site/engine/traffic.test.mjs: marketing tags, visit sources and the traffic report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { openAnalytics, EVENT_TYPES } from './analytics.mjs';
import { marketingTags } from './marketing-tags.mjs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

/* ---- ids from the environment ---- */
test('marketing tags: only well-formed ids are handed out', () => {
  assert.deepEqual(marketingTags({}), {});
  assert.deepEqual(marketingTags({ SADKO_GA4_ID: ' g-ab12cd34ef ', SADKO_CLARITY_ID: 'K3X9ABCD1E' }), { ga4: 'G-AB12CD34EF', clarity: 'k3x9abcd1e' });
  assert.deepEqual(marketingTags({ SADKO_GA4_ID: 'UA-1234-1', SADKO_CLARITY_ID: '<script>' }), {});
});

/* ---- tags.js: where a visit came from ---- */
function loadTags() {
  const store = {};
  const storage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const sent = [];
  const ctx = {
    window: {}, localStorage: storage, sessionStorage: storage, URL, URLSearchParams, Blob: class { constructor(p) { this.p = p; } },
    navigator: { sendBeacon: (u, b) => { sent.push(JSON.parse(b.p[0])); return true; } },
    location: { search: '', pathname: '/', hostname: 'sadko-group.com' },
    document: { referrer: '', querySelector: () => null, addEventListener() {}, body: null, head: { appendChild() {} }, getElementById: () => null, createElement: () => ({ setAttribute() {}, style: {} }) },
    fetch: () => Promise.resolve({ ok: true, json: () => ({}) }),
    Date, Math, JSON, String, Number, Array, Object, isNaN,
  };
  ctx.window = ctx;
  vm.runInNewContext(read('assets/js/tags.js'), ctx);
  return { tags: ctx.skTags, sent, ctx };
}
const at = (search, ref, path = '/') => ({ search, pathname: path, hostname: 'sadko-group.com' });

test('visit source: utm tags win, then ad click ids, then the referrer', () => {
  const { tags } = loadTags();
  const s = (q, r, p) => { const o = tags.sourceOf(at(q, r, p), r); return [o.src, o.med, o.cmp || '']; };
  assert.deepEqual(s('?utm_source=Facebook&utm_medium=paid&utm_campaign=Winter', 'https://google.com/'), ['facebook', 'paid', 'winter']);
  assert.deepEqual(s('?gclid=abc', ''), ['google', 'cpc', '']);
  assert.deepEqual(s('?fbclid=abc', 'https://l.facebook.com/'), ['facebook', 'social', '']);
  assert.deepEqual(s('', 'https://www.google.com.eg/'), ['google', 'organic', '']);
  assert.deepEqual(s('', 'https://lm.facebook.com/l.php'), ['facebook', 'social', '']);
  assert.deepEqual(s('', 'https://www.instagram.com/'), ['instagram', 'social', '']);
  assert.deepEqual(s('', 'https://chatgpt.com/'), ['chatgpt', 'ai', '']);
  assert.deepEqual(s('', 'https://ijmali.app/x'), ['ijmali.app', 'referral', '']);
  assert.deepEqual(s('', ''), ['direct', 'none', '']);
  assert.deepEqual(s('', 'https://www.sadko-group.com/shop'), ['direct', 'none', '']);   // own site is not a source
  assert.equal(tags.sourceOf(at('?id=847322158', ''), '', '/product').land, '/?id=847322158');
});

test('tags.js sends one visit per session and replays events queued before it loaded', () => {
  const { sent, ctx } = loadTags();
  assert.equal(sent.filter(b => b.type === 'visit').length, 1);
  assert.ok(sent[0].vid && sent[0].meta && sent[0].meta.src === 'direct');
  ctx.skEvQ.push(['view_item', { id: '42', title: 'Fridge', price: 1000 }]);
  assert.ok(sent.some(b => b.type === 'view' && b.productId === '42'));
  // a second load in the same session (same storage) would not resend: the flag is set
  assert.equal(ctx.sessionStorage.getItem('sadko-visit-sent'), '1');
});

test('tags.js: an ad link opened mid-session still records its visit', () => {
  const { sent, ctx } = loadTags();
  const before = sent.filter(b => b.type === 'visit').length;
  ctx.location.search = '?utm_source=instagram&utm_medium=cpc&utm_campaign=x';
  vm.runInNewContext(read('assets/js/tags.js').replace('if (window.skTags) return;', ''), ctx);
  assert.equal(sent.filter(b => b.type === 'visit').length, before + 1);
  assert.equal(sent[sent.length - 1].meta.cmp, 'x');
});

/* ---- the report ---- */
test('traffic report: visitors and orders by day and by source, last touch', async () => {
  assert.ok(EVENT_TYPES.includes('visit'));
  const db = await openAnalytics(':memory:');
  try {
    await db.record({ vid: 'a', type: 'visit', meta: { src: 'google', med: 'organic', land: '/' } });
    await db.record({ vid: 'b', type: 'visit', meta: { src: 'facebook', med: 'social', cmp: 'winter', land: '/product?id=1' } });
    await db.record({ vid: 'b', type: 'visit', meta: { src: 'google', med: 'cpc', land: '/shop' } });   // b's latest visit
    await db.record({ vid: 'a', type: 'view', productId: '1' });
    await db.record({ vid: 'b', type: 'add_to_cart', productId: '1' });
    await db.recordPurchase({ vid: 'b', items: [{ id: '1', qty: 2, price: 500 }, { id: '2', qty: 1, price: 100 }], ref: 'SD-1' });
    await db.recordPurchase({ vid: null, items: [{ id: '3', qty: 1, price: 50 }], ref: 'SD-2', guest: true });
    const r = await db.traffic(30);
    assert.equal(r.totals.visitors, 2);
    assert.equal(r.totals.visits, 3);
    assert.equal(r.totals.orders, 2);                  // two refs, not three lines
    assert.equal(r.totals.revenue, 1150);
    const by = Object.fromEntries(r.sources.map(s => [s.source, s]));
    assert.equal(by['google / cpc'].orders, 1);        // credited to b's last visit
    assert.equal(by['google / cpc'].revenue, 1100);
    assert.equal(by['facebook / social'].orders, 0);
    assert.equal(by['unknown'].orders, 1);             // no visit known: never guessed
    // b came via the winter campaign, then via an untagged Google ad: the order goes
    // to that last visit, which carried no campaign, so winter shows the visit only
    assert.deepEqual(r.campaigns.map(c => [c.campaign, c.visitors, c.orders]), [['winter', 1, 0]]);
    assert.equal(r.daily.length, 1);
    assert.equal(r.daily[0].viewers, 1);
    assert.equal(r.daily[0].carted, 1);
  } finally { db.close(); }
});

/* ---- wiring ---- */
test('wiring: nav loads tags.js, pages queue shop events, server allows the tools', () => {
  const nav = read('assets/js/nav.js'), co = read('assets/js/checkout.js'), pd = read('assets/js/product.js');
  const srv = read('compare-server.mjs'), adm = read('admin.html');
  assert.match(nav, /\/assets\/js\/tags\.js\?v=/);
  assert.match(nav, /skEmit\('add_to_cart'/);
  assert.match(pd, /skEmit\('view_item'/);
  assert.match(co, /emit\('begin_checkout'/);
  assert.match(co, /emit\('purchase'/);
  assert.equal((co.match(/vid: visitorId\(\)/g) || []).length, 2);   // account and guest orders
  assert.match(srv, /script-src[^"]*https:\/\/www\.googletagmanager\.com[^"]*https:\/\/www\.clarity\.ms/);
  assert.match(srv, /connect-src[^"]*google-analytics\.com/);
  assert.match(srv, /\/api\/tags/);
  assert.match(srv, /rest === 'analytics\/traffic'/);
  assert.match(srv, /await trackPurchase\(order, body && body\.vid\)/);
  assert.match(adm, /admin\/pages-traffic\.js/);
});

test('campaigns: orders and value go to the campaign of the visit that brought them', async () => {
  const db = await openAnalytics(':memory:');
  try {
    await db.record({ vid: 'c', type: 'visit', meta: { src: 'facebook', med: 'cpc', cmp: 'عروض-رمضان', land: '/' } });
    await db.record({ vid: 'd', type: 'visit', meta: { src: 'facebook', med: 'cpc', cmp: 'عروض-رمضان', land: '/' } });
    await db.recordPurchase({ vid: 'c', items: [{ id: '9', qty: 1, price: 20000 }], ref: 'SD-9' });
    const r = await db.traffic(30);
    assert.deepEqual(r.campaigns.map(x => [x.campaign, x.visitors, x.orders, x.revenue]), [['عروض-رمضان', 2, 1, 20000]]);
  } finally { db.close(); }
});

test('admin page: plain-language help and the ad link maker are there', () => {
  const pg = read('assets/js/admin/pages-traffic.js');
  assert.match(pg, /صانع روابط الإعلانات/);
  assert.match(pg, /searchParams\.set\('utm_campaign'/);
  assert.doesNotMatch(pg, /أضف إلى روابط الإعلانات utm_source/);   // the old jargon note is gone
});

test('home tour is marked seen when it opens, so it shows on the first visit only', () => {
  const g = read('assets/js/guide.js');
  const start = g.slice(g.indexOf('const startTour'), g.indexOf('startTour();'));
  assert.match(start, /localStorage\.setItem\(GUIDE_KEY, '1'\)/);
  assert.ok(start.indexOf("setItem(GUIDE_KEY") < start.indexOf('setTimeout(openTour'));
});
