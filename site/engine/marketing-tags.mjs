/* ============================================================================
   Marketing tag ids, read from the server's environment.
   ----------------------------------------------------------------------------
   SADKO_GA4_ID      Google Analytics 4 measurement id, e.g. G-AB12CD34EF
   SADKO_CLARITY_ID  Microsoft Clarity project id, e.g. k3x9abcd1e

   These ids are public (they appear in every page a browser loads), so the
   endpoint that hands them out is public too. An id that is missing or not
   well formed is left out, and the browser then never loads that tool.
   ========================================================================== */

const GA4 = /^G-[A-Z0-9]{4,16}$/;
const CLARITY = /^[a-z0-9]{6,20}$/;

export function marketingTags(env = {}) {
  const out = {};
  const ga4 = String(env.SADKO_GA4_ID || '').trim().toUpperCase();
  const clarity = String(env.SADKO_CLARITY_ID || '').trim().toLowerCase();
  if (GA4.test(ga4)) out.ga4 = ga4;
  if (CLARITY.test(clarity)) out.clarity = clarity;
  return out;
}
