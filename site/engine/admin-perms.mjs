/* ============================================================================
   Who may do what in the admin portal.

   A MASTER can do everything and manages admins (invites, removals, access);
   the OWNER is the one master nobody else can change (see canManage below).
   Every other admin has, per section, 'view' or 'edit' (absent means no
   access). The server
   checks every /api/admin request against this; the portal only hides what
   the server would refuse anyway.

   Pure: the routes and the auth store call these.
   ========================================================================== */

export const SECTIONS = ['scenes', 'ads', 'shop', 'guides', 'finder', 'site', 'orders', 'products', 'coupons',
                         'delivery', 'payments', 'customers', 'activity'];
export const FULL = Object.fromEntries(SECTIONS.map(s => [s, 'edit']));
const LEVELS = new Set(['view', 'edit']);

export function cleanPerms(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const s of SECTIONS) if (LEVELS.has(input[s])) out[s] = input[s];
  return out;
}

/* The section an /api/admin/<rest> request belongs to. 'any' is open to every
   signed-in admin; 'master' is the master's alone, which is also what an
   unmapped route gets, so a new route is closed until someone maps it. */
export function sectionOf(rest, method = 'GET') {
  const r = String(rest || '').replace(/^\/+/, '');
  const seg = r.split('/');
  if (r === 'me' || r === 'overview' || r === 'ecwid') return 'any';
  if (r === 'ecwid/sync') return 'products';
  if (seg[0] === 'store' && seg[1]) {
    const m = { orders: 'orders', products: 'products', customers: 'customers', coupons: 'coupons', payments: 'payments', delivery: 'delivery' }[seg[1]];
    if (m) return m;
  }
  if (seg[0] === 'ecwid' && (seg[1] === 'orders' || seg[1] === 'push')) return 'orders';
  if (seg[0] === 'ecwid' && (seg[1] === 'customer' || seg[1] === 'customers')) return 'customers';
  if (seg[0] === 'reviews') return 'customers';
  if (seg[0] === 'leftovers' || seg[0] === 'analytics') return 'products';
  if (r === 'delivery-classes') return 'delivery';
  if (seg[0] === 'ads') return 'ads';
  if (seg[0] === 'shop') return 'shop';
  if (seg[0] === 'content' && ['scenes', 'guides', 'finder'].includes(seg[1])) return seg[1];
  if (r === 'site/link-targets') return 'scenes';
  if (r === 'site/settings') return 'site';
  if (r === 'upload') return 'guides';
  if (r === 'audit') return 'activity';
  /* Tickets: open to every admin; owner / reporter checks are in the handlers
     (engine/admin-tickets.mjs viewerRole), so a master gains nothing here. */
  if (seg[0] === 'tickets') return 'any';
  return 'master';
}

/* Who may manage whom (2026-11-20). There can be several masters, but one of
   them is the OWNER: the account the site belongs to.
     · nobody manages their own account from the portal;
     · nobody but the operator CLI can touch the owner;
     · the owner manages every other account, masters included;
     · any other master manages only the accounts they created.
   actor / target: { email, role, owner, createdBy }. */
export function canManage(actor, target) {
  if (!actor || !target || !actor.email || !target.email) return false;
  if (actor.email === target.email) return false;
  if (target.owner) return false;
  if (actor.owner) return true;
  if (actor.role !== 'master') return false;
  return !!target.createdBy && target.createdBy === actor.email;
}
/* Only the owner turns an account into a master, or back into an admin. */
export const canSetRole = actor => !!(actor && actor.owner);

export function allowed(role, perms, section, write) {
  if (role === 'master') return true;
  if (section === 'any') return true;
  if (section === 'master') return false;
  const level = (perms || {})[section];
  return write ? level === 'edit' : level === 'view' || level === 'edit';
}
