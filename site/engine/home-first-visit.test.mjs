/* The home page on a first visit (owner, 2026-12-24): every room's picture at
   once, no "preparing the tour" message, nothing locked while the transition
   clips download in the background. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
const SITE = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, SITE), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html'), engine = read('assets/js/scrub-engine.js'), spots = read('assets/js/hotspots.js');
const SECTIONS = new Function(html.slice(html.indexOf('const C = id =>'), html.indexOf('/* ---- English mode')) + '; return SECTIONS;')();

test('no loading message and no scroll lock', () => {
  for (const src of [engine, html]) assert.doesNotMatch(src, /تجهيز الجولة|Preparing the tour|sw-gate|applyGate/);
  const heights = engine.match(/track\.style\.height = .*/g);
  assert.deepEqual(heights, ["track.style.height = fullHeight() + 'px';"], 'the page is always its full length');
});

test('every room has a light first picture for desktop and phone', () => {
  for (const s of SECTIONS) for (const k of ['first', 'firstMobile']) {
    assert.ok(s[k], s.id + ' has ' + k);
    assert.ok(statSync(new URL(s[k], SITE)).size < 200 * 1024, s[k] + ' must stay light');
  }
});

test('the first room is preloaded and painted by the page itself, per layout', () => {
  const pre = [...html.matchAll(/<link rel="preload" as="image"[^>]*href="([^"]+)"[^>]*media="([^"]+)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(pre.map(p => p[0]), [SECTIONS[0].first, SECTIONS[0].firstMobile]);
  assert.match(pre[0][1], /^not all and/);
  assert.match(html, /<picture id="firstframe"[^>]*>.*first_m_living_v1\.webp.*first_living_v1\.webp/);
});

test('clips wait for the pictures, one at a time and at low priority', () => {
  assert.match(engine, /if \(reduce \|\| !clipsOpen \|\| paused\) return;/);
  assert.match(engine, /const cap = 1;/);
  assert.match(engine, /fetch\(url, Object\.assign\(\{ priority: 'low' \}/);
});

test('a room button goes straight to its room until the camera move can play', () => {
  assert.match(spots, /if \(api\.canFly && !api\.canFly\(start, top\)\) \{ api\.cutTo\(top, si\); return; \}/);
});

test('static files never count against the request limit', () => {
  const server = read('compare-server.mjs');
  assert.match(server, /const staticFile = \(req\.method === 'GET' \|\| req\.method === 'HEAD'\) && u\.pathname\.startsWith\('\/assets\/'\);\n  if \(!publicFeed && !staticFile && rateLimited/);
});
