// site/engine/admin-auth.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { base32Encode, base32Decode, totpAt, passwordProblem, tempPassword, openAdminAuth } from './admin-auth.mjs';

/* ---- TOTP, against the RFC 6238 reference vectors (SHA-1, 8 digits there; we use the last 6) ---- */
const RFC_SECRET = Buffer.from('12345678901234567890');
test('TOTP matches the RFC 6238 SHA-1 vectors', () => {
  const at = s => totpAt(RFC_SECRET, Math.floor(s / 30));
  assert.equal(at(59), '287082');           // 94287082
  assert.equal(at(1111111109), '081804');   // 07081804
  assert.equal(at(1234567890), '005924');   // 89005924
  assert.equal(at(2000000000), '279037');   // 69279037
});

test('base32 round-trips and matches the authenticator alphabet', () => {
  assert.equal(base32Encode(Buffer.from('12345678901234567890')), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), Buffer.from('12345678901234567890'));
  assert.deepEqual(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), Buffer.from('12345678901234567890'));
});

test('password rules: long, not the email, not a common one', () => {
  assert.equal(passwordProblem('short1!', 'a@b.c'), 'too-short');
  assert.equal(passwordProblem('peter.w.gamil2026', 'peter.w.gamil@gmail.com'), 'contains-email');
  assert.equal(passwordProblem('password1234', 'x@y.z'), 'too-common');
  assert.equal(passwordProblem('aaaaaaaaaaaaaa', 'x@y.z'), 'too-simple');
  assert.equal(passwordProblem('Nile-Breeze-4471', 'x@y.z'), null);
});

test('temporary passwords are 16 unambiguous characters and never repeat', () => {
  const a = tempPassword(), b = tempPassword();
  assert.match(a, /^[A-HJ-NP-Za-km-z2-9]{16}$/);
  assert.notEqual(a, b);
});

/* ---- the store ---- */
async function fresh(opts = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adm-'));
  let clock = Date.parse('2026-10-27T10:00:00Z');
  const auth = await openAdminAuth(path.join(dir, 'admin.db'), { secret: 'test-secret-value-long-enough', now: () => clock, ...opts });
  return { auth, tick: ms => { clock += ms; }, now: () => clock };
}
const codeFor = (secret, now) => totpAt(base32Decode(secret), Math.floor(now / 30000));

async function enrolled() {
  const f = await fresh();
  const { tempPassword: tmp } = await f.auth.invite('Peter.W.Gamil@gmail.com', 'cli');
  let s = await f.auth.login('peter.w.gamil@gmail.com', tmp);
  s = await f.auth.resetPassword(s.token, 'Nile-Breeze-4471');
  const e = await f.auth.startEnroll(s.token);
  s = await f.auth.confirmEnroll(s.token, codeFor(e.secret, f.now()));
  return { ...f, secret: e.secret, token: s.token };
}

test('first sign-in: temporary password → new password → authenticator → full session', async () => {
  const { auth, now } = await fresh();
  const inv = await auth.invite('peter.w.gamil@gmail.com', 'cli');
  assert.equal(inv.email, 'peter.w.gamil@gmail.com');

  const s1 = await auth.login('PETER.W.GAMIL@gmail.com ', inv.tempPassword);
  assert.equal(s1.stage, 'reset');
  assert.equal((await auth.session(s1.token)).stage, 'reset');

  assert.equal((await auth.resetPassword(s1.token, 'short')).error, 'weak-password');
  assert.equal((await auth.resetPassword(s1.token, inv.tempPassword)).error, 'weak-password', 'cannot keep the temporary one');
  const s2 = await auth.resetPassword(s1.token, 'Nile-Breeze-4471');
  assert.equal(s2.stage, 'enroll');
  assert.notEqual(s2.token, s1.token, 'the token rotates on every stage change');
  assert.equal(await auth.session(s1.token), null);

  const e = await auth.startEnroll(s2.token);
  assert.match(e.otpauth, /^otpauth:\/\/totp\/SADKO%20Admin:peter\.w\.gamil%40gmail\.com\?secret=[A-Z2-7]+&issuer=SADKO%20Admin/);
  assert.equal((await auth.confirmEnroll(s2.token, '000000')).error, 'bad-code');
  const s3 = await auth.confirmEnroll(s2.token, codeFor(e.secret, now()));
  assert.equal(s3.stage, 'full');
  assert.equal((await auth.session(s3.token)).email, 'peter.w.gamil@gmail.com');

  /* the temporary password is dead now */
  assert.equal((await auth.login('peter.w.gamil@gmail.com', inv.tempPassword)).error, 'bad-credentials');
});

