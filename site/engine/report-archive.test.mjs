// Saved copies of the full report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openAnalytics } from './analytics.mjs';
import { openBehaviour } from './behaviour.mjs';
import { openAlerts } from './alerts.mjs';
import { openReportArchive, duePeriods, CATCH_UP } from './report-archive.mjs';
import { periodOf, cairoDay } from './report.mjs';
import { sectionOf } from './admin-perms.mjs';
const HOUR = 3600000, NOW = cairoDay(2027, 0, 1) + 26 * HOUR;       // a day after the year ended
const keys = l => l.map(p => p.kind + ' ' + p.first), with_ = async fn => { const an = await openAnalytics(':memory:'); try { await fn(await openReportArchive(an.raw)); } finally { an.close(); } };
const maker = (now, extra = {}) => async (kind, back) => ({ period: periodOf(kind, back, now), made: new Date(now).toISOString(), gaps: [], n: 1, ...extra });

test('due a day after the period ends, not before', () => {
  assert.ok(!keys(duePeriods(cairoDay(2027, 0, 1) + 24 * HOUR)).includes('month 2026-12-01'));
  const due = keys(duePeriods(NOW));
  for (const k of ['month 2026-12-01', 'quarter 2026-10-01', 'year 2026-01-01']) assert.ok(due.includes(k), k);
  assert.ok(due.includes('week 2026-12-19')); assert.ok(!due.includes('week 2026-12-26'));       // that week is still running
  assert.ok(!due.includes('year 2025-01-01')); assert.ok(!due.includes('month 2026-10-01'));
});
test('each copy is made once and never changed', () => with_(async R => {
  const a = await R.saveDue(maker(NOW), NOW); assert.ok(a.saved.includes('year 2026-01-01')); assert.deepEqual(a.waiting, []);
  let calls = 0; const again = await R.saveDue(async (...x) => { calls++; return maker(NOW, { n: 2 })(...x); }, NOW + HOUR);
  assert.equal(calls, 0); assert.deepEqual(again.saved, []);
  assert.equal((await R.get('year', '2026-01-01')).n, 1); assert.equal((await R.list('month'))[0].first, '2026-12-01');
}));
test('an incomplete or failed report is not kept; the next try gets it', () => with_(async R => {
  const a = await R.saveDue(maker(NOW, { gaps: ['orders'] }), NOW); assert.deepEqual(a.saved, []); assert.match(a.waiting[0], /orders/);
  const b = await R.saveDue(async () => { throw new Error('down'); }, NOW); assert.deepEqual(b.saved, []); assert.match(b.waiting[0], /down/);
  assert.ok((await R.saveDue(maker(NOW), NOW)).saved.includes("month 2026-12-01"));
}));
test('nothing a yearly report needs is deleted before its copy can be made', async () => {
  const an = await openAnalytics(':memory:'); try {
    const B = await openBehaviour(an.raw), A = await openAlerts(an.raw), at = d => new Date(Date.now() - d * 24 * HOUR).toISOString();
    for (const d of [366 + CATCH_UP / 24 / HOUR - 2, 410]) { await an.raw.prepare("INSERT INTO events (at,vid,type) VALUES (?,'v','visit')").run(at(d)); await an.raw.prepare("INSERT INTO page_views (id,at,seen,page,dev) VALUES (?,?,?,'/','phone')").run('p' + d, at(d), at(d)); await an.raw.prepare("INSERT INTO order_problems VALUES (?,'crash')").run(at(d)); }
    await an.prune(); await B.prune(); await A.prune();
    for (const t of ['events', 'page_views', 'order_problems']) assert.equal((await an.raw.prepare('SELECT COUNT(*) AS n FROM ' + t).get()).n, 1, t);
  } finally { an.close(); }
});
test('two runs at once share the work', () => with_(async R => { const [a, b] = await Promise.all([R.saveDue(maker(NOW), NOW), R.saveDue(maker(NOW), NOW)]); assert.equal(a, b); }));
test('the owner’s words: kept, trimmed, checked', () => with_(async R => {
  assert.deepEqual(await R.note('month', '2026-12-01'), { msg: '', done: '' });
  assert.deepEqual(await R.setNote('month', '2026-12-01', { msg: ' مرحباً ', done: 'x'.repeat(9000) }), { ok: true });
  const n = await R.note('month', '2026-12-01'); assert.equal(n.msg, 'مرحباً'); assert.equal(n.done.length, 3000);
  assert.deepEqual(await R.setNote('decade', '2026-12-01', {}), { error: 'bad-input' }); assert.deepEqual(await R.setNote('month', "x'", {}), { error: 'bad-input' });
}));
test('wiring: hourly, before old data is deleted, owner only', () => {
  const srv = readFileSync(new URL('../compare-server.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(srv, /setInterval\(keepReports, 60 \* 60 \* 1000\)/); assert.ok(srv.indexOf("step('reportsSaved'") < srv.indexOf("step('analyticsPruned'"));
  assert.match(srv, /rest === 'report\/note' && req\.method === 'PUT'\) \{\n\s+if \(!me\.owner\)/); assert.equal(sectionOf('report/note', 'PUT'), 'master');
});
