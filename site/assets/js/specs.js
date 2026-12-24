/* ============================================================================
   SADKO spec engine — turns a catalogue row into normalised, comparable specs.
   ----------------------------------------------------------------------------
   The catalogue we have is a scrape: `title` + a free-text `description` that
   happens to carry the manufacturer's spec sheet in a semi-consistent shape
   ("280 Liter", "Dimensions: Width: 55 cm.Depth: 62.5 cm.", "9 KG",
   "2.25 حصان", "65 بوصة", "Class (A)"). This module reads those out into fixed
   fields so the finder, the suitability panel and the energy calculator can all
   reason about the same numbers.

   HONESTY RULE — the one thing that must never be broken here: a spec we could
   not read is `undefined`, never a guess and never a zero. Every consumer is
   expected to say "غير متوفر" and to refuse to filter on a spec it doesn't
   have, rather than silently drop a product that might have been the right one.

     skSpecs.derive(product) -> { brand, capacity, dims, energy, … , known: [] }
     skSpecs.of(product)     -> memoised derive()
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- text normalisation ---------- */
  const AR_DIGITS = /[٠-٩]/g;
  function norm(s) {
    return String(s || '')
      .replace(/&nbsp;|&#160;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(AR_DIGITS, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[٫،]/g, '.')
      .replace(/‏|‎|‪|‬/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  const num = s => { const n = parseFloat(String(s).replace(/,/g, '')); return isFinite(n) ? n : undefined; };

  /* ---------- brands (bilingual) ---------- */
  const BRANDS = [
    ['Kiriazi', 'كريازي', ['كريازى', 'kiriazi']],
    ['Fresh', 'فريش', ['فريش', 'fresh']],
    ['Sharp', 'شارب', ['شارب', 'sharp']],
    ['Toshiba', 'توشيبا', ['توشيبا', 'toshiba']],
    ['Tornado', 'تورنيدو', ['تورنيدو', 'tornado']],
    ['Carrier', 'كاريير', ['كاريير', 'كارير', 'carrier']],
    ['Unionaire', 'يونيون اير', ['يونيون اير', 'يونيونير', 'unionaire']],
    ['White Whale', 'وايت ويل', ['وايت ويل', 'white whale']],
    ['Zanussi', 'زانوسي', ['زانوسي', 'زانوسى', 'zanussi']],
    ['Beko', 'بيكو', ['بيكو', 'beko']],
    ['LG', 'إل جي', ['إل جي', 'ال جي', 'lg']],
    ['Samsung', 'سامسونج', ['سامسونج', 'سامسونغ', 'samsung']],
    ['Hoover', 'هوفر', ['هوفر', 'hoover']],
    ['Universal', 'يونيفرسال', ['يونيفرسال', 'universal']],
    ['Koldair', 'كولدير', ['كولدير', 'koldair']],
    ['Midea', 'ميديا', ['ميديا', 'midea']],
    ['Haier', 'هاير', ['هاير', 'haier']],
    ['Bosch', 'بوش', ['بوش', 'bosch']],
    ['Electrolux', 'إلكترولوكس', ['إلكترولوكس', 'electrolux']],
    ['Ariston', 'أريستون', ['أريستون', 'اريستون', 'ariston']],
    ['Olympic', 'أوليمبيك', ['أوليمبيك', 'اوليمبيك', 'olympic']],
    ['Jac', 'جاك', ['جاك', 'jac']],
    ['Gree', 'جري', ['جري', 'gree']],
    ['TCL', 'تي سي إل', ['tcl']],
    ['Hisense', 'هايسنس', ['هايسنس', 'hisense']],
    ['Philips', 'فيليبس', ['فيليبس', 'philips']],
    ['Braun', 'براون', ['براون', 'braun']],
    ['Moulinex', 'مولينكس', ['مولينكس', 'moulinex']],
    ['Black & Decker', 'بلاك اند ديكر', ['بلاك اند ديكر', 'black &amp; decker', 'black & decker', 'black+decker']],
    ['Kenwood', 'كينوود', ['كينوود', 'kenwood']],
    ['Tefal', 'تيفال', ['تيفال', 'tefal']],
    ['Delonghi', 'ديلونجي', ['ديلونجي', 'delonghi', "de'longhi"]],
    ['Panasonic', 'باناسونيك', ['باناسونيك', 'panasonic']],
    ['Dora', 'دورا', ['دورا', 'dora']],
    ['Passap', 'باساب', ['باساب', 'passap']],
    ['Sona', 'سونا', ['سونا', 'sona']],
    ['Home Elec', 'هوم اليك', ['هوم اليك', 'home elec']],
    ['General', 'جنرال', ['جنرال', 'general']],
  ];
  /* Arabic letters that are spelled either way: Ecwid's registered "كريازي"
     never matched the list's "كريازى", so Kiriazi showed as an unknown brand
     with no logo. Both sides are folded before comparing. */
  const foldAr = s => String(s).replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[أإآ]/g, 'ا');
  /* Compiled once. brandOf used to build every keyword's RegExp on every call,
     i.e. ~40 patterns for each of the ~990 products the shop derives on load
     (profiled at ~0.3 s of a throttled phone's load). Same patterns, same
     order, so the same brand wins. */
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let BRAND_RES = null;
  const brandRes = () => BRAND_RES || (BRAND_RES = BRANDS.map(([en, ar, keys]) => ({
    en, ar,
    res: keys.map(k => (/[a-z]/i.test(k) ? new RegExp('(^|[^a-z])' + escRe(k) + '([^a-z]|$)', 'i')
                                          : new RegExp(escRe(foldAr(k))))),
  })));
  function brandOf(hay) {
    const H = foldAr(hay);
    for (const b of brandRes()) {
      for (const re of b.res) if (re.test(H)) return { en: b.en, ar: b.ar };
    }
    return undefined;
  }

  /* The brand the owner registered on the product (Ecwid's BRAND attribute) is
     authoritative, and was being ignored: only the fixed list above was scanned,
     so a product whose brand is registered but not in that list showed the brand
     as unavailable. Known brands keep their bilingual names; any other registered
     brand is shown as typed, in both languages, rather than dropped. */
  function registeredBrand(v) {
    /* \s, not s: the bare "s" stripped the letter, so "Samsung" read "Sam ung". */
    const name = String(v == null ? '' : v).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) return undefined;
    return brandOf(norm(name)) || { en: name, ar: name };
  }

  /* ---------- dimensions (cm) ---------- */
  // Handles "Width: 55 cm.Depth: 62.5 cm.Height: 153.1 cm", "Width 59.5, Depth 64.5 and Height 101.5",
  // "عرض 55 سم", "العرض 500mm", and triples such as "55 x 62 x 153" or
  // "( الارتفاعxالعرضxالعمق ): 845x598x600 مم". Always answers in CENTIMETRES.
  //
  // The real store writes millimetres, in whatever axis order the supplier used,
  // so a triple's unit and axis order are read from the words around it
  // (engine/specs-dims.test.mjs has the real shapes). No lookbehind: older
  // Safari throws on it, which would take the whole script down.
  const DIM_MM = /(?:mm|مم|ملم|مللي|ملليمتر|مليمتر|ملليميتر|بالملليميتر|بالمللى|بالمللي)(?![a-zء-ي])/i;
  const DIM_CM = /(?:cm|سم|س\.م|سنتيمتر|سنتى|سنتي)(?![a-zء-ي])/i;
  const DIM_N = '(\\d{1,4}(?:[.,]\\d{1,2})?)';
  const DIM_X = '\\s*(?:mm|cm)?\\s*[x×X*]\\s*';
  const DIM_AX = '((?:ا?ال)?(?:عرض|عمق|[اأإآ]رتفاع|طول)|width|depth|height|length|[WDHL])';
  const DIM_SEP = '\\s*[x×X*_/\\-–]\\s*';
  const dnum = s => num(String(s).replace(',', '.'));   // "18,5" is 18.5, never 185
  function axisOf(word) {
    const w = String(word).toLowerCase();
    if (/عرض|width|^w$/.test(w)) return 'w';
    if (/عمق|depth|طول|length|^d$|^l$/.test(w)) return 'd';
    if (/رتفاع|height|^h$/.test(w)) return 'h';
    return null;
  }
  // The last "A x B x C" axis label in `text`, as ['h','w','d'], or null.
  function axisOrder(text) {
    const re = new RegExp(DIM_AX + DIM_SEP + DIM_AX + DIM_SEP + DIM_AX, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = axesOf([m[1], m[2], m[3]]) || last;
    return last;
  }
  /* Three axis words → three axes. "طول" (length) is whichever axis the other
     two leave free: "الطول العرض العمق" means height, "طول × ارتفاع × عمق" width. */
  function axesOf(words) {
    const isLen = w => /طول|length|^l$/i.test(w);
    const o = words.map(w => (isLen(w) ? null : axisOf(w)));
    if (words.filter(isLen).length === 1) {
      const free = ['w', 'd', 'h'].filter(a => o.indexOf(a) < 0);
      if (free.length === 1 && (free[0] !== 'h' || words.some(w => /طول/.test(w)))) o[o.indexOf(null)] = free[0];
    }
    return o[0] && o[1] && o[2] && new Set(o).size === 3 ? o : null;
  }
  // To cm. A stated unit wins, except that nothing in a home is 3 m on a side,
  // so a "سم" triple reading 1880 x 700 x 700 is millimetres mislabelled.
  function toCm(raw, unit) {
    const max = Math.max.apply(null, raw.filter(v => v != null));
    const mm = unit === 'mm' || max > 300 || (unit !== 'cm' && max > 250);
    return raw.map(v => (v == null ? v : Math.round((mm ? v / 10 : v) * 10) / 10));
  }
  function unitIn(text) {
    // The LAST unit word wins: it is the one nearest the numbers.
    let at = -1, unit = null, m;
    const scan = (re, u) => { const g = new RegExp(re.source, 'gi'); while ((m = g.exec(text))) if (m.index >= at) { at = m.index; unit = u; } };
    scan(DIM_MM, 'mm'); scan(DIM_CM, 'cm');
    return unit;
  }
  const DIM_U = '(?:mm|cm|مم|ملم|سم|سنتيمتر[اًا]*|مليمتر|ملليمتر)?';
  const DIM_NOT_PRODUCT = /شحن|الشحنة|كرتون|العبوة|التغليف|المعبأ|الصندوق|اجمال|إجمال|shipping|packag|carton/i;
  /* Sizes of something other than the appliance: its box, the cut-out it drops
     into, a grill plate, the inside of its oven. Cut away before reading, up to
     the next "dimensions" heading, so they can never be taken for the product. */
  function withoutOtherSizes(hay) {
    const tail = '(?:(?!بعاد|ضمان)[\\s\\S]){0,80}';
    let t = hay.replace(new RegExp('[اأ]بعاد(?:ه)?\\s*(?:الداخلي[ةه]|اللوح|المتخصص[ةه]|المكان|ال?كرتون[ةه]|الصندوق|المنتج\\s*المعب[أا]|الشحن[ةه]|العبو[ةه])' + tail, 'g'), ' ');
    const oven = t.search(/[اأ]بعاد\s*الفرن/);
    if (oven > 0 && /(?:عرض|العرض)\s*:?\s*\d/.test(t.slice(0, oven)))
      t = t.slice(0, oven) + ' ' + t.slice(oven).replace(new RegExp('^[اأ]بعاد\\s*الفرن' + tail), '');
    return t;
  }

  /* "A x B x C" with no labels of its own. Returns the numbers in cm in the
     order written, plus the axes when the words around say which is which. */
  function tripleOf(hay) {
    const re = new RegExp('(^|[^\\d.,])' + DIM_N + DIM_X + DIM_N + DIM_X + DIM_N + '(?![\\d])', 'g');
    let m;
    while ((m = re.exec(hay))) {
      const start = m.index + m[1].length, end = m.index + m[0].length;
      const before = hay.slice(Math.max(0, start - 90), start);
      const near = before.slice(-28);
      // A shipping box is not the product, but "بدون الكرتونة" (without the carton) is.
      if (!/بدون\s*(?:ال)?كرتون/.test(near) && DIM_NOT_PRODUCT.test(near)) continue;
      const raw = [dnum(m[2]), dnum(m[3]), dnum(m[4])];
      if (raw.some(v => !(v > 0))) continue;
      const after = hay.slice(end, end + 16);
      // A label after the numbers counts only bracketed right there, "… 550 (D*H*W)";
      // an unbracketed one is usually the heading of the NEXT line.
      const afterOrder = (hay.slice(end, end + 40).match(/^\s*(?:mm|cm|مم|ملم|مللي|مليمتر|ملليمتر|سم)?\s*\(([^)]{3,40})\)/i) || [])[1] || '';
      const unit = unitIn(after.slice(0, 10)) || unitIn(before);
      const cm = toCm(raw, unit);
      if (cm.some(v => v > 400)) continue;
      const bare = before.match(new RegExp(DIM_AX + '\\s+' + DIM_AX + '\\s+' + DIM_AX + '[^\\d]{0,16}$', 'i'));
      return { raw, cm, order: axisOrder(before) || axisOrder(afterOrder) || (bare && axesOf(bare.slice(1, 4))) };
    }
    return undefined;
  }

  /* Three numbers that each carry their own axis word, in either order:
     "عرض 108.2 x ارتفاع 33.8 x عمق 22.5" or "35العمق x 65العرض x 14الارتفاع". */
  function labelledTriple(hay) {
    const sep = '\\s*[x×X*|\\-–.]?\\s*', n = DIM_N + '\\s*' + DIM_U;
    const ax = '\\(?\\s*' + DIM_AX + '\\s*\\)?';
    const shapes = [
      [new RegExp('(^|[^\\d.,])' + n + '\\s*' + ax + sep + n + '\\s*' + ax + sep + n + '\\s*' + ax + '(?!\\s*:?\\s*\\d)', 'i'), [2, 4, 6], [3, 5, 7]],
      [new RegExp('(^|[^ء-ي])' + [0, 1, 2].map(() => DIM_AX + '\\s*:?\\s*' + n + '(?![\\d])').join('\\s*[x×X*]\\s*'), 'i'), [3, 5, 7], [2, 4, 6]],
    ];
    for (const [re, ni, ai] of shapes) {
      const m = hay.match(re);
      if (!m) continue;
      const order = axesOf(ai.map(i => m[i]));
      const raw = ni.map(i => dnum(m[i]));
      if (!order || raw.some(v => !(v > 0))) continue;
      const cm = toCm(raw, unitIn(m[0] + hay.slice(m.index + m[0].length, m.index + m[0].length + 6)));
      if (cm.every(v => v <= 400)) return { raw, cm, order };
    }
    return undefined;
  }

  /* "عرض - عمق - ارتفاع /سم: 70 - 68 - 172.3" and "عرض/عمق/إرتفاع: 975/220/318":
     numbers joined by dashes or slashes are dimensions ONLY right after an axis
     label; anywhere else they are dates, ranges and model numbers. */
  function headedTriple(hay) {
    const re = new RegExp(DIM_AX + DIM_SEP + DIM_AX + DIM_SEP + DIM_AX + '([^\\d]{0,14})' +
      DIM_N + '\\s*[-–/]\\s*' + DIM_N + '\\s*[-–/]\\s*' + DIM_N + '(?![\\d])', 'gi');
    let m;
    while ((m = re.exec(hay))) {
      const before = hay.slice(Math.max(0, m.index - 30), m.index);
      if (DIM_NOT_PRODUCT.test(before)) continue;
      const order = axesOf([m[1], m[2], m[3]]);
      const raw = [dnum(m[5]), dnum(m[6]), dnum(m[7])];
      if (order && raw.every(v => v > 0)) return { raw, cm: toCm(raw, unitIn(before + m[4])), order };
    }
    return undefined;
  }

  // Single labelled values scattered through the text: "العرض 55 سم … العمق 60 سم".
  function singlesOf(hay, family) {
    const grab = word => {
      const re = new RegExp('(^|[^ء-يa-z]|سم|مم)(?:' + word + ')(?:\\s*(?:الفعلي|والغطاء\\s*مغلق))?\\s*' +
        '(?:ب\\s*ـ*\\s*\\(?\\s*(?:سم|ال\\S*متر)\\s*\\)?|بالسم)?\\s*[:\\-]?\\s*(\\d+(?:[.,]\\d+)?)(?:\\s*(mm|مم|ملم|cm|سم|س\\.م))?' +
        // a range: "67 إلى 69 سم"
        '(?:\\s*[إا]ل[ىي]\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:mm|مم|ملم|cm|سم)?)?', 'gi');
      let m;
      while ((m = re.exec(hay))) {
        const rest = hay.slice(m.index + m[0].length);
        if (/^\s*[x×X*]\s*\d|^\s*\/\s*\d|^[\d.,]*\d/.test(rest)) continue;   // heads a triple
        if (!m[3] && /^[ء-يa-z]/i.test(rest)) continue;                       // "10الطول": the number belongs to the NEXT word
        // "عمق 65.5 مم" on a fridge: centimetres, whatever the unit says.
        const unit = !m[3] ? null : /mm|مم|ملم/i.test(m[3]) && !(TALL[family] && dnum(m[2]) < 100) ? 'mm' : 'cm';
        const lo = dnum(m[2]), hi = m[4] ? dnum(m[4]) : lo;
        if (hi - lo > lo * 0.1) continue;                                     // "65 to 90 cm" is a product range, not a size
        const v = toCm([Math.max(lo, hi)], unit)[0];                          // the larger end: it has to fit
        if (v > 5 && v < 400) return v;
      }
      return undefined;
    };
    const w = grab('width|(?:ال)?عرض');
    const d = grab('depth|ا?(?:ال)?عمق');
    let h = grab('height|(?:ال)?[اأإآ]رتفاع');
    if (h === undefined && w !== undefined && d !== undefined) h = grab('الطول');
    return { w, d, h };
  }

  /* Families big enough that a few centimetres can only be a unit slip. */
  const BIG = { fridge: 1, freezer: 1, washer: 1, dishwasher: 1, watercooler: 1, cooker: 1, ac: 1, tv: 1 };

  /* What we know about the shape of an appliance, applied to what the store
     typed. Returns {w,d,h} plus:
       raw   the numbers as written, when nothing says which axis is which.
             The page then prints "Dimensions 38 × 33 × 14" and claims no axis.
       part  'indoor' (an AC's indoor unit) or 'nostand' (a TV without its feet) */
  function settle(t, family) {
    let cm = t.cm.slice(), order = t.order, sure = !!order;
    // "60*63*172mm" on a freezer: the numbers are centimetres, the unit is a slip.
    if (BIG[family] && family !== 'tv' && Math.max.apply(null, cm) < 30 && Math.max.apply(null, t.raw) >= 40) cm = t.raw.slice();
    // "595*555*84": two millimetre figures and one in centimetres.
    if (TALL[family]) cm = cm.map((v, i) => (v < 20 && t.raw[i] >= 40 && t.raw[i] <= 220 ? t.raw[i] : v));
    // A 9 × 9 × 9 cm washing machine is a placeholder somebody left in.
    if (BIG[family] && Math.max.apply(null, cm) < 30) return undefined;

    const desc = cm.slice().sort((a, b) => b - a);
    if (!order && (family === 'tv' || family === 'ac')) {
      // Both are wide, lower than they are wide, and thin. No other reading exists.
      return { w: desc[0], h: desc[1], d: desc[2] };
    }
    if (!order && (TALL[family] || (family === 'freezer' && desc[0] > 140))) {
      const rest = cm.slice(); rest.splice(rest.indexOf(desc[0]), 1);
      // 60 cm is the standard cabinet width, so a lone 59–60.5 side is the width.
      const std = rest.filter(v => v >= 59 && v <= 60.5).sort((a, b) => a - b)[0];
      const out = { h: desc[0] };
      if (std) { out.w = std; rest.splice(rest.indexOf(std), 1); out.d = rest[0]; return out; }
      out.w = rest[0]; out.d = rest[1];
      if (cm[2] !== desc[0]) out.raw = cm;       // which side faces front was not said
      return out;
    }
    const out = {};
    (order || ['w', 'd', 'h']).forEach((ax, i) => { out[ax] = cm[i]; });
    if (!sure) out.raw = cm;
    return out;
  }

  /* Labels that contradict the appliance. An Arabic heading typed left to right
     comes out reversed, so a washer reads 85 cm wide and 59.5 cm tall: these
     appliances are always tallest, so the height and the tallest side swap. A
     cooker or washer is never half as wide as it is deep, so those swap too. */
  function upright(d, family) {
    if (d && TALL[family]) ['w', 'd'].forEach(k => {
      if (d[k] < 20) d[k] = undefined;         // "7 - 64 - 172": a digit was lost, so that side is not shown
    });
    if (!d || !d.w || !d.d) return d;
    if (TALL[family] && d.h && d.h < Math.max(d.w, d.d)) {
      const k = d.w >= d.d ? 'w' : 'd', v = d[k];
      d[k] = d.h; d.h = v;
    }
    if ((TALL[family] || family === 'cooker') && d.d > d.w * 1.3) { const v = d.w; d.w = d.d; d.d = v; delete d.raw; }
    return d;
  }

  const full = d => !!(d && d.w && d.d && d.h);
  function dimsOf(all, family, title) {
    let hay = withoutOtherSizes(all), part;
    if (family === 'tv') {
      const bare = hay.match(/(?:بدون\s*(?:ال)?(?:قاعد[ةه]|حامل|استاند)|without\s*stand)[^\d]{0,50}\d[\s\S]{0,60}/i);
      if (bare) {
        const t = tripleOf(hay.slice(Math.max(0, bare.index - 60), bare.index) .replace(/\d/g, ' ') + bare[0]);
        if (t) return Object.assign(settle(t, family) || {}, { part: 'nostand' });
      }
    }
    if (family === 'ac' && /الوحد[ةه]\s*الخارجي[ةه]|outdoor/i.test(hay)) part = 'indoor';
    const tag = d => { if (d && part) d.part = part; return d; };

    let t = labelledTriple(hay) || headedTriple(hay);
    if (t) { const d = settle(t, family); if (d) return tag(upright(d, family)); }
    let one = singlesOf(hay, family);
    if (full(one)) return tag(upright(one, family));
    t = tripleOf(hay);
    if (t) { const d = settle(t, family); if (d) return tag(upright(d, family)); }

    if (!one.w && !one.d && family === 'cooker') {
      // Cookers are sold by footprint: "5 burners 60 * 90". The wide side is the front.
      const m = title.match(/(?:^|[^\d])(\d{2,3})\s*[x×X*]\s*(\d{2,3})(?!\s*[x×X*\d])/) || hay.match(/(?:[اأ]بعاد|مقاس\S*)[^\d]{0,30}(\d{2,3})\s*[x×X*]\s*(\d{2,3})(?!\s*[x×X*\d])/);
      const a = m && [num(m[1]), num(m[2])];
      if (a && a.every(v => v >= 45 && v <= 120)) one = { w: Math.max(a[0], a[1]), d: Math.min(a[0], a[1]), h: one.h };
      else {
        // "مقاس الفرن : 90 سم": built-in ovens and hobs are sized by width alone.
        const only = hay.match(/(?:[اأ]بعاد|مقاس\s*(?:الفرن|المسطح|البوتاجاز))\s*:?\s*(\d{2})\s*سم/);
        if (only && +only[1] >= 45) one = { w: +only[1], d: undefined, h: one.h };
      }
    }
    if (one.w || one.d || one.h) return tag(upright(one, family));

    // Two figures under a "dimensions" heading, e.g. a sandwich maker "الابعاد 25*33".
    const two = hay.match(/(?:[اأ]بعاد|مقاس(?:ات)?\s*الشفاط)\s*(?:المنتج)?\s*:?\s*(\d{2}(?:\.\d)?)\s*[x×X*]\s*(\d{2}(?:\.\d)?)(?!\s*[x×X*\d.])/);
    if (two) return { raw: [num(two[1]), num(two[2])] };
    return undefined;
  }

  /* An AC is two boxes. The outdoor one needs its own row: it decides whether
     the bracket or balcony is big enough. */
  function outdoorOf(hay, family) {
    if (family !== 'ac') return undefined;
    const heading = (hay.match(/(?:[اأ]بعاد|الحجم)[^\d]{0,60}/) || [''])[0];
    const re = /الوحد[ةه]\s*الخارجي[ةه]/g;
    let m;
    while ((m = re.exec(hay))) {
      const seg = withoutOtherSizes(hay.slice(m.index, m.index + 130));
      // The axis heading is often given once, above both units.
      const t = headedTriple(seg) || tripleOf(axisOrder(seg) ? seg : heading + ' ' + seg);
      const d = t && settle(t, family);
      if (full(d) && d.w >= 50) return d;
    }
    return undefined;
  }

  /* ---------- warranty ----------
     Ecwid has no warranty field, so the term lives in the description, in some
     sixty different wordings. Read into { years, months, parts: [...] } where
     `parts` are the separate terms on a motor, compressor, tank and so on.

     Three things look like a warranty and are not, and are cut out first:
       · "مدة توفير قطع غيار المنتج من الوكيل بعد انتهاء فترة الضمان 10 سنين"
         is how long spare parts stay available AFTER the warranty ends
       · "لضمان أداء موثوق" is the verb "to ensure"
       · "سياسة الضمان لمدة 10 سنوات" points at a policy whose term (a motor
         only) was already given
     "ضمان عام" is one year (عام = سنة), as SADKO writes it. */
  const W_WORDS = { 'خمس': 5, 'ثلاث': 3, 'اربع': 4, 'أربع': 4, 'ست': 6, 'سبع': 7, 'ثمان': 8, 'ثماني': 8, 'تسع': 9, 'عشر': 10 };
  const W_YEARS = '(?:سنوات|سنين|[أا]عوام|سن[ةه]|عام[اًا]*|years?|yrs?)';
  const W_MONTHS = '(?:[أا]شهر|شهور|شهر[اًا]*|months?)';
  // 1 number, 2 year unit, 3 month unit, 4 number word, 5 two years, 6 one year
  const W_DUR = '(?:(\\d{1,2})\\s*(?:(' + W_YEARS + ')|(' + W_MONTHS + '))|(' + Object.keys(W_WORDS).join('|') + ')\\s*(?:سنوات|سنين|[أا]عوام)' +
                '|(سنتين|سنتان|سنتي|عامين|عامان)|(سن[ةه](?:\\s*واحد[ةه])?|عام\\s*واحد))(?![ء-يa-z])';
  const W_PARTS = [
    ['motor', 'الموتور', 'motor', /موتور|ماتور|محرك|motor/],
    ['compressor', 'الضاغط', 'compressor', /ضاغط|كمبروسر|كومبريسور|compressor/],
    ['tank', 'الخزان', 'tank', /خزان|tank/],
    ['exchanger', 'المبادل الحرارى', 'heat exchanger', /مبادل/],
    ['spares', 'قطع الغيار', 'spare parts', /قطع\s*(?:ال)?غيار/],
  ];
  const partIn = txt => W_PARTS.find(p => p[3].test(txt));
  function durOf(m, at) {
    if (m[at]) return m[at + 2] ? { months: +m[at] } : { years: +m[at] };
    if (m[at + 3]) return { years: W_WORDS[m[at + 3]] };
    if (m[at + 4]) return { years: 2 };
    return m[at + 5] ? { years: 1 } : null;
  }
  function warrantyOf(hay) {
    const t = hay.replace(/ضمان[ًاـ]*(?=\s)/g, 'ضمان')
      .replace(new RegExp('(?:بعد\\s*انتهاء\\s*)فتر[ةه]\\s*الضمان\\s*[.:]?\\s*(?:' + W_DUR + ')?', 'gi'), ' | ')
      .replace(/سياس[ةه]\s*الضمان\s*لمد[ةه]\s*\d+\s*\S+/g, ' | ')
      .replace(/(^|\s)و?لضمان(?=\s)/g, '$1|');
    const out = { years: undefined, months: undefined, parts: [] };
    const put = (dur, part, weak) => {
      if (!dur || (dur.years != null && !(dur.years >= 1 && dur.years <= 25)) || (dur.months != null && !(dur.months >= 1))) return;
      if (dur.months && dur.months % 12 === 0) dur = { years: dur.months / 12 };
      if (part) {
        if (!out.parts.some(p => p.key === part[0])) out.parts.push(Object.assign({ key: part[0], ar: part[1], en: part[2] }, dur));
      } else if (out.years == null && out.months == null) Object.assign(out, dur);
      else if (!weak && (dur.years || 0) < (out.years || 0)) Object.assign(out, dur);   // two main terms: promise the shorter
    };
    const END = '(?:\\s*(?:شامل[ةه]?|مجان[يى]))*';
    const TO = '\\s*(?:على|علي|ال|لل|ل)?\\s*';
    const PART = '(?:ال)?(?:موتور|ماتور|محرك|ضاغط|كمبروسر|خزان|مبادل)';
    let rest = t, m;

    // ضمان … <term>. Only filler words may sit between, so a term cannot be borrowed from the next fact.
    const FILL = '(?:[\\s:.\\-(]|لمد[ةه]|مجان[يى]|شامل|كامل|المنتج|مع|الجهاز|الثلاج[ةه]|الشفاط|المروح[ةه]|البوتاجاز|الخلاط|الدفاي[ةه]|' +
                 'محضر[ةه]\\s*القهو[ةه]|الميكروويف|الضاغط|الموتور|المحرك|خارجي|داخلي|قطع\\s*الغيار|على|الخزان|ميراكو|ضمان|الضمان|هو|هي)*';
    const A = new RegExp('(?:^|[^ء-ي])(?:ال|بال|لل|ب|و)?ضمان(' + FILL + ')' + W_DUR + '(' + END + '(?:' + TO + PART + '(?![ء-ي]{3}))?)', 'gi');
    const MORE = new RegExp('^\\s*(?:[,.&+]|و)?\\s*(?:و\\s*)?' + W_DUR + TO + '(' + PART + ')', 'i');
    let cut = '';
    let last = 0;
    while ((m = A.exec(t))) {
      const lead = t.slice(Math.max(0, m.index - 150), m.index);
      const part = partIn(m[1]) || partIn(m[8] || '') ||
        // "The quattro INVERTER saves 70% …, a warranty of 10 years": a term on the motor.
        (/^\s*لمد/.test(m[1]) && /[إا]نفرتر[^|]*توفير/.test(lead) ? W_PARTS[0] : undefined);
      put(durOf(m, 2), part);
      let end = m.index + m[0].length, x;
      while ((x = t.slice(end).match(MORE))) { put(durOf(x, 1), partIn(x[7])); end += x[0].length; }
      cut += t.slice(last, m.index) + ' | '; last = end; A.lastIndex = end;
    }
    rest = cut + t.slice(last);

    // "سنوات الضمان 2"
    if ((m = rest.match(/سنوات\s*الضمان\s*:?\s*(\d{1,2})(?!\d)/))) put({ years: +m[1] }, null, true);
    // "الضمان: 10 شامل": the word "years" was left out; the same makers write it elsewhere.
    if ((m = rest.match(/ضمان\s*:\s*(\d{1,2})\s*شامل/))) put({ years: +m[1] }, null, true);
    // "الضمان عام شامل و خمس سنوات على المبادل الحرارى"
    if ((m = rest.match(new RegExp('ضمان\\s*عام\\s*شامل\\s*و\\s*' + W_DUR + TO + '(' + PART + ')')))) { put({ years: 1 }, null, true); put(durOf(m, 1), partIn(m[7])); }
    // "ضمان عام", "الضمان: عام": one year.
    if (/ضمان\s*:?\s*(?:شامل\s*)?عام(?![ء-ي])/.test(rest)) put({ years: 1 }, null, true);
    // "لمدة عام ضد عيوب الصناعة": a warranty that never uses the word.
    if ((m = rest.match(new RegExp('لمد[ةه]\\s*(?:عام|' + W_DUR + ')\\s*ضد\\s*عيوب')))) put(durOf(m, 1) || { years: 1 }, null, true);
    // "5 سنوات ضمان مجاني شامل". A decimal before "سنة" is the previous fact ("الوزن 7.5 سنة ضمان").
    if ((m = rest.match(new RegExp('(?:^|[^\\d.,])' + W_DUR + '\\s+(?:لل|ال)?ضمان', 'i')))) put(durOf(m, 1), null, true);
    if (/ضمان\s*مدى\s*الحيا[ةه]/.test(t)) {
      const p = partIn(t.slice(t.search(/ضمان\s*مدى\s*الحيا[ةه]/)).slice(0, 60));
      if (p) out.parts.push({ key: p[0], ar: p[1], en: p[2], life: true }); else out.life = true;
    }
    if ((m = t.match(/warranty\s*[:\-]?\s*(\d{1,2})\s*year|(\d{1,2})[\s-]*years?\s*warranty/i))) put({ years: +(m[1] || m[2]) }, null, true);

    if (out.years == null && out.months == null && !out.life && !out.parts.length) return undefined;
    const ar = x => x.life ? 'مدى الحياة'
      : x.months ? (x.months === 1 ? 'شهر' : x.months === 2 ? 'شهران' : x.months <= 10 ? x.months + ' أشهر' : x.months + ' شهراً')
      : x.years === 1 ? 'سنة' : x.years === 2 ? 'سنتان' : x.years <= 10 ? x.years + ' سنوات' : x.years + ' سنة';
    const en = x => x.life ? 'lifetime' : x.months ? x.months + (x.months === 1 ? ' month' : ' months') : x.years + (x.years === 1 ? ' year' : ' years');
    const main = out.years != null || out.months != null || out.life;
    const bits = (f, on, k) => (main ? [f(out)] : []).concat(out.parts.map(p => f(p) + on + p[k]));
    out.ar = bits(ar, ' على ', 'ar').join('، و');
    out.en = bits(en, ' on the ', 'en').join(', ');
    return out;
  }

  /* ---------- capacity ---------- */
  // Each unit is kept in its own field: comparing 9 kg against 280 L is meaningless,
  // and a single "capacity" number would invite exactly that mistake.
  function capacityOf(hay) {
    const one = (re, lo, hi) => {
      const m = hay.match(re);
      if (!m) return undefined;
      const v = num(m[1]);
      return (v >= lo && v <= hi) ? v : undefined;
    };
    return {
      litre: one(/(\d{2,4}(?:\.\d)?)\s*(?:liter|litre|لتر)/i, 3, 900)
          // "السعة اللترية: 370": the unit is in the label, not after the number
          || one(/السع[ةه]\s*اللتري[ةه]\s*:?\s*(\d{2,4}(?:\.\d)?)(?![\d.])/, 3, 900),
      kg:    one(/(?:capacity\s*[:\-]?\s*)?(\d{1,2}(?:\.\d)?)\s*(?:kg|كجم|كيلو)/i, 1, 30),
      feet:  one(/(\d{1,2})\s*(?:feet|قدم)/i, 3, 30),
      inch:  one(/(\d{2})\s*(?:inch|"|بوصة)/i, 14, 100),
      hp:    one(/(\d(?:\.\d{1,2})?)\s*(?:hp|حصان)/i, 0.5, 6),
      // Arabic spec sheets write BTU as "17.400" — a THOUSANDS separator, not a
      // decimal point. Read that shape first and scale it, or an 17,400 BTU unit
      // silently becomes 17.
      btu:   (function () {
               const m = hay.match(/(\d{2})\.(\d{3})\s*\(?\s*(?:و\s*ح\s*ب|btu)/i);
               if (m) return num(m[1] + m[2]);
               return one(/(?:btu\/?h?\s*[:\-]?\s*|و\s*ح\s*ب)\D{0,12}?(\d{4,6})/i, 3000, 80000);
             })(),
      watt:  one(/(\d{3,4})\s*(?:watt|وات)/i, 100, 4000),
    };
  }

  /* ---------- energy / efficiency ---------- */
  function energyOf(hay) {
    const cls = hay.match(/class\s*\(?\s*([A-D])\s*\+*\s*\)?|درجة\s*(?:كفاءة|الطاقة)\s*\(?\s*([A-D])/i);
    const inverter = /inverter|انفرتر|إنفرتر/i.test(hay);
    const saving = /energy\s*sav|higher efficiency|less consumption|توفير\s*(?:في\s*)?(?:الطاقة|الكهرباء)|موفر\s*(?:للطاقة|للكهرباء)|كفاءة\s*عالية/i.test(hay);
    const kwh = (hay.match(/(\d{2,4})\s*kwh/i) || [])[1];
    return {
      cls: cls ? (cls[1] || cls[2] || '').toUpperCase() : undefined,
      inverter, saving: saving || inverter,
      kwhYear: kwh ? num(kwh) : undefined,
    };
  }

  /* ---------- colour ---------- */
  const COLORS = [
    ['silver', 'سيلفر', /silver|سيلفر|فض[يى]/i],
    ['black', 'أسود', /black|أسود|اسود/i],
    ['white', 'أبيض', /white|أبيض|ابيض/i],
    ['stainless', 'ستانلس', /stainless|ستانلس/i],
    ['grey', 'رمادي', /\bgr[ae]y\b|رمادي|رمادى/i],
    ['blue', 'أزرق', /\bblue\b|أزرق|ازرق/i],
    ['red', 'أحمر', /\bred\b|أحمر|احمر/i],
    ['beige', 'بيچ', /beige|بيج|بيچ/i],
    ['gold', 'ذهبي', /\bgold\b|ذهبي|ذهبى/i],
  ];
  function colorOf(hay) {
    for (const [key, ar, re] of COLORS) if (re.test(hay)) return { key, ar };
    return undefined;
  }

  /* ---------- misc feature flags ---------- */
  function featuresOf(hay) {
    const f = {};
    const has = re => re.test(hay);
    f.noFrost   = has(/no\s*[- ]?frost|نو\s*فروست|بدون\s*ثلج/i);
    f.defrost   = has(/\bdefrost\b|دى\s*فروست|دي\s*فروست/i);
    f.smart     = has(/\bsmart\b|سمارت|android|أندرويد|اندرويد|google tv|web ?os/i);
    f.digital   = has(/digital|ديجيتال/i);
    f.plasma    = has(/plasma|بلازما/i);
    f.heating   = has(/cooling\s*&?\s*heating|بارد\s*[-\/]?\s*ساخن|تدفئة/i);
    f.coolOnly  = !f.heating && has(/cooling only|بارد\s*فقط/i);
    f.frontLoad = has(/front\s*load|أوتوماتيك\s*فول|امامية|أمامية/i);
    f.topLoad   = has(/top\s*load|فوق\s*أوتوماتيك|عل?و?ي[ةه]?\s*التحميل|توب\s*لود/i);
    f.halfAuto  = has(/half\s*automatic|نص\s*أوتوماتيك|نصف\s*أوتوماتيك/i);
    f.steam     = has(/\bsteam\b|بخار/i);
    f.childLock = has(/child\s*lock|قفل\s*الأطفال|آمن\s*للأطفال/i);
    // "2 Doors 10 Feet" — read the count BEFORE the word first, and never let a
    // trailing "10 Feet" be swallowed as the door count.
    const doors = hay.match(/(\d)\s*doors?\b/i) || hay.match(/doors?\s*[:\-]?\s*(\d)(?!\d)/i)
               || hay.match(/(\d)\s*(?:باب|أبواب)/);
    f.doors = doors ? num(doors[1]) : undefined;
    const cov = hay.match(/coverage\s*area\s*[^\d]{0,14}(\d{1,3})\s*(?:square\s*met|m2|م2|متر)/i)
             || hay.match(/(?:تكييف|تغطية)\D{0,18}(\d{1,3})\s*متر\s*مربع/i);
    f.coverM2 = cov ? num(cov[1]) : undefined;
    const res = hay.match(/\b(4k|8k|full\s*hd|fhd|hd)\b/i);
    f.resolution = res ? res[1].toUpperCase().replace(/\s+/g, ' ') : undefined;
    const rpm = hay.match(/(\d{3,4})\s*rpm|سرعة\s*(?:الدوران|العصر)\D{0,8}(\d{3,4})/i);
    f.rpm = rpm ? num(rpm[1] || rpm[2]) : undefined;
    return f;
  }

  /* ---------- installation / delivery notes worth surfacing ---------- */
  function notesOf(hay) {
    const out = [];
    if (/installation|التركيب/i.test(hay) && /القاهرة|cairo/i.test(hay))
      out.push({ key: 'install-area', ar: 'التركيب متاح فى القاهرة والجيزة والإسكندرية فقط، راجع التفاصيل قبل الشراء.', en: 'Installation is available in Cairo, Giza and Alexandria only, so check before buying.' });
    if (/no delivery charges|free\s*\)?\s*delivery|بدون\s*رسوم\s*توصيل/i.test(hay))
      out.push({ key: 'free-delivery', ar: 'التوصيل للقاهرة والجيزة والإسكندرية من 250 جنيه وبحد أقصى 350 جنيه.', en: 'Delivery to Cairo, Giza and Alexandria from EGP 250, max EGP 350.' });
    if (/north coast/i.test(hay) && /fees/i.test(hay))
      out.push({ key: 'coast-fee', ar: 'التوصيل للساحل الشمالى موسمى وعليه رسوم إضافية.', en: 'North Coast delivery is seasonal and carries an extra fee.' });
    return out;
  }

  /* ---------- category family ---------- */
  // Drives which questions the finder asks and which specs the panels show.
  const FAMILY = {
    '38003882': 'fridge', '38005648': 'freezer', '38005652': 'washer',
    '38003963': 'washer', '38022381': 'tv', '38032005': 'ac',
    '38003799': 'cooker', '50318054': 'fan', '40507239': 'waterheater',
    '48143206': 'waterheater', '48149056': 'waterheater', '102858075': 'watercooler',
    '57646037': 'microwave', '112439376': 'small', '68782006': 'small',
    '185355010': 'small', '185364502': 'small', '81167227': 'small',
    '81170222': 'vacuum', '38022354': 'dishwasher',
    // Real-store subcategories: products are filed under these, not the parents above.
    '38022268': 'fridge', '38022269': 'fridge',        // نو فروست، ديفروست
    '38005649': 'freezer', '38022353': 'freezer',      // فريزر رأسى، فريزر أفقى
    '50846528': 'cooker', '50844229': 'cooker',        // 4 شعلة، 5 شعلة
    '38022202': 'cooker',                              // أفران كهربائية
  };
  /* Appliances that always stand taller than they are wide or deep. A freezer is
     not one of them: a chest freezer is wider than tall. */
  const TALL = { fridge: 1, washer: 1, dishwasher: 1, watercooler: 1 };

  /* ---------- main ---------- */
  function derive(p) {
    const title = norm(p.title);
    const desc = norm(p.description);
    const hay = title + ' ' + desc;
    const family = FAMILY[String(p.categoryId)] || 'other';

    const s = {
      id: p.id, title, family,
      price: typeof p.price === 'number' ? p.price : num(p.price),
      brand: registeredBrand(p.brand) || brandOf(hay),
      dims: dimsOf(hay, family, title),
      dimsOut: outdoorOf(hay, family),
      warranty: warrantyOf(hay),
      cap: capacityOf(hay),
      energy: energyOf(hay),
      color: colorOf(hay),
      f: featuresOf(hay),
      notes: notesOf(hay),
    };

    /* A screen's width follows from its inches (16:9). A 55" set listed at 145 cm
       carries a 65" set's figures, so they are not shown as its size. */
    if (family === 'tv' && s.dims && s.dims.w && s.cap.inch &&
        Math.abs(s.dims.w / (s.cap.inch * 2.214) - 1) > 0.15) s.dims = undefined;

    // A single headline capacity per family, so the UI has one honest number to show.
    s.headline = (() => {
      const c = s.cap;
      if (family === 'fridge' || family === 'freezer' || family === 'watercooler')
        return c.litre ? { v: c.litre, u: 'لتر', uEn: 'L' } : (c.feet ? { v: c.feet, u: 'قدم', uEn: 'ft' } : undefined);
      if (family === 'washer' || family === 'dishwasher') return c.kg ? { v: c.kg, u: 'كجم', uEn: 'kg' } : undefined;
      if (family === 'tv') return c.inch ? { v: c.inch, u: 'بوصة', uEn: '"' } : undefined;
      if (family === 'ac') return c.hp ? { v: c.hp, u: 'حصان', uEn: 'HP' } : undefined;
      if (family === 'microwave') return c.litre ? { v: c.litre, u: 'لتر', uEn: 'L' } : undefined;
      return c.litre ? { v: c.litre, u: 'لتر', uEn: 'L' } : (c.watt ? { v: c.watt, u: 'وات', uEn: 'W' } : undefined);
    })();

    // What we could actually read — the panels use this to be explicit about gaps.
    s.known = [];
    if (s.brand) s.known.push('brand');
    if (s.headline) s.known.push('capacity');
    if (s.dims && (s.dims.w || s.dims.h)) s.known.push('dims');
    if (s.energy.cls || s.energy.saving) s.known.push('energy');
    if (s.color) s.known.push('color');
    if (s.warranty) s.known.push('warranty');
    return s;
  }

  const cache = new Map();
  function of(p) {
    if (!p) return null;
    const k = p.id;
    if (!cache.has(k)) cache.set(k, derive(p));
    return cache.get(k);
  }

  /* The shop's front page first derives from shortened descriptions; this
     drops those results when the full catalogue arrives. */
  function forget() { cache.clear(); }

  /* ---------- household-size guidance (used by finder + product panel) ----------
     Ranges are editorial guidance, deliberately generous and expressed as a
     range, never as a single "correct" number. */
  const SIZING = {
    fridge:  [{ ppl: 2, min: 180, max: 320 }, { ppl: 4, min: 250, max: 420 }, { ppl: 6, min: 320, max: 600 }, { ppl: 99, min: 400, max: 900 }],
    freezer: [{ ppl: 2, min: 90, max: 200 }, { ppl: 4, min: 150, max: 300 }, { ppl: 6, min: 200, max: 400 }, { ppl: 99, min: 250, max: 900 }],
    washer:  [{ ppl: 2, min: 6, max: 8 }, { ppl: 4, min: 7, max: 10 }, { ppl: 6, min: 9, max: 13 }, { ppl: 99, min: 10, max: 30 }],
  };
  function sizeFor(family, people) {
    const table = SIZING[family];
    if (!table || !people) return undefined;
    return table.find(r => people <= r.ppl) || table[table.length - 1];
  }

  // Rough room-area guidance for ACs (Egyptian rule of thumb, ~1 HP per 12–16 m²).
  function acHpFor(m2) {
    if (!m2) return undefined;
    if (m2 <= 14) return { min: 1, max: 1.5 };
    if (m2 <= 20) return { min: 1.5, max: 2.25 };
    if (m2 <= 30) return { min: 2.25, max: 3 };
    return { min: 3, max: 5 };
  }

  /* The server derives delivery size classes from the same parser, so the
     product page and the delivery fee can never disagree about a size. */
  const api = { derive, of, forget, norm, sizeFor, acHpFor, BRANDS, FAMILY };
  if (typeof window !== 'undefined') window.skSpecs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
