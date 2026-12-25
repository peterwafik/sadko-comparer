/* ============================================================================
   SADKO self-owned price-comparer engine — no external search API, no keys.
   ----------------------------------------------------------------------------
   Run:  node compare-server.mjs        → http://localhost:8082
   The engine queries Egyptian stores DIRECTLY from this machine:

   · Store adapters — each store's own public search endpoint:
       magento   /catalogsearch/result/?q=   (B.TECH, 2B, Raneen, ElAraby…)
       woo-json  /wp-json/wc/store/v1/products?search=   (WooCommerce shops)
       shopify   /search/suggest.json?q=                 (Shopify shops)
       jsonld    any search page carrying schema.org Product/ItemList
       amazon / noon — best-effort HTML parsers (bot walls may refuse; the
       engine reports them as unreachable instead of failing the search)
       local     SADKO's own catalog (data/products.json)

   · Registry data/stores.json — seeded with the majors; every entry's
     platform is auto-detected by probing, so adding a store = one domain.

   · Discovery — per query the engine also scrapes DuckDuckGo/Bing public
     HTML results (keyless) for Egyptian shops selling the item, probes any
     unknown domain, and persists working stores into the registry. New
     stores on the Egyptian web become detectable automatically.

   · Tiered registry (~90 seeded Egyptian stores) + circuit breaker: tier 1–2
     and proven stores answer live; unproven tier 3–4 are swept in the
     background and graduate once they respond. Broken stores rest 6h.

   · Offer index (data/price-index.json) — stale-while-revalidate: fresh
     (≤10 min) answers instantly from the index, stale (≤24 h) answers
     instantly AND re-scans in the background (client polls `refreshing`),
     price history kept per product URL.

   · Optional AI layer — set NVIDIA_API_KEY to enable Nemotron
     (https://integrate.api.nvidia.com): structures queries into brand/model/
     size in both languages (sharper store searches + variant hard-filters)
     and audits offers (used/bundle/accessory/mismatch flags). Ranking stays
     DETERMINISTIC — the model never decides what is cheapest. Without a key
     the engine runs fully rule-based, as before.

   API:
     GET  /api/compare?q=&min=&max=&discover=0|1&lang=ar|en
     GET  /api/stores
     POST /api/stores  {domain, name?}     → probe + persist
   ========================================================================== */

import http from 'node:http';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createReadStream, existsSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage, headlessAvailable } from './headless.mjs';
import { parsePrice, decodeEntities, isProductOffer, UI_TITLE, BAD_URL } from './engine/offer-gate.mjs';
import { extractUnits } from './engine/units.mjs';
import { openCatalog } from './engine/catalog.mjs';
import { rankOffers, mergeLiveRows } from './engine/serve.mjs';
import { extractProduct } from './engine/extract.mjs';
import { discoverProductUrls, tavilyEnabled } from './engine/tavily.mjs';
import { createVerifyOffer } from './engine/verify.mjs';
import { openAccounts, ORDER_STATUSES } from './engine/accounts.mjs';
import { verifyIdToken, enabledProviders, authMode } from './engine/oidc.mjs';
import { openCatalogAdmin } from './engine/catalog-admin.mjs';
import { openAdminTickets, viewerRole, allowedActions } from './engine/admin-tickets.mjs';
import { openAnalytics, EVENT_TYPES, FUNNEL_STAGES } from './engine/analytics.mjs';
import { openBehaviour } from './engine/behaviour.mjs';
import { openAlerts } from './engine/alerts.mjs';
import { cleanName, productInsights } from './engine/insights.mjs';
import { KINDS as REPORT_KINDS, periodOf, slimOrder, buildReport } from './engine/report.mjs';
import { openReportArchive } from './engine/report-archive.mjs';
import { createProductQueue } from './engine/product-queue.mjs';
import { oldLink } from './engine/old-links.mjs';
import { backupDay } from './engine/backup.mjs';
import { openOrderCare, cleanReason, isOff, isDelivered, reviewMail } from './engine/order-care.mjs';
import { googleInsights } from './engine/google-insights.mjs';
import { marketingTags } from './engine/marketing-tags.mjs';
/* Ecwid — design: docs/superpowers/specs/2026-09-15-ecwid-integration-design.md
   plus revision 2 (2026-09-21). Everything is behind SADKO_ECWID; with the flag
   unset every catalogue path behaves exactly as it did before. */
import { openEcwidStore, tablePrefix } from './engine/ecwid-store.mjs';
import { openEcwidApi } from './engine/ecwid-api.mjs';
import { createEcwidSync } from './engine/ecwid-sync.mjs';
import { createEcwidSource } from './engine/ecwid-source.mjs';
import { verifyWebhook, parseWebhook } from './engine/ecwid-webhook.mjs';
import { deriveRails, deriveBanners, resolveRailCategories } from './engine/ecwid-rails.mjs';
import { toStorefrontMethods, FALLBACK_METHODS } from './engine/ecwid-payments.mjs';
import { toStorefrontShipping, rateCard } from './engine/ecwid-shipping.mjs';
import { sizeClassOf } from './engine/size-class.mjs';
import { mergeOrders, visibleRemoteOrders, fromEcwidOrder } from './engine/ecwid-customers.mjs';
import { asciiDigits, egyptMobile } from './engine/accounts.mjs';
import { validateGuestOrder, guestUserOf, guestCustomerOf } from './engine/guest-orders.mjs';
import { repriceLines } from './engine/order-pricing.mjs';
import { resolveCategory, repointCategoryPage, retargetCategoryPage } from './engine/category-alias.mjs';
import { adFoldersFromEnv, adCounts, adIssues, mergePromos, AD_SLOTS, isAd, adPositionOf, adDestination, parseAdDescription } from './engine/ecwid-ads.mjs';
import { toLocalStatus } from './engine/ecwid-map.mjs';
import { isPublicPath } from './engine/static-allow.mjs';
import { quoteFor, feeMismatch, subtotalMismatch, totalsWith } from './engine/delivery-order.mjs';
import { normalizeCode, toEcwidCalcOrder, couponFromCalc, whyNotApplied, applyCoupon, couponMismatch } from './engine/coupons.mjs';
import { GOVERNORATES } from './engine/shipping-regions.mjs';
import { phoneMatches, publicStatus } from './engine/order-track.mjs';
import { mkdir } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { dangerouslyDeleteByTag } from '@vercel/functions';
import { openAdminAuth } from './engine/admin-auth.mjs';
import { SECTIONS, sectionOf, allowed, canManage, canSetRole } from './engine/admin-perms.mjs';
import { cleanLayout, defaultLayout, pinOrder, publicLayout } from './engine/shop-layout.mjs';
import { createRequire } from 'node:module';
import { productPatch, couponPayload, adDescription, adSku, adName, imageSize, shapeProblem, AD_SHAPES,
         paymentPatch, adPagePreview, cleanDestination, htmlToText } from './engine/admin-ecwid.mjs';
const randBytesHex = n => randomBytes(n).toString('hex');

/* JSON data files the owner may edit from the control room. Whitelisted so the
   content endpoint can never be pointed at an arbitrary path on disk. */
/* JSON content files the owner may edit from the control room.
   The CATALOGUE is deliberately absent: Ecwid owns products, and a JSON editor
   for products.json would let someone edit the seed and see nothing change.
   collections.json is absent for the same reason — the rails are derived from
   Ecwid category membership (engine/ecwid-rails.mjs), so editing the static
   file would appear to work and then silently do nothing.
   These three are the site's OWN editorial content, which Ecwid cannot hold. */
/* A missing page, answered with the site's own 404 page when the visitor is
   navigating (a browser asks for text/html) and plain text for scripts, images
   and API-ish fetches — those must not receive a page they would try to parse. */
async function notFoundPage(req, res, p) {
  res.statusCode = 404;
  const wantsPage = (req.method === 'GET' || req.method === 'HEAD') &&
    String(req.headers.accept || '').includes('text/html') && !/^\/(api|data|assets)\//.test(p || '');
  if (wantsPage) {
    try {
      const html = await readFile(path.join(ROOT, '404.html'), 'utf8');
      res.setHeader('content-type', MIME['.html']);
      res.setHeader('cache-control', 'no-cache');
      return res.end(req.method === 'HEAD' ? undefined : html);
    } catch (e) { /* fall through to plain text */ }
  }
  res.end('not found');
}

const ADMIN_CONTENT = {
  guides: { file: 'guides.json', label: 'دليلك للاختيار / Buying guides' },
  finder: { file: 'finder.json', label: 'مساعد الاختيار / Finder questions' },
  /* The home page's scenes: text and clickable points (index.html reads
     /data/scenes.json over its built-in defaults). Adverts are NOT here any
     more: they live in Ecwid ad folders and the portal edits them there. */
  scenes: { file: 'scenes.json', label: 'مشاهد الصفحة الرئيسية / Home scenes' },
};

const ROOT = path.dirname(fileURLToPath(import.meta.url));
/* Vercel sets VERCEL=1 in every function. There the process is frozen between
   requests and the disk is read-only, so nothing below may listen, keep a
   timer, or write a file; the jobs run from cron and after requests instead. */
const ON_VERCEL = !!process.env.VERCEL;
const PORT = +(process.env.PORT || 8082);
const REG_FILE = path.join(ROOT, 'data', 'stores.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/* ================= seed registry ================= */
const SEED_V = 7;
/* Tiered registry (t: 1 = major marketplace/chain, 2 = established retailer or
   official brand store, 3 = local/specialist shop, 4 = low-confidence).
   Tier 1–2 (plus any store that has EVER answered) are scanned live on every
   search; unproven tier 3–4 stores are swept in the background and graduate to
   the live wave the first time they answer. Platform 'auto' self-detects and
   is persisted, so each store's cheapest working endpoint is learned once. */
const SEED = [
  // — tier 1: major marketplaces & nationwide chains —
  { domain: 'sadko-group.com',    name: 'صادكو جروب',   nameEn: 'SADKO Group',   type: 'mega', t: 1, platform: 'local' },
  { domain: '2b.com.eg',          name: '2B مصر',       nameEn: '2B Egypt',      type: 'mega', t: 1, platform: 'gql', gqlHost: '2b.com.eg' },
  { domain: 'raneen.com',         name: 'رنين',         nameEn: 'Raneen',        type: 'mega', t: 1, platform: 'gql' },
  { domain: 'elarabygroup.com',   name: 'العربى جروب',  nameEn: 'ElAraby Group', type: 'mega', t: 1, platform: 'gql' },
  /* NOTE: GraphQL answers empty. Do NOT switch to 'auto' — the sweep learns
     /?s=, a WP blog search that ignores the query and returns the same 10
     unrelated products every time. Needs a real search endpoint. */
  { domain: 'rayashop.com',       name: 'راية شوب',     nameEn: 'Raya Shop',     type: 'mega', t: 1, platform: 'gql' },
  { domain: 'jumia.com.eg',       name: 'جوميا',        nameEn: 'Jumia',         type: 'mega', t: 1, platform: 'jumia' },
  { domain: 'noon.com',           name: 'نون',          nameEn: 'noon',          type: 'mega', t: 1, platform: 'noon' },
  { domain: 'btech.com',          name: 'بى تك',        nameEn: 'B.TECH',        type: 'mega', t: 1, platform: 'btech',     needsHeadless: true },
  { domain: 'amazon.eg',          name: 'أمازون مصر',   nameEn: 'Amazon Egypt',  type: 'mega', t: 1, platform: 'amazon',    needsHeadless: true },
  { domain: 'carrefouregypt.com', name: 'كارفور مصر',   nameEn: 'Carrefour Egypt', type: 'mega', t: 1, platform: 'carrefour', needsHeadless: true },
  /* NOTE: Woo REST is off. Do NOT switch to 'auto' — /?s= yields category
     BANNERS parsed as products (a black-friday landing page at 2599 EGP). */
  { domain: 'egypt.sharafdg.com', name: 'شرف دى جى',    nameEn: 'Sharaf DG',     type: 'mega', t: 1, platform: 'woo' },
  { domain: 'hyperone.com.eg',    name: 'هايبر وان',    nameEn: 'Hyper One',     type: 'mega', t: 1, platform: 'auto' },
  { domain: 'amanstores.com',     name: 'أمان',         nameEn: 'Aman Stores',   type: 'mega', t: 1, platform: 'auto' },
  // — tier 2: established retailers & official Egyptian brand stores —
  { domain: 'kenzz.com',          name: 'كنز',          nameEn: 'Kenzz',         type: 'mega', t: 2, platform: 'auto' },
  { domain: 'elghazawy.com',      name: 'الغزاوى',      nameEn: 'ElGhazawy',     type: 'mega', t: 2, platform: 'render',
    renderTpl: 'https://www.elghazawy.com/en/search?q={q}', needsHeadless: true },
  { domain: 'kaza.com.eg',        name: 'كازا',         nameEn: 'Kaza Stores',   type: 'mega', t: 2, platform: 'auto' },
  { domain: 'homzmart.com',       name: 'هومزمارت',     nameEn: 'Homzmart',      type: 'mega', t: 2, platform: 'render',
    renderTpl: 'https://homzmart.com/en/search?keyword={q}', needsHeadless: true },
  { domain: 'dream2000.com',      name: 'دريم 2000',    nameEn: 'Dream 2000',    type: 'mega', t: 2, platform: 'auto' },
  { domain: 'imediastores.com',   name: 'آى ميديا',     nameEn: 'iMedia Stores', type: 'mega', t: 2, platform: 'auto' },
  { domain: 'mobileshop.com.eg',  name: 'موبايل شوب',   nameEn: 'Mobile Shop',   type: 'mega', t: 2, platform: 'auto' },
  { domain: 'sigma-computer.com', name: 'سيجما كمبيوتر', nameEn: 'Sigma Computer', type: 'local', t: 2, platform: 'auto' },
  { domain: 'compumarts.com',     name: 'كمبيومارتس',   nameEn: 'Compumarts',    type: 'local', t: 2, platform: 'shopify' },
  { domain: 'egyptlaptop.com',    name: 'إيجيبت لابتوب', nameEn: 'Egypt Laptop', type: 'local', t: 2, platform: 'auto' },
  { domain: 'games2egypt.com',    name: 'جيمز 2 إيجيبت', nameEn: 'Games 2 Egypt', type: 'local', t: 2, platform: 'auto' },
  { domain: 'camerashop.com.eg',  name: 'كاميرا شوب',   nameEn: 'Camera Shop',   type: 'local', t: 2, platform: 'auto' },
  { domain: 'fresh.com.eg',       name: 'فريش',         nameEn: 'Fresh',         type: 'official', t: 2, platform: 'auto' },
  { domain: 'unionaire.com',      name: 'يونيون اير',   nameEn: 'Unionaire',     type: 'official', t: 2, platform: 'auto' },
  { domain: 'smeg.com.eg',        name: 'سميج',         nameEn: 'Smeg Egypt',    type: 'official', t: 2, platform: 'auto' },
  { domain: 'zanussi.com.eg',     name: 'زانوسى',       nameEn: 'Zanussi Egypt', type: 'official', t: 2, platform: 'auto' },
  // — tier 3: local appliance / electronics / mobile / computer shops —
  { domain: 'abdulaziz-stores.com', name: 'عبد العزيز', nameEn: 'Abdulaziz Stores', type: 'local', t: 3, platform: 'auto' },
  { domain: 'riz.shop',           name: 'رزق الله',     nameEn: 'Rizkalla',      type: 'local', t: 3, platform: 'auto' },
  { domain: 'ehabcenter.com',     name: 'إيهاب سنتر',   nameEn: 'Ehab Center',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'awadserag.com',      name: 'عوض سراج',     nameEn: 'Awad Serag',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'makka.store',        name: 'مكة ستور',     nameEn: 'Makka Store',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'wazen.eg',           name: 'وازن',         nameEn: 'Wazen',         type: 'local', t: 3, platform: 'auto' },
  { domain: 'aghezty.com',        name: 'أجهزتى',       nameEn: 'Aghezty',       type: 'local', t: 3, platform: 'auto' },
  { domain: 'airo-shop.com',      name: 'أيرو شوب',     nameEn: 'Airo Shop',     type: 'local', t: 3, platform: 'auto' },
  { domain: 'ustoreseg.com',      name: 'يو ستورز',     nameEn: 'U Stores',      type: 'local', t: 3, platform: 'auto' },
  { domain: 'abusolimanstores.com', name: 'أبو سليمان', nameEn: 'Abu Soliman',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'najm.store',         name: 'نجم ستور',     nameEn: 'Najm Store',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'wdestores.com',      name: 'دبليو دى إى',  nameEn: 'WDE Stores',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'hyper-techno.com',   name: 'هايبر تكنو',   nameEn: 'Hyper Techno',  type: 'local', t: 3, platform: 'auto' },
  { domain: 'souqcairo.net',      name: 'سوق القاهرة',  nameEn: 'Souq Cairo',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'dubaiforshopping.com', name: 'دبى للتسوق', nameEn: 'Dubai for Shopping', type: 'local', t: 3, platform: 'auto' },
  { domain: 'azmyco.com',         name: 'عزمى',         nameEn: 'Azmy Co',       type: 'local', t: 3, platform: 'auto' },
  { domain: 'jacoob1.com',        name: 'يعقوب',        nameEn: 'Jacoob',        type: 'local', t: 3, platform: 'auto' },
  { domain: 'miamicenters.com',   name: 'ميامى سنتر',   nameEn: 'Miami Center',  type: 'local', t: 3, platform: 'auto' },
  { domain: 'moreelectronicss.com', name: 'مور إلكترونيكس', nameEn: 'More Electronics', type: 'local', t: 3, platform: 'auto' },
  { domain: 'moreshopping.com',   name: 'مور شوبينج',   nameEn: 'More Shopping', type: 'local', t: 3, platform: 'auto' },
  { domain: 'brico-eg.com',       name: 'بريكو',        nameEn: 'Brico Egypt',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'mahgoub.com',        name: 'محجوب',        nameEn: 'Mahgoub',       type: 'local', t: 3, platform: 'auto' },
  { domain: 'elwaha.com.eg',      name: 'الواحة',       nameEn: 'Waha Appliances', type: 'local', t: 3, platform: 'auto' },
  { domain: 'hans.com.eg',        name: 'هانز',         nameEn: 'HANS Egypt',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'appliance.com.eg',   name: 'أبلاينس',      nameEn: 'Appliance Egypt', type: 'local', t: 3, platform: 'auto' },
  { domain: 'dubaiphone.net',     name: 'دبى فون',      nameEn: 'Dubai Phone',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'smartkoshk.com',     name: 'سمارت كشك',    nameEn: 'Smart Koshk',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'ennap.com',          name: 'إناب',         nameEn: 'Ennap',         type: 'local', t: 3, platform: 'auto' },
  { domain: 'switchpluseg.com',   name: 'سويتش بلس',    nameEn: 'Switch Plus',   type: 'local', t: 3, platform: 'auto' },
  { domain: 'drmobilestore.com',  name: 'دكتور موبايل', nameEn: 'Dr Mobile',     type: 'local', t: 3, platform: 'auto' },
  { domain: 'alsheikhstores.com', name: 'الشيخ ستورز',  nameEn: 'Al Sheikh Stores', type: 'local', t: 3, platform: 'auto' },
  { domain: 'iq-mobiles.com',     name: 'آى كيو موبايل', nameEn: 'IQ Mobile',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'kareemstores.com',   name: 'كريم ستورز',   nameEn: 'Kareem Stores', type: 'local', t: 3, platform: 'auto' },
  { domain: 'shams-stores.com',   name: 'شمس ستورز',    nameEn: 'Shams Stores',  type: 'local', t: 3, platform: 'auto' },
  { domain: 'tal2aa.com',         name: 'طلعة',         nameEn: 'Tal2a',         type: 'local', t: 3, platform: 'auto' },
  { domain: 'eratablet.com',      name: 'إيرا تابلت',   nameEn: 'ERA Tablet',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'maximumhardware.store', name: 'ماكسيمم هاردوير', nameEn: 'Maximum Hardware', type: 'local', t: 3, platform: 'auto' },
  { domain: 'compuscience.com.eg', name: 'كمبيوساينس',  nameEn: 'CompuScience',  type: 'local', t: 3, platform: 'auto' },
  { domain: 'computershopegypt.com', name: 'كمبيوتر شوب', nameEn: 'Computer Shop Egypt', type: 'local', t: 3, platform: 'auto' },
  { domain: 'elbadrgroupeg.store', name: 'البدر جروب',  nameEn: 'El Badr Group', type: 'local', t: 3, platform: 'auto' },
  { domain: 'elnekhelytechnology.com', name: 'النخيلى', nameEn: 'El Nekhely',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'uptodate.store',     name: 'أب تو ديت',    nameEn: 'UpToDate Store', type: 'local', t: 3, platform: 'auto' },
  { domain: 'hankerz.com.eg',     name: 'هانكرز',       nameEn: 'Hankerz',       type: 'local', t: 3, platform: 'auto' },
  { domain: 'smarttechnology-eg.com', name: 'سمارت تكنولوجى', nameEn: 'Smart Technology', type: 'local', t: 3, platform: 'auto' },
  /* Odoo storefront — its search lives at /ar/website/search, not on any of the
     Magento/Woo/OpenCart paths the auto sweep tries */
  { domain: 'ram-e-shop.com',     name: 'رام إلكترونيكس', nameEn: 'RAM Electronics', type: 'local', t: 3,
    platform: 'jsonld:/ar/website/search?search=' },
  { domain: 'store.fut-electronics.com', name: 'فيوتشر إلكترونيكس', nameEn: 'Future Electronics', type: 'local', t: 3, platform: 'shopify' },
  { domain: 'makerselectronics.com', name: 'ميكرز إلكترونيكس', nameEn: 'Makers Electronics', type: 'local', t: 3, platform: 'auto' },
  { domain: 'magicduino.com',     name: 'ماجيك دوينو',  nameEn: 'MagicDuino',    type: 'local', t: 3, platform: 'auto' },
  { domain: 'gamerzlounge.me',    name: 'جيمرز لاونج',  nameEn: 'Gamerz Lounge', type: 'local', t: 3, platform: 'auto' },
  { domain: 'sevencameras.com',   name: 'سفن كاميراز',  nameEn: 'Seven Cameras', type: 'local', t: 3, platform: 'auto' },
  { domain: 'shuttershopegypt.com', name: 'شتر شوب',    nameEn: 'Shutter Shop',  type: 'local', t: 3, platform: 'auto' },
  { domain: 'audiomisr.com',      name: 'أوديو مصر',    nameEn: 'Audio Misr',    type: 'local', t: 3, platform: 'auto' },
];
const storeName = (s, lang) => (lang === 'en' ? (s.nameEn || s.name) : s.name);
/* a query with no Arabic letters is an English/Latin query — stores that offer an
   English storefront get asked in English so titles come back in English too */
const isLatinQuery = q => !/[؀-ۿ]/.test(q);
const BRANDS = {
  kiriazi: ['كريازى','كريازي','kiriazi'], sharp: ['شارب','sharp'], tornado: ['تورنيدو','tornado'],
  fresh: ['فريش','fresh'], olympic: ['اوليمبك','أوليمبك','olympic'], coldair: ['كولدير','coldair'],
  toshiba: ['توشيبا','toshiba'], zanussi: ['زانوسى','زانوسي','zanussi'], beko: ['بيكو','beko'],
  lg: ['ال جى','lg'], samsung: ['سامسونج','samsung'], midea: ['ميديا','midea'],
  carrier: ['كاريير','carrier'], unionaire: ['يونيون اير','unionaire'], passap: ['باساب','passap'],
  philips: ['فيليبس','philips'], kenwood: ['كينوود','kenwood'], braun: ['براون','braun'],
  hisense: ['هايسنس','hisense'], haier: ['هاير','haier'], bosch: ['بوش','bosch'],
};
const SKIP_DOMAINS = /facebook|instagram|youtube|tiktok|twitter|x\.com|wikipedia|olx\.|dubizzle|aqarmap|linkedin|pinterest|google\.|bing\.|duckduckgo|yaoota|pricena|el-?dokan\.com$|blogspot|wordpress\.com$/i;

let REGISTRY = null;
async function loadRegistry() {
  if (REGISTRY) return REGISTRY;
  try { REGISTRY = JSON.parse(await readFile(REG_FILE, 'utf8')); }
  catch { REGISTRY = null; }
  if (!REGISTRY || REGISTRY.v !== SEED_V) {
    // seed upgrade: refresh the built-ins, keep discovered/manual stores
    const kept = (REGISTRY?.stores || []).filter(s => s.addedBy && !SEED.some(x => x.domain === s.domain));
    REGISTRY = { v: SEED_V, stores: [...SEED, ...kept] };
    await saveRegistry();
  }
  return REGISTRY;
}
async function saveRegistry() {
  try { await writeFile(REG_FILE, JSON.stringify(REGISTRY, null, 1)); } catch {}
}
let regSaveT = null;
function saveRegistrySoon() {
  clearTimeout(regSaveT);
  regSaveT = setTimeout(() => { if (REGISTRY) saveRegistry(); }, 2000);
}
/* circuit breaker: a store that failed 3+ times in a row rests for 6 hours —
   fragile shops cost nothing after they prove flaky, and auto-recover later */
const circuitOpen = s => (s.failN || 0) >= 3 && Date.now() - (s.lastFail || 0) < 6 * 3600e3;

/* ================= toolkit ================= */
function normDigits(s) {
  return String(s).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/[٬٫]/g, ',');
}
function extractPrices(text) {
  const t = normDigits(String(text || ''));
  const out = [];
  const re = /(?:EGP|LE|E£|ج\.?\s?م|جنيه)\s*[:\s]?([\d][\d.,\s]{1,12})|([\d][\d.,\s]{1,12})\s*(?:EGP|LE|E£|ج\.?\s?م|جنيه)/gi;
  let m; while ((m = re.exec(t))) { const v = parsePrice(m[1] || m[2]); if (v) out.push(v); }
  return out;
}
/* headless tier: a small concurrency gate so we never open too many tabs */
const BTECH_SCRIPT = `(async()=>{
  const seen=new Set(), out=[];
  for(const a of document.querySelectorAll('a[href]')){
    const h=a.getAttribute('href')||'';
    if(!h.includes('/ar/p/')) continue;
    const name=a.textContent.replace(/\\s+/g,' ').trim();
    if(name.length<8) continue;
    const key=h.split('?')[0]; if(seen.has(key)) continue; seen.add(key);
    let card=a, hops=0;
    while(card&&hops<5){ if((card.textContent||'').includes('ج.م')) break; card=card.parentElement; hops++; }
    out.push({ name:name.slice(0,90), cardText:(card&&card.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180), h:h.slice(0,120) });
    if(out.length>=12) break;
  }
  return out;
})()`;
/* in-page harvester for client-rendered storefronts: scroll (lazy-load), then
   collect product-link cards that contain a price token. Some SPA routers
   navigate on scroll and destroy the JS context — the no-scroll variant is the
   retry path for those. */
const mkRenderScript = scroll => `(async()=>{
  ${scroll ? `for(let i=0;i<6;i++){ window.scrollBy(0, document.documentElement.scrollHeight); await new Promise(r=>setTimeout(r,700)); }` : ''}
  const out=[],seen=new Set();
  const P=/(EGP|LE|E£|ج\\.?\\s?م|جنيه)/;
  for(const a of document.querySelectorAll('a[href]')){
    const h=a.href||'';
    if(!/\\/(product|products|item)\\/|\\/p\\/|-p-?\\d/i.test(h)) continue;
    const clean=h.split('?')[0];
    if(seen.has(clean)) continue;
    let card=a,hops=0,txt='';
    while(card&&hops<5){ txt=(card.textContent||'').trim(); if(P.test(txt)&&txt.length<700) break; card=card.parentElement; hops++; }
    if(!card||!P.test(txt)) continue;
    const img=card.querySelector&&card.querySelector('img[alt]');
    const name=(img&&img.alt)||a.getAttribute('aria-label')||a.title||((a.textContent||'').replace(/\\s+/g,' ').trim());
    seen.add(clean);
    out.push({h:clean.slice(0,220),name:String(name).slice(0,140),t:txt.replace(/\\s+/g,' ').slice(0,220)});
    if(out.length>=48) break;
  }
  return out;
})()`;
const RENDER_SCRIPT = mkRenderScript(true);
const RENDER_SCRIPT_STILL = mkRenderScript(false);
let hlActive = 0; const hlQueue = [];
function hl(url, opts) {
  return new Promise((resolve, reject) => {
    const job = () => {
      hlActive++;
      renderPage(url, opts).then(resolve, reject).finally(() => {
        hlActive--; const n = hlQueue.shift(); if (n) n();
      });
    };
    if (hlActive < 3) job(); else hlQueue.push(job);
  });
}

async function fetchPage(url, accept = 'text/html', timeoutMs = 9000) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: accept + ',*/*;q=0.8', 'accept-language': 'ar-EG,ar;q=0.9,en;q=0.7' },
    redirect: 'follow', signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}
function absUrl(u, domain) {
  try { return new URL(u, 'https://' + domain).href; } catch { return 'https://' + domain; }
}

/* JSON-LD: schema.org Product / ItemList on any page */
function jsonLdProducts(html, domain) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    // @type may be a plain string, an array (["Product","Thing"]), or a
    // schema.org URL — match the final path segment of each candidate
    const isProduct = [].concat(node['@type'] || [])
      .some(x => String(x).toLowerCase().replace(/^.*\//, '') === 'product');
    if (isProduct) {
      const offers = [].concat(node.offers || []);
      const price = parsePrice(offers[0]?.price ?? offers[0]?.lowPrice ?? node.price);
      const avail = String(offers[0]?.availability || '');
      // The canonical URL is not always at the Product level — noon, for one,
      // leaves node.url undefined and carries it on the Offer. Without this
      // fallback absUrl() yields the bare domain, isProductOffer correctly
      // rejects it as navigation, and a real product is silently dropped —
      // after which the caller's crude price scrape can return a junk number.
      const href = node.url || node['@id'] || offers[0]?.url || '';
      // Carry the currency the page states. Discovery reaches .com domains, so
      // a page can legitimately price in USD or AED; without this the number
      // reached the response and was printed as جنيه. Left undefined when the
      // page says nothing, which pricedInEgp() reads as "unstated", not "foreign".
      const currency = offers[0]?.priceCurrency ?? node.priceCurrency ?? undefined;
      // skip listings the store itself marks unavailable — dead prices poison the ranking
      if (price && !/OutOfStock|SoldOut|Discontinued/i.test(avail))
        out.push({ title: decodeEntities(node.name), price, url: absUrl(href, domain),
                   currency: currency == null ? undefined : String(currency).trim() });
    }
    if (node.item) walk(node.item);
    if (node.mainEntity) walk(node.mainEntity);          // CollectionPage → ItemList (Jumia)
    if (node.itemListElement) walk(node.itemListElement);
    if (node['@graph']) walk(node['@graph']);
  };
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1].trim())); } catch {} }
  return out.filter(isProductOffer);
}

/* generic harvest: for each price token on the page, backtrack to the nearest
   product link — rescues classic-theme stores with no JSON-LD (e.g. Tradeline) */
function htmlHarvest(html, domain) {
  const out = [];
  const priceRe = /(?:EGP|LE|E£|ج\.?\s?م|جنيه)\s*[:\s]?([\d][\d.,\s]{2,12})|([\d][\d.,\s]{2,12})\s*(?:EGP|LE|E£|ج\.?\s?م|جنيه)/gi;
  let m;
  while ((m = priceRe.exec(html)) && out.length < 12) {
    const price = parsePrice(normDigits(m[1] || m[2]));
    if (!price) continue;
    const back = html.slice(Math.max(0, m.index - 2200), m.index);
    const links = [...back.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    for (let i = links.length - 1; i >= 0; i--) {
      const title = decodeEntities(links[i][2]);
      const href = links[i][1];
      const external = /^https?:\/\//i.test(href) && !href.includes(domain);
      if (title.length > 12 && !external) {
        out.push({ title: title.slice(0, 140), price, url: absUrl(href, domain) });
        break;
      }
    }
  }
  // second pass — card storefronts (ElGhazawy-style): the whole card is one
  // huge <a> whose SLUG carries the title, price sits ahead inside the card,
  // and the clean title hides in an image alt. The backtrack pass above can't
  // see these, so walk product links forward instead.
  if (!out.length) {
    const cardSeen = new Set();
    for (const m of html.matchAll(/href="([^"]*\/products?\/[^"]{8,220})"/gi)) {
      if (out.length >= 12) break;
      const url = absUrl(decodeEntities(m[1]).trim(), domain);
      if (cardSeen.has(url)) continue; cardSeen.add(url);
      const seg = html.slice(m.index, m.index + 3500);
      const price = extractPrices(seg)[0];
      if (!price) continue;
      const alt = seg.match(/alt="([^"]{12,160})"/);
      const slug = decodeURIComponent((m[1].split('/').pop() || '').split('?')[0])
        .replace(/\+/g, ' ').replace(/-/g, ' ').trim();
      const title = decodeEntities(alt ? alt[1] : slug);
      if (title.length > 12) out.push({ title: title.slice(0, 140), price, url });
    }
  }
  // dedupe by url
  const seen = new Set();
  return out.filter(isProductOffer).filter(o => !seen.has(o.url) && seen.add(o.url));
}

/* ================= store adapters ================= */
/* Amazon renders sponsored cards with the ad label baked into the SAME
   aria-label/alt attribute that carries the product title — "الإعلان المدعوم -
   غسالة تحميل أمامي…" / "Sponsored Ad - Samsung Washing Machine…". Left in, it
   is shown to shoppers as if it were the product's name, and — because it
   becomes the leading, hard-required product-type token — a shopper who pastes
   such a title back into the comparer matches nothing at all. */
