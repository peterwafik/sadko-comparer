/* ============================================================================
   SADKO alerts: the few things worth interrupting someone for.
   ----------------------------------------------------------------------------
     no-orders   no website order for a day, or for twice the usual gap when
                 the shop normally sells less often than that
     checkout    orders the site itself refused or failed to take
     stuck       people start checkout and nobody finishes
     stock       products people are looking at that cannot be bought
     store       the site cannot reach Ecwid, or orders are not getting there
   Only an error CODE is stored for a refused order: never a name, a phone, an
   address or what was in the cart.
   ========================================================================== */
import { outOf, cleanName } from './insights.mjs';

const MIGRATIONS = [{
  id: 1, name: 'alerts base',
  sql: `
  CREATE TABLE IF NOT EXISTS order_problems (at TEXT NOT NULL, code TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS op_at ON order_problems(at);
  CREATE TABLE IF NOT EXISTS alerts_sent (id TEXT PRIMARY KEY, at TEXT NOT NULL);`,
}];
const HOUR = 3600000, DAY = 24 * HOUR;

// the site could not take the order: one is already too many
const FAULTS = { 'catalogue-unavailable': ['تعذّر تأكيد الأسعار', 'prices could not be confirmed'], unavailable: ['الطلب كان غير متاح', 'ordering was unavailable'],
  crash: ['خطأ فى الموقع', 'the site crashed'] };
// normal once in a while, a problem when it keeps happening
const BLOCKS = { 'insufficient-stock': ['الكمية غير متاحة', 'not enough stock'], 'item-unavailable': ['صنف لم يعد متاحاً', 'an item is no longer sold'],
  'bad-payment': ['طريقة دفع مرفوضة', 'payment method refused'], 'too-many': ['محاولات كثيرة من نفس الاتصال', 'too many tries from one connection'],
  'bad-phone': ['رقم الموبايل مرفوض', 'mobile number refused'], 'bad-phone2': ['رقم الهاتف الإضافى مرفوض', 'second number refused'], 'bad-address': ['العنوان مرفوض', 'address refused'],
  'bad-email': ['البريد مرفوض', 'e-mail refused'], 'bad-name': ['الاسم مرفوض', 'name refused'], 'bad-governorate': ['المحافظة غير مختارة', 'no governorate chosen'] };
const BLOCK_MIN = 5, START_MIN = 10, VIEW_MIN = 5;

const ago = (h, en) => { const d = Math.floor(h / 24); return h < 48 ? h + (en ? ' hours' : ' ساعة') : en ? d + ' days' : d === 2 ? 'يومين' : d <= 10 ? d + ' أيام' : d + ' يوماً'; };

/* The rules, on plain numbers. Returns [{ id, level, title:[ar,en], text:[ar,en], href, items? }] */
export function rules({ now, orders, problems, checkout, products, store }) {
  const out = [];
  if (store) {
    if (store.failing) out.push({ id: 'store', level: 'bad', href: '#/dashboard', title: ['الموقع لا يصل إلى إكويد', 'The site cannot reach Ecwid'],
      text: ['قد تكون الأسعار والمخزون قديمة. آخر خطأ: ' + store.failing, 'Prices and stock may be out of date. Last error: ' + store.failing] });
    if (store.parked) out.push({ id: 'parked', level: 'bad', href: '#/orders', title: ['طلبات لم تصل إلى إكويد: ' + store.parked, store.parked + ' order(s) did not reach Ecwid'],
      text: ['توقفت المحاولات التلقائية. افتح الطلبات وأعد الإرسال.', 'Automatic retries have stopped. Open Orders and resend.'] });
  }
  const count = {}; for (const p of problems || []) count[p.code] = (count[p.code] || 0) + p.n;
  const list = (map, min) => Object.keys(map).filter(k => (count[k] || 0) >= min).sort((a, b) => count[b] - count[a]);
  const words = (keys, map) => [0, 1].map(i => keys.map(k => map[k][i] + ' (' + count[k] + ')').join(i ? ', ' : '، '));
  const bad = list(FAULTS, 1), blocked = list(BLOCKS, BLOCK_MIN);
  if (bad.length) { const w = words(bad, FAULTS); out.push({ id: 'checkout-fault', level: 'bad', href: '#/orders', title: ['عملاء لم يتمكنوا من إتمام الطلب', 'Customers could not place an order'],
    text: ['الموقع لم يقبل طلبات فى آخر 24 ساعة: ' + w[0], 'The site failed to take orders in the last 24 hours: ' + w[1]] }); }
  if (blocked.length) { const w = words(blocked, BLOCKS); out.push({ id: 'checkout-block', level: 'warn', href: '#/orders', title: ['طلبات تُرفض كثيراً عند الإتمام', 'Many orders are being refused at checkout'],
    text: ['فى آخر 24 ساعة: ' + w[0], 'In the last 24 hours: ' + w[1]] }); }
  if (checkout && checkout.started >= START_MIN && !checkout.orders) out.push({ id: 'stuck', level: 'bad', href: '#/insights', title: ['يبدأون الطلب ولا يكمله أحد', 'People start checkout and nobody finishes'],
    text: ['عدد من بدأوا الطلب فى آخر 24 ساعة: ' + checkout.started + '، ولم يُسجل أى طلب. جرّب إتمام طلب بنفسك.', checkout.started + ' people started checkout in the last 24 hours and no order was placed. Try placing one yourself.'] });
  if (orders && orders.last) {
    const gap = now - Date.parse(orders.last), usual = orders.recent ? 28 * DAY / orders.recent : null;
    if (gap >= Math.max(DAY, usual ? 2 * usual : 0)) {
      const h = Math.floor(gap / HOUR), pace = orders.recent ? ['عدد الطلبات المعتاد كل 28 يوماً: ' + orders.recent + '. ', 'Usual pace lately: ' + orders.recent + ' orders per 28 days. '] : ['', ''];
      out.push({ id: 'no-orders', level: usual && gap >= 3 * usual ? 'bad' : 'warn', href: '#/traffic?d=7', title: ['لا طلبات من الموقع منذ ' + ago(h, false), 'No website orders for ' + ago(h, true)],
        text: [pace[0] + 'عدد الزوار منذ آخر طلب: ' + (orders.visitors || 0) + '.', pace[1] + (orders.visitors || 0) + ' people visited in that time.'] });
    }
  }
  const gone = (products || []).filter(p => p.people >= VIEW_MIN).slice(0, 20).filter(p => p.product && p.product.enabled !== false && outOf(p.product));
  if (gone.length) out.push({ id: 'stock', level: 'warn', href: '#/insights', title: ['منتجات مطلوبة نفدت من المخزون: ' + gone.length, gone.length + ' popular product(s) out of stock'],
    text: ['من أكثر المنتجات مشاهدة فى آخر 14 يوماً:', 'Among the most viewed products of the last 14 days:'], items: gone.slice(0, 5).map(p => ({ id: p.id, title: cleanName(p.product.title), people: p.people })) });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}

