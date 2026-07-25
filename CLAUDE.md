# CLAUDE.md

Context for coming up to speed quickly. Keep this current when architecture or
conventions change; `git log` is the detailed history.

## What this is

A personal GTD tool modeled on the MonkeyGTD (mGSD) workflow,
reimplemented as a Flask app. **Multi-user:** accounts with login/registration,
per-user content documents, and a public ephemeral demo.

## Run / dev

- Always use the venv: `venv/bin/python app.py` (serves on :5000, debug reload on).
- Preview/verify via the `preview_*` tools (config in `.claude/launch.json`, name
  `flask-app`), not raw shell servers. Screenshots have been flaky this project —
  prefer `preview_eval` / DOM inspection to verify.
- **Auth is on:** every route is login-gated, so the app redirects to `/login`
  until you sign in. Run `venv/bin/python migrate_multiuser.py` once to create the
  owner account (migrates `content/user.json` → `content/<owner>.json`), build the
  demo seed, and make the `claude-test` sandbox. Set `FLASK_SECRET_KEY` in the env
  for any real deployment (a dev fallback keeps local runs working).
- For automated/preview testing, sign in as `claude-test` (a member sandbox) so you
  never touch real or demo data; or use `/demo` (no login needed).
- `migrate_to_json.py` and `migrate_multiuser.py` are one-offs; safe to delete once
  run. `PyYAML` is now only used by `migrate_to_json.py` — droppable once it goes.

## Architecture (layered; each layer has no dependency on the one above)

