/* What keeps a first visit to the shop fast (2026-12-16): fonts from this
   site, the shop data asked for with the page, and every change to the
   catalogue clearing the CDN copy that now lives for a day. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(path.join(SITE, f), 'utf8');
const pages = [...readdirSync(SITE).filter(f => f.endsWith('.html') && f !== '_preview.html'),
  ...readdirSync(path.join(SITE, 'category')).filter(f => f.endsWith('.html')).map(f => 'category/' + f)];

test('no page waits on a font server', () => {
  for (const f of [...pages, 'mkcategories.mjs']) {
    const html = read(f);
    assert.doesNotMatch(html, /<link[^>]+fonts\.(googleapis|gstatic)\.com/, f);
    assert.match(html, /assets\/css\/fonts\.css\?v=\d+/, f);
  }
});

test('every font fonts.css and the pages name is shipped', () => {
  const names = new Set([...read('assets/css/fonts.css').matchAll(/fonts\/([\w.-]+\.woff2)/g)].map(m => m[1]));
  assert.equal(names.size, 3);
  for (const f of pages) for (const m of read(f).matchAll(/assets\/fonts\/([\w.-]+\.woff2)/g)) names.add(m[1]);
  for (const n of names) assert.ok(existsSync(path.join(SITE, 'assets/fonts', n)), n);
});

test('the shop and category pages preload the data they read', () => {
  const feeds = f => [...read(f).matchAll(/<link rel="preload" as="fetch" href="([^"]+)" crossorigin>/g)].map(m => m[1]);
  assert.deepEqual(feeds('shop.html'), [...['categories', 'highlights', 'collections', 'shop'].map(n => `data/${n}.json`), 'assets/img/brands/logos.json']);
  assert.match(read('shop.html'), /'data\/products\.json' \+ \(.*'' : '\?lite=1'\)/);
  /* collections and shop.json are not read on a category page (shop.js boot) */
  for (const f of pages.filter(p => p.startsWith('category/')))
    assert.deepEqual(feeds(f), ['products', 'categories', 'highlights'].map(n => `../data/${n}.json`), f);
});

test('a catalogue change clears the CDN copy', () => {
  const src = read('compare-server.mjs');
  assert.match(src, /setHeader\('vercel-cache-tag', CATALOG_TAG\)/);
  assert.match(src, /dangerouslyDeleteByTag\(CATALOG_TAG\)/);
  assert.match(src, /const done = \(\) => catalogueChanged\(\);/);
});
