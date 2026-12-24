/* ============================================================================
   SADKO analytics — the purchase funnel, per product and overall.
   ----------------------------------------------------------------------------
   Records how far each visitor gets down the buying journey, so the owner can
   see how much people interact with a product and where they drop off:

       view  →  save (like)  →  add_to_cart  →  checkout_start  →  purchase

   Events are keyed by an anonymous visitor id (a random token the browser keeps
   in localStorage) and, when the person is signed in, their user id too. No
   personal data is stored here — just which product, which step, and when.

   A second table records WHY people abandon a cart, captured by the 20-minute
   "still thinking about these?" prompt: a chosen reason (or free text), plus a
   snapshot of what was in the cart. That is the owner's most actionable signal.

   Storage is libSQL through engine/db.mjs (a local file in dev, Turso on
   Vercel). Every method that touches the database returns a Promise.
   ========================================================================== */

import { openDb, storeSpec } from './db.mjs';

/* The funnel, in order. Every event type must be one of these — a bad value can
   never reach the table. `purchase` is written server-side when an order lands. */
/* `visit` is one per browser session, carrying where the visitor came from
   (source / medium / campaign / landing page); it is not a funnel stage. */
export const EVENT_TYPES = ['visit', 'view', 'save', 'unsave', 'add_to_cart', 'remove_from_cart', 'checkout_start', 'purchase'];
// The ordered stages a dashboard funnel walks through (unsave/remove are signals, not stages).
export const FUNNEL_STAGES = ['view', 'save', 'add_to_cart', 'checkout_start', 'purchase'];

const MIGRATIONS = [{
  id: 1, name: 'analytics base',
  sql: `
  CREATE TABLE IF NOT EXISTS events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         TEXT NOT NULL,
    vid        TEXT,
    user_id    TEXT,
    product_id TEXT,
    type       TEXT NOT NULL,
    meta_json  TEXT
  );
  CREATE INDEX IF NOT EXISTS ev_product ON events(product_id, type);
  CREATE INDEX IF NOT EXISTS ev_type    ON events(type, at);
  CREATE INDEX IF NOT EXISTS ev_at      ON events(at);
  CREATE INDEX IF NOT EXISTS ev_vid     ON events(vid, type);

  CREATE TABLE IF NOT EXISTS abandon (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         TEXT NOT NULL,
    vid        TEXT,
    user_id    TEXT,
    reason     TEXT,
    note       TEXT,
    value      INTEGER,
    items_json TEXT
  );
  CREATE INDEX IF NOT EXISTS ab_at     ON abandon(at DESC);
  CREATE INDEX IF NOT EXISTS ab_reason ON abandon(reason);
  `,
}];

const RETENTION_DAYS = 400;   // a full year and the time to save its report (engine/report-archive.mjs); older rows are pruned on open (and by prune())

