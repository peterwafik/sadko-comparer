/* Warranty terms, as read from the real SADKO store's descriptions.

   Ecwid holds no warranty field, so the product page reads the term out of the
   free text. Every string below is copied from a real product in store
   18028328. The cases that must NOT be read matter most: a wrong warranty is a
   promise SADKO would be held to. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../assets/js/specs.js');
const w = d => { const x = S.derive({ id: 1, title: 'x', description: d }).warranty; return x && x.ar; };

test('the ordinary wordings', () => {
  for (const [text, want] of [
    ['بدون اطار خارجى ضمان ٣ سنوات ( الهيئة العربية للتصنيع)', '3 سنوات'],
    ['بلد المنشأ: مصر الضمان: سنتين شريحة معالج', 'سنتان'],
    ['بلد المنشأ : مصر الضمان : ضمان مجاني شامل لمدة سنة', 'سنة'],
    ['ضمان الثلاجة : 10 سنوات ضمان مجاني شامل', '10 سنوات'],
    ['كابينة الثلاجة 10 سنوات ضمان مجاني شامل بلد المنشأ : مصر', '10 سنوات'],
    ['ملحقات: 2 مطحنة ضمان لمدة عامين', 'سنتان'],
    ['الموديل F4Y2 الضمان 10 أعوام بلد الصنع مصر', '10 سنوات'],
    ['نوع الفريون : R-22 الضمان: خمس سنوات بلازما', '5 سنوات'],
    ['خاصية الخفق نعم سنوات الضمان 2', 'سنتان'],
    ['كفاءة الطاقة: 11 (ب) ضمان شامل 5 سنوات مجاني', '5 سنوات'],
    ['mm راية ضمان5 سنوات بلازما', '5 سنوات'],
    ['ضمان المنتج : 2 Years', 'سنتان'],
    ['ضمان خارجي سنتان ضمان داخلي سنتان', 'سنتان'],
    ['قابل للإصلاح لمدة 10 سنوات و 3 سنوات الضمان .', '3 سنوات'],
    ['مقابض أبواب قوية الضمان: 10 شامل', '10 سنوات'],
  ]) assert.equal(w(text), want, text);
});

test('how long spare parts stay available is not a warranty', () => {
  assert.equal(w('العمر الافتراضي للمنتج: هي مدة توفير قطع غيار المنتج من الوكيل بعد انتهاء فترة الضمان 10 سنين'), undefined);
  assert.equal(w('توفير قطع غيار المنتج من الوكيل بعد انتهاء فترة الضمان. 10 سنين الضمان سنتان'), 'سنتان');
});

test('"to ensure" and a brand-only warranty state no term', () => {
  assert.equal(w('نظام أمان متطور لضمان أداء موثوق 5 سنوات'), undefined);
  assert.equal(w('12 دورة غسيل سريع ( بضمان ميراكو )'), undefined);
});

test('a term on one part is never shown as the whole appliance\'s', () => {
  assert.equal(w('الضمان لمدة 10 سنوات على محرك Direct Drive فقط، قد تختلف فترة الضمان/السياسة حسب البلد، سياسة الضمان لمدة 10 سنوات'), '10 سنوات على الموتور');
  assert.equal(w('ضمان 5 سنوات على الخزان: ضمان لمدة 5 سنوات على الخزان لضمان المتانة'), '5 سنوات على الخزان');
  assert.equal(w('تقدم هاير ضمانًا مدى الحياة على جميع محركات الحركة المباشرة'), 'مدى الحياة على الموتور');
});

test('two terms are both stated', () => {
  assert.equal(w('ضمان الجهاز (سنة واحدة) ضمان الضاغط (سنتين) اللون: أسود'), 'سنة، وسنتان على الضاغط');
  assert.equal(w('سعة الحلة : 56 لتر ضمان 5 سنوات شامل & 10 سنوات على الموتور'), '5 سنوات، و10 سنوات على الموتور');
  assert.equal(w('العمق 44 ضمان سنة و5 سنوات على الخزان الداخلى'), 'سنة، و5 سنوات على الخزان');
  assert.equal(w('الضمان عام شامل و خمس سنوات علي المبادل الحراري'), 'سنة، و5 سنوات على المبادل الحرارى');
});

test('a decimal from the fact before is not the term ("7.5 kg, one year")', () => {
  assert.equal(w('الوزن الإجمالي (كجم) 7.5 سنة ضمان شامل'), 'سنة');
});

test('English wording, and the English label', () => {
  const x = S.derive({ id: 1, title: 'x', description: 'Warranty: 5 years' }).warranty;
  assert.equal(x.en, '5 years');
  assert.equal(S.derive({ id: 2, title: 'x', description: 'ضمان 5 سنوات. 10 سنوات للموتور فضي' }).warranty.en, '5 years, 10 years on the motor');
});

test('عام is a year, with or without the word warranty', () => {
  assert.equal(w('التحكم ديجيتال بالمس ضمان عام من الهيئة العربية للتصنيع'), 'سنة');
  assert.equal(w('والتسخين لمدة عام ضد عيوب الصناعة من المغربي'), 'سنة');
  assert.equal(w('ضمان لمدة عامين'), 'سنتان');
  assert.equal(w('للاستخدام طوال العام نظام تبريد سريع'), undefined);
  assert.equal(w('الضمان: 10 شامل'), '10 سنوات');
});
