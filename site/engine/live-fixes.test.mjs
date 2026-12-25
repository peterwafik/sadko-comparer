// Found by the live site check of 2026-12-24: old addresses, update bursts, backups, mixed languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { oldLink } from './old-links.mjs';
import { createProductQueue } from './product-queue.mjs';
import { backupDay } from './backup.mjs';
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const wait = ms => new Promise(r => setTimeout(r, ms));

const data = async () => ({ products: new Set(['814406761']), categories: [{ id: 38003882, name: 'ثلاجات' }, { id: 7, name: 'أجهزة صغيرة' }] });
const to = (p, q = '') => oldLink(p, new URLSearchParams(q), data);
test('old product and category addresses open the matching page', async () => {
  assert.equal(await to('/تليفزيون-بلوتو-43-p814406761'), '/product?id=814406761');
  assert.equal(await to('/shop/LED-TV-p814406761', 'srsltid=abc&page=2'), '/product?id=814406761&srsltid=abc');
  assert.equal(await to('/أفران/ثلاجات-c38003882', 'utm_source=fb'), '/category/38003882?utm_source=fb');
  assert.equal(await to('/ثلاجات'), '/category/38003882'); assert.equal(await to('/اجهزة-صغيره'), '/category/7');
});
test('named old pages, the icon and the old search', async () => {
  assert.equal(await to('/return-policy'), '/warranty'); assert.equal(await to('/contacts/index'), '/contact');
  assert.equal(await to('/favicon.ico'), '/assets/img/sadko-logo-256.png'); assert.equal(await to('/search', 'keyword=LG'), '/shop?q=LG');
});
test('a product no longer sold, and anything else, is still "not found"', async () => {
  for (const p of ['/x-p999999999', '/x-c999999999', '/nope', '/.env', '/api/x-p814406761', '/assets/a-p814406761', '/constructor', '//evil.com', '/shop/data/site.json', '/'])
    assert.equal(await to(p), null, p);
});
test('ordinary missing pages do not read the catalogue', async () => { await oldLink('/wp-login.php', null, () => { throw new Error('read'); }); });

test('a burst: each product read once at the end, two at a time, folders once', async () => {
  const reads = []; let on = 0, most = 0, folders = 0, changed = 0;
  const q = createProductQueue({ apply: async e => { on++; most = Math.max(most, on); await wait(2); reads.push(e.entityId); on--; }, folders: async () => { folders++; }, changed: () => { changed++; } });
  let last; for (let i = 0; i < 200; i++) last = q.add({ entityId: String(i % 20) });
  await last; assert.equal(new Set(reads).size, 20); assert.ok(reads.length <= 22, 'reads ' + reads.length); assert.equal(most, 2); assert.equal(folders, 1); assert.equal(changed, 2, 'the shop list is refreshed for the first edit and at the end, not 20 times'); assert.equal(q.size, 0);
});
test('a message that comes while its product is being read is not lost, nor read at the same time', async () => {
  const seen = []; let on = 0;
  const q = createProductQueue({ apply: async e => { assert.equal(++on, 1); await wait(5); seen.push(e.v); on--; }, folders: () => {}, changed: () => {} });
  q.add({ entityId: '1', v: 1 }); await wait(1); await q.add({ entityId: '1', v: 2 }); assert.deepEqual(seen, [1, 2]);
});
test('one failure does not stop the line; a long burst still refreshes the folders', async () => {
  let ok = 0, err = 0, folders = 0;
  const q = createProductQueue({ apply: async e => { await wait(3); if (e.entityId === '1') throw new Error('x'); ok++; }, folders: () => { folders++; }, changed: () => {}, foldersMs: 10, onError: () => { err++; } });
  let l; for (let i = 0; i < 20; i++) l = q.add({ entityId: String(i) }); await l; assert.equal(ok, 19); assert.equal(err, 1); assert.ok(folders >= 2);
  await q.add({ entityId: '1' }); assert.equal(err, 2);
});

test('backup: checked copies, once a day, two weeks kept, nothing else touched', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sk-bk-')), from = path.join(dir, 'data'), out = path.join(dir, 'daily'); mkdirSync(from);
  try {
    const d = new DatabaseSync(path.join(from, 'accounts.db')); d.exec("PRAGMA journal_mode=WAL; CREATE TABLE t(a); INSERT INTO t VALUES ('سارة')");      // still open, as on the live site
    writeFileSync(path.join(from, 'products.json'), '[]'); const day = i => Date.UTC(2026, 11, 1 + i, 12);
    assert.equal(backupDay({ from, to: out, now: day(0) }).files, 1); assert.equal(backupDay({ from, to: out, now: day(0) }).already, true);
    const c = new DatabaseSync(path.join(out, '2026-12-01', 'accounts.db'), { readOnly: true }); assert.equal(c.prepare('SELECT a FROM t').get().a, 'سارة'); c.close();
    mkdirSync(path.join(out, 'predeploy-x')); for (let i = 1; i < 17; i++) backupDay({ from, to: out, now: day(i) });
    const left = readdirSync(out).sort(); assert.equal(left.length, 15); assert.equal(left[0], '2026-12-04'); assert.ok(left.includes('predeploy-x'));
    d.close(); writeFileSync(path.join(from, 'broken.db'), 'not a database at all'.repeat(300));
    assert.throws(() => backupDay({ from, to: out, now: day(20) })); assert.ok(!existsSync(path.join(out, '2026-12-21')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the English cart, orders and checkout hold no Arabic sentence', () => {
  for (const f of ['cart.html', 'orders.html']) {
    const h = src(f), p = /<p class="empty" id="empty" hidden>([\s\S]*?)<\/p>/.exec(h)[1];
    assert.ok(!/[\u0600-\u06FF]/.test(p.replace(/<(a|span)[^>]*data-i18n="[^"]+"[^>]*>[^<]*<\/\1>/g, '')), f);
    for (const m of p.matchAll(/data-i18n="([^"]+)"/g)) assert.match(h, new RegExp('"' + m[1] + '": "'), f + ' ' + m[1]);
  }
  assert.match(src('assets/js/checkout.js'), /l: enTitle\(m\.title\)/);
});
test('wiring: the test address goes to the real site, but its /api/ still answers', () => {
  assert.match(src('compare-server.mjs'), /sslip\\\.io\$\/i\.test\([^\n]+ && !u\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(src('compare-server.mjs'), /await ready\(\{ fresh: !String\(req\.url\)\.startsWith\('\/api\/ecwid\/webhook'\) \}\)/);
  assert.match(src('404.html'), /<base href="\/">/); assert.match(src('assets/css/category.css'), /#shop-root, #product-root \{ min-height: 100vh/);
});
