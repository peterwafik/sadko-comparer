# Admin Tickets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins raise bug/enhancement/question tickets in the portal; only the owner sees the inbox; reporters follow status and confirm fixes.

**Architecture:** A new libSQL store `engine/admin-tickets.mjs` (pure `transition()` + `viewerRole()` + store), served by new `/api/admin/tickets*` routes in `compare-server.mjs` (section `any`, owner/reporter checked by `viewerRole` only), and a new portal page `assets/js/admin/pages-tickets.js`.

**Tech Stack:** Node 22 ESM, `@libsql/client` via `engine/db.mjs`, `node --test`, vanilla JS portal (`window.ADM`).

**Spec:** `docs/superpowers/specs/2026-11-24-admin-tickets-design.md`

## Global Constraints

- Statuses exactly: `new, ack, info, doing, check, done, wontdo`; open = first five, closed = `done, wontdo`.
- Types `bug, enhancement, question`; priorities `low, normal, high, urgent` (default `normal`).
- Lengths: title 3–120, body 1–5000, reply/info/verify text 1–3000 (trimmed).
- Files: png/jpeg/webp only, ≤ 3,000,000 decoded bytes, ≤ 3 per ticket, one per request, never via `/data/uploads/`.
- Nothing ticket-related is written to the `audit` table.
- Non-owner, non-reporter → `404 not-found` (never 403) for any per-ticket route.
- On-screen copy: Arabic (MSA) + English, no em dashes.
- Multi-statement writes use `db.batch([...], 'write')`.

## Review Focus

1. A non-owner **master** asking for `scope=all` or another admin's ticket id → refused (403 / 404). Test in Task 2 e2e.
2. An email removed then re-invited → cannot see tickets created before the new account. Unit test in Task 1 (`viewerRole`) + e2e in Task 2.
3. Reporter tries an owner action (`status`, `priority`, `reply`) or `verify` when status isn't `check` → `403 not-allowed`, ticket unchanged. Unit test Task 1.
4. 4th screenshot / 3.1 MB image / a `text/html` data URL → 409 / 413 / 400. Unit test Task 1 (store) + e2e Task 2.
5. Owner moves to `info` or `wontdo` with empty reply → 400 and no status change. Unit test Task 1.

---

### Task 1: Tickets store and rules

**Files:**
- Create: `site/engine/admin-tickets.mjs`
- Test: `site/engine/admin-tickets.test.mjs`

