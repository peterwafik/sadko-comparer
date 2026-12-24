/* ============================================================================
   SADKO visitor behaviour: page views, time, scroll depth, click heat maps.
   ----------------------------------------------------------------------------
   First-party, so the whole team can read it inside the admin portal without a
   Google or Microsoft login (Clarity has no way to export or embed a heat map).

   What is stored is deliberately thin:
     page_views  one row per page opened: page, device, browser, time, scroll
     clicks      page, device, WHICH element (a CSS path) and where inside it.
                 No visitor id, no text, nothing typed.
     acts        daily counters: shop searches, hotline and WhatsApp taps
   Clicks are never taken on personal pages (cart, checkout, account, orders).
   ========================================================================== */

const MIGRATIONS = [{
  id: 1, name: 'behaviour base',
  sql: `
  CREATE TABLE IF NOT EXISTS page_views (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, seen TEXT NOT NULL, page TEXT NOT NULL, dev TEXT NOT NULL,
    browser TEXT, vid TEXT, sid TEXT, fresh INTEGER NOT NULL DEFAULT 0, depth INTEGER, secs INTEGER
  );
  CREATE INDEX IF NOT EXISTS pv_at ON page_views(at);
  CREATE INDEX IF NOT EXISTS pv_seen ON page_views(seen);
  CREATE TABLE IF NOT EXISTS clicks (
    at TEXT NOT NULL, page TEXT NOT NULL, dev TEXT NOT NULL, sel TEXT NOT NULL,
    rx INTEGER NOT NULL, ry INTEGER NOT NULL, rage INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ck_page ON clicks(page, dev, at);
  CREATE TABLE IF NOT EXISTS acts (
    day TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind, key)
  );`,
}];

const KEEP_DAYS = 400, KEEP_CLICKS = 180;   // page views: a full year for the yearly report; clicks (heat maps) are far more rows
export const DEVICES = ['phone', 'tablet', 'desktop'];
const ACTS = ['search', 'search0', 'phone', 'whatsapp'];     // search0: a search that found nothing
// Pages that show a person's own things: counted, but never where they click.
export const PRIVATE_PAGES = ['/cart', '/checkout', '/account', '/orders', '/saved'];

