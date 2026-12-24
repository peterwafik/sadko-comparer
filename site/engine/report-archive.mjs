/* ============================================================================
   Saved copies of the full report (engine/report.mjs).

   The raw records behind a report are deleted after 400 days, long enough for a
   yearly report to be made from all of its year, so each report is kept as it
   stood when its period ended. A copy is made a day after the end:
   a cart counts as left only once a day has passed. It is made once and never
   overwritten, and not made at all while part of the data cannot be read; the
   next hourly try gets it. The owner's own words are kept apart, so they can
   still be written after the copy is made.
   ========================================================================== */
import { KINDS, periodOf } from './report.mjs';

const HOUR = 3600000, DAY = 24 * HOUR;
export const SETTLE = 25 * HOUR;       // after the period ends
export const CATCH_UP = 35 * DAY;      // still made this long after, if the server was down or the data unreadable

const MIGRATIONS = [{ id: 1, name: 'saved reports', sql: `
  CREATE TABLE IF NOT EXISTS reports (kind TEXT NOT NULL, first TEXT NOT NULL, made TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, first));
  CREATE TABLE IF NOT EXISTS report_notes (kind TEXT NOT NULL, first TEXT NOT NULL, msg TEXT NOT NULL, done TEXT NOT NULL, PRIMARY KEY (kind, first));
` }];

/* finished periods whose copy should exist by now, newest first */
export function duePeriods(now = Date.now()) {
  const out = [];
  for (const kind of KINDS) for (let back = 1; back < 10; back++) {
    const P = periodOf(kind, back, now);
    if (now - P.end > CATCH_UP) break;
    if (now - P.end >= SETTLE) out.push(P);
  }
  return out;
}

const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

export async function openReportArchive(db) {
  await db.migrate('reports', MIGRATIONS);
  const q = {
    get: db.prepare('SELECT made, json FROM reports WHERE kind = ? AND first = ?'), list: db.prepare('SELECT first, made FROM reports WHERE kind = ? ORDER BY first DESC'),
    add: db.prepare('INSERT OR IGNORE INTO reports (kind, first, made, json) VALUES (?, ?, ?, ?)'),
    note: db.prepare('SELECT msg, done FROM report_notes WHERE kind = ? AND first = ?'), setNote: db.prepare('INSERT OR REPLACE INTO report_notes (kind, first, msg, done) VALUES (?, ?, ?, ?)'),
  };
  let busy = null;
  const api = {
    async get(kind, first) { const r = await q.get.get(kind, first); return r ? JSON.parse(r.json) : null; },
    async list(kind) { return q.list.all(kind); },
    async note(kind, first) { return (await q.note.get(kind, first)) || { msg: '', done: '' }; },
    async setNote(kind, first, n) {
      if (!KINDS.includes(kind) || !/^\d{4}-\d\d-\d\d$/.test(String(first))) return { error: 'bad-input' };
      await q.setNote.run(kind, first, text(n && n.msg, 1500), text(n && n.done, 3000)); return { ok: true };
    },
    /* make(kind, back) builds a report; `gaps` names the parts it could not read */
    saveDue(make, now = Date.now()) {
      if (!busy) busy = (async () => {
        const saved = [], waiting = [];
        for (const P of duePeriods(now)) {
          if (await q.get.get(P.kind, P.first)) continue;
          let r; try { r = await make(P.kind, P.back); } catch (e) { waiting.push(P.kind + ' ' + P.first + ' (' + ((e && e.message) || e) + ')'); continue; }
          // the clock may have crossed into a new period while this ran
          if (r.period.first !== P.first || (r.gaps || []).length) { waiting.push(P.kind + ' ' + P.first + ' (' + (r.gaps || []).join(', ') + ')'); continue; }
          await q.add.run(P.kind, P.first, r.made, JSON.stringify(r)); saved.push(P.kind + ' ' + P.first);
        }
        return { saved, waiting };
      })().finally(() => { busy = null; });
      return busy;
    },
  };
  return api;
}
