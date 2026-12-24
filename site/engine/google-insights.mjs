/* ============================================================================
   Google's own numbers for the admin portal: cities (Analytics 4) and the words
   people typed in Google (Search Console). Read-only, server to server, so
   nobody on the team needs a Google login.

     SADKO_GOOGLE_KEY_FILE  path of a Google service-account key (JSON)
     SADKO_GA4_PROPERTY     the GA4 property NUMBER (not the G- id)
     SADKO_GSC_SITE         e.g. sc-domain:sadko-group.com
   Anything not set is simply left out of the report.
   ========================================================================== */
import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

export function googleInsights(env = {}, { fetch: f = fetch, read = p => readFile(p, 'utf8') } = {}) {
  const file = String(env.SADKO_GOOGLE_KEY_FILE || '').trim();
  const property = /^\d{5,15}$/.test(String(env.SADKO_GA4_PROPERTY || '').trim()) ? String(env.SADKO_GA4_PROPERTY).trim() : '';
  const site = String(env.SADKO_GSC_SITE || '').trim();
  const on = !!file && !!(property || site);
  let tok = null; const cache = new Map();

  async function token() {
    if (tok && tok.until > Date.now()) return tok.value;
    const key = JSON.parse(await read(file)), now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: key.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
    const jwt = head + '.' + createSign('RSA-SHA256').update(head).sign(key.private_key).toString('base64url');
    const r = await f('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('google token ' + r.status);
    const j = await r.json();
    tok = { value: j.access_token, until: Date.now() + ((j.expires_in || 3600) - 120) * 1000 };
    return tok.value;
  }
  async function post(url, body) {
    const r = await f(url, { method: 'POST', headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('google ' + r.status);
    return r.json();
  }
  const ymd = daysAgo => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

  return {
    on,
    async report(days) {
      if (!on) return { on: false };
      const d = Math.min(365, Math.max(1, Math.round(Number(days) || 30)));
      const hit = cache.get(d);
      if (hit && hit.until > Date.now()) return hit.value;
      const out = { on: true };
      const jobs = [];
      if (property) jobs.push(post('https://analyticsdata.googleapis.com/v1beta/properties/' + property + ':runReport',
        { dateRanges: [{ startDate: d + 'daysAgo', endDate: 'today' }], dimensions: [{ name: 'city' }], metrics: [{ name: 'activeUsers' }], orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }], limit: '15' })
        .then(j => { out.cities = (j.rows || []).map(r => ({ key: r.dimensionValues[0].value, n: +r.metricValues[0].value || 0 })); })
        .catch(e => { out.citiesError = String(e.message || e).slice(0, 80); }));
      if (site) jobs.push(post('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(site) + '/searchAnalytics/query',
        { startDate: ymd(d), endDate: ymd(0), dimensions: ['query'], rowLimit: 25 })
        .then(j => { out.queries = (j.rows || []).map(r => ({ key: r.keys[0], clicks: r.clicks, shown: r.impressions, rank: Math.round(r.position * 10) / 10 })); })
        .catch(e => { out.queriesError = String(e.message || e).slice(0, 80); }));
      await Promise.all(jobs);
      cache.set(d, { value: out, until: Date.now() + (out.citiesError || out.queriesError ? 60000 : 3600000) });
      return out;
    },
  };
}
