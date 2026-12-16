/* Links to the old sadko-group.com (a WordPress site over the same Ecwid
   store) land on the matching page here. Ecwid ends each address with the
   product's or category's own id, which is the id this site uses. The
   addresses below are from that site's sitemap, 16 December 2026. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const SITE = new URL('../', import.meta.url);
const { redirects } = JSON.parse(readFileSync(new URL('vercel.json', SITE), 'utf8'));
function go(url) {
  const p = encodeURI(decodeURI(url));
  for (const r of redirects) {
    const m = new RegExp('^' + r.source + '$').exec(p);
    if (m) { assert.equal(r.permanent, true); return r.destination.replace(/\$(\d)/g, (_, n) => m[n]); }
  }
  return null;
}

test('old product and category links keep their id', () => {
  assert.equal(go('/shop/ثلاجة-كريازى-كلاسيك-KR350-2-p158285840'), '/product?id=158285840');
  assert.equal(go('/KAC18CH-تكييف-كريازى-حائطى-p199158734'), '/product?id=199158734');
  assert.equal(go('/shop/ثلاجات-c38003882'), '/category/38003882');
  assert.equal(go('/تليفزيونات-c38022381'), '/category/38022381');
});

test('the old site\'s other pages', () => {
  for (const [from, to] of [['/about-sadko', '/about'], ['/stores-location', '/showrooms'], ['/terms-conditions', '/terms'],
    ['/shipping-payment-info', '/delivery'], ['/return-policy', '/warranty'], ['/track-your-order', '/orders'],
    ['/account/favorites', '/saved'], ['/search', '/shop'], ['/ثلاجات', '/category/38003882']])
    assert.equal(go(from), to, from);
});

test('every destination exists, and no page of this site is redirected away', () => {
  for (const r of redirects) {
    const page = r.destination.split('?')[0];
    if (!page.includes('$')) assert.ok(existsSync(new URL('.' + page + '.html', SITE)), page);
  }
  const pages = readdirSync(SITE).filter(f => f.endsWith('.html')).map(f => '/' + f.slice(0, -5))
    .concat(readdirSync(new URL('category/', SITE)).map(f => '/category/' + f.slice(0, -5)),
      ['/', '/assets/img/sadko-logo-256.png', '/data/products.json', '/api/auth/me', '/data/uploads/pmvt8s8of3dfb99df.png']);
  for (const p of pages) assert.equal(go(p), null, p);
});
