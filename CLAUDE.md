# CLAUDE.md

Context for coming up to speed quickly. Keep this current when architecture or
conventions change; `git log` is the detailed history.

## What this is

A personal GTD tool modeled on the MonkeyGTD (mGSD) workflow. **Multi-user:**
accounts with login/registration, per-user content documents, and a public
ephemeral demo. The whole app is a **story river SPA** — the browser renders
everything (GTD logic, markdown, dashboards, the tiddler view/edit UI); the
server is a thin, stateless-per-request shell that only handles auth, admin,
and loading/saving the one JSON document each user owns. This is the result
of a completed migration away from an earlier server-rendered design — see
"How the SPA migration went" below for the history, if you need it.

## Run / dev

- Always use the venv: `venv/bin/python app.py` (serves on :5000, debug reload on).
- Preview/verify via the `preview_*` tools (config in `.claude/launch.json`, name
  `flask-app`), not raw shell servers. Screenshots have been flaky this project —
  prefer `preview_eval` / DOM inspection to verify.
- **Auth is on:** every route is login-gated, so the app redirects to `/login`
  until you sign in. Run `venv/bin/python migrate_multiuser.py` once on a fresh
  checkout to create the owner account, build the demo seed
  (`content/demo-seed.json`), and make the `claude-test` sandbox. Set
  `FLASK_SECRET_KEY` in the env for any real deployment (a dev fallback keeps
  local runs working).
- For automated/preview testing, sign in as `claude-test` (a member sandbox) so you
  never touch real or demo data; or click **Try the demo** on `/login` (`POST /demo` —
  no login needed, `GET /demo` returns 405).
- The server is stateless per request now (no in-memory working copy — see
  storage.py below), but production still runs **one gunicorn worker** (`-w 1 --threads 4`) on
  purpose: the `rev` compare-and-swap and `accounts.py` registry writes are guarded by
  process-local `threading.Lock`s, so >1 worker can silently lose a save. See DEPLOY.md.

## Architecture