export async function openAlerts(db) {
  await db.migrate('alerts', MIGRATIONS);
  const q = {
    add: db.prepare('INSERT INTO order_problems (at, code) VALUES (?, ?)'),
    since: db.prepare('SELECT code, COUNT(*) AS n FROM order_problems WHERE at > ? GROUP BY code'),
    prune: db.prepare('DELETE FROM order_problems WHERE at < ?'),
    sent: db.prepare('SELECT id FROM alerts_sent'), mark: db.prepare('INSERT OR REPLACE INTO alerts_sent (id, at) VALUES (?, ?)'), clear: db.prepare('DELETE FROM alerts_sent WHERE id = ?'),
    last: db.prepare("SELECT MAX(at) AS at FROM events WHERE type = 'purchase'"),
    recent: db.prepare("SELECT COUNT(DISTINCT COALESCE(json_extract(meta_json, '$.ref'), 'e' || id)) AS n FROM events WHERE type = 'purchase' AND at > ? AND at <= ?"),
    people: db.prepare("SELECT COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n FROM events WHERE type = ? AND at > ?"),
    seen: db.prepare("SELECT product_id AS id, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS people FROM events WHERE type IN ('view','add_to_cart') AND product_id IS NOT NULL AND at > ? GROUP BY product_id ORDER BY people DESC LIMIT 40"),
  };
  const iso = t => new Date(t).toISOString();
  const api = {
    /* a POST to an order route that was refused; `status` decides what an unnamed failure means */
    async problem(status, code) {
      if (status < 400 || status === 401 || status === 403) return;
      const c = FAULTS[code] || BLOCKS[code] ? code : status >= 500 ? 'crash' : null;
      if (c) await q.add.run(iso(Date.now()), c);
    },
    async problemsBetween(from, to) { return db.prepare('SELECT code, COUNT(*) AS n FROM order_problems WHERE at >= ? AND at < ? GROUP BY code ORDER BY n DESC').all(from, to); },
    async prune() { await q.prune.run(iso(Date.now() - 400 * DAY)); },
    async check({ catalogue = [], store = null, now = Date.now() } = {}) {
      const day = iso(now - DAY), last = (await q.last.get()).at || null;
      const [problems, started, bought, seen, recent, visitors] = await Promise.all([q.since.all(day), q.people.get('checkout_start', day), q.people.get('purchase', day), q.seen.all(iso(now - 14 * DAY)),
        last ? q.recent.get(iso(Date.parse(last) - 28 * DAY), last) : { n: 0 }, last ? q.people.get('visit', last) : { n: 0 }]);
      const by = new Map(catalogue.map(p => [String(p.id), p]));
      return rules({ now, orders: { last, recent: recent.n, visitors: visitors.n }, problems, checkout: { started: started.n, orders: bought.n },
        products: seen.map(r => ({ ...r, product: by.get(String(r.id)) || null })), store });
    },
    /* The alerts not e-mailed yet. One that has cleared is forgotten, so it is sent again if it returns. */
    async fresh(list) {
      const had = new Set((await q.sent.all()).map(r => r.id)), on = new Set(list.map(a => a.id));
      for (const id of had) if (!on.has(id)) await q.clear.run(id);
      return list.filter(a => !had.has(a.id));
    },
    async markSent(list) { for (const a of list) await q.mark.run(a.id, iso(Date.now())); },
  };
  await api.prune();
  return api;
}
