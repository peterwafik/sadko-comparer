/* The sign-in page must never show customers a Google button that cannot
   work, nor a message meant for whoever runs the server. On 2026-12-20 the
   live site (no GOOGLE_CLIENT_ID set) showed a placeholder button whose click
   told shoppers to "set GOOGLE_CLIENT_ID on the server". account.js is a
   browser IIFE, so this reads its source, like account-wiring.test.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const account = readFileSync(path.join(SITE, 'assets', 'js', 'account.js'), 'utf8');

test('no placeholder Google button and no server-config wording for customers', () => {
  assert.doesNotMatch(account, /googleDemo/);
  // the env var name may appear in comments, never inside a quoted string
  assert.doesNotMatch(account, /['"][^'"\n]*GOOGLE_CLIENT_ID[^'"\n]*['"]/);
});

test('with no usable provider the social row and the "or" divider are left out', () => {
  assert.match(account, /if \(!usable\.length\) return '';/);
  assert.match(account, /function orDivider\(\)[\s\S]*?usableProviders\(\)\.length/);
});