- `storage.py` — persistence. **All of a user's content lives in one JSON doc,
  `content/<username>.json`** (`{schema, username, config, tiddlers:[...]}`). The
  acting user is chosen per request by the **`_current_user` contextvar** (default
  `DEFAULT_USER` for CLI/tests), set by `app.before_request` from the logged-in
  identity — so the public API keeps its signatures (no `username=` arg churn) while
  operating per-user. Use `set_current_user`/`current_user` to read it; storage has
  **no Flask/web dependency** (that's why auth lives in `accounts.py`, not here). The
  `_load_doc`/`_save_doc` pair is the only code that knows it's a file — swap those
  for a document store to scale out. Whole-document lifecycle helpers
  (`create_empty_doc`, `clone_doc`, `delete_user_doc`, `sweep_demo`, `doc_exists`)
  back registration, the demo, and account deletion.
  **Explicit-save model:** the process holds the doc in memory (`_memory`) as the
  authoritative working copy; every mutation (`save/update/delete_tiddler`,
  `save_config`) edits memory in place and marks the user dirty (`_dirty`). Disk
  is untouched until `flush()` writes it back — wired to the sidebar "Save"
  button (`/save-all`). This is deliberate: the app targets a cheap cloud
  document store where writes cost money, so changes batch into one explicit
  save. `is_dirty()` reports unsaved state (injected into every page as
  `is_dirty` / `<body data-dirty>`; app.js mirrors it to warn on unload).
  `flush()` is lock-serialized + atomic (temp file + rename). Public API
  (`list/load/save/update_tiddler`, `delete`, `all_tags`, `is_dirty`, `flush`) is
  stable — keep it that way so upper layers don't churn. **Nothing else writes to
  disk** — a new mutation path must go through the in-memory doc + `_dirty`, not
  its own `_save_doc`.
- `gtd.py` — GTD logic over `storage.Tiddler`, no Flask. Type & status are **tags**
  (Action/Project/Context/Tickler; Next/Waiting For/Future/Done, Active/Someday-Maybe/
  Complete). Relationships: an action links to a project/context by being **tagged
  with that item's title**; sub-project parent and action dependency are dedicated
  fields (`parent`, `depends_on`).
- `wikitext.py` — renders body markdown, resolves `[[wikilinks]]`, expands
  `<<macros>>`, builds the backlink index. Markdown-it runs with `html:True` (so
  the injected wikilink `<a>` tags render, and users can drop in raw HTML), so
  every `render()` pipes the result through `nh3.clean()` before it reaches a
  template — required now that bodies are untrusted, multi-user input. Only
  addition to nh3's default allowlist is the `wikilink`/`wikilink-missing`
  classes on `<a>`.
- `accounts.py` — the **user registry + password hashing** (werkzeug), stored in
  `content/users.json` (`{username: {password_hash, display_name, role, created}}`).
  Kept separate from storage so storage stays web/security-free, and because a login
  must be resolved *before* we know which content doc to load. `_load`/`_save` are
  the only file-aware code (the auth seam). Validation blocks reserved/system names
  and the `demo-` prefix. **Demo users are not in here** — they're prefix-named
  (`demo-<token>`), passwordless, and identified by their doc's existence.
- `app.py` — Flask routes + small view helpers (`_edit_form_context`) + **auth**:
  Flask-Login, a `User` model + `user_loader`, and a `before_request` that threads
  the current user into storage and enforces a **blanket login gate** (only
  `PUBLIC_ENDPOINTS` — login/register/demo/static — are open; new routes are
  protected by default). `after_request` auto-flushes demo users. `admin_required`
  layers an admin-only gate on top for `/admin/*` (manage-all-users).
- `templates/`, `static/style.css`, `static/app.js` — UI.

## Tiddler model (`storage.Tiddler`)

Fields: `slug, title, body, tags[], created, modified, due, repeat, completed,
parent, depends_on, starred`. Slug is derived from title, stable after creation, used
as the URL/key. `due`/`repeat` = ticklers; `completed` = ISO date stamped when
Done/Complete first applied; `parent` = project's parent (sub-projects); `depends_on`
= an action's antecedent. `starred` = a plain bool (the only non-string field), a
user flag on Action/Project/Tickler; toggled via `POST /tiddler/<slug>/star`, shown
as the `star_toggle` macro (filled star on, hollow off) — after the status boxes in
row lists, at the end of the title in the detail header / listing cards. Like the
other GTD-only fields it rides as a hidden input in the vanilla editor so a raw edit
can't drop it.

**Renames and deletes cascade.** Because relationships are stored as the *title*
string (an action tagged with its project/context title; `parent`/`depends_on`
hold titles), `save_tiddler` detects a title change on an existing slug and
rewrites every reference to the old title across the other tiddlers — tags,
`parent`, `depends_on` (`storage._rename_references`). `delete_tiddler` does the
mirror image: it strips the deleted title from other tiddlers' tags and clears
their `parent`/`depends_on` (`storage._remove_references`). Body `[[wikilinks]]`
are left alone in both cases.
**Slug stays frozen** through a rename, so `slug != slugify(new title)`: to *link*
to a tiddler by title use `storage.slug_for_title` (jinja global `slug_for`), never
`slugify` — the latter only works for links whose text is the original title.

## UX model — IMPORTANT, this was deliberately chosen

- **No standalone view mode.** Clicking any tiddler opens its **view page**
  (`/tiddler/<slug>`), which renders the body *and* hosts editable GTD field widgets.
- **Edit page** (`/tiddler/<slug>/edit`) is a **vanilla editor** — title, raw tags,
  body — identical for every type. GTD-only fields ride as hidden inputs so a raw
  edit can't drop them. It still has a save button (intentionally kept).
- **View-page field widgets autosave on change** → POST to `/tiddler/<slug>/fields`,
  which updates only metadata via `update_tiddler` (title/body never sent, can't be
  mangled). Shows a brief "saved ✓" toast.
- Dashboards are the "view": `/gtd` (dashboard), `/gtd/actions|projects|ticklers`,
  `/cleanup`. A project's view lists its actions grouped by status.
- Sidebar is tabbed: **Work / Review / Tags** (active tab persisted in sessionStorage).
- `static/app.js` is progressive enhancement: `.ajax-form` submit → fetch → refetch
  page and swap `<main>` (`refreshMain`), keyboard shortcuts (j/k move, n/w/f/a/s
  status, d done, c capture, / search), client-side context filter. Everything still
  works with JS off.

## Tests

`pytest` suite in `tests/` (layered like the code: `test_storage/gtd/wikitext/app`).
Install dev deps then run from the project root:

```
venv/bin/pip install -r requirements-dev.txt
venv/bin/python -m pytest
```

`tests/conftest.py` isolates storage per test (redirects `DATA_DIR` to a tmp dir,
clears the in-memory caches), so tests never touch `content/user.json`. **Run the
suite before every commit** and keep it green; add/update tests with behavior
changes. See [README-DEV.md](README-DEV.md) for more.

## Conventions / gotchas

- `storage.update_tiddler(t, **changes)` for partial updates — preferred over
  re-passing every field to `save_tiddler` (that's how a status tweak keeps `parent`,
  `depends_on`, etc.).
- Two save endpoints: `/save` (full form: vanilla editor, quick-add) and `/fields`
  (metadata only, view widgets). Both keep the depends→Future and completed-date logic.
  Neither persists to disk anymore — they mutate the in-memory doc (see storage's
  explicit-save model); `/save-all` (sidebar "Save") is the only disk write.
- **Dirty tracking is mirrored client-side** in app.js (`dirty`, `markDirty()`,
  `clearDirty()`): every ajax mutation handler calls `markDirty()` after its POST,
  the sidebar Save button shows a dot (`.sidebar-save.has-changes`), and
  `beforeunload` warns while dirty. It's seeded from the server on load via
  `<body data-dirty>` (so a reload with unsaved changes still shows dirty). **A new
  ajax mutation path must call `markDirty()`** or the Save button/unload guard
  won't know. The Save button POSTs `/save-all` then `clearDirty()`s.
- A form that guards with `onsubmit="return confirm(...)"` **must** be an `ajax-form`
  in the river (its native submit is blocked, and the JS handlers honor Cancel via
  the `e.defaultPrevented` bail). A non-`ajax-form` confirm still full-navigates.
- Setting an action's dependency bumps it to Future **once** (not enforced after).
- Don't nest `<form>`s — the interactive row macros contain their own forms.
- **One box per tiddler/page, sections divided by `<hr class="section-divider">`
  — not multiple stacked boxes.** `.content-box` (shared with `.tiddler`) is the
  single visual box; `.gtd-panel` sections inside it carry no border/background of
  their own. Applies to the single-tiddler view (body + project's actions +
  backlinks, all one box) and every dashboard/list page (`gtd_dashboard.html`,
  `gtd_actions.html`, `gtd_ticklers.html`, `cleanup.html`). `.view-card` (a
  dashboard opened in the river) has no box of its own either, so it doesn't nest
  a second border around the page's `.content-box`. The `/all`, `/tag/*`, and
  `/search` listing pages are the deliberate exception — each result is its own
  tiddler, so each keeps its own `.tiddler-card` box.
- **Settings / theming:** the color palette is a real user setting stored in the
  `config` slot of `user.json` (`config.palette`). `base.html` sets
  `<html data-theme>` from it (server-rendered, no flash); palettes are
  `:root[data-theme="…"]` blocks in style.css. `/settings` writes the choice; the
  radios also apply it live via `bindPaletteRadios` in app.js. First real use of
  the reserved config slot — the pattern to add more settings later.
- Test tiddlers: create/delete via the app; the user doesn't mind data drift, but
  clean up obvious throwaways.
- **Auth / accounts:** roles are `admin` / `member` / `demo`. The login gate is
  enforced in `before_request`, not per-route decorators — a new route is protected
  automatically; only add to `PUBLIC_ENDPOINTS` if it must be reachable logged-out.
  Any endpoint that renders a template *after* `logout_user()` must
  `storage.set_current_user(storage.DEFAULT_USER)` first, or the sidebar/palette
  context processors re-create an in-memory doc for the just-gone user (see
  `account_delete`). **Demo** accounts auto-persist (no Save button) and are
  disposable: created by `/demo` from `demo-seed`, deleted on logout or by
  `sweep_demo`'s idle-TTL on the next `/demo` visit.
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
  current-user contextvar between tests.

## In progress: SPA "story river"

The next big effort. Goal: stop being page-per-view and behave like a story river.
One page, no full navigations — clicking any tiddler link opens it as a **card at
the top of a scrollable stack** (the "river"), pushing the others down. Cards have
a close button. Opening an already-open tiddler surfaces it (no duplicate). The set
of open tiddlers lives in the **URL hash** so reload/back/bookmark work. Server
still renders full pages as the no-JS fallback.

**INVARIANT — no card is ever hidden.** Every card opens at the TOP of the river
and pushes the rest down; closing a card removes it and the river flows back up to
fill the gap. The stack is a flex column and cards are **added/removed nodes, never
toggled `display:none`** — so `insertTop` / re-opening (`openTiddler` /
`openViewCard`) insert at `river.firstChild`, and `removeWithAnim` deletes the node.
The **home working view** (`#river-empty`) is **not** a disappearing empty state: it
stays pinned at the bottom of the river and is always visible, with cards stacking on
top of it. `updateEmpty()` keeps it shown (never hidden); its forms route through
`bindHome`/`ajaxSubmitHome` (refresh only the home list + open cards, never
`refreshMain` — that would nuke the river), and `syncCards()`→`refreshHome()` keeps
the pinned list current when any card mutates. Keep this invariant when adding
anything to the river.

**Decisions agreed with the user:** cards open at the TOP; the home working view is
pinned below and never hidden (see invariant above); dashboards stay normal pages for
now (folded into the SPA in Phase 3); this is a **proof of concept** — explicitly
skip close-all / close-others and per-card delete for now.

**Architecture:**
- A **fragment endpoint** returns one tiddler's rich-view HTML *without* the shell.
- A client-side **river manager** in `app.js` owns the ordered open-slug list,
  inserts/removes card fragments, and intercepts tiddler links to open in place.
- **URL hash = story state** (e.g. `#slugA:slugB`), restored on load.
- **GOTCHA:** the existing `ajax-form` handler calls `refreshMain()` = "refetch the
  page and swap `<main>`", which would nuke the river. Inside the river, a card's
  form submits (autosave widgets, n/w/f status) must re-render **only that card**,
  not the whole main.

**Phases (checkpoint + commit between each):**
1. **River core:** home = river; tiddler links open cards on top; close buttons;
   restore from hash on load; per-card form handling (re-render the one card).
2. **Inline edit in the river:** a card's "edit" swaps it to the vanilla editor in
   place; save returns to view — without leaving the river.
3. **Dashboards/sidebar into the SPA** (client-side nav, river preserved).
4. **Polish:** transitions, keyboard open/close/next, permalinks.

**Status:** Phase 1 (river core) DONE. Home (`/`) is the river; tiddler links
open cards on top; close/dedup/hash-restore all work; a card's forms re-render
only that card (via `bindCard`/`refreshCard` in app.js), not the whole page.
Card fragment = `/tiddler/<slug>/card` → `_tiddler_card.html` (also included by
`view.html` for the full-page/no-JS view). `/all` is the old card grid.
Also fixed a pre-existing bug: markdown-it ran `html:False`, which escaped the
`<a>` tags injected for `[[wikilinks]]` — now `html:True` so they're clickable
(revisit sanitization before multi-user).
**Phase 2 (inline edit) DONE:** a card's "edit" swaps it to the vanilla editor in
place (`_edit_card.html` via `/tiddler/<slug>/edit-card`); save swaps back to the
view card and cancel discards — all without leaving the river (`swapToEdit` /
`swapToView` / `bindEditCard` in app.js). No-JS falls back to the full editor page.
**Phase 3 (dashboards in the SPA) DONE:** sidebar nav + dashboard/tag/search/
cleanup links open as *view cards* in the river — `openViewCard` lifts the
`<main>` out of the full-page render (no server changes needed). View cards close,
their forms (status buttons, quick-add) re-render just that card, and the river's
tiddler cards are preserved. Only tiddler cards persist in the hash; view cards
are ephemeral (`.river-card[data-slug]` in `syncHash`). **Phase 4 (polish) DONE:** the
river state is a URL permalink (tiddler slugs + `~`-encoded view urls); open/close
`pushState` so browser back/forward step through the river; reload restores the
whole stack (dashboards included) via `reconcile()`; cards animate in (one-shot
`card-enter`, class cleared on a timer so it can't get stuck hidden) and out
(`removeWithAnim`); keyboard: `Escape` closes the top card, `Enter`/`o` on a
cursored row opens it into the river. **The SPA is functionally complete
(phases 1–4).**

**Post-phase consistency pass (DONE):** an `onsubmit` `confirm()` returning
Cancel now actually cancels — the `ajax-form` submit handlers (`bindCard`/
`bindViewCard`/`bindMain`) bail on `e.defaultPrevented` (the inline confirm sets
it). Delete on a river card and cleanup's "delete all" are now `ajax-form`s that
stay in the river (delete removes just that card; cleanup re-renders in place)
instead of full-navigating. Sidebar search and keyboard `e` open into the river
too. A change on any card (`status`, inline edit, delete) re-renders every other
open card via `syncCards()` — so the same tiddler shown in two places stays in
sync — skipping cards mid-edit. River card titles are unified at 22px.

The new-tiddler form opens in the river too: `/new` links are intercepted and
`openNewCard` loads the bare editor fragment from `/new/card` (same prefill
`?type=`/`?tags=` params) as a card on top. It has an empty `data-slug` so it's
ephemeral (no hash token); on save, `bindEditCard` reads the new slug from the
`/save` redirect's `res.url`, swaps to that tiddler's view card, and commits it
to the hash; cancel just drops the card. No-JS falls back to the full `/new` page.

Remaining niceties (not scoped, optional): the full-page (direct-URL) tiddler
view isn't JS-enhanced (autosaves full-reload, the no-JS path); status colors + a
few shadows are hardcoded to the green palette.

## Not built yet / open threads

- **Projects Dashboard** — an intentional placeholder link in the Review tab
  (currently a no-op). **Keep it** — the user plans to build this out; don't
  remove it as a "dead link."
- Autosave currently only on the view widgets; vanilla edit + quick-add keep buttons
  (by user preference).
- Multi-user auth is **done** (accounts, login/registration, self-service account
  deletion, ephemeral demo, and an **admin "manage all users" page** at `/admin`).
  Still open: **hosting/deployment** (set a real `FLASK_SECRET_KEY`; note each
  worker keeps its own `_memory`, so multi-worker needs a shared store), and
  transclusion.
- **Import of account data** — export is done (`GET /account/export`, downloads
  the whole content doc as JSON). Re-upload/import is still open.
