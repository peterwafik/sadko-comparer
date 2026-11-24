// site/engine/admin-tickets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAdminTickets, viewerRole, transition, STATUSES, OPEN } from './admin-tickets.mjs';

const T0 = '2026-11-24T10:00:00.000Z';
const ticket = (o = {}) => ({ id: 1, status: 'new', type: 'bug', priority: 'normal', reporter: 'a@x.co', created_at: T0, ...o });

async function fresh() {
  const db = await openAdminTickets(':memory:');
  return db;
}
const mk = (db, o = {}) => db.create({ title: 'Coupon field empty', body: 'At checkout the field is blank.', type: 'bug', priority: 'high', reporter: 'a@x.co', ...o });
const PNG = 'image/png';

/* ---------- constants ---------- */
test('statuses and the open set match the design', () => {
  assert.deepEqual(STATUSES, ['new', 'ack', 'info', 'doing', 'check', 'done', 'wontdo']);
  assert.deepEqual(OPEN, ['new', 'ack', 'info', 'doing', 'check']);
});

/* ---------- viewerRole: the single access check ---------- */
test('viewerRole: the owner sees every ticket', () => {
  assert.equal(viewerRole(ticket(), { email: 'dev@x.co', owner: true }, null), 'owner');
});
test('viewerRole: the reporter whose account predates the ticket', () => {
  assert.equal(viewerRole(ticket(), { email: 'a@x.co', owner: false }, { createdAt: '2026-11-01T00:00:00.000Z' }), 'reporter');
});
test('viewerRole: a re-invited email (account newer than the ticket) sees nothing', () => {
  assert.equal(viewerRole(ticket(), { email: 'a@x.co', owner: false }, { createdAt: '2026-11-25T00:00:00.000Z' }), null);
});
test('viewerRole: another master, not the owner, sees nothing', () => {
  assert.equal(viewerRole(ticket(), { email: 'm@x.co', owner: false, role: 'master' }, { createdAt: '2026-11-01T00:00:00.000Z' }), null);
});
test('viewerRole: no account row means no access', () => {
  assert.equal(viewerRole(ticket(), { email: 'a@x.co', owner: false }, null), null);
});

/* ---------- transition: owner ---------- */
test('owner: Needs info requires a question', () => {
  assert.deepEqual(transition(ticket({ status: 'ack' }), 'owner', { action: 'status', to: 'info' }), { error: 'bad-input' });
  const r = transition(ticket({ status: 'ack' }), 'owner', { action: 'status', to: 'info', text: 'Which browser?' });
  assert.deepEqual(r.set, { status: 'info' });
  assert.deepEqual(r.events.map(e => e.kind), ['status', 'reply']);
  assert.equal(r.events[0].from_value, 'ack');
  assert.equal(r.events[0].to_value, 'info');
  assert.equal(r.events[1].text, 'Which browser?');
});
test("owner: Won't do requires a reason", () => {
  assert.deepEqual(transition(ticket(), 'owner', { action: 'status', to: 'wontdo', text: '  ' }), { error: 'bad-input' });
  assert.deepEqual(transition(ticket(), 'owner', { action: 'status', to: 'wontdo', text: 'Duplicate of #3' }).set, { status: 'wontdo' });
});
test('owner: may reopen a closed ticket', () => {
  assert.deepEqual(transition(ticket({ status: 'done' }), 'owner', { action: 'status', to: 'doing' }).set, { status: 'doing' });
});
test('owner: setting the same status or an unknown one is bad input', () => {
  assert.deepEqual(transition(ticket({ status: 'ack' }), 'owner', { action: 'status', to: 'ack' }), { error: 'bad-input' });
  assert.deepEqual(transition(ticket(), 'owner', { action: 'status', to: 'closed' }), { error: 'bad-input' });
});
test('owner: priority, type and a plain reply', () => {
  const p = transition(ticket(), 'owner', { action: 'priority', to: 'urgent' });
  assert.deepEqual(p.set, { priority: 'urgent' });
  assert.deepEqual(p.events[0], { kind: 'priority', from_value: 'normal', to_value: 'urgent', text: null });
  assert.deepEqual(transition(ticket(), 'owner', { action: 'type', to: 'enhancement' }).set, { type: 'enhancement' });
  assert.deepEqual(transition(ticket(), 'owner', { action: 'priority', to: 'huge' }), { error: 'bad-input' });
  assert.deepEqual(transition(ticket(), 'owner', { action: 'reply', text: '' }), { error: 'bad-input' });
  const r = transition(ticket(), 'owner', { action: 'reply', text: 'Looking at it' });
  assert.deepEqual(r.set, {});
  assert.equal(r.events[0].kind, 'reply');
});
test('owner: a status change may carry an optional reply', () => {
  const r = transition(ticket(), 'owner', { action: 'status', to: 'doing', text: 'On it' });
  assert.deepEqual(r.events.map(e => e.kind), ['status', 'reply']);
  assert.deepEqual(transition(ticket(), 'owner', { action: 'status', to: 'doing' }).events.map(e => e.kind), ['status']);
});
test('texts over 3000 characters are bad input', () => {
  assert.deepEqual(transition(ticket(), 'owner', { action: 'reply', text: 'x'.repeat(3001) }), { error: 'bad-input' });
});

