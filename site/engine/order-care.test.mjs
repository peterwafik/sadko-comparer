import test from 'node:test'; import assert from 'node:assert/strict'; import { mkdtempSync, rmSync, readFileSync } from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { openOrderCare, cleanReason, isOff, isDelivered, CANCEL_REASONS, reviewMail } from './order-care.mjs';
import { egyptMobile, validatePhone } from './accounts.mjs'; import { sectionOf } from './admin-perms.mjs'; import { validateGuestOrder } from './guest-orders.mjs';
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n'), DAY = 86400000;
const withDb = fn => () => { const d = mkdtempSync(path.join(os.tmpdir(), 'sk-care-')), c = openOrderCare(path.join(d, 'c.db')); try { fn(c); } finally { c.close(); rmSync(d, { recursive: true, force: true }); } };

test('phones: the forms people type, and nothing else', () => {
  for (const p of ['01012345678', '+201012345678', '00201012345678', '1012345678', '010 1234 5678', '010-1234-5678', '٠١٠١٢٣٤٥٦٧٨', '۰۱۰۱۲۳۴۵۶۷۸']) assert.equal(egyptMobile(p), '01012345678', p);
  for (const p of ['', '0101234567', '010123456789', '01312345678', '01,12345678', '0223456789', 'abc', '01612345678']) assert.equal(egyptMobile(p), '', p);
  assert.ok(validatePhone('')); assert.ok(!validatePhone('01,12345678'));
});
test('the checkout checks a phone by the same rule as the server', () => {
  const m = /function mobileOf\(v\) \{([\s\S]*?)\n    \}/.exec(src('assets/js/checkout.js')), f = new Function('v', m[1]);
  for (const p of ['01012345678', '+20 10 1234 5678', '٠١٥١٢٣٤٥٦٧٨', '01312345678', '0101234567', '01,12345678', '', '19140', '00201112345678', '(011) 1234 5678']) assert.equal(f(p), egyptMobile(p), p);
});
test('a guest order keeps an Arabic-digit phone as ordinary digits', () => {
  const r = validateGuestOrder({ name: 'سارة', email: 'a@b.co', phone: '٠١٠١٢٣٤٥٦٧٨', governorate: 'القاهرة', address: 'شارع ١ عمارة ٢ شقة ٣', floor: '1', payment: 'cod', items: [{ id: '1', title: 'x', price: 1, qty: 1 }] });
  assert.ok(r.ok, r.error); assert.equal(r.order.delivery.phone, '01012345678');
});
test('cancel reasons: valid ones only, other needs a note, portal labels match', withDb(c => {
  assert.equal(cleanReason('nope'), null); assert.equal(cleanReason('other', ' '), null); assert.equal(cleanReason('__proto__', 'abc'), null); assert.deepEqual(cleanReason('other', 'x\n y z'), { reason: 'other', note: 'x  y z' });
  c.setReason(5, cleanReason('cheaper'), 'a@b'); c.setReason('5', cleanReason('payment', 'n'), 'a@b'); assert.equal(c.reason('5').reason, 'payment'); assert.equal(c.reasons().get('5').note, 'n');
  c.clearReason(5); assert.equal(c.reason(5), null);
  const labels = /const CANCEL = \{([\s\S]*?)\n  \};/.exec(src('assets/js/admin/core.js'))[1]; assert.deepEqual([...labels.matchAll(/(\w+): \['/g)].map(m => m[1]), CANCEL_REASONS);
  assert.ok(isOff({ paymentStatus: 'CANCELLED' }) && isOff({ fulfillmentStatus: 'RETURNED' }) && !isOff({ fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID' }));
  assert.ok(isDelivered({ fulfillmentStatus: 'DELIVERED' }) && !isDelivered({ fulfillmentStatus: 'DELIVERED', paymentStatus: 'REFUNDED' }) && !isDelivered(null));
}));
test('asking: once, 3 to 21 days after delivery, never for old deliveries', withDb(c => {
  const t = Date.UTC(2026, 11, 1); c.ask('early'); c.seen(['old', 'early'], t); c.seen(['old', 'a', 'b'], t + DAY);
  assert.equal(c.dueAsk('old', t + 5 * DAY), null); assert.equal(c.dueAsk('early', t + 5 * DAY), null); assert.equal(c.dueAsk('a', t + 3 * DAY), null);
  const a = c.dueAsk('a', t + 4 * DAY); assert.match(a.token, /^[0-9a-f]{32}$/); assert.equal(c.dueAsk('a', t + 30 * DAY), null);
  c.markAsked('a', 'email'); assert.equal(c.dueAsk('a', t + 5 * DAY), null);
  c.submit('b', [{ id: '1', title: 'x' }], [{ id: '1', stars: 5 }]); assert.equal(c.dueAsk('b', t + 5 * DAY), null);
  assert.equal(c.ask('a').token, a.token); assert.equal(c.askByToken(a.token).order_id, 'a'); assert.equal(c.askByToken("' OR 1=1"), null);
}));
test('reviews: only what was bought, public only once published, a rewrite waits again', withDb(c => {
  const L = [{ id: '1', title: 'غسالة' }, { id: '2', title: 'ثلاجة' }];
  assert.equal(c.submit('o', L, [{ id: '1', stars: 4, text: 'جيدة', extra: 1 }, { id: '9', stars: 5 }, { id: '2', stars: 6 }, { id: '1', stars: 1 }], 'سارة'), 1);
  assert.equal(c.published('1').count, 0); const id = c.list()[0].id; assert.ok(!c.setStatus(id, 'bad')); assert.ok(c.setStatus(id, 'on', 'a'));
  assert.deepEqual([c.published('1').count, c.published('1').average], [1, 4]); assert.deepEqual(Object.keys(c.published('1').items[0]).sort(), ['at', 'name', 'stars', 'text']);
  c.submit('o', L, [{ id: '1', stars: 4, text: 'جيدة' }, { id: '2', stars: 5 }], 'سارة'); assert.equal(c.published('1').count, 1, 'an unchanged review stays published'); assert.equal(c.published('2').count, 0);
  c.submit('o', L, [{ id: '1', stars: 2 }], ''); assert.equal(c.published('1').count, 0); assert.equal(c.list().length, 2);
  assert.equal(c.submit('o', L, 'x'), 0); assert.equal(c.submit('o', L, null), 0);
}));
test('wiring: permissions, private link kept out of the address, no pretend review form', () => {
  assert.equal(sectionOf('reviews'), 'customers'); assert.equal(sectionOf('reviews/asks/1', 'POST'), 'customers'); assert.equal(sectionOf('store/orders/cancelled', 'POST'), 'orders');
  const h = src('review.html'); assert.ok(h.indexOf('history.replaceState') < h.indexOf('assets/js/')); assert.match(h, /noindex/); assert.doesNotMatch(src('assets/js/product.js'), /revForm|St\.reviews/);
  assert.match(reviewMail('https://x/#k=1').text, /https:\/\/x\/#k=1/); assert.match(src('../.gitignore'), /order-care\.db\*/);
  for (const f of ['review.html', 'assets/js/review.js', 'assets/js/admin/pages-reviews.js', 'engine/order-care.mjs']) assert.doesNotMatch(src(f), /—/, f);
});
