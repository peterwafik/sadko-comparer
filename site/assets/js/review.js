/* The review page of one delivered order. The private link was put aside by
   review.html; the server (engine/order-care.mjs) answers with the products. */
document.addEventListener('DOMContentLoaded', async () => {
  'use strict';
  const A = window.skApp, EN = A.EN(), t = (ar, en) => (EN ? en : ar), esc = A.esc, root = document.getElementById('review-root');
  if (EN) {
    const T = { 'crumb-home': 'Home', title: 'Review what you bought', sub: 'Your opinion helps others choose. Reviews are checked before they are published.' };
    document.documentElement.lang = 'en'; document.documentElement.dir = 'ltr'; document.title = 'Review what you bought | SADKO Group';
    document.querySelectorAll('[data-i18n]').forEach(e => { const k = e.getAttribute('data-i18n'); if (T[k]) e.textContent = T[k]; });
  }
  A.footer();
  const name = s => { try { if (EN && window.skCatalogI18n) return window.skCatalogI18n.translateTitle(s); } catch (e) {} return s; };
  const post = (p, b) => fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const panel = (h, p) => { root.innerHTML = '<div class="panel"><h2 class="panel__h">' + h + '</h2><p>' + p + '</p><div class="chips mt16"><a class="btn btn--teal" href="orders">' + t('طلباتى', 'My orders') + '</a><a class="btn btn--ghost" href="tel:19140">' + t('اتصل 19140', 'Call 19140') + '</a></div></div>'; };
  const k = window.skReviewKey; let d = null, code = 0;
  if (k) try { const r = await post('/api/reviews/order', { k }); code = r.status; if (r.ok) d = await r.json(); } catch (e) {}
  if (!d && k && code !== 404) return panel(t('تعذّر فتح الصفحة الآن', 'We could not open this page just now'), t('حدّث الصفحة بعد قليل.', 'Please refresh in a moment.'));
  if (!d || !d.lines.length) return panel(t('افتح التقييم من طلبك', 'Open the review from your order'), t('التقييم متاح بعد استلام الطلب. ابحث عن طلبك برقمه ورقم هاتفك فى صفحة الطلبات، أو سجّل دخولك.', 'You can review once your order has been delivered. Look it up with its number and your phone on the orders page, or sign in.'));
  const WORD = [null, t('سيئ جداً', 'Very poor'), t('سيئ', 'Poor'), t('مقبول', 'Fair'), t('جيد', 'Good'), t('ممتاز', 'Excellent')], mine = d.lines.map(l => l.mine).find(Boolean);
  root.innerHTML = '<form id="rvForm" class="panel"><p class="muted small">' + t('طلب رقم ', 'Order ') + '<b class="ltr">' + esc(d.number) + '</b></p>' +
    d.lines.map((l, i) => '<div class="rvp">' + (l.image ? '<img src="' + esc(l.image) + '" alt="" loading="lazy">' : '') + '<div class="rvp__b"><b>' + esc(name(l.title)) + '</b>' +
      '<fieldset class="rvs"><legend>' + t('التقييم بالنجوم', 'Star rating') + '</legend>' + [5, 4, 3, 2, 1].map(n => '<input type="radio" id="s' + i + n + '" name="s' + i + '" value="' + n + '"' + (l.mine && l.mine.stars === n ? ' checked' : '') + '><label for="s' + i + n + '" title="' + WORD[n] + '" aria-label="' + n + ' ' + t('من 5', 'of 5') + ', ' + WORD[n] + '">★</label>').join('') + '</fieldset>' +
      '<label class="field" style="margin:0"><span class="field__l">' + t('ما الذى ينبغى أن يعرفه غيرك؟ (اختيارى)', 'What should others know? (optional)') + '</span><textarea class="textarea" name="t' + i + '" maxlength="600" style="min-height:76px">' + esc((l.mine && l.mine.text) || '') + '</textarea></label></div></div>').join('') +
    '<label class="field mt16"><span class="field__l">' + t('الاسم الذى يظهر مع التقييم (اختيارى)', 'Name shown with your review (optional)') + '</span><input class="input" name="name" maxlength="40" value="' + esc((mine && mine.name) || '') + '" placeholder="' + t('مثل: سارة م.', 'e.g. Sara M.') + '"><span class="field__h">' +
      t('إن تركته فارغاً يظهر «عميل صادكو». لا تكتب رقم هاتفك أو عنوانك.', 'Left empty, it shows as "SADKO customer". Please do not write your phone or address.') + '</span></label>' +
    '<div id="rvErr" role="alert"></div><button class="btn btn--primary btn--block mt16" type="submit">' + t('أرسل التقييم', 'Send the review') + '</button></form>';
  const f = root.querySelector('#rvForm'), err = m => { root.querySelector('#rvErr').innerHTML = '<div class="note note--warn mt8 small">' + m + '</div>'; };
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f), items = d.lines.map((l, i) => ({ id: l.id, stars: Number(fd.get('s' + i)) || 0, text: fd.get('t' + i) }));
    if (items.some(i => !i.stars && String(i.text).trim())) return err(t('اختر عدد النجوم لكل منتج كتبت عنه.', 'Choose the stars for each product you wrote about.'));
    if (!items.some(i => i.stars)) return err(t('اختر عدد النجوم لمنتج واحد على الأقل.', 'Choose the stars for at least one product.'));
    const b = f.querySelector('button[type=submit]'); b.disabled = true; let s = 0;
    try { s = (await post('/api/reviews', { k, name: fd.get('name'), items: items.filter(i => i.stars) })).status; } catch (x) {}
    b.disabled = false;
    if (s !== 200) return err(s === 429 ? t('محاولات كثيرة. حاول لاحقاً.', 'Too many attempts. Please try later.') : t('تعذّر الإرسال. حاول مرة أخرى.', 'We could not send it. Please try again.'));
    panel(t('شكراً لك', 'Thank you'), t('وصلنا تقييمك، وسيظهر على صفحة المنتج بعد مراجعته.', 'We received your review. It will appear on the product page once it has been checked.'));
    window.scrollTo(0, 0);
  };
});
