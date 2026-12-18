# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Security

- [x] **SEC-010: Prevent `sweep_demo()` and `backup.sh` from deleting/excluding `content/demo-seed.json`** *(High)*
  - **Files:** [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L61-L62), [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L261-L289), [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L161), [`deploy/backup.sh`](file:///home/jchoyt/devel/mgsd-web/deploy/backup.sh#L24-L27), [`tests/test_storage.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_storage.py#L194-L206), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L230-L234)
  - **Resolution:** Added `DEMO_SEED_USER = "demo-seed"` in `storage.py`, excluded it explicitly in `sweep_demo()` (also caching `mtime` once per file and ignoring `FileNotFoundError` races), blocked `load_user("demo-seed")` in `app.py`, narrowed `deploy/backup.sh`'s tar exclude to `--exclude='content/demo-[0-9a-f]*.json'` so `demo-seed.json` is backed up, and added test coverage.
- [x] **SEC-011: Bound `_rate_hits` memory and cap `username` length in rate limiter** *(High)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L66-L115), [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L258-L269), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L184-L227)
  - **Resolution:** Added `MAX_USERNAME_LEN = 64` rejection in `login()` (after `login_ip` rate limit, without echoing oversized input or storing a `login_user` key), truncated rate-limiter keys to `_RATE_LIMIT_MAX_KEY_LEN = 128`, converted `_rate_hits` to an LRU dict with `_prune_rate_hits()` (sweeping expired entries first, then evicting LRU entries at `_RATE_LIMIT_MAX_KEYS = 4096`), and added security test coverage.
- [x] **SEC-012: Fix open redirect bypass via leading backslash in `_safe_next()`** *(Medium)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L239-L248), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L237-L268)
  - **Resolution:** Updated `_safe_next()` to parse with `urllib.parse.urlsplit()`, require `not parsed.scheme and not parsed.netloc`, start with `/` (not `//`), and reject backslashes and control characters; added unit and `/login` redirect tests.
- [x] **SEC-013: Invalidate active sessions on password change and clear session on login** *(Medium)*
  - **Files:** [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L100-L138), [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L141-L185), [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L280-L370), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L271-L319)
  - **Resolution:** Added per-user `session_token` in `accounts.create_user()` and rotated it in `accounts.set_password()`, encoded it in `User.id` and verified it with `hmac.compare_digest()` in `load_user()` (backwards-compatible with existing `users.json` records until next password change), called `session.clear()` before `login_user()` across login/register/demo/password-change (and on logout), and added multi-client revocation and CSRF-rotation tests.
