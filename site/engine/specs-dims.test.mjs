/* Product dimensions, as read from the real SADKO store's descriptions.

   Every string below is copied from a real product in store 18028328. That
   store writes dimensions in MILLIMETRES, in whatever axis order the supplier
   used, and the parser used to assume centimetres in width x depth x height:
   a 595 mm washer showed as "595 cm" wide, so the doorway check told every
   shopper it would not fit, and "1040*120*630mm" lost its leading digit and
   became "40 x 120 x 630 cm". The results are in CENTIMETRES. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../assets/js/specs.js');

const dims = (description, extra = {}) =>
  S.derive({ id: 1, title: 'x', description, ...extra }).dims;
const near = (got, want) => {
  assert.ok(got, 'expected dimensions, got none');
  for (const k of ['w', 'd', 'h'])
    assert.equal(got[k] == null ? got[k] : Math.round(got[k] * 10) / 10, want[k], 'axis ' + k);
};

test('a 4-digit millimetre triple keeps its first digit and becomes cm (Pluto TV 847322158)', () => {
  near(dims('مدخل USB ( صوت - صوره - فيديو ) الابعاد 1040*120*630mm مقاس الصوره على الشاشه 16:90'),
    { w: 104, d: 12, h: 63 });
});

test('the axis order stated before the numbers is honoured: height x width x depth (dishwasher)', () => {
  near(dims('رقم الموديل: DW-13F8AF(SS)-EG الأبعاد ( الارتفاعxالعرضxالعمق ): 845x598x600 مم'),
    { w: 59.8, d: 60, h: 84.5 });
});

test('TV "without stand" with width x height x depth and the unit far before the numbers', () => {
  near(dims('الأبعاد ( العرض × الارتفاع × العمق ) مم :- بدون القاعدة : 1288 × 745 × 77 بالقاعدة : 1288 × 817 × 240. الوزن'),
    { w: 128.8, d: 7.7, h: 74.5 });
});

test('English WxHxD in millimetres (Samsung TV)', () => {
  near(dims('المقاسات Set Size with Stand (WxHxD): 1450.9 x 869.6 x 281.8 mm, Set Size without Stand (WxHxD): 1450.9 x 831.9 x 25.7 mm'),
    { w: 145.1, d: 28.2, h: 87 });
});

test('the axis order may follow the numbers: (D*H*W) (cooker)', () => {
  near(dims('مع شواية نعم المقاسات 550 x 850 x 550 (D*H*W) خاصية الإشعال الذاتي'),
    { w: 55, d: 55, h: 85 });
});

test('a label heading a triple is not read as a single value (vacuum: width x length x height)', () => {
  near(dims('أبعاد المكنسة ( مم ) :- العرض × الطول × الارتفاع : 320 × 592 × 380 الوزن'),
    { w: 32, d: 59.2, h: 38 });
});

test('a fridge labelled "سم" with millimetre-sized numbers is read as millimetres', () => {
  near(dims('رقم الموديل: GR-RT622WE-PMN(06) الارتفاعxالعرضxالعمق: 1880x700x700 سم اللون'),
    { w: 70, d: 70, h: 188 });
});

test('separate labelled values carry their own millimetre unit (washer, microwave)', () => {
  near(dims('الحجم 8 كيلو اللون فضى العرض 500mm العمق 560mm الإرتفاع 850mm عدد الدورات'),
    { w: 50, d: 56, h: 85 });
  near(dims('كود المنتج 500015260 ارتفاع 315 mm عرض 519 mm العمق 437 mm عرض الصمام'),
    { w: 51.9, d: 43.7, h: 31.5 });
});

test('shipping-box dimensions are not the product\'s; "without the carton" ones are', () => {
  assert.equal(dims('رقم الموديل HB111138A اللون أبيض أبعاد الشحنة 39,3 x 30,7 x 13,5 سم; 2,58 كيلو جرام'), undefined);
  near(dims('الأبعاد بالكرتونة : 579 × 362 × 460 الأبعاد بدون الكرتونة : 513 × 307 × 429 الوزن الصافي'),
    { w: 51.3, d: 30.7, h: 42.9 });
});

test('a decimal comma is a decimal point, not a thousands separator (kettle)', () => {
  near(dims('اللون أبيض أبعاد المنتج 18,5 x 18 x 37 سم; 2,21 كيلو جرام السعة 2 ليتر'),
    { w: 18.5, d: 18, h: 37 });
});

test('a screen resolution is never read as dimensions', () => {
  assert.equal(dims('دقة الصورة 3840x2160 ريسيفر مدمج نعم'), undefined);
});

test('a label AFTER the numbers counts only when it is bracketed right there (Haier fridge 780286104)', () => {
  /* "الارتفاع * العمق * العرض" here starts the next line of the description;
     the numbers are width x depth x height like most. */
  near(dims('المروحة متعددة الشفرات 598x675x1725 الارتفاع * العمق * العرض 357 لتر الحجم الصافي'),
    { w: 59.8, d: 67.5, h: 172.5 });
});

