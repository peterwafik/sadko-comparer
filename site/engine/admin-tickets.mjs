/* ============================================================================
   Admin tickets: admins ask the developer (the portal's OWNER) for a fix, an
   enhancement or an answer, and follow it to the end.

   Design: docs/superpowers/specs/2026-11-24-admin-tickets-design.md

   · Only the owner sees every ticket. Everyone else sees only the tickets they
     raised, and only if their account is not newer than the ticket (an email
     removed and invited again is a different person). viewerRole() is the
     single place that decides this; every route goes through it. Masters
     have no extra rights here.
   · transition() is the whole status flow, pure:
       owner    — any status (reopen too); Needs info and Won't do need a text;
                  priority, type and plain replies at any time;
       reporter — Needs info → add detail → Acknowledged;
                  Ready to check → Works (Done) or Still a problem (In progress).
   · Nothing here writes to the audit log: other admins can read that.
   · Screenshots live in ticket_files and are served only through the admin
     routes, never through the public /data/uploads/.

   Storage is libSQL through engine/db.mjs: a local file in dev, Turso on
   Vercel. Every write of a change is one batch.
   ========================================================================== */

import { openDb, storeSpec } from './db.mjs';

export const STATUSES = ['new', 'ack', 'info', 'doing', 'check', 'done', 'wontdo'];
export const OPEN = ['new', 'ack', 'info', 'doing', 'check'];
export const CLOSED = ['done', 'wontdo'];
export const TYPES = ['bug', 'enhancement', 'question'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 3_000_000;
export const FILE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
const TEXT_MAX = 3000;

const MIGRATIONS = [{
  id: 1, name: 'admin tickets',
  sql: `
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, body TEXT NOT NULL,
    type TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL,
    reporter TEXT NOT NULL, page TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS tickets_reporter ON tickets(reporter, updated_at DESC);
  CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status, updated_at DESC);
  CREATE TABLE IF NOT EXISTS ticket_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
    kind TEXT NOT NULL, from_value TEXT, to_value TEXT, text TEXT
  );
  CREATE INDEX IF NOT EXISTS ticket_events_t ON ticket_events(ticket_id, id);
  CREATE TABLE IF NOT EXISTS ticket_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL,
    created_at TEXT NOT NULL, created_by TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ticket_files_t ON ticket_files(ticket_id);
  `,
}];

const clean = s => (typeof s === 'string' ? s.trim() : '');
const okText = (s, min, max) => { const v = clean(s); return v.length >= min && v.length <= max ? v : null; };
const ev = (kind, from_value = null, to_value = null, text = null) => ({ kind, from_value, to_value, text });

/* Who is looking: 'owner', 'reporter' or null (the ticket does not exist for
   them). me = { email, owner } from the server session; account = the
   reporter's admin row ({ createdAt }) or null. */
export function viewerRole(ticket, me, account) {
  if (!ticket || !me) return null;
  if (me.owner) return 'owner';
  const email = String(me.email || '').toLowerCase();
  if (!email || email !== ticket.reporter) return null;
  if (!account || !account.createdAt || account.createdAt > ticket.created_at) return null;
  return 'reporter';
}

/* What an action does to a ticket, or why it is refused. Pure. */
export function transition(ticket, role, a) {
  const action = a && a.action;
  const text = a && a.text != null ? clean(a.text) : '';
  if (text.length > TEXT_MAX) return { error: role ? 'bad-input' : 'not-allowed' };
  if (role === 'owner') {
    if (action === 'status') {
      if (!STATUSES.includes(a.to) || a.to === ticket.status) return { error: 'bad-input' };
      if ((a.to === 'info' || a.to === 'wontdo') && !text) return { error: 'bad-input' };
      const events = [ev('status', ticket.status, a.to)];
      if (text) events.push(ev('reply', null, null, text));
      return { set: { status: a.to }, events };
    }
    if (action === 'priority' || action === 'type') {
      const list = action === 'priority' ? PRIORITIES : TYPES;
      if (!list.includes(a.to) || a.to === ticket[action]) return { error: 'bad-input' };
      return { set: { [action]: a.to }, events: [ev(action, ticket[action], a.to)] };
    }
    if (action === 'reply') {
      if (!text) return { error: 'bad-input' };
      return { set: {}, events: [ev('reply', null, null, text)] };
    }
    return { error: 'bad-input' };
  }
  if (role === 'reporter') {
    if (action === 'addInfo') {
      if (ticket.status !== 'info') return { error: 'not-allowed' };
      if (!text) return { error: 'bad-input' };
      return { set: { status: 'ack' }, events: [ev('info', null, null, text), ev('status', 'info', 'ack')] };
    }
    if (action === 'verify') {
      if (ticket.status !== 'check') return { error: 'not-allowed' };
      if (a.works === true) return { set: { status: 'done' }, events: [ev('verify', null, 'works', text || null), ev('status', 'check', 'done')] };
      if (a.works === false) {
        if (!text) return { error: 'bad-input' };
        return { set: { status: 'doing' }, events: [ev('verify', null, 'still', text), ev('status', 'check', 'doing')] };
      }
      return { error: 'bad-input' };
    }
    return { error: 'not-allowed' };
  }
  return { error: 'not-allowed' };
}

/* Which actions this viewer may take now: the portal shows only these. */
export function allowedActions(ticket, role) {
  if (role === 'owner') return ['status', 'priority', 'type', 'reply', ...(OPEN.includes(ticket.status) ? ['file'] : [])];
  if (role !== 'reporter') return [];
  const out = [];
  if (ticket.status === 'info') out.push('addInfo');
  if (ticket.status === 'check') out.push('verify');
  if (OPEN.includes(ticket.status)) out.push('file');
  return out;
}

export async function openAdminTickets(file) {
  const { spec, authToken } = storeSpec(file);
  const db = await openDb(spec, { authToken });
  await db.migrate('admin_tickets', MIGRATIONS);

  const COLS = 'id,title,body,type,priority,status,reporter,page,created_at,updated_at,closed_at';
  const q = {
    ins:      db.prepare('INSERT INTO tickets (title,body,type,priority,status,reporter,page,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)'),
    get:      db.prepare(`SELECT ${COLS} FROM tickets WHERE id = ?`),
    events:   db.prepare('SELECT id,at,actor,kind,from_value,to_value,text FROM ticket_events WHERE ticket_id = ? ORDER BY id'),
    files:    db.prepare('SELECT id,mime,size,created_at,created_by FROM ticket_files WHERE ticket_id = ? ORDER BY id'),
    nFiles:   db.prepare('SELECT COUNT(*) AS n FROM ticket_files WHERE ticket_id = ?'),
    file:     db.prepare('SELECT mime, bytes FROM ticket_files WHERE id = ? AND ticket_id = ?'),
    insFile:  db.prepare('INSERT INTO ticket_files (ticket_id,mime,size,bytes,created_at,created_by) VALUES (?,?,?,?,?,?)'),
    insEvent: 'INSERT INTO ticket_events (ticket_id,at,actor,kind,from_value,to_value,text) VALUES (?,?,?,?,?,?,?)',
    nNew:     db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status = 'new'"),
    nWaiting: db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE reporter = ? AND created_at >= ? AND status IN ('info','check')"),
  };
  const now = () => new Date().toISOString();
  const event = (id, at, actor, e) => ({ sql: q.insEvent, args: [id, at, actor, e.kind, e.from_value, e.to_value, e.text] });

  return {
    raw: db,

    async create({ title, body, type, priority, page, reporter }) {
      const t = okText(title, 3, 120), b = okText(body, 1, 5000);
      const pr = priority == null || priority === '' ? 'normal' : priority;
      const who = clean(reporter).toLowerCase();
      if (!t || !b || !TYPES.includes(type) || !PRIORITIES.includes(pr) || !who) return { error: 'bad-input' };
      const pg = clean(page).slice(0, 500) || null;
      const at = now();
      const r = await q.ins.run(t, b, type, pr, 'new', who, pg, at, at);
      await db.batch([event(r.lastInsertRowid, at, who, ev('created'))]);
      return { id: r.lastInsertRowid };
    },

    async get(id) { return (await q.get.get(Number(id))) || null; },

    async detail(id) {
      const ticket = await this.get(id);
      if (!ticket) return null;
      return { ticket, events: await q.events.all(ticket.id), files: await q.files.all(ticket.id) };
    },

    /* since: an ISO time; tickets created before it are left out. A reporter's
       list passes their account's createdAt, so an email removed and invited
       again never sees the previous holder's tickets. */
    async list({ reporter, status = 'all', limit = 200, since } = {}) {
      const where = [], args = [];
      if (reporter) { where.push('reporter = ?'); args.push(String(reporter).toLowerCase()); }
      if (since) { where.push('created_at >= ?'); args.push(String(since)); }
      const set = status === 'open' ? OPEN : status === 'closed' ? CLOSED : STATUSES.includes(status) ? [status] : null;
      if (set) { where.push(`status IN (${set.map(() => '?').join(',')})`); args.push(...set); }
      const n = Math.min(500, Math.max(1, Number(limit) || 200));
      return db.prepare(`SELECT ${COLS} FROM tickets ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC, id DESC LIMIT ${n}`).all(...args);
    },

    /* for the report: every ticket raised before `to`, with its status changes */
    async history(to) {
      const [tickets, moves] = await Promise.all([db.prepare('SELECT id,title,type,priority,status,created_at,closed_at FROM tickets WHERE created_at < ? ORDER BY id').all(to),
        db.prepare("SELECT ticket_id,at,from_value,to_value FROM ticket_events WHERE kind = 'status' AND at < ? ORDER BY id").all(to)]);
      return { tickets, moves };
    },

    async counts({ owner, email, since }) {
      if (owner) return { new: (await q.nNew.get()).n };
      return { waiting: (await q.nWaiting.get(String(email || '').toLowerCase(), String(since || ''))).n };
    },

    async act(id, role, action, actor) {
      const ticket = await this.get(id);
      if (!ticket) return { error: 'not-found' };
      const r = transition(ticket, role, action);
      if (r.error) return r;
      const at = now();
      const set = { ...r.set, updated_at: at };
      if (r.set.status) set.closed_at = CLOSED.includes(r.set.status) ? at : null;
      const keys = Object.keys(set);
      await db.batch([
        { sql: `UPDATE tickets SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`, args: [...keys.map(k => set[k]), ticket.id] },
        ...r.events.map(e => event(ticket.id, at, actor, e)),
      ]);
      return { ok: true, ticket: await this.get(ticket.id) };
    },

    async addFile(id, { mime, bytes, actor }) {
      const ticket = await this.get(id);
      if (!ticket) return { error: 'not-found' };
      if (!OPEN.includes(ticket.status)) return { error: 'closed' };
      if (!FILE_MIMES.includes(mime)) return { error: 'bad-image' };
      if (!bytes || !bytes.length) return { error: 'bad-image' };
      if (bytes.length > MAX_FILE_BYTES) return { error: 'too-large' };
      if ((await q.nFiles.get(ticket.id)).n >= MAX_FILES) return { error: 'too-many-files' };
      const at = now();
      const r = await q.insFile.run(ticket.id, mime, bytes.length, bytes, at, actor);
      await db.batch([
        { sql: 'UPDATE tickets SET updated_at = ? WHERE id = ?', args: [at, ticket.id] },
        event(ticket.id, at, actor, ev('file', null, String(r.lastInsertRowid))),
      ]);
      return { id: r.lastInsertRowid };
    },

    async file(id, fid) {
      const f = await q.file.get(Number(fid), Number(id));
      return f ? { mime: f.mime, bytes: f.bytes } : null;
    },

    close() { db.close(); },
  };
}
