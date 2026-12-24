// Page behaviour and heat maps (engine/behaviour.mjs), who sees what, and the Google connector.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { openDb } from './db.mjs';
import { openBehaviour, cleanPage, cleanSearch, browserOf } from './behaviour.mjs';
import { googleInsights } from './google-insights.mjs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const make = async fn => { const db = await openDb(':memory:'); try { await fn(await openBehaviour(db), db); } finally { db.close(); } };
const pv = (id, o) => Object.assign({ id: 'pv' + id + 'xxxx', page: '/', dev: 'phone', vid: 'v' + id + 'aaaa', sid: 's' + id + 'aaaa' }, o);

test('pages, searches and browsers are cleaned', () => {
  assert.deepEqual(['/', '/index.html', '/shop.html?q=x', '/category/38003882', '/a<b', '/x/y/z', ''].map(cleanPage), ['/', '/', '/shop', '/category/38003882', null, null, '/']);
  assert.deepEqual(['  ثلاجة   توشيبا ', 'a@b.com', '01001234567', '٠١٠٠١٢٣٤٥٦٧', 'x', 'tv 55'].map(cleanSearch), ['ثلاجة توشيبا', null, null, null, null, 'tv 55']);
  assert.equal(browserOf('Mozilla/5.0 (iPhone) [FBAN/FBIOS]'), 'Facebook app');
  assert.equal(browserOf('Mozilla/5.0 Chrome/140 Safari/537 Edg/140'), 'Edge');
});

test('one page view is one row however many beacons it sends, and keeps its best numbers', () => make(async B => {
  await B.record(pv(1, { depth: 20, secs: 0, fresh: 1 }));
  await B.record(pv(1, { depth: 80, secs: 40 }));
  await B.record(pv(1, { depth: 60, secs: 30 }));
  await B.record(pv(2, { page: '/shop', dev: 'desktop' }));
  const r = await B.report(7);
  assert.deepEqual([r.views, r.people, r.fresh, r.returning, r.sessions, r.live.n], [2, 2, 1, 1, 2, 2]);
  assert.deepEqual(r.pages.find(p => p.page === '/'), { page: '/', views: 1, people: 1, secs: 40, depth: 80 });
  assert.equal(r.bounced, 1);
  await B.record(pv(3, { page: '/shop', vid: 'v1aaaa' }));       // the same person on a second page
  assert.equal((await B.report(7)).live.n, 2);
  assert.equal(r.hours.reduce((a, b) => a + b), 2); assert.equal(r.week.reduce((a, b) => a + b), 2);
}));

test('clicks make a heat map per page and device', () => make(async B => {
  const c = (s, x, y, r) => ({ s, x, y, r });
  await B.record(pv(1, { depth: 100, secs: 5, clicks: [c('#a', 500, 500), c('#a', 510, 505, 1), c('#b', 10, 10)] }));
  await B.record(pv(2, { dev: 'desktop', clicks: [c('#a', 1, 1)] }));
  const h = await B.heat('/', 'phone', 30);
  assert.equal(h.total, 3);
  assert.deepEqual(h.elements.map(e => [e.sel, e.n, e.rage]), [['#a', 2, 1], ['#b', 1, 0]]);
  assert.deepEqual(h.points[0], { sel: '#a', x: 500, y: 500, n: 2 });
  assert.equal(h.scroll.reach[9].pct, 100);
  assert.equal((await B.heat('/', 'fridge', 30)).error, 'bad-input');
}));

test('no clicks from personal pages, no junk, and a click carries no visitor number', () => make(async (B, db) => {
  for (const [i, page] of ['/cart', '/checkout.html', '/account', '/orders', '/saved'].entries()) await B.record(pv(i, { page, clicks: [{ s: '#x', x: 1, y: 1 }] }));
  await B.record(pv(8, { clicks: [{ s: '<img onerror=1>', x: 1, y: 1 }, { s: 'a'.repeat(300), x: 1, y: 1 }, { s: '#ok', x: 'no', y: 1 }, null] }));
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM clicks').get()).n, 0);
  const cols = (await db.prepare('PRAGMA table_info(clicks)').all()).map(c => c.name);
  assert.ok(!cols.some(c => /vid|sid|user|text/.test(c)), cols.join());
  assert.equal((await B.record({ id: 'x', page: '/', dev: 'phone' })).error, 'bad-input');
}));