export async function openAnalytics(file) {
  const { spec, authToken } = storeSpec(file);
  const db = await openDb(spec, { authToken });
  await db.migrate('analytics', MIGRATIONS);

  const q = {
    insert:    db.prepare('INSERT INTO events (at,vid,user_id,product_id,type,meta_json) VALUES (?,?,?,?,?,?)'),
    insAband:  db.prepare('INSERT INTO abandon (at,vid,user_id,reason,note,value,items_json) VALUES (?,?,?,?,?,?,?)'),
    prune:     db.prepare('DELETE FROM events WHERE at < ?'),
    // distinct visitors that ever reached a stage (unique people, not raw hits).
    // COALESCE gives a per-row fallback key so events with no vid still count once.
    stageVisitors: db.prepare(`SELECT COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n FROM events WHERE type = ?`),
    stageHits:     db.prepare('SELECT COUNT(*) AS n FROM events WHERE type = ?'),
    sinceVisitors: db.prepare(`SELECT COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n FROM events WHERE type = ? AND at > ?`),
    perProduct:    db.prepare(`SELECT product_id AS id, type, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS people, COUNT(*) AS hits
                               FROM events WHERE product_id IS NOT NULL GROUP BY product_id, type`),
    oneProduct:    db.prepare(`SELECT type, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS people, COUNT(*) AS hits
                               FROM events WHERE product_id = ? GROUP BY type`),
    topByType:     db.prepare(`SELECT product_id AS id, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS people
                               FROM events WHERE type = ? AND product_id IS NOT NULL GROUP BY product_id ORDER BY people DESC LIMIT ?`),
    recentAband:   db.prepare('SELECT * FROM abandon ORDER BY id DESC LIMIT ?'),
    reasonAgg:     db.prepare('SELECT reason, COUNT(*) AS n FROM abandon GROUP BY reason ORDER BY n DESC'),
    countEvents:   db.prepare('SELECT COUNT(*) AS n FROM events'),
    countAband:    db.prepare('SELECT COUNT(*) AS n FROM abandon'),
    // traffic report: raw rows in a window, folded in memory (volumes are small)
    visitsSince:   db.prepare(`SELECT at, vid, meta_json FROM events WHERE type = 'visit' AND at > ? AND at <= ? ORDER BY at`),
    buysSince:     db.prepare(`SELECT at, vid, product_id, meta_json FROM events WHERE type = 'purchase' AND at > ? AND at <= ? ORDER BY at`),
    stageSince:    db.prepare(`SELECT substr(at,1,10) AS day, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n
                               FROM events WHERE type = ? AND at > ? AND at <= ? GROUP BY day`),
    firstVisit:    db.prepare(`SELECT MIN(at) AS at FROM events WHERE type = 'visit'`),
    firstStep:     db.prepare(`SELECT MIN(at) AS at FROM events WHERE type = ?`),
    productPeople: db.prepare(`SELECT product_id AS id, type, COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n FROM events
                               WHERE product_id IS NOT NULL AND type IN ('view','save','add_to_cart') AND at > ? AND at <= ? GROUP BY product_id, type`),
    stagePeople:   db.prepare(`SELECT COUNT(DISTINCT COALESCE(vid, 'e' || id)) AS n FROM events WHERE type = ? AND at > ? AND at <= ?`),
    cartSteps:     db.prepare(`SELECT at, vid, product_id, type, meta_json FROM events WHERE vid IS NOT NULL AND type IN ('add_to_cart','checkout_start','purchase') AND at > ? ORDER BY at`),
    abandSince:    db.prepare('SELECT at, reason, note, value FROM abandon WHERE at > ? AND at <= ? ORDER BY id DESC'),
  };

  const now = () => new Date().toISOString();
  const clip = (s, n) => s == null ? null : String(s).slice(0, n);

  const api = {
    /* ---- housekeeping: drop events older than the retention window ---- */
    async prune() {
      try { return (await q.prune.run(new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString())).changes; }
      catch (e) { return 0; }
    },

    /* ---- write ---- */
    async record({ vid, userId, productId, type, meta }) {
      if (!EVENT_TYPES.includes(type)) return { error: 'bad-type' };
      await q.insert.run(now(), clip(vid, 40), clip(userId, 40), clip(productId, 40), type,
        meta ? JSON.stringify(meta).slice(0, 500) : null);
      return { ok: true };
    },
    // Convenience used by the order route: one purchase event per line item, in one batch.
    // `ref` (the order number) ties the rows of one order together.
    async recordPurchase({ vid, userId, items, ref, guest }) {
      const at = now();
      const stmts = [];
      for (const it of (items || [])) {
        if (!it || !it.id) continue;
        const meta = { qty: it.qty || 1, price: it.price || 0 };
        if (ref) meta.ref = String(ref).slice(0, 40);
        if (guest) meta.guest = true;
        stmts.push(q.insert.bind(at, clip(vid, 40), clip(userId, 40), clip(it.id, 40), 'purchase',
          JSON.stringify(meta).slice(0, 500)));
      }
      if (!stmts.length) return { ok: true };
      await db.batch(stmts);
      return { ok: true };
    },
    async recordAbandon({ vid, userId, reason, note, value, items }) {
      await q.insAband.run(now(), clip(vid, 40), clip(userId, 40), clip(reason, 60), clip(note, 600),
        Math.round(Number(value) || 0), items ? JSON.stringify(items).slice(0, 4000) : null);
      return { ok: true };
    },

    /* ---- read: funnel ---- */
    async funnel(sinceIso) {
      const stages = await Promise.all(FUNNEL_STAGES.map(async type => {
        const [p, h] = await Promise.all([
          sinceIso ? q.sinceVisitors.get(type, sinceIso) : q.stageVisitors.get(type),
          q.stageHits.get(type),
        ]);
        return { stage: type, people: p.n, hits: h.n };
      }));
      // conversion of each stage relative to the first (views)
      const base = stages[0].people || 0;
      stages.forEach(s => { s.ofViews = base ? Math.round((s.people / base) * 100) : null; });
      return stages;
    },
    async productFunnel(productId) {
      const byType = {};
      (await q.oneProduct.all(String(productId))).forEach(r => { byType[r.type] = { people: r.people, hits: r.hits }; });
      return FUNNEL_STAGES.map(type => ({ stage: type, people: (byType[type] || {}).people || 0, hits: (byType[type] || {}).hits || 0 }));
    },
    // Map of productId -> {view, save, add_to_cart, checkout_start, purchase} people counts,
    // for decorating the admin product list. One query, folded in memory.
    async productStatsMap() {
      const m = {};
      (await q.perProduct.all()).forEach(r => {
        (m[r.id] || (m[r.id] = {}))[r.type] = r.people;
      });
      return m;
    },
    async topProducts(type, limit) { return q.topByType.all(type, Math.min(50, Math.max(1, limit || 8))); },

    /* ---- read: abandonment ---- */
    async abandonList(limit) {
      return (await q.recentAband.all(Math.min(500, Math.max(1, limit || 50)))).map(r => ({
        id: r.id, at: r.at, reason: r.reason, note: r.note, value: r.value,
        items: (() => { try { return JSON.parse(r.items_json || '[]'); } catch { return []; } })(),
        signedIn: !!r.user_id,
      }));
    },
    async abandonReasons() { return q.reasonAgg.all(); },

    /* ---- read: traffic and sales by day and by source ----
       Orders are credited to the visitor's latest visit at or before the
       purchase (last touch). A purchase with no known visit counts as
       "unknown", never guessed. Revenue is price × qty from the order lines,
       in EGP, before delivery and coupons. */
    async traffic(days) {
      const d = Math.min(365, Math.max(1, Math.round(Number(days) || 30))), end = Date.now();
      const cur = await api.trafficWindow(d, end);
      /* The same length of time just before, for the arrows. A number is only
         compared when it was already being counted for that whole time;
         otherwise the launch of the counter would look like growth. */
      const from = new Date(end - 2 * d * 86400000).toISOString();
      const [visit, order, view, cart, start] = await Promise.all([q.firstVisit.get(), ...['purchase', 'view', 'add_to_cart', 'checkout_start'].map(k => q.firstStep.get(k))]);
      const covered = { visitors: visit, visits: visit, orders: order, revenue: order, viewers: view, carted: cart, checkouts: start };
      cur.prev = null;
      if (Object.values(covered).some(f => f.at && f.at <= from)) {
        const p = (await api.trafficWindow(d, end - d * 86400000)).totals;
        cur.prev = Object.fromEntries(Object.entries(covered).map(([k, f]) => [k, f.at && f.at <= from ? p[k] : null]));
      }
      return cur;
    },
    async trafficWindow(d, end) {
      const till = new Date(end).toISOString();
      const since = new Date(end - d * 86400000).toISOString();
      const lookback = new Date(end - (d + 30) * 86400000).toISOString();
      const parse = j => { try { return JSON.parse(j || '{}') || {}; } catch { return {}; } };
      const [visits, buys, views, carts, checkouts] = await Promise.all([
        q.visitsSince.all(lookback, till), q.buysSince.all(since, till),
        q.stageSince.all('view', since, till), q.stageSince.all('add_to_cart', since, till), q.stageSince.all('checkout_start', since, till)]);
      const srcKey = m => (m.src || 'direct') + ' / ' + (m.med || 'none');
      const orderOf = (b, m) => m.ref || ((b.vid || '') + '@' + b.at);
      const byVid = new Map();                                   // vid -> its visits, oldest first
      const daily = new Map(), sources = new Map(), landings = new Map(), campaigns = new Map();
      const row = (map, key, field) => {
        if (!map.has(key)) map.set(key, { [field]: key, visitors: new Set(), visits: 0, orders: new Set(), revenue: 0 });
        return map.get(key);
      };
      const allVisitors = new Set();
      for (const v of visits) {
        const m = parse(v.meta_json);
        if (v.vid) { if (!byVid.has(v.vid)) byVid.set(v.vid, []); byVid.get(v.vid).push({ at: v.at, m }); }
        if (v.at <= since) continue;
        const who = v.vid || ('a' + v.at);
        allVisitors.add(who);
        const dr = row(daily, v.at.slice(0, 10), 'day'); dr.visitors.add(who); dr.visits++;
        const sr = row(sources, srcKey(m), 'source'); sr.visitors.add(who); sr.visits++;
        if (m.land) landings.set(m.land, (landings.get(m.land) || 0) + 1);
        if (m.cmp) { const cr = row(campaigns, m.cmp, 'campaign'); cr.visitors.add(who); cr.visits++; }
      }
      const allOrders = new Set();
      for (const b of buys) {
        const m = parse(b.meta_json), order = orderOf(b, m);
        const value = (Number(m.price) || 0) * (Number(m.qty) || 1);
        allOrders.add(order);
        const dr = row(daily, b.at.slice(0, 10), 'day'); dr.orders.add(order); dr.revenue += value;
        let src = 'unknown', cmp = null;
        for (const h of (b.vid && byVid.get(b.vid)) || []) if (h.at <= b.at) { src = srcKey(h.m); cmp = h.m.cmp || null; }
        const sr = row(sources, src, 'source'); sr.orders.add(order); sr.revenue += value;
        // the campaign of that same last visit, if its link carried one
        if (cmp) { const cr = row(campaigns, cmp, 'campaign'); cr.orders.add(order); cr.revenue += value; }
      }
      for (const [field, rows] of [['viewers', views], ['carted', carts], ['checkouts', checkouts]])
        for (const r of rows) row(daily, r.day, 'day')[field] = r.n;
      const fold = r => ({ ...r, visitors: r.visitors.size, orders: r.orders.size, revenue: Math.round(r.revenue) });
      const dailyRows = [...daily.values()].map(fold).sort((a, b) => (a.day < b.day ? -1 : 1));
      const sourceRows = [...sources.values()].map(fold).sort((a, b) => b.visitors - a.visitors || b.orders - a.orders);
      const sum = k => dailyRows.reduce((n, r) => n + (r[k] || 0), 0);
      const top = m => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([key, visits]) => ({ key, visits }));
      return {
        days: d, since,
        totals: { visitors: allVisitors.size, visits: sum('visits'), viewers: sum('viewers'), carted: sum('carted'),
                  checkouts: sum('checkouts'), orders: allOrders.size, revenue: sum('revenue') },
        daily: dailyRows, sources: sourceRows, landings: top(landings),
        campaigns: [...campaigns.values()].map(fold).sort((a, b) => b.orders - a.orders || b.visitors - a.visitors).slice(0, 20),
      };
    },

    /* ---- read: each product, and the sales that were lost ----
       People, not hits, for views, saves and carts; orders are distinct order
       numbers. engine/insights.mjs joins this to the catalogue. */
    async products(days) {
      const d = Math.min(365, Math.max(1, Math.round(Number(days) || 30))), end = Date.now();
      return { days: d, ...(await api.productsBetween(end - d * 86400000, end)) };
    },
    /* people who reached a step in a stretch of time, and when each step was first recorded (engine/report.mjs) */
    async people(type, from, to) { return (await q.stagePeople.get(type, new Date(from).toISOString(), new Date(to).toISOString())).n; },
    async firsts() { return Object.fromEntries(await Promise.all(EVENT_TYPES.map(async k => [k, (await q.firstStep.get(k)).at || null]))); },
    async visitsBetween(from, to) { return (await q.visitsSince.all(new Date(from).toISOString(), new Date(to).toISOString())).map(v => ({ at: v.at, vid: v.vid })); },
    async productsBetween(start, end) {
      const iso = t => new Date(t).toISOString();
      const parse = j => { try { return JSON.parse(j || '{}') || {}; } catch { return {}; } };
      const span = async (from, to) => {
        const [people, buys, view, save, cart] = await Promise.all([q.productPeople.all(from, to), q.buysSince.all(from, to), ...['view', 'save', 'add_to_cart'].map(k => q.stagePeople.get(k, from, to))]);
        const m = new Map(), row = id => { if (!m.has(id)) m.set(id, { id, view: 0, save: 0, add_to_cart: 0, refs: new Set(), units: 0, revenue: 0 }); return m.get(id); };
        for (const r of people) row(r.id)[r.type] = r.n;
        const refs = new Set(); let revenue = 0;
        for (const b of buys) {
          const x = parse(b.meta_json), qty = Number(x.qty) || 1, ref = x.ref || (b.vid || '') + '@' + b.at, r = row(b.product_id), worth = (Number(x.price) || 0) * qty;
          r.refs.add(ref); refs.add(ref); r.units += qty; r.revenue += worth; revenue += worth;
        }
        return { rows: [...m.values()].map(({ refs: s, ...r }) => ({ ...r, orders: s.size, revenue: Math.round(r.revenue) })),
          totals: { viewers: view.n, savers: save.n, carted: cart.n, orders: refs.size, revenue: Math.round(revenue) } };
      };
      const from = iso(start), till = iso(end), before = iso(2 * start - end);
      const cur = await span(from, iso(end)), firsts = await Promise.all(['view', 'save', 'add_to_cart', 'purchase'].map(k => q.firstStep.get(k)));
      const had = firsts.map(f => !!f.at && f.at <= before);
      let prev = null;
      if (had.some(Boolean)) { const p = (await span(before, from)).totals; prev = { viewers: had[0] ? p.viewers : null, savers: had[1] ? p.savers : null, carted: had[2] ? p.carted : null, orders: had[3] ? p.orders : null, revenue: had[3] ? p.revenue : null }; }
      /* A cart is "left" a day after the last thing went in, with no order since.
         There is no record of items taken out again, so each product counts once. */
      const carts = new Map();
      for (const e of await q.cartSteps.all(from)) {
        if (e.type === 'purchase') { carts.delete(e.vid); continue; }
        if (e.at > till) continue;                               // a later order still counts, a later cart does not
        if (e.type === 'checkout_start') { if (carts.has(e.vid)) carts.get(e.vid).checkout = true; continue; }
        if (!e.product_id) continue;
        const c = carts.get(e.vid) || { at: e.at, items: new Map(), checkout: false };
        c.at = e.at; c.items.set(e.product_id, Math.max(c.items.get(e.product_id) || 0, Math.min(20, Number(parse(e.meta_json).qty) || 1))); carts.set(e.vid, c);
      }
      const old = iso(Math.min(end, Date.now() - 86400000));
      const leftCarts = [...carts.values()].filter(c => c.at <= old).map(c => ({ checkout: c.checkout, items: [...c.items].map(([id, qty]) => ({ id, qty })) }));
      const reasons = new Map(), notes = [];
      for (const a of await q.abandSince.all(from, iso(end))) {
        const k = a.reason || 'none', r = reasons.get(k) || { reason: k, n: 0, value: 0 }; r.n++; r.value += a.value || 0; reasons.set(k, r);
        if (a.note && notes.length < 15) notes.push({ at: a.at, note: a.note, value: a.value || 0 });
      }
      return { rows: cur.rows.sort((a, b) => b.view - a.view || b.orders - a.orders), totals: cur.totals, prev, leftCarts, reasons: [...reasons.values()].sort((a, b) => b.n - a.n), notes };
    },

    async stats() {
      const [e, a] = await Promise.all([q.countEvents.get(), q.countAband.get()]);
      return { events: e.n, abandonments: a.n };
    },
    close() { db.close(); },
    raw: db,
  };

  await api.prune();
  return api;
}