test('a bracketed label may follow any millimetre word, e.g. "ملم (ارتفاع × عرض × عمق)" (mini-bar 794275249)', () => {
  near(dims('ثلاجة ميني بار WRH4KSS (فضي، 95 لتر): 825 × 450 × 490 ملم (ارتفاع × عرض × عمق) رفين'),
    { w: 45, d: 49, h: 82.5 });
});

test('real-store subcategories get their family: no-frost and defrost fridges, freezers, cookers', () => {
  const fam = id => S.derive({ id: 1, title: 'x', categoryId: id }).family;
  assert.equal(fam(38022268), 'fridge');   // نو فروست
  assert.equal(fam(38022269), 'fridge');   // ديفروست
  assert.equal(fam(38005649), 'freezer');  // فريزر رأسى
  assert.equal(fam(38022353), 'freezer');  // فريزر أفقى
  assert.equal(fam(50846528), 'cooker');   // 4 شعلة
  assert.equal(fam(50844229), 'cooker');   // 5 شعلة
  assert.equal(fam(38022202), 'cooker');   // أفران كهربائية
});

test('a fridge or washer is always tallest, so a reversed axis label is turned upright', () => {
  /* An Arabic heading typed left to right comes out reversed: Haier washer
     793198268 says height_depth_width over 595*510*850, i.e. 85 cm wide and
     59.5 tall. No such machine exists, so the two ends swap. */
  const washer = '(الارتفاع_العمق_العرض)مم الصافي: 595*510*850 الوزن الاجمالي(كجم): 63';
  near(dims(washer, { categoryId: 38003963 }), { w: 59.5, d: 51, h: 85 });
  near(dims('العرض 630 mm العمق 1020 mm الإرتفاع 670 mm', { categoryId: 38003963 }), { w: 63, d: 67, h: 102 });
  // The same text on an uncategorised product is left as labelled: no family, no rule.
  near(dims(washer), { w: 85, d: 51, h: 59.5 });
  // A chest freezer IS wider than tall, so freezers are exempt.
  near(dims('الأبعاد ( العرض × العمق × الارتفاع ) مم : 1315 × 765 × 910', { categoryId: 38022353 }), { w: 131.5, d: 76.5, h: 91 });
});

test('dash and slash triples are read when an axis heading comes first', () => {
  near(dims('الابعاد الخارجية عرض - عمق - ارتفاع /سم: 73 - 69.3 - 171.5 كفاءة الطاقة', { categoryId: 38022268 }), { w: 73, d: 69.3, h: 171.5 });
  near(dims('الابعاد الخارجية عرض - عمق - ارتفاع /سم: 62-63-164.5 كفاءة'), { w: 62, d: 63, h: 164.5 });
  assert.equal(dims('التردد 50 - 60 - 70 هرتز'), undefined);
  // "7" has lost a digit: that side is dropped, the others stay.
  near(dims('عرض - عمق - ارتفاع /سم: 7 - 64 - 172', { categoryId: 38022268 }), { w: undefined, d: 64, h: 172 });
});

test('three numbers that each carry their own axis word, before or after the number', () => {
  near(dims('182 سم ارتفاع × 75 سم عرض × 72.5 سم عمق الحماية'), { w: 75, d: 72.5, h: 182 });
  near(dims('أبعاد المنتج 35العمق x 65العرض x 14الارتفاع سم'), { w: 65, d: 35, h: 14 });
  near(dims('885 mm (الارتفاع) 900 mm (العرض) 600 mm (العمق)'), { w: 90, d: 60, h: 88.5 });
  near(dims('أبعاد الوحدة: الطول 245 × العرض 235 × الارتفاع 98 مم'), { w: 23.5, d: 24.5, h: 9.8 });
  // Model number, then "label number" pairs: the 220 belongs to the model.
  near(dims('FDF - 220 ارتفاع 875 mm عرض 715 mm العمق 705 mm السعة 165 L'), { w: 71.5, d: 70.5, h: 87.5 });
});