test('a visitor who declined is a page view and nothing more', () => make(async B => {
  await B.record(pv(1, { secs: 40, depth: 80 }));
  const no = { id: 'declined01', page: '/', dev: 'phone' };
  await B.record(no); await B.record(no);
  const r = await B.report(7);
  assert.deepEqual([r.views, r.people, r.sessions, r.bounced, r.avgSecs, r.pagesPerVisit], [2, 1, 1, 0, 40, 1]);
  assert.equal(r.live.n, 1);
  assert.deepEqual(r.pages[0], { page: '/', views: 2, people: 1, secs: 40, depth: 80 });
  const sent = [], src = read('assets/js/tags.js'), send = src.slice(src.indexOf('  function sendPage()'), src.indexOf('  function watchPage()'));
  const run = state => new Function('sent', `var PV='p',acts=[{k:'phone'}],clicks=[{s:'#a'}],depth=9,secs=9,sentAt=0;
    var consentState=()=>'${state}',vid=()=>'V',sid=()=>'S',ss=()=>'1',measureDepth=()=>{},location={pathname:'/'},window={innerWidth:390},Blob=function(a){this.t=a[0]},navigator={sendBeacon:(u,b)=>sent.push(JSON.parse(b.t))};
    ${send}; sendPage();`)(sent);
  run('denied'); run('granted');
  assert.deepEqual(sent[0], { id: 'p', page: '/', dev: 'phone' });
  assert.deepEqual(Object.keys(sent[1]).sort(), ['acts', 'clicks', 'depth', 'dev', 'fresh', 'id', 'page', 'secs', 'sid', 'vid']);
}));

test('searches and calls are counted', () => make(async B => {
  await B.record(pv(1, { acts: [{ k: 'search', v: 'ثلاجة' }, { k: 'search', v: 'ثلاجة' }, { k: 'phone' }, { k: 'whatsapp' }, { k: 'evil', v: 'x' }] }));
  const r = await B.report(7);
  assert.deepEqual(r.searches, [{ key: 'ثلاجة', n: 2 }]);
  assert.deepEqual([r.phone, r.whatsapp], [1, 1]);
}));

test('the Google and Microsoft links are for the owner only, on the server and on the page', () => {
  const srv = read('compare-server.mjs'), pg = read('assets/js/admin/pages-traffic.js');
  assert.match(srv, /me\.owner \? \{ tags: marketingTags\(process\.env\) \} : \{\}/);
  assert.match(pg, /d\.tags && A\.me\(\) && A\.me\(\)\.owner \? toolsCard/);
  for (const f of ['pages-heat.js', 'core.js']) assert.doesNotMatch(read('assets/js/admin/' + f), /clarity\.microsoft|analytics\.google/);
});

test('a page framed in the admin counts nothing, and the frame is allowed', () => {
  assert.match(read('assets/js/tags.js'), /window\.top !== window && \/\[\?&\]skheat=1\//);
  assert.match(read('compare-server.mjs'), /"frame-src 'self' https:\/\/accounts\.google\.com"/);
  assert.match(read('admin.html'), /pages-heat\.js/);
});

test('Google: off without a key; with one, signs in and reports words and cities', async () => {
  assert.deepEqual(await googleInsights({}).report(30), { on: false });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = JSON.stringify({ client_email: 'x@y.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const calls = [];
  const fetch = async (url, o) => {
    calls.push(url);
    if (/oauth2/.test(url)) { const [h, p, s] = o.body.get('assertion').split('.'); assert.ok(createVerify('RSA-SHA256').update(h + '.' + p).verify(publicKey, s, 'base64url')); return { ok: true, json: async () => ({ access_token: 'T', expires_in: 3600 }) }; }
    assert.equal(o.headers.authorization, 'Bearer T');
    if (/analyticsdata/.test(url)) return { ok: true, json: async () => ({ rows: [{ dimensionValues: [{ value: 'Cairo' }], metricValues: [{ value: '7' }] }] }) };
    return { ok: false, status: 403 };
  };
  const G = googleInsights({ SADKO_GOOGLE_KEY_FILE: 'k', SADKO_GA4_PROPERTY: '123456789', SADKO_GSC_SITE: 'sc-domain:sadko-group.com' }, { fetch, read: async () => key });
  const r = await G.report(30);
  assert.deepEqual(r.cities, [{ key: 'Cairo', n: 7 }]);
  assert.equal(r.queriesError, 'google 403');          // one failing never hides the other
  const n = calls.length; await G.report(30); assert.equal(calls.length, n, 'cached');
});
