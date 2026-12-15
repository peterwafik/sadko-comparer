/* A deployment without SADKO_ECWID_STORE_ID must never fall back to the test store. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openEcwidApi } from './ecwid-api.mjs';

const src = readFileSync(new URL('../compare-server.mjs', import.meta.url), 'utf8');
const expr = /const ECWID_STORE_ID = (.+);/.exec(src)[1];
const idFor = env => new Function('process', 'return ' + expr)({ env });

test('a configured store id always wins', () => {
  assert.equal(idFor({ VERCEL: '1', SADKO_ECWID_STORE_ID: '18028328' }), '18028328');
  assert.equal(idFor({ SADKO_ECWID_STORE_ID: '18028328' }), '18028328');
});
test('the test store is the default locally only', () => {
  assert.equal(idFor({}), '142682751');
  assert.equal(idFor({ VERCEL: '1' }), '');
});
test('no store id means the API is not configured', () => {
  assert.equal(openEcwidApi({ storeId: '', token: 't' }).configured, false);
});
