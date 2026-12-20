/* Home markers with nothing to sell are hidden (owner, 2026-12-20):
   assets/js/marker-stock.js decides, hotspots.js hides, index.html wires. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MS = require(path.join(SITE, 'assets', 'js', 'marker-stock.js'));
const core = require(path.join(SITE, 'assets', 'js', 'shop-core.js'));

const cats = [
  { id: '50318054', parentId: null },   // fans & coolers
  { id: '111', parentId: '50318054' },  // a sub-category
  { id: '222', parentId: null },        // an empty category
];
const products = [
  { id: 1, title: 'مروحة حائط 18 بوصة', categoryIds: ['111'], price: 1000 },
  { id: 2, title: 'دفاية زيت 9 ريشة', categoryIds: ['50318054'], price: 2000 },
];

test('links are read whatever form a saved copy used', () => {
  assert.deepEqual(MS.linkOf('soon?c=sound'), { kind: 'soon' });
  assert.deepEqual(MS.linkOf('/soon.html?cat=5&name=x'), { kind: 'soon' });
  assert.deepEqual(MS.linkOf('shop?cat=50318054&q=' + encodeURIComponent('دفاية')), { kind: 'shop', cat: '50318054', q: 'دفاية' });
  assert.deepEqual(MS.linkOf('./shop.html?cat=7'), { kind: 'shop', cat: '7', q: '' });
  assert.equal(MS.linkOf('product?id=1'), null);
  assert.equal(MS.linkOf('https://example.com/shop?cat=1'), null);
  assert.equal(MS.linkOf(''), null);
});

test('counts use the shop filter: sub-categories included, search word narrows', () => {
  assert.equal(MS.countFor('shop?cat=50318054', products, cats, core), 2);
  assert.equal(MS.countFor('shop?cat=50318054&q=دفاية', products, cats, core), 1);
  assert.equal(MS.countFor('shop?cat=50318054&q=مفرمة', products, cats, core), 0);
  assert.equal(MS.countFor('shop?cat=222', products, cats, core), 0);
  assert.equal(MS.countFor('soon?c=x', products, cats, core), null);
});

const sections = [{ id: 'living', hotspots: [
  { _ar: 'مراوح', href: 'shop?cat=50318054' },
  { _ar: 'دفايات', href: 'shop?cat=50318054&q=دفاية' },
  { _ar: 'أنظمة صوت', href: 'soon?c=sound' },
  { _ar: 'قسم فارغ', href: 'shop?cat=222' },
  { _ar: 'مفارم', href: 'shop?cat=50318054&q=مفرمة' },
  { _ar: 'منتج', href: 'product?id=1' },
] }];

test('soon links and empty shop links are hidden; stocked and other links stay', () => {
  const hidden = MS.emptyMarkers(sections, products, cats, core).map(e => e.key);
  assert.deepEqual(hidden, ['أنظمة صوت', 'قسم فارغ', 'مفارم']);
});

test('a marker with no link (empty or "#") is hidden', () => {
  assert.equal(MS.emptyByLink(''), true);
  assert.equal(MS.emptyByLink('#'), true);
  assert.equal(MS.emptyByLink(undefined), true);
  assert.equal(MS.emptyByLink('product?id=1'), false);
  assert.equal(MS.emptyByLink('shop?cat=1'), false);
});

test('a failed catalogue load hides only the soon links', () => {
  assert.deepEqual(MS.emptyMarkers(sections, [], cats, core).map(e => e.key), ['أنظمة صوت']);
  assert.deepEqual(MS.emptyMarkers(sections, null, null, core).map(e => e.key), ['أنظمة صوت']);
});

test('wiring: home page loads the modules and hides empty markers; hotspots treats them as cropped', () => {
  const index = readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const hs = readFileSync(path.join(SITE, 'assets', 'js', 'hotspots.js'), 'utf8');
  assert.match(index, /assets\/js\/shop-core\.js\?v=/);
  assert.match(index, /assets\/js\/marker-stock\.js\?v=/);
  assert.ok(index.indexOf('marker-stock.js') < index.indexOf('hotspots.js?v='), 'marker-stock loads before hotspots');
  assert.match(index, /MS\.emptyByLink\(h\.href\)\) h\._empty = true/);
  assert.match(index, /MS\.emptyMarkers\(SECTIONS, lite,/);
  assert.match(index, /api\.hideEmptyMarkers\(empty\)/);
  assert.match(hs, /empty: !!h\._empty/);
  assert.match(hs, /const out = p\.it\.empty \|\|/);
  assert.match(hs, /api\.hideEmptyMarkers = /);
});

test('old category/<id> links are counted like shop?cat=<id>', () => {
  assert.deepEqual(MS.linkOf('category/50318054'), { kind: 'shop', cat: '50318054', q: '' });
  assert.deepEqual(MS.linkOf('category/222.html'), { kind: 'shop', cat: '222', q: '' });
  assert.equal(MS.countFor('category/222', products, cats, core), 0);
  assert.equal(MS.countFor('category/50318054', products, cats, core), 2);
});

/* The live case found on 2026-12-20: the saved scenes copy still held old
   category pages (sound systems -> the TVs page, sewing machines -> small
   appliances). The site swaps those for the built-in link, which for an
   unstocked appliance is a soon link, so the marker must end up hidden. */
test('a saved old category link on an unstocked appliance is hidden, as on the site', () => {
  const SS = require(path.join(SITE, 'assets', 'js', 'scenes.js'));
  const builtins = [{ label: 'أنظمة صوت وترفيه', _ar: 'أنظمة صوت وترفيه', href: 'soon?c=sound' },
                    { label: 'تليفزيونات', _ar: 'تليفزيونات', href: 'shop?cat=50318054' }];
  const saved = [{ label: { ar: 'أنظمة صوت وترفيه' }, href: 'category/38022381' },
                 { label: { ar: 'تليفزيونات' }, href: 'category/38022381' }];
  const eff = saved.map((h, i) => SS.effectiveHref(h, SS.builtinFor(builtins, h, i)));
  assert.deepEqual(eff, ['soon?c=sound', 'shop?cat=50318054']);
  assert.equal(MS.emptyByLink(eff[0]), true);
  assert.equal(MS.emptyByLink(eff[1]), false);
  // a link the owner chose on purpose is kept as is
  assert.equal(SS.effectiveHref({ href: 'shop?cat=7' }, builtins[0]), 'shop?cat=7');
});

test('the home page keeps real soon links, so old saved links resolve to hidden', () => {
  const index = readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.match(index, /const SOON = key => 'soon\?c=' \+ key;/);
});

test('admin scene editor marks the points the site hides', () => {
  const admin = readFileSync(path.join(SITE, 'admin.html'), 'utf8');
  const ed = readFileSync(path.join(SITE, 'assets', 'js', 'admin', 'pages-site.js'), 'utf8');
  assert.match(admin, /assets\/js\/shop-core\.js\?v=/);
  assert.match(admin, /assets\/js\/marker-stock\.js\?v=/);
  assert.match(ed, /function stockOff\(sceneId, h, i\)/);
  assert.match(ed, /SS\.effectiveHref\(h, b\)/);
  assert.match(ed, /' pin--off'/);
  assert.match(ed, /chip--off/);
});