test('every spelling of "height" is read, and a following word is not glued to the number', () => {
  near(dims('الأبعاد: العرض:1200 ملم - االعمق : 725 ملم - الأرتفاع : 850 مم'), { w: 120, d: 72.5, h: 85 });
  near(dims('الأبعاد: عرض 43 - ارتفاع 63 - العمق 44 ضمان سنة'), { w: 43, d: 44, h: 63 });
});

test('an AC reports the indoor unit, with the outdoor unit kept apart', () => {
  const s = S.derive({ id: 1, title: 'x', categoryId: 38032005, description:
    'الحجم (طول × ارتفاع × عمق سم): الوحدة الداخلية: (1110 × 295 × 210) - الوحدة الخارجية: (880 × 710 × 340) كفاءة' });
  near(s.dims, { w: 111, d: 21, h: 29.5 });
  assert.equal(s.dims.part, 'indoor');
  near(s.dimsOut, { w: 88, d: 34, h: 71 });
});

test('a TV is wide, then tall, then thin, and is measured without its stand', () => {
  near(dims('بواسطة LG Shield 1228 x 715 x 70.8 معالج', { categoryId: 38022381 }), { w: 122.8, d: 7.1, h: 71.5 });
  const d = dims('بالحامل (العرضxالارتفاعxالعمق): 957.8x609x157 مم بدون حامل (العرضxالارتفاعxالعمق): 957.8x558.8x76.3 مم', { categoryId: 38022381 });
  near(d, { w: 95.8, d: 7.6, h: 55.9 });
  assert.equal(d.part, 'nostand');
});

test('the inside of an oven is never the size of the cooker', () => {
  const c = { categoryId: 50844229 };
  near(dims('الأبعاد الداخلية :- عرض × عمق × ارتفاع 490X380x760 ضمان', { ...c, title: 'فرن كريازي 5 ش 60 * 90 شبك زهر' }), { w: 90, d: 60, h: undefined });
  near(dims('الأبعاد : عرض 80 - عمق 60 ابعاد الفرن : عرض 76 - عمق 49 - ارتفاع 38 ستانلس', c), { w: 80, d: 60, h: undefined });
});

test('numbers with no axis words are kept as written, so the page claims no side', () => {
  assert.deepEqual(dims('أبعاد المنتج 25 x 26 x 18 سم').raw, [25, 26, 18]);
  assert.equal(dims('الأبعاد ( العرض × العمق × الارتفاع ) سم : 25 x 26 x 18').raw, undefined);
});

test('the centimetre shapes the parser always handled still work', () => {
  near(dims('Width: 55 cm.Depth: 62.5 cm.Height: 153.1 cm'), { w: 55, d: 62.5, h: 153.1 });
  near(dims('Width 59.5, Depth 64.5 and Height 101.5'), { w: 59.5, d: 64.5, h: 101.5 });
  near(dims('عرض 55 سم'), { w: 55, d: undefined, h: undefined });
  near(dims('55 x 62 x 153'), { w: 55, d: 62, h: 153 });
});

test('a TV size that cannot belong to its screen is not shown (55" listed at 145 cm, Samsung 722003798)', () => {
  const size = 'Set Size without Stand (WxHxD): 1450.9 x 831.9 x 25.7 mm';
  assert.equal(dims(size, { categoryId: 38022381, title: 'تليفزيون سامسونج 55 بوصة' }), undefined);
  near(dims(size, { categoryId: 38022381, title: 'تليفزيون سامسونج 65 بوصة' }), { w: 145.1, d: 2.6, h: 83.2 });
});

test('a capacity whose unit is in the label is read, and the freezer compartment is not', () => {
  const litre = d => S.derive({ id: 1, title: 'ثلاجة كريازى سولتير تربو - ليد سيلفر KH371NV/2', description: d }).cap.litre;
  assert.equal(litre('الماركة: كريازى السعة اللترية: 370 نو فروست سعة الفريزر باللتر: 83'), 370);
  assert.equal(litre('الماركة: كريازى سعة الفريزر باللتر: 83'), undefined);
});