/* ---------- transition: reporter ---------- */
test('reporter: adding info in Needs info returns it to Acknowledged', () => {
  const r = transition(ticket({ status: 'info' }), 'reporter', { action: 'addInfo', text: 'Chrome on Android' });
  assert.deepEqual(r.set, { status: 'ack' });
  assert.deepEqual(r.events.map(e => e.kind), ['info', 'status']);
});
test('reporter: adding info outside Needs info is not allowed', () => {
  assert.deepEqual(transition(ticket({ status: 'doing' }), 'reporter', { action: 'addInfo', text: 'x' }), { error: 'not-allowed' });
});
test('reporter: Works closes a ticket that is Ready to check', () => {
  const r = transition(ticket({ status: 'check' }), 'reporter', { action: 'verify', works: true });
  assert.deepEqual(r.set, { status: 'done' });
});
test('reporter: Still a problem needs a note and sends it back to In progress', () => {
  assert.deepEqual(transition(ticket({ status: 'check' }), 'reporter', { action: 'verify', works: false }), { error: 'bad-input' });
  const r = transition(ticket({ status: 'check' }), 'reporter', { action: 'verify', works: false, text: 'Still blank on mobile' });
  assert.deepEqual(r.set, { status: 'doing' });
  assert.equal(r.events.find(e => e.kind === 'verify').text, 'Still blank on mobile');
});
test('reporter: verify outside Ready to check is not allowed', () => {
  assert.deepEqual(transition(ticket({ status: 'doing' }), 'reporter', { action: 'verify', works: true }), { error: 'not-allowed' });
});
test('reporter: owner actions are not allowed', () => {
  for (const a of [{ action: 'status', to: 'done' }, { action: 'priority', to: 'urgent' }, { action: 'type', to: 'question' }, { action: 'reply', text: 'hi' }])
    assert.deepEqual(transition(ticket({ status: 'check' }), 'reporter', a), { error: 'not-allowed' });
});
test('no role is never allowed', () => {
  assert.deepEqual(transition(ticket(), null, { action: 'reply', text: 'x' }), { error: 'not-allowed' });
});

