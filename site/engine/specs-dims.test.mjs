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

test('a fridge or washer whose own axis labels make it wider than tall shows no dimensions', () => {
  /* Haier washer 793198268: the store labels these numbers height_depth_width,
     which would make a 59.5 cm machine 85 cm wide and fail every doorway check.
     Showing nothing ("ask the showroom") is honest; guessing the axes is not. */
  const washer = '(الارتفاع_العمق_العرض)مم الصافي: 595*510*850 الوزن الاجمالي(كجم): 63';
  assert.equal(dims(washer, { categoryId: 38003963 }), undefined);
  // The same text on an uncategorised product is left alone: no family, no rule.
  assert.ok(dims(washer));
  // A chest freezer IS wider than tall, so freezers are exempt.
  assert.ok(dims('الأبعاد ( العرض × العمق × الارتفاع ) مم : 1315 × 765 × 910', { categoryId: 38022353 }));
});

test('the centimetre shapes the parser always handled still work', () => {
  near(dims('Width: 55 cm.Depth: 62.5 cm.Height: 153.1 cm'), { w: 55, d: 62.5, h: 153.1 });
  near(dims('Width 59.5, Depth 64.5 and Height 101.5'), { w: 59.5, d: 64.5, h: 101.5 });
  near(dims('عرض 55 سم'), { w: 55, d: undefined, h: undefined });
  near(dims('55 x 62 x 153'), { w: 55, d: 62, h: 153 });
});