test('a setup stage cannot skip ahead', async () => {
  const { auth } = await fresh();
  const inv = await auth.invite('a@sadko.test', 'cli');
  const s = await auth.login('a@sadko.test', inv.tempPassword);
  assert.equal((await auth.startEnroll(s.token)).error, 'wrong-stage');
  assert.equal((await auth.verifyTotp(s.token, '123456')).error, 'wrong-stage');
});

test('returning admin: password, then a code; the same code never works twice', async () => {
  const { auth, secret, now, tick } = await enrolled();
  tick(31_000);
  const s = await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471');
  assert.equal(s.stage, 'totp');
  const code = codeFor(secret, now());
  const ok = await auth.verifyTotp(s.token, code);
  assert.equal(ok.stage, 'full');
  const again = await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471');
  assert.equal((await auth.verifyTotp(again.token, code)).error, 'bad-code', 'replay refused');
});

test('five failures lock the account for 15 minutes, for the right password too', async () => {
  const { auth, tick } = await enrolled();
  for (let i = 0; i < 5; i++) assert.equal((await auth.login('peter.w.gamil@gmail.com', 'wrong-one-123')).error, 'bad-credentials');
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).error, 'locked');
  tick(15 * 60_000 + 1);
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).stage, 'totp');
});

test('wrong codes count towards the lock as well', async () => {
  const { auth } = await enrolled();
  const s = await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471');
  for (let i = 0; i < 5; i++) await auth.verifyTotp(s.token, '000000');
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).error, 'locked');
});

test('an unknown email answers exactly like a wrong password', async () => {
  const { auth } = await fresh();
  assert.equal((await auth.login('nobody@x.y', 'whatever-123456')).error, 'bad-credentials');
});

test('a temporary password expires after 48 hours', async () => {
  const { auth, tick } = await fresh();
  const inv = await auth.invite('a@sadko.test', 'cli');
  tick(48 * 3600_000 + 1);
  assert.equal((await auth.login('a@sadko.test', inv.tempPassword)).error, 'expired');
});

test('sessions expire: setup stages after 15 minutes, full after 8 hours', async () => {
  const { auth, token, tick } = await enrolled();
  tick(8 * 3600_000 - 1000);
  assert.ok(await auth.session(token));
  tick(2000);
  assert.equal(await auth.session(token), null);
  const f = await fresh();
  const inv = await f.auth.invite('b@sadko.test', 'cli');
  const s = await f.auth.login('b@sadko.test', inv.tempPassword);
  f.tick(15 * 60_000 + 1);
  assert.equal(await f.auth.session(s.token), null);
});

test('re-inviting resets everything: new temporary password, authenticator cleared, sessions ended', async () => {
  const { auth, token } = await enrolled();
  const inv = await auth.invite('peter.w.gamil@gmail.com', 'admin@x');
  assert.equal(await auth.session(token), null);
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).error, 'bad-credentials');
  assert.equal((await auth.login('peter.w.gamil@gmail.com', inv.tempPassword)).stage, 'reset');
});

test('the authenticator secret is not stored in readable form', async () => {
  const { auth, secret } = await enrolled();
  const raw = await auth._rawRow('peter.w.gamil@gmail.com');
  assert.ok(!JSON.stringify(raw).includes(secret));
  assert.ok(!JSON.stringify(raw).includes('Nile-Breeze-4471'));
});

test('the list never carries secrets; removing an admin ends their sessions', async () => {
  const { auth, token } = await enrolled();
  const list = await auth.list();
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['createdAt', 'createdBy', 'disabled', 'email', 'lastLoginAt', 'locked', 'owner', 'perms', 'role', 'setupDone'].sort());
  await auth.remove('peter.w.gamil@gmail.com');
  assert.equal(await auth.session(token), null);
  assert.equal((await auth.list()).length, 0);
});

test('without a long enough secret the store refuses to open', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adm-'));
  await assert.rejects(openAdminAuth(path.join(dir, 'a.db'), { secret: 'short' }), /SADKO_ADMIN_SECRET/);
});

/* ---- the master account and per-admin access ---- */
import { FULL } from './admin-perms.mjs';

test('an admin with no saved access keeps full access (nobody loses access on upgrade)', async () => {
  const { auth, token } = await enrolled();
  const s = await auth.session(token);
  assert.equal(s.role, 'admin');
  assert.deepEqual(s.perms, FULL);
});

test('access is set per admin, and a re-invite keeps it', async () => {
  const { auth } = await fresh();
  await auth.invite('a@sadko.test', 'boss', { perms: { orders: 'view' } });
  assert.deepEqual((await auth.list()).find(x => x.email === 'a@sadko.test').perms, { orders: 'view' });
  await auth.setPerms('a@sadko.test', { orders: 'edit', coupons: 'view', bogus: 'edit' });
  await auth.invite('a@sadko.test', 'boss');
  assert.deepEqual((await auth.list()).find(x => x.email === 'a@sadko.test').perms, { orders: 'edit', coupons: 'view' });
});