- [x] **SEC-014: Cap `display_name` length on registration and password length before hashing** *(Medium)*
  - **Files:** [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L49-L152), [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L318-L370), [`templates/register.html`](file:///home/jchoyt/devel/mgsd-web/templates/register.html#L12-L17), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L323-L375)
  - **Resolution:** Added `MAX_DISPLAY_NAME_LEN = 80`, `MAX_PASSWORD_LEN = 256`, and `sanitize_display_name()` in `accounts.py`; enforced length limits in `create_user()`, `verify_password()` (short-circuiting before hashing), `set_password()`, `/register`, and `/account/password`; added HTML `maxlength` hints in `register.html` and security test coverage.
- [x] **SEC-015: Restrict file permissions on `content/users.json` and user documents (`0600`/`0700`)** *(Medium)*
  - **Files:** [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L160-L180), [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L77-L78), [`deploy/mgsd-web.service`](file:///home/jchoyt/devel/mgsd-web/deploy/mgsd-web.service#L30), [`deploy/mgsd-backup.service`](file:///home/jchoyt/devel/mgsd-web/deploy/mgsd-backup.service#L8-L10), [`deploy/backup.sh`](file:///home/jchoyt/devel/mgsd-web/deploy/backup.sh#L11-L28), [`DEPLOY.md`](file:///home/jchoyt/devel/mgsd-web/DEPLOY.md#L49), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py#L379-L393)
  - **Resolution:** Added `storage.write_json_atomic_private()` enforcing `0o600` via `os.open` + `os.fchmod` for both `storage._save_doc()` and `accounts._save()`, added `UMask=0077` to `mgsd-web.service` and `mgsd-backup.service` (plus `NoNewPrivileges`/`PrivateTmp` on `mgsd-backup.service`), added `umask 077` and `--pinentry-mode loopback --cipher-algo AES256` to `backup.sh`, documented `chmod 700 /opt/mgsd-web/content` in `DEPLOY.md`, and added permission tests.
- [ ] **SEC-016: Defense-in-depth hardening (account rate limits, `ProxyFix` gating, API slug/count limits, API CSRF header, pin deps)** *(Low)*
  - Rate-limit `/account/password` and `/account/delete`; gate `ProxyFix` behind prod/config; validate `slug` format and tiddler count in `PUT /api/doc`; send `X-CSRF-Token` on `/api/doc`; guard `expandMacros()` against exponential growth; pin Python deps and update vendored `DOMPurify` / `markdown-it`.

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

- [ ] **FEAT-008: Fix post-SPA UI & data bugs (card z-index, nested `.river-card.editing`, unencoded tag URLs, slug collision overwrite)** *(Medium)*
  - Update `.card-head` z-index selector in `style.css:217` from `.done-form`/`.star-form` to `.done-checkbox`/`.star-btn`; remove duplicate `.river-card.editing` wrapper in `editCard.js`; `encodeURIComponent(tag)` in tag links + `try/catch` around `decodeURIComponent()`; avoid overwriting existing tiddlers on slug collision in `doc.saveTiddler`.
- [ ] **FEAT-009: Clean up dead CSS/JS, duplicated helpers, and stale UI copy** *(Low)*
  - Remove ~21 unused CSS classes in `style.css`, dead `.nav-placeholder` handler in `persistence.js`, and stale `"(Export/import is planned)"` copy in `templates/account.html:52`; deduplicate card `↑/↓/×` buttons, `gtd.isClosed(t)`, and `bumpToFutureOnNewDependency`; switch non-form status buttons to `type="button"`.
- [x] **FEAT-010: Unsaved-changes guard displays popup but still navigates away** *(Defect)*
  - **Files:** [`static/js/persistence.js`](file:///home/jchoyt/devel/mgsd-web/static/js/persistence.js#L13-L130), [`static/js/store.js`](file:///home/jchoyt/devel/mgsd-web/static/js/store.js#L60-L68), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L20), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html#L218-L315)
  - **Resolution:** Safari/WebKit can show the native `beforeunload` popup on bookmark navigation and still navigate away. Added per-user `localStorage` draft backup (`mgsd-draft:<username>`) updated on every mutation (`markDirty`) and flushed on `pagehide`/`visibilitychange`/`beforeunload`, cleared on Save/logout/conflict-reload, and prompted for restore on return (`restoreDraftIfPresent`, with `restore`/`discard`/`download` when server `rev` diverged); also switched `beforeunload` to dynamic attach/detach so bfcache stays intact when clean, and added JS test coverage.
- [x] **FEAT-011: Tag management & Cleanup enhancements (delete unused tags, queue items without completion date, redesign `/tag/<tag>` view)**
  - **Files:** [`static/js/gtd.js`](file:///home/jchoyt/devel/mgsd-web/static/js/gtd.js#L28-L35), [`static/js/gtd.js`](file:///home/jchoyt/devel/mgsd-web/static/js/gtd.js#L330-L362), [`static/js/actions.js`](file:///home/jchoyt/devel/mgsd-web/static/js/actions.js#L202-L222), [`static/js/render/dashboards.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/dashboards.js#L80-L176), [`static/js/render/work.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/work.js#L116-L163), [`static/js/render/macros.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/macros.js#L166-L202), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L79-L82), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L275-L291), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html#L317-L401)
  - **Resolution:** Updated `gtd.oldCompleted()` to queue completed items without a completion date alongside >30-day items in Cleanup; added `gtd.unusedTagTiddlers()`, `actions.cleanupDeleteUnusedTagTiddlers()`, and `actions.removeTag()` plus **Unused tag definitions** and **Manage tags** panels on `/cleanup`; added Action-Dashboard-style `tagView` in `work.js` (with `Show`/`Group by` controls, Projects/Ticklers/Other panels, and a `remove tag` button for custom tags); wired `/tag/<tag>` to `tagView` with `encodeURIComponent`/`try-catch decodeURIComponent`; and added JS tests.

---

## Documentation & O&M

- [ ] **DOC-001: Reconcile doc-vs-code and doc-vs-doc inconsistencies** *(Medium)*
  - Fix river open/close order, widget autosave/`"saved ✓"` vs explicit Save button, `+ new tiddler` prompt flow, removed card chips in `docs/gtd.md`, backlinks scope, project card Done exclusion, `/demo` `POST`-only, missing `migrate_multiuser.py` in `README.md`/`docs/getting-started.md`, stale `hosting-req.md` (chat prompt + multi-worker contradiction), and stale `CLAUDE.md`/`README-DEV.md` references.
- [ ] **DOC-002: Add O&M runbooks and expand end-user guides** *(Medium)*
  - O&M (`DEPLOY.md` / `docs/operations.md`): backup prerequisites (`rclone`/`gnupg`), restore drill runbook, health checks & `journalctl` monitoring, CLI password reset & secret rotation, upgrade/rollback, `ProxyFix`/rate-limit troubleshooting, and `scripts/import_tiddlywiki.py` runbook.
  - User docs (`docs/*.md`): Save button & 409 conflict resolution, `/account` (password change, JSON export, delete), `/settings` palettes, Contacts/Areas/Realms/Reference/Urgent/Starred, Home view, Delegated tag, inline tickler date picker, and Bulk Quick Add options.
