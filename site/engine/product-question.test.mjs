import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const src = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
test('a product question is sent to SADKO, never only kept on the device', () => {
  const p = src('assets/js/product.js');
  assert.match(p, /fetch\('\/api\/messages'/); assert.match(p, /kind: 'question'/); assert.doesNotMatch(p, /St\.qa\.ask\(/);
  assert.match(p, /name="phone" type="tel"/, 'staff need a number to reply to');
});
test('the server keeps the kind, the product link and ordinary digits', () => {
  const s = src('compare-server.mjs'), r = s.slice(s.indexOf("u.pathname === '/api/messages'"), s.indexOf("u.pathname === '/api/reviews'"));
  assert.match(r, /'care', 'question'/); assert.match(r, /asciiDigits\(s\('phone'/); assert.match(r, /\/product\?id=' \+ id/); assert.match(r, /\^\\d\{1,15\}\$/);
});
test('staff see it as a product question', () => { for (const f of ['pages-messages', 'pages-report']) assert.match(src('assets/js/admin/' + f + '.js'), /Product question/); });