test('there is one owner; moving ownership keeps the old owner a master', async () => {
  const { auth } = await fresh();
  await auth.invite('a@sadko.test', 'cli'); await auth.invite('b@sadko.test', 'cli');
  assert.equal((await auth.setOwner('a@sadko.test')).ok, true);
  await auth.setOwner('b@sadko.test');
  const by = Object.fromEntries((await auth.list()).map(x => [x.email, [x.role, x.owner]]));
  assert.deepEqual(by, { 'a@sadko.test': ['master', false], 'b@sadko.test': ['master', true] });
  assert.equal((await auth.setOwner('nobody@x.y')).error, 'not-found');
});

test('the owner cannot be removed, restricted, disabled, demoted or re-invited from the portal', async () => {
  const { auth } = await enrolled();
  await auth.setOwner('peter.w.gamil@gmail.com');
  assert.equal((await auth.remove('peter.w.gamil@gmail.com')).error, 'owner');
  assert.equal((await auth.setPerms('peter.w.gamil@gmail.com', {})).error, 'owner');
  assert.equal((await auth.setRole('peter.w.gamil@gmail.com', 'admin')).error, 'owner');
  assert.equal((await auth.setDisabled('peter.w.gamil@gmail.com', true)).error, 'owner');
  assert.equal((await auth.invite('peter.w.gamil@gmail.com', 'someone@x.y')).error, 'owner');
  assert.equal((await auth.list()).length, 1, 'still there');
  /* the operator (SADKO_ADMIN_SECRET) can still reset it: the way back in */
  const r = await auth.invite('peter.w.gamil@gmail.com', 'operator');
  assert.ok(r.tempPassword);
  const me = (await auth.list())[0];
  assert.deepEqual([me.role, me.owner], ['master', true], 'a reset keeps the role');
});

test('several masters: the owner makes one, and turns them back into an admin', async () => {
  const { auth } = await fresh();
  await auth.invite('owner@sadko.test', 'cli'); await auth.setOwner('owner@sadko.test');
  await auth.invite('marcos@sadko.test', 'owner@sadko.test', { perms: { orders: 'view' } });
  assert.deepEqual(await auth.setRole('marcos@sadko.test', 'master'), { ok: true, role: 'master' });
  const roles = Object.fromEntries((await auth.list()).map(x => [x.email, x.role]));
  assert.deepEqual(roles, { 'owner@sadko.test': 'master', 'marcos@sadko.test': 'master' });
  assert.equal((await auth.setPerms('marcos@sadko.test', {})).error, 'master', 'a master already has every section');
  await auth.setRole('marcos@sadko.test', 'admin');
  assert.deepEqual((await auth.list()).find(x => x.email === 'marcos@sadko.test').perms, { orders: 'view' }, 'back to the access they had');
  assert.equal((await auth.setRole('marcos@sadko.test', 'god')).error, 'bad-role');
});

test('a disabled account cannot sign in, loses its sessions, and can be switched back on', async () => {
  const { auth, token } = await enrolled();
  assert.deepEqual(await auth.setDisabled('peter.w.gamil@gmail.com', true), { ok: true, disabled: true });
  assert.equal(await auth.session(token), null, 'the open session ends');
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).error, 'disabled');
  assert.equal((await auth.list())[0].disabled, true);
  await auth.setDisabled('peter.w.gamil@gmail.com', false);
  assert.equal((await auth.login('peter.w.gamil@gmail.com', 'Nile-Breeze-4471')).stage, 'totp');
});

test('the info canManage needs, including who created the account', async () => {
  const { auth } = await fresh();
  await auth.invite('m@sadko.test', 'cli'); await auth.setOwner('m@sadko.test');
  await auth.invite('kid@sadko.test', 'm@sadko.test');
  const kid = await auth.info('KID@sadko.test');
  assert.match(String(kid.createdAt), /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(kid, { email: 'kid@sadko.test', role: 'admin', owner: false, disabled: false, createdBy: 'm@sadko.test', createdAt: kid.createdAt });
  assert.equal(await auth.info('nobody@x.y'), null);
  /* a later re-invite keeps the original creator */
  await auth.invite('kid@sadko.test', 'operator');
  assert.equal((await auth.info('kid@sadko.test')).createdBy, 'm@sadko.test');
  /* ... and the original creation time, which tickets rely on */
  assert.equal((await auth.info('kid@sadko.test')).createdAt, kid.createdAt);
});

test('a session carries the role and the access', async () => {
  const { auth, token } = await enrolled();
  await auth.setPerms('peter.w.gamil@gmail.com', { products: 'view' });
  assert.deepEqual((await auth.session(token)).perms, { products: 'view' });
  await auth.setOwner('peter.w.gamil@gmail.com');
  const s = await auth.session(token);
  assert.deepEqual([s.role, s.owner], ['master', true]);
});
