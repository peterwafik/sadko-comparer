# Admin tickets: design

Date: 2026-11-24 · Branch: feat/vercel · Status: approved by the owner in conversation; document pending review

## Intent

Admins of the SADKO portal need a way to ask the developer (the portal's **owner** account) to fix a bug, build an enhancement, or answer a question, without going through WhatsApp. A ticket raised in the portal appears automatically in an inbox that **only the owner** can see. The person who raised a ticket can follow its status and read the owner's replies, so they never have to chase the developer for an update.

Most tickets are technical (bugs and enhancements), so the status flow tracks real development steps. A bug is closed only after the person who reported it confirms it's fixed.

## Goals

- Any signed-in admin, whatever their section permissions, can raise a ticket with a title, description, type, suggested priority and up to 3 screenshots.
- Only the owner sees the inbox: every ticket from every admin.
- Every admin has a "My tickets" list showing the status, priority and history of their own tickets, including the owner's replies.
- The owner's Tickets menu item shows a count of New tickets. An admin's menu item shows a count of their tickets waiting on them (Needs info or Ready to check).
- Bilingual Arabic/English like the rest of the portal (RTL default).

## Non-goals

- No email or push notifications. "Appears automatically" means the inbox and the badge.
- No open back-and-forth conversation (option C). The reporter can write only at the two moments the flow asks them to: when the owner asks for more information, and when they reject a fix with "Still a problem".
- No GitHub Issues sync.
- No assigning tickets to anyone other than the owner.
- No deleting tickets. Closed tickets stay as a record.

## Anti-goals (a failure even if it works)

- **Any non-owner seeing another admin's ticket**, including other masters. This includes indirect leaks: ticket titles must not show up in the Activity log, which other admins can open.
- Screenshots reachable without signing in. They may show customer data, so they must not go through the public `/data/uploads/` route.
- Customer-facing text breaking the copy rules: no em dashes in on-screen text.

## Constraints

- Storage is libSQL via `engine/db.mjs` (`openDb` + `storeSpec`): a local file in development and Turso on Vercel, where there's no writable disk. Multi-statement writes use `db.batch(..., 'write')`. There's no `ON DELETE CASCADE`.
- Every `/api/admin/*` route goes through `sectionOf` (`engine/admin-perms.mjs`). Unmapped routes are master-only, so the ticket routes must be mapped explicitly.
- Who counts as the owner comes from the server session (`sess.owner`, from `admin_users.owner`), never from the client.
- Vercel caps request bodies at 4.5 MB. The existing upload route caps images at 3 MB of decoded bytes for that reason. The same cap applies here, with one image per request.
- Non-GET admin requests must carry `x-sadko-admin: 1` (already done by `ADM.api`).

## Approaches considered

1. **Tickets store inside the portal's own database (chosen).** This adds a new module, `engine/admin-tickets.mjs`, on the same database the other admin stores use, following their pattern. Everything stays in one place with the same sign-in and deploy, and the owner-only check lives on the server.
2. **GitHub Issues.** This would suit the developer's workflow, but admins would need GitHub accounts or a server token, and the owner asked for tickets inside the panel. Rejected.
3. **Reuse the `audit` table or a `content` JSON blob.** No extra table, but the Activity log is visible to other admins (which breaks the anti-goal), and a single JSON blob would race on concurrent writes. Rejected.

## Statuses (decided with the owner)

| Key | Arabic | English | Meaning |
|---|---|---|---|
| `new` | جديدة | New | Raised; the owner hasn't read it yet |
| `ack` | تم الاطلاع | Acknowledged | The owner read it and set a priority |
| `info` | مطلوب توضيح | Needs info | The owner needs more detail from the reporter |
| `doing` | قيد التنفيذ | In progress | The owner is working on it |
| `check` | جاهزة للمراجعة | Ready to check | Fixed and live. The reporter should try it on the site |
| `done` | تمت | Done | The reporter confirmed it works, or the owner closed it |
| `wontdo` | لن تُنفّذ | Won't do | Declined or duplicate. A reason is required |

Open = `new, ack, info, doing, check`. Closed = `done, wontdo`.

### Transitions

Pure function `transition(ticket, actor, action)` in the tickets module, with unit tests.

**Owner** (`actor.owner === true`):
- may set any status other than its current one, including reopening a closed ticket (→ `ack` or `doing`);
- moving to `wontdo` needs a non-empty reply (the reason);
- moving to `info` needs a non-empty reply (the question);
- may change `priority` and `type` at any time, and may add a reply without changing status.

**Reporter** (the ticket's `reporter` email, and not the owner):
- in `info`: action `addInfo {text}` (text required). The status returns to `ack`;
- in `check`: action `verify {works: true}` → `done`, or `verify {works: false, text}` (text required) → `doing`;
- may attach screenshots while the ticket is open;
- nothing else. Every other action is refused with `403 not-allowed`.

**Anyone else**: the ticket doesn't exist for them (`404`, so its existence isn't revealed).

Reading a ticket doesn't change its status. Only an explicit owner action moves it from `new` to `ack`.

## Fields

- `type`: `bug` (عطل), `enhancement` (تحسين), `question` (سؤال).
- `priority`: `low` (منخفضة), `normal` (عادية), `high` (عالية), `urgent` (عاجلة: الموقع متوقف / site broken). The reporter suggests it (default `normal`); the owner may change it.
- `title`: 3 to 120 characters. `body`: 1 to 5000 characters. Replies and info texts: 1 to 3000 characters. Plain text, escaped when displayed.

## Data model (`engine/admin-tickets.mjs`, migration namespace `admin_tickets`)

```sql
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, body TEXT NOT NULL,
  type TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL,
  reporter TEXT NOT NULL,                 -- admin email, lower-case
  page TEXT,                              -- optional: portal/site URL the reporter was on
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT
);
CREATE INDEX IF NOT EXISTS tickets_reporter ON tickets(reporter, updated_at DESC);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ticket_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  kind TEXT NOT NULL,        -- created | status | priority | type | reply | info | verify | file
  from_value TEXT, to_value TEXT, text TEXT
);
CREATE INDEX IF NOT EXISTS ticket_events_t ON ticket_events(ticket_id, id);

CREATE TABLE IF NOT EXISTS ticket_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ticket_files_t ON ticket_files(ticket_id);
```

Each change (for example a status change plus a reply) is written in one `batch` that updates `tickets` (status, `updated_at`, `closed_at`) and inserts its event rows. `closed_at` is set when a ticket enters a closed status and cleared when it's reopened.

Files: PNG, JPEG or WebP only, at most 3 MB each and at most 3 per ticket (4th → `409 too-many-files`). They're stored in the table and never written to disk or to `uploads`.

Store opening: `openAdminTickets(path.join(ROOT, 'data', 'admin-tickets.db'))` using `storeSpec`, wired into `compare-server.mjs` next to `catalog-admin` with the same `open(...)` helper. On Vercel it lands in the same Turso database, in its own tables.

## API (all under `/api/admin/`, all mapped to section `any` in `sectionOf`; owner checks happen in the handlers)

| Method & path | Who | Does |
|---|---|---|
| `GET tickets?scope=mine` | any admin | Own tickets, newest activity first |
| `GET tickets?scope=all&status=open\|check\|closed\|<key>` | owner | Inbox. A non-owner asking for `scope=all` → 403 |
| `GET tickets/counts` | any admin | Owner: `{ new }`. Others: `{ waiting }` (own tickets in `info` or `check`). Feeds the menu badge |
| `POST tickets` `{title, body, type, priority, page?}` | any admin | Creates a ticket (`status: new`, plus a `created` event). Returns `{ id }` |
| `GET tickets/<id>` | owner or reporter | Ticket, events (oldest first), file list (id, mime, size), and `allowed` actions for this viewer |
| `POST tickets/<id>/act` `{action, ...}` | owner or reporter | `action` ∈ `status {to, text?}`, `priority {to}`, `type {to}`, `reply {text}` (owner); `addInfo {text}`, `verify {works, text?}` (reporter). Goes through `transition()` |
| `POST tickets/<id>/files` `{data: dataURL}` | owner or reporter, ticket open | Adds one screenshot |
| `GET tickets/<id>/files/<fid>` | owner or reporter | Image bytes, `cache-control: private, no-store` |

Errors: `400 bad-input` (with a bilingual message), `403 not-allowed`, `404 not-found` (also for tickets the viewer may not see), `409 too-many-files`, `413 too-large`.

`GET me` gains `owner: true|false` so the portal knows which view to show. Only the server's check counts.

Nothing ticket-related goes into the `audit` table.

## Portal UI (`assets/js/admin/pages-tickets.js`, new; registered with `ADM.page`)

One page, key `tickets`, group `top` (under the dashboard), icon similar to a ticket/inbox, `perm: 'any'`. Label: owner "التذاكر / Tickets"; everyone else "طلباتى للمطور / My requests".

**Everyone else's view:**
- "تذكرة جديدة / New ticket" button → dialog: type (3 options), title, description, suggested priority, optional screenshots (drop zone or picker, up to 3, uploaded after the ticket is created), and "the page this is about" (optional, pre-filled empty).
- A list of their tickets: number, title, type, priority, status chip, last update.
- Opening a ticket shows the description, screenshots (thumbnails open full size), and a timeline of events with replies. When the status is `info`, a box asks "أضف التوضيح المطلوب / Add the detail asked for". When the status is `check`, it shows "تعمل الآن / Works" and "ما زالت المشكلة / Still a problem" (the latter asks for a short note).

**Owner view:**
- Filter tabs: Open (default), Ready to check, Closed, All. Sortable by priority then last update. The list also shows who raised each ticket.
- The ticket view is the same as above, plus controls for status (select), priority, type and a reply box. "Needs info" and "Won't do" require the reply to be filled in.
- The owner can also raise tickets (useful for notes to self). The same dialog is used.

**Badge:** `ADM.setBadge('tickets', n)` from `GET tickets/counts`, fetched when the shell loads and after any ticket action.

Status chip colours follow the portal's existing chip styles in `assets/css/admin.css`: new = accent, info/check = amber (waiting on the reporter), doing = blue, done = green, wontdo = grey. Bump the `?v=` cache-busters on any changed asset in `admin.html`.

## Testing

- `engine/admin-tickets.test.mjs` (runs under `npm test`, `:memory:` database):
  - `transition()` for every role × status × action, including the required-text rules and reopening;
  - store: create, list mine vs. all, counts, batch atomicity (status + reply in one write), file cap and size cap, `closed_at` set and cleared.
- `engine/admin-perms.test.mjs`: `sectionOf('tickets…')` → `any`.
- An HTTP end-to-end check against a local server with two admin accounts (owner and plain admin), covering create → owner sees it, the other admin gets 404 on it → info → addInfo → doing → check → still a problem → check → works → done. Back up `data/admin-auth.db` before creating accounts and restore it afterwards.
- A visual check of both views in the browser, Arabic and English.

## Settled after review

- **The owner is the developer.** The owner said "my admin panel only as the owner". In production the owner flag belongs to the developer's account. The inbox is keyed on `sess.owner`.
- **If ownership moves** (operator CLI `--master`), the inbox moves with it. That's intended: tickets go to whoever owns the site. A former owner keeps reporter access to tickets they raised themselves.
- **Removed and re-invited emails.** A reporter may see a ticket only if their account's `created_at` is on or before the ticket's `created_at`. Re-inviting an existing account keeps `created_at` (the upsert doesn't touch it). Removing an account and inviting the email again gives it a new `created_at`, so the new holder can't see the old tickets. `adminAuth.info()` gains `createdAt`.
- **Live badge.** The portal re-fetches `tickets/counts` every 60 seconds while the tab is visible, so a new ticket shows up without a reload.
- **One access check.** A single pure function `viewerRole(ticket, me, account)` in the tickets module returns `'owner' | 'reporter' | null`. Every per-ticket route uses it and nothing else. Masters have no extra rights. The tests cover a plain admin, a non-owner master and a re-invited email.
- **The portal shell** (`core.js`) must keep `owner` from `GET me`. The page label is chosen by a function rather than a fixed pair, so the owner sees "Tickets" and everyone else sees "My requests".

## Builder's calls (not discussed with the owner)

- Exact Arabic wording of the labels (keep Modern Standard Arabic, no em dashes).
- Icon choice, spacing and the precise chip colours within the existing palette.
- Pagination on the inbox: not needed at first. Cap the list at the 200 most recent tickets.

## Out of scope for this work

- Deploying to production (the owner says "deploy" separately).
- Email notifications or a GitHub sync (possible later additions).