export function cleanPage(p) {
  let s = String(p || '').split(/[?#]/)[0].replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  if (s === '/index') s = '/';
  return /^\/([a-z0-9_-]{1,40}(\/[a-z0-9_-]{1,40})?)?$/i.test(s) ? s : null;
}
export function browserOf(ua) {
  const s = String(ua || '');
  if (/FBAN|FBAV|FB_IAB/.test(s)) return 'Facebook app';
  if (/Instagram/.test(s)) return 'Instagram app';
  if (/Edg/.test(s)) return 'Edge';
  if (/OPR|Opera/.test(s)) return 'Opera';
  if (/SamsungBrowser/.test(s)) return 'Samsung Internet';
  if (/Firefox|FxiOS/.test(s)) return 'Firefox';
  if (/Chrome|CriOS/.test(s)) return 'Chrome';
  if (/Safari/.test(s)) return 'Safari';
  return 'Other';
}
/* A search is kept as typed, unless it looks like personal data. */
export function cleanSearch(q) {
  const s = String(q || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);
  if (s.length < 2 || /@/.test(s)) return null;
  if ((s.match(/[0-9٠-٩]/g) || []).length >= 8) return null;     // a phone or ID number
  return s;
}
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
const token = v => (/^[a-z0-9]{6,40}$/i.test(String(v || '')) ? String(v) : null);
/* Egypt's clock: "busy hours" must mean the shop's own hours. */
const CAIRO = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });
const WEEK = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export async function openBehaviour(db) {
  await db.migrate('behaviour', MIGRATIONS);
  const q = {
    view: db.prepare(`INSERT INTO page_views (id,at,seen,page,dev,browser,vid,sid,fresh,depth,secs) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET seen=excluded.seen, depth=MAX(COALESCE(page_views.depth,excluded.depth),COALESCE(excluded.depth,page_views.depth)),
        secs=MAX(COALESCE(page_views.secs,excluded.secs),COALESCE(excluded.secs,page_views.secs)) WHERE page_views.page = excluded.page`),
    click: db.prepare('INSERT INTO clicks (at,page,dev,sel,rx,ry,rage) VALUES (?,?,?,?,?,?,?)'),
    act: db.prepare('INSERT INTO acts (day,kind,key,n) VALUES (?,?,?,1) ON CONFLICT(day,kind,key) DO UPDATE SET n = n + 1'),
    views: db.prepare('SELECT at,page,dev,browser,vid,sid,fresh,depth,secs FROM page_views WHERE at > ? AND at <= ?'),
    first: db.prepare('SELECT MIN(at) AS at FROM page_views'),
    live: db.prepare('SELECT page, COUNT(DISTINCT COALESCE(vid,id)) AS n FROM page_views WHERE seen > ? GROUP BY page ORDER BY n DESC LIMIT 10'),
    liveAll: db.prepare('SELECT COUNT(DISTINCT vid) AS n FROM page_views WHERE seen > ?'),
    actsSince: db.prepare('SELECT kind, key, SUM(n) AS n FROM acts WHERE day > ? AND day <= ? GROUP BY kind, key ORDER BY n DESC'),
    pages: db.prepare('SELECT page, dev, COUNT(*) AS n FROM clicks WHERE at > ? GROUP BY page, dev ORDER BY n DESC'),
    points: db.prepare(`SELECT sel, (rx/25)*25 AS x, (ry/25)*25 AS y, COUNT(*) AS n FROM clicks
      WHERE page = ? AND dev = ? AND at > ? GROUP BY sel, x, y ORDER BY n DESC LIMIT 4000`),
    sels: db.prepare(`SELECT sel, COUNT(*) AS n, SUM(rage) AS rage FROM clicks WHERE page = ? AND dev = ? AND at > ? GROUP BY sel ORDER BY n DESC LIMIT 300`),
    total: db.prepare('SELECT COUNT(*) AS n FROM clicks WHERE page = ? AND dev = ? AND at > ?'),
    depths: db.prepare('SELECT depth, COUNT(*) AS n FROM page_views WHERE page = ? AND dev = ? AND at > ? AND depth > 0 GROUP BY depth'),
  };
  const since = days => new Date(Date.now() - Math.min(365, Math.max(1, Math.round(Number(days) || 30))) * 86400000).toISOString();

  const api = {
    /* One beacon from assets/js/tags.js. Everything is checked here: the
       endpoint is public. */
    async record(b, ua) {
      const page = cleanPage(b && b.page), id = token(b && b.id);
      if (!page || !id || !DEVICES.includes(b.dev)) return { error: 'bad-input' };
      const now = new Date().toISOString(), day = now.slice(0, 10), stmts = [];
      stmts.push(q.view.bind(id, now, now, page, b.dev, browserOf(ua), token(b.vid), token(b.sid), b.fresh ? 1 : 0,
        b.depth == null ? null : int(b.depth, 0, 100), b.secs == null ? null : int(b.secs, 0, 3600)));
      if (!PRIVATE_PAGES.includes(page)) for (const c of (Array.isArray(b.clicks) ? b.clicks : []).slice(0, 40)) {
        const sel = String((c && c.s) || ''), x = int(c && c.x, 0, 1000), y = int(c && c.y, 0, 1000);
        if (!sel || sel.length > 240 || /[<>{}]/.test(sel.replace(/ > /g, ' ')) || x == null || y == null) continue;
        stmts.push(q.click.bind(now, page, b.dev, sel, x, y, c.r ? 1 : 0));
      }
      for (const a of (Array.isArray(b.acts) ? b.acts : []).slice(0, 10)) {
        if (!a || !ACTS.includes(a.k)) continue;
        const key = /^search/.test(a.k) ? cleanSearch(a.v) : a.k;
        if (key) stmts.push(q.act.bind(day, a.k, key));
      }
      await db.batch(stmts);
      return { ok: true };
    },

    async prune() {
      const cut = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString();
      await db.prepare('DELETE FROM page_views WHERE at < ?').run(cut);
      await db.prepare('DELETE FROM clicks WHERE at < ?').run(new Date(Date.now() - KEEP_CLICKS * 86400000).toISOString());
      await db.prepare('DELETE FROM acts WHERE day < ?').run(cut.slice(0, 10));
    },

    async report(days) {
      const cur = await api.reportWindow(days, 0), n = Math.min(365, Math.max(1, Math.round(Number(days) || 30)));
      // the same length of time just before, only when all of it was recorded (and kept)
      const first = (await q.first.get()).at;
      const covered = first && first <= new Date(Date.now() - 2 * n * 86400000).toISOString();
      cur.prev = covered ? (({ views, people, fresh, sessions, pagesPerVisit, avgSecs, bounced, phone, whatsapp }) => ({ views, people, fresh, sessions, pagesPerVisit, avgSecs, bounced, phone, whatsapp }))(await api.reportWindow(n, n)) : null;
      return cur;
    },
    /* searches that found nothing, with how often each was tried */
    async noResults(days) { return api.noResultsBetween(since(days), new Date().toISOString()); },
    async firstView() { return (await q.first.get()).at || null; },
    async noResultsBetween(from, till) {
      const rows = await q.actsSince.all(from.slice(0, 10), till.slice(0, 10)), sum = k => rows.filter(r => r.kind === k).reduce((n, r) => n + r.n, 0);
      return { rows: rows.filter(r => r.kind === 'search0').slice(0, 50).map(r => ({ key: r.key, n: r.n })), none: sum('search0'), all: sum('search') };
    },
    async reportWindow(days, back) {
      const end = Date.now() - back * 86400000;
      return api.between(new Date(end - Math.min(365, Math.max(1, Math.round(Number(days) || 30))) * 86400000).toISOString(), new Date(end).toISOString());
    },
    async between(from, till) {
      const recent = new Date(Date.now() - 5 * 60000).toISOString();
      const [rows, live, liveAll, acts] = await Promise.all([q.views.all(from, till), q.live.all(recent), q.liveAll.get(recent), q.actsSince.all(from.slice(0, 10), till.slice(0, 10))]);
      const pages = new Map(), dev = {}, browser = {}, sessions = new Map(), fresh = new Set(), people = new Set();
      const hours = Array(24).fill(0), week = Array(7).fill(0);
      let secs = 0, timed = 0;
      let visited = 0;
      rows.forEach(r => {
        // no visitor number = declined: a page view, never a person or a visit
        const who = r.vid; if (who) { people.add(who); if (r.fresh) fresh.add(who); }
        dev[r.dev] = (dev[r.dev] || 0) + 1; browser[r.browser || 'Other'] = (browser[r.browser || 'Other'] || 0) + 1;
        const p = pages.get(r.page) || { page: r.page, views: 0, who: new Set(), secs: 0, timed: 0, depth: 0, deep: 0 };
        p.views++; if (who) p.who.add(who);
        if (r.secs != null) { p.secs += r.secs; p.timed++; secs += r.secs; timed++; }
        if (r.depth) { p.depth += r.depth; p.deep++; }
        pages.set(r.page, p);
        if (r.sid) { const s = sessions.get(r.sid) || { n: 0, secs: 0 }; s.n++; s.secs += r.secs || 0; sessions.set(r.sid, s); visited++; }
        const parts = Object.fromEntries(CAIRO.formatToParts(new Date(r.at)).map(x => [x.type, x.value]));
        hours[+parts.hour]++; week[WEEK.indexOf(parts.weekday)]++;
      });
      const list = o => Object.entries(o).map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
      const S = [...sessions.values()], of = k => acts.filter(a => a.kind === k);
      return {
        views: rows.length, people: people.size, fresh: fresh.size, returning: people.size - fresh.size,
        sessions: S.length, pagesPerVisit: S.length ? Math.round(visited / S.length * 10) / 10 : 0,
        avgSecs: S.length && timed ? Math.round(secs / S.length) : 0,
        // left after one page in under ten seconds
        bounced: S.filter(s => s.n === 1 && s.secs < 10).length,
        live: { n: liveAll.n, pages: live },
        devices: list(dev), browsers: list(browser).slice(0, 8), hours, week,
        pages: [...pages.values()].sort((a, b) => b.views - a.views).slice(0, 20).map(p => ({ page: p.page, views: p.views, people: p.who.size,
          secs: p.timed ? Math.round(p.secs / p.timed) : null, depth: p.deep ? Math.round(p.depth / p.deep) : null })),
        searches: of('search').slice(0, 20).map(a => ({ key: a.key, n: a.n })),
        phone: of('phone').reduce((n, a) => n + a.n, 0), whatsapp: of('whatsapp').reduce((n, a) => n + a.n, 0),
      };
    },

    async heatPages(days) { return q.pages.all(since(days)); },
    async heat(page, dev, days) {
      const p = cleanPage(page), from = since(days);
      if (!p || !DEVICES.includes(dev)) return { error: 'bad-input' };
      const [points, elements, total, depths] = await Promise.all([q.points.all(p, dev, from), q.sels.all(p, dev, from), q.total.get(p, dev, from), q.depths.all(p, dev, from)]);
      const seen = depths.reduce((n, d) => n + d.n, 0);
      // share of views that got at least this far down, every 10%
      const reach = Array.from({ length: 10 }, (_, i) => { const at = (i + 1) * 10; return { at, pct: seen ? Math.round(depths.filter(d => d.depth >= at).reduce((n, d) => n + d.n, 0) / seen * 100) : 0 }; });
      return { page: p, dev, total: total.n, points, elements, scroll: { views: seen, reach } };
    },
  };
  await api.prune();
  return api;
}
