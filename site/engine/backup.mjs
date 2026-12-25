/* ============================================================================
   A daily copy of every database (accounts, tickets, visits, saved reports,
   messages, admin settings, the Ecwid mirror), kept for two weeks.

   VACUUM INTO writes a complete, consistent copy while the site is running.
   Each copy is opened and checked before the day counts as done, and it is
   made under a temporary name so a half-written day is never mistaken for a
   good one. The copies hold customer details: only the site's own user can
   read them. They sit on the same server, so they protect against a mistake
   or a damaged file, not against losing the server itself.
   ========================================================================== */
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

export const KEEP = 14;
const DAY = /^\d{4}-\d\d-\d\d$/;
export const cairoDate = now => new Date(now).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

export function backupDay({ from, to, now = Date.now(), keep = KEEP }) {
  const day = cairoDate(now), done = path.join(to, day);
  if (existsSync(done)) return { day, already: true };
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const tmp = path.join(to, day + '.part');
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { mode: 0o700 });
  const files = readdirSync(from).filter(f => f.endsWith('.db') && statSync(path.join(from, f)).size > 0);
  let bytes = 0;
  for (const f of files) {
    const out = path.join(tmp, f), src = new DatabaseSync(path.join(from, f), { readOnly: true });
    try { src.exec('PRAGMA busy_timeout = 5000'); src.prepare('VACUUM INTO ?').run(out); } finally { src.close(); }
    const copy = new DatabaseSync(out, { readOnly: true });
    try { const r = Object.values(copy.prepare('PRAGMA quick_check').get())[0]; if (r !== 'ok') throw new Error('the copy of ' + f + ' is damaged: ' + r); } finally { copy.close(); }
    chmodSync(out, 0o600); bytes += statSync(out).size;
  }
  if (!files.length) throw new Error('no databases found in ' + from);
  renameSync(tmp, done);
  /* only this job's own dated folders are ever removed */
  const old = readdirSync(to).filter(d => DAY.test(d)).sort().slice(0, -keep);
  for (const d of old) rmSync(path.join(to, d), { recursive: true, force: true });
  return { day, files: files.length, bytes, removed: old.length };
}
