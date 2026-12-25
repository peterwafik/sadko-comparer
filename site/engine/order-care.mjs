/* ============================================================================
   After the order: why it was cancelled, and what the buyer thought of it.

   data/order-care.db holds three small tables:
     · cancel_reasons  one per cancelled order (Ecwid has no field for this)
     · review_asks     one per delivered order: its private review link, and
                       when the customer was asked
     · reviews         one per product per order; nothing is public until staff
                       publish it
   No phone, e-mail or address is kept here: they stay on the order in Ecwid.
   ========================================================================== */
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export const CANCEL_REASONS = ['changed_mind', 'no_answer', 'cheaper', 'delivery_fee', 'delivery_time', 'out_of_stock',
                               'payment', 'wrong_item', 'faulty', 'duplicate', 'other'];
const OFF_PAY = new Set(['CANCELLED', 'REFUNDED']), OFF_FUL = new Set(['WILL_NOT_DELIVER', 'RETURNED']);
export const isOff = o => !!o && (OFF_PAY.has(o.paymentStatus) || OFF_FUL.has(o.fulfillmentStatus));
export const isDelivered = o => !!o && o.fulfillmentStatus === 'DELIVERED' && !isOff(o);

const DAY = 86400000;
const line = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e]+/g, ' ').trim().slice(0, n);

/* A reason as it may be saved, or null. "Other" says nothing without a note. */
export function cleanReason(reason, note) {
  const r = String(reason || ''), n = line(note, 300);
  return CANCEL_REASONS.includes(r) && (r !== 'other' || n.length >= 3) ? { reason: r, note: n } : null;
}

