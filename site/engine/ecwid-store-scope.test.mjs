/* Each Ecwid store has its own tables: switching stores must never push the
   old store's queue into the new one, and must not delete anything. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from './db.mjs';
import { openEcwidStore, tablePrefix } from './ecwid-store.mjs';
import { visibleRemoteOrders } from './ecwid-customers.mjs';

test('only the test store uses the bare table names', () => {
  assert.equal(tablePrefix('142682751'), '');
  assert.equal(tablePrefix(undefined), '');
  assert.equal(tablePrefix('18028328'), 's18028328_');
  assert.throws(() => tablePrefix('1; DROP TABLE users'));
});

test('a second store in the same database starts empty and leaves the first untouched', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sadko-scope-')), file = path.join(dir, 'e.db');
  const old = await openEcwidStore(file, { storeId: '142682751' });
  await old.upsertProducts([{ id: '1', enabled: true, inStock: true }]);
  await old.upsertCategories([{ id: '2' }]);
  await old.enqueueOrderPush('SDK-AAAAAA');
  await old.enqueueCustomerLink('test@example.test');
  await old.putGuestOrder({ ref: 'SDK-BBBBBB' });
  await old.setState('last_sync', { at: '2026-01-01' });

  const real = await openEcwidStore(file, { storeId: '18028328' });
  assert.deepEqual(await real.allProducts(), []);
  assert.deepEqual(await real.allCategories(), []);
  assert.equal(await real.nextDuePush(), null);
  assert.deepEqual(await real.unsentOrderRefs(), []);
  assert.deepEqual(await real.dueCustomerLinks(), []);
  assert.deepEqual(await real.guestOrders(), []);
  assert.equal(await real.getState('last_sync'), null);
  assert.ok(await real.getState('opened_at'));
  assert.equal(await old.getState('opened_at'), null);

  // the new store works end to end under its own names
  await real.upsertProducts([{ id: '9', enabled: true, inStock: true }, { id: '8', enabled: true, inStock: false }]);
  await real.upsertPaymentMethods([{ id: 'cod' }]);
  await real.upsertPaymentMethods([{ id: 'card' }]);
  assert.equal((await real.allPaymentMethods()).length, 1);
  await real.deleteMissingProducts(new Set(['9']));
  const st = await real.stats();
  assert.equal(st.products, 1); assert.equal(st.enabled, 1);
  assert.ok((await real.catalogMeta()).version > 0);
  await real.enqueueOrderPush('SDK-CCCCCC');
  assert.equal(await real.claimPush('SDK-CCCCCC'), true);
  await real.markPushed('SDK-CCCCCC', 77);
  const l = await real.acquireLease('poll'); assert.ok(l); assert.equal(await real.acquireLease('poll'), null);
  await real.releaseLease('poll', l);

  assert.deepEqual((await old.allProducts()).map(p => p.id), ['1']);
  assert.deepEqual(await old.unsentOrderRefs(), ['SDK-AAAAAA']);
  assert.equal((await old.guestOrders()).length, 1);

  const opened = await real.getState('opened_at');
  const again = await openEcwidStore(file, { storeId: '18028328' });
  assert.equal(await again.getState('opened_at'), opened);

  const db = await openDb(file);
  const idx = (await db.prepare("SELECT tbl_name FROM sqlite_master WHERE type='index' AND name LIKE 's18028328_%'").all()).map(r => r.tbl_name).sort();
  assert.deepEqual(idx, ['s18028328_customer_link', 's18028328_order_push']);
  for (const x of [old, real, again, db]) x.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch (e) {}
});

test('the server opens the configured store, skips older accounts and scopes ad folders', () => {
  const src = readFileSync(new URL('../compare-server.mjs', import.meta.url), 'utf8');
  assert.match(src, /openEcwidStore\([^\n]*\{ storeId: ECWID_STORE_ID \}\)/);
  assert.match(src, /since && String\(u\.createdAt\) < since\) continue/);
  assert.doesNotMatch(src, /etSetting\('ads\.folders'/);
  assert.match(src, /visibleRemoteOrders\(me, local, await remoteOrdersCached/);
});

test("an unproven email never shows the store's other orders", () => {
  const local = [{ ref: 'SDK-AAAAAA' }];
  const remote = [{ ref: 'SDK-AAAAAA', status: 'shipped' }, { ref: '6301', origin: 'ecwid' }];
  const refs = u => visibleRemoteOrders(u, local, remote).map(o => o.ref);
  assert.deepEqual(refs({ hasPassword: true, providers: [] }), ['SDK-AAAAAA']);
  assert.deepEqual(refs({ hasPassword: true, providers: ['google'] }), ['SDK-AAAAAA']);   // password may predate the owner
  assert.deepEqual(refs(null), ['SDK-AAAAAA']);
  assert.deepEqual(refs({ hasPassword: false, providers: ['google'] }), ['SDK-AAAAAA', '6301']);
});