- **`storage.py`** — persistence only. All of a user's content lives in **one
  JSON doc, `content/<username>.json`** (`{schema, username, config,
  tiddlers:[...], rev}`). The acting user is chosen per request by the
  **`_current_user` contextvar**, set by `app.before_request` from the
  logged-in identity. `_load_doc`/`_save_doc` are the only code that knows
  it's a file. **No in-memory working copy, no dirty tracking** — every read
  loads straight from disk and `put_doc_for_api` (the only write path) saves
  straight back, atomically (temp file + rename), under a lock. Public
  surface: `get_doc_for_api`/`put_doc_for_api` (backing `GET`/`PUT
  /api/doc`), `load_config`, `Tiddler`/`_tiddler_from_dict` (the PUT
  validator — every tiddler round-trips through it so a malformed client
  payload can't corrupt storage), and the whole-document lifecycle helpers
  (`create_empty_doc`, `clone_doc`, `delete_user_doc`, `sweep_demo`,
  `touch_doc`, `doc_exists`) backing registration, the demo, and account
  deletion.
- **`accounts.py`** — the **user registry + password hashing** (werkzeug), stored in
  `content/users.json` (`{username: {password_hash, display_name, role, created}}`).
  Kept separate from storage so storage stays web/security-free, and because a login
  must be resolved *before* we know which content doc to load. `_load`/`_save` are
  the only file-aware code (the auth seam). Validation blocks reserved/system names
  and the `demo-` prefix. **Demo users are not in here** — they're prefix-named
  (`demo-<token>`), passwordless, and identified by their doc's existence.
- **`app.py`** — Flask routes for auth (`/login`, `/logout`, `/register`,
  `/demo`), account (`/account`, `/account/delete`), admin (`/admin/*`), the
  `GET`/`PUT /api/doc` document API, and the app shell (`/`, which renders an
  empty river — everything in it comes from the browser). That's the whole
  route table now; there's no server-side GTD view or mutation surface left.
- **`static/js/gtd.js`, `doc.js`, `wikitext.js`** — the GTD logic (types,
  statuses, contexts, projects, sub-projects, dependencies, ticklers,
  cleanup), document mutations (including the rename/delete reference
  cascades), and markdown/wikilink/macro rendering. All pure functions
  taking the tiddler array as a parameter. Covered by the shared JSON
  fixtures in `tests/cases/*.json`, run through `tests/js/runner.html` in
  headless Chromium (`tests/test_js.py`) — the only remaining test coverage
  for this logic; there's no Python equivalent left to test it against.
- **`static/js/store.js`** — the client-side document store: loads the boot
  doc once (inlined into the shell — see `inject_boot_doc` below), holds it
  as the working copy, and is **the sole writer**. Every mutation
  (`static/js/actions.js`) goes straight into `store.mutate()` — no server
  round-trip for the mutation itself. `store.save()` (`PUT /api/doc`) is the
  only thing that touches disk, wired to the sidebar Save button and to
  logout (`static/js/persistence.js`'s `initPersistence`).
- **`static/js/actions.js`** — one function per mutation (`setStatus`,
  `toggleStar`, `convertType`, `deleteTiddler`, `saveTiddler`,
  `updateFields`, `quickAdd`, `cleanupDelete`, `setPalette`), each calling
  `gtd.js`/`doc.js` and `store.mutate()` directly, synchronously. **Any new
  mutation path must go through here** — nothing else should touch
  `store.mutate()`.
- **`static/js/render/*.js`** — lit-html render functions: `macros.js`
  (the reusable row/panel building blocks), `home.js` (the home working
  view, opened as an ordinary river card at url `/`), `tiddlerCard.js` (a
  tiddler's rich view), `editCard.js`
  (the vanilla title/tags/body editor), `dashboards.js` (GTD summary,
  cleanup, the `/all|/tag|/search` tiddler-grid family, and settings),
  and `work.js` (the migrated legacy dashboards and bulk Quick Add).
- **`static/js/dashboard-data.js` and `capture.js`** — dashboard queries
  and bulk outline conversion. Contacts, areas, realms, and reference
  items are typed with tags. Relationships use their titles as tags, so
  the existing rename and delete cascades cover them. Delegated actions
  keep a `Delegated` tag when completed from Waiting For with a contact.
- **`static/app.js`, `static/js/persistence.js`, `static/js/keyboard.js`** — the story river SPA shell: `app.js` owns the card stack, URL hash, sidebar tags/tabs, and client-side router (`clientViewTemplate`); `persistence.js` owns dirty tracking, the Save button, 409 conflict resolution, save-before-logout, demo autosave, and JSON export; `keyboard.js` owns the slug-tracked row cursor and shortcuts. `/account` is the one remaining surface without a client-side route — it uses an allowlisted same-origin fetch-and-lift fallback (`viewCardBody`), since account mutations (delete) are out of scope for this migration.
- **`templates/`** — just the shell (`base.html`, `river.html`) and the
  pages that are still genuinely server-rendered: `login.html`,
  `register.html`, `account.html`, `admin.html`, `goodbye.html`,
  `auth_base.html`.

## The tiddler model

Fields (both `storage.Tiddler` in Python and the shape in `static/js/doc.js`):
`slug, title, body, tags[], created, modified, due, repeat, completed,
parent, depends_on, starred`. Slug is derived from title, stable after
creation, used as the hash/URL key. `due`/`repeat` = ticklers; `completed` =
ISO date stamped when Done/Complete first applied; `parent` = project's
parent (sub-projects); `depends_on` = an action's antecedent. `starred` = a
plain bool (the only non-string field), a user flag on Action/Project/
Tickler; toggled via `actions.toggleStar`, shown as the `starToggle` macro
(filled star on, hollow off).

**Renames and deletes cascade**, entirely client-side now
(`static/js/doc.js`). Because relationships are stored as the *title* string
(an action tagged with its project/context title; `parent`/`depends_on` hold
titles), `doc.saveTiddler` detects a title change on an existing slug and
rewrites every reference to the old title across the other tiddlers — tags,
`parent`, `depends_on`. `doc.deleteTiddler` does the mirror image. Body
`[[wikilinks]]` are left alone in both cases. **Slug stays frozen** through a
rename, so `slug != slugify(new title)`: to *link* to a tiddler by title use
`doc.slugForTitle`, never `slugify` — the latter only works for links whose
text is the original title. The server's `PUT /api/doc` does **not** run
these cascades — it's a dumb "replace tiddlers wholesale" endpoint; the
client is expected to have already computed the correct final state before
PUTting.

## UX model — IMPORTANT, this was deliberately chosen

- **No standalone view mode.** Clicking any tiddler opens its **view card**
  (`tiddlerCard.js`), which renders the body *and* hosts editable GTD field
  widgets that update the client store immediately on change (`actions.updateFields`,
  no separate form-submit step; persisted to disk when the user clicks the sidebar
  Save button, which flashes `"saved ✓"`).
- **Edit** (`editCard.js`, swapped in place via a card's "edit" link) is a
  **vanilla editor** for existing tiddlers — title, raw tags, body — identical
  for every type, with GTD-only fields preserved as hidden inputs and an
  explicit save button (intentionally kept, by user preference — unlike the
  view widgets). Brand-new tiddlers are created via the MonkeyGTD-style `+`
  title prompt (`promptQuickCreate` in `app.js`), which creates the tiddler
  and opens its view card immediately.
- Dashboards are the "view": the GTD dashboard, next-actions-by-context,
  projects dashboard, ticklers, cleanup — all client-rendered, opened as
  river cards. A project's own card lists its actions grouped by status.
- Sidebar is tabbed: **Work / Review / Tags** (active tab persisted in
  sessionStorage). The **Tags** panel is document-derived — rendered
  client-side (`renderSidebarTags` in app.js) from `doc.allTags`, live-updated
  on every mutation via `store.onChange`.
- There is **no no-JS fallback** — that was a deliberate scope cut when the
  migration to full client-side rendering completed (see the history
  section below). `/`+hash addressing is the only way to reach a tiddler or
  dashboard; there's no direct `/tiddler/<slug>` route anymore.

## Tests

`pytest` suite in `tests/`: `test_storage.py` (persistence: slugify,
`get_doc_for_api`/`put_doc_for_api`'s rev compare-and-swap and schema
validation, the account/document lifecycle helpers), `test_api.py` (the
`GET`/`PUT /api/doc` routes, the inlined boot doc and its `</script>`
escaping), `test_app.py` (what's left of the Flask shell — asserts the
legacy GTD routes are gone, not just locked), `test_auth.py` (login gate,
register, account deletion, demo, admin), `test_accounts.py`,
`test_migrate.py`, `test_security.py`, `test_import_tiddlywiki.py`, and
`test_js.py` (drives `tests/js/runner.html` in
headless Chromium via Playwright, checking `gtd.js`/`doc.js`/`wikitext.js`
against the shared fixtures in `tests/cases/*.json` — the only coverage left
for that logic).

```
venv/bin/pip install -r requirements-dev.txt
playwright install chromium   # once — ~150MB, cached in ~/.cache/ms-playwright
venv/bin/python -m pytest
```

`tests/conftest.py` isolates storage per test (redirects `DATA_DIR` to a tmp
dir, resets the current-user contextvar), so tests never touch real data.
**Run the suite before every commit** and keep it green; add/update tests
with behavior changes. See [README-DEV.md](README-DEV.md) for more.

## Conventions / gotchas

- **The client store is the sole writer.** `static/js/actions.js` mutates
  `store.mutate()` directly; there's no server round-trip for a mutation
  itself, and no legacy route to fall back to — they're deleted. A new
  mutation needs a new `actions.js` function, not a new Flask route.
- **`PUT /api/doc` is the only disk write**, and it's a full compare-and-swap
  of the whole document (`rev` must match, or 409 with the server's current
  doc). Wired to the sidebar Save button and to logout
  (`store.save()`/`attemptSave()` in `static/js/persistence.js`) — a demo account also
  autosaves on a 2-second debounce (no visible Save button for it).
- **Save conflict UX**: a 409 offers three choices via a native `prompt()`
  (this app has no custom modal UI) — `reload` (discard local, take
  theirs), `overwrite` (force local over theirs, via
  `store.overwriteRev`), or `download` (Blob backup first, then asks
  again). Always offer the third so no path can lose data silently.
- **Palette FOUC guard**: the server renders `<html data-theme>` from the
  last-*saved* palette (`inject_palette`); an unsaved palette change is
  mirrored to `localStorage` (keyed by username, in `actions.setPalette`)
  and applied by the one inline `<script>` in `base.html`'s `<head>`, before
  first paint, so an unsaved change doesn't flash the old color on reload.
- Setting an action's dependency bumps it to Future **once** (not enforced after).
- **One box per tiddler/card, sections divided by `<hr class="section-divider">`
  — not multiple stacked boxes.** `.content-box` (shared with `.tiddler`) is the
  single visual box; `.gtd-panel` sections inside it carry no border/background of
  their own. `.view-card` (a dashboard opened in the river) has no box of its own
  either. The `/all`, `/tag/*`, and `/search` grids are the deliberate exception —
  each result is its own tiddler, so each keeps its own `.tiddler-card` box.
- **Settings / theming:** the color palette is a real user setting stored in
  the `config` slot of the doc (`config.palette`). `dashboards.js`'s
  `settingsView` applies it live (`document.documentElement.setAttribute`)
  and calls `actions.setPalette`; palettes are `:root[data-theme="…"]` blocks
  in style.css.
- Test tiddlers: create/delete via the app; the user doesn't mind data drift, but
  clean up obvious throwaways.
- **Auth / accounts:** roles are `admin` / `member` / `demo`. The login gate is
  enforced in `before_request`, not per-route decorators — a new route is protected
  automatically; only add to `PUBLIC_ENDPOINTS` if it must be reachable logged-out.
  `before_request` also `touch_doc()`s a demo user's file on every request
  (not just writes) so `sweep_demo`'s idle-TTL doesn't sweep an active-but-
  reading demo session mid-use. **Demo** accounts are disposable: created via
  `POST /demo` (the **Try the demo** button on `/login`; `GET /demo` returns 405)
  from `demo-seed`, autosaved on a 2-second debounce (no Save button), deleted
  on logout or by `sweep_demo`'s idle-TTL on the next `POST /demo` visit.
- **Admin page** (`/admin` → `/admin/users`): a single full page, deliberately
  outside the SPA river (not in app.js's link-interception list) — the user
  called this out explicitly, it's fine for an infrequent admin screen to just
  navigate. Gated by `admin_required` (stacks on `login_required`). Lists every
  registered account with an inline role-change `<select>` (`POST
  /admin/users/<username>/role`) and a delete button (`POST
  /admin/users/<username>/delete`, via `accounts.delete_user` +
  `storage.delete_user_doc`). Guards: can't change your own role or delete your
  own account from this page (self-service covers that at `/account`), and
  can't demote the last remaining admin. Structured with a tab bar
  (`.admin-tabs`) even though "Users" is the only tab today, since more admin
  tabs are expected later.
- **Tests & the gate:** `app_client` runs with `LOGIN_DISABLED=True` (exercises the
  app as `DEFAULT_USER`, unchanged pre-auth behavior); `auth_client` enables the real
  gate for the auth flows. Both are in `tests/conftest.py`, which also resets the
  current-user contextvar between tests. `make_tiddler` writes straight to
  disk (there's no server-side tiddler-mutation API to save through
  anymore); a test that needs a tiddler in the *logged-in session's* document
  specifically should PUT `/api/doc` instead (see `_put_tiddler` helpers in
  `test_api.py`/`test_auth.py`) — `make_tiddler` runs outside any request
  context, so it wouldn't see the contextvar `/login` set.

## Not built yet / open threads

- Immediate client-store updates happen on tiddler view widgets and dashboard
  quick-add boxes (persisted to disk via the sidebar Save button, with
  `localStorage` draft backup); the vanilla editor and account-delete flow keep
  explicit buttons.
- Multi-user auth is **done** (accounts, login/registration, self-service
  account deletion, ephemeral demo, an **admin "manage all users" page** at
  `/admin`). Hosting/deployment still needs a real `FLASK_SECRET_KEY` in any
  real deployment. The server is stateless-per-request, but **gunicorn is
  pinned to `-w 1 --threads 4`**: `put_doc_for_api`'s rev compare-and-swap and
  `accounts.py`'s user-registry writes are only atomic within one process, so
  concurrent saves across workers can lose one silently. Raising `-w` needs an
  `fcntl.flock` on a sidecar lockfile around load-compare-save in both modules
  first; scaling across *hosts* would need a real document store with conditional
  writes.
- **Import of account data** — export is a client-side Blob download of the
  live store (`account.html`'s "Download my data" button, wired in
  `static/js/persistence.js`'s `initPersistence`/`downloadDocBlob`). Re-upload/import
  is still open.
- **Two tabs open at once**: accepted as-is for now — a stale write in one
  tab surfaces as the save-conflict prompt described above; there's no
  `BroadcastChannel` cross-tab warning.
- `created`/`modified` timestamps are stamped by the browser's clock now
  (`static/js/doc.js`), not the server's — worth knowing if you're debugging
  a timestamp that looks "wrong" relative to server logs.

## How the SPA migration went (history)

The app used to be entirely server-rendered: every dashboard and tiddler
view was a Flask route + Jinja template, mutations were POST-and-redirect,
and `storage.py` held an explicit-save in-memory working copy (`_memory`/
`_dirty`, flushed to disk by the sidebar Save button). A progressive-
enhancement JS layer (`static/app.js`) turned that into a "story river" —
tiddlers and dashboards opened as cards in a stack instead of full-page
navigations — but every card was still fetched HTML, and every mutation
still POSTed to a Flask route.

That was migrated away in ten steps, each landed as its own commit, moving
authority (both rendering and writes) to the browser one surface at a time
while keeping the app working and the reference Python implementation in
place until the client-side port was proven against it:

0. Fixed a wikilink bug (`slugify` vs `slug_for_title`) so the shared test
   fixtures encoded correct behavior from the start.
1. Ported `gtd.py`/`storage.py`/`wikitext.py`'s logic to
   `static/js/gtd.js`/`doc.js`/`wikitext.js` — pure functions, unused by the
   app yet, proven against the Python originals via a shared JSON fixture
   corpus (`tests/cases/*.json`) consumed by both a pytest parametrization
   and a headless-Chromium runner.
2. Added `GET`/`PUT /api/doc`, the client-side store (`static/js/store.js`),
   and a **dual-write** shim (`static/js/dualwrite.js`, since deleted): every
   legacy mutation route's Flask handler still ran, but a dev-flag-gated
   check replayed the same mutation against the JS port and diffed the
   result against the server's — a divergence detector proving the port
   correct against real data before anything rendered from it.
3–6. Flipped rendering surface by surface (home view, tiddler card, edit
   card, dashboards/lists/cleanup) from server-rendered fragments to
   lit-html, while mutations still round-tripped through the legacy routes
   (mirrored into the store by the dual-write shim) — so a client-rendered
   view and a server-rendered one showed identical data throughout.
7. **The authority flip**: `actions.js` stopped calling the legacy routes at
   all and started mutating the store directly; the legacy routes were
   locked to 409 (`write_disabled`) rather than deleted outright, since
   templates elsewhere still referenced them; the Save button switched from
   POSTing `/save-all` to `PUT /api/doc`; logout gained a save-first step.
8. **Deleted the dead server surface**: `gtd.py`, `wikitext.py`, ~27 routes,
   ~13 templates, and shrank `storage.py` to persistence only (dropped the
   in-memory cache and dirty tracking entirely — every read/write goes
   straight to disk now).
9. **Polish**: the palette FOUC guard, demo autosave + the `touch_doc`
   liveness fix, the save-conflict resolution flow, client-side account
   export, and this rewrite of CLAUDE.md.

Two bugs worth remembering if you touch this area again: lit-html's
`render()` does not clear pre-existing static/server-rendered DOM on its
first call into a container (it just appends alongside it) — any container
a client render targets must start genuinely empty, not just visually empty
via CSS or a placeholder node. And `beforeunload`'s dirty-guard reads a
plain local JS variable, not `store.isDirty()` — a flow that saves and then
navigates away programmatically (like logout) must clear that local flag
itself, or the browser's own "Leave site?" dialog silently blocks the
navigation the save was trying to unblock.
