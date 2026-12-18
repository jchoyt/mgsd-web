# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Architecture & Operations

- [ ] **ARCH-005: Serve `/static/*` directly from Caddy and enable `encode zstd gzip`** *(High)*
  - Avoid routing ~20 static ES module/vendor/CSS requests per cold load through Gunicorn's 1 worker / 4 threads (and `users.json` reads / demo `touch_doc()` calls); add `encode zstd gzip` and immutable cache headers for `/static/vendor/*`.
- [ ] **ARCH-006: Eliminate redundant per-request disk reads in `app.py` and `accounts.py`** *(High)*
  - Cache the loaded doc on `flask.g` per request so `inject_palette()` and `inject_boot_doc()` don't read `<username>.json` twice on `GET /`; stop inlining `#boot-doc` on `/account` and `/admin/users`; skip `load_config()` when logged out; add an `mtime_ns`-checked in-memory cache in `accounts.py`; throttle demo `touch_doc()` and compact JSON on disk.
- [ ] **ARCH-007: Prune remote backups in `deploy/backup.sh`** *(High)*
  - `backup.sh` only prunes local `deploy/backup-tmp/`; add `rclone delete --min-age "${KEEP_DAYS}d" "$RCLONE_REMOTE"` (or document bucket lifecycle retention).
- [ ] **ARCH-008: Optimize client hot paths (`slugForTitle`, bulk clones, duplicate edit-save render, `keyboard.js` reflow)** *(Medium)*
  - Memoize `slugForTitle` via `WeakMap`; replace per-item `structuredClone(doc)` loops in `cleanupDelete`/`captureOutline`; remove duplicate `await syncCards()` in `app.js:207`; move `visibleRows()` inside handled key branches in `keyboard.js`; memoize `wikitext.render` across unchanged open cards.

---

## Features & Maintenance

- [ ] **FEAT-008: Fix post-SPA UI & data bugs (card z-index, nested `.river-card.editing`, slug collision overwrite)** *(Medium)*
  - Update `.card-head` z-index selector in `style.css:217` from `.done-form`/`.star-form` to `.done-checkbox`/`.star-btn`; remove duplicate `.river-card.editing` wrapper in `editCard.js`; avoid overwriting existing tiddlers on slug collision in `doc.saveTiddler`. *(Tag URL encoding was completed in FEAT-011.)*
- [ ] **FEAT-009: Clean up dead CSS/JS, duplicated helpers, and stale UI copy** *(Low)*
  - Remove ~21 unused CSS classes in `style.css`, dead `.nav-placeholder` handler in `persistence.js`, and stale `"(Export/import is planned)"` copy in `templates/account.html:52`; deduplicate card `↑/↓/×` buttons, `gtd.isClosed(t)`, and `bumpToFutureOnNewDependency`; switch non-form status buttons to `type="button"`.

---

## Documentation & O&M

- [ ] **DOC-001: Reconcile doc-vs-code and doc-vs-doc inconsistencies** *(Medium)*
  - Fix river open/close order, widget autosave/`"saved ✓"` vs explicit Save button, `+ new tiddler` prompt flow, removed card chips in `docs/gtd.md`, backlinks scope, project card Done exclusion, `/demo` `POST`-only, missing `migrate_multiuser.py` in `README.md`/`docs/getting-started.md`, stale `hosting-req.md` (chat prompt + multi-worker contradiction), and stale `CLAUDE.md`/`README-DEV.md` references.
- [ ] **DOC-002: Add O&M runbooks and expand end-user guides** *(Medium)*
  - O&M (`DEPLOY.md` / `docs/operations.md`): backup prerequisites (`rclone`/`gnupg`), restore drill runbook, health checks & `journalctl` monitoring, CLI password reset & secret rotation, upgrade/rollback, `ProxyFix`/rate-limit troubleshooting, and `scripts/import_tiddlywiki.py` runbook.
  - User docs (`docs/*.md`): Save button & 409 conflict resolution, `/account` (password change, JSON export, delete), `/settings` palettes, Contacts/Areas/Realms/Reference/Urgent/Starred, Home view, Delegated tag, inline tickler date picker, and Bulk Quick Add options.