export function openOrderCare(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS cancel_reasons(order_id TEXT PRIMARY KEY, reason TEXT NOT NULL, note TEXT, by_admin TEXT, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS review_asks(order_id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, seen_at TEXT NOT NULL,
      old INTEGER NOT NULL DEFAULT 0, asked_at TEXT, via TEXT);
    CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, product_id TEXT NOT NULL, title TEXT,
      stars INTEGER NOT NULL, body TEXT, name TEXT, status TEXT NOT NULL DEFAULT 'new', at TEXT NOT NULL, by_admin TEXT, UNIQUE(order_id, product_id));
    CREATE INDEX IF NOT EXISTS reviews_product ON reviews(product_id, status);`);
  const q = {
    reasonSet: db.prepare('INSERT INTO cancel_reasons VALUES(?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET reason=excluded.reason, note=excluded.note, by_admin=excluded.by_admin, at=excluded.at'),
    reasonDel: db.prepare('DELETE FROM cancel_reasons WHERE order_id=?'), reason: db.prepare('SELECT reason, note, by_admin AS by, at FROM cancel_reasons WHERE order_id=?'),
    reasons: db.prepare('SELECT order_id AS id, reason, note FROM cancel_reasons'),
    old: db.prepare('UPDATE review_asks SET old=1 WHERE order_id=?'), ask: db.prepare('SELECT * FROM review_asks WHERE order_id=?'), byToken: db.prepare('SELECT * FROM review_asks WHERE token=?'),
    askAdd: db.prepare('INSERT OR IGNORE INTO review_asks(order_id, token, seen_at, old) VALUES(?,?,?,?)'), asked: db.prepare('UPDATE review_asks SET asked_at=?, via=? WHERE order_id=?'),
    put: db.prepare(`INSERT INTO reviews(order_id, product_id, title, stars, body, name, at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(order_id, product_id)
      DO UPDATE SET stars=excluded.stars, body=excluded.body, name=excluded.name, at=excluded.at, status='new', by_admin=NULL
      WHERE stars<>excluded.stars OR body<>excluded.body OR name<>excluded.name`),        // sent again unchanged: stays published
    ofOrder: db.prepare('SELECT product_id AS id, stars, body AS text, name FROM reviews WHERE order_id=?'),
    shown: db.prepare("SELECT stars, body AS text, name, at FROM reviews WHERE product_id=? AND status='on' ORDER BY at DESC LIMIT 50"),
    sum: db.prepare("SELECT COUNT(*) AS n, AVG(stars) AS avg FROM reviews WHERE product_id=? AND status='on'"),
    list: db.prepare('SELECT id, order_id AS orderId, product_id AS productId, title, stars, body AS text, name, status, at FROM reviews ORDER BY at DESC LIMIT 500'),
    status: db.prepare('UPDATE reviews SET status=?, by_admin=? WHERE id=?'),
  };
  const now = () => new Date().toISOString();
  const ask = (id, t = now(), old = 0) => { q.askAdd.run(String(id), randomBytes(16).toString('hex'), t, old); return q.ask.get(String(id)); };
  return {
    setReason(id, r, by) { q.reasonSet.run(String(id), r.reason, r.note, by || null, now()); },
    clearReason(id) { q.reasonDel.run(String(id)); },
    reason: id => q.reason.get(String(id)) || null,
    reasons: () => new Map(q.reasons.all().map(r => [String(r.id), { reason: r.reason, note: r.note }])),

    /* The review link of a delivered order; made the first time it is needed. */
    ask,
    askByToken: k => (/^[0-9a-f]{32}$/.test(String(k || '')) ? q.byToken.get(String(k)) || null : null),
    markAsked(id, via) { ask(id); q.asked.run(now(), line(via, 20), String(id)); },
    /* Notes the orders seen as delivered. Whatever was already delivered the
       first time this ever runs is marked old, so turning the e-mails on does
       not write to customers about orders from weeks ago. */
    seen(ids, at = Date.now()) {
      const first = db.prepare('PRAGMA user_version').get().user_version === 0;
      for (const id of ids) { ask(id, new Date(at).toISOString(), first ? 1 : 0); if (first) q.old.run(String(id)); }
      if (first) db.exec('PRAGMA user_version = 1');
    },
    /* Delivered 3 to 21 days ago, not asked and not yet reviewed. */
    dueAsk(id, at = Date.now()) {
      const a = q.ask.get(String(id)); if (!a || a.old || a.asked_at) return null;
      const age = at - Date.parse(a.seen_at);
      return age >= 3 * DAY && age <= 21 * DAY && !q.ofOrder.all(String(id)).length ? a : null;
    },

    /* lines: what the order really holds; anything else sent is dropped. */
    submit(orderId, lines, items, name) {
      const by = new Map(lines.filter(l => l.id).map(l => [String(l.id), l])); let n = 0;
      for (const i of (Array.isArray(items) ? items : []).slice(0, 60)) {
        const l = by.get(String(i && i.id)), stars = Number(i && i.stars);
        if (!l || !Number.isInteger(stars) || stars < 1 || stars > 5) continue;
        by.delete(String(l.id));
        q.put.run(String(orderId), String(l.id), line(l.title, 300), stars, text(i.text, 600), line(name, 40), now()); n++;
      }
      return n;
    },
    ofOrder: id => q.ofOrder.all(String(id)),
    published(pid) { const s = q.sum.get(String(pid)); return { count: s.n, average: s.n ? Math.round(s.avg * 10) / 10 : null, items: q.shown.all(String(pid)) }; },
    list: () => q.list.all(),
    setStatus: (id, status, by) => ['on', 'off', 'new'].includes(status) && q.status.run(status, by || null, Number(id)).changes > 0,
    close: () => db.close(),
  };
}

/* The e-mail that asks. Arabic first, then English: the order does not say
   which language the customer reads. */
export function reviewMail(link) {
  return { subject: 'رأيك يهمنا | How was your order from SADKO?',
    text: 'شكراً لشرائك من صادكو. نتمنى أن يكون الجهاز قد وصلك بحالة جيدة.\nقيّم ما اشتريته فى دقيقة واحدة من هنا:\n' + link +
      '\nإذا واجهتك أى مشكلة، اتصل بنا على 19140.\n\n----\n\nThank you for buying from SADKO. We hope everything arrived in good condition.\nRate what you bought, it takes a minute:\n' + link +
      '\nIf anything is wrong, please call us on 19140.\n' };
}