/* ---------- store ---------- */
test('create validates the title, body, type and priority', async () => {
  const db = await fresh();
  assert.deepEqual(await mk(db, { title: 'ab' }), { error: 'bad-input' });
  assert.deepEqual(await mk(db, { title: 'x'.repeat(121) }), { error: 'bad-input' });
  assert.deepEqual(await mk(db, { body: '   ' }), { error: 'bad-input' });
  assert.deepEqual(await mk(db, { body: 'x'.repeat(5001) }), { error: 'bad-input' });
  assert.deepEqual(await mk(db, { type: 'feature' }), { error: 'bad-input' });
  assert.deepEqual(await mk(db, { priority: 'huge' }), { error: 'bad-input' });
  const ok = await mk(db, { priority: undefined });
  assert.equal((await db.get(ok.id)).priority, 'normal');
  db.close();
});
test('a new ticket is New with a created event', async () => {
  const db = await fresh();
  const { id } = await mk(db, { page: 'https://x/checkout' });
  const d = await db.detail(id);
  assert.equal(d.ticket.status, 'new');
  assert.equal(d.ticket.reporter, 'a@x.co');
  assert.equal(d.ticket.page, 'https://x/checkout');
  assert.deepEqual(d.events.map(e => e.kind), ['created']);
  assert.deepEqual(d.files, []);
  assert.equal(await db.detail(999), null);
  db.close();
});
test('the reporter email is stored lower-case', async () => {
  const db = await fresh();
  const { id } = await mk(db, { reporter: 'A@X.co' });
  assert.equal((await db.get(id)).reporter, 'a@x.co');
  db.close();
});
test('list: mine only, and status filters', async () => {
  const db = await fresh();
  const a = await mk(db);
  const b = await mk(db, { reporter: 'b@x.co' });
  await db.act(b.id, 'owner', { action: 'status', to: 'done' }, 'dev@x.co');
  assert.deepEqual((await db.list({ reporter: 'a@x.co' })).map(t => t.id), [a.id]);
  assert.deepEqual((await db.list({ status: 'open' })).map(t => t.id), [a.id]);
  assert.deepEqual((await db.list({ status: 'closed' })).map(t => t.id), [b.id]);
  assert.equal((await db.list({ status: 'all' })).length, 2);
  assert.deepEqual((await db.list({ status: 'new' })).map(t => t.id), [a.id]);
  db.close();
});
test('counts: New for the owner, waiting-on-me for a reporter', async () => {
  const db = await fresh();
  const a = await mk(db); await mk(db); const c = await mk(db, { reporter: 'b@x.co' });
  await db.act(a.id, 'owner', { action: 'status', to: 'check' }, 'dev@x.co');
  await db.act(c.id, 'owner', { action: 'status', to: 'info', text: 'Which page?' }, 'dev@x.co');
  assert.deepEqual(await db.counts({ owner: true }), { new: 1 });
  assert.deepEqual(await db.counts({ owner: false, email: 'a@x.co' }), { waiting: 1 });
  assert.deepEqual(await db.counts({ owner: false, email: 'b@x.co' }), { waiting: 1 });
  db.close();
});
test('act: closing sets closed_at, reopening clears it, events are written', async () => {
  const db = await fresh();
  const { id } = await mk(db);
  const r = await db.act(id, 'owner', { action: 'status', to: 'done', text: 'Fixed' }, 'dev@x.co');
  assert.equal(r.ok, true);
  assert.ok((await db.get(id)).closed_at);
  await db.act(id, 'owner', { action: 'status', to: 'doing' }, 'dev@x.co');
  assert.equal((await db.get(id)).closed_at, null);
  const ev = (await db.detail(id)).events;
  assert.deepEqual(ev.map(e => e.kind), ['created', 'status', 'reply', 'status']);
  assert.equal(ev[1].actor, 'dev@x.co');
  db.close();
});
test('act: a refused action changes nothing', async () => {
  const db = await fresh();
  const { id } = await mk(db);
  assert.deepEqual(await db.act(id, 'reporter', { action: 'status', to: 'done' }, 'a@x.co'), { error: 'not-allowed' });
  assert.equal((await db.get(id)).status, 'new');
  assert.equal((await db.detail(id)).events.length, 1);
  assert.deepEqual(await db.act(999, 'owner', { action: 'reply', text: 'x' }, 'dev@x.co'), { error: 'not-found' });
  db.close();
});
test('files: up to 3, 3 MB each, images only, open tickets only', async () => {
  const db = await fresh();
  const { id } = await mk(db);
  const small = Buffer.from([1, 2, 3]);
  assert.deepEqual(await db.addFile(id, { mime: 'text/html', bytes: small, actor: 'a@x.co' }), { error: 'bad-image' });
  assert.deepEqual(await db.addFile(id, { mime: PNG, bytes: Buffer.alloc(3_000_001), actor: 'a@x.co' }), { error: 'too-large' });
  const f1 = await db.addFile(id, { mime: PNG, bytes: small, actor: 'a@x.co' });
  await db.addFile(id, { mime: 'image/jpeg', bytes: small, actor: 'a@x.co' });
  await db.addFile(id, { mime: 'image/webp', bytes: small, actor: 'a@x.co' });
  assert.deepEqual(await db.addFile(id, { mime: PNG, bytes: small, actor: 'a@x.co' }), { error: 'too-many-files' });
  const got = await db.file(id, f1.id);
  assert.equal(got.mime, PNG);
  assert.deepEqual(Buffer.from(got.bytes), small);
  assert.equal(await db.file(id + 1, f1.id), null);
  const d = await db.detail(id);
  assert.equal(d.files.length, 3);
  assert.equal(d.files[0].size, 3);
  assert.equal(d.files[0].bytes, undefined);
  const { id: id2 } = await mk(db);
  await db.act(id2, 'owner', { action: 'status', to: 'done' }, 'dev@x.co');
  assert.deepEqual(await db.addFile(id2, { mime: PNG, bytes: small, actor: 'a@x.co' }), { error: 'closed' });
  db.close();
});

/* ---------- review fixes ---------- */
test('list and counts skip tickets older than the account (re-invited email)', async () => {
  const db = await fresh();
  const old = await mk(db);
  await db.act(old.id, 'owner', { action: 'status', to: 'check' }, 'dev@x.co');
  await new Promise(r => setTimeout(r, 5));
  const since = new Date().toISOString();
  await new Promise(r => setTimeout(r, 5));
  const neu = await mk(db);
  await db.act(neu.id, 'owner', { action: 'status', to: 'info', text: 'Which page?' }, 'dev@x.co');
  assert.deepEqual((await db.list({ reporter: 'a@x.co', since })).map(t => t.id), [neu.id]);
  assert.deepEqual(await db.counts({ owner: false, email: 'a@x.co', since }), { waiting: 1 });
  assert.equal((await db.list({ reporter: 'a@x.co' })).length, 2, 'without since, both');
  db.close();
});
test('the owner gets no file action on a closed ticket', async () => {
  const { allowedActions } = await import('./admin-tickets.mjs');
  assert.ok(allowedActions(ticket({ status: 'doing' }), 'owner').includes('file'));
  assert.ok(!allowedActions(ticket({ status: 'done' }), 'owner').includes('file'));
});