**Interfaces:**
- Produces:
  - `STATUSES, OPEN, TYPES, PRIORITIES` (arrays)
  - `viewerRole(ticket, me, account) -> 'owner'|'reporter'|null` — `me = {email, owner}`, `account = {createdAt}|null` (the reporter's admin row). Owner wins. Reporter iff `me.email === ticket.reporter` AND `account` AND `account.createdAt <= ticket.created_at`.
  - `transition(ticket, role, action) -> { error } | { set: {status?, priority?, type?}, events: [{kind, from_value, to_value, text}] }` — pure; `action = {action, to?, text?, works?}`; errors `'not-allowed'`, `'bad-input'`.
  - `openAdminTickets(file) -> Promise<store>`; store methods (all async):
    - `create({title, body, type, priority, page, reporter}) -> {id} | {error:'bad-input'}`
    - `get(id) -> ticket|null` (row incl. `created_at`)
    - `detail(id) -> {ticket, events, files:[{id,mime,size}]}|null`
    - `list({reporter?, status?: 'open'|'check'|'closed'|'all'|<key>, limit=200}) -> ticket[]` ordered `updated_at DESC`
    - `counts({owner, email}) -> {new}|{waiting}`
    - `act(id, role, action, actor) -> {ok:true, ticket} | {error}` (calls `transition`, writes one batch, maintains `updated_at`/`closed_at`)
    - `addFile(id, {mime, bytes, actor}) -> {id} | {error:'too-many-files'|'too-large'|'bad-image'|'closed'}`
    - `file(id, fid) -> {mime, bytes}|null`

- [ ] **Step 1: Write failing tests** in `admin-tickets.test.mjs` (`openAdminTickets(':memory:')`):
  - `viewerRole`: owner → `'owner'`; reporter with `createdAt` before ticket → `'reporter'`; same email with `createdAt` after ticket → `null`; other master (`owner:false`) → `null`; `account=null` → `null`.
  - `transition` owner: `status {to:'info'}` without text → `bad-input`; with text → set `{status:'info'}`, events `status` + `reply`; `wontdo` same rule; `done → doing` allowed (reopen); same status → `bad-input`; `priority {to:'urgent'}` ok; `reply {text:''}` → `bad-input`.
  - `transition` reporter: `addInfo` in `info` → `ack`; `addInfo` in `doing` → `not-allowed`; `verify {works:true}` in `check` → `done`; `verify {works:false}` without text → `bad-input`; with text → `doing`; `status`/`priority`/`reply` → `not-allowed`.
  - store: `create` with 2-char title → `bad-input`; create → status `new`, `created` event; `list({reporter})` returns only that reporter's; `list({status:'open'})` excludes `done`; `counts({owner:true})` = `{new:n}`, `counts({owner:false,email})` counts own `info`+`check`; `act` to `done` sets `closed_at`, back to `doing` clears it; `addFile` 4th → `too-many-files`, 3,000,001 bytes → `too-large`, `text/html` → `bad-image`, on a `done` ticket → `closed`.
- [ ] **Step 2:** `cd site && node --test engine/admin-tickets.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** Implement `admin-tickets.mjs` with the spec's three tables (migration namespace `admin_tickets`, id 1), following `catalog-admin.mjs`'s `openDb`/`storeSpec`/`db.prepare` pattern. Timestamps ISO strings; `created_at` compare is string compare of ISO.
- [ ] **Step 4:** Run test → PASS; run `npm test` → no regressions.
- [ ] **Step 5:** Commit `feat(admin): tickets store with owner/reporter rules`.

### Task 2: Server routes

**Files:**
- Modify: `site/engine/admin-perms.mjs` (`sectionOf`: `seg[0]==='tickets'` → `'any'`), `site/engine/admin-perms.test.mjs`
- Modify: `site/engine/admin-auth.mjs` `info()` → add `createdAt: u.created_at`
- Modify: `site/compare-server.mjs` — open the store next to `catalog-admin` (`open('admin-tickets', () => openAdminTickets(path.join(ROOT,'data','admin-tickets.db')))`, accessor `adminTickets()`); `GET me` adds `owner: me.owner`; ticket routes inside the admin `try` block before other routes.
- Test: e2e script `<scratchpad>/tickets-e2e.mjs` (not committed)

**Interfaces:**
- Consumes: Task 1 store + `viewerRole`.
- Produces: the API table in the spec, exactly. `GET tickets/<id>` returns `{ticket, events, files, role, allowed:[action names]}`. Per-ticket handlers: load ticket → `account = await adminAuth.info(ticket.reporter)` → `role = viewerRole(...)` → `null` ⇒ 404.

- [ ] **Step 1:** Add `sectionOf('tickets')`, `('tickets/5/act','POST')`, `('tickets/5/files/2')` → `'any'` assertions; run → FAIL; implement; PASS.
- [ ] **Step 2:** Implement routes + `me.owner` + `info().createdAt`. File GET: `content-type` = stored mime, `cache-control: private, no-store`. Bilingual `message` on 400s.
- [ ] **Step 3:** Back up `site/data/admin-auth.db`; start local server; create owner, plain admin A, non-owner master M (operator CLI / store directly). Run e2e: A creates → owner `scope=all` sees it; M `scope=all` → 403, M `GET tickets/<id>` → 404; owner `info` w/o text → 400; owner `info` with text; A `addInfo` → `ack`; owner `doing`, `check`; A `verify works:false` w/o text → 400, with text → `doing`; owner `check`; A `verify works:true` → `done`; A uploads 1 png ok, html data URL → 400; counts for owner/A correct; remove A + re-invite A → `GET tickets/<id>` → 404. Restore the backup. All steps print PASS.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(admin): ticket routes, owner-only inbox`.

### Task 3: Portal page

**Files:**
- Create: `site/assets/js/admin/pages-tickets.js`
- Modify: `site/assets/js/admin/core.js` (keep `owner` in `ME` from `GET me`; `label` may be a function `() => [ar,en]` at both call sites; start a 60 s `tickets/counts` poll in `shell()` when `document.visibilityState==='visible'`, setting `setBadge('tickets', owner ? new : waiting)`; expose `ADM.refreshTicketBadge()`)
- Modify: `site/assets/css/admin.css` (status chips `chip--st-<key>`, timeline), `site/admin.html` (add script, bump `?v=` on core.js/admin.css)

**Interfaces:**
- Consumes: Task 2 API; `ADM.page, api, modal, field, input, textarea, select, dropZone, readImage, toast, date, esc, t, me, setBadge`.

- [ ] **Step 1:** Register `ADM.page('tickets', {group:'top', icon, perm:'any', label: () => me().owner ? ['التذاكر','Tickets'] : ['طلباتى للمطور','My requests'], render})`. List view (owner: tabs Open/Ready to check/Closed/All + reporter column; others: own list) + "New ticket" dialog (type, title, body, priority, page, up to 3 screenshots uploaded after create) + detail view (`#/tickets?id=N`) with timeline, thumbnails (fetched via file route), and only the controls in `allowed`.
- [ ] **Step 2:** Browser check against local server, owner and plain admin, Arabic and English: create with screenshot, badge appears for owner within 60 s, full flow to `done`, Won't do requires reason. No console errors.
- [ ] **Step 3:** `npm test` → PASS (scenes test ties admin.html; confirm still green).
- [ ] **Step 4:** Commit `feat(admin): tickets page for admins and the owner`.