function stripSponsoredLabel(title) {
  return String(title)
    .replace(/^\s*(?:ال[أإا]علان\s+المدعوم|[أإا]علان\s+مدعوم|sponsored(?:\s+ad)?)\s*[-–—:]+\s*/iu, '')
    .trim();
}
const ADAPTERS = {
  /* Magento 2 public GraphQL — no HTML parsing at all (2B, Raneen, ElAraby…) */
  async gql(store, q) {
    const safeQ = q.replace(/["\\]/g, ' ');
    const query = `{products(search:"${safeQ}",pageSize:10){items{name url_key url_suffix price_range{minimum_price{final_price{value}}}}}}`;
    const body = JSON.stringify({ query });
    // Latin query → ask the store's English storefront first so titles come back
    // in English; Arabic query → default (Arabic) storefront first.
    const views = isLatinQuery(q)
      ? [{ Store: 'en' }, {}, { Store: 'default' }]
      : [{}, { Store: 'default' }, { Store: 'ar' }];
    for (const headers of views) {
      try {
        const r = await fetch(`https://${store.gqlHost || 'www.' + store.domain}/graphql`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'user-agent': UA, ...headers },
          body, signal: AbortSignal.timeout(10000),
        });
        const j = await r.json();
        const items = (j?.data?.products?.items || []).map(i => ({
          title: decodeEntities(i.name),
          price: parsePrice(i.price_range?.minimum_price?.final_price?.value),
          url: absUrl('/' + (i.url_key || '') + (i.url_suffix || ''), store.domain),
        })).filter(x => x.price);
        if (items.length) return items;
      } catch {}
    }
    return [];
  },
  async local(store, q) {
    const cat = JSON.parse(await readFile(path.join(ROOT, 'data', 'products.json'), 'utf8'));
    const toks = queryTokens(q);
    return (cat.products || [])
      .filter(p => {
        const t = normAr(p.title + ' ' + (p.description || ''));
        return toks.every(x => /^\d+$/.test(x) ? t.includes(x) : tokenInTitle(t, x));
      })
      .filter(p => typeof p.price === 'number')
      .map(p => ({ title: decodeEntities(p.title), price: p.price, url: p.url }));
  },

  async magento(store, q) {
    const html = await fetchPage(`https://www.${store.domain}/catalogsearch/result/?q=${encodeURIComponent(q)}`)
      .catch(() => fetchPage(`https://${store.domain}/catalogsearch/result/?q=${encodeURIComponent(q)}`));
    let items = jsonLdProducts(html, store.domain);
    if (!items.length) items = htmlHarvest(html, store.domain);
    return items;
  },

  async woo(store, q) {
    for (const ep of ['/wp-json/wc/store/v1/products', '/wp-json/wc/store/products']) {
      try {
        const j = JSON.parse(await fetchPage(`https://${store.domain}${ep}?search=${encodeURIComponent(q)}&per_page=12`, 'application/json'));
        if (Array.isArray(j) && j.length) return j.map(p => {
          const minor = +(p.prices?.currency_minor_unit ?? 2);
          const price = parsePrice((+p.prices?.price || 0) / 10 ** minor);
          return { title: decodeEntities(p.name), price, url: p.permalink };
        }).filter(r => r.price);
      } catch {}
    }
    const html = await fetchPage(`https://${store.domain}/?s=${encodeURIComponent(q)}&post_type=product`);
    return jsonLdProducts(html, store.domain);
  },

  async shopify(store, q) {
    const j = JSON.parse(await fetchPage(
      `https://${store.domain}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=10`,
      'application/json'));
    return (j.resources?.results?.products || []).map(p => ({
      title: decodeEntities(p.title), price: parsePrice(p.price), url: absUrl(p.url, store.domain),
    })).filter(r => r.price);
  },

  async jumia(store, q) {
    const html = await fetchPage(`https://www.jumia.com.eg/${isLatinQuery(q) ? '' : 'ar/'}catalog/?q=${encodeURIComponent(q)}`);
    let items = jsonLdProducts(html, store.domain);
    if (!items.length) {
      const re = /<a[^>]+href="(\/[^"]+\.html)"[^>]*class="core"[\s\S]{0,900}?<h3[^>]*>([^<]+)<[\s\S]{0,300}?<div[^>]*class="[^"]*prc[^"]*"[^>]*>([^<]+)</gi;
      let m; while ((m = re.exec(html)) && items.length < 12) {
        const price = extractPrices(m[3])[0] || parsePrice(m[3]);
        if (price) items.push({ title: decodeEntities(m[2]), price, url: absUrl(m[1], store.domain) });
      }
    }
    return items;
  },

  /* ---- headless-Chrome adapters (real browser; store's own JS runs) ---- */
  async amazon(store, q) {
    const lng = isLatinQuery(q) ? 'en_AE' : 'ar_AE';
    const { html } = await hl(`https://www.amazon.eg/s?k=${encodeURIComponent(q)}&language=${lng}`, { waitMs: 2600 });
    const items = [];
    // 2026 card layout: brand sits alone in an a-size-mini <h2>, the full title
    // is the NEXT <h2>'s aria-label (or the s-image alt), and the price can be
    // several KB away — so parse per data-asin card, not with one flat regex.
    const seen = new Set();
    for (const c of html.split(/data-asin="/).slice(1)) {
      if (items.length >= 12) break;
      const asin = (c.match(/^([A-Z0-9]{10})"/) || [])[1];
      if (!asin || seen.has(asin)) continue;
      const brand = decodeEntities((c.match(/<h2 class="a-size-mini[^>]*>\s*<span[^>]*>([\s\S]{0,80}?)<\/span>/) || [])[1] || '');
      let title = decodeEntities((c.match(/<h2[^>]*\saria-label="([^"]{10,400})"/) || [])[1] ||
        (c.match(/class="s-image"[^>]*\salt="([^"]{10,400})"/) || [])[1] || '');
      if (!title) { const h2 = c.match(/<h2[^>]*>([\s\S]{0,400}?)<\/h2>/); title = h2 ? decodeEntities(h2[1]) : ''; }
      const price = parsePrice(normDigits((c.match(/a-price-whole"[^>]*>([\d.,٠-٩]+)/) || [])[1] || ''));
      if (!price || title.length < 6) continue;
      title = stripSponsoredLabel(title);
      if (brand && !title.toLowerCase().startsWith(brand.toLowerCase())) title = brand + ' ' + title;
      seen.add(asin);
      items.push({ title: title.slice(0, 140), price, url: `https://www.amazon.eg/dp/${asin}?language=${lng}` });
    }
    return items;
  },

  async btech(store, q) {
    const { value } = await hl(`https://btech.com/ar/s?q=${encodeURIComponent(q)}`, { waitMs: 6000, script: BTECH_SCRIPT });
    return (value || []).map(x => {
      const pm = normDigits(x.cardText).replace(/,/g, '').match(/([\d][\d.]{2,9})\s*ج\.?\s?م/);
      if (!pm) return null;
      const price = Math.round(parseFloat(pm[1]));
      return price >= 500 ? { title: decodeEntities(x.name), price, url: 'https://btech.com' + String(x.h).split('?')[0] } : null;
    }).filter(Boolean);
  },

  /* generic SPA storefront (ElGhazawy, Homzmart, …): the search grid only
     exists after client-side JS runs, so render in headless Chrome, scroll to
     trigger lazy-loading, then walk the DOM for product-link cards that carry
     a price. Works on any client-rendered store via store.renderTpl. */
  async render(store, q) {
    const tpl = store.renderTpl || `https://${store.domain}/search?q={q}`;
    const url = tpl.replace('{q}', encodeURIComponent(q));
    let value;
    try { ({ value } = await hl(url, { waitMs: 6000, script: RENDER_SCRIPT })); }
    catch { ({ value } = await hl(url, { waitMs: 12000, script: RENDER_SCRIPT_STILL })); }
    return (value || []).map(v => {
      const price = extractPrices(v.t)[0] || 0;
      let title = decodeEntities(v.name || '').trim();
      if (title.length < 12)
        title = decodeEntities(v.t).replace(/[\d.,]+\s*(EGP|LE|جنيه|ج\.?\s?م)[\s\S]*$/i, '').trim();
      title = title.replace(/\s[\d.,]{3,12}\s*$/, '').replace(/^\d{2,6}\s*/, '');
      return price && title.length > 10 ? { title: title.slice(0, 140), price, url: v.h } : null;
    }).filter(Boolean);
  },

  async carrefour(store, q) {
    const { html } = await hl(`https://www.carrefouregypt.com/mafegy/ar/v4/search?keyword=${encodeURIComponent(q)}`, { waitMs: 5000 });
    let items = jsonLdProducts(html, store.domain);
    if (!items.length) items = htmlHarvest(html, store.domain);
    return items;
  },

  async noon(store, q) {
    // Noon's search page lists products WITHOUT prices (ItemList of name+url);
    // fetch the top product pages — each carries Product JSON-LD with the price.
    const html = await fetchPage(`https://www.noon.com/egypt-${isLatinQuery(q) ? 'en' : 'ar'}/search/?q=${encodeURIComponent(q)}`);
    let items = jsonLdProducts(html, store.domain);
    if (items.length) return items;
    const list = [];
    const re = /<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
    let m; while ((m = re.exec(html))) {
      try { const j = JSON.parse(m[1]);
        if (j['@type'] === 'ItemList') for (const li of j.itemListElement || [])
          if (li.url && li.name) list.push({ name: li.name, url: li.url });
      } catch {}
    }
    const wanted = list.filter(p => isRelevant(p.name, q));
    const pages = await Promise.allSettled(wanted.slice(0, 3).map(p => fetchPage(p.url)));
    list.length = 0; list.push(...wanted);
    for (let i = 0; i < pages.length; i++) {
      if (pages[i].status !== 'fulfilled') continue;
      const prods = jsonLdProducts(pages[i].value, store.domain);
      if (prods[0]?.price) items.push({ title: decodeEntities(list[i].name), price: prods[0].price, url: list[i].url });
      else { const ps = extractPrices(pages[i].value); if (ps[0]) items.push({ title: decodeEntities(list[i].name), price: ps[0], url: list[i].url }); }
    }
    return items;
  },

  /* unknown platform: platform APIs first (cheap), then JSON-LD/harvest over
     the common search paths of Magento / Woo / OpenCart / Shopify / Salla-style
     storefronts. Probes run in small parallel chunks; the first template that
     answers is LEARNED (persisted on the store) so every later search of this
     store is a single request. */
  async auto(store, q) {
    // cheap structured probes first
    try { const items = await ADAPTERS.shopify(store, q); if (items.length) { store.platform = 'shopify'; saveRegistrySoon(); return items; } } catch {}
    try { const items = await ADAPTERS.woo(store, q); if (items.length) { store.platform = 'woo'; saveRegistrySoon(); return items; } } catch {}
    const TPLS = [`/search?q=`, `/catalogsearch/result/?q=`, `/?s=`, `/index.php?route=product/search&search=`,
      `/en/catalogsearch/result/?q=`, `/search/?q=`, `/ar/search?keyword=`, `/shop/?s=`, `/products?q=`,
      `/ar/website/search?search=`];   // Odoo storefronts (RAM Electronics…)
    const tryTpl = async tpl => {
      const html = await fetchPage(`https://www.${store.domain}${tpl}${encodeURIComponent(q)}`, 'text/html', 5000)
        .catch(() => fetchPage(`https://${store.domain}${tpl}${encodeURIComponent(q)}`, 'text/html', 5000));
      let items = jsonLdProducts(html, store.domain);
      if (!items.length) items = htmlHarvest(html, store.domain);
      // A template is LEARNED and persisted forever, so it must prove it answers
      // the QUERY — not merely that the page contained something parseable.
      // Without this the sweep pins WordPress `/?s=` blog search, which returns
      // the same unrelated grid for every search (a "سامسونج" query answered
      // with a Motorola), and that mistake sticks to the store permanently.
      return items.some(it => isRelevant(it.title, q)) ? { tpl, items } : null;
    };
    for (let i = 0; i < TPLS.length; i += 3) {
      const hits = await Promise.allSettled(TPLS.slice(i, i + 3).map(tryTpl));
      for (const h of hits) if (h.status === 'fulfilled' && h.value) {
        store.platform = 'jsonld:' + h.value.tpl; saveRegistrySoon();
        return h.value.items;
      }
    }
    return [];
  },
};
/* learned-template fast path: one request, sweep only as fallback */
ADAPTERS['jsonld'] = async function (store, q) {
  const tpl = String(store.platform || '').slice('jsonld:'.length);
  if (tpl) {
    try {
      const html = await fetchPage(`https://www.${store.domain}${tpl}${encodeURIComponent(q)}`, 'text/html', 7000)
        .catch(() => fetchPage(`https://${store.domain}${tpl}${encodeURIComponent(q)}`, 'text/html', 7000));
      let items = jsonLdProducts(html, store.domain);
      if (!items.length) items = htmlHarvest(html, store.domain);
      if (items.length) return items;
    } catch {}
  }
  return ADAPTERS.auto(store, q);
};

/* ---- relevance: normalized BILINGUAL token match so a fridge query can't be
   answered with fridge BOXES or AirPods just because they're cheap.
   Queries and titles freely mix Arabic and English (stores title in Arabic,
   shoppers search in either) — equivalence groups bridge the two. ---- */
const STOP = new Set(['سعر', 'اسعار', 'شراء', 'افضل', 'جديد', 'اصلى', 'اصلي',
  'price', 'prices', 'buy', 'best', 'new', 'cheap', 'cheapest', 'offer', 'offers', 'online', 'egypt',
  // marketing filler in long copy-pasted titles — raises the effective signal
  // in the 60% overlap check without weakening size/unit matching
  'with', 'compatible', 'for', 'and', 'plus', 'include', 'included', 'includes',
  'pack', 'set', 'pcs', 'ports', 'port', 'x', 'مع', 'متوافق', 'و']);
// spare parts / accessories — never the "cheapest <appliance>" the user meant
const ACCESSORY = ['طقم', 'عيون', 'عين', 'غطاء', 'غطا', 'رف', 'رفوف', 'حامل', 'حوامل', 'فلتر', 'شمعة',
  'شمعه', 'جلبة', 'جلبه', 'مفصلة', 'مفصله', 'درج ', 'ريموت', 'كفر', 'حساس', 'وصلة', 'وصله', 'خرطوم',
  'سلك', 'كابل', 'مروحة تبريد', 'قطع غيار', 'اكسسوار', 'ستاند', 'رفرف', 'صينية', 'صينيه', 'شبكة', 'شبكه',
  'جهاز تحكم', 'تحكم عن بعد',
  'جراب', 'حافظه', 'واقي', 'واقى',
  'remote', 'cover', 'stand', 'holder', 'bracket', 'filter', 'shelf', 'cable', 'wire', 'hose',
  'spare', 'parts', 'accessory', 'accessories', 'tray', 'knob', 'hinge', 'gasket', 'sensor',
  // protective goods sold FOR a device — a silicone case is not the power bank
  'case', 'cases', 'pouch', 'sleeve', 'protector'];
function normAr(s) {
  return normDigits(String(s).toLowerCase())
    .replace(/[ىي]/g, 'ي').replace(/[ةه]/g, 'ه').replace(/[أإآ]/g, 'ا')
    .replace(/[ً-ْـ]/g, '');
}
function queryTokens(q) {
  // single characters are noise EXCEPT single digits — "7 كيلو" must keep the 7
  return normAr(q).split(/[^\p{L}\p{N}]+/u).filter(t => {
    if (!(t.length >= 2 || /^\d$/.test(t))) return false;
    if (STOP.has(t)) return false;
    // a digit run fused (no separator) to a stop word — "3ports", "1x" — is
    // still marketing filler, not a spec number; drop the whole token
    const bare = t.replace(/^\d+/, '');
    if (bare !== t && STOP.has(bare)) return false;
    return true;
  });
}
/* EN↔AR equivalence groups: product types, units, features. A query token
   matches a title if ANY variant of its group appears — this is what lets
   "SHARP TV 75 Inch" find «شارب تليفزيون ٧٥ بوصة» and vice versa. */
const SYN_RAW = [
  ['تلفزيون', 'تليفزيون', 'تلفاز', 'شاشة', 'tv', 'television', 'screen'],
  ['ثلاجة', 'تلاجة', 'refrigerator', 'fridge'],
  ['فريزر', 'freezer'],
  ['غسالة', 'washing', 'washer'],
  ['غسالة اطباق', 'dishwasher'],
  ['مجفف', 'دراير', 'dryer'],
  ['بوتاجاز', 'بوتجاز', 'cooker', 'stove'],
  ['فرن', 'oven'],
  ['ميكروويف', 'مايكروويف', 'ميكروويڤ', 'microwave'],
  ['تكييف', 'مكيف', 'conditioner', 'ac'],
  ['سخان', 'heater'],
  ['مبرد', 'dispenser'],
  ['مكنسة', 'vacuum', 'hoover'],
  ['قلاية', 'مقلاة', 'fryer', 'airfryer'],
  ['خلاط', 'blender', 'mixer'],
  ['عجان', 'kneader'],
  ['مكواة', 'iron'],
  ['غلاية', 'kettle'],
  ['شفاط', 'hood', 'extractor'],
  ['توستر', 'محمصة', 'toaster'],
  ['شواية', 'grill', 'griller'],
  ['مروحة', 'fan'],
  ['بوصة', 'inch', 'inches'],
  ['سم', 'cm'],
  ['قدم', 'feet', 'foot', 'ft'],
  ['لتر', 'liter', 'litre', 'liters', 'litres'],
  ['كيلو', 'كجم', 'kg', 'kilo'],
  ['حصان', 'hp', 'horsepower'],
  ['سمارت', 'ذكي', 'ذكية', 'smart'],
  ['نوفروست', 'نو فروست', 'defrost', 'nofrost'],
  ['ديجيتال', 'digital'],
  ['انفرتر', 'inverter'],
  ['اسود', 'black'],
  ['ابيض', 'white'],
  ['سيلفر', 'فضي', 'silver'],
  ['ستانلس', 'استانلس', 'stainless'],
  ['ريسيفر', 'رسيفر', 'receiver'],
  ['شاحن', 'charger'],
  ['حائط', 'wall'],
  ['زولو', 'zolo'],
  ['انكر', 'anker'],
];
const SYN = [...SYN_RAW, ...Object.values(BRANDS)].map(g => g.map(normAr));
const SYN_BY_TOKEN = new Map();
for (const g of SYN) for (const v of g) if (!v.includes(' ')) SYN_BY_TOKEN.set(v, g);
const BRAND_TOKENS = new Set(Object.values(BRANDS).flat().map(normAr));
/* Latin variants match on a word start (so "ac" can't hide inside "black",
   while "fridge" still matches "fridges" and "kg" matches "7KG" — a digit
   counts as a boundary); Arabic keeps plain substring because of the ال
   prefix («التلفزيون» must match «تلفزيون»). */
function variantInTitle(t, v) {
  if (/^[a-z0-9]+$/.test(v)) return new RegExp('(^|[^a-z])' + v).test(t);
  return t.includes(v);
}
/* spec-critical units: when the query names one, a listing that lacks it is a
   different product class (a 7-KILO query must never return a dishwasher) */
const UNIT_TOKENS = new Set(['كيلو', 'كجم', 'kg', 'kilo', 'بوصة', 'inch', 'inches', 'قدم', 'feet',
  'foot', 'ft', 'لتر', 'liter', 'litre', 'liters', 'litres', 'حصان', 'hp', 'horsepower', 'سم', 'cm']
  .map(x => normAr(x)));
/* Words that carry no identity and so must not consume one of the two slots in
   the leading-words fallback: structural filler, and the marketing adjectives
   catalog.mjs already treats as generic. Kept deliberately small — a colour or
   a series name CAN be identity-bearing, so nothing is dropped on suspicion. */
const LADDER_NOISE = new Set(['no', 'the', 'and', 'with', 'for', 'of', 'in', 'x',
  'smart', 'full', 'hd', 'fhd', 'uhd', 'led', 'lcd', 'new', 'pro', 'plus', 'max', 'series',
  'من', 'فى', 'مع', 'و']
  .map(x => normAr(x)));

/* a digit-only query token is mandatory (must show up as a standalone number
   in the title) only when it is a SIZE/CAPACITY — i.e. in the original query
   text it is immediately followed by a unit word (spaces/hyphens allowed in
   between). "75 بوصة" gates on 75; "1 x USB-A" is an incidental count inside a
   feature list and must not gate every listing out. */
function numberHasUnit(qn, n) {
  for (const u of UNIT_TOKENS) {
    const esc = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('(^|[^0-9])' + n + '[\\s-]*' + esc).test(qn)) return true;
  }
  return false;
}
/* full-word check for the accessory blocklist — "stand" must not fire on
   "standard", while Arabic terms keep substring semantics */
function accessoryIn(text) {
  return a => /^[a-z]+$/.test(a)
    ? new RegExp('(^|[^a-z0-9])' + a + '([^a-z0-9]|$)').test(text)
    : text.includes(normAr(a));
}
/* the accessory blocklist must only inspect the LEADING segment of a title —
   the part that states what the product IS. Real titles put the product
   type first and push feature lists (which routinely mention "filter",
   "cover", "tray", "sensor"...) after the first comma/dash/paren; an actual
   accessory listing ("Water Filter for TOSHIBA Refrigerator...") has the
   accessory word itself in that leading segment, so it's still caught.
   Search for the boundary only within the first ~50 chars — real product-type
   declarations are short, and capping the window stops a delimiter that's
   buried deep in a long title (e.g. inside a model number well past the
   product name) from accidentally widening the segment we inspect; if no
   boundary shows up in that window, the 50-char window itself is the segment. */
/* the query's identity clause — everything before its first comma. Distinct
   from leadingSegment (which caps at 50 chars and also splits on dash/paren,
   tuned for spotting an accessory word in a TITLE): a model number like
   "GR-RT468WE-PMN(49)-PRO" legitimately contains dashes/parens and must stay
   whole here, only an actual comma starts the feature-bullet tail. */
function coreClause(q) {
  const i = q.search(/[,،]/);
  return i < 0 ? q : q.slice(0, i);
}
function leadingSegment(t) {
  const LEAD_WINDOW = 50;
  const head = t.slice(0, LEAD_WINDOW);
  const m = head.match(/[,،\-–—|(]/);
  return m ? head.slice(0, m.index) : head;
}
function tokenInTitle(t, tok) {
  const g = SYN_BY_TOKEN.get(tok);
  return g ? g.some(v => variantInTitle(t, v)) : variantInTitle(t, tok);
}
/* unit-string → engine/units.mjs canonical key, for the optional AI
   size_value/size_unit reinforcement in isRelevant() below (additive only —
   it can only ADD a disqualification, never weaken the extractUnits rule) */
const SIZE_UNIT_ALIAS = {
  w: 'watt', watt: 'watt', watts: 'watt',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilogram: 'kg', kilograms: 'kg',
  inch: 'inch', inches: 'inch', in: 'inch',
  liter: 'liter', litre: 'liter', liters: 'liter', litres: 'liter', l: 'liter', ltr: 'liter',
  feet: 'feet', foot: 'feet', ft: 'feet',
  hp: 'hp', horsepower: 'hp',
  cm: 'cm', gb: 'gb', tb: 'tb', rpm: 'rpm',
};
/* isRelevant(title, q, attrs?) — attrs is the optional AI-distilled query
   understanding from understandQuery() (undefined/null/malformed whenever the
   AI layer is off, failed, or returned garbage — behaviour is then BYTE-
   IDENTICAL to the rule-based path below, unconditionally). When attrs is a
   usable object it corrects two failure modes raw-string matching cannot:
   (1) a brand named only as a COMPATIBILITY mention ("...for iPhone,
   Samsung and More...") is no longer read as the product's own brand —
   attrs.brand becomes the only authoritative brand; (2) the 60% word-overlap
   check is judged against attrs' short canonical query_en/query_ar instead
   of the raw, marketing-copy-laden pasted title. */
/* Does this title name a model number of its own? Used by isRelevant's
   stated-model gate to tell a CONTRADICTION ("this is the -DMN trim") apart
   from SILENCE ("no code printed"), which must not disqualify. A model-shaped
   token mixes letters and digits and is not simply a measurement — 1400rpm,
   850w and 8.5kg are specs, not identities. */
const MEASURE_RE = /^\d+(?:\.\d+)?(?:gb|tb|mb|kg|g|ml|l|ltr|liter|litre|liters|mm|cm|m|hz|khz|ghz|w|kw|watt|watts|v|volt|hp|rpm|bar|k|inch|inches|in|ft|feet|ah|mah|cc|btu)$/;
function titleStatesModel(title) {
  for (const raw of normAr(title).split(/[^a-z0-9]+/)) {
    if (raw.length < 4 || !/\d/.test(raw) || !/[a-z]/.test(raw)) continue;
    if (MEASURE_RE.test(raw)) continue;
    return true;
  }
  return false;
}
function isRelevant(title, q, attrs) {
  const toks = queryTokens(q);
  if (!toks.length) return true;
  const t = normAr(title);
  // reject spare parts / accessories unless the query itself asked for one —
  // only the leading product-type segment is checked (see leadingSegment)
  const qn = normAr(q);
  if (!ACCESSORY.some(accessoryIn(qn)) && ACCESSORY.some(accessoryIn(leadingSegment(t)))) return false;
  // sizes/capacities are non-negotiable: a 75-inch query must not return a
  // 32-inch TV, a 7-kilo query must not return a 9-kilo washer — every
  // UNIT-BEARING number in the query must appear as a standalone number in
  // the title (digit boundaries, so 75 matches "C75F" and "75-inch" but never
  // "175" or "750"). A bare digit with no unit attached in the query (e.g. the
  // "1" in "1 x USB-A") is incidental and is NOT required — see numberHasUnit.
  for (const n of toks) if (/^\d+$/.test(n) && numberHasUnit(qn, n) && !new RegExp('(^|\\D)' + n + '(\\D|$)').test(t)) return false;
  // a stated unit VALUE must match even when the number and unit are fused
  // with no separator ("140W") — queryTokens turns that into the single WORD
  // token "140w", so it never reaches the digit-token rule above and never
  // hits UNIT_TOKENS (which only knows the bare unit word "watt"). extractUnits
  // (engine/units.mjs) parses "140W", "20 W", "75 بوصة" etc. uniformly, so use
  // it directly on the raw title/query text: for every unit the QUERY states a
  // value for, if the TITLE also states a value for that unit and it differs,
  // this is a different product (a 20W charger is not a 140W charger) — the
  // same contradiction-disqualifies/silence-is-unknown asymmetry
  // engine/matcher.mjs's sameProduct() already uses for the catalog path.
  // This rule is UNCHANGED by attrs — attrs.size_value/size_unit below may
  // only ADD a reinforcing check, never weaken this one.
  const qUnitValues = extractUnits(q);
  const tUnitValues = extractUnits(title);
  for (const [unit, qv] of Object.entries(qUnitValues))
    if (tUnitValues[unit] !== undefined && tUnitValues[unit] !== qv) return false;
  const ai = attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : null;
  if (ai && typeof ai.size_value === 'number' && typeof ai.size_unit === 'string') {
    const key = SIZE_UNIT_ALIAS[ai.size_unit.trim().toLowerCase()];
    if (key && tUnitValues[key] !== undefined && tUnitValues[key] !== ai.size_value) return false;
  }
  /* ---- stated-model gate ----
     A pasted marketplace title usually names an exact model (FMW-25KC-SW,
     GR-RT468WE-PMN(49)-PRO, Q6F). Stores answer with the NEIGHBOURING model
     from the same family — FMW-25MC-SW is the mechanical sibling of the
     digital FMW-25KC-SW, -DMN is a different trim of -PMN — and those word
     overlaps sail past every rule below, so a different product at a
     different price was being returned as "the" match. Worse, admitting one
     made searchStore's attempt ladder stop at attempt 1, so the bare
     model-number attempt (which does find the exact unit) never ran.

     Same asymmetry the unit rules above use: a CONTRADICTION disqualifies,
     SILENCE does not. If the title states no model of its own it stays a
     candidate — most Egyptian listings never print one.

     Matching is done on the squashed strings, exactly as offerFlags() does,
     so "AY-XP18UHE" == "AYXP18UHE" and a model embedded in a longer store SKU
     ("QA55Q6F" for "Q6F") still counts as the same unit. */
  const qModel = (ai && ai.model_number ? String(ai.model_number) : null) || modelToken(q);
  const squashModel = s => normAr(s).replace(/[^a-z0-9]/g, '');
  const wantModel = qModel ? squashModel(qModel) : '';
  if (wantModel.length >= 3 && /\d/.test(wantModel) && /[a-z]/.test(wantModel) &&
      !squashModel(title).includes(wantModel) && titleStatesModel(title)) return false;
  /* An exact model hit IS the identity match. The 60% word-overlap below
     cannot bridge scripts — an Arabic pasted title against a store's English
     listing of the very same unit shares almost no tokens — so without this
     the genuine row was dropped whenever the AI layer (which supplies a
     cross-language canonical string) timed out. A printed model number is the
     strongest identity signal available, and it is what offerFlags() already
     trusts to decide what may be crowned.

     Acceptance is deliberately stricter than the rejection above (5 chars, not
     3): acting on a CONTRADICTION is safe, whereas a short code could appear
     inside an unrelated string by chance. The hard disqualifiers — accessory,
     unit contradiction — have already run and still win. */
  if (wantModel.length >= 5 && /\d/.test(wantModel) && /[a-z]/.test(wantModel) &&
      squashModel(title).includes(wantModel) &&
      // "Remote Control FOR <model>" carries the model but is not the product.
      // The accessory rule at the top of this function stands down when the
      // QUERY also names the accessory word — and a pasted marketplace title
      // routinely lists "جهاز تحكم عن بعد" among its features — so this
      // shortcut has to re-check the title's leading segment on its own.
      !ACCESSORY.some(accessoryIn(leadingSegment(t)))) return true;
  const word = [...new Set(toks.filter(x => !/^\d+$/.test(x)))];
  if (!word.length) return true;
  // spec-critical unit words are non-negotiable too (كيلو/بوصة/لتر/قدم/حصان…)
  for (const x of word) if (UNIT_TOKENS.has(x) && !tokenInTitle(t, x)) return false;
  // the first non-brand token is the product type — it is non-negotiable
  // (in any language); known brand tokens are non-negotiable too; then ≥60%.
  const lead = word.find(x => !BRAND_TOKENS.has(x));
  if (lead && !tokenInTitle(t, lead)) return false;
  // brand: WITHOUT a usable attrs.brand, any brand named ANYWHERE in the
  // query (today's rule, unchanged) is required in the title — this is what
  // misreads a COMPATIBILITY mention ("for iPhone, Samsung and More") as the
  // product's own brand. WITH a usable attrs.brand, that is corrected:
  // attrs.brand is the ONLY brand enforced, so a compatibility-only brand
  // elsewhere in the query text is no longer required in the title.
  if (ai && typeof ai.brand === 'string' && ai.brand.trim()) {
    const req = normAr(ai.brand.trim());
    // Absence can only disqualify when absence is KNOWABLE. tokenInTitle
    // bridges EN↔AR only for brands carried in BRANDS/SYN_RAW; for anything
    // outside that hand-maintained table the AI answers "Tefal" while the
    // listing says «تيفال», the literal match fails, and a byte-identical row
    // gets dropped. So an untabulated brand is treated as UNKNOWN rather than
    // absent, and the rules below decide — the same silence-is-not-a-
    // contradiction asymmetry used for units and model numbers. attrs.brand
    // stays the only brand enforced, so the compatibility-mention fix holds.
    const verifiable = SYN_BY_TOKEN.has(req);
    if (req && verifiable && !tokenInTitle(t, req) && !t.includes(req)) return false;
  } else {
    for (const names of Object.values(BRANDS))
      if (names.some(n => qn.includes(normAr(n))) && !names.some(n => t.includes(normAr(n)))) return false;
  }
  // long copy-pasted queries pack many independent comma-separated feature
  // bullets (GaN, 3 Ports, Compatible with iPhone…) that vary wildly between
  // listings of the SAME product — the leading clause (before the first
  // comma) is the product's actual identity declaration and anchors the 60%
  // threshold; a match anywhere in the query, including the feature-list
  // tail, still counts toward the numerator, so a shorter but genuine
  // listing isn't punished for simply not restating every bullet this
  // particular query happened to list. No-op for single-clause queries.
  // WITH a usable attrs.query_en/query_ar, the 60% overlap is judged against
  // THAT short canonical string instead — the raw pasted title's marketing
  // copy (colour prose, warranty text, compatibility lists) never dilutes
  // the ratio. Both languages the AI returned are tried; passing against
  // EITHER is enough, since a listing may be titled in either script
  // regardless of which script the shopper's pasted query happened to use.
  const distilled = [];
  if (ai) {
    if (typeof ai.query_en === 'string' && ai.query_en.trim().length > 3) distilled.push(ai.query_en.trim());
    if (typeof ai.query_ar === 'string' && ai.query_ar.trim().length > 3) distilled.push(ai.query_ar.trim());
  }
  if (distilled.length) {
    return distilled.some(cand => {
      const cw = [...new Set(queryTokens(cand).filter(x => !/^\d+$/.test(x)))];
      if (!cw.length) return false;
      const core = [...new Set(queryTokens(coreClause(cand)).filter(x => !/^\d+$/.test(x)))];
      const denom = core.length || cw.length;
      const hits = cw.filter(x => tokenInTitle(t, x)).length;
      return hits / denom >= 0.6;
    });
  }
  const hits = word.filter(x => tokenInTitle(t, x)).length;
  const coreWords = [...new Set(queryTokens(coreClause(q)).filter(x => !/^\d+$/.test(x)))];
  const denom = coreWords.length || word.length;
  return hits / denom >= 0.6;
}

/* Every price this engine prints is labelled جنيه, so a price the page states
   in another currency must never reach the response.

   Discovery admits any .com/.net/.shop/.store domain, which is how a search for
   an Instant Pot surfaced instantpot.com and instantpotme.com — and their $110
   and AED 499 were rendered as "110 جنيه" and "499 جنيه", i.e. a ~5,400 EGP
   cooker advertised at a tenth of its price. Wrong by a factor of fifty is
   worse than absent.

   Silence stays unknown, the same asymmetry the unit and model rules use:
   extract.mjs already defaults an unstated currency to EGP, and the store
   adapters parse bare numbers off Egyptian pages and carry no currency at all,
   so this only rejects a page that EXPLICITLY names a foreign currency. */
const EGP_CURRENCY = /^(egp|e\.?£|£e|le|ج\.?\s*م|جنيه)$/i;
// Any EGP marker appearing in page text — used to decide whether a DISCOVERED
// domain prices in Egyptian pounds at all. Deliberately not "LE", which is far
// too common a letter pair in English copy to mean anything on its own.
const EGP_MARK = /EGP|ج\.?\s*م\b|جنيه/i;
function pricedInEgp(it) {
  const c = String(it && it.currency || '').trim();
  return !c || EGP_CURRENCY.test(c);
}

// hard per-store deadline so no single slow/hung store can stall the request
function withTimeout(promise, ms, onTimeout) {
  return Promise.race([promise, new Promise(res => setTimeout(() => res(onTimeout), ms))]);
}
async function searchStore(store, q, variants, attrs) {
  const key = String(store.platform || 'auto').split(':')[0];
  const fn = ADAPTERS[key] || ADAPTERS.auto;
  // attempt ladder: AI/canonical variants when available, else the raw query,
  // then the leading words — every pass is relevance-filtered against the RAW query
  /* The rescue attempt: the leading words, used when the verbose pasted title
     returns nothing. It took the first two tokens that were not bare digits,
     which on the commonest shape of a marketplace title — brand, then size,
     then the product — spends the attempt on the unit word:

       "Hawkins 3 Litre Contura Black Pressure Cooker…"  -> "hawkins litre"
       "Tefal 5 Litre Clipso Pressure Cooker"            -> "tefal litre"
       "Toshiba 296 Litre No Frost Refrigerator"         -> "toshiba litre"
       "LG 43 inch Smart TV 43LM6370"                    -> "lg inch"

     No store answers those, so the one fallback that exists was wasted exactly
     when it was needed. Unit words and filler are dropped so the attempt keeps
     identity-bearing words instead: "hawkins contura", "tefal clipso", "lg tv". */
  const toks = queryTokens(q).filter(x =>
    !/^\d+$/.test(x) && !UNIT_TOKENS.has(x) && !LADDER_NOISE.has(x));
  // render (SPA) stores get ONE broad attempt — the in-page harvest collects up
  // to 48 cards and isRelevant narrows them, so breadth beats precision there
  const attempts = key === 'render'
    ? [toks.slice(0, 2).join(' ') || q]
    : [...new Set([...(variants || [q]), toks.slice(0, 2).join(' ')]
        .filter(x => x && x.length >= 2))].slice(0, 3);
  const budget = store.needsHeadless ? 32000 : (key === 'auto' ? 15000 : 9000);
  const work = (async () => {
    for (const attempt of attempts) {
      const raw = (await fn(store, attempt)) || [];
      const items = raw.filter(it => it.price && isRelevant(it.title, q, attrs));
      if (process.env.DEBUG_STORES) console.log('[try]', store.domain, JSON.stringify(attempt).slice(0,70), 'raw=' + raw.length, 'kept=' + items.length);
      if (process.env.DEBUG_STORES === '2') for (const rt of raw.slice(0,8)) console.log('        raw:', isRelevant(rt.title, q, attrs) ? 'KEEP' : 'drop', String(rt.price), String(rt.title).slice(0,70));
      if (items.length) {
        store.lastOk = Date.now(); store.failN = 0; saveRegistrySoon();
        return { store, status: 'ok', items: items.slice(0, 12) };
      }
    }
    return { store, status: 'empty', items: [] };
  })().catch(e => ({ store, status: 'unreachable', items: [], err: String(e.message || e).slice(0, 60) }));
  return withTimeout(work, budget, { store, status: 'timeout', items: [] }).then(w => {
    if (process.env.DEBUG_STORES) console.log('[store]', store.domain, w.status, w.items.length, w.err || '');
    if (w.status === 'unreachable' || w.status === 'timeout') {
      store.failN = (store.failN || 0) + 1; store.lastFail = Date.now(); saveRegistrySoon();
    }
    return w;
  });
}

/* ================= keyless web discovery (DuckDuckGo/Bing HTML) =========
   Returns candidate PAGE URLS — most search hits for "<item> سعر مصر" are
   product pages themselves, so we can lift a JSON-LD price straight off
   them even before we learn the store's own search endpoint. */
async function discoverUrls(q) {
  const found = new Map();   // domain → url
  const harvest = (html, re, dec) => {
    let m; while ((m = re.exec(html))) {
      try {
        const u = new URL(dec ? decodeURIComponent(m[1]) : m[1]);
        const d = u.hostname.replace(/^www\./, '');
        if (!SKIP_DOMAINS.test(d) && /\.(eg|com|net|shop|store)$/i.test(d) && !found.has(d)) found.set(d, u.href);
      } catch {}
    }
  };
  const qq = encodeURIComponent(isLatinQuery(q) ? `${q} price Egypt buy online store` : `${q} سعر شراء مصر متجر اونلاين`);
  const qq2 = encodeURIComponent(isLatinQuery(q) ? `${q} Egypt EGP` : `${q} مصر جنيه`);
  await Promise.allSettled([
    fetchPage(`https://html.duckduckgo.com/html/?q=${qq}&kl=eg-ar`).then(h =>
      harvest(h, /uddg=([^&"]+)/g, true)),
    fetchPage(`https://www.bing.com/search?q=${qq}&cc=eg&setlang=ar`).then(h =>
      harvest(h, /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>/g, false)),
    // second phrasing: surfaces different product deep-links per engine run
    fetchPage(`https://html.duckduckgo.com/html/?q=${qq2}&kl=eg-ar`).then(h =>
      harvest(h, /uddg=([^&"]+)/g, true)),
  ]);
  return [...found].map(([domain, url]) => ({ domain, url }));
}
async function probeDomain(domain) {
  const store = { domain, name: domain.split('.')[0], type: 'local', platform: 'auto', addedBy: 'discovery' };
  // platform sniff, cheapest first
  try {
    const j = JSON.parse(await fetchPage(`https://${domain}/search/suggest.json?q=test&resources[type]=product`, 'application/json'));
    if (j.resources) { store.platform = 'shopify'; return store; }
  } catch {}
  try {
    const j = JSON.parse(await fetchPage(`https://${domain}/wp-json/wc/store/v1/products?per_page=1`, 'application/json'));
    if (Array.isArray(j)) { store.platform = 'woo'; return store; }
  } catch {}
  try {
    await fetchPage(`https://www.${domain}/catalogsearch/result/?q=test`);
    store.platform = 'magento'; return store;
  } catch {}
  return store; // stays 'auto' — the jsonld sweep will decide at query time
}

/* ================= AI layer (optional — NVIDIA Nemotron) =================
   Set NVIDIA_API_KEY before starting the server to enable it. The model is the
   intelligence ABOVE the retrieval engine, never the retriever: it structures
   the query (brand/model/size in both languages → sharper per-store searches +
   hard variant filters) and audits the collected offers (bundle / used /
   wrong-variant detection). Every AI call is optional — on any failure the
   engine falls back to the rule-based pipeline and keeps working keylessly. */
const NVIDIA_KEY = process.env.NVIDIA_API_KEY || '';
const AI_MODEL = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3-super-120b-a12b';
async function aiChat(prompt, maxTok = 800, timeoutMs = 12000) {
  const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + NVIDIA_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: AI_MODEL, temperature: 0, top_p: 1, max_tokens: maxTok,
      chat_template_kwargs: { enable_thinking: false },
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json();
  return j?.choices?.[0]?.message?.content || '';
}
function aiJson(text) {
  const m = String(text).match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}
const AI_Q_CACHE = new Map();   // query → attrs (per-process)
async function understandQuery(q) {
  if (!NVIDIA_KEY) return null;
  if (AI_Q_CACHE.has(q)) return AI_Q_CACHE.get(q);
  const attrs = aiJson(await aiChat(
    'You normalize Egyptian product-search queries (Arabic, English or mixed). Shoppers often paste an ' +
    'entire marketplace listing title, packed with marketing copy, compatibility lists, and warranty text. ' +
    'Query: "' + q.replace(/"/g, ' ') + '"\n' +
    'Reply with ONLY minified JSON, no prose: {"category_en":string,"category_ar":string,"brand":string|null,' +
    '"model_number":string|null,"size_value":number|null,"size_unit":string|null,"resolution":string|null,' +
    '"wants_used":boolean,"query_en":string,"query_ar":string,"compatible_brands":string[]}\n' +
    '"query_en" and "query_ar" MUST each be a SHORT canonical search string — brand + product type + ' +
    'defining specs ONLY, AT MOST 8 WORDS. Strip all marketing copy: compatibility/"works with"/"for ' +
    'iPhone 16" lists, bundle contents, warranty text, and colour prose. Do NOT echo the full pasted title ' +
    'back — collapse it.\n' +
    'Worked example — the pasted title "Anker Laptop Power Bank (25,000 mAh, 165W, Built-In and Retractable ' +
    'Cables), Effortless Multi-Device Fast Charging, for iPhone 16/15, MacBook, Samsung and More, Space ' +
    'Black - 18 Months Warranty" collapses to query_en:"Anker power bank 25000mAh 165W" (brand + product ' +
    'type + capacity + wattage only — 5 words). "brand" is "Anker" (the maker of THIS product), never a ' +
    'name mentioned only as compatibility.\n' +
    '"compatible_brands" lists brands named ONLY as compatibility/"works with" targets, never the product\'s ' +
    'own brand — for the example above that is ["Samsung"] (Samsung is a device this power bank charges, ' +
    'not who makes it).', 450, 9000).catch(() => ''));
  AI_Q_CACHE.set(q, attrs);
  if (AI_Q_CACHE.size > 500) AI_Q_CACHE.delete(AI_Q_CACHE.keys().next().value);
  return attrs;
}
function buildVariants(q, attrs) {
  const v = [q];
  if (attrs) {
    if (attrs.model_number && String(attrs.model_number).length >= 4) v.push(String(attrs.model_number));
    if (attrs.query_en && attrs.query_en.length > 3) v.push(String(attrs.query_en));
    if (attrs.query_ar && attrs.query_ar.length > 3) v.push(String(attrs.query_ar));
  }
  return [...new Set(v.map(x => x.trim()).filter(x => x.length >= 2))];
}
async function auditOffers(job) {
  if (!NVIDIA_KEY || !job.offers.length) return;
  const cand = bestPerDomain(job.offers).slice(0, 15);
  const list = cand.map((o, i) => `${i}: [${o.domain}] ${o.title} — ${o.price} EGP`).join('\n');
  const out = aiJson(await aiChat(
    'Query: "' + job.q.replace(/"/g, ' ') + '"\nOffers collected from Egyptian stores:\n' + list + '\n' +
    'For each offer judge strictly: is it the SAME product the query asks for (same model/size/variant)? ' +
    'Flag bundles, used/refurbished items, accessories. Reply ONLY a minified JSON array: ' +
    '[{"i":number,"match":boolean,"used":boolean,"bundle":boolean,"accessory":boolean}]', 900, 15000).catch(() => ''));
  if (!Array.isArray(out)) return;
  for (const v of out) {
    const o = cand[v.i];
    if (!o) continue;
    const verdict = { match: v.match !== false, used: !!v.used, bundle: !!v.bundle, accessory: !!v.accessory };
    for (const raw of job.offers) if (raw.url === o.url) raw.ai = verdict;
  }
}

/* ================= offer index (stale-while-revalidate) =================
   The engine never makes a customer wait on a scan it already did: fresh
   results (≤10 min) come straight from the index; usable-but-stale results
   (≤24 h) are served instantly while a background job re-scans; only a
   never-seen query waits — and then only for the LIVE wave (tier 1–2 +
   proven stores). Unproven tier 3–4 stores are swept in the background and
   merged in while the client polls. Price history rides along per offer. */
const INDEX_FILE = path.join(ROOT, 'data', 'price-index.json');
/* Catalog path: when site/data/catalog.db exists we answer from the crawled
   catalog and fall back to live fan-out only when it returns nothing. */
const CATALOG_FILE = path.join(ROOT, 'data', 'catalog.db');
let CATALOG = null;
function catalog() {
  if (CATALOG === null) CATALOG = existsSync(CATALOG_FILE) ? openCatalog(CATALOG_FILE) : false;
  return CATALOG;
}
/* live re-check of one offer: refetch its product page, but only through
   engine/verify.mjs's robots-gated, honest-UA, identity-checked fetch — see
   that module for why (M1 final review findings 2 & 4). Never fall back to
   fetchPage()/UA here: that Chrome-spoofed UA is reserved for the existing
   live store-search fan-out, not for this branch's new per-offer traffic. */
const verifyOffer = createVerifyOffer({ extractProducts: jsonLdProducts });
const FRESH_MS = 10 * 60e3, USABLE_MS = 24 * 3600e3, MAX_QUERIES = 400;
let INDEX = null;
async function loadIndex() {
  if (INDEX) return INDEX;
  try { INDEX = JSON.parse(await readFile(INDEX_FILE, 'utf8')); } catch { INDEX = { v: 1, queries: {} }; }
  return INDEX;
}
let idxSaveT = null;
function saveIndexSoon() {
  clearTimeout(idxSaveT);
  idxSaveT = setTimeout(() => { if (INDEX) writeFile(INDEX_FILE, JSON.stringify(INDEX)).catch(() => {}); }, 1500);
}
const qkey = q => queryTokens(q).sort().join(' ') || normAr(q);

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}
function classify(store, q) {
  const ql = q.toLowerCase();
  for (const [latin, names] of Object.entries(BRANDS))
    if (names.some(x => ql.includes(x)) && store.domain.includes(latin)) return 'official';
  return store.type || 'local';
}
function bestPerDomain(offers) {
  const best = {};
  for (const o of offers) if (o.price && (!best[o.domain] || o.price < best[o.domain].price)) best[o.domain] = o;
  return Object.values(best).sort((a, b) => a.price - b.price);
}

/* ---- search jobs: wave 1 (live) answers the customer, wave 2 (background)
   sweeps the unproven long tail, discovery hunts new stores — all merge into
   the same job; the client polls while `refreshing` is true ---- */
const JOBS = new Map();   // qkey → job
function startJob(q, qk, discover) {
  if (JOBS.has(qk)) return JOBS.get(qk);
  const job = {
    q, qk, t: Date.now(), offers: [], done: false, ai: null,
    stats: { scanned: 0, responded: 0, unreachable: [], discovered: [] },
  };
  JOBS.set(qk, job);
  job.wave1 = runJob(job, discover).catch(() => { finishJob(job); });
  return job;
}
async function runJob(job, discover) {
  const reg = await loadRegistry();
  job.ai = await understandQuery(job.q).catch(() => null);
  const variants = buildVariants(job.q, job.ai);
  const usable = reg.stores.filter(s => (!s.needsHeadless || headlessAvailable()) && !circuitOpen(s));
  const live = usable.filter(s => (s.t || 3) <= 2 || s.lastOk);
  const rest = usable.filter(s => !live.includes(s));
  job.stats.scanned = usable.length;

  const collect = w => {
    if (!w || w.status !== 'ok') {
      if (w && w.status === 'unreachable') job.stats.unreachable.push(w.store.domain);
      return;
    }
    job.stats.responded++;
    const at = Date.now();
    for (const it of w.items) {
      if (!pricedInEgp(it)) { job.stats.foreignCurrency = (job.stats.foreignCurrency || 0) + 1; continue; }
      job.offers.push({
        title: it.title.slice(0, 140), price: it.price, url: it.url,
        domain: w.store.domain, sname: w.store.name, snameEn: w.store.nameEn || w.store.name,
        stype: w.store.type || 'local', tier: w.store.t || 3, checkedAt: at,
      });
    }
  };

  const discP = discover ? discoveryWave(job, reg, collect) : Promise.resolve();
  await pool(live, 12, s => searchStore(s, job.q, variants, job.ai).then(collect));

  // wave 2 + discovery + AI audit continue after the response goes out
  job.bg = (async () => {
    await pool(rest, 6, s => searchStore(s, job.q, variants, job.ai).then(collect));
    await discP;
    // Tavily fallback fires only when the whole registry sweep came up thin —
    // few relevant offers from few stores. It reaches beyond the registry, so
    // it is the last resort, not a per-query default: a well-answered search
    // never triggers it and never pays its latency or quota.
    const relevantStores = new Set(job.offers.map(o => o.domain)).size;
    if (relevantStores < 3) await tavilyWave(job, reg, collect).catch(() => {});
    await auditOffers(job).catch(() => {});
  })().finally(() => finishJob(job));
}
async function discoveryWave(job, reg, collect) {
  const urls = await discoverUrls(job.q).catch(() => []);
  const known = [], unknown = [];
  for (const c of urls) {
    const s = reg.stores.find(x => c.domain === x.domain || c.domain.endsWith('.' + x.domain));
    if (s) known.push({ ...c, store: s }); else unknown.push(c);
  }
  // KNOWN stores first: a search-engine deep link often reaches a product page
  // the store's own search never surfaces (weak internal search, SPA grids) —
  // lift its JSON-LD directly and credit the store. This is exactly how a
  // human shopper finds the listing the storefront search hides.
  await pool(known.slice(0, 8), 4, k => withTimeout((async () => {
    try {
      const html = await fetchPage(k.url);
      const items = jsonLdProducts(html, k.store.domain).filter(it => it.price && isRelevant(it.title, job.q));
      if (items.length) collect({ store: k.store, status: 'ok', items: items.slice(0, 3) });
    } catch {}
  })(), 10000, null));
  const candidates = unknown.slice(0, 5);
  const waves = await pool(candidates, 3, c => withTimeout((async () => {
    let html;
    try { html = await fetchPage(c.url); } catch { return { status: 'unreachable', items: [] }; }
    /* A discovered domain has to prove it sells in Egyptian pounds before the
       engine will quote it. The TLD cannot decide this — btech.com and
       raneen.com are Egyptian, instantpot.com and walmart.com are not — and
       the currency check on the offer only catches pages that state one in
       JSON-LD, which the HTML-scrape path never does. So the page itself must
       carry an EGP marker somewhere; a genuine Egyptian storefront always
       prints one. Without it we neither quote the domain nor add it to the
       registry, where it would be searched on every future comparison. */
    if (!EGP_MARK.test(html)) {
      job.stats.nonEgyptian = (job.stats.nonEgyptian || 0) + 1;
      return { status: 'foreign', items: [] };
    }
    // 1) the search hit itself is usually a product page — lift its JSON-LD
    const items = jsonLdProducts(html, c.domain).filter(it => it.price && isRelevant(it.title, job.q));
    if (items.length) {
      const store = { domain: c.domain, name: c.domain.split('.')[0], type: 'local', t: 4,
        platform: 'auto', addedBy: 'discovery', lastOk: Date.now() };
      return { store, status: 'ok', items: items.slice(0, 6) };
    }
    // 2) otherwise probe the domain's platform and try its search endpoint
    return searchStore(await probeDomain(c.domain), job.q);
  })(), 10000, { status: 'timeout', items: [] }));
  for (const w of waves) {
    if (w && w.status === 'ok' && !reg.stores.some(s => s.domain === w.store.domain)) {
      reg.stores.push(w.store); job.stats.discovered.push(w.store.domain); collect(w);
    }
  }
  if (job.stats.discovered.length) saveRegistrySoon();
}

/* ---- Tavily discovery wave (URL discovery ONLY) ------------------------------
   Reaches stores the engine cannot: those that block their own search path but
   serve product pages (raneen, sharpegy), and stores absent from the registry.
   Tavily returns product-PAGE URLs; every price and identity below comes from
   OUR extractor and OUR relevance filter — never from Tavily's snippets, which
   are unreliable. Fails soft: no key or any error contributes nothing. Runs
   only when the cheaper paths have already come up short (see runTavilyFallback
   gate), so a normal answered query never pays its cost. */
async function tavilyWave(job, reg, collect) {
  if (!tavilyEnabled()) return;
  const found = await discoverProductUrls(job.q, { maxResults: 8, timeoutMs: 9000 }).catch(() => []);
  if (!found.length) return;
  job.stats.tavily = found.length;
  await pool(found, 4, ({ url, domain }) => withTimeout((async () => {
    let html;
    try { html = await fetchPage(url, 'text/html', 12000); } catch { return; }
    const p = extractProduct(html, url);
    if (!p || !p.price || !isRelevant(p.title, job.q, job.ai)) return;
    const known = reg.stores.find(s => domain === s.domain || domain.endsWith('.' + s.domain));
    const store = known || { domain, name: domain.split('.')[0], type: 'local', t: 4,
      platform: 'auto', addedBy: 'tavily', lastOk: Date.now() };
    if (!known) { reg.stores.push(store); job.stats.discovered.push(domain); saveRegistrySoon(); }
    collect({ store, status: 'ok', items: [{ title: p.title, price: p.price, url }] });
  })(), 14000, null));
}
function finishJob(job) {
  if (job.done) return;
  job.done = true;
  const prev = INDEX && INDEX.queries ? INDEX.queries[job.qk] : null;
  // a scan that came back empty must not clobber a previous good snapshot
  if (!job.offers.length && prev && prev.offers.length) { JOBS.delete(job.qk); return; }
  // merge price history from the previous index entry (same product URL)
  if (prev) {
    const old = new Map(prev.offers.map(o => [o.url, o]));
    for (const o of job.offers) {
      const p = old.get(o.url);
      if (!p) continue;
      o.hist = (p.hist || []).slice(-9);
      if (p.price !== o.price) o.hist.push({ p: p.price, t: p.checkedAt });
      if (!o.ai && p.ai) o.ai = p.ai;
    }
    // ACCUMULATE: deep-link discovery is nondeterministic per run — an offer a
    // previous scan captured must survive a scan that missed it (≤48h; its old
    // checkedAt stays visible so the customer sees exactly how fresh it is)
    const have = new Set(job.offers.map(o => o.url));
    for (const p of prev.offers)
      if (!have.has(p.url) && Date.now() - (p.checkedAt || 0) < 48 * 3600e3) job.offers.push(p);
  }
  if (INDEX) {
    const hits = (INDEX.queries[job.qk] && INDEX.queries[job.qk].hits) || 0;
    INDEX.queries[job.qk] = { q: job.q, t: Date.now(), offers: job.offers, stats: job.stats, ai: job.ai, hits };
    // canonical-product alias: a pinned model number maps every title variation
    // of the same unique product onto ONE index entry ("4T-C75FN6EX" and
    // "sharp 75 smart tv 4T-C75FN6EX" share offers)
    const mk = (job.ai && job.ai.model_number ? String(job.ai.model_number) : null) || modelToken(job.q);
    if (mk && qkey(mk) !== job.qk) { INDEX.alias = INDEX.alias || {}; INDEX.alias[qkey(mk)] = job.qk; }
    const keys = Object.keys(INDEX.queries);
    if (keys.length > MAX_QUERIES) {
      keys.sort((a, b) => INDEX.queries[a].t - INDEX.queries[b].t)
        .slice(0, keys.length - MAX_QUERIES).forEach(k => delete INDEX.queries[k]);
    }
    saveIndexSoon();
  }
  JOBS.delete(job.qk);
}

/* ---- deterministic ranking: the model never decides what is cheapest ---- */
const USED_RE = /مستعمل|مستخدم|كسر\s*زيرو|refurb|used\b|open\s*box|اوبن\s*بوكس/i;
/* rule-based model-number detection (AI-free): a 7+ char letters+digits token
   ("4T-C75FN6EX", "AW-J800AUPEG") pins the exact product — pure spec tokens
   like "128gb"/"75inch" are not models */
function modelToken(q) {
  for (const w of String(q).toLowerCase().split(/\s+/)) {
    const t = w.replace(/[^a-z0-9-]/g, '');
    if (t.length >= 7 && /\d/.test(t) && /[a-z]/.test(t) &&
      !/^\d+(gb|tb|kg|ml|mm|cm|hz|w|k|l|inch|inches)$/.test(t)) return t;
  }
  return null;
}
function offerFlags(o, q, attrs) {
  const f = [];
  const wantsUsed = USED_RE.test(q) || !!(attrs && attrs.wants_used);
  if (!wantsUsed && (USED_RE.test(o.title) || (o.ai && o.ai.used))) f.push('used');
  if (o.ai && o.ai.bundle) f.push('bundle');
  if (o.ai && (o.ai.accessory || o.ai.match === false)) f.push('mismatch');
  // exact-model rule: if the query (or AI) pinned a model number, offers
  // lacking it stay visible but are never crowned
  const model = (attrs && attrs.model_number ? String(attrs.model_number) : null) || modelToken(q);
  if (model && model.length >= 5) {
    const squash = s => normAr(s).replace(/[^a-z0-9؀-ۿ]/g, '');
    if (!squash(o.title).includes(squash(model))) f.push('variant');
  }
  return f;
}
function buildResponse(q, offers, stats, ai, min, max, lang, refreshing, src, age) {
  const filtered = offers.filter(o => o.price && (!min || o.price >= min) && (!max || o.price <= max));
  const results = bestPerDomain(filtered).map(o => {
    const flags = offerFlags(o, q, ai);
    return {
      store: lang === 'en' ? (o.snameEn || o.sname) : o.sname, domain: o.domain,
      type: classify({ domain: o.domain, type: o.stype }, q),
      title: o.title, price: o.price, effectivePrice: o.price, currency: 'EGP', url: o.url,
      checkedAt: o.checkedAt, flags, tier: o.tier || 3,
      prevPrice: o.hist && o.hist.length ? o.hist[o.hist.length - 1].p : null,
    };
  });
  // top-5: exact, new, unflagged offers only — flagged ones stay visible but never crowned
  let rank = 0;
  for (const r of results) if (!r.flags.length && rank < 5) r.rank = ++rank;
  const cheapest = results.find(r => r.rank === 1) || results[0] || null;
  const sadko = results.find(r => r.domain === 'sadko-group.com');
  const concierge = cheapest ? {
    cheapestStore: cheapest.store, cheapestPrice: cheapest.price,
    sadkoHasIt: !!sadko, sadkoPrice: sadko ? sadko.price : null,
    pitch: 'validation+shipping+maintenance', hotline: '19140',
  } : null;
  return {
    mode: 'engine', query: q, results, cheapest, concierge, refreshing: !!refreshing,
    stats: { ...stats, headless: headlessAvailable(), ai: !!NVIDIA_KEY, src: src || 'live', ageMs: age || 0 },
    links: storeLinks(q, lang),
  };
}

/* Reads the interpretation-bar overrides out of the query string:
     cat=<category>          confirms/replaces the detected category
     u_<unit>=<value>        confirms/replaces one parsed unit (e.g. u_kg=7)
     s_<spec>=<value>        confirms/replaces one parsed spec (e.g. s_smart=true)
   An explicitly EMPTY param (u_kg=) means that attribute was removed by the
   shopper — it still marks the whole field (units/specs) as "present" in the
   override so rankOffers treats it as a hard filter, it just omits that one
   key, which is exactly how a removed chip widens the result set. */
function parseOverride(sp) {
  const override = {};
  if (sp.has('cat')) override.category = sp.get('cat') || null;
  let units = null, specs = null;
  for (const [k, v] of sp) {
    if (k.startsWith('u_')) {
      units = units || {};
      if (v !== '') units[k.slice(2)] = /^-?\d+(\.\d+)?$/.test(v) ? parseFloat(v) : v;
    } else if (k.startsWith('s_')) {
      specs = specs || {};
      if (v !== '') specs[k.slice(2)] = v === 'true' ? true : v === 'false' ? false : v;
    }
  }
  if (units) override.units = units;
  if (specs) override.specs = specs;
  return override;
}

/* Rows from the live fan-out, for a query the catalog has already answered.

   Never awaits the sweep: it joins a running job or starts one and returns
   whatever has landed so far (plus anything the saved index still holds), so
   the catalog answer is not delayed by a store that takes 32s. The caller
   reports `refreshing` and the client polls back for the rest.

   Shaped by buildResponse so live rows arrive in exactly the response shape
   the catalog rows already use — bestPerDomain applied, offerFlags computed,
   min/max honoured, store name localised — rather than being mapped a second,
   subtly different way here. */
async function liveSupplement(q, discover, min, max, lang) {
  try {
    await loadIndex(); await loadRegistry();
    const qk = qkey(q);
    const idx = INDEX.queries[qk] || INDEX.queries[(INDEX.alias || {})[qk]];
    let job = JOBS.get(qk);
    if (!job && !(idx && Date.now() - idx.t < FRESH_MS)) job = startJob(q, qk, discover);
    const offers = job && job.offers.length ? job.offers : (idx ? idx.offers : []);
    const rows = buildResponse(q, offers, {}, job ? job.ai : null,
      min, max, lang, false, 'live', 0).results;
    return { rows, refreshing: !!(job && !job.done) };
  } catch {
    return { rows: [], refreshing: false };   // the catalog answer still stands
  }
}

/* The shopper-facing name of a store, in their language.

   The catalog stores a domain and nothing else, so the catalog path used to
   label its rows with the bare domain ("egypt.sharafdg.com"). That was merely
   ugly while those rows sat alone; now that live rows — which buildResponse
   labels properly — are merged into the same list, an unresolved row reads as
   a different, less trustworthy kind of result sitting next to a real one.
   Falls back to the domain for a store the registry has never seen. */
function storeLabel(domain, lang) {
  const s = (REGISTRY?.stores || []).find(x => x.domain === domain);
  if (!s) return domain;
  return (lang === 'en' ? (s.nameEn || s.name) : s.name) || domain;
}

async function compare(q, min, max, discover, lang, override) {
  const cat = catalog();
  if (cat) {
    const r = await rankOffers(cat, q, { verify: verifyOffer, verifyTop: 10, override });
    // Only answer from the catalog when it produced something genuinely
    // useful: a real identity match (r.confident — at least one exact/strong
    // crowned result) or a legitimate category browse (r.browse). ANY other
    // non-empty result set is just weak/noise matches (e.g. "Arion 43-Inch
    // Full HD Smart" matching a screen protector and a printer on shared
    // words like "Full"/"Smart"/"HD") and must fall through to the live
    // fan-out below, exactly as when the catalog is empty (CRITICAL 1,
    // garbage-match review).
    if (r.results.length && (r.browse || r.confident)) {
      const filtered = r.results.filter(x => (!min || x.price >= min) && (!max || x.price <= max));
      await loadRegistry();          // cached; needed for storeLabel below
      const results = filtered.map(x => ({
        store: storeLabel(x.domain, lang), domain: x.domain, type: 'local', title: x.title,
        price: x.price, effectivePrice: x.price, currency: x.currency, url: x.url,
        checkedAt: x.checkedAt, flags: x.confidence === 'weak' ? ['variant'] : [],
        rank: x.rank, verified: x.verified,
      }));
      /* The catalog is a partial mirror — see mergeLiveRows in engine/serve.mjs.
         It can identify the product but it cannot price the whole market, so its
         answer ships immediately (it is the fast path, and that is the point)
         while the live fan-out runs in the background for the stores it cannot
         cover. `refreshing` makes assets/js/compare.js poll every 6s and re-render,
         so Amazon/Carrefour prices appear a few seconds later without the shopper
         waiting on a 32s headless sweep up front.

         Browse listings are deliberately excluded: a bare category browse is not a
         question about one product, and sweeping every store for it would spend a
         full live fan-out per category page for no identity to merge on. Note the
         browse branch of rankOffers reports `confident: true` while crowning
         nothing — there, "confident" means "this browse is a real answer", not
         "this is the product" — so the gate has to exclude `browse` explicitly
         rather than lean on `confident` alone. */
      let merged = results, refreshing = false;
      if (r.confident && !r.browse) {
        const sup = await liveSupplement(q, discover, min, max, lang);
        // r.interpretation is the `want` rankOffers matched the catalog against
        // (parsed identity + any shopper override), so the live rows are held to
        // the same reading of the query the catalog rows were.
        merged = mergeLiveRows(results, sup.rows, q, r.interpretation);
        refreshing = sup.refreshing;
      }
      // derive cheapest from the MERGED and price-FILTERED rows: rankOffers'
      // own `cheapest` carries `domain` but not `store`, predates the min/max
      // filter, and now also predates the live merge — so using it directly
      // would render an undefined store name, could crown a row the shopper's
      // price filter excluded, and would miss a cheaper live store entirely
      const cheapest = merged.find(x => x.rank === 1) || null;
      const sadko = merged.find(x => x.domain === 'sadko-group.com');
      return {
        mode: 'catalog', query: q,
        results: merged,
        cheapest,
        concierge: cheapest ? {
          cheapestStore: cheapest.store, cheapestPrice: cheapest.price,
          sadkoHasIt: !!sadko, sadkoPrice: sadko ? sadko.price : null,
          pitch: 'validation+shipping+maintenance', hotline: '19140',
        } : null,
        refreshing,
        stats: { ...r.stats, src: 'catalog', headless: headlessAvailable(), ai: !!NVIDIA_KEY },
        links: storeLinks(q, lang),
        interpretation: r.interpretation,
      };
    }
  }

  await loadIndex(); await loadRegistry();
  const qk = qkey(q);
  let job = JOBS.get(qk);
  const idx = INDEX.queries[qk] || INDEX.queries[(INDEX.alias || {})[qk]];
  if (idx) idx.hits = (idx.hits || 0) + 1;
  if (job) {      // a scan is already running — return the current snapshot
    const offers = job.offers.length ? job.offers : (idx ? idx.offers : []);
    return buildResponse(q, offers, job.stats, job.ai, min, max, lang, !job.done, 'live', 0);
  }
  if (idx && Date.now() - idx.t < FRESH_MS)
    return buildResponse(q, idx.offers, idx.stats, idx.ai, min, max, lang, false, 'index', Date.now() - idx.t);
  job = startJob(q, qk, discover);
  if (idx && Date.now() - idx.t < USABLE_MS)   // stale-while-revalidate: instant answer
    return buildResponse(q, idx.offers, idx.stats, idx.ai, min, max, lang, true, 'index', Date.now() - idx.t);
  await job.wave1;                              // first-ever query: wait for the live wave only
  return buildResponse(q, job.offers, job.stats, job.ai, min, max, lang, !job.done, 'live', 0);
}

/* ---- periodic refresher: every 15 min, re-scan the most-searched entries
   that have gone stale (>3h), most popular first — the index converges into a
   continuously warm directory of the market's cheapest offers, and customers
   almost always hit the instant path. One query per tick, never stacking on
   top of live customer scans. ---- */
const REFRESH_AFTER = 3 * 3600e3;
if (!ON_VERCEL) setInterval(async () => {
  try {
    await loadIndex();
    if (JOBS.size) return;                      // customer scans have priority
    const due = Object.entries(INDEX.queries)
      .filter(([, e]) => Date.now() - e.t > REFRESH_AFTER)
      .sort((a, b) => (b[1].hits || 0) - (a[1].hits || 0) || a[1].t - b[1].t)[0];
    if (due) {
      console.log('index refresh:', due[1].q);
      startJob(due[1].q, due[0], false);
    }
  } catch {}
}, 15 * 60e3).unref();
function storeLinks(q, lang) {
  const e = encodeURIComponent(q);
  const en = lang === 'en';
  const L = (ar, enName) => en ? enName : ar;
  return [
    { store: L('أمازون مصر', 'Amazon Egypt'), url: `https://www.amazon.eg/s?k=${e}&language=${en ? 'en_AE' : 'ar_AE'}` },
    { store: L('نون', 'noon'), url: `https://www.noon.com/egypt-${en ? 'en' : 'ar'}/search/?q=${e}` },
    { store: L('بى تك', 'B.TECH'), url: `https://btech.com/${en ? 'en' : 'ar'}/catalogsearch/result/?q=${e}` },
    { store: L('2B مصر', '2B Egypt'), url: `https://2b.com.eg/${en ? 'en' : 'ar'}/catalogsearch/result/?q=${e}` },
    { store: L('جوميا', 'Jumia'), url: `https://www.jumia.com.eg/${en ? '' : 'ar/'}catalog/?q=${e}` },
    { store: L('كارفور مصر', 'Carrefour Egypt'), url: `https://www.carrefouregypt.com/mafegy/${en ? 'en' : 'ar'}/v4/search?keyword=${e}` },
    { store: L('جوجل شوبينج', 'Google Shopping'), url: `https://www.google.com/search?tbm=shop&hl=${en ? 'en' : 'ar'}&gl=eg&q=${e}` },
  ];
}

/* ================= accounts, sign-in and orders ================= */
/* Real server-side auth (scrypt + HttpOnly session cookies) lives in
   engine/accounts.mjs. Everything here is transport: cookies, bodies, and
   turning module errors into messages a customer can act on.

   PAYMENT: this site accepts OFFLINE methods only. No card number, CVV or
   expiry is ever requested, transmitted or stored anywhere in this codebase.
   Taking card payments requires a PCI-compliant gateway (in Egypt typically
   Paymob or Fawry) redirecting to the provider's own hosted page — that
   integration does not exist yet, so offering a card form here would be
   collecting payment details under false pretences. */
const PAYMENT_METHODS = ['cod', 'bank', 'showroom'];

/* The methods actually on offer. Ecwid's store carries ten — cash on delivery
   plus nine Egyptian instalment and payment services — all of them "manual"
   methods, so no card data is handled and PCI scope is unaffected. With Ecwid
   off this returns exactly the three the site has always offered.

   Two of the ten are restricted to one manufacturer's products, and Ecwid
   cannot enforce that; engine/ecwid-payments.mjs detects it from the label so
   checkout can say so at the point of choice. */
async function activePaymentMethods() {
  const store = ecwidStore();
  if (store && ecwidSource().activeSource() === 'ecwid') {
    try {
      const live = toStorefrontMethods(await store.allPaymentMethods());
      if (live.length) return live;
    } catch (e) { /* fall through to the built-in three */ }
  }
  return FALLBACK_METHODS;
}

/* ---- Ecwid ---------------------------------------------------------------
   The flag gates everything. `enabled` additionally requires a token: with the
   flag on but no token the server still boots and serves the seed catalogue,
   and the admin panel says "not connected" — an integration must never take
   the site down. */
/* Product fields Ecwid owns once it is the catalogue source. The owner edits
   these in Ecwid, not here, so there is exactly one writer per field and a
   local override can never silently mask a future Ecwid price change.

   `badge` is deliberately absent. Ecwid does have a ribbon field, but this
   store sets none on any of its 1,453 products, so badge is the one product
   field the local overlay still usefully owns. */
const ECWID_OWNED_FIELDS = ['title', 'price', 'image', 'description', 'categoryId', 'url', 'brand'];

const ECWID_ON = process.env.SADKO_ECWID === '1';
/* The test store is the default for local work only. Hosted, a missing id
   leaves the API unconfigured (nothing is read or sent) instead of quietly
   sending real orders to the test store. */
const ECWID_STORE_ID = process.env.SADKO_ECWID_STORE_ID || (process.env.VERCEL ? '' : '142682751');
const ECWID_TOKEN = process.env.SADKO_ECWID_TOKEN || '';
/* One Ecwid category per advertisement slot — SADKO_ECWID_ADS_HERO / _WIDE /
   _SQUARE, each a category id. Everything in a folder becomes an ad of that
   slot, so staff drop the artwork in the right folder instead of typing a
   magic SKU. Unset folders fall back to the banner- SKU convention. See
   engine/ecwid-ads.mjs for why the folders are addressed by ID and not by
   name (a disabled Ecwid category has no readable name). */
const ECWID_AD_FOLDERS = adFoldersFromEnv(process.env);
/* What the environment alone says, so the portal knows which folders it may set up. */
const ENV_AD_FOLDERS = adFoldersFromEnv(process.env);

/* How often the mirror asks Ecwid what changed.

   60 seconds by default, because the point of this integration is that staff
   edit Ecwid and the site follows — at the previous 15 minutes an owner who
   uploaded a banner and refreshed saw nothing and reasonably concluded it was
   broken.

   The cost is small: the products call is incremental (updatedFrom), so it
   almost always returns nothing, plus one call per configured ad folder.
   Tunable without a developer; floored at 15s so a typo cannot hammer the
   API, and a value of 0 disables polling for anyone running purely on
   webhooks. */
const ECWID_POLL_MS = (() => {
  const raw = process.env.SADKO_ECWID_POLL_SECONDS;
  if (raw == null || String(raw).trim() === '') return 60_000;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 0) return 60_000;
  return n === 0 ? 0 : Math.max(15, n) * 1000;
})();
const ECWID_BANNER_CATEGORY = process.env.SADKO_ECWID_BANNER_CATEGORY || null;
let ECWID_STORE = null, ECWID_API = null, ECWID_SYNC = null, ECWID_SOURCE = null;

/* The stores open asynchronously (they may live in Turso), so ready() opens
   all four once, before the first request is handled, and the accessors below
   simply hand back what it opened. A store that fails to open is recorded as
   false and the site carries on without it, exactly as before. */
let READY = null;
/* Why a store failed to open, for the operator only (see /healthz). */
const STORE_ERRORS = {};
export function ready({ fresh = true } = {}) {
  if (!READY) READY = (async () => {
    const open = async (label, fn) => {
      try { return await fn(); }
      catch (e) {
        console.error('[' + label + '] unavailable:', e && e.message);
        STORE_ERRORS[label] = String((e && (e.code || e.message)) || e).slice(0, 300);
        return false;
      }
    };
    [ECWID_STORE, ACCOUNTS, CATALOG_ADMIN, ANALYTICS, ADMIN_AUTH, ADMIN_TICKETS] = await Promise.all([
      ECWID_ON ? open('ecwid', () => openEcwidStore(path.join(ROOT, 'data', 'ecwid.db'), { storeId: ECWID_STORE_ID })) : false,
      open('accounts', () => openAccounts(path.join(ROOT, 'data', 'accounts.json'))),
      open('catalog-admin', () => openCatalogAdmin(path.join(ROOT, 'data', 'catalog-admin.db'))),
      open('analytics', () => openAnalytics(path.join(ROOT, 'data', 'analytics.db'))),
      /* Page behaviour and heat maps: their own tables in the analytics file. */
      /* Needs SADKO_ADMIN_SECRET; without it the control room stays shut
         (and /healthz names why) while the shop runs normally. */
      open('admin-auth', () => openAdminAuth(path.join(ROOT, 'data', 'admin-auth.db'))),
      /* Admins' requests to the developer (the owner): docs/superpowers/specs/2026-11-24-admin-tickets-design.md */
      open('admin-tickets', () => openAdminTickets(path.join(ROOT, 'data', 'admin-tickets.db'))),
    ]);
    CARE = (await open('order-care', () => openOrderCare(path.join(ROOT, 'data', 'order-care.db')))) || false;
    if (ANALYTICS) BEHAVIOUR = await open('behaviour', () => openBehaviour(ANALYTICS.raw));
    if (ANALYTICS) ALERTS = await open('alerts', () => openAlerts(ANALYTICS.raw));
    if (ANALYTICS) REPORTS = await open('reports', () => openReportArchive(ANALYTICS.raw));
    /* Ad folders set up from the admin portal (the env still wins). */
    await loadAdFolderSettings();
  })();
  /* Ecwid's own messages do not wait for the product list to be read again:
     in a burst they queued behind it and timed out (found 2026-12-24). */
  if (!fresh) return READY;
  return READY.then(() => ecwidSource().refresh && ecwidSource().refresh());
}

function ecwidStore() {
  if (!ECWID_ON) return null;
  return ECWID_STORE || null;
}
function ecwidApi() {
  if (!ECWID_ON) return null;
  if (ECWID_API === null)
    ECWID_API = openEcwidApi({ storeId: ECWID_STORE_ID, token: ECWID_TOKEN });
  return ECWID_API;
}
function ecwidSync() {
  const store = ecwidStore(), api = ecwidApi();
  if (!store || !api || !api.configured) return null;
  if (ECWID_SYNC === null) ECWID_SYNC = createEcwidSync({ adFolders: ECWID_AD_FOLDERS, api, store });
  return ECWID_SYNC;
}
/* Always returns a source, even with the flag off — it is what decides to
   serve the seed, so every catalogue read can go through one path. */
function ecwidSource() {
  if (ECWID_SOURCE === null) {
    const store = ecwidStore();
    ECWID_SOURCE = createEcwidSource({
      /* A getter, not a value: every sync rebuilds this map, and a value
         captured here would pin the storefront to whatever the ad folders
         held at boot — the same stale-value trap that once made
         activeSource() serve July's catalogue. */
      adSlotMap: () => { try { return ecwidSync().adFolderState(ecwidSource().storedAdFolders()).map; } catch (e) { return {}; } },
      store: store || {
        catalogMeta: async () => ({ version: 0, lastSync: null, lastError: null, paymentMethods: 0, shippingMethods: 0 }),
        allProducts: async () => [],
        allCategories: async () => [],
        getState: async () => null,
      },
      seedLoader: seedCatalog,
      enabled: ECWID_ON && !!ECWID_TOKEN,
      bannerCategoryId: ECWID_BANNER_CATEGORY,
    });
  }
  return ECWID_SOURCE;
}

let ACCOUNTS = null;
function accounts() { return ACCOUNTS || false; }

const SESSION_COOKIE = 'sadko_session';

/* ---- admin (the owner's control room) ------------------------------------
   Admins have their OWN accounts (engine/admin-auth.mjs): invited by email,
   a temporary password, a forced reset, then an authenticator app. A customer
   account can no longer be an admin, so a stolen customer password is not a
   stolen control room. The old ADMIN_EMAILS list is gone on purpose. */
const ADMIN_COOKIE = 'sadko_admin';
let ADMIN_AUTH = null;
let ADMIN_TICKETS = null;
function adminTickets() { return ADMIN_TICKETS || false; }
function adminAuth() { return ADMIN_AUTH || false; }
function setAdminCookie(res, req, token, stage) {
  const bits = [`${ADMIN_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict',
                `Max-Age=${stage === 'full' ? 8 * 3600 : 15 * 60}`];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}
function clearAdminCookie(res, req) {
  const bits = [`${ADMIN_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}
/* The signed-in admin, at any stage, or null. */
async function adminSession(req) {
  const a = adminAuth();
  if (!a) return null;
  try { return await a.session(readCookie(req, ADMIN_COOKIE)); } catch (e) { return null; }
}
/* The CLI's bearer secret, compared in constant time. */
function bearerIsAdminSecret(req) {
  const want = String(process.env.SADKO_ADMIN_SECRET || '');
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (want.length < 24 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

let CATALOG_ADMIN = null;
function catalogAdmin() { return CATALOG_ADMIN || false; }

/* Site settings the admin portal edits, with their defaults. Three keys in
   the catalog-admin settings table; anything malformed reads as the default. */
const SITE_DEFAULTS = { hotline: '19140', announcement: { on: false, ar: '', en: '' }, maintenance: { on: false, ar: '', en: '' } };
async function siteConfig() {
  let s = {};
  try { const c = catalogAdmin(); s = c ? await c.settings() : {}; } catch (e) { s = {}; }
  const note = v => (v && typeof v === 'object')
    ? { on: !!v.on, ar: String(v.ar || '').slice(0, 300), en: String(v.en || '').slice(0, 300) }
    : { on: false, ar: '', en: '' };
  const hot = String(s['site.hotline'] || '').replace(/[^0-9+]/g, '').slice(0, 20);
  return { hotline: hot || SITE_DEFAULTS.hotline, announcement: note(s['site.announcement']), maintenance: note(s['site.maintenance']) };
}

/* What the admin portal edits (site settings, scenes, guides, finder): the
   browser always revalidates, so a change is never held in a visitor's
   cache; only Vercel's CDN keeps a copy, for a minute. A stale-while-
   revalidate in the ordinary header applied to browsers too, and kept a
   switched-off announcement on screen for five minutes. */
function setEditableCache(res) {
  res.setHeader('cache-control', 'no-cache');
  res.setHeader('vercel-cdn-cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
}

/* The public catalogue feeds (products, categories, collections, promos).
   They used to be `no-cache` with no CDN copy at all, so every shop visit
   that landed on a fresh serverless instance waited for that instance to
   build the whole catalogue from the database: measured 8.5 s on the live
   site before the first product card could draw, on all four feeds at once.
   Now Vercel's CDN answers from its copy and refreshes it in the background
   (stale-while-revalidate), so a visitor never waits on a cold instance. A
   price or stock change still reaches the page within ~30 s. The browser may
   reuse its copy for 30 s, which spares a second 250 KB download when a
   shopper goes shop -> product -> back. Nothing here is per-visitor.

   The CDN keeps its copy for a day (2026-12-16). At ten minutes, anyone who
   opened the shop after a quiet spell waited about 5 s for the catalogue to
   be rebuilt. What keeps a day-old copy from showing an old price is the tag:
   catalogueChanged() deletes the copies as soon as a change reaches us. */
const CATALOG_TAG = 'catalogue';
function setCatalogCache(res) {
  res.setHeader('cache-control', 'public, max-age=30');
  res.setHeader('vercel-cdn-cache-control', 'public, s-maxage=30, stale-while-revalidate=86400');
  res.setHeader('vercel-cache-tag', CATALOG_TAG);
}

/* The catalogue changed (an Ecwid webhook, an admin edit, the daily sync):
   drop this instance's copy and the CDN's, so the next visitor gets the new
   one. Not called by the routine poll, which usually finds nothing new. Off
   Vercel there is no CDN and the delete does nothing. A failed delete only
   means the copy is refreshed by the next visit instead. */
/* Product messages from Ecwid wait in line (engine/product-queue.mjs). */
let PRODUCT_QUEUE = null;
function productQueue() {
  if (!PRODUCT_QUEUE) PRODUCT_QUEUE = createProductQueue({
    apply: ev => ecwidSync().applyProductEvent(ev),
    folders: () => (Object.keys(ECWID_AD_FOLDERS).length ? ecwidSync().syncAdFolders() : null),
    changed: () => catalogueChanged(),
    onError: e => console.error('[ecwid] webhook product:', e && e.message),
  });
  return PRODUCT_QUEUE;
}

function catalogueChanged() {
  ecwidSource().invalidate();
  if (!ON_VERCEL) return;
  bg(Promise.resolve().then(() => dangerouslyDeleteByTag(CATALOG_TAG))
    .catch(e => console.error('[cdn] catalogue purge:', (e && e.message) || e)));
}

/* What the shop's front page draws from (/data/products.json?lite=1): the
   card teaser instead of the whole description, and no gallery or old store
   address. 60 KB on the wire instead of 160, so a slow phone sees products
   seconds sooner; shop.js fetches the full list once they are on screen. */
const LITE_DESC = 200;                     // storefront.js card() shows 120, after trimming
function liteShape(p) {
  const { url, images, description, ...rest } = p;
  return { ...rest, description: String(description || '').slice(0, LITE_DESC) };
}

/* An ADMIN_CONTENT file as the site should serve it: the owner's saved edit
   if there is one, otherwise the file shipped with the site. */
async function contentText(name) {
  const cadm = catalogAdmin();
  let saved = null;
  try { saved = cadm ? await cadm.getContent(name) : null; } catch (e) { saved = null; }
  if (saved != null) return saved;
  try { return await readFile(path.join(ROOT, 'data', ADMIN_CONTENT[name].file), 'utf8'); }
  catch (e) { return '{}'; }
}

let ANALYTICS = null;
function analytics() { return ANALYTICS || false; }
let BEHAVIOUR = false, ALERTS = false, REPORTS = false, CARE = false;
const GOOGLE = googleInsights(process.env);

/* The STATIC seed catalogue: the July scrape, cached in memory and re-read only
   when the file's mtime changes. Once Ecwid is on and mirrored this is only a
   cold-start and outage fallback — see engine/ecwid-source.mjs for the
   precedence rules. */
let _baseCat = { mtime: 0, list: null };
async function seedCatalog() {
  const file = path.join(ROOT, 'data', 'products.json');
  try {
    const m = statSync(file).mtimeMs;
    if (_baseCat.list && _baseCat.mtime === m) return _baseCat.list;
    const doc = JSON.parse(await readFile(file, 'utf8'));
    _baseCat = { mtime: m, list: Array.isArray(doc.products) ? doc.products : [] };
  } catch (e) { if (!_baseCat.list) _baseCat.list = []; }
  return _baseCat.list;
}

/* The catalogue the storefront builds on: the Ecwid mirror when it has rows,
   otherwise the seed. One call site, so nothing can read the wrong source. */
async function baseCatalog() { return ecwidSource().catalogBase(); }
/* The storefront catalogue as customers see it. This used to fold a site-only
   overlay (edited prices, hidden products, hand-added items) over the base;
   that duplicated what Ecwid holds, so the admin portal now edits Ecwid and
   the catalogue is served exactly as Ecwid has it. Old overlay rows are
   listed for the owner to discard (GET /api/admin/leftovers). */
async function mergedCatalogAll() { return baseCatalog(); }

/* ---- production hardening -------------------------------------------------
   Small, dependency-free versions of the things a public server needs. */

// Sent on every response. CSP is deliberately explicit about the few external
// origins this site really uses (Google Fonts, the CDN the catalogue images sit
// on, and the Google sign-in SDK) so anything else injected into a page cannot
// phone home.
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'content-security-policy': [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    // inline handlers/styles are used throughout the static pages
    // googletagmanager: GA4's gtag.js; clarity.ms: Microsoft Clarity (both load
    // only when their id is set, see /api/tags and assets/js/tags.js)
    "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com https://www.googletagmanager.com https://www.clarity.ms https://*.clarity.ms",
    // gsi/style: the Google sign-in button's own stylesheet
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    // the scroll-world home page fetches each scene clip same-origin, wraps it in
    // a blob: URL and scrubs it as <video> — allow self + blob: media, or the
    // camera flight is blocked and every scene falls back to its still.
    "media-src 'self' blob:",
    "connect-src 'self' https://accounts.google.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://*.clarity.ms https://c.bing.com",
    // 'self': the admin portal frames a site page under its heat map
    "frame-src 'self' https://accounts.google.com",
  ].join('; '),
};
function applySecurityHeaders(res, secure) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  // Only meaningful over TLS, and harmful if set while still on plain http.
  if (secure) res.setHeader('strict-transport-security', 'max-age=15552000; includeSubDomains');
}

/* Cross-site request forgery: SameSite=Lax already blocks the classic form
   post, and a JSON content-type forces a CORS preflight. This is the belt to
   that braces — a state-changing request must come from our own origin. */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;                       // curl / same-origin fetch without Origin
  try {
    const o = new URL(origin);
    const host = String(req.headers.host || '');
    return o.host === host;
  } catch { return false; }
}

/* A crude per-IP request budget, so one client cannot drown the box. */
const RATE = { windowMs: 60000, max: 240, hits: new Map() };
function rateLimited(ip) {
  const now = Date.now();
  const rec = RATE.hits.get(ip);
  if (!rec || now - rec.at > RATE.windowMs) { RATE.hits.set(ip, { at: now, n: 1 }); return false; }
  rec.n++;
  return rec.n > RATE.max;
}
setInterval(() => {
  const cutoff = Date.now() - RATE.windowMs;
  for (const [k, v] of RATE.hits) if (v.at < cutoff) RATE.hits.delete(k);
}, RATE.windowMs).unref?.();

const clientIp = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  || req.socket.remoteAddress || '';
function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function isSecure(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}
function setSessionCookie(res, req, raw, expires) {
  const bits = [`${SESSION_COOKIE}=${encodeURIComponent(raw)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax',
                `Expires=${new Date(expires).toUTCString()}`];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}
function clearSessionCookie(res, req) {
  const bits = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}
async function currentUser(req) {
  const db = accounts();
  if (!db) return null;
  try { return await db.userForToken(readCookie(req, SESSION_COOKIE)); } catch { return null; }
}
async function readJson(req, limit = 40000) {
  let body = '';
  for await (const c of req) { body += c; if (body.length > limit) throw new Error('too-large'); }
  try { return JSON.parse(body || '{}'); } catch { throw new Error('bad-json'); }
}
/* Error codes -> bilingual, non-leaky messages. */
const AUTH_MSG = {
  'bad-email':      ['اكتب بريداً إلكترونياً صحيحاً.', 'Enter a valid email address.'],
  'password-short': ['يجب أن تتكون كلمة السر من ٨ أحرف على الأقل.', 'Password must be at least 8 characters.'],
  'password-weak':  ['يجب أن تحتوى كلمة السر على حروف وأرقام.', 'Password must contain both letters and numbers.'],
  'bad-name':       ['اكتب اسمك.', 'Please enter your name.'],
  'bad-phone':      ['رقم الهاتف غير صحيح.', 'That mobile number does not look right.'],
  'bad-phone2':     ['رقم الهاتف الإضافى غير صحيح. صحّحه أو اتركه فارغاً.', 'The second mobile number does not look right. Correct it or leave it empty.'],
  'email-taken':    ['هذا البريد الإلكترونى مسجَّل من قبل. سجّل دخولك.', 'That email is already registered. Sign in instead.'],
  'bad-credentials':['البريد الإلكترونى أو كلمة المرور غير صحيحة.', 'Wrong email or password.'],
  'too-many':       ['محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.', 'Too many attempts. Please wait a few minutes and try again.'],
  'empty-cart':     ['السلة فارغة.', 'Your cart is empty.'],
  'too-many-items': ['عدد الأصناف كبير جداً.', 'Too many items in one order.'],
  'no-user':        ['يجب تسجيل الدخول أولاً.', 'Please sign in first.'],
  'no-home':        ['هذا المكان غير موجود.', 'That place was not found.'],
  'too-many-homes': ['وصلت إلى الحد الأقصى من الأماكن.', 'You have reached the maximum number of places.'],
  'no-password':    ['هذا الحساب يسجّل الدخول عبر جوجل، ولا توجد كلمة مرور لتغييرها.', 'This account signs in with a provider. There is no password to change.'],
  'bad-identity':   ['بيانات الدخول ناقصة.', 'Incomplete sign-in details.'],
  'bad-json':       ['طلب غير صالح.', 'Malformed request.'],
  'too-large':      ['حجم الطلب كبير جداً.', 'Request too large.'],
  'unavailable':    ['خدمة الحسابات غير متاحة فى هذه النسخة.', 'Accounts are not available on this deployment.'],
};
const authErr = (code, lang) => ({ error: code, message: (AUTH_MSG[code] || AUTH_MSG['bad-json'])[lang === 'en' ? 1 : 0] });

/* ================= http ================= */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4',
  '.woff2': 'font/woff2' };

/* diagnostics harness hook: importing this module with SADKO_NO_SERVE=1 gives a
   test script the adapters without binding the port */
export { ADAPTERS, searchStore, loadRegistry, isRelevant, fetchPage, jsonLdProducts, htmlHarvest, understandQuery, extractPrices };

/* How the push worker finds an order and its customer. In one place so the
   timer, the immediate push and the admin retry all load identically. */
/* Ecwid's copy of one customer's orders, cached briefly.

   SADKO sells by phone and in showrooms, and staff type those into Ecwid — so
   without this read a customer who rang 19140 opens their account, sees
   nothing, and concludes the order was lost. It is merged into the SAME
   /api/orders response the account and orders pages already use, so no client
   code needed to change.

   60 seconds: long enough that opening the account page and then the orders
   page is one API call, short enough that a status staff just changed shows up
   while the customer is still looking at it. */
/* The live taxonomy, shaped for the category resolver. Ecwid when it owns the
   catalogue, and the seed's own categories otherwise — so the resolver
   behaves the same with the flag off, where the ids already match and every
   resolution is the no-op 'id' tier. */
function liveCategoryList() {
  try {
    const rows = ecwidStore() ? ecwidSource().categories() : [];
    if (rows.length) {
      return rows.filter(c => c && c.id != null && c.name)
                 .map(c => ({ id: String(c.id), name: c.name, nameEn: c.nameEn || null }));
    }
  } catch (e) {}
  return [];
}

/* One hand-built category page, used as the shell for a live category that has
   no file of its own. Read once: it is the same 34 lines every time, and
   rewriting a real page is what keeps the script list and stylesheet order
   identical to the other 30 (storefront.test.mjs asserts them). */
let CATEGORY_TEMPLATE = null;
async function categoryTemplate() {
  if (CATEGORY_TEMPLATE !== null) return CATEGORY_TEMPLATE;
  try {
    const dir = path.join(ROOT, 'category');
    const first = readdirSync(dir).filter(n => n.endsWith('.html')).sort()[0];
    CATEGORY_TEMPLATE = first ? await readFile(path.join(dir, first), 'utf8') : '';
  } catch (e) { CATEGORY_TEMPLATE = ''; }
  return CATEGORY_TEMPLATE;
}

/* One incremental pass: what changed in the catalogue, and what moved
   between ad folders.

   Shared by the timer and by the on-demand revalidator below, so the two can
   never drift into asking Ecwid different questions. Never throws, and never
   runs twice at once — a slow call must not pile up behind itself. */
let ECWID_POLL_INFLIGHT = null;
let ECWID_POLLED_AT = 0;

/* Categories and store settings change rarely and cost one request each, so
   they run on every Nth poll rather than every one. At the default 60s that
   is every five minutes — fast enough that nobody waits a day for a new
   category, cheap enough to leave on. */
const ECWID_SLOW_EVERY = 5;
let ECWID_POLL_TICK = 0;
/* null until the poll has actually tried. Not derived from the token's
   prefix: what matters is whether THIS token can read orders, and only an
   answer from Ecwid knows that. */
let ECWID_ORDERS_READABLE = null;

async function pollEcwid() {
  if (ECWID_POLL_INFLIGHT) return ECWID_POLL_INFLIGHT;
  ECWID_POLL_INFLIGHT = (async () => {
    try {
      const es = ecwidSync();
      const from = await es.lastSyncedUnix();

      /* 1. Everything Ecwid says changed since last time. Incremental, so it
            is one request that usually returns nothing — and every one of the
            1,462 products if every one of them changed. */
      await es.syncProducts(from ? { updatedFrom: from } : {});

      /* 2. Advert folder membership, which no product field reflects. */
      await es.syncAdFolders();

      /* 3. DELETIONS, which updatedFrom can never report. Comparing counts is
            one request instead of paging every id: Ecwid's total and the
            mirror's agree exactly when nothing is missing, so a mismatch is a
            reliable trigger for the real reconcile. A mismatch can also mean
            a product was ADDED and somehow missed above, and a reconcile
            fixes that too. */
      try {
        const live = await ecwidApi().productCount();
        const mine = (await ecwidStore().stats()).products;
        if (live != null && live !== mine) {
          console.log(`[ecwid] product count ${mine} -> ${live}, reconciling`);
          await es.fullReconcile();
        }
      } catch (e) { /* a failed count simply skips the reconcile this tick */ }

      /* 4. Categories and payment/shipping methods, every Nth tick. */
      if (ECWID_POLL_TICK % ECWID_SLOW_EVERY === 0) {
        await es.syncCategories();
        await es.syncSettings();
        /* Status that staff changed in Ecwid. The webhook does this instantly
           but only on a public URL, so this is the path that works everywhere
           else. Bounded, and finished orders drop out of it. */
        const os = await es.syncOrderStatuses(ORDER_LOADERS);
        if (os && os.blocked) ECWID_ORDERS_READABLE = false;
        else if (os && os.checked) ECWID_ORDERS_READABLE = true;
        /* Customers whose link has not succeeded yet. This is what makes a
           signup eventually reach Ecwid rather than only on the first try. */
        await es.linkPendingCustomers(LINK_LOADER);
      }
      ECWID_POLL_TICK++;

      ecwidSource().invalidate();
    } catch (e) { /* recorded as last_error by the sync itself */ }
    ECWID_POLLED_AT = Date.now();
    ECWID_POLL_INFLIGHT = null;
  })();
  return ECWID_POLL_INFLIGHT;
}

/* Revalidate before answering, when the last poll is older than the interval.

   This is what makes "edit in Ecwid, reload the page, see it" true. Without
   it an admin has to wait out the timer, which is exactly the complaint that
   prompted this. Bounded by the same interval, so a busy page cannot turn
   into a request-per-visitor stampede against the API — and awaited, because
   answering with stale data and refreshing afterwards would still show the
   old banner on the reload the admin is actually looking at. */
async function ecwidFresh() {
  if (!ECWID_ON || !ECWID_TOKEN) return;
  if (ECWID_POLL_MS <= 0) return;
  if (Date.now() - ECWID_POLLED_AT < ECWID_POLL_MS) return;
  if (!ON_VERCEL) { try { await pollEcwid(); } catch (e) {} return; }
  /* Vercel: many short-lived instances. One poll per interval across ALL of
     them (a lease row in the database), run after the response so no
     customer waits on Ecwid; webhooks already bring edits in instantly. */
  ECWID_POLLED_AT = Date.now();
  const st = ecwidStore();
  bg((async () => {
    const lease = st && await st.acquireLease('poll', ECWID_POLL_MS);
    if (!lease) return;
    await pollEcwid();
  })());
}

const REMOTE_ORDERS_TTL_MS = 60_000;
const REMOTE_ORDERS = new Map();          // email -> { at, orders }

async function remoteOrdersCached(email) {
  if (!email) return [];
  const key = String(email).toLowerCase();
  const hit = REMOTE_ORDERS.get(key);
  if (hit && Date.now() - hit.at < REMOTE_ORDERS_TTL_MS) return hit.orders;
  let orders = [];
  try { orders = await ecwidSync().remoteOrdersFor(key); } catch (e) { orders = []; }
  REMOTE_ORDERS.set(key, { at: Date.now(), orders });
  /* Entries are small and keyed per signed-in customer, but this process is
     long-lived, so expired ones are swept rather than kept forever. */
  if (REMOTE_ORDERS.size > 500) {
    const cutoff = Date.now() - REMOTE_ORDERS_TTL_MS;
    for (const [k, v] of REMOTE_ORDERS) if (v.at < cutoff) REMOTE_ORDERS.delete(k);
  }
  return orders;
}

/* Drop one customer's cached Ecwid orders, by order reference.

   WHY THIS EXISTS. mergeOrders takes the REMOTE status for an order that exists
   in both places, because Ecwid is the master — and remoteOrdersCached holds
   that remote read for a minute. Both are right on their own, and together they
   made the customer's own page show a status the site had just moved BACKWARDS:
   staff marked an order delivered on the admin desk, she refreshed, and saw
   "received" again until the cache expired. The local write and the push to
   Ecwid were both already correct; only the cached copy was stale.

   Targeted, never a clear(): flushing every entry would make one status change
   re-read Ecwid for every signed-in customer, which is the cost the cache exists
   to avoid.

   Never throws. By the time this runs the status change has committed and been
   audited, so a cache miss must not turn a successful admin action into a 500 —
   and the worst case if it did nothing is the stale minute this removes. */
async function forgetRemoteOrders(ref) {
  try {
    const db = accounts();
    if (!db) return;
    const order = await db.orderByRefAny(String(ref));
    /* A guest order carries the email on itself; an account order points at a
       user. Either way it is the email that keys the cache, because that is what
       Ecwid files orders under. */
    const email = (order && order.email) ||
      (order && order.userId && ((await db.getUser(order.userId)) || {}).email) || '';
    if (email) REMOTE_ORDERS.delete(String(email).toLowerCase());
  } catch (e) { /* a stale cache entry is not worth failing an admin action */ }
}

/* Whether this deployment stores passwords at all. Resolved once, at boot:
   a per-request read could change under a running server and leave the
   config route and the auth routes disagreeing. */
const AUTH_MODE = authMode(process.env, enabledProviders().length);
if (AUTH_MODE.fatal) {
  console.error('FATAL: ' + AUTH_MODE.message);
  process.exit(1);
}
const PASSWORDLESS = AUTH_MODE.passwordless;
if (PASSWORDLESS)
  console.log('auth: passwordless — sign-in is provider-only, no credentials are stored');

/* One refusal, worded for a customer rather than an operator: they did not
   choose this and cannot fix it, so it says what to do instead. */
const passwordsOff = lang => ({
  error: 'passwords-disabled',
  message: lang === 'en'
    ? 'This site now signs in with Google only. There is no password to enter. Use the Google button, or call 19140.'
    : 'الدخول الآن بحساب جوجل فقط. لا توجد كلمة سر. استخدم زر جوجل، أو اتصل بـ19140.',
});

/* Put a customer in the queue and try immediately.

   The immediate attempt is what makes a normal signup appear in Ecwid at
   once; the queue is what makes it eventually true when the attempt fails.
   Not awaited by the caller — signing up must not wait on Ecwid — but the
   failure is LOGGED, which is the part that was missing. */
/* One in-flight customer push per email, in the order the edits happened.

   WHY. linkCustomerSoon is deliberately fire-and-forget: signing up or saving an
   address must never wait on Ecwid, let alone fail because of it. But each call
   carries the user state as it was when its route ran, and nothing ordered the
   calls — so adding two saved places back to back raced two pushes, one carrying
   one place and one carrying both. Whenever the one-place push landed last,
   Ecwid was left holding one address and STAYED that way, because the next push
   only happens when the customer edits something again. Found intermittently by
   tools/ecwid-journey.mjs, which is the worst way to find anything.

   Keyed per email, never one global lock: a single lock would make every
   customer wait behind every other and turn a signup spike into a queue.

   The chain link always settles, even when a push fails — a rejected promise
   left in the map would mean every later edit for that customer inherited the
   rejection and never ran. */
const LINK_CHAIN = new Map();

function chainCustomerPush(email, work) {
  const key = String(email).trim().toLowerCase();
  const prev = LINK_CHAIN.get(key) || Promise.resolve();
  /* .catch before .then so a failed predecessor cannot stop the successor. */
  const next = prev.catch(() => {}).then(work).catch(e =>
    console.warn('[ecwid] customer link error:', e && e.message));
  LINK_CHAIN.set(key, next);
  /* Drop the entry once it is the last one, so this map cannot grow without
     bound in a long-lived process. */
  next.finally(() => { if (LINK_CHAIN.get(key) === next) LINK_CHAIN.delete(key); });
  return next;
}

function linkCustomerSoon(user) {
  if (!user || !user.email) return;
  try {
    const st = ecwidStore(), esy = ecwidSync();
    if (!st || !esy) return;
    /* Chained, not awaited: the route still returns immediately, but two quick
       edits to the same customer reach Ecwid in the order they were made.
       bg() keeps a Vercel function alive until the push has finished. */
    bg(chainCustomerPush(user.email, () => st.enqueueCustomerLink(user.email).then(() => esy.linkCustomer(user)).then(r => {
      if (r && r.ok) return st.markCustomerLinked(user.email, r.id || null);
      /* Said out loud, once. A silent failure here is why an account could
         be created on the site and simply not exist in Ecwid. */
      const why = (r && r.reason) || 'unknown';
      if (why === 'no-access')
        console.warn('[ecwid] customer not written (403 — this token cannot write customers); queued');
      else if (why !== 'not-configured')
        console.warn('[ecwid] customer link failed (' + why + '); queued for retry');
    })));
  } catch (e) { console.warn('[ecwid] could not queue customer link:', e && e.message); }
}

/* The accounts lookup the link queue needs. The queue stores only an email,
   so the name and phone are read from here at attempt time — which is what
   keeps it from becoming a second copy of the customer. */
const LINK_LOADER = async email => {
  const db = accounts();
  return db ? await db.getUserByEmail(email) : null;
};

/* Re-price an order's lines against the catalogue, for BOTH order routes.

   Returns { ok: true, items, subtotal } or { ok: false, error }, where
   'catalogue-unavailable' means the mirror could not be read at all — which
   must refuse the order rather than fall back to the browser's figures,
   because failing open restores exactly the bug this closes. */
async function repriceOrder(items) {
  let cat;
  try { cat = await ecwidSource().catalogBase(); }
  catch (e) { return { ok: false, error: 'catalogue-unavailable' }; }
  return repriceLines(items, cat);
}

/* The delivery quote for a set of lines, from the served catalogue and the
   mirrored Ecwid methods. Ecwid off or empty → quotable:false, never a throw. */
async function deliveryFor(items, governorate) {
  let catalogue = [], methods = [], cats = new Map();
  try { catalogue = await ecwidSource().catalogBase(); } catch (e) {}
  try {
    const st = ecwidStore();
    if (st) {
      methods = await st.allShippingMethods();
      cats = new Map((await st.allCategories()).map(c => [String(c.id), c.name || c.title || '']));
    }
  } catch (e) {}
  return quoteFor({ items, governorate, catalogue, methods, categoryName: id => cats.get(String(id)) || '' });
}
/* The 409 when what the customer saw is not what the server would charge. A tab
   opened before delivery fees existed sends no quotedFee at all and can never
   confirm, so it is told to refresh rather than to "confirm again". */
const feeChanged = (lang, quote, subtotal, sentFee) => {
  const fee = quote.quotable ? quote.fee.toLocaleString('en-US') : null;
  const message = sentFee === undefined
    ? (lang === 'en' ? 'Prices or delivery have been updated. Refresh the page to see the final total, then place the order.'
                     : 'تم تحديث الأسعار أو رسوم التوصيل. حدّث الصفحة لترى الإجمالى النهائى ثم أكّد الطلب.')
    : lang === 'en'
      ? (fee ? `The total has changed: delivery is now EGP ${fee}. Please review and confirm.`
             : 'The total has changed, and delivery will be confirmed by customer care. Please review and confirm.')
      : (fee ? `تغيّر الإجمالى: رسوم التوصيل أصبحت ${fee} جنيه. راجع الطلب وأكّده.`
             : 'تغيّر الإجمالى، ورسوم التوصيل ستؤكدها خدمة العملاء. راجع الطلب وأكّده.');
  return { error: 'delivery-fee-changed', quote, subtotal, message };
};

/* A discount coupon, asked of Ecwid (engine/coupons.mjs). The lines must be
   re-priced already. Returns the coupon, or { ok: false, reason } where
   'unavailable' means Ecwid could not be asked: an order is then refused
   rather than granted a discount nobody checked. */
async function couponFor(items, rawCode, email, subtotal) {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, reason: 'unknown' };
  const api = ecwidApi();
  if (!api || !api.configured) return { ok: false, reason: 'unavailable' };
  let calc;
  try { calc = (await api.calculateOrder(toEcwidCalcOrder(items, code, email))).raw; }
  catch (e) { console.warn('[coupon] calculate failed:', e && e.message); return { ok: false, reason: 'unavailable' }; }
  const c = couponFromCalc(calc);
  if (c.ok) return c;
  let rec = null;
  try { rec = await api.couponByCode(code); } catch (e) {}
  return { ok: false, reason: whyNotApplied(rec, subtotal), minSubtotal: (rec && Number(rec.totalLimit)) || null };
}

const COUPON_MSG = {
  unknown: ['كود الخصم غير صحيح.', 'That coupon code is not valid.'],
  inactive: ['كود الخصم غير مفعّل حالياً.', 'That coupon is not active right now.'],
  expired: ['انتهت صلاحية كود الخصم.', 'That coupon has expired.'],
  'used-up': ['كود الخصم استُخدم بالكامل.', 'That coupon has already been used up.'],
  'not-these-items': ['كود الخصم لا ينطبق على الأجهزة فى سلتك.', 'That coupon does not apply to the items in your cart.'],
  'not-applicable': ['كود الخصم لا ينطبق على هذا الطلب.', 'That coupon cannot be applied to this order.'],
  unavailable: ['تعذّر التحقق من كود الخصم الآن. حاول مرة أخرى، أو احذفه وأكمل الطلب.',
                'We could not check the coupon just now. Try again, or remove it to continue.'],
};
function couponMessage(lang, c) {
  if (c.reason === 'min-subtotal' && c.minSubtotal)
    return lang === 'en' ? `That coupon needs an order of at least EGP ${c.minSubtotal.toLocaleString('en-US')}.`
                         : `كود الخصم يحتاج طلباً بقيمة ${c.minSubtotal.toLocaleString('en-US')} جنيه على الأقل.`;
  const m = COUPON_MSG[c.reason] || COUPON_MSG['not-applicable'];
  return lang === 'en' ? m[1] : m[0];
}
/* What the browser is told: never Ecwid's raw record. */
function publicCoupon(c, lang) {
  if (!c) return null;
  if (!c.ok) return { ok: false, reason: c.reason, message: couponMessage(lang, c) };
  return { ok: true, code: c.code, name: c.name, freeShipping: c.freeShipping };
}

/* The coupon on an order, for BOTH order routes. No code → { coupon: null }.
   A code that no longer applies, or a discount other than the one the
   customer saw, is a 409 the customer reviews, like a changed delivery fee. */
const discountChanged = lang => (lang === 'en' ? 'The discount has changed. Please review and confirm.'
                                               : 'تغيّر الخصم. راجع الطلب وأكّده.');
async function orderCoupon({ lang, code, items, email, totals, quotedDiscount }) {
  if (!String(code || '').trim()) {
    return couponMismatch(0, quotedDiscount)
      ? { response: { status: 409, body: { error: 'coupon-changed', coupon: null, totals, message: discountChanged(lang) } } }
      : { coupon: null };
  }
  const c = await couponFor(items, code, email, totals.subtotal);
  /* 409 even when Ecwid could not be asked: skAuth reads any 503 as "the
     whole account service is down" and would switch checkout off. */
  if (!c.ok) return { response: { status: 409,
    body: { error: c.reason === 'unavailable' ? 'coupon-unavailable' : 'coupon-invalid',
            coupon: publicCoupon(c, lang), totals, message: couponMessage(lang, c) } } };
  const applied = applyCoupon(totals, c);
  if (couponMismatch(applied.discount, quotedDiscount))
    return { response: { status: 409, body: { error: 'coupon-changed', coupon: publicCoupon(c, lang),
                                              totals: applied, message: discountChanged(lang) } } };
  return { coupon: c };
}

/* A public endpoint that creates orders is a spam channel into the owner's
   Ecwid store unless it is bounded. In memory deliberately: it resets on
   restart, which is the right trade for something that must never become
   another table of visitor data. */
const GUEST_RATE = new Map();
const GUEST_RATE_MAX = 6;
const GUEST_RATE_WINDOW_MS = 60 * 60 * 1000;
function guestRateOk(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  const hits = (GUEST_RATE.get(key) || []).filter(t => now - t < GUEST_RATE_WINDOW_MS);
  if (hits.length >= GUEST_RATE_MAX) { GUEST_RATE.set(key, hits); return false; }
  hits.push(now);
  GUEST_RATE.set(key, hits);
  if (GUEST_RATE.size > 5000) {
    for (const [k, v] of GUEST_RATE) if (!v.some(t => now - t < GUEST_RATE_WINDOW_MS)) GUEST_RATE.delete(k);
  }
  return true;
}

/* ---- alerts and product insight (engine/alerts.mjs, engine/insights.mjs) ---- */
/* Every product with its stock, hidden ones too; the public catalogue when Ecwid is off. */
async function insightCatalogue() {
  const st = ecwidStore();
  const all = st ? (await st.allProducts()).filter(p => !isAdProduct(p)) : [];
  return all.length ? all : await baseCatalog();
}
/* Everything the owner's report covers (engine/report.mjs), read from each store.
   A part that cannot be read comes back null and the report says so. */
async function reportData(kind, back) {
  const P = periodOf(kind, back), safe = p => Promise.resolve(p).then(v => v, e => { console.warn('[report]', e && e.message); return null; });
  const iso = t => new Date(t).toISOString(), an = analytics() || null, api = ecwidApi(), TK = adminTickets() || null;
  const [from, to, pf, pt] = [P.from, P.to, P.prevFrom, P.prevTo], sec = t => Math.floor(t / 1000);
  const ecwid = (a, b) => (api && api.configured ? safe(api.ordersBetween(sec(a), sec(b) - 1).then(l => l.filter(o => o.paymentStatus !== 'INCOMPLETE').map(slimOrder))) : null);
  const span = async (a, b) => {
    if (!an) return null;
    const [traffic, raw, visits, checkouts] = await Promise.all([an.trafficWindow((b - a) / 86400000, b), an.productsBetween(a, b), an.visitsBetween(a, b), an.people('checkout_start', a, b)]);
    return { traffic, raw, visits, checkouts };
  };
  const messages = async () => (await msgDb()).prepare('SELECT kind, status, created_at AS at FROM messages WHERE created_at < ?').all(iso(to));
  const accountsNew = async () => { const l = await accounts().listUsersAdmin(), at = u => Date.parse(u.createdAt || u.created_at || ''); return { now: l.filter(u => at(u) >= from && at(u) < to).length, prev: l.filter(u => at(u) >= pf && at(u) < pt).length, total: l.filter(u => at(u) < to).length }; };
  const [orders, prevOrders, now, prev, firsts, behaviour, prevBehaviour, firstView, searches, catalogue, tickets, msgs, users, changes, problems, coupons] = await Promise.all([
    ecwid(from, to), ecwid(pf, pt), safe(span(from, to)), safe(span(pf, pt)), an ? safe(an.firsts()) : null,
    BEHAVIOUR ? safe(BEHAVIOUR.between(iso(from), iso(to))) : null, BEHAVIOUR ? safe(BEHAVIOUR.between(iso(pf), iso(pt))) : null, BEHAVIOUR ? safe(BEHAVIOUR.firstView()) : null,
    BEHAVIOUR ? safe(BEHAVIOUR.noResultsBetween(iso(from), iso(to))) : null, safe(insightCatalogue()), TK ? safe(TK.history(iso(to))) : null, safe(messages()), safe(accountsNew()),
    safe(catalogAdmin().auditCounts(iso(from), iso(to))), ALERTS ? safe(ALERTS.problemsBetween(iso(from), iso(to))) : null, api && api.configured ? safe(api.listCoupons()) : null]);
  const st = ecwidStore(), categories = Object.fromEntries(((st && await safe(st.allCategories())) || []).map(c => [String(c.id), c.name || c.title || '']));
  const parts = { orders: !api || !api.configured || (orders && prevOrders), visits: !an || (now && prev && firsts), behaviour: !BEHAVIOUR || (behaviour && prevBehaviour && searches), products: catalogue && catalogue.length, tickets: !TK || tickets, messages: msgs, accounts: users, changes, problems: !ALERTS || problems };
  const gaps = Object.keys(parts).filter(k => !parts[k]);
  return Object.assign({ gaps }, buildReport({ period: P, categories, orders, prevOrders, now, prev, firsts, behaviour, prevBehaviour, firstView, searches, catalogue: catalogue || [], tickets, messages: msgs, users, changes, problems, coupons, reasons: CARE ? CARE.reasons() : null }));
}

/* ---- reviews after delivery (engine/order-care.mjs) ---- */
const REVIEW_PAGE = 'https://sadko-group.com/review#k=';
/* Orders of the last 60 days that reached the customer, newest first. */
async function deliveredOrders() {
  const api = ecwidApi(); if (!CARE || !api || !api.configured) return [];
  const t = Math.floor(Date.now() / 1000), list = (await api.ordersBetween(t - 60 * 86400, t)).filter(isDelivered);
  CARE.seen(list.map(o => o.id));
  return list.sort((a, b) => String(b.createDate).localeCompare(String(a.createDate)));
}
const reviewMailOn = () => { const E = process.env; return E.SADKO_REVIEW_MAIL === '1' && !!(E.SADKO_SMTP_HOST && E.SADKO_SMTP_USER && E.SADKO_SMTP_PASS); };
/* Notes new deliveries and, once SADKO_REVIEW_MAIL=1 and the site's mail
   account are set, writes to each customer once, three days later. An address
   on more than three orders is staff's own, typed in for phone orders. */
async function askForReviews() {
  const list = await deliveredOrders(); if (!reviewMailOn()) return;
  const E = process.env, from = E.SADKO_MAIL_FROM || E.SADKO_SMTP_USER, mail = o => String(o.email || '').trim().toLowerCase(), uses = new Map(), done = new Set();
  for (const o of list) uses.set(mail(o), (uses.get(mail(o)) || 0) + 1);
  for (const o of list) {
    const to = mail(o), a = CARE.dueAsk(o.id);
    if (!a || uses.get(to) > 3 || done.has(to) || !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i.test(to)) continue;
    const m = reviewMail(REVIEW_PAGE + a.token); done.add(to);
    await smtpSend({ host: E.SADKO_SMTP_HOST, port: E.SADKO_SMTP_PORT, user: E.SADKO_SMTP_USER, pass: E.SADKO_SMTP_PASS, from, to: [to], data: mailData(from, [to], m.subject, m.text) });
    CARE.markAsked(o.id, 'email');
  }
}
/* A delivered order for its review page: the products and nothing personal. */
async function reviewOrder(token) {
  const a = CARE && CARE.askByToken(token), api = ecwidApi(); if (!a || !api || !api.configured) return null;
  const o = await api.getOrder(a.order_id); if (!isDelivered(o)) return null;
  const mine = new Map(CARE.ofOrder(a.order_id).map(r => [r.id, r])), seen = new Set(), lines = [];
  for (const i of o.items || []) { const id = String(i.productId || ''); if (!id || seen.has(id)) continue; seen.add(id); lines.push({ id, title: cleanName(i.name), image: i.smallThumbnailUrl || i.imageUrl || '', mine: mine.get(id) || null }); }
  return { orderId: a.order_id, number: o.externalOrderId || String(o.orderNumber || o.id), lines };
}
/* Keeps a copy of every report whose period has ended (engine/report-archive.mjs). */
async function saveReports() {
  const r = await REPORTS.saveDue(reportData);
  if (r.saved.length) console.log('[report] saved: ' + r.saved.join(', '));
  if (r.waiting.length) console.warn('[report] not saved yet, will try again: ' + r.waiting.join('; '));
  return r;
}
async function currentAlerts() {
  const st = ecwidStore(); let store = null;
  if (st) {
    /* The error is wiped by the next good sync, so it is worth an alert only
       once nothing has synced for half an hour. */
    const d = ecwidSource().describe(), synced = Date.parse((d.lastSync && d.lastSync.at) || '') || 0, e = d.lastError;
    store = { parked: (await st.failedPushes()).length,
              failing: e && Date.now() - synced > 30 * 60 * 1000 ? String(e.message || e).replace(/[:\s]+$/, '').slice(0, 120) : null };
  }
  return ALERTS.check({ catalogue: await insightCatalogue(), store });
}
/* E-mails each new alert once. Off until SADKO_ALERT_TO names who gets them
   (and the site's mail account, SADKO_SMTP_*, is set). */
async function mailAlerts() {
  const E = process.env, to = String(E.SADKO_ALERT_TO || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!ALERTS || !to.length || !E.SADKO_SMTP_HOST || !E.SADKO_SMTP_USER || !E.SADKO_SMTP_PASS) return;
  const fresh = await ALERTS.fresh(await currentAlerts());
  if (!fresh.length) return;
  const text = fresh.map(a => a.title[0] + '\n' + a.text[0] + (a.items || []).map(i => '\n- ' + i.title).join('') + '\n\n' + a.title[1] + '\n' + a.text[1]).join('\n\n----\n\n');
  const from = E.SADKO_MAIL_FROM || E.SADKO_SMTP_USER;
  await smtpSend({ host: E.SADKO_SMTP_HOST, port: E.SADKO_SMTP_PORT, user: E.SADKO_SMTP_USER, pass: E.SADKO_SMTP_PASS, from, to,
    data: mailData(from, to, 'SADKO: ' + fresh[0].title[1] + (fresh.length > 1 ? ' (+' + (fresh.length - 1) + ')' : ''), text + '\n\nhttps://sadko-group.com/admin') });
  await ALERTS.markSent(fresh);                                   // after sending, so a failed e-mail is tried again
}

/* A purchase event is written server-side, never accepted from a browser, so
   it cannot be faked. A guest has no user id — only the anonymous funnel. */
async function trackPurchase(order, vid) {
  try {
    const an = analytics();
    if (!an) return;
    await an.recordPurchase({ vid: typeof vid === 'string' ? vid : null, userId: null, items: order.items,
                              ref: order.ref, guest: true });
  } catch (e) { /* analytics must never affect an order */ }
}

const ORDER_LOADERS = {
  /* An account order first, then the guest outbox. One queue worker, one
     retry schedule, one admin desk — a guest order is not a second system. */
  loadOrder: async ref => {
    const db = accounts();
    const own = db ? await db.orderByRefAny(ref) : null;
    if (own) return own;
    const st = ecwidStore();
    return st ? await st.getGuestOrder(ref) : null;
  },
  /* The sync layer writes a status through this seam rather than reaching
     into the accounts database itself — the same boundary it already reads
     orders and users across. setOrderStatus validates the transition and
     writes the audit row, so neither is bypassed here. */
  setStatus: async (ref, status) => {
    const db = accounts();
    if (!db) return;
    const r = await db.setOrderStatus(ref, status);
    if (r && r.error) throw new Error(r.error);
  },
  loadUser: async order => {
    /* A guest has no account row; their details are on the order itself.
       Checked FIRST, because a guest order's userId is null and getUser(null)
       would answer null anyway — but being explicit is what makes it obvious
       that the email pushed to Ecwid is the one the customer typed. */
    if (order && order.guest) {
      const g = guestUserOf(order);
      if (g) return g;
    }
    const db = accounts();
    const u = db && order ? await db.getUser(order.userId) : null;
    return u || { email: '', name: (order.delivery || {}).name || '', phone: (order.delivery || {}).phone || '' };
  },
};

/* Status flowing back from Ecwid: staff mark an order shipped there, the
   customer sees it here. An unmapped Ecwid status leaves the local status
   ALONE — inventing a transition would lie to the customer about their order. */
async function applyEcwidOrderEvent(ev) {
  const api = ecwidApi(), db = accounts();
  if (!api || !api.configured || !db) return;
  const remote = await api.getOrder(ev.entityId);
  if (!remote) return;
  /* Our own ref, from the dedicated field or from the comments it is also
     written into — see engine/ecwid-map.mjs toEcwidOrder(). */
  const ref = remote.externalOrderId ||
    (/(SDK-[A-Z0-9]{6})/.exec(String(remote.orderComments || '')) || [])[1];
  if (!ref) return;
  const status = toLocalStatus(remote);
  if (!status) return;
  const local = await db.orderByRefAny(ref);
  if (!local || local.status === status) return;
  const r = await db.setOrderStatus(ref, status);
  if (r && r.error) return console.error('[ecwid] status update rejected:', r.error);
  console.log(`[ecwid] order ${ref} -> ${status} (from Ecwid ${ev.entityId})`);
}

/* ---- background work -------------------------------------------------------
   On the VM, timers did this. On Vercel a function is frozen once its
   response is sent, so anything started during a request is registered with
   bg(), and api/index.mjs hands afterResponse() to waitUntil so the function
   stays alive until it has finished. */
const BG = new Set();
function bg(p) {
  const q = Promise.resolve(p)
    .catch(e => console.error('[bg]', (e && e.message) || e))
    .finally(() => BG.delete(q));
  BG.add(q);
  return q;
}

/* Orders that did not reach Ecwid at checkout are retried here: after a
   response, at most every two minutes per instance. The store claims each
   order atomically, so two instances can never push the same one twice. */
let LAST_ORDER_RETRY = 0;
export function afterResponse() {
  if (ON_VERCEL && ECWID_ON && ECWID_TOKEN && Date.now() - LAST_ORDER_RETRY > 2 * 60 * 1000) {
    LAST_ORDER_RETRY = Date.now();
    const es = ecwidSync();
    if (es) bg(es.pushPendingOrders(ORDER_LOADERS));
  }
  return BG.size ? Promise.allSettled([...BG]) : null;
}

/* BACKFILL. Every account that has never been linked goes into the customer
   queue, and every order Ecwid does not have is made due again, including the
   ones that exhausted their retries while the token was broken (SDK-DED885
   sat there with seven attempts). enqueueCustomerLink is INSERT OR IGNORE and
   resetPush clears attempts as well as the delay. Run at boot on a long-lived
   server and from the daily cron on Vercel; it writes history with no
   confirmation by design, and logs the counts. */
async function ecwidBackfill() {
  const adb = accounts(), est = ecwidStore();
  const out = { customers: 0, orders: 0 };
  if (!est) return out;
  if (adb) {
    /* Set only for a store that replaced another one: accounts made before the
       switch were the old store's (test shoppers) and are not copied into the
       new one. They are still linked the moment they order or edit something. */
    const since = await est.getState('opened_at');
    for (const u of await adb.listUsersAdmin()) {
      if (!u.email) continue;
      if (since && String(u.createdAt) < since) continue;
      const row = await est.customerLinkRow(u.email);
      if (row && row.linked_at) continue;
      await est.enqueueCustomerLink(u.email);
      out.customers++;
    }
    if (out.customers) console.log('[ecwid] ' + out.customers + ' account(s) queued for customer linking');
  }
  const unsent = await est.unsentOrderRefs();
  for (const ref of unsent) await est.resetPush(ref);
  out.orders = unsent.length;
  if (unsent.length) console.log('[ecwid] ' + unsent.length + ' order(s) queued for push: ' + unsent.join(', '));
  return out;
}

/* The daily job (api/cron.mjs on Vercel): full Ecwid sync and reconcile,
   backfill, every due order and customer pushed, expired sessions swept and
   old analytics pruned. Each step reports separately so one failure does not
   hide the others. */
export async function maintenance({ full = true } = {}) {
  await ready();
  const out = {};
  const step = async (name, fn) => {
    try { out[name] = await fn(); } catch (e) { out[name] = { error: String((e && e.message) || e) }; }
  };
  const es = ecwidSync();
  if (es) {
    if (full) await step('sync', async () => { const r = await es.syncAll(); catalogueChanged(); return r; });
    await step('backfill', ecwidBackfill);
    await step('orders', () => es.pushPendingOrders(ORDER_LOADERS));
    await step('customers', () => es.linkPendingCustomers(LINK_LOADER, 200));
  }
  const db = accounts();
  if (db) await step('sweep', () => db.sweep());
  if (REPORTS) await step('reportsSaved', saveReports);          // before anything old is deleted
  const an = analytics();
  if (an && an.prune) await step('analyticsPruned', () => an.prune());
  if (BEHAVIOUR) await step('behaviourPruned', () => BEHAVIOUR.prune());
  if (ALERTS) await step('alertsPruned', () => ALERTS.prune());
  if (BG.size) await Promise.allSettled([...BG]);
  return out;
}

/* The whole site API as one request handler. The local server below listens
   with it; on Vercel, api/index.mjs exports it as the function. */

/* ---- admin portal helpers (the routes are under /api/admin/) ------------- */

/* Ecwid's own order statuses, offered as they are: staff know these words
   from the Ecwid panel and the portal must not invent a third vocabulary. */
const FULFILMENT_STATUSES = ['AWAITING_PROCESSING', 'PROCESSING', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED',
                             'READY_FOR_PICKUP', 'WILL_NOT_DELIVER', 'RETURNED'];
const PAYMENT_STATUSES = ['AWAITING_PAYMENT', 'PAID', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'INCOMPLETE'];

/* An Ecwid order as the orders desk shows it. */
function adminOrder(o, full = false) {
  const p = o.shippingPerson || o.billingPerson || {};
  const ref = o.externalOrderId || (/(SDK-[A-Z0-9]{6})/.exec(String(o.orderComments || '')) || [])[1] || null;
  const out = {
    id: String(o.id), number: o.orderNumber || o.id, ref, createdAt: o.createDate || null,
    name: p.name || '', email: o.email || '', phone: p.phone || '',
    total: o.total ?? null, subtotal: o.subtotal ?? null, couponDiscount: o.couponDiscount || 0,
    coupon: o.discountCoupon ? o.discountCoupon.code : null,
    fulfillmentStatus: o.fulfillmentStatus || null, paymentStatus: o.paymentStatus || null,
    paymentMethod: o.paymentMethod || '', tracking: o.trackingNumber || '',
    items: (o.items || []).length,
  };
  if (!full) return out;
  return { ...out,
    lines: (o.items || []).map(i => ({ productId: i.productId ? String(i.productId) : null, name: cleanName(i.name) || '', qty: i.quantity, price: i.price,
                                       image: i.imageUrl || i.smallThumbnailUrl || '' })),
    address: [p.street, p.city, p.stateOrProvinceName].filter(Boolean).join('، '),
    shipping: o.shippingOption ? { name: o.shippingOption.shippingMethodName, rate: o.shippingOption.shippingRate } : null,
    comments: o.orderComments || '', adminNotes: o.privateAdminNotes || '' };
}

/* Is this mirrored product one of the ads rather than something for sale? */
function isAdProduct(p) {
  let map = {};
  try { map = ecwidSync().adFolderState(ecwidSource().storedAdFolders()).map; } catch (e) {}
  return isAd(p, map, ECWID_BANNER_CATEGORY);
}

/* After a write to Ecwid: fetch that product into the mirror now and drop
   the storefront's cache, so the change is on the next page load rather
   than the next poll. */
async function refreshProduct(id) {
  try { await ecwidSync().applyProductEvent({ entityId: id, eventType: 'product.updated' }); } catch (e) {}
  try { catalogueChanged(); } catch (e) {}
}
async function afterAdChange(id) {
  try { await ecwidSync().syncAdFolders(); } catch (e) {}
  if (id) await refreshProduct(id); else { try { catalogueChanged(); } catch (e) {} }
}

/* A data: URL from the browser → bytes. 3 MB, because Vercel refuses request
   bodies over 4.5 MB and base64 adds a third. */
function decodeImage(dataUrl) {
  const m = /^data:(image\/(png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[3], 'base64');
  if (!buf.length || buf.length > 3_000_000) return null;
  return { buf, mime: m[1] === 'image/jpg' ? 'image/jpeg' : m[1] };
}

/* One ad folder's contents, read from Ecwid, in position order. */
async function adsInFolder(api, slot) {
  const ids = await api.listCategoryProductIds(ECWID_AD_FOLDERS[slot]);
  const items = (await Promise.all(ids.map(id => api.getProduct(id).catch(() => null)))).filter(Boolean);
  const parseDest = sku => {
    const raw = String(sku || '').split(/[#~]/)[0].trim().toLowerCase();
    let m = /^product:(\d+)$/.exec(raw); if (m) return { kind: 'product', value: m[1] };
    m = /^cat:(\d+)$/.exec(raw); if (m) return { kind: 'cat', value: m[1] };
    const page = raw.replace(/\.html$/, '').replace(/\d+$/, '');
    return adDestination(raw) && /^[a-z]+$/.test(page) ? { kind: 'page', value: page } : null;
  };
  return items.map(p => ({
    id: String(p.id), slot, name: p.name || '', position: adPositionOf(p.name),
    image: p.imageUrl || p.hdThumbnailUrl || '', enabled: p.enabled !== false,
    dest: parseDest(p.sku), href: adDestination(p.sku), msg: parseAdDescription(p.description),
  })).sort((a, b) => (a.position ?? 999) - (b.position ?? 999));
}

/* The ad folders: the environment wins (it is the operator's setting); a
   slot the environment leaves unset can be set up from the portal, whose
   folder id is kept in the site settings. Mutated in place, because the
   Ecwid sync holds a reference to ECWID_AD_FOLDERS. */
/* Folder ids belong to one Ecwid store, so each store has its own setting. */
const AD_FOLDERS_KEY = 'ads.folders' + (tablePrefix(ECWID_STORE_ID) ? '.' + ECWID_STORE_ID : '');
async function loadAdFolderSettings() {
  const c = catalogAdmin();
  if (!c) return;
  let saved = {};
  try { saved = (await c.getSetting(AD_FOLDERS_KEY, {})) || {}; } catch (e) { saved = {}; }
  for (const s of AD_SLOTS)
    if (!ENV_AD_FOLDERS[s] && /^\d+$/.test(String(saved[s] || ''))) ECWID_AD_FOLDERS[s] = String(saved[s]);
}

/* The adverts as /data/promos.json serves them when Ecwid supplies any:
   Ecwid's ad folders, with the bundled file filling the slots Ecwid leaves
   empty. null means "serve the bundled file as it is". Also used by the
   admin portal's page preview, so the preview is what the shop shows. */
async function derivedPromosPayload() {
    try {
      /* The banner category is passed so a banner's own category is never
         offered as its destination. */
      const derived = deriveBanners(await ecwidSource().banners(), {
        bannerCategoryId: ECWID_BANNER_CATEGORY,
        /* The folder wins over the SKU, so moving an ad between folders
           changes its slot even if its SKU still says otherwise. */
        slotOf: p => ecwidSource().adSlotOf(p),
        /* And where it points, which a category alone cannot express: two
           of the three square tiles this replaces go to contact.html and
           delivery.html. */
        destOf: p => ecwidSource().adDestinationOf(p),
        /* The ad folders are containers, never destinations: an advert with
           no destination of its own must not fall back to "the page for the
           disabled folder it lives in". */
        adFolderIds: Object.values(ECWID_AD_FOLDERS),
      });
      if (derived.length) {
        /* The local file is the fallback PER SLOT. A read failure leaves it
           null, which mergePromos treats as "no local entries" rather than
           throwing — so a missing promos.json degrades to Ecwid-only
           instead of to no banners. */
        let local = null;
        try {
          /* The file shipped with the site only. Adverts are managed in
             Ecwid from the admin portal; there is no site-stored copy. */
          local = JSON.parse(await readFile(path.join(ROOT, 'data', 'promos.json'), 'utf8')).promos;
        } catch (e) { local = null; }
        const merged = mergePromos(derived, local);
        const promos = merged.promos;
        return ({
          note: 'Derived from Ecwid category ' + ECWID_BANNER_CATEGORY + '. Each entry is a ' +
                'BANNER, not a product: image = artwork, name = headline, description = ' +
                'subtitle. The SLOT is the ad folder the entry sits in ' +
                '(SADKO_ECWID_ADS_HERO / _WIDE / _SQUARE), falling back to a banner- SKU. ' +
                'Slots with no Ecwid ads keep their promos.json entries (see slotsFromLocal). ' +
                'The CLICK-THROUGH is the ordinary category the ' +
                'banner entry is also assigned to (its page on THIS site), or the shop when ' +
                'it has none, never the Ecwid product URL, which would send the shopper to ' +
                'another storefront. These entries are ' +
                'excluded from the catalogue, search and rails. No English fields: Ecwid ' +
                'holds no usable translations, and copying Arabic into an English field ' +
                'would be worse than omitting it.',
          source: merged.fromLocal.length ? 'ecwid+local' : 'ecwid',
          /* Which slots each source supplied, so "my hero banner is still
             the old one" has an answer in the payload rather than needing a
             guess. */
          slotsFromEcwid: merged.fromEcwid,
          slotsFromLocal: merged.fromLocal,
          adFolders: ECWID_AD_FOLDERS,
          derivedAt: new Date().toISOString(),
          promos,
        });
      }
    } catch (e) { /* fall through to the static file */ }
    return null;
}
async function servedPromos() {
  const d = await derivedPromosPayload();
  if (d) return d;
  try { return { source: 'local', promos: JSON.parse(await readFile(path.join(ROOT, 'data', 'promos.json'), 'utf8')).promos || [] }; }
  catch (e) { return { source: 'local', promos: [] }; }
}


/* ---- the shop page's layout (engine/shop-layout.mjs) ----------------------
   One site setting. The shop's own brand logic (assets/js/specs.js and
   shop-core.js, which are UMD) names the brands, so the admin portal lists
   exactly the brands the page would show. */
const requireCjs = createRequire(import.meta.url);
const SPECS = requireCjs('./assets/js/specs.js');
const SHOP_CORE = requireCjs('./assets/js/shop-core.js');
async function shopLayout() {
  try { const c = catalogAdmin(); return cleanLayout(c ? await c.getSetting('shop.layout', null) : null); }
  catch (e) { return defaultLayout(); }
}
/* The bundled logo manifest (assets/img/brands/logos.json): key -> file. */
async function bundledLogos() {
  try {
    const d = JSON.parse(await readFile(path.join(ROOT, 'assets', 'img', 'brands', 'logos.json'), 'utf8'));
    const l = d && d.logos;
    if (Array.isArray(l)) return Object.fromEntries(l.map(k => [k, 'assets/img/brands/' + k + '.png']));
    return Object.fromEntries(Object.entries(l || {}).map(([k, f]) => [k, 'assets/img/brands/' + f]));
  } catch (e) { return {}; }
}
/* The rail categories (offers, best sellers): env first, else by Arabic name. */
async function railCategoryIds() {
  const st = ecwidStore();
  const cats = st ? await st.allCategories() : [];
  return resolveRailCategories(cats, {
    offers: process.env.SADKO_ECWID_OFFERS_CATEGORY || null,
    bestSellers: process.env.SADKO_ECWID_BESTSELLERS_CATEGORY || null,
  });
}

export async function handle(req, res) {
  await ready({ fresh: !String(req.url).startsWith('/api/ecwid/webhook') });
  const u = new URL(req.url, 'http://x');
  const secure = isSecure(req);
  applySecurityHeaders(res, secure);

  const json = (code, obj) => { res.statusCode = code; if (code >= 400 && obj) res.skError = obj.error;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    // The comparison endpoints are public data and stay open; anything that
    // touches an account must NOT be readable cross-origin, so no ACAO there.
    if (!u.pathname.startsWith('/api/auth') && !u.pathname.startsWith('/api/orders'))
      res.setHeader('access-control-allow-origin', '*');
    res.end(JSON.stringify(obj)); };
  /* An order the site refused: only the error code is kept, for the admin's alerts. */
  if (req.method === 'POST' && (u.pathname === '/api/orders' || u.pathname === '/api/orders/guest'))
    res.on('finish', () => { if (ALERTS && res.statusCode >= 400) ALERTS.problem(res.statusCode, res.skError).catch(() => {}); });

  /* Clean addresses: no page path ends in ".html" (vercel.json cleanUrls does
     the same for the static pages; category pages come through here). An old
     link or bookmark is redirected, query string kept, and a trailing slash is
     dropped because the pages use relative paths. */
  if (req.method === 'GET' || req.method === 'HEAD') {
    /* The server's test address showed a second copy of the shop: people and
       search engines are sent to the real one. /api/ stays, in case a service
       still calls it there. */
    if (/\.sslip\.io$/i.test(String(req.headers.host || '').split(':')[0]) && !u.pathname.startsWith('/api/')) {
      res.statusCode = 301;
      res.setHeader('location', 'https://sadko-group.com' + req.url);
      return res.end();
    }
    const old = /^\/((?:category\/)?[A-Za-z0-9_-]+)\.html$/.exec(u.pathname);
    const slash = u.pathname.length > 1 && u.pathname.endsWith('/') && !/^\/(api|data)\//.test(u.pathname);
    if (old || slash) {
      const clean = old ? (old[1] === 'index' ? '/' : '/' + old[1]) : u.pathname.replace(/\/+$/, '');
      res.statusCode = 308;
      res.setHeader('location', clean + u.search);
      return res.end();
    }
  }

  /* Liveness/readiness for the host's health checks and for uptime pings. */
  if (u.pathname === '/healthz') {
    let acc = null;
    try { const db = accounts(); acc = db ? await db.stats() : null; } catch (e) { acc = { error: true }; }
    return json(acc && !acc.error ? 200 : 503, {
      ok: !!(acc && !acc.error), uptimeSec: Math.round(process.uptime()),
      node: process.versions.node, accounts: acc,
      providers: enabledProviders().map(p => p.id),
      /* Failure reasons can name hosts or paths, so they are shown only to a
         caller holding the cron secret, never to the public. */
      ...(process.env.CRON_SECRET && req.headers.authorization === 'Bearer ' + process.env.CRON_SECRET
        ? { storeErrors: STORE_ERRORS, ecwid: { on: ECWID_ON, token: !!ECWID_TOKEN } } : {}),
    });
  }

  /* The public read-only feeds (/data/products.json, promos, categories,
     scenes ...) are not counted. They are cached by the CDN, every page load
     asks for several of them, and a 429 on one made the shop silently drop
     its adverts: a shopper (or anyone behind the same office or mobile
     carrier IP) browsing a few pages quickly lost the ads, the rails or the
     catalogue for a minute. Writes, logins and the admin keep their limits. */
  const publicFeed = (req.method === 'GET' || req.method === 'HEAD') && /^\/data\/[a-z]+\.json$/.test(u.pathname);
  /* Nor are the site's own static files. One home page asks for dozens, and the
     reverse proxy forwards /assets/ without the visitor's address, so every
     visitor shares a single allowance and a busy minute would lose pictures and
     scripts for everybody (found 2026-12-24). */
  const staticFile = (req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/assets/');
  if (!publicFeed && !staticFile && rateLimited(clientIp(req))) {
    res.statusCode = 429;
    res.setHeader('retry-after', '60');
    return json(429, { error: 'rate-limited', message: 'طلبات كثيرة جداً. انتظر دقيقة. / Too many requests. Please wait a minute.' });
  }

  // State-changing requests must originate from this site.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req))
    return json(403, { error: 'bad-origin', message: 'طلب من مصدر غير معروف. / Request from an unrecognised origin.' });

  if (u.pathname === '/api/compare') {
    const q = (u.searchParams.get('q') || '').trim();
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    if (q.length < 2) return json(200, { error: lang === 'en' ? 'Type a product name first' : 'اكتب اسم الجهاز أولاً' });
    try {
      return json(200, await compare(q, +u.searchParams.get('min') || 0,
        +u.searchParams.get('max') || 0, u.searchParams.get('discover') !== '0', lang,
        parseOverride(u.searchParams)));
    } catch (e) {
      return json(500, { error: lang === 'en' ? 'The engine hit a problem. Try again' : 'واجه المحرك مشكلة. حاول مرة أخرى',
        detail: String(e.message || e) });
    }
  }
  /* ---- funnel analytics (public writes, same-origin gated above) ----
     The storefront beacons a step of the buying journey here: view / save /
     add_to_cart / checkout_start. `purchase` is NOT accepted from the browser —
     it is written server-side when an order actually lands, so it cannot be
     faked. No personal data: an anonymous visitor id the browser generated. */
  /* ---- marketing tags: which ids are set (public, they are in every page) ----
     assets/js/tags.js reads this once per page. An id that is not set, or not
     well formed, is simply absent and that tool never loads. */
  if (u.pathname === '/api/tags' && req.method === 'GET') {
    res.setHeader('cache-control', 'public, max-age=300');
    return json(200, marketingTags(process.env));
  }
  if (u.pathname === '/api/track' && req.method === 'POST') {
    const an = analytics();
    if (!an) return json(200, { ok: false });
    try {
      const b = await readJson(req, 4000);
      const type = String(b.type || '');
      if (type === 'purchase' || !EVENT_TYPES.includes(type)) return json(400, { error: 'bad-type' });
      const me = await currentUser(req);
      await an.record({ vid: b.vid, userId: me ? me.id : null, productId: b.productId, type, meta: b.meta });
      return json(200, { ok: true });
    } catch (e) { return json(400, { error: 'bad-request' }); }
  }
  /* Page behaviour for the admin's own reports and heat maps: engine/behaviour.mjs
     checks every field, and nothing personal is accepted. */
  if (u.pathname === '/api/heat' && req.method === 'POST') {
    if (!BEHAVIOUR) return json(200, { ok: false });
    try {
      const r = await BEHAVIOUR.record(await readJson(req, 16000), req.headers['user-agent']);
      return json(r.error ? 400 : 200, r);
    } catch (e) { return json(400, { error: 'bad-request' }); }
  }
  /* The 20-minute "still thinking about these?" prompt reports back here when a
     shopper says they will not continue, and (optionally) why. */
  if (u.pathname === '/api/abandon' && req.method === 'POST') {
    const an = analytics();
    if (!an) return json(200, { ok: false });
    try {
      const b = await readJson(req, 8000);
      const me = await currentUser(req);
      await an.recordAbandon({ vid: b.vid, userId: me ? me.id : null,
        reason: b.reason, note: b.note, value: b.value, items: Array.isArray(b.items) ? b.items.slice(0, 40) : [] });
      return json(200, { ok: true });
    } catch (e) { return json(400, { error: 'bad-request' }); }
  }

  if (u.pathname === '/api/stores' && req.method === 'GET')
    return json(200, await loadRegistry());
  if (u.pathname === '/api/stores' && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    try {
      const { domain, name } = JSON.parse(body || '{}');
      const d = String(domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
      if (!d.includes('.')) return json(400, { error: 'اكتب نطاقاً صحيحاً (مثال: store.com.eg)' });
      const reg = await loadRegistry();
      if (reg.stores.some(s => s.domain === d)) return json(200, { ok: true, note: 'موجود بالفعل' });
      const store = await probeDomain(d);
      store.addedBy = 'manual'; if (name) store.name = name;
      reg.stores.push(store); await saveRegistry();
      return json(200, { ok: true, store });
    } catch (e) { return json(500, { error: String(e.message || e) }); }
  }

  /* ---- admin control room ----
     Every route here demands a signed-in user whose email is in ADMIN_EMAILS.
     The check is server-side and identical for reads and writes; there is no
     "admin cookie" a browser could forge. Writes also pass the global same-origin
     gate above. All mutations are recorded in the catalog-admin audit log. */
  /* ---- Ecwid webhooks ----------------------------------------------------
     PUBLIC route. Answer 200 the moment the event is verified, then work
     asynchronously: Ecwid retries anything slow or non-200, and a retry storm
     is worse than a missed event — the 15-minute pull is the safety net.

     See engine/ecwid-webhook.mjs for why the signature does not cover storeId,
     and why this checks it explicitly. */
  /* ---- guest checkout ----------------------------------------------------
     Buying without an account. The details the customer types are pushed to
     Ecwid, which files the order against a customer record keyed on the email
     — so staff find the person exactly as they would for a phone order.

     The payload is held in the Ecwid mirror ONLY until Ecwid accepts it, then
     deleted. Nothing is written to accounts.db: no account is created, and no
     guest PII joins the long-lived store. */
  /* Guest order lookup (orders.html): order number + phone, both required.
     Guest details are not kept here once Ecwid has the order, so this asks
     Ecwid, and answers with status and tracking only. Every failure gets the
     same "not found", and the per-IP budget is the guest-order one — 6 an hour
     — so an order number cannot be guessed against a phone. */
  /* Contact + care forms, and questions from product pages: stored with a reference, then e-mailed if SMTP is set. */
  if (u.pathname === '/api/messages' && req.method === 'POST') {
    const ip = clientIp(req);
    if (!guestRateOk('msg:' + ip)) return json(429, { error: 'too-many' });
    let b; try { b = await readJson(req, 20_000); } catch (e) { return json(400, { error: 'bad-request' }); }
    const s = (k, n) => String((b && b[k]) || '').replace(/\r/g, '').trim().slice(0, n);
    if (s('website', 200)) return json(200, { ok: true, ref: 'MSG-000000' });
    const kind = ['care', 'question'].includes(s('kind', 10)) ? s('kind', 10) : 'contact';
    const email = s('email', 160), okMail = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i.test(email);
    const m = { kind, name: s('name', 120), phone: asciiDigits(s('phone', 40)), email: okMail ? email : '',
      subject: s('subject', 200).replace(/\n/g, ' '), body: s('body', 8000), ip };
    if (m.body.length < 5) return json(400, { error: 'empty' });
    if (m.phone.replace(/\D/g, '').length < 8 && !okMail) return json(400, { error: 'need-contact' });
    if (kind === 'question') {      // from a product page: staff need to see which product
      const id = s('product', 20); if (!/^\d{1,15}$/.test(id)) return json(400, { error: 'bad-request' });
      m.body += '\n\nhttps://sadko-group.com/product?id=' + id;
    }
    try { return json(200, { ok: true, ref: await saveMessage(m) }); }
    catch (e) { return json(500, { error: 'store-failed' }); }
  }

  /* Reviews: published ones for a product page; the rest needs the private link
     of a delivered order, or being signed in as the customer who placed it. */
  if (u.pathname === '/api/reviews' && req.method === 'GET') {
    const id = u.searchParams.get('product') || '';
    if (!CARE || !/^[\w-]{1,40}$/.test(id)) return json(200, { count: 0, average: null, items: [] });
    return json(200, CARE.published(id));
  }
  if (u.pathname.startsWith('/api/reviews') && req.method === 'POST') {
    if (!CARE) return json(503, { error: 'unavailable' });
    let b; try { b = await readJson(req, 60_000); } catch (e) { return json(400, { error: 'bad-request' }); }
    b = b && typeof b === 'object' ? b : {};
    try {
      if (u.pathname === '/api/reviews/start') {
        const me = await currentUser(req), db = accounts(), ref = String(b.ref || '').slice(0, 60);
        if (!me || !db) return json(401, { error: 'sign-in' });
        const local = await db.ordersFor(me.id), st = ecwidStore(), api = ecwidApi(); let id = null;
        if (local.some(o => o.ref === ref)) { const row = st && await st.pushRow(ref); id = row && row.ecwid_order_id; }
        else if (visibleRemoteOrders(me, local, await remoteOrdersCached(me.email)).some(o => (o.ref || (fromEcwidOrder(o) || {}).ref) === ref)) id = ref.replace(/^ECWID-/, '');
        const o = id && api && api.configured ? await api.getOrder(id) : null;
        return isDelivered(o) ? json(200, { token: CARE.ask(o.id).token }) : json(404, { error: 'not-found' });
      }
      if (u.pathname !== '/api/reviews' && u.pathname !== '/api/reviews/order') return json(404, { error: 'not-found' });
      const r = await reviewOrder(b.k); if (!r) return json(404, { error: 'not-found' });
      if (u.pathname === '/api/reviews/order') return json(200, { number: r.number, lines: r.lines });
      if (!guestRateOk('review:' + clientIp(req))) return json(429, { error: 'too-many' });
      const n = CARE.submit(r.orderId, r.lines, b.items, b.name);
      return n ? json(200, { ok: true, saved: n }) : json(400, { error: 'no-stars' });
    } catch (e) { console.warn('[reviews]', e && e.message); return json(503, { error: 'unavailable' }); }
  }

  if (u.pathname === '/api/orders/track' && req.method === 'POST') {
    const ip = clientIp(req);
    if (!guestRateOk('track:' + ip)) return json(429, { error: 'too-many' });
    let b; try { b = await readJson(req, 2_000); } catch (e) { return json(400, { error: 'bad-request' }); }
    const notFound = () => json(404, { error: 'not-found' });
    const ref = String((b && b.ref) || '').trim().toUpperCase();
    if (!/^SDK-[A-F0-9]{6}$/.test(ref) || !(b && b.phone)) return notFound();
    const st = ecwidStore(), api = ecwidApi();
    const row = st && await st.pushRow(ref);
    if (!row || !row.ecwid_order_id || !api || !api.configured) return notFound();
    let remote = null;
    try { remote = await api.getOrder(row.ecwid_order_id); } catch (e) {}
    if (!remote) return notFound();
    const d = remote.shippingPerson || remote.billingPerson || {};
    if (!phoneMatches(d.phone, b.phone)) return notFound();
    return json(200, { ...publicStatus(remote), ...(CARE && isDelivered(remote) ? { review: CARE.ask(remote.id).token } : {}) });
  }

  if (u.pathname === '/api/orders/guest' && req.method === 'POST') {
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    const bad = (code, ar, en) => json(400, { error: code, message: lang === 'en' ? en : ar });

    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    if (!guestRateOk(ip))
      return json(429, { error: 'too-many', message: lang === 'en'
        ? 'Too many orders from this connection. Please call 19140.'
        : 'طلبات كثيرة من هذا الاتصال. من فضلك اتصل بـ19140.' });

    let body;
    try { body = await readJson(req, 24_000); } catch (e) { return bad('bad-request', 'طلب غير صالح.', 'Bad request.'); }

    const v = validateGuestOrder(body);
    if (!v.ok) {
      const M = {
        'bad-name': ['اكتب اسمك كاملاً.', 'Please enter your full name.'],
        'bad-email': ['اكتب بريداً إلكترونياً صحيحاً. نسجّل الطلب عليه.', 'Enter a valid email. The order is filed under it.'],
        'bad-phone': ['اكتب رقم موبايل مصرياً صحيحاً. يُنسَّق التوصيل عبر الهاتف.', 'Enter a valid Egyptian mobile number. Delivery is arranged by phone.'],
        'bad-phone2': ['رقم الهاتف الإضافى غير صحيح. صحّحه أو اتركه فارغاً.', 'The second mobile number does not look right. Correct it or leave it empty.'],
        'bad-governorate': ['اختر المحافظة.', 'Choose your governorate.'],
        'bad-address': ['اكتب العنوان بالتفصيل.', 'Please write the address in full.'],
        'bad-payment': ['اختر طريقة الدفع.', 'Choose a payment method.'],
        'empty-cart': ['سلتك فارغة.', 'Your cart is empty.'],
        'too-many-items': ['عدد الأصناف كبير. اتصل بـ19140.', 'Too many items. Please call 19140.'],
      };
      const m = M[v.error] || ['بيانات غير مكتملة.', 'Some details are missing.'];
      return bad(v.error, m[0], m[1]);
    }
    const order = v.order;

    /* The payment method has to be one the owner currently offers — the same
       check the account path makes, against the same live list. */
    if (!(await activePaymentMethods()).map(m => String(m.id)).includes(order.payment))
      return bad('bad-payment', 'طريقة دفع غير مدعومة.', 'Unsupported payment method.');

    /* The catalogue is the authority for price — see engine/order-pricing.mjs.
       The same call is made by the signed-in route. */
    const priced = await repriceOrder(order.items);
    if (!priced.ok) {
      if (priced.error === 'catalogue-unavailable')
        return json(503, { error: priced.error, message: lang === 'en'
          ? 'We could not confirm prices just now. Please try again, or call 19140.'
          : 'تعذّر تأكيد الأسعار الآن. حاول مرة أخرى أو اتصل بـ19140.' });
      if (priced.error === 'insufficient-stock')
        return json(409, { error: priced.error, available: priced.available, message: lang === 'en'
          ? 'We do not have that quantity in stock. Please lower the quantity in your cart.'
          : 'الكمية المطلوبة أكبر من المتاح بالمخزن. قلّل الكمية فى السلة.' });
      return bad('item-unavailable', 'أحد الأصناف لم يعد متاحاً. حدّث السلة.',
                                     'One of the items is no longer available. Please refresh your cart.');
    }
    order.items = priced.items;
    order.subtotal = priced.subtotal;
    order.totals.subtotal = priced.subtotal;

    /* The delivery fee is the server's, never the browser's (spec §4.5). A fee
       that changed since checkout showed it goes back to the customer. */
    const quote = await deliveryFor(order.items, order.delivery.governorate);
    if (feeMismatch(quote, body.quotedFee) || subtotalMismatch(priced.subtotal, body.quotedSubtotal))
      return json(409, feeChanged(lang, quote, priced.subtotal, body.quotedFee));
    order.totals = totalsWith(priced.subtotal, quote);

    /* The coupon, checked again by Ecwid against the email the order is
       filed under, so once-per-customer holds for a guest too. */
    const cp = await orderCoupon({ lang, code: body.coupon, items: order.items, email: order.email,
                                   totals: order.totals, quotedDiscount: body.quotedDiscount });
    if (cp.response) return json(cp.response.status, cp.response.body);
    if (cp.coupon) { order.totals = applyCoupon(order.totals, cp.coupon); order.coupon = cp.coupon; }

    const st = ecwidStore(), esy = ecwidSync();
    if (!st || !esy)
      return json(503, { error: 'unavailable', message: lang === 'en'
        ? 'Ordering is unavailable right now. Please call 19140.'
        : 'الطلب غير متاح الآن. من فضلك اتصل بـ19140.' });

    /* Stored BEFORE the push, so an outage cannot lose it. */
    try {
      await st.putGuestOrder(order);
      await st.enqueueOrderPush(order.ref);
    } catch (e) {
      console.error('[guest] could not queue order:', e && e.message);
      return json(503, { error: 'unavailable', message: lang === 'en'
        ? 'Ordering is unavailable right now. Please call 19140.'
        : 'الطلب غير متاح الآن. من فضلك اتصل بـ19140.' });
    }

    /* The guest gets a customer record too, BEFORE the order, so the merchant's
       customer list matches their buyer list rather than showing account
       holders only. Ecwid files an order under a customer by email either way;
       doing it first means the record carries the address and phone the guest
       typed, not just whatever Ecwid infers.

       Awaited — this route already awaits the push, and a customer that exists
       by the time the order lands is the point. Never fatal: a guest must be
       able to buy even when /customers is unavailable. */
    const guestCustomer = guestCustomerOf(order);
    if (guestCustomer) {
      try {
        /* The row has to exist first: linking records itself with an UPDATE, so
           without this the guest's customer id and push snapshot would be
           written to nothing and silently lost. */
        await st.enqueueCustomerLink(guestCustomer.email);
        const lr = await esy.linkCustomer(guestCustomer);
        if (lr && lr.ok) await st.markCustomerLinked(guestCustomer.email, lr.id || null);
        else console.warn(`[ecwid] guest customer not linked: ${(lr && lr.reason) || 'unknown'}`);
      } catch (e) { console.warn('[ecwid] guest customer not linked:', e && e.message); }
    }

    /* Pushed now so the customer learns immediately whether it landed. A
       failure is NOT reported as a failed order: it is queued, it retries
       every two minutes, and the admin desk shows it with the customer's
       phone number. Telling them it failed would lose a sale already made. */
    let pushed = null;
    try { pushed = await esy.pushOrder(order.ref, ORDER_LOADERS); } catch (e) { pushed = null; }
    /* Recorded whether or not Ecwid took it yet: the order exists and is
       queued, so it is a sale. vid ties it to the visit it came from. */
    await trackPurchase(order, body && body.vid);

    return json(200, {
      ok: true,
      ref: order.ref,
      inEcwid: !!(pushed && pushed.ok),
      ecwidOrderId: (pushed && pushed.ok && pushed.ecwidOrderId) || null,
      subtotal: order.subtotal,
      /* The grand total only when the server quoted delivery; installation is
         always confirmed by customer care, exactly as on the account path. */
      totals: order.totals,
    });
  }

  if (u.pathname === '/api/ecwid/webhook' && req.method === 'POST') {
    const es = ecwidSync();
    if (!es) { res.statusCode = 503; return res.end('ecwid off'); }

    let raw = '';
    try {
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 64_000) { res.statusCode = 413; return res.end('too large'); }
      }
    } catch (e) { res.statusCode = 400; return res.end('bad body'); }

    const ev = parseWebhook(raw);
    if (!ev) { res.statusCode = 400; return res.end('bad event'); }

    if (!verifyWebhook({
      event: ev.event,
      signature: req.headers['x-ecwid-webhook-signature'],
      secret: process.env.SADKO_ECWID_WEBHOOK_SECRET || '',
    })) {
      console.warn(`[ecwid] webhook REJECTED (bad or missing signature) ${ev.eventType} ${ev.entityId}`);
      res.statusCode = 401; return res.end('bad signature');
    }

    /* The signature proves Ecwid sent it, not that it concerns our store. */
    if (ev.storeId && ev.storeId !== String(ECWID_STORE_ID)) {
      console.warn(`[ecwid] webhook ignored: store ${ev.storeId} is not ${ECWID_STORE_ID}`);
      res.statusCode = 202; return res.end('not this store');
    }

    res.statusCode = 200; res.end('ok');            // acknowledge, then work

    const done = () => catalogueChanged();
    if (/^product\./.test(ev.eventType)) {
      /* The advert folders are re-read too, once the line is empty: folder
         membership cannot be read off the product, because Ecwid omits a
         disabled category from categoryIds. Without it a banner moved in the
         panel would keep its old slot until the next poll. */
      bg(productQueue().add(ev));
    } else if (/^category\./.test(ev.eventType)) {
      bg(es.syncCategories().then(done).catch(e => console.error('[ecwid] webhook category:', e.message)));
    } else if (/^(profile|payment|shipping)\./.test(ev.eventType)) {
      bg(es.syncSettings().then(done).catch(e => console.error('[ecwid] webhook settings:', e.message)));
    } else if (/^order\./.test(ev.eventType)) {
      bg(applyEcwidOrderEvent(ev).then(done).catch(e => console.error('[ecwid] webhook order:', e.message)));
    } else {
      console.log(`[ecwid] webhook ignored, unhandled type: ${ev.eventType}`);
    }
    return;
  }

  /* ---- admin sign-in (engine/admin-auth.mjs) ----------------------------
     Public, rate-limited, and every answer to a wrong email or password is
     the same. The session moves reset → enroll → full, or totp → full, and
     the cookie is replaced at each step. */
  if (u.pathname.startsWith('/api/admin-auth/')) {
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    const A = adminAuth();
    if (!A) return json(503, { error: 'admin-off', message: lang === 'en'
      ? 'The admin portal is not configured on this server.' : 'بوابة الإدارة غير مفعّلة على هذا الخادم.' });
    const step = u.pathname.slice('/api/admin-auth/'.length);
    const tok = readCookie(req, ADMIN_COOKIE);
    const M = {
      'bad-credentials': ['البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.'],
      locked: ['تم إيقاف الحساب مؤقتاً بعد محاولات خاطئة. حاول بعد ١٥ دقيقة.', 'Too many wrong attempts. Try again in 15 minutes.'],
      expired: ['انتهت صلاحية كلمة المرور المؤقتة. اطلب دعوة جديدة.', 'The temporary password has expired. Ask for a new invite.'],
      disabled: ['هذا الحساب معطّل. تواصل مع المسؤول الرئيسى.', 'This account is disabled. Contact the master admin.'],
      'bad-code': ['الكود غير صحيح. اكتب الكود الحالى من التطبيق.', 'That code is not right. Enter the current code from the app.'],
      'no-session': ['انتهت الجلسة. سجّل الدخول من جديد.', 'Your session ended. Please sign in again.'],
      'wrong-stage': ['انتهت الجلسة. سجّل الدخول من جديد.', 'Your session ended. Please sign in again.'],
      'too-short': ['يجب أن تتكون كلمة المرور من ١٢ حرفاً على الأقل.', 'The password must be at least 12 characters.'],
      'too-long': ['كلمة المرور طويلة جداً.', 'That password is too long.'],
      'contains-email': ['لا تستخدم بريدك داخل كلمة المرور.', 'Do not use your email name in the password.'],
      'too-common': ['كلمة المرور سهلة التخمين. اختر كلمة أخرى.', 'That password is too easy to guess. Choose another.'],
      'too-simple': ['استخدم أحرفاً متنوعة أكثر.', 'Use a wider mix of characters.'],
      'same-as-temporary': ['اختر كلمة مرور جديدة غير المؤقتة.', 'Choose a new password, not the temporary one.'],
    };
    const fail = (status, r) => {
      const key = r.error === 'weak-password' ? r.reason : r.error;
      const m = M[key] || M['no-session'];
      if (r.error === 'no-session' || r.error === 'wrong-stage') clearAdminCookie(res, req);
      return json(status, { error: r.error, reason: r.reason || null, message: lang === 'en' ? m[1] : m[0] });
    };
    const moved = r => { setAdminCookie(res, req, r.token, r.stage); return json(200, { ok: true, stage: r.stage, email: r.email }); };

    if (step === 'me' && req.method === 'GET') {
      const s = await adminSession(req);
      return json(200, s ? { email: s.email, stage: s.stage } : { stage: null });
    }
    if (step === 'logout' && req.method === 'POST') {
      await A.logout(tok); clearAdminCookie(res, req);
      return json(200, { ok: true });
    }
    if (req.method !== 'POST') return json(404, { error: 'not-found' });
    if (rateLimited('adm:' + clientIp(req))) return json(429, { error: 'too-many', message: lang === 'en' ? 'Too many requests. Wait a minute.' : 'طلبات كثيرة. انتظر دقيقة.' });
    let b; try { b = await readJson(req, 4000); } catch (e) { return json(400, { error: 'bad-request' }); }

    /* Invite (or reset) an admin. Either a signed-in admin, or the operator
       with SADKO_ADMIN_SECRET (tools/admin-invite.mjs), which is how the
       FIRST admin exists. The temporary password is in this response only. */
    if (step === 'invite') {
      /* The operator (SADKO_ADMIN_SECRET), or a MASTER admin. No other admin
         may invite, so no one can hand out more access than they have. A
         master re-invites only an account they may manage (admin-perms
         canManage): never the owner, and for a master who is not the owner,
         only the accounts they created. */
      const s = await adminSession(req);
      const by = bearerIsAdminSecret(req) ? 'operator' : (s && s.stage === 'full' && s.role === 'master' ? s.email : null);
      if (!by) return json(403, { error: 'forbidden', message: lang === 'en' ? 'Only a master admin can invite.' : 'المسؤول الرئيسى فقط يمكنه الدعوة.' });
      if (by !== 'operator') {
        const target = await A.info(b.email);
        if (target && !canManage({ email: s.email, role: s.role, owner: s.owner }, target))
          return json(403, { error: 'not-yours', message: lang === 'en' ? 'You cannot change this account.' : 'لا يمكنك تعديل هذا الحساب.' });
      }
      const r = await A.invite(b.email, by, { perms: b.perms || null });
      if (r.error) return json(400, { error: r.error, message: r.error === 'owner'
        ? (lang === 'en' ? 'The owner account cannot be re-invited from here.' : 'لا يمكن إعادة دعوة حساب المالك من هنا.')
        : (lang === 'en' ? 'Enter a valid email.' : 'اكتب بريداً صحيحاً.') });
      try { const c = catalogAdmin(); if (c) await c.log(by, 'admin.invite', r.email, null); } catch (e) {}
      return json(200, { ok: true, email: r.email, tempPassword: r.tempPassword, expiresAt: r.expiresAt });
    }
    /* Make an existing admin the MASTER (the one account no one else can
       remove or restrict). Operator only: tools/admin-invite.mjs --master. */
    if (step === 'master') {
      if (!bearerIsAdminSecret(req)) return json(403, { error: 'forbidden' });
      /* The operator makes an account the OWNER (tools/admin-invite.mjs --master):
         the way ownership moves, or the owner gets back in. */
      const r = await A.setOwner(b.email);
      if (r.error) return json(404, { error: r.error, message: 'No admin with that email. Invite them first.' });
      try { const c = catalogAdmin(); if (c) await c.log('operator', 'admin.owner', String(b.email).toLowerCase(), null); } catch (e) {}
      return json(200, { ok: true, email: String(b.email).trim().toLowerCase(), role: 'master', owner: true });
    }
    if (step === 'login') {
      const r = await A.login(b.email, b.password);
      return r.error ? fail(r.error === 'locked' ? 423 : 401, r) : moved(r);
    }
    if (step === 'reset') {
      const r = await A.resetPassword(tok, b.password);
      return r.error ? fail(r.error === 'weak-password' ? 400 : 401, r) : moved(r);
    }
    if (step === 'enroll/start') {
      const r = await A.startEnroll(tok);
      if (r.error) return fail(401, r);
      const qr = await QRCode.toString(r.otpauth, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      /* The key is shown as well, in groups of four, for an app that cannot scan. */
      return json(200, { ok: true, qr: 'data:image/svg+xml;base64,' + Buffer.from(qr).toString('base64'),
                         key: r.secret.replace(/(.{4})/g, '$1 ').trim() });
    }
    if (step === 'enroll/confirm') {
      const r = await A.confirmEnroll(tok, b.code);
      return r.error ? fail(r.error === 'bad-code' ? 400 : 401, r) : moved(r);
    }
    if (step === 'totp') {
      const r = await A.verifyTotp(tok, b.code);
      return r.error ? fail(r.error === 'bad-code' ? 400 : r.error === 'locked' ? 423 : 401, r) : moved(r);
    }
    return json(404, { error: 'not-found' });
  }

  /* Customer messages for the admin portal (fix8); needs the 'customers' section. */
  if (u.pathname === '/api/admin/messages' || u.pathname.startsWith('/api/admin/messages/')) {
    const sess = await adminSession(req);
    if (!sess || sess.stage !== 'full') return json(401, { error: 'no-admin' });
    if (!allowed(sess.role, sess.perms, 'customers', req.method !== 'GET' && req.method !== 'HEAD')) return json(403, { error: 'forbidden' });
    const db = await msgDb();
    if (u.pathname === '/api/admin/messages' && req.method === 'GET') {
      const st = u.searchParams.get('status') || '';
      const cols = 'ref,kind,created_at,name,phone,email,subject,body,status,mailed,mail_error';
      const rows = ['new', 'open', 'done'].includes(st)
        ? db.prepare('SELECT ' + cols + ' FROM messages WHERE status=? ORDER BY created_at DESC LIMIT 500').all(st)
        : db.prepare('SELECT ' + cols + ' FROM messages ORDER BY created_at DESC LIMIT 500').all();
      const E = process.env;
      return json(200, { items: rows, mail: !!(E.SADKO_SMTP_HOST && E.SADKO_SMTP_USER && E.SADKO_SMTP_PASS && E.SADKO_MAIL_TO) });
    }
    const mm = u.pathname.match(/^\/api\/admin\/messages\/(MSG-[0-9A-F]{6})(\/mail)?$/);
    if (!mm || req.method !== 'POST') return json(404, { error: 'not-found' });
    const row = db.prepare('SELECT * FROM messages WHERE ref=?').get(mm[1]);
    if (!row) return json(404, { error: 'not-found' });
    if (mm[2]) { const ok = await mailMessage(row.ref, row); return json(ok ? 200 : 502, ok ? { ok: true } : { error: 'mail-failed' }); }
    let b; try { b = await readJson(req, 2000); } catch (e) { return json(400, { error: 'bad-request' }); }
    const st = b && b.status;
    if (!['new', 'open', 'done'].includes(st)) return json(400, { error: 'bad-status' });
    db.prepare('UPDATE messages SET status=? WHERE ref=?').run(st, row.ref);
    return json(200, { ok: true });
  }

  if (u.pathname.startsWith('/api/admin/')) {
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    const db = accounts();
    const cadm = catalogAdmin();
    if (!db || !cadm) return json(503, { error: 'unavailable' });

    /* A FULL admin session, and nothing else. A session still in setup (new
       password or authenticator not done) opens none of these routes. */
    const sess = await adminSession(req);
    if (!sess || sess.stage !== 'full') return json(401, { error: 'no-admin', stage: sess ? sess.stage : null,
      message: lang === 'en' ? 'Sign in to the admin portal first.' : 'سجّل دخولك لبوابة الإدارة أولاً.' });
    /* Belt and braces against cross-site writes: the cookie is SameSite=Strict
       already, and a form or image cannot send a custom header. */
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-sadko-admin'] !== '1')
      return json(403, { error: 'bad-origin' });
    /* Per-section access (engine/admin-perms.mjs): view to read, edit to
       change; managing admins is the master's alone. Checked here for every
       route, so a section hidden in the portal cannot be reached directly. */
    const section = sectionOf(u.pathname.slice('/api/admin/'.length), req.method);
    if (!allowed(sess.role, sess.perms, section, req.method !== 'GET' && req.method !== 'HEAD'))
      return json(403, { error: 'no-access', section, message: lang === 'en'
        ? 'Your account does not have access to this. Ask the master admin.'
        : 'حسابك ليس له صلاحية لهذا. اطلب من المسؤول الرئيسى.' });
    const me = { email: sess.email, name: sess.email, role: sess.role, owner: !!sess.owner, perms: sess.perms };
    const actor = me.email;

    const needReason = l => json(400, { error: 'need-reason', message: l === 'en' ? 'Choose why the order was cancelled. "Other" needs a short note.' : 'اختر سبب إلغاء الطلب. اختيار «سبب آخر» يحتاج ملاحظة قصيرة.' });
    try {
      const rest = u.pathname.slice('/api/admin/'.length);   // e.g. "products", "products/adm-x"
      const seg = rest.split('/').filter(Boolean);

      /* who am I */
      if (rest === 'me' && req.method === 'GET')
        return json(200, { admin: true, email: me.email, role: me.role, owner: me.owner, perms: me.role === 'master' ? null : me.perms,
          sections: SECTIONS, ecwid: !!(ecwidApi() && ecwidApi().configured), storeId: ECWID_STORE_ID });

      /* ------- tickets: admins' requests to the developer (the owner) -------
         sectionOf maps every tickets route to 'any'. Who may see a ticket is
         decided ONLY by viewerRole (owner, or the reporter whose account is
         not newer than the ticket); anyone else gets 404, masters included. */
      if (seg[0] === 'tickets') {
        const TK = adminTickets();
        if (!TK) return json(503, { error: 'unavailable', message: lang === 'en' ? 'Tickets are unavailable right now.' : 'التذاكر غير متاحة الآن.' });
        const EN = lang === 'en';
        const MSG = {
          'bad-input': EN ? 'Check the fields and try again.' : 'راجع البيانات وحاول مرة أخرى.',
          'not-allowed': EN ? 'This action is not available on this ticket now.' : 'هذا الإجراء غير متاح لهذه التذكرة الآن.',
          'not-found': EN ? 'Ticket not found.' : 'التذكرة غير موجودة.',
          'too-many-files': EN ? 'A ticket can have at most 3 screenshots.' : 'الحد الأقصى ٣ صور لكل تذكرة.',
          'too-large': EN ? 'Image must be under 3MB.' : 'يجب أن يكون حجم الصورة أقل من ٣ ميجا.',
          'bad-image': EN ? 'Send a PNG, JPG or WebP image.' : 'أرسل صورة PNG أو JPG أو WebP.',
          'closed': EN ? 'This ticket is closed.' : 'هذه التذكرة مغلقة.',
          'owner-only': EN ? 'Only the owner sees every ticket.' : 'المالك وحده يرى كل التذاكر.',
        };
        const STATUS = { 'bad-input': 400, 'bad-image': 400, 'not-allowed': 403, 'owner-only': 403, 'not-found': 404, 'too-many-files': 409, 'closed': 409, 'too-large': 413 };
        const fail = code => json(STATUS[code] || 400, { error: code, message: MSG[code] || MSG['bad-input'] });
        const meT = { email: me.email, owner: me.owner };
        /* A JSON body, or null after answering: too large → 413, unreadable → 400. */
        const body = async limit => {
          try { const b = await readJson(req, limit); return b && typeof b === 'object' ? b : {}; }
          catch (e) { fail(e && e.message === 'too-large' ? 'too-large' : 'bad-input'); return null; }
        };
        /* Tickets older than this admin's account belong to whoever held the
           email before (removed, then invited again): never listed or counted. */
        const mySince = async () => {
          const acc = adminAuth() ? await adminAuth().info(me.email) : null;
          return (acc && acc.createdAt) || '9999';
        };

        if (seg.length === 1 && req.method === 'GET') {
          const scope = u.searchParams.get('scope') || 'mine';
          if (scope === 'all') {
            if (!me.owner) return fail('owner-only');
            return json(200, { tickets: await TK.list({ status: u.searchParams.get('status') || 'open' }) });
          }
          return json(200, { tickets: await TK.list({ reporter: me.email, status: 'all', since: await mySince() }) });
        }
        if (seg.length === 1 && req.method === 'POST') {
          const b = await body(20000); if (!b) return;
          const r = await TK.create({ title: b.title, body: b.body, type: b.type, priority: b.priority, page: b.page, reporter: me.email });
          return r.error ? fail(r.error) : json(200, { ok: true, id: r.id });
        }
        if (seg.length === 2 && seg[1] === 'counts' && req.method === 'GET')
          return json(200, await TK.counts({ owner: me.owner, email: me.email, since: me.owner ? null : await mySince() }));

        /* every route below is about one ticket */
        if (!/^\d+$/.test(seg[1] || '')) return fail('not-found');
        const ticket = await TK.get(seg[1]);
        const A = adminAuth();
        const account = ticket && !me.owner && A ? await A.info(ticket.reporter) : null;
        const role = viewerRole(ticket, meT, account);
        if (!role) return fail('not-found');

        if (seg.length === 2 && req.method === 'GET') {
          const d = await TK.detail(ticket.id);
          return json(200, { ...d, role, allowed: allowedActions(d.ticket, role) });
        }
        if (seg.length === 3 && seg[2] === 'act' && req.method === 'POST') {
          const b = await body(20000); if (!b) return;
          const r = await TK.act(ticket.id, role, b, me.email);
          return r.error ? fail(r.error) : json(200, { ok: true, ticket: r.ticket, allowed: allowedActions(r.ticket, role) });
        }
        if (seg.length === 3 && seg[2] === 'files' && req.method === 'POST') {
          const b = await body(4_400_000); if (!b) return;
          const m = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
          if (!m) return fail('bad-image');
          const r = await TK.addFile(ticket.id, { mime: m[1], bytes: Buffer.from(m[3], 'base64'), actor: me.email });
          return r.error ? fail(r.error) : json(200, { ok: true, id: r.id });
        }
        if (seg.length === 4 && seg[2] === 'files' && /^\d+$/.test(seg[3]) && req.method === 'GET') {
          const f = await TK.file(ticket.id, seg[3]);
          if (!f) return fail('not-found');
          res.statusCode = 200;
          res.setHeader('content-type', f.mime);
          res.setHeader('cache-control', 'private, no-store');
          return res.end(Buffer.from(f.bytes));
        }
        return fail('not-found');
      }

      /* dashboard overview */
      /* Delivery classes, for the owner to review: how many products fall in
         each size band, every product that could not be classed and why, and
         any Ecwid shipping method the rate card could not read. Read-only —
         a wrong class is fixed by correcting the product in Ecwid. */
      if (rest === 'delivery-classes' && req.method === 'GET') {
        let catalogue = [];
        try { catalogue = await ecwidSource().catalogBase(); } catch (e) {}
        const st = ecwidStore();
        const cats = new Map(((st && await st.allCategories()) || []).map(c => [String(c.id), c.name || c.title || '']));
        const counts = { small: 0, medium: 0, large: 0, xl: 0, craft: 0, none: 0 };
        const unclassified = [], products = [];
        for (const p of catalogue) {
          const cat = cats.get(String(p.categoryId)) || '';
          const r = sizeClassOf(p, cat);
          counts[r.cls || 'none']++;
          products.push({ id: p.id, title: p.title, cls: r.cls, why: r.why });
          if (!r.cls) unclassified.push({ id: p.id, title: p.title, category: cat, why: r.why });
        }
        const card = rateCard((st && await st.allShippingMethods()) || []);
        return json(200, { counts, unclassified, products,
                           problems: card ? card.problems : [{ title: '-', code: 'no-rates' }] });
      }

      if (rest === 'overview' && req.method === 'GET') {
        const api = ecwidApi(), st = ecwidStore();
        const safe = p => p.then(v => v, () => null);
        const products = st ? (await st.allProducts()).filter(p => !isAdProduct(p)) : [];
        const [allOrders, awaiting, coupons, leftovers] = await Promise.all([
          api && api.configured ? safe(api.listOrders({ limit: 1 })) : null,
          api && api.configured ? safe(api.listOrders({ limit: 1, fulfillmentStatus: 'AWAITING_PROCESSING' })) : null,
          api && api.configured ? safe(api.listCoupons()) : null,
          safe(cadm.leftovers()),
        ]);
        const an = analytics();
        /* The dashboard is open to every admin, so each part is included only
           for an admin who may view its section. */
        const can = s => allowed(me.role, me.perms, s, false);
        return json(200, {
          ecwidConnected: !!(api && api.configured),
          products: can('products') ? { total: products.length, on: products.filter(p => p.enabled !== false).length,
                      off: products.filter(p => p.enabled === false).length,
                      out: products.filter(p => p.stockTracked && Number(p.quantity) <= 0).length } : null,
          orders: can('orders') ? { total: allOrders ? allOrders.total : null, awaiting: awaiting ? awaiting.total : null,
                    pending: st ? (await st.pendingPushes()).length : 0, parked: st ? (await st.failedPushes()).length : 0 } : null,
          coupons: can('coupons') && coupons ? { total: coupons.length, active: coupons.filter(c => c.status === 'ACTIVE').length } : null,
          accounts: can('customers') ? await db.adminOverview() : null,
          funnel: can('products') && an ? await an.funnel() : null,
          leftovers: can('products') && leftovers ? leftovers.overrides.length + leftovers.custom.length + leftovers.hidden.length + (leftovers.promos ? 1 : 0) : 0,
          audit: can('activity') ? await cadm.audit(10) : null,
        });
      }

      /* ======== the store, straight from Ecwid ========================
         Nothing below keeps a copy: reads come from Ecwid (or the mirror,
         which is Ecwid's cache), writes go to Ecwid, and the mirror is told
         to catch up at once rather than on the next poll. */
      const needEcwid = () => {
        const api = ecwidApi();
        return api && api.configured ? api : null;
      };
      const ecwidDown = () => json(503, { error: 'ecwid-off', message: lang === 'en'
        ? 'Ecwid is not connected on this server.' : 'إكويد غير متصل على هذا الخادم.' });
      const ecwidFailed = e => json(502, { error: 'ecwid-error', message: (lang === 'en'
        ? 'Ecwid refused the change: ' : 'رفض إكويد التعديل: ') + String((e && e.message) || e).slice(0, 200) });
      const FORM_MSG = {
        'bad-title': ['اكتب اسم المنتج.', 'Enter the product name.'],
        'bad-price': ['السعر غير صحيح.', 'That price is not valid.'],
        'was-below-price': ['يجب أن يكون السعر قبل الخصم أعلى من السعر الحالى.', 'The was-price must be higher than the price.'],
        'bad-quantity': ['يجب أن تكون الكمية عدداً صحيحاً.', 'Stock must be a whole number.'],
        'bad-category': ['اختر القسم.', 'Choose a category.'],
        'bad-code': ['الكود من ٣ إلى ٤٠ حرفاً أو رقماً، بدون مسافات.', 'Codes are 3 to 40 letters or digits, no spaces.'],
        'bad-type': ['نوع الخصم غير معروف.', 'Unknown discount type.'],
        'bad-discount': ['قيمة الخصم غير صحيحة (النسبة حتى ١٠٠٪).', 'The discount is not valid (percent up to 100).'],
        'bad-min': ['الحد الأدنى للطلب غير صحيح.', 'The minimum order is not valid.'],
        'bad-dates': ['تاريخ النهاية قبل تاريخ البداية.', 'The end date is before the start date.'],
        'bad-destination': ['اختر وجهة الإعلان.', 'Choose where the ad links to.'],
        'bad-image': ['أرسل صورة PNG أو JPG أو WebP أقل من ٣ ميجا.', 'Send a PNG, JPG or WebP image under 3 MB.'],
        'wrong-shape': ['شكل الصورة لا يناسب هذا المكان.', 'The picture is the wrong shape for this place.'],
        'too-small': ['الصورة صغيرة جداً لهذا المكان.', 'The picture is too small for this place.'],
        'no-folder': ['جهّز مجلدات الإعلانات أولاً.', 'Set up the ad folders first.'],
      };
      const formErr = (code, extra) => json(400, { error: code, ...(extra || {}),
        message: (FORM_MSG[code] || [code, code])[lang === 'en' ? 1 : 0] });

      /* ------- products ------- */
      if (seg[0] === 'store' && seg[1] === 'products' && seg.length === 2 && req.method === 'GET') {
        const st = ecwidStore();
        if (!st) return ecwidDown();
        const q = (u.searchParams.get('q') || '').trim().toLowerCase();
        const cat = (u.searchParams.get('cat') || '').trim();
        const view = u.searchParams.get('view') || 'all';
        const page = Math.max(1, +u.searchParams.get('page') || 1);
        const per = Math.min(100, Math.max(10, +u.searchParams.get('per') || 30));
        let rows = (await st.allProducts()).filter(p => !isAdProduct(p));
        if (view === 'on') rows = rows.filter(p => p.enabled !== false);
        else if (view === 'off') rows = rows.filter(p => p.enabled === false);
        else if (view === 'out') rows = rows.filter(p => p.stockTracked && Number(p.quantity) <= 0);
        else if (view === 'badge') rows = rows.filter(p => p.badge);
        else if (view === 'sale') rows = rows.filter(p => p.compareToPrice);
        if (cat) rows = rows.filter(p => String(p.categoryId) === cat || (p.categoryIds || []).map(String).includes(cat));
        if (q) rows = rows.filter(p => (String(p.title) + ' ' + p.id + ' ' + (p.sku || '')).toLowerCase().includes(q));
        const an = analytics();
        const stat = an ? await an.productStatsMap() : {};
        const total = rows.length;
        return json(200, { total, page, per, pages: Math.max(1, Math.ceil(total / per)),
          products: rows.slice((page - 1) * per, page * per).map(p => ({
            id: p.id, title: p.title, price: p.price, compareToPrice: p.compareToPrice, image: p.image,
            categoryId: p.categoryId, enabled: p.enabled !== false, badge: p.badge || null, sku: p.sku || '',
            stockTracked: !!p.stockTracked, quantity: p.quantity ?? null, inStock: p.inStock !== false,
            stats: stat[String(p.id)] ? { views: stat[p.id].view || 0, carts: stat[p.id].add_to_cart || 0, purchases: stat[p.id].purchase || 0 } : null,
          })) });
      }
      if (seg[0] === 'store' && seg[1] === 'products' && seg[2] && seg.length === 3) {
        const api = needEcwid(); if (!api) return ecwidDown();
        const id = decodeURIComponent(seg[2]);
        if (req.method === 'GET') {
          let p; try { p = await api.getProduct(id); } catch (e) { return ecwidFailed(e); }
          if (!p) return json(404, { error: 'not-found' });
          return json(200, { product: {
            id: String(p.id), title: p.name || '', price: p.price ?? null,
            compareToPrice: p.compareToPrice > 0 ? p.compareToPrice : null,
            description: p.description || '', enabled: p.enabled !== false,
            badge: (p.ribbon && p.ribbon.text) || '', quantity: p.unlimited ? null : (p.quantity ?? null),
            categoryId: p.defaultCategoryId ? String(p.defaultCategoryId) : String((p.categoryIds || [])[0] || ''),
            image: p.imageUrl || p.hdThumbnailUrl || '', sku: p.sku || '', ecwidUrl: p.url || '',
          } });
        }
        if (req.method === 'PATCH') {
          const b = await readJson(req, 80000);
          const patch = productPatch(b || {});
          if (patch.error) return formErr(patch.error);
          if (!Object.keys(patch).length) return json(200, { ok: true });
          try { await api.updateProduct(id, patch); } catch (e) { return ecwidFailed(e); }
          await refreshProduct(id);
          await cadm.log(actor, 'ecwid.product.edit', id, Object.keys(patch));
          return json(200, { ok: true });
        }
      }
      if (seg[0] === 'store' && seg[1] === 'products' && seg[2] && seg[3] === 'image' && req.method === 'POST') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const id = decodeURIComponent(seg[2]);
        const img = decodeImage((await readJson(req, 6_000_000)).data);
        if (!img) return formErr('bad-image');
        try { await api.uploadProductImage(id, img.buf, img.mime); } catch (e) { return ecwidFailed(e); }
        await refreshProduct(id);
        await cadm.log(actor, 'ecwid.product.image', id, { bytes: img.buf.length });
        return json(200, { ok: true });
      }

      /* ------- leftovers of the retired product overlay ------- */
      if (rest === 'leftovers' && req.method === 'GET') {
        const l = await cadm.leftovers();
        const st = ecwidStore();
        const titles = new Map(st ? (await st.allProducts()).map(p => [String(p.id), p.title]) : []);
        return json(200, { ...l,
          overrides: l.overrides.map(o => ({ ...o, title: titles.get(o.id) || null })),
          hidden: l.hidden.map(id => ({ id, title: titles.get(id) || null })) });
      }
      if (rest === 'leftovers/discard' && req.method === 'POST') {
        const b = await readJson(req, 2000);
        try { await cadm.discard(String(b.kind || ''), actor); } catch (e) { return json(400, { error: 'bad-kind' }); }
        return json(200, { ok: true });
      }

      /* ------- orders ------- */
      if (seg[0] === 'store' && seg[1] === 'orders' && seg.length === 2 && req.method === 'GET') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const page = Math.max(1, +u.searchParams.get('page') || 1), per = 25;
        const status = u.searchParams.get('status') || '';
        let r;
        try {
          r = await api.listOrders({ offset: (page - 1) * per, limit: per, keywords: (u.searchParams.get('q') || '').trim() || undefined,
                                     fulfillmentStatus: FULFILMENT_STATUSES.includes(status) ? status : undefined });
        } catch (e) { return ecwidFailed(e); }
        const st = ecwidStore();
        /* What has not reached Ecwid yet only exists here, so it is shown
           separately: someone has to ring those customers. */
        const local = async row => {
          const o = (db ? await db.orderByRefAny(row.ref) : null) || (st ? await st.getGuestOrder(row.ref) : null);
          return { ref: row.ref, attempts: row.attempts, lastError: row.last_error || null, nextAttemptAt: row.next_attempt_at || null,
                   name: o && o.delivery ? o.delivery.name : null, phone: o && o.delivery ? o.delivery.phone : null,
                   total: o ? (o.totals && o.totals.grandTotal != null ? o.totals.grandTotal : o.subtotal) : null, createdAt: o ? o.createdAt : null };
        };
        return json(200, {
          total: (r && r.total) || 0, page, pages: Math.max(1, Math.ceil(((r && r.total) || 0) / per)),
          orders: ((r && r.items) || []).map(o => ({ ...adminOrder(o), cancel: CARE && isOff(o) ? CARE.reason(o.id) : null, off: isOff(o) })),
          statuses: { fulfillment: FULFILMENT_STATUSES, payment: PAYMENT_STATUSES },
          queue: st ? { pending: await Promise.all((await st.pendingPushes()).map(local)),
                        parked: await Promise.all((await st.failedPushes()).map(local)) } : { pending: [], parked: [] },
        });
      }
      /* Orders cancelled in Ecwid itself carry no reason: listed here so staff
         can add one. */
      if (rest === 'store/orders/cancelled') {
        const api = needEcwid(); if (!api) return ecwidDown();
        if (!CARE) return json(503, { error: 'unavailable' });
        if (req.method === 'GET') {
          const t = Math.floor(Date.now() / 1000); let l;
          try { l = await api.ordersBetween(t - 60 * 86400, t); } catch (e) { return ecwidFailed(e); }
          const known = CARE.reasons(), real = l.filter(o => o.paymentStatus !== 'INCOMPLETE'), off = real.filter(isOff), missing = off.filter(o => !known.has(String(o.id)));
          return json(200, { days: 60, all: real.length, cancelled: off.length, missing: missing.length,
            orders: missing.sort((a, b) => String(b.createDate).localeCompare(String(a.createDate))).slice(0, 100).map(o => adminOrder(o)) });
        }
        if (req.method === 'POST') {
          const b = await readJson(req, 4000), r = cleanReason(b.reason, b.note);
          if (!r) return needReason(lang);
          let o; try { o = await api.getOrder(String(b.id || '')); } catch (e) { return ecwidFailed(e); }
          if (!o || !isOff(o)) return json(409, { error: 'not-cancelled', message: lang === 'en' ? 'This order is not cancelled.' : 'هذا الطلب غير ملغى.' });
          CARE.setReason(o.id, r, actor); await cadm.log(actor, 'ecwid.order.cancel-reason', String(o.id), r);
          return json(200, { ok: true });
        }
      }
      if (seg[0] === 'store' && seg[1] === 'orders' && seg[2] && seg.length === 3) {
        const api = needEcwid(); if (!api) return ecwidDown();
        const id = decodeURIComponent(seg[2]);
        if (req.method === 'GET') {
          let o; try { o = await api.getOrder(id); } catch (e) { return ecwidFailed(e); }
          return o ? json(200, { order: { ...adminOrder(o, true), off: isOff(o), cancel: CARE ? CARE.reason(o.id) : null } }) : json(404, { error: 'not-found' });
        }
        if (req.method === 'PATCH') {
          const b = await readJson(req, 8000);
          const patch = {};
          if (FULFILMENT_STATUSES.includes(b.fulfillmentStatus)) patch.fulfillmentStatus = b.fulfillmentStatus;
          if (PAYMENT_STATUSES.includes(b.paymentStatus)) patch.paymentStatus = b.paymentStatus;
          if ('trackingNumber' in b) patch.trackingNumber = String(b.trackingNumber || '').trim().slice(0, 80);
          if ('privateAdminNotes' in b) patch.privateAdminNotes = String(b.privateAdminNotes || '').slice(0, 4000);
          if (!Object.keys(patch).length) return json(200, { ok: true });
          /* Cancelling needs a reason (engine/order-care.mjs). An order that was
             already cancelled without one can still be edited. */
          const reason = cleanReason(b.cancelReason, b.cancelNote); let off = false;
          if (CARE) {
            let was; try { was = await api.getOrder(id); } catch (e) { return ecwidFailed(e); }
            if (!was) return json(404, { error: 'not-found' });
            off = isOff({ ...was, ...patch });
            if (off && !reason && (!isOff(was) || b.cancelReason)) return needReason(lang);
          }
          try { await api.updateOrder(id, patch); } catch (e) { return ecwidFailed(e); }
          if (CARE) { if (off && reason) CARE.setReason(id, reason, actor); else if (!off) CARE.clearReason(id); }
          /* The customer's own order page reads the site's copy of a site
             order, so it is brought up to date now, as the webhook would. */
          try { await applyEcwidOrderEvent({ entityId: id }); } catch (e) {}
          let o = null; try { o = await api.getOrder(id); } catch (e) {}
          if (o && o.externalOrderId) await forgetRemoteOrders(o.externalOrderId);
          await cadm.log(actor, 'ecwid.order.edit', id, off && reason ? { ...patch, cancelReason: reason.reason } : patch);
          return json(200, { ok: true, order: o ? adminOrder(o, true) : null });
        }
      }

      /* ------- reviews ------- */
      if (seg[0] === 'reviews') {
        if (!CARE) return json(503, { error: 'unavailable' });
        if (rest === 'reviews' && req.method === 'GET') return json(200, { items: CARE.list(), mail: reviewMailOn() });
        if (rest === 'reviews/asks' && req.method === 'GET') {
          let l; try { l = await deliveredOrders(); } catch (e) { return ecwidFailed(e); }
          return json(200, { orders: l.slice(0, 100).map(o => { const a = CARE.ask(o.id), x = adminOrder(o);
            return { id: x.id, number: x.number, ref: x.ref, createdAt: x.createdAt, name: x.name, mobile: egyptMobile(x.phone), items: (o.items || []).map(i => cleanName(i.name)).slice(0, 3),
                     link: REVIEW_PAGE + a.token, askedAt: a.asked_at, via: a.via, reviewed: CARE.ofOrder(o.id).length }; }) });
        }
        if (seg[1] === 'asks' && seg[2] && seg.length === 3 && req.method === 'POST') {
          const b = await readJson(req, 1000), id = decodeURIComponent(seg[2]);
          CARE.markAsked(id, b.via === 'copy' ? 'copy' : 'whatsapp'); await cadm.log(actor, 'review.asked', id, {});
          return json(200, { ok: true });
        }
        if (/^\d+$/.test(seg[1] || '') && seg.length === 2 && req.method === 'POST') {
          const b = await readJson(req, 1000);
          if (!CARE.setStatus(seg[1], b.status, actor)) return json(400, { error: 'bad-status' });
          await cadm.log(actor, 'review.' + b.status, seg[1], {});
          return json(200, { ok: true });
        }
        return json(404, { error: 'not-found' });
      }

      /* ------- customers ------- */
      if (seg[0] === 'store' && seg[1] === 'customers' && seg.length === 2 && req.method === 'GET') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const page = Math.max(1, +u.searchParams.get('page') || 1), per = 30;
        let r;
        try { r = await api.listCustomers({ offset: (page - 1) * per, limit: per, keyword: (u.searchParams.get('q') || '').trim() || undefined }); }
        catch (e) { return ecwidFailed(e); }
        const logins = new Set((await db.listUsersAdmin()).map(x => String(x.email || '').toLowerCase()));
        return json(200, { total: (r && r.total) || 0, page, pages: Math.max(1, Math.ceil(((r && r.total) || 0) / per)),
          customers: ((r && r.items) || []).map(c => ({
            id: String(c.id), name: c.name || (c.billingPerson && c.billingPerson.name) || '', email: c.email || '',
            phone: (c.billingPerson && c.billingPerson.phone) || ((c.shippingAddresses || [])[0] || {}).phone || '',
            orders: c.totalOrderCount ?? c.salesCount ?? null, since: c.registered || c.createDate || null,
            websiteLogin: logins.has(String(c.email || '').toLowerCase()),
          })) });
      }

      /* ------- coupons ------- */
      if (seg[0] === 'store' && seg[1] === 'coupons') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const shape = c => ({ id: String(c.id), name: c.name || '', code: c.code, type: c.discountType, discount: c.discount,
          status: c.status, from: c.launchDate || null, to: c.expirationDate || null, minSubtotal: c.totalLimit || null,
          usesLimit: c.usesLimit, used: c.orderCount || 0 });
        if (seg.length === 2 && req.method === 'GET') {
          try { return json(200, { coupons: (await api.listCoupons()).map(shape) }); } catch (e) { return ecwidFailed(e); }
        }
        if (seg.length === 2 && req.method === 'POST') {
          const p = couponPayload(await readJson(req, 8000));
          if (p.error) return formErr(p.error);
          try { const r = await api.createCoupon(p); await cadm.log(actor, 'ecwid.coupon.create', p.code, null); return json(200, { ok: true, id: r && r.id }); }
          catch (e) { return ecwidFailed(e); }
        }
        const id = seg[2] && decodeURIComponent(seg[2]);
        if (id && req.method === 'PUT') {
          const b = await readJson(req, 8000);
          /* Pause / resume on its own, or the whole form. */
          const p = Object.keys(b || {}).length === 1 && b.status ? { status: b.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE' } : couponPayload(b);
          if (p.error) return formErr(p.error);
          try { await api.updateCoupon(id, p); } catch (e) { return ecwidFailed(e); }
          await cadm.log(actor, 'ecwid.coupon.edit', id, p.status ? { status: p.status } : null);
          return json(200, { ok: true });
        }
        if (id && req.method === 'DELETE') {
          try { await api.deleteCoupon(id); } catch (e) { return ecwidFailed(e); }
          await cadm.log(actor, 'ecwid.coupon.delete', id, null);
          return json(200, { ok: true });
        }
      }

      /* ------- payment methods ------- */
      if (seg[0] === 'store' && seg[1] === 'payments') {
        const api = needEcwid(); if (!api) return ecwidDown();
        if (seg.length === 2 && req.method === 'GET') {
          let list; try { list = await api.listPaymentOptions(); } catch (e) { return ecwidFailed(e); }
          return json(200, { methods: list.map(m => ({
            id: String(m.id), title: m.checkoutTitle || m.paymentProcessorTitle || '', enabled: m.enabled !== false,
            instructions: htmlToText(m.instructionsForCustomer && m.instructionsForCustomer.instructions),
            kind: m.paymentProcessorTitle || m.appClientId || '',
            /* Ecwid's default name for a method nobody named: the site hides it. */
            placeholder: /custom payment method name/i.test(m.checkoutTitle || ''),
          })) });
        }
        if (seg[2] && req.method === 'PATCH') {
          const p = paymentPatch(await readJson(req, 8000));
          try { await api.updatePaymentOption(decodeURIComponent(seg[2]), p); } catch (e) { return ecwidFailed(e); }
          try { await ecwidSync().syncSettings(); ecwidSource().invalidate(); } catch (e) {}
          await cadm.log(actor, 'ecwid.payment.edit', seg[2], p);
          return json(200, { ok: true });
        }
      }

      /* ------- delivery methods ------- */
      if (seg[0] === 'store' && seg[1] === 'delivery') {
        const api = needEcwid(); if (!api) return ecwidDown();
        if (seg.length === 2 && req.method === 'GET') {
          let list; try { list = await api.listShippingOptions(); } catch (e) { return ecwidFailed(e); }
          return json(200, { methods: list.map(m => {
            const flat = m.flatRate && m.flatRate.rate != null ? m.flatRate.rate : null;
            const table = m.ratesTable && Array.isArray(m.ratesTable.rates) ? m.ratesTable.rates.length : 0;
            return { id: String(m.id), title: m.title || '', enabled: m.enabled !== false,
                     how: flat != null ? 'flat' : table ? 'table' : (m.ratesCalculationType || m.fulfilmentType || ''),
                     flat, tableRows: table, zone: (m.destinationZone && m.destinationZone.name) || null,
                     minSubtotal: m.minimumOrderSubtotal || null, days: m.deliveryTimeDays || null };
          }) });
        }
        if (seg[2] && req.method === 'PATCH') {
          const b = await readJson(req, 2000);
          try { await api.updateShippingOption(decodeURIComponent(seg[2]), { enabled: !!b.enabled }); } catch (e) { return ecwidFailed(e); }
          try { await ecwidSync().syncSettings(); ecwidSource().invalidate(); } catch (e) {}
          await cadm.log(actor, 'ecwid.delivery.toggle', seg[2], { enabled: !!b.enabled });
          return json(200, { ok: true });
        }
      }

      /* ------- ads (Ecwid ad folders) ------- */
      if (seg[0] === 'ads') {
        const api = needEcwid(); if (!api) return ecwidDown();
        if (AD_SLOTS.some(s => !ECWID_AD_FOLDERS[s])) await loadAdFolderSettings();
        const st = ecwidStore();
        const slotOfAd = async id => {
          for (const s of AD_SLOTS) {
            if (!ECWID_AD_FOLDERS[s]) continue;
            if ((await api.listCategoryProductIds(ECWID_AD_FOLDERS[s])).includes(String(id))) return s;
          }
          return null;
        };
        if (seg.length === 1 && req.method === 'GET') {
          const slots = {};
          try {
            for (const s of AD_SLOTS) slots[s] = ECWID_AD_FOLDERS[s] ? await adsInFolder(api, s) : null;
          } catch (e) { return ecwidFailed(e); }
          const cats = st ? (await st.allCategories()).map(c => ({ id: String(c.id), name: c.name || '', parentId: c.parentId ? String(c.parentId) : null })) : [];
          return json(200, {
            folders: Object.fromEntries(AD_SLOTS.map(s => [s, ECWID_AD_FOLDERS[s] ? { id: ECWID_AD_FOLDERS[s], from: ENV_AD_FOLDERS[s] ? 'env' : 'portal' } : null])),
            slots, shapes: AD_SHAPES, categories: cats,
            pages: ['shop', 'contact', 'delivery', 'finder', 'care', 'about', 'showrooms', 'warranty', 'index'],
          });
        }
        if (rest === 'ads/setup' && req.method === 'POST') {
          const saved = (await cadm.getSetting(AD_FOLDERS_KEY, {})) || {};
          const NAMES = { hero: 'إعلانات · البانر الرئيسى', wide: 'إعلانات · عريض', square: 'إعلانات · مربع' };
          try {
            for (const s of AD_SLOTS) {
              if (ECWID_AD_FOLDERS[s]) continue;
              const r = await api.createCategory({ name: NAMES[s], enabled: false });
              if (r && r.id) { saved[s] = String(r.id); ECWID_AD_FOLDERS[s] = String(r.id); }
            }
          } catch (e) { return ecwidFailed(e); }
          await cadm.setSetting(AD_FOLDERS_KEY, saved, actor);
          try { await ecwidSync().syncAdFolders(); catalogueChanged(); } catch (e) {}
          return json(200, { ok: true, folders: ECWID_AD_FOLDERS });
        }
        if (rest === 'ads/preview' && req.method === 'GET') {
          const payload = await servedPromos();
          const promos = (payload && payload.promos) || [];
          const cat = String(u.searchParams.get('cat') || '');
          const cats = st ? await st.allCategories() : [];
          const fam = {};
          if (cat) { fam[cat] = true; let grew = true; while (grew) { grew = false; for (const c of cats) if (c.parentId && fam[String(c.parentId)] && !fam[String(c.id)]) { fam[String(c.id)] = true; grew = true; } } }
          const byId = new Map((st ? await st.allProducts() : []).map(p => [String(p.id), p]));
          const slim = p => ({ id: p.id, slot: p.slot, art: p.art, image: p.image, href: p.href, title: p.title, source: p.source || 'local' });
          const asSlot = p => p.slot === 'hero' ? 'hero' : (p.art === 'wide' || p.slot === 'wide') ? 'wide' : 'square';
          return json(200, {
            source: payload ? payload.source : 'local',
            shop: { hero: promos.filter(p => asSlot(p) === 'hero').map(slim), wide: promos.filter(p => asSlot(p) === 'wide').map(slim),
                    square: promos.filter(p => asSlot(p) === 'square').map(slim) },
            category: cat ? adPagePreview(promos.map(p => ({ ...p, slot: asSlot(p) })), cat, fam,
              id => (byId.get(String(id)) || {}).categoryId || null).map(slim) : [],
          });
        }
        if (seg.length === 1 && req.method === 'POST') {
          const b = await readJson(req, 6_000_000);
          const slot = AD_SLOTS.includes(b.slot) ? b.slot : null;
          if (!slot || !ECWID_AD_FOLDERS[slot]) return formErr('no-folder');
          const dest = cleanDestination(b.dest || {});
          if (!dest) return formErr('bad-destination');
          const img = decodeImage(b.image);
          if (!img) return formErr('bad-image');
          const shape = shapeProblem(slot, imageSize(img.buf));
          if (shape) return formErr(shape, { want: AD_SHAPES[slot].label });
          let created;
          try {
            const n = (await api.listCategoryProductIds(ECWID_AD_FOLDERS[slot])).length + 1;
            created = await api.createProduct({ name: adName(slot, n), sku: adSku(dest), price: 0,
              /* Disabled, like every advert: so it never shows in Ecwid's own
                 storefront. banners() deliberately does not require enabled. */
              enabled: false,
              categoryIds: [Number(ECWID_AD_FOLDERS[slot])], description: adDescription(b.ar, b.en) });
            await api.uploadProductImage(created.id, img.buf, img.mime);
          } catch (e) { return ecwidFailed(e); }
          await afterAdChange(created.id);
          await cadm.log(actor, 'ecwid.ad.create', String(created.id), { slot, dest });
          return json(200, { ok: true, id: String(created.id) });
        }
        const adId = seg[1] && decodeURIComponent(seg[1]);
        if (adId && seg.length === 2 && req.method === 'PATCH') {
          const b = await readJson(req, 6_000_000);
          const patch = {};
          if (b.dest) { const d = cleanDestination(b.dest); if (!d) return formErr('bad-destination'); patch.sku = adSku(d); }
          if ('ar' in b || 'en' in b) patch.description = adDescription(b.ar, b.en);
          const img = b.image ? decodeImage(b.image) : null;
          if (b.image && !img) return formErr('bad-image');
          try {
            if (img) {
              const slot = await slotOfAd(adId);
              const shape = shapeProblem(slot, imageSize(img.buf));
              if (shape) return formErr(shape, { want: AD_SHAPES[slot].label });
            }
            if (Object.keys(patch).length) await api.updateProduct(adId, patch);
            if (img) await api.uploadProductImage(adId, img.buf, img.mime);
          } catch (e) { return ecwidFailed(e); }
          await afterAdChange(adId);
          await cadm.log(actor, 'ecwid.ad.edit', adId, Object.keys(patch).concat(img ? ['image'] : []));
          return json(200, { ok: true });
        }
        if (adId && seg[2] === 'move' && req.method === 'POST') {
          const dir = (await readJson(req, 200)).dir === -1 ? -1 : 1;
          try {
            const slot = await slotOfAd(adId);
            if (!slot) return json(404, { error: 'not-found' });
            const list = await adsInFolder(api, slot);
            const i = list.findIndex(a => a.id === String(adId)), j = i + dir;
            if (i < 0 || j < 0 || j >= list.length) return json(200, { ok: true });
            [list[i], list[j]] = [list[j], list[i]];
            /* The number in the name IS the position; renumber the slot. */
            for (let k = 0; k < list.length; k++)
              if (list[k].name !== adName(slot, k + 1)) await api.updateProduct(list[k].id, { name: adName(slot, k + 1) });
          } catch (e) { return ecwidFailed(e); }
          await afterAdChange(adId);
          await cadm.log(actor, 'ecwid.ad.move', adId, { dir });
          return json(200, { ok: true });
        }
        if (adId && seg.length === 2 && req.method === 'DELETE') {
          try { await api.deleteProduct(adId); } catch (e) { return ecwidFailed(e); }
          try { if (st) await st.deleteProduct(adId); } catch (e) {}
          await afterAdChange(null);
          await cadm.log(actor, 'ecwid.ad.delete', adId, null);
          return json(200, { ok: true });
        }
      }

      /* ------- admins (the master's alone: see the access check above) -------
         The master cannot be removed, restricted or re-invited from here
         (engine/admin-auth.mjs refuses it); only the operator CLI can. */
      if (seg[0] === 'admins') {
        const A = adminAuth();
        const self = { email: me.email, role: me.role, owner: me.owner };
        const refused = r => json(400, { error: r.error, message: r.error === 'owner'
          ? (lang === 'en' ? 'The owner account cannot be changed here.' : 'لا يمكن تعديل حساب المالك من هنا.')
          : r.error === 'master' ? (lang === 'en' ? 'A master already has every section.' : 'المسؤول الرئيسى لديه كل الأقسام بالفعل.')
          : (lang === 'en' ? 'That admin was not found.' : 'لم يُعثر على هذا المسؤول.') });
        const notYours = () => json(403, { error: 'not-yours', message: lang === 'en'
          ? 'You can only change the accounts you created.' : 'يمكنك تعديل الحسابات التى أنشأتها فقط.' });
        if (seg.length === 1 && req.method === 'GET') {
          const list = await A.list();
          return json(200, { me: me.email, owner: me.owner, canSetRole: canSetRole(self), sections: SECTIONS,
            admins: list.map(a => ({ ...a, canManage: canManage(self, a) })) });
        }
        const who = seg[1] ? decodeURIComponent(seg[1]).toLowerCase() : '';
        /* Every change to one account: it must exist, and be one this admin may manage. */
        const target = who ? await A.info(who) : null;
        if (who && !target) return refused({ error: 'not-found' });
        if (who && !canManage(self, target)) return who === me.email
          ? json(400, { error: 'self', message: lang === 'en' ? 'You cannot change your own account here.' : 'لا يمكنك تعديل حسابك من هنا.' })
          : notYours();
        if (who && seg.length === 2 && req.method === 'DELETE') {
          const r = await A.remove(who);
          if (r.error) return refused(r);
          await cadm.log(actor, 'admin.remove', who, null);
          return json(200, { ok: true });
        }
        if (who && seg[2] === 'perms' && req.method === 'PUT') {
          const r = await A.setPerms(who, ((await readJson(req, 4000)) || {}).perms);
          if (r.error) return refused(r);
          await cadm.log(actor, 'admin.perms', who, r.perms);
          return json(200, { ok: true, perms: r.perms });
        }
        /* master <-> admin: the owner's decision alone */
        if (who && seg[2] === 'role' && req.method === 'PUT') {
          if (!canSetRole(self)) return json(403, { error: 'owner-only', message: lang === 'en'
            ? 'Only the owner can make or remove a master.' : 'المالك فقط يمكنه تعيين مسؤول رئيسى أو إلغاؤه.' });
          const r = await A.setRole(who, ((await readJson(req, 500)) || {}).role);
          if (r.error) return refused(r);
          await cadm.log(actor, 'admin.role', who, { role: r.role });
          return json(200, { ok: true, role: r.role });
        }
        if (who && seg[2] === 'disabled' && req.method === 'PUT') {
          const r = await A.setDisabled(who, !!((await readJson(req, 500)) || {}).disabled);
          if (r.error) return refused(r);
          await cadm.log(actor, r.disabled ? 'admin.disable' : 'admin.enable', who, null);
          return json(200, { ok: true, disabled: r.disabled });
        }
      }

      /* ------- the shop page (engine/shop-layout.mjs) -------
         Presentation is a site setting; what a rail contains is Ecwid
         category membership; a category tile's picture is its Ecwid image. */
      if (rest === 'shop/layout' && req.method === 'GET') {
        const layout = await shopLayout();
        const st = ecwidStore();
        const products = await mergedCatalog();
        const logos = { ...(await bundledLogos()), ...layout.brands.logos };
        const brands = SHOP_CORE.brandsOf(products, p => SPECS.of(p))
          .filter(b => b.key !== '__none__')
          .map(b => ({ key: b.key, ar: b.ar, en: b.en, count: b.count, logo: logos[b.key] || null,
                       uploaded: !!layout.brands.logos[b.key] }));
        const allCats = st ? await st.allCategories() : [];
        const counts = {};
        for (const p of products) for (const id of (p.categoryIds && p.categoryIds.length ? p.categoryIds : [p.categoryId]))
          if (id != null) counts[String(id)] = (counts[String(id)] || 0) + 1;
        const ids = await railCategoryIds();
        const byId = new Map(products.map(p => [String(p.id), p]));
        const rail = key => {
          const cat = ids[key];
          return cat ? { categoryId: cat, name: (allCats.find(c => String(c.id) === cat) || {}).name || null }
                     : { categoryId: null, name: null };
        };
        const railProducts = async key => {
          const cat = ids[key];
          if (!cat || !st) return [];
          const list = (await st.allProducts()).filter(p => !isAdProduct(p) &&
            (String(p.categoryId) === cat || (p.categoryIds || []).map(String).includes(cat)));
          const ordered = pinOrder(list.map(p => String(p.id)), layout.order[key] || []);
          const all = new Map(list.map(p => [String(p.id), p]));
          return ordered.map(id => all.get(id)).map(p => ({ id: String(p.id), title: p.title, image: p.image, price: p.price,
            onSale: byId.has(String(p.id)), inStock: p.inStock !== false, pinned: (layout.order[key] || []).includes(String(p.id)) }));
        };
        return json(200, {
          layout,
          brands,
          categories: allCats.filter(c => c.enabled !== false && c.name)
            .map(c => ({ id: String(c.id), name: c.name, nameEn: c.nameEn || null, image: c.image || null, count: counts[String(c.id)] || 0 }))
            .filter(c => c.count > 0),
          rails: {
            offers: { ...rail('offers'), products: await railProducts('offers') },
            bestSellers: { ...rail('bestSellers'), products: await railProducts('bestSellers') },
          },
        });
      }
      if (rest === 'shop/layout' && req.method === 'PUT') {
        const b = await readJson(req, 60000);
        const layout = cleanLayout(b && b.layout);
        await cadm.setSetting('shop.layout', layout, actor);
        catalogueChanged();                  // the rails carry the pinned order
        return json(200, { ok: true, layout });
      }
      /* A brand logo: stored with the site's uploads (Ecwid has no brand
         records to hold one) and recorded in the layout straight away. */
      if (rest === 'shop/brand-logo' && req.method === 'POST') {
        const b = await readJson(req, 6_000_000);
        const key = String((b && b.key) || '').trim().slice(0, 80);
        if (!key) return json(400, { error: 'bad-brand' });
        const layout = await shopLayout();
        if (b.data === null) { delete layout.brands.logos[key]; }
        else {
          const img = decodeImage(b.data);
          if (!img) return formErr('bad-image');
          const ext = img.mime === 'image/png' ? 'png' : img.mime === 'image/webp' ? 'webp' : 'jpg';
          const name = 'p' + Date.now().toString(36) + randBytesHex(4) + '.' + ext;
          try { await cadm.putUpload({ name, mime: img.mime, bytes: img.buf, actor }); }
          catch (e) { return formErr('bad-image'); }
          layout.brands.logos[key] = 'data/uploads/' + name;
        }
        const clean = cleanLayout(layout);
        await cadm.setSetting('shop.layout', clean, actor);
        return json(200, { ok: true, logo: clean.brands.logos[key] || null });
      }
      /* Put a product in, or take it out of, a rail: its Ecwid category. */
      if (seg[0] === 'shop' && seg[1] === 'rail' && ['offers', 'bestSellers'].includes(seg[2]) && ['add', 'remove'].includes(seg[3]) && req.method === 'POST') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const cat = (await railCategoryIds())[seg[2]];
        if (!cat) return json(400, { error: 'no-rail-category', message: lang === 'en'
          ? 'This rail has no Ecwid category. Create one named "عروض صادكو" or "الأكثر مبيعا" in Ecwid.'
          : 'لا يوجد قسم فى إكويد لهذا الشريط. أنشئ قسماً باسم «عروض صادكو» أو «الأكثر مبيعا».' });
        const id = String(((await readJson(req, 2000)) || {}).productId || '');
        if (!/^\d{1,20}$/.test(id)) return json(400, { error: 'bad-product' });
        try {
          const p = await api.getProduct(id);
          if (!p) return json(404, { error: 'not-found' });
          const ids = (p.categoryIds || []).map(String).filter(x => x !== '0');
          let next = seg[3] === 'add' ? Array.from(new Set(ids.concat(cat))) : ids.filter(x => x !== cat);
          const patch = { categoryIds: next.map(Number) };
          /* The main category must stay one the product is still in. */
          if (seg[3] === 'remove' && String(p.defaultCategoryId) === cat && next.length) patch.defaultCategoryId = Number(next[0]);
          await api.updateProduct(id, patch);
        } catch (e) { return ecwidFailed(e); }
        await refreshProduct(id);
        await cadm.log(actor, 'ecwid.rail.' + seg[3], id, { rail: seg[2] });
        return json(200, { ok: true });
      }
      if (seg[0] === 'shop' && seg[1] === 'category-image' && seg[2] && req.method === 'POST') {
        const api = needEcwid(); if (!api) return ecwidDown();
        const img = decodeImage(((await readJson(req, 6_000_000)) || {}).data);
        if (!img) return formErr('bad-image');
        try { await api.uploadCategoryImage(decodeURIComponent(seg[2]), img.buf, img.mime); } catch (e) { return ecwidFailed(e); }
        try { await ecwidSync().syncCategories(); catalogueChanged(); } catch (e) {}
        await cadm.log(actor, 'ecwid.category.image', seg[2], null);
        return json(200, { ok: true });
      }

      /* ------- where a home-page point may link -------
         The 30 built category pages (named from their own data-cat-name),
         the live Ecwid categories (as a filtered shop link) and the site's
         pages. assets/js/scenes.js accepts exactly these shapes. */
      if (rest === 'site/link-targets' && req.method === 'GET') {
        const built = [];
        try {
          for (const f of (await readdir(path.join(ROOT, 'category'))).filter(f => /^\d+\.html$/.test(f))) {
            const html = await readFile(path.join(ROOT, 'category', f), 'utf8');
            built.push({ href: 'category/' + f.replace(/\.html$/, ''), name: (/data-cat-name="([^"]*)"/.exec(html) || [])[1] || f });
          }
        } catch (e) {}
        const st = ecwidStore();
        const live = st ? (await st.allCategories()).map(c => ({ href: 'shop?cat=' + c.id, name: c.name || String(c.id) })) : [];
        return json(200, { built: built.sort((a, b) => a.name.localeCompare(b.name, 'ar')), live,
          pages: ['shop', 'soon', 'finder', 'care', 'delivery', 'contact', 'about', 'showrooms', 'warranty']
            .map(p => ({ href: p, name: p })) });
      }

      /* ------- site settings (hotline, announcement, maintenance) ------- */
      if (rest === 'site/settings' && req.method === 'GET') return json(200, { settings: await siteConfig() });
      if (rest === 'site/settings' && req.method === 'PUT') {
        const b = (await readJson(req, 20000)) || {};
        const note = v => ({ on: !!(v && v.on), ar: String((v && v.ar) || '').trim().slice(0, 300), en: String((v && v.en) || '').trim().slice(0, 300) });
        if ('hotline' in b) {
          const h = String(b.hotline || '').replace(/[^0-9+]/g, '');
          if (h && !/^\+?\d{3,15}$/.test(h)) return json(400, { error: 'bad-hotline', message: lang === 'en' ? 'Enter digits only.' : 'اكتب أرقاماً فقط.' });
          await cadm.setSetting('site.hotline', h || SITE_DEFAULTS.hotline, actor);
        }
        if ('announcement' in b) await cadm.setSetting('site.announcement', note(b.announcement), actor);
        if ('maintenance' in b) await cadm.setSetting('site.maintenance', note(b.maintenance), actor);
        return json(200, { ok: true, settings: await siteConfig() });
      }

      /* ------- image upload (base64 data URL -> file under assets/img/uploads) ------- */
      if (rest === 'upload' && req.method === 'POST') {
        const b = await readJson(req, 6_000_000);            // ~6MB JSON => ~4MB image
        const m = /^data:(image\/(png|jpe?g|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
        if (!m) return json(400, { error: 'bad-image', message: lang === 'en' ? 'Send a PNG/JPG/WebP image.' : 'أرسل صورة PNG/JPG/WebP.' });
        const ext = m[2] === 'jpeg' ? 'jpg' : m[2];
        const buf = Buffer.from(m[3], 'base64');
        // Vercel refuses request bodies over 4.5 MB, and base64 adds a third: 3 MB is the real ceiling.
        if (buf.length > 3_000_000) return json(413, { error: 'too-large', message: lang === 'en' ? 'Image must be under 3MB.' : 'يجب أن يكون حجم الصورة أقل من ٣ ميجا.' });
        /* Stored in the database, not on disk: a Vercel function has no disk
           that outlives the request. putUpload writes its own audit entry.
           Served back by the /data/uploads/ route. */
        const name = 'p' + Date.now().toString(36) + randBytesHex(4) + '.' + ext;
        try { await cadm.putUpload({ name, mime: m[1], bytes: buf, actor }); }
        catch (e) {
          if (e && e.code === 'too-large') return json(413, { error: 'too-large', message: lang === 'en' ? 'Image must be under 3MB.' : 'يجب أن يكون حجم الصورة أقل من ٣ ميجا.' });
          return json(400, { error: 'bad-image', message: lang === 'en' ? 'Send a PNG/JPG/WebP image.' : 'أرسل صورة PNG/JPG/WebP.' });
        }
        return json(200, { ok: true, url: 'data/uploads/' + name });
      }

      /* ------- content / config JSON files (guides, finder …) ------- */
      if (seg[0] === 'content' && seg[1] && seg.length === 2) {
        const name = seg[1].replace(/[^a-z0-9_-]/gi, '');
        if (!ADMIN_CONTENT[name]) return json(404, { error: 'unknown-content' });
        const file = path.join(ROOT, 'data', ADMIN_CONTENT[name].file);
        if (req.method === 'GET') {
          const bundled = existsSync(file) ? await readFile(file, 'utf8') : '{}';
          const txt = (await cadm.getContent(name)) ?? bundled;
          /* `defaults` = the file shipped with the site. The scenes editor uses
             it to replace marker positions that were placed on a different
             room image than the site now shows (see assets/js/scenes.js). */
          return json(200, { name, label: ADMIN_CONTENT[name].label, json: txt, defaults: bundled });
        }
        if (req.method === 'PUT') {
          const b = await readJson(req, 2_000_000);
          let parsed; try { parsed = JSON.parse(b.json); } catch { return json(400, { error: 'bad-json', message: lang === 'en' ? 'That is not valid JSON.' : 'هذا JSON غير صحيح.' }); }
          // The owner's edit lives in the database; the bundled file stays the default.
          await cadm.setContent(name, JSON.stringify(parsed, null, 2), actor);
          return json(200, { ok: true });
        }
      }

      /* ------- funnel analytics ------- */
      if (rest === 'analytics' && req.method === 'GET') {
        const an = analytics();
        if (!an) return json(200, { available: false });
        const base = await baseCatalog();
        // One overlay read for every title, instead of one describe() per row.
        const merged = base;
        const titles = new Map(merged.map(p => [String(p.id), p.title]));
        const titleOf = id => titles.get(String(id)) || null;
        const decorate = rows => rows.map(r => ({ id: r.id, people: r.people, title: titleOf(r.id) }));
        const [funnel, tv, ts, tc, tp, reasons, abandons, stats] = await Promise.all([
          an.funnel(), an.topProducts('view', 10), an.topProducts('save', 10), an.topProducts('add_to_cart', 10),
          an.topProducts('purchase', 10), an.abandonReasons(), an.abandonList(40), an.stats()]);
        return json(200, {
          available: true,
          stages: FUNNEL_STAGES,
          funnel,
          topViewed: decorate(tv),
          topSaved: decorate(ts),
          topCarted: decorate(tc),
          topPurchased: decorate(tp),
          abandonReasons: reasons,
          abandons: abandons.map(a => Object.assign(a, {
            items: (a.items || []).map(i => ({ id: i.id, title: i.title || titleOf(i.id) || i.id, qty: i.qty, price: i.price })),
          })),
          stats,
        });
      }
      // traffic and sales by day and by source (the "Traffic & sales" page)
      if (rest === 'analytics/traffic' && req.method === 'GET') {
        const an = analytics();
        if (!an) return json(200, { available: false });
        const days = u.searchParams.get('days');
        const [traffic, behaviour, google] = await Promise.all([an.traffic(days), BEHAVIOUR ? BEHAVIOUR.report(days) : null, GOOGLE.report(days)]);
        /* The Google and Microsoft tools open only with the owner's own logins,
           so nobody else is told about them. */
        return json(200, Object.assign({ available: true, behaviour, google }, me.owner ? { tags: marketingTags(process.env) } : {}, traffic));
      }
      // the "Products & lost sales" page
      if (rest === 'analytics/products' && req.method === 'GET') {
        const an = analytics();
        if (!an) return json(200, { available: false });
        const days = u.searchParams.get('days');
        const [raw, catalogue, searches] = await Promise.all([an.products(days), insightCatalogue(), BEHAVIOUR ? BEHAVIOUR.noResults(days) : null]);
        return json(200, Object.assign({ available: true, searches }, productInsights(raw, catalogue)));
      }
      if (rest === 'analytics/alerts' && req.method === 'GET')
        return json(200, ALERTS ? { available: true, alerts: await currentAlerts() } : { available: false, alerts: [] });
      // heat maps (the "Heat maps" page): which pages have clicks, then one page's map
      if (rest === 'analytics/heat' && req.method === 'GET') {
        if (!BEHAVIOUR) return json(200, { available: false });
        const days = u.searchParams.get('days'), page = u.searchParams.get('page');
        if (!page) {
          const top = analytics() ? (await analytics().topProducts('view', 1))[0] : null;
          return json(200, { available: true, pages: await BEHAVIOUR.heatPages(days), product: top ? top.id : null });
        }
        const r = await BEHAVIOUR.heat(page, u.searchParams.get('dev') || 'desktop', days);
        return json(r.error ? 400 : 200, Object.assign({ available: true }, r));
      }
      // per-product funnel, used by the product editor / list drill-down
      if (seg[0] === 'analytics' && seg[1] === 'product' && seg[2] && req.method === 'GET') {
        const an = analytics();
        return json(200, { funnel: an ? await an.productFunnel(decodeURIComponent(seg[2])) : [] });
      }

      /* ------- Ecwid connection and sync -------
         Reports counts, the last sync and the last error. describe() is the
         only surface that is guaranteed token-free, so everything goes through
         it rather than reading the environment here. */
      if (rest === 'ecwid' && req.method === 'GET') {
        const store = ecwidStore();
        const cats = store ? await store.allCategories() : [];
        const rails = resolveRailCategories(cats, {
          offers: process.env.SADKO_ECWID_OFFERS_CATEGORY || null,
          bestSellers: process.env.SADKO_ECWID_BESTSELLERS_CATEGORY || null,
        });
        let banners = 0, bannerList = [];
        try { bannerList = await ecwidSource().banners(); banners = bannerList.length; } catch (e) {}
        /* The advertisement folders, per slot, with anything that cannot
           render NAMED. deriveBanners drops a banner with no artwork or no
           headline, correctly and silently — so the owner drops three images
           in a folder, two appear, and nothing says why. This is where that
           gets answered, alongside "which folder am I even reading". */
        let ads = null;
        try {
          const st = await ecwidSync().loadAdFolderState();
          ads = {
            folders: st.folders,
            bySlot: adCounts(bannerList, st.map),
            issues: adIssues(bannerList, st.map),
            conflicts: st.conflicts,
            failed: st.failed,
            lastRead: st.at,
          };
        } catch (e) { ads = null; }
        return json(200, {
          ecwid: ecwidSource().describe(),
          storeId: ECWID_STORE_ID,
          ownedFields: ECWID_OWNED_FIELDS,
          ads,
          /* Which curated categories the rails resolved to, by Arabic name.
             Shown because a rail silently resolving to nothing is otherwise
             invisible until someone notices an empty row on the shop page. */
          rails: {
            offers: rails.offers,
            bestSellers: rails.bestSellers,
            offersName: (cats.find(c => String(c.id) === rails.offers) || {}).name || null,
            bestSellersName: (cats.find(c => String(c.id) === rails.bestSellers) || {}).name || null,
          },
          banners,
          /* Order push is Task 12; until it exists the panel says so rather
             than showing a permanently empty queue. */
          /* Six of the outstanding gaps are the same 403. Said once, here,
             rather than leaving the panel showing an empty queue that reads
             as "no orders yet". */
          ordersReadable: ECWID_ORDERS_READABLE,
          /* Customers waiting to reach Ecwid. The owner's complaint was that
             an account on the site was absent from Ecwid's customers tab with
             nothing saying why — this is where that is answered. */
          customers: store ? {
            linked: await store.linkedCustomerCount(),
            pending: (await store.pendingCustomerLinks()).length,
            parked: (await store.failedCustomerLinks()).length,
          } : null,
          pendingPushes: store ? await store.pendingPushes() : [],
          failedPushes: store ? await store.failedPushes() : [],
        });
      }

      /* Retry one parked order push. The order itself was never lost — this
         only re-attempts handing it to Ecwid. */
      if (seg[0] === 'ecwid' && seg[1] === 'push' && seg[2] && req.method === 'POST') {
        const esy = ecwidSync(), est = ecwidStore();
        if (!esy || !est) return json(503, { error: 'ecwid-off' });
        const ref = decodeURIComponent(seg[2]);
        await est.resetPush(ref);                 // make it due now
        const r = await esy.pushOrder(ref, ORDER_LOADERS);
        await cadm.log(actor, 'ecwid.push', ref, r);
        // busy: another instance holds this order's claim and is pushing it now.
        return json(r.ok ? 200 : r.busy ? 409 : 400, r);
      }

      /* ------- every order, against its Ecwid counterpart -------

         Three groups, because they need three different things from a human:
         PUSHED is the healthy case and is here so staff can jump to the order
         in Ecwid; PENDING is waiting on a retry that will happen by itself;
         PARKED has exhausted its attempts and will NEVER move on its own.
         Lumping parked in with pending is exactly how an order goes missing. */
      if (seg[0] === 'ecwid' && seg[1] === 'orders' && req.method === 'GET') {
        const store = ecwidStore();
        if (!store) return json(503, { error: 'ecwid-off' });
        const db = accounts();
        const st = store;
        /* The local order carries the customer and the status; the push row
           carries what happened between here and Ecwid. Neither alone tells
           the story. */
        const join = async row => {
          /* An account order, or a guest order still in the outbox. A guest
             order that has SHIPPED has no payload left here at all, by design
             — Ecwid has it, and the link in the panel goes there. What matters
             is that a guest order which has NOT shipped shows its name and
             phone, because somebody has to ring that customer. */
          const local = (db ? await db.orderByRefAny(row.ref) : null)
            || (st ? await st.getGuestOrder(row.ref) : null);
          return {
            guest: !!(local && local.guest),
            ref: row.ref,
            ecwidOrderId: row.ecwid_order_id || null,
            pushedAt: row.pushed_at || null,
            attempts: row.attempts,
            nextAttemptAt: row.next_attempt_at || null,
            lastError: row.last_error || null,
            status: local ? local.status : null,
            email: local ? (local.email || null) : null,
            name: local && local.delivery ? (local.delivery.name || null) : null,
            phone: local && local.delivery ? (local.delivery.phone || null) : null,
            total: local ? (local.subtotal ?? null) : null,
            createdAt: local ? local.createdAt : (row.created_at || null),
          };
        };
        return json(200, {
          storeId: ECWID_STORE_ID,
          maxAttempts: store.MAX_PUSH_ATTEMPTS,
          /* null until the poll has actually asked. An empty queue on a token
             that cannot read orders looks exactly like "no orders yet". */
          ordersReadable: ECWID_ORDERS_READABLE,
          pushed: await Promise.all((await store.pushedOrders(200)).map(join)),
          pending: await Promise.all((await store.pendingPushes()).map(join)),
          parked: await Promise.all((await store.failedPushes()).map(join)),
        });
      }

      /* ------- push one parked order again -------
         resetPush clears the backoff; the push is then attempted immediately
         so the person who clicked sees the outcome rather than a promise. */
      if (seg[0] === 'ecwid' && seg[1] === 'orders' && seg[2] && seg[3] === 'retry' && req.method === 'POST') {
        const store = ecwidStore(), es = ecwidSync();
        if (!store || !es) return json(503, { error: 'ecwid-off' });
        const ref = decodeURIComponent(seg[2]);
        if (!(await store.pushRow(ref))) return json(404, { error: 'unknown-order' });
        await store.resetPush(ref);
        const r = await es.pushOrder(ref, ORDER_LOADERS);
        await cadm.log(actor, 'ecwid.order.retry', ref, r);
        return json(200, { ok: !!r.ok, ...r, row: await store.pushRow(ref) });
      }

      /* ------- push every waiting customer to Ecwid now -------
         Clears the backoff on everything parked and works the queue, so the
         owner does not have to wait for a tick after fixing the token. */
      if (seg[0] === 'ecwid' && seg[1] === 'customers' && seg[2] === 'link' && req.method === 'POST') {
        const store = ecwidStore(), esy = ecwidSync();
        if (!store || !esy) return json(503, { error: 'ecwid-off' });
        for (const row of await store.failedCustomerLinks()) await store.resetCustomerLink(row.email);
        const r = await esy.linkPendingCustomers(LINK_LOADER, 200);
        await cadm.log(actor, 'ecwid.customers.link', null, r);
        return json(200, {
          ok: !r.blocked, ...r,
          pending: (await store.pendingCustomerLinks()).length,
          parked: (await store.failedCustomerLinks()).length,
          linkedTotal: await store.linkedCustomerCount(),
        });
      }

      /* ------- what Ecwid holds for ONE customer -------
         The link is by email, so this answers the question staff actually ask:
         is this person in Ecwid, and does their history there match ours. */
      if (seg[0] === 'ecwid' && seg[1] === 'customer' && req.method === 'GET') {
        const api = ecwidApi();
        const email = String(u.searchParams.get('email') || '').trim().toLowerCase();
        if (!email) return json(400, { error: 'no-email' });
        if (!api || !api.configured) return json(503, { error: 'ecwid-off' });
        let customer = null, orders = [], reason = null;
        try {
          customer = await api.customerByEmail(email);
        } catch (e) {
          /* 403 means this token cannot read customers at all — a
             configuration state. Reported distinctly, because on a public_
             token "no access" and "no such customer" both look like nothing,
             and the owner would spend an afternoon deciding the link broke. */
          reason = /ecwid-40[13]/.test(String(e && e.message)) ? 'no-access' : 'error';
        }
        if (!reason) {
          try { orders = await ecwidSync().remoteOrdersFor(email); }
          catch (e) { orders = []; }
        }
        return json(200, {
          email,
          reason,
          linked: !!customer,
          customer: customer ? {
            id: String(customer.id),
            name: customer.name || null,
            registered: customer.registered ?? null,
            totalOrders: customer.totalOrderCount ?? null,
            createDate: customer.createDate || null,
          } : null,
          orders,
        });
      }

      if (seg[0] === 'ecwid' && seg[1] === 'sync' && req.method === 'POST') {
        const es = ecwidSync();
        if (!es) return json(503, { error: 'ecwid-off', message: lang === 'en'
          ? 'Ecwid is not connected. Check the token in /etc/sadko.env.'
          : 'إكويد غير متصل. تحقّق من المفتاح في /etc/sadko.env.' });
        const r = await es.syncAll();
        catalogueChanged();
        await cadm.log(actor, 'ecwid.sync', null, r);
        return json(200, { ok: true, ...r, ecwid: ecwidSource().describe() });
      }

      /* ------- the full report: the owner's, because it covers every ticket ------- */
      if (rest === 'report' && req.method === 'GET') {
        if (!me.owner) return json(403, { error: 'owner-only', message: lang === 'en' ? 'Only the owner can make the full report.' : 'المالك وحده يمكنه إعداد التقرير الشامل.' });
        const kind = REPORT_KINDS.includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : 'month', back = Math.min(520, Math.max(0, Math.round(Number(u.searchParams.get('back'))) || 0));
        const P = periodOf(kind, back), list = REPORTS ? await REPORTS.list(kind) : [], kept = new Map(list.map(r => [r.first, r.made]));
        const saved = P.running || !kept.has(P.first) ? null : await REPORTS.get(kind, P.first);
        /* the periods to choose from: the last year or so, and every saved one before that */
        const periods = [];
        for (let b = 0; b <= 520; b++) {
          const p = b === back ? P : periodOf(kind, b), oldest = list.length ? list[list.length - 1].first : '9999';
          if (b > Math.max({ week: 12, month: 12, quarter: 4, year: 1 }[kind], back) && p.first < oldest) break;
          periods.push({ back: b, kind, first: p.first, last: p.last, running: p.running, saved: kept.has(p.first) });
        }
        return json(200, Object.assign({}, saved || await reportData(kind, back), { saved: saved ? kept.get(P.first) : null, periods, own: REPORTS ? await REPORTS.note(kind, P.first) : { msg: '', done: '' } }));
      }
      /* the owner's own words in a report */
      if (rest === 'report/note' && req.method === 'PUT') {
        if (!me.owner) return json(403, { error: 'owner-only' });
        if (!REPORTS) return json(503, { error: 'unavailable' });
        const b = await readJson(req, 20000), r = await REPORTS.setNote(b.kind, b.first, b);
        return json(r.error ? 400 : 200, r);
      }

      /* ------- audit log ------- */
      if (rest === 'audit' && req.method === 'GET')
        return json(200, { audit: await cadm.audit(+u.searchParams.get('limit') || 100) });

      return json(404, { error: 'not-found' });
    } catch (e) {
      const code = (e && e.message === 'too-large') ? 'too-large' : 'bad-request';
      return json(400, { error: code, message: String(e && e.message || e) });
    }
  }

  /* ---- accounts ---- */
  if (u.pathname.startsWith('/api/auth/') || u.pathname === '/api/orders') {
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    const db = accounts();
    if (!db) return json(503, authErr('unavailable', lang));
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

    try {
      if (u.pathname === '/api/auth/me' && req.method === 'GET') {
        const me = await currentUser(req);
        // tell the account page whether to surface the "control room" link
        return json(200, { user: me ? me : null });
      }

      /* Which social buttons this deployment can actually show. With no
         *_CLIENT_ID configured this returns [], and the UI says so rather
         than rendering a button that cannot work. */
      if (u.pathname === '/api/auth/config' && req.method === 'GET')
        return json(200, { providers: enabledProviders(), passwordAuth: !PASSWORDLESS });

      /* Social sign-in. The browser sends the provider's ID token; it is only
         trusted after engine/oidc.mjs checks signature, issuer, audience and
         expiry against the provider's published keys. */
      if (u.pathname === '/api/auth/oauth' && req.method === 'POST') {
        const b = await readJson(req);
        const v = await verifyIdToken(String(b.provider || ''), String(b.credential || ''), { nonce: b.nonce || null });
        if (!v.ok) {
          console.warn('[auth] oauth rejected:', v.error);
          return json(401, { error: v.error, message: lang === 'en'
            ? 'We could not verify that sign-in. Please try again.'
            : 'تعذّر التحقق من تسجيل الدخول هذا. حاول مرة أخرى.' });
        }
        const r = await db.signInWithIdentity(v.identity);
        if (r.error === 'email-unverified') return json(409, { error: r.error, message: lang === 'en'
          ? 'That email already has a SADKO account, and your provider has not verified the address. Sign in with your password instead.'
          : 'لهذا البريد الإلكترونى حساب فى صادكو بالفعل، ولم يؤكد مزوّد الخدمة ملكيتك له. سجّل دخولك بكلمة المرور.' });
        if (r.error) return json(400, authErr(r.error, lang));
        setSessionCookie(res, req, r.session.raw, r.session.expires);
        // A first Google sign-in is a sign-up: give Ecwid the customer now, as register does.
        if (r.created) linkCustomerSoon(r.user);
        return json(200, { ok: true, user: r.user, created: r.created });
      }

      if (u.pathname === '/api/auth/register' && req.method === 'POST') {
        if (PASSWORDLESS) return json(403, passwordsOff(lang));
        const b = await readJson(req);
        const r = await db.register(b);
        if (r.error) return json(400, authErr(r.error, lang));
        setSessionCookie(res, req, r.session.raw, r.session.expires);
        /* Give Ecwid the customer record now, not at the first order, so staff
           can find the person the moment they ring in — and so their history
           builds in the one place staff already work.

           Deliberately NOT awaited, and its failure is ignored: signing up
           must not be slowed by an Ecwid round trip, nor fail because Ecwid is
           unreachable or (as on the test store's public_ token) refuses the
           write. The push path links the customer anyway, since Ecwid files an
           order under the email it carries. */
        linkCustomerSoon(r.user);
        return json(200, { ok: true, user: r.user });
      }

      if (u.pathname === '/api/auth/login' && req.method === 'POST') {
        if (PASSWORDLESS) return json(403, passwordsOff(lang));
        const b = await readJson(req);
        const r = await db.login({ email: b.email, password: b.password, ip });
        if (r.error) return json(r.error === 'too-many' ? 429 : 401, authErr(r.error, lang));
        setSessionCookie(res, req, r.session.raw, r.session.expires);
        return json(200, { ok: true, user: r.user });
      }

      if (u.pathname === '/api/auth/logout' && req.method === 'POST') {
        await db.logout(readCookie(req, SESSION_COOKIE));
        clearSessionCookie(res, req);
        return json(200, { ok: true });
      }

      // Everything below needs a signed-in user.
      const me = await currentUser(req);
      if (!me) return json(401, authErr('no-user', lang));

      if (u.pathname === '/api/auth/profile' && (req.method === 'POST' || req.method === 'PATCH')) {
        const b = await readJson(req);
        const r = await db.updateProfile(me.id, b);
        if (r.error) return json(400, authErr(r.error, lang));
        /* Keep Ecwid's copy current: staff ring the number on the customer
           record, and a corrected phone that never left this site is a call
           that does not happen. Not awaited and its failure ignored, exactly
           as at registration — saving a profile must not wait on Ecwid or
           fail because Ecwid refused the write. */
        linkCustomerSoon(r.user);
        return json(200, { ok: true, user: r.user });
      }

      if (u.pathname === '/api/auth/password' && req.method === 'POST') {
        if (PASSWORDLESS) return json(403, passwordsOff(lang));
        const b = await readJson(req);
        const r = await db.changePassword(me.id, b.current, b.next);
        if (r.error) return json(400, authErr(r.error, lang));
        clearSessionCookie(res, req);      // every device is signed out, including this one
        return json(200, { ok: true, signedOut: true });
      }

      /* ---- house / room profiles ---- */
      if (u.pathname === '/api/auth/homes' && req.method === 'GET')
        return json(200, { homes: await db.listHomes(me.id) });

      if (u.pathname === '/api/auth/homes' && req.method === 'POST') {
        const b = await readJson(req);
        const r = await db.addHome(me.id, b);
        if (r.error) return json(400, r.error === 'too-many-homes'
          ? { error: r.error, message: lang === 'en' ? 'You can keep up to 8 places.' : 'يمكنك الاحتفاظ بثمانية أماكن كحد أقصى.' }
          : authErr(r.error, lang));
        /* A place the customer saved is a place we may have to deliver to, so
           Ecwid gets it. Addresses ride on the customer record, which means the
           same link call that carries a name change carries this. */
        linkCustomerSoon(r.user);
        return json(200, { ok: true, home: r.home, user: r.user });
      }
      if (u.pathname === '/api/auth/homes' && (req.method === 'PATCH' || req.method === 'PUT')) {
        const b = await readJson(req);
        const r = await db.updateHome(me.id, String(b.id || ''), b.patch || b);
        if (r.error) return json(400, authErr(r.error, lang));
        linkCustomerSoon(r.user);
        return json(200, { ok: true, home: r.home, user: r.user });
      }
      if (u.pathname === '/api/auth/homes' && req.method === 'DELETE') {
        const b = await readJson(req);
        const r = await db.removeHome(me.id, String(b.id || ''));
        if (r.error) return json(400, authErr(r.error, lang));
        /* A DELETE must shrink the mirror too, or Ecwid keeps an address the
           customer deliberately removed. */
        linkCustomerSoon(r.user);
        return json(200, { ok: true, user: r.user });
      }
      if (u.pathname === '/api/auth/homes/active' && req.method === 'POST') {
        const b = await readJson(req);
        const r = await db.setActiveHome(me.id, b.id ? String(b.id) : null);
        if (r.error) return json(400, authErr(r.error, lang));
        /* The active home leads the address list in Ecwid, so switching it
           reorders what staff see first — which is the address checkout will
           actually use. */
        linkCustomerSoon(r.user);
        return json(200, { ok: true, user: r.user });
      }

      /* ---- the customer's own data ----
         The privacy page promises people can get a copy and can have the
         account erased. These make that self-serve rather than an email
         someone has to action by hand. */
      if (u.pathname === '/api/auth/export' && req.method === 'GET') {
        const data = await db.exportUser(me.id);
        res.setHeader('content-disposition', 'attachment; filename="sadko-my-data.json"');
        return json(200, data || {});
      }
      if (u.pathname === '/api/auth/delete' && req.method === 'POST') {
        const b = await readJson(req);
        // Deliberately destructive, so require the account's own email typed back.
        if (String(b.confirmEmail || '').trim().toLowerCase() !== me.email)
          return json(400, { error: 'confirm-mismatch', message: lang === 'en'
            ? 'Type your account email exactly to confirm deletion.'
            : 'اكتب بريد حسابك الإلكترونى بالضبط لتأكيد الحذف.' });
        const r = await db.deleteUser(me.id);
        if (r.error) return json(400, authErr(r.error, lang));
        clearSessionCookie(res, req);
        return json(200, { ok: true });
      }

      if (u.pathname === '/api/orders' && req.method === 'GET') {
        /* Merged with what Ecwid holds for this customer, so an order staff
           typed in — a phone sale, a showroom sale — appears in the
           customer's own list rather than seeming to have been lost.

           The local orders are returned regardless: remoteOrdersCached never
           throws and yields [] when Ecwid is off, unreachable, or (as with the
           test store's public_ token) not readable at all. mergeOrders keys on
           our own SDK- reference, so an order placed here and mirrored back
           appears once. */
        const local = await db.ordersFor(me.id);
        const remote = visibleRemoteOrders(me, local, await remoteOrdersCached(me.email));
        return json(200, {
          orders: remote.length ? mergeOrders(local, remote) : local,
          ecwidLinked: remote.length > 0,
        });
      }

      if (u.pathname === '/api/orders' && req.method === 'POST') {
        const b = await readJson(req);
        /* Validated against the LIVE list, so an Ecwid instalment plan is a
           valid choice and a method the owner has retired is not. */
        const allowed = (await activePaymentMethods()).map(m => m.id);
        if (b.payment && !allowed.includes(b.payment))
          return json(400, { error: 'bad-payment', message: lang === 'en'
            ? 'Unsupported payment method.' : 'طريقة دفع غير مدعومة.' });
        /* The catalogue is the authority for price here too. A session says
           who the customer is, not that the figures their browser posted are
           the ones on the shop page — and the order goes on to their receipt
           and into Ecwid as the agreed price. Same helper as the guest route
           so the two cannot drift. */
        const priced = await repriceOrder(b.items);
        if (!priced.ok) {
          if (priced.error === 'catalogue-unavailable')
            return json(503, { error: priced.error, message: lang === 'en'
              ? 'We could not confirm prices just now. Please try again, or call 19140.'
              : 'تعذّر تأكيد الأسعار الآن. حاول مرة أخرى أو اتصل بـ19140.' });
          if (priced.error === 'empty-cart') return json(400, authErr('empty-cart', lang));
          if (priced.error === 'insufficient-stock') return json(409, { error: priced.error, available: priced.available, message: lang === 'en'
            ? 'We do not have that quantity in stock. Please lower the quantity in your cart.'
            : 'الكمية المطلوبة أكبر من المتاح بالمخزن. قلّل الكمية فى السلة.' });
          return json(400, { error: 'item-unavailable', message: lang === 'en'
            ? 'One of the items is no longer available. Please refresh your cart.'
            : 'أحد الأصناف لم يعد متاحاً. حدّث السلة.' });
        }

        /* The delivery fee, recomputed here exactly as the guest route does. */
        const quote = await deliveryFor(priced.items, (b.delivery && b.delivery.governorate) || '');
        if (feeMismatch(quote, b.quotedFee) || subtotalMismatch(priced.subtotal, b.quotedSubtotal))
          return json(409, feeChanged(lang, quote, priced.subtotal, b.quotedFee));

        /* The coupon, checked by Ecwid against the account's own email. */
        const cp = await orderCoupon({ lang, code: b.coupon, items: priced.items, email: me.email,
                                       totals: totalsWith(priced.subtotal, quote), quotedDiscount: b.quotedDiscount });
        if (cp.response) return json(cp.response.status, cp.response.body);

        const r = await db.createOrder(me.id, { ...b, items: priced.items, deliveryQuote: quote, coupon: cp.coupon });
        if (r.error) return json(400, authErr(r.error, lang));
        // Close the funnel: record a purchase event per line item, server-side so
        // it is authoritative (the browser cannot fabricate a purchase).
        try { const an = analytics(); if (an) await an.recordPurchase({ vid: b.vid, userId: me.id, items: r.order.items, ref: r.order.ref }); } catch (e) {}

        /* Hand the order to Ecwid so staff fulfil it from the desk they know.
           Deliberately NOT awaited: the customer's receipt already exists, and
           an Ecwid outage must never block a sale or delay the response. The
           queue and its timer own delivery from here. */
        try {
          const est = ecwidStore(), esy = ecwidSync();
          if (est && esy) {
            await est.enqueueOrderPush(r.order.ref);
            bg(esy.pushOrder(r.order.ref, ORDER_LOADERS)
              .catch(e => console.error('[ecwid] immediate push failed, queued for retry:', e.message)));
          }
        } catch (e) { console.error('[ecwid] could not queue order push:', e.message); }
        return json(200, { ok: true, order: r.order });
      }
      return json(404, { error: 'not-found' });
    } catch (e) {
      const code = (e && e.message === 'too-large') ? 'too-large' : 'bad-json';
      return json(400, authErr(code, lang));
    }
  }

  /* The storefront reads the catalogue from this exact URL. Serve the MERGED
     view (scraped base + the owner's overlay) so every edit the owner makes in
     the control room is reflected across shop, category, finder and product
     pages with no change to any of those pages. */
  /* The shop reads its rails from this URL. With Ecwid on, serve DERIVED rails
     so a product removed in Ecwid can never leave a dangling curated id; with
     Ecwid off, fall through to the static file, which is still correct for the
     seed catalogue it was captured against. */
  /* Checkout needs the payment methods before a customer has an account, so
     this is public — it is shop configuration, not customer data. */
  /* ---- one product, in full -------------------------------------------
     The product page used to link OUT to Ecwid's own page. It renders the
     product itself now, and needs the rich description that
     /data/products.json deliberately withholds — see listShape() in
     ecwid-source.mjs for why the list stays lean.

     404 rather than an empty object for anything the storefront does not
     serve (disabled, incomplete, a banner entry, unknown), so the page shows
     its "not found" state instead of a blank PDP. With the Ecwid flag off
     there is no mirror, so this 404s and the page falls back to the list
     entry it already has — which is exactly the pre-Ecwid behaviour. */
  if (u.pathname.startsWith('/api/product/') && (req.method === 'GET' || req.method === 'HEAD')) {
    /* the product page must not show a price the shop page has already updated. */
    await ecwidFresh();
    const id = decodeURIComponent(u.pathname.slice('/api/product/'.length));
    let p = null;
    try { p = ecwidSource().productDetail(id); } catch (e) { p = null; }
    if (!p) return json(404, { error: 'not_found', id });
    res.setHeader('cache-control', 'no-cache');
    return json(200, { source: 'ecwid', product: p });
  }

  /* ---- delivery, and why it still has no total -------------------------
     Ecwid's calculator DOES return a figure, and it is the wrong one: no
     method in this store has a destination zone, so the Greater Cairo rate of
     250 comes back for Aswan and Marsa Matrouh too. This serves what the
     store genuinely states about delivery, plus quotable:false and the
     reasons — see engine/ecwid-shipping.mjs for the full evidence. */
  if (u.pathname === '/api/delivery/governorates' && req.method === 'GET')
    return json(200, { governorates: GOVERNORATES.map(g => ({ ar: g.ar, en: g.en })) });

  /* The fee checkout shows. The same function prices the order itself, so
     what the customer sees is what the server will charge. */
  if (u.pathname === '/api/delivery/quote' && req.method === 'POST') {
    if (rateLimited(clientIp(req))) return json(429, { error: 'too-many' });
    let b; try { b = await readJson(req, 24_000); } catch (e) { return json(400, { error: 'bad-request' }); }
    await ecwidFresh();
    const priced = await repriceOrder(b && b.items);
    if (!priced.ok) return json(200, { subtotal: null, quote: { quotable: false, reason: priced.error } });
    const quote = await deliveryFor(priced.items, String((b && b.governorate) || ''));
    /* With a coupon, Ecwid is asked here too, so the discount checkout shows
       is the one the order route will apply. totals is the server's figure
       for every row; the page does not add them up. */
    const lang = u.searchParams.get('lang') === 'en' ? 'en' : 'ar';
    let totals = totalsWith(priced.subtotal, quote), coupon = null;
    if (b && String(b.coupon || '').trim()) {
      const c = await couponFor(priced.items, b.coupon, b.email, priced.subtotal);
      coupon = publicCoupon(c, lang);
      if (c.ok) totals = applyCoupon(totals, c);
    }
    return json(200, { subtotal: priced.subtotal, quote, totals, coupon });
  }

  if (u.pathname === '/api/shipping-methods' && (req.method === 'GET' || req.method === 'HEAD')) {
    /* delivery policy staff edited in Ecwid should reach checkout on the next load. */
    await ecwidFresh();
    let methods = [], counts = {};
    try {
      const st = ecwidStore();
      methods = st ? await st.allShippingMethods() : [];
      const stats = st ? await st.stats() : null;
      counts = { productCount: (stats && stats.products) || 0,
                 productsWithWeight: (stats && stats.withWeight) || 0 };
    } catch (e) { methods = []; }
    return json(200, toStorefrontShipping(methods, counts));
  }

  if (u.pathname === '/api/payment-methods' && (req.method === 'GET' || req.method === 'HEAD')) {
    /* a payment method switched off in Ecwid must stop being offered. */
    await ecwidFresh();
    const methods = await activePaymentMethods();
    return json(200, {
      source: methods === FALLBACK_METHODS ? 'builtin' : 'ecwid',
      note: 'All methods are offline: nothing here takes a card number. Two of the ' +
            'Ecwid methods are restricted to the products of a single manufacturer, ' +
            'flagged as restricted with the brand named, because Ecwid cannot ' +
            'enforce a product restriction on a manual payment method itself.',
      methods,
    });
  }

  /* Category names, so the client can label a category Ecwid knows about but
     the hardcoded map does not. Arabic only: Ecwid holds no usable English for
     this store, so the curated bilingual names still win where they exist. */
  if (u.pathname === '/data/categories.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    /* a renamed or added category should appear without waiting for a tick. */
    await ecwidFresh();
    const store = ecwidStore();
    if (store && ecwidSource().activeSource() === 'ecwid') {
      try {
        const cats = (await store.allCategories())
          .filter(c => c.enabled !== false && c.name)
          .map(c => ({ id: c.id, name: c.name, nameEn: c.nameEn, parentId: c.parentId,
                       order: c.order, count: c.productCount,
                       /* the tile picture on the shop page, set in Ecwid from the admin portal */
                       image: c.image || null, thumb: c.thumb || null }));
        res.setHeader('content-type', 'application/json; charset=utf-8');
        setCatalogCache(res);
        return res.end(JSON.stringify({ source: 'ecwid', categories: cats }));
      } catch (e) { /* fall through */ }
    }
    res.setHeader('content-type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ source: 'none', categories: [] }));
  }

  if (u.pathname === '/data/collections.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    /* the offers and best-seller rails follow category membership. */
    await ecwidFresh();
    if (ecwidSource().activeSource() === 'ecwid') {
      try {
        const store = ecwidStore();
        const layout = await shopLayout();
        const collections = deriveRails(await mergedCatalog(), {
          categories: store ? await store.allCategories() : [],
          offersCategoryId: process.env.SADKO_ECWID_OFFERS_CATEGORY || null,
          bestSellersCategoryId: process.env.SADKO_ECWID_BESTSELLERS_CATEGORY || null,
        });
        /* The admin's pinned products lead their rail (Shop page screen). */
        for (const k of ['offers', 'bestSellers'])
          if (collections[k]) collections[k].ids = pinOrder(collections[k].ids, layout.order[k]);
        res.setHeader('content-type', 'application/json; charset=utf-8');
        setCatalogCache(res);
        return res.end(JSON.stringify({
          note: 'Derived live from the Ecwid store. offers and bestSellers are membership of ' +
                'the curated categories, resolved by Arabic name because the stores use ' +
                'different ids. featured is products with a real compareToPrice above the ' +
                'price that are NOT already in offers, so the two rails cannot duplicate ' +
                'each other. A rail with no qualifying products is omitted, never padded.',
          source: 'ecwid',
          derivedAt: new Date().toISOString(),
          collections,
        }));
      } catch (e) { /* fall through to the static file */ }
    }
  }

  /* Advertisement banners. Ecwid has no banner entity, so an ad is an ordinary
     product in a disabled category: either one of the per-slot AD FOLDERS
     (SADKO_ECWID_ADS_HERO / _WIDE / _SQUARE) or the older single banner
     category (SADKO_ECWID_BANNER_CATEGORY).

     MERGED PER SLOT, not wholesale. This route used to return Ecwid's banners
     and discard promos.json entirely, which meant configuring only the square
     folder emptied the hero strap at the top of the shop page — both local
     hero banners went with it. A slot Ecwid has ads for is Ecwid's; every
     other slot keeps its local entries and their bilingual copy, which matters
     because a derived banner carries no English at all. That is what makes a
     staged rollout possible: take over the squares, leave hero and wide alone,
     come back for them later. */
  /* /data/highlights.json is the same feed under a name ad-blocker filter
     lists do not match: blockers hide or block "promos"/"adslot"-style names,
     and shoppers running one lost every banner on the shop page. The shop
     reads highlights.json; promos.json keeps working for anything else. */
  const promoFeed = u.pathname === '/data/promos.json' || u.pathname === '/data/highlights.json';
  if (promoFeed && (req.method === 'GET' || req.method === 'HEAD')) {
    /* Pick up an advert the owner changed moments ago, rather than making
       them wait for the next poll. */
    await ecwidFresh();
    /* Ad folders set up from the portal on ANOTHER instance: their ids are in
       the settings, not yet in this instance's memory. One read while any
       slot is still unknown; none once all three are. */
    if (AD_SLOTS.some(s => !ECWID_AD_FOLDERS[s])) await loadAdFolderSettings();
    /* Either source is enough to run. Gating on the legacy banner category
       alone meant a store using only ad folders never reached this at all. */
    if (ecwidSource().activeSource() === 'ecwid' &&
        (ECWID_BANNER_CATEGORY || Object.keys(ECWID_AD_FOLDERS).length)) {
      const payload = await derivedPromosPayload();
      if (payload) {
        res.setHeader('content-type', 'application/json; charset=utf-8');
        setCatalogCache(res);
        return res.end(JSON.stringify(payload));
      }

    }
    /* No Ecwid adverts: the bundled file. promos.json falls through to the
       ordinary static route below; the alias has no file of its own. */
    if (u.pathname === '/data/highlights.json') {
      try {
        const txt = await readFile(path.join(ROOT, 'data', 'promos.json'), 'utf8');
        res.setHeader('content-type', 'application/json; charset=utf-8');
        setCatalogCache(res);
        return res.end(req.method === 'HEAD' ? undefined : txt);
      } catch (e) { /* fall through to 404 */ }
    }
  }

  if (u.pathname === '/data/products.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    /* Same freshness contract as the adverts: a price or stock change staff
       made a moment ago should be on the next page load. */
    await ecwidFresh();
    try {
      const all = await mergedCatalog();
      const list = u.searchParams.get('lite') === '1' ? all.map(liteShape) : all;
      const src = ecwidSource();
      const from = src.activeSource();
      res.setHeader('content-type', 'application/json; charset=utf-8');
      setCatalogCache(res);
      /* `scrapedAt` kept for backwards compatibility with anything reading it,
         but it must not claim a scrape date when the data came from Ecwid — so
         it reports the sync time in that case, and `source` says which. */
      const sync = from === 'ecwid' ? src.describe().lastSync : null;
      return res.end(JSON.stringify({
        source: from,
        scrapedAt: sync && sync.at ? sync.at : _baseCat.mtime,
        syncedAt: sync && sync.at ? sync.at : null,
        count: list.length,
        products: list,
      }));
    } catch (e) { /* fall through to static */ }
  }

  /* ---- category pages, against whichever store is actually connected ----

     The 30 pages in site/category/ and the Shop dropdown in nav.js are both
     keyed to PRODUCTION category ids. The test store shares none of them, so
     picking "تليفزيونات" from the menu loaded category/38022381.html, found
     no product in category 38022381, and rendered "no products in this
     section" — the page existed and was empty. Separately, any link built
     from a LIVE id (appshell's catHref does exactly that) asked for
     category/206642016.html and got a plain 404.

     Both are fixed on the way out, using the only thing the two stores share:
     the category NAME, which every static page already carries in
     data-cat-name. See engine/category-alias.mjs for the name-matching tiers
     and why an ambiguous match deliberately resolves to nothing.

     In production, where the ids already agree, resolveCategory returns the
     same id by the 'id' tier and the file is served untouched. */
  /* The address is clean (/category/38003882); an old .html one was
     redirected at the top of handle(). */
  if (/^\/category\/[^/.]+$/.test(u.pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
    const wantedId = decodeURIComponent(u.pathname.slice('/category/'.length));
    const file = path.join(ROOT, 'category', wantedId + '.html');
    const inRoot = file.startsWith(path.join(ROOT, 'category'));

    try {
      /* The live taxonomy and the per-category product counts, both from
         whatever source is actually serving the catalogue. */
      let live = [], counts = {};
      try {
        const list = await mergedCatalog();
        for (const pr of list) {
          for (const cid of (Array.isArray(pr.categoryIds) && pr.categoryIds.length
                              ? pr.categoryIds : [pr.categoryId])) {
            if (cid != null) counts[String(cid)] = (counts[String(cid)] || 0) + 1;
          }
        }
        live = liveCategoryList();
      } catch (e) { live = []; }

      if (inRoot && existsSync(file) && statSync(file).isFile()) {
        const html = await readFile(file, 'utf8');
        /* The page's own name is the key. Read from the file rather than from
           a table here, so a page whose name is edited keeps working. */
        const nm = /data-cat-name="([^"]*)"/.exec(html);
        const hit = live.length ? resolveCategory(wantedId, nm ? nm[1] : '', live, counts) : null;
        res.setHeader('content-type', MIME['.html']);
        res.setHeader('cache-control', 'no-cache');
        /* Only rewrite when the resolution actually moves the id — otherwise
           the file goes out exactly as it is on disk. */
        return res.end(hit && hit.id !== wantedId ? repointCategoryPage(html, hit.id) : html);
      }

      /* No file for this id. If it is a real live category, build its page
         from one of the hand-built shells so the asset list stays identical. */
      const cat = live.find(c => String(c.id) === String(wantedId));
      if (cat) {
        const tpl = await categoryTemplate();
        const out = tpl && retargetCategoryPage(tpl, { id: cat.id, name: cat.name, nameEn: cat.nameEn });
        if (out) {
          res.setHeader('content-type', MIME['.html']);
          res.setHeader('cache-control', 'no-cache');
          return res.end(out);
        }
      }
    } catch (e) { /* fall through to the static handler, which will 404 */ }
  }

    /* The shop page's layout for shop.js (the admin portal's Shop page screen):
     sections, titles, limits, brand choice and logos, category choice. */
  if (u.pathname === '/data/shop.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    const l = await shopLayout();
    const pub = publicLayout(l);
    pub.brands = { ...pub.brands, logos: { ...(await bundledLogos()), ...l.brands.logos } };
    res.setHeader('content-type', 'application/json; charset=utf-8');
    setEditableCache(res);
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(pub));
  }

  /* Site-wide settings for every page (nav.js applySiteSettings): hotline,
     announcement, maintenance notice. Only what is switched on is sent. */
  if (u.pathname === '/data/site.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    const c = await siteConfig();
    res.setHeader('content-type', 'application/json; charset=utf-8');
    setEditableCache(res);
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({
      hotline: c.hotline,
      announcement: c.announcement.on ? { ar: c.announcement.ar, en: c.announcement.en } : null,
      maintenance: c.maintenance.on ? { ar: c.maintenance.ar, en: c.maintenance.en } : null,
    }));
  }

  /* The owner's editorial JSON (guides, finder, scenes): an edit made in the
     control room is stored in the database and wins over the bundled file. */
  {
    const cm = /^\/data\/([a-z]+)\.json$/.exec(u.pathname);
    if (cm && ADMIN_CONTENT[cm[1]] && (req.method === 'GET' || req.method === 'HEAD')) {
      const txt = await contentText(cm[1]);
      res.setHeader('content-type', 'application/json; charset=utf-8');
      setEditableCache(res);
      return res.end(req.method === 'HEAD' ? undefined : txt);
    }
  }

  /* Images the owner uploaded in the control room, kept in the database.
     The name is random and never reused, so it may be cached for ever. */
  {
    const um = /^\/data\/uploads\/([^/]+)$/.exec(u.pathname);
    if (um && (req.method === 'GET' || req.method === 'HEAD')) {
      const cadm = catalogAdmin();
      const img = cadm ? await cadm.getUpload(um[1]) : null;
      if (!img) { res.statusCode = 404; return res.end('not found'); }
      res.setHeader('content-type', img.mime);
      res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      return res.end(req.method === 'HEAD' ? undefined : img.bytes);
    }
  }

  let p; try { p = decodeURIComponent(u.pathname); } catch { p = ''; }
  // Clean address -> its page file (/shop -> shop.html), as vercel.json cleanUrls.
  if (/^\/[A-Za-z0-9_-]+$/.test(p)) p += '.html';
  if (p === '/') p = '/index.html';
  /* An address of the old website goes to the matching page here. */
  if (req.method === 'GET' || req.method === 'HEAD') {
    let to = null;
    try {
      to = await oldLink(p.replace(/\.html$/, ''), u.searchParams, async () => ({
        products: new Set((await mergedCatalog()).map(x => String(x.id))), categories: liveCategoryList() }));
    } catch (e) { /* the page-not-found page answers */ }
    if (to) { res.statusCode = 301; res.setHeader('location', to); res.setHeader('cache-control', 'public, max-age=3600'); return res.end(); }
  }
  // Allow-list: this used to serve every file under site/, customer database
  // included (/data/accounts.db). See engine/static-allow.mjs.
  if (!isPublicPath(p)) return notFoundPage(req, res, p);
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !existsSync(f) || !statSync(f).isFile()) return notFoundPage(req, res, p);
  res.setHeader('content-type', MIME[path.extname(f).toLowerCase()] || 'application/octet-stream');
  createReadStream(f).pipe(res);
}
const HTTP_SERVER = http.createServer((await import('./seo-ssr.mjs')).wrap(handle));

/* Hosts stop a container by sending SIGTERM and then killing it. Close the
   listener, let in-flight requests finish, and check the databases point
   cleanly so a redeploy never leaves a half-written WAL behind. */
let SERVER = null;
function shutdown(signal) {
  console.log(`[server] ${signal} — shutting down`);
  const done = () => {
    try { ACCOUNTS && ACCOUNTS.close && ACCOUNTS.close(); } catch (e) {}
    try { CATALOG_ADMIN && CATALOG_ADMIN.close && CATALOG_ADMIN.close(); } catch (e) {}
    try { ANALYTICS && ANALYTICS.close && ANALYTICS.close(); } catch (e) {}
    try { ECWID_STORE && ECWID_STORE.close && ECWID_STORE.close(); } catch (e) {}
    process.exit(0);
  };
  try { SERVER.close(done); } catch (e) { done(); }
  setTimeout(done, 8000).unref();
}
if (!ON_VERCEL) {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
process.on('unhandledRejection', e => console.error('[server] unhandled rejection:', e && e.message || e));

if (!process.env.SADKO_NO_SERVE && !ON_VERCEL)
SERVER = HTTP_SERVER.listen(PORT, async () => {
  console.log(`SADKO self-owned comparer engine on http://localhost:${PORT}`);
  console.log(NVIDIA_KEY
    ? `AI layer ON — ${AI_MODEL}`
    : 'AI layer off (set NVIDIA_API_KEY to enable Nemotron query understanding + offer audit)');
  // Pre-warm headless Chrome so the FIRST real search isn't paying cold-start.
  if (headlessAvailable()) {
    renderPage('about:blank', { waitMs: 300 })
      .then(() => console.log('headless Chrome pre-warmed'))
      .catch(() => console.log('headless pre-warm skipped'));
  }

  /* Ecwid: catch up now, then incremental every 15 minutes and a full
     reconcile daily. The reconcile is the only path that finds DELETIONS,
     because updatedFrom cannot report them.

     Every call is invalidate-then-serve: the source caches the built
     catalogue, so it must be told when the mirror changed. */
  await ready();
  const es = ecwidSync();
  if (es) {
    console.log(`Ecwid sync ON — store ${ECWID_STORE_ID}` +
      (ECWID_BANNER_CATEGORY ? `, banners from category ${ECWID_BANNER_CATEGORY}` : ', no banner category set'));
    /* Named at boot so a misconfigured folder is visible in the log rather
       than only as "my adverts did not appear". */
    {
      const fold = Object.entries(ECWID_AD_FOLDERS);
      console.log(fold.length
        ? '[ecwid] ad folders: ' + fold.map(([sl, id]) => sl + '=' + id).join(', ')
        : '[ecwid] no ad folders configured — banners fall back to the banner- SKU convention');
    }
    const after = r => { ecwidSource().invalidate(); return r; };

    es.syncAll().then(async r => {
      after(r);
      console.log(`[ecwid] first sync: ${r.products} products, ${r.categories} categories, ` +
        `${r.payment} payment, ${r.shipping} shipping, ${r.removed} removed` +
        (r.ads != null ? `, ${r.ads} ads` : ''));
      /* Per slot, plus anything that cannot render, because "3 ads" does not
         answer "why is the square row still the old artwork". */
      try {
        const st = await es.loadAdFolderState();
        if (Object.keys(st.folders).length) {
          const ads = (await ecwidSource().banners());
          const counts = adCounts(ads, st.map);
          console.log('[ecwid] ads by slot: ' +
            Object.entries(counts).filter(([k]) => k !== 'none').map(([k, v]) => k + '=' + v).join(', '));
          const bad = adIssues(ads, st.map);
          for (const b of bad) console.warn('[ecwid] ad ' + b.id + ' (' + b.slot + ') cannot render: ' + b.reasons.join(', '));
          for (const c of st.conflicts) console.warn('[ecwid] ad ' + c.id + ' is in two folders — using ' + c.kept + ', ignoring ' + c.also);
          for (const x of st.failed) console.warn('[ecwid] ad folder ' + x.slot + ' (' + x.id + ') could not be read: ' + x.error);
        }
      } catch (e) {}
    }).catch(e => console.error('[ecwid] first sync failed:', e.message));

    ecwidBackfill().catch(e => console.warn('[ecwid] backfill skipped:', e && e.message));

    if (ECWID_POLL_MS > 0) {
      console.log(`[ecwid] polling every ${Math.round(ECWID_POLL_MS / 1000)}s` +
        /* Read from the environment, not a bare constant: no such binding
           exists, and referencing one would throw at startup — the same shape
           as the ORDER_LOADERS crash, which `node --check` cannot see. */
        (process.env.SADKO_ECWID_WEBHOOK_SECRET ? ' (webhooks also enabled)'
                                                : ' — set a webhook secret for instant updates'));
      setInterval(() => {
        pollEcwid().catch(() => {});
      }, ECWID_POLL_MS).unref();
    } else {
      console.log('[ecwid] polling disabled (SADKO_ECWID_POLL_SECONDS=0) — relying on webhooks');
    }

    setInterval(() => {
      es.syncAll().then(after).catch(() => {});
    }, 24 * 60 * 60 * 1000).unref();

    /* Parked and pending order pushes, retried every 2 minutes. */
    setInterval(() => {
      es.pushPendingOrders(ORDER_LOADERS).catch(() => {});
    }, 2 * 60 * 1000).unref();
  } else if (ECWID_ON) {
    console.log('Ecwid flag is on but no token is configured — serving the seed catalogue');
  }
  /* Hourly, and once soon after a start, when the store has had time to sync. */
  const keepReports = () => { if (REPORTS) saveReports().catch(e => console.warn('[report] could not save:', e && e.message)); };
  setTimeout(keepReports, 3 * 60 * 1000).unref(); setInterval(keepReports, 60 * 60 * 1000).unref();
  /* A daily copy of the databases (engine/backup.mjs): checked hourly, made once
     a day. On where the folder exists, or SADKO_BACKUP_DIR names one. */
  const backupTo = process.env.SADKO_BACKUP_DIR || (existsSync('/var/backups/sadko') ? '/var/backups/sadko/daily' : '');
  if (backupTo) {
    const keepCopy = () => { try { const r = backupDay({ from: path.join(ROOT, 'data'), to: backupTo }); if (!r.already) console.log(`[backup] ${r.day}: ${r.files} databases, ${Math.round(r.bytes / 1048576)} MB`); }
      catch (e) { console.error('[backup] FAILED:', e && e.message); } };
    setTimeout(keepCopy, 60 * 1000).unref(); setInterval(keepCopy, 60 * 60 * 1000).unref();
  }
  const reviews = () => { askForReviews().catch(e => console.warn('[reviews] could not ask:', e && e.message)); };
  setTimeout(reviews, 4 * 60 * 1000).unref(); setInterval(reviews, 3 * 60 * 60 * 1000).unref();
  if (process.env.SADKO_ALERT_TO) setInterval(() => { mailAlerts().catch(e => console.warn('[alerts] e-mail failed:', e && e.message)); }, 10 * 60 * 1000).unref();
  setInterval(() => { const db = accounts(); if (db) db.sweep().catch(() => {}); }, 10 * 60 * 1000).unref();
});

/* SADKO: categories kept off the site until ready (Crafts). Remove the id to show them again. */
const HIDE_CATS = new Set(['167433056']);
async function mergedCatalog(...a) { const l = await mergedCatalogAll(...a);
  return Array.isArray(l) ? l.filter(p => !HIDE_CATS.has(String(p.categoryId)) && !(p.categoryIds || []).some(c => HIDE_CATS.has(String(c)))) : l; }

/* ---- messages from the contact and care forms (fix7) ----------------------
   Every message is stored in data/messages.db with a reference (MSG-XXXXXX)
   and, when SADKO_SMTP_HOST/USER/PASS and SADKO_MAIL_TO are set, e-mailed.
   Port 465 = TLS from the start; any other port = STARTTLS. No npm package. */
let MSG_DB = null;
async function msgDb() {
  if (MSG_DB) return MSG_DB;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(ROOT, 'data', 'messages.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS messages(ref TEXT PRIMARY KEY, kind TEXT, created_at TEXT,
    name TEXT, phone TEXT, email TEXT, subject TEXT, body TEXT, ip TEXT,
    status TEXT DEFAULT 'new', mailed INTEGER DEFAULT 0, mail_error TEXT)`);
  return (MSG_DB = db);
}
async function saveMessage(m) {
  const db = await msgDb(); let ref = '';
  for (let t = 0; t < 6; t++) {
    ref = 'MSG-' + Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(3))).toString('hex').toUpperCase();
    try {
      db.prepare('INSERT INTO messages(ref,kind,created_at,name,phone,email,subject,body,ip) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(ref, m.kind, new Date().toISOString(), m.name, m.phone, m.email, m.subject, m.body, m.ip);
      break;
    } catch (e) { if (t === 5) throw e; }
  }
  mailMessage(ref, m).catch(() => {});
  return ref;
}
async function mailMessage(ref, m) {
  const E = process.env, to = String(E.SADKO_MAIL_TO || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!E.SADKO_SMTP_HOST || !E.SADKO_SMTP_USER || !E.SADKO_SMTP_PASS || !to.length) return false;
  const db = await msgDb(), from = E.SADKO_MAIL_FROM || E.SADKO_SMTP_USER;
  const subject = '[' + ref + '] ' + (m.kind === 'care' ? 'Customer care: ' : m.kind === 'question' ? 'Product question: ' : 'Contact: ') + (m.subject || '');
  const text = 'Reference: ' + ref + '\nForm: ' + m.kind + '\nReceived: ' + new Date().toISOString() +
    (m.name ? '\nName: ' + m.name : '') + (m.phone ? '\nPhone: ' + m.phone : '') + (m.email ? '\nE-mail: ' + m.email : '') +
    '\n\n' + m.body + '\n';
  try {
    await smtpSend({ host: E.SADKO_SMTP_HOST, port: E.SADKO_SMTP_PORT, user: E.SADKO_SMTP_USER, pass: E.SADKO_SMTP_PASS,
      from, to, data: mailData(from, to, subject, text, m.email) });
    db.prepare('UPDATE messages SET mailed=1, mail_error=NULL WHERE ref=?').run(ref);
    return true;
  } catch (e) {
    db.prepare('UPDATE messages SET mail_error=? WHERE ref=?').run(String((e && e.message) || e).slice(0, 200), ref);
    return false;
  }
}
function mailData(from, to, subject, text, replyTo) {
  const b64 = x => Buffer.from(String(x), 'utf8').toString('base64');
  const h = ['From: SADKO website <' + from + '>', 'To: ' + to.join(', '), 'Subject: =?UTF-8?B?' + b64(subject) + '?=',
    'Date: ' + new Date().toUTCString(), 'Message-ID: <' + Date.now() + '.' + Math.random().toString(36).slice(2) + '@sadko-group.com>',
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'];
  if (replyTo) h.push('Reply-To: ' + replyTo);
  return h.join('\r\n') + '\r\n\r\n' + b64(text).replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}
async function smtpSend(o) {
  const tls = await import('node:tls'), net = await import('node:net');
  const port = Number(o.port) || 465, implicit = port === 465, b64 = x => Buffer.from(String(x), 'utf8').toString('base64');
  const steps = [[null, 220], ['EHLO sadko-group.com', 250]];
  if (!implicit) steps.push(['STARTTLS', 220, 'tls'], ['EHLO sadko-group.com', 250]);
  steps.push(['AUTH LOGIN', 334], [b64(o.user), 334], [b64(o.pass), 235], ['MAIL FROM:<' + o.from + '>', 250]);
  for (const t of o.to) steps.push(['RCPT TO:<' + t + '>', 250]);
  steps.push(['DATA', 354], [o.data + '\r\n.', 250], ['QUIT', 221]);
  return new Promise((resolve, reject) => {
    let sock, buf = '', i = 0, done = false;
    const fail = e => { if (done) return; done = true; try { sock.destroy(); } catch (x) {} reject(e); };
    const next = () => {
      i++;
      if (i >= steps.length) { done = true; try { sock.end(); } catch (x) {} return resolve(true); }
      sock.write(steps[i][0] + '\r\n');
    };
    const onData = d => {
      buf += d.toString('utf8');
      let k;
      while ((k = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 2);
        if (!/^\d{3}( |$)/.test(line)) continue;
        const code = +line.slice(0, 3), want = steps[i][1];
        if (code !== want && !(want === 250 && code === 251)) return fail(new Error('smtp ' + code + ' at step ' + i));
        if (steps[i][2] === 'tls') {
          const plain = sock; plain.removeAllListeners('data'); plain.removeAllListeners('error'); plain.setTimeout(0);
          sock = tls.connect({ socket: plain, servername: o.host }, () => next());
          hook(); return;
        }
        next();
        if (done) return;
      }
    };
    const hook = () => {
      sock.setTimeout(20000, () => fail(new Error('timeout at step ' + i)));
      sock.on('data', onData); sock.on('error', e => fail(new Error('net ' + (e.code || 'error') + ' at step ' + i)));
      sock.on('close', () => fail(new Error('closed at step ' + i)));
    };
    sock = implicit ? tls.connect({ host: o.host, port, servername: o.host }) : net.connect({ host: o.host, port });
    hook();
  });
}
