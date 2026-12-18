# mGSD web — Completed Issue Archive

Completed items moved from [`TODO.md`](file:///home/jchoyt/devel/mgsd-web/TODO.md) once at least half of the tracker was complete.

---

## Security

- [x] **SEC-001: Restrict `viewCardBody` URL hash fallback to prevent DOM-based XSS / arbitrary HTML injection** *(High)*
  - **Files:** [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js)
  - **Resolution:** Added an explicit same-origin allowlist (`SERVER_VIEW_PATHS = { "/account": true }`, `isAllowedServerView`) in `viewCardBody` with `credentials: "same-origin"` and removed the open-redirect fallback in `openViewCard`.
- [x] **SEC-002: Fail closed when `FLASK_SECRET_KEY` is unset in production** *(High)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Added `validate_secret_key()` requiring a non-default `FLASK_SECRET_KEY` of at least 32 chars whenever `not app.debug and not app.testing` (invoked at import under gunicorn/`MGSD_ENV=prod` and in `before_request`).
- [x] **SEC-003: Add CSRF protection and explicit `SameSite` cookie policy on state-changing routes** *(High)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`templates/base.html`](file:///home/jchoyt/devel/mgsd-web/templates/base.html), [`templates/login.html`](file:///home/jchoyt/devel/mgsd-web/templates/login.html), [`templates/register.html`](file:///home/jchoyt/devel/mgsd-web/templates/register.html), [`templates/account.html`](file:///home/jchoyt/devel/mgsd-web/templates/account.html), [`templates/admin.html`](file:///home/jchoyt/devel/mgsd-web/templates/admin.html), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Set `SESSION_COOKIE_HTTPONLY=True` and `SESSION_COOKIE_SAMESITE="Lax"`, added per-session synchronizer-token CSRF verification (`get_csrf_token`/`_verify_csrf`) on all server `POST` forms, and added hidden `csrf_token` inputs to every `POST` form template.
- [x] **SEC-004: Production cookie flags, reverse-proxy `ProxyFix`, and HTTP security headers** *(Medium)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`templates/base.html`](file:///home/jchoyt/devel/mgsd-web/templates/base.html), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js), [`deploy/Caddyfile`](file:///home/jchoyt/devel/mgsd-web/deploy/Caddyfile), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Enabled `SESSION_COOKIE_SECURE` in production, wrapped `app.wsgi_app` in `ProxyFix`, added `after_request` security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and a strict per-request nonce `Content-Security-Policy` with zero `'unsafe-inline'` in `script-src`), moved the 4 inline DOM event handlers into `app.js`, and added HSTS/security headers to `deploy/Caddyfile`.
- [x] **SEC-005: Enforce `MAX_DOC_BYTES` via Flask `MAX_CONTENT_LENGTH` (prevent chunked bypass)** *(Medium)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Configured `app.config["MAX_CONTENT_LENGTH"] = MAX_DOC_BYTES` and added a `413` error handler returning JSON `{error: "too_large"}` on `/api/*`.
- [x] **SEC-006: Harden `PUT /api/doc` schema validation (`tiddlers` elements, `tags`, and `config`)** *(Medium)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Added `_validate_api_tiddlers_and_config()` rejecting non-dict tiddlers, non-list/non-string `tags`, unknown `config` keys, invalid `palette` values, and boolean `rev` with `400`.
- [x] **SEC-007: Rate-limit `/login`, `/register`, and `/demo` (and convert `/demo` to `POST`)** *(Medium)*
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`templates/login.html`](file:///home/jchoyt/devel/mgsd-web/templates/login.html), [`static/style.css`](file:///home/jchoyt/devel/mgsd-web/static/style.css), [`tests/test_auth.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_auth.py), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Added a thread-safe sliding-window rate limiter returning `429` + `Retry-After` on `/login`, `/register`, and `/demo`, and converted `/demo` to `POST`-only (`405` on `GET`) with a CSRF-protected inline form button on `login.html`.
- [x] **SEC-008: Escape dynamic values in `querySelector` attribute selectors (`CSS.escape`)** *(Low)*
  - **Files:** [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js)
  - **Resolution:** Wrapped interpolated `slug` and `url` values in `riverCard()` and `viewCard()` with `CSS.escape(...)`.
- [x] **SEC-009: Enforce username format guard inside `storage._doc_path()`** *(Low)*
  - **Files:** [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L127-L133), [`tests/test_security.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_security.py)
  - **Resolution:** Added `_SAFE_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")` validation inside `storage._doc_path()` raising `ValueError` on any path traversal or invalid username characters.

---

## Architecture & Operations

- [x] **ARCH-001: Enable multi-threaded gunicorn worker and document `accounts.py` cross-process locking**
  - **Files:** [`deploy/mgsd-web.service`](file:///home/jchoyt/devel/mgsd-web/deploy/mgsd-web.service), [`DEPLOY.md`](file:///home/jchoyt/devel/mgsd-web/DEPLOY.md)
  - **Resolution:** Updated `deploy/mgsd-web.service` to run `gunicorn -w 1 --threads 4` (avoiding single-client blocking while keeping process-local `threading.Lock` valid) and updated `DEPLOY.md` to document that raising `-w` requires sidecar `fcntl.flock` locks in both `storage.py` and `accounts.py`.
- [x] **ARCH-002: Exclude transient `*.tmp` and `demo-*.json` files from `deploy/backup.sh`**
  - **Files:** [`deploy/backup.sh`](file:///home/jchoyt/devel/mgsd-web/deploy/backup.sh)
  - **Resolution:** Added `--exclude='content/*.tmp' --exclude='content/demo-*.json'` to `tar` so transient files cannot abort the daily backup under `set -e`.
- [x] **ARCH-003: Memoize `wikitext.buildLinkIndex` and skip backlink computation on GTD cards**
  - **Files:** [`static/js/wikitext.js`](file:///home/jchoyt/devel/mgsd-web/static/js/wikitext.js), [`static/js/render/tiddlerCard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/tiddlerCard.js)
  - **Resolution:** Added a `WeakMap` cache keyed on the `tiddlers` array reference in `wikitext.buildLinkIndex()` and skipped computing `backlinks` on Action/Project/Tickler cards in `tiddlerCardView()`.
- [x] **ARCH-004: Resolve unreachable new-tiddler editor code and modularize `static/app.js`**
  - **Files:** [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js), [`static/js/persistence.js`](file:///home/jchoyt/devel/mgsd-web/static/js/persistence.js), [`static/js/keyboard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/keyboard.js), [`static/js/render/editCard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/editCard.js), [`CLAUDE.md`](file:///home/jchoyt/devel/mgsd-web/CLAUDE.md)
  - **Resolution:** Removed unreachable `openNewCard`/`buildNewEditCard` and simplified `editCard.js` to existing-tiddler editing (also fixing a bug where editing an existing action stripped its context/project tags from the raw tags input), extracted persistence/conflict/export wiring into `static/js/persistence.js` and keyboard navigation into `static/js/keyboard.js`, and updated `CLAUDE.md`.

---

## Features & Maintenance

- [x] **FEAT-001: Add self-service password change UI on `/account`**
  - **Files:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py), [`templates/account.html`](file:///home/jchoyt/devel/mgsd-web/templates/account.html), [`static/style.css`](file:///home/jchoyt/devel/mgsd-web/static/style.css), [`tests/test_auth.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_auth.py)
  - **Resolution:** Added `POST /account/password` verifying the current password, enforcing `MIN_PASSWORD_LEN` and confirmation match, blocking demo accounts (`403`), and updating the hash via `accounts.set_password()`, along with the CSRF-protected form on `account.html` and full test coverage.
- [x] **FEAT-002: Periodic audit/update cadence for vendored `DOMPurify` and `markdown-it`**
  - **Files:** [`scripts/check_vendor.py`](file:///home/jchoyt/devel/mgsd-web/scripts/check_vendor.py), [`static/vendor/VENDOR.md`](file:///home/jchoyt/devel/mgsd-web/static/vendor/VENDOR.md)
  - **Resolution:** Added `scripts/check_vendor.py` to verify all local vendored SHA-256 hashes and optionally query npm for upstream releases, documented the quarterly/CVE audit cadence and update checklist in `VENDOR.md`, and logged the 2026-12-10 audit.
- [x] **FEAT-003: Reschedule daily ticklers from the day they are marked done** *(Defect)*
  - **Files:** [`static/js/gtd.js`](file:///home/jchoyt/devel/mgsd-web/static/js/gtd.js#L209-L220), [`tests/cases/gtd_cases.json`](file:///home/jchoyt/devel/mgsd-web/tests/cases/gtd_cases.json), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html)
  - **Resolution:** Updated `gtd.advanceDueDate()` so `repeat === "Daily"` always returns `today + 1 day` in the user's local time (so an overdue daily tickler due Friday and completed Monday becomes due Tuesday), and updated the shared `gtd_cases.json` fixtures and `runner.html` (`__TOMORROW__`).
- [x] **FEAT-004: Clear the completion checkbox after rescheduling a recurring tickler** *(Defect)*
  - **Files:** [`static/js/render/macros.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/macros.js#L64-L79)
  - **Resolution:** Explicitly reset `e.target.checked = false` in `closeCheckbox()`'s `@change` handler when completing a repeating tickler (`!closed && !willFinish`), bypassing lit-html's unchanged-binding dirty check so the checkbox clears immediately even when the row remains visible in the list.
- [x] **FEAT-005: Tell Simon Baird about the mGSD web release on GitHub**
  - **Resolution:** Sent Simon Baird the repository link and thanked him for the original TiddlyWiki mGSD application.
- [x] **FEAT-006: Hide dependent actions from being shown as labels in dashboards**
  - **Files:** [`scripts/import_tiddlywiki.py`](file:///home/jchoyt/devel/mgsd-web/scripts/import_tiddlywiki.py#L153-L160), [`static/js/render/macros.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/macros.js#L123-L190), [`tests/test_import_tiddlywiki.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_import_tiddlywiki.py), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html)
  - **Resolution:** Updated `scripts/import_tiddlywiki.py` to strip promoted `depends_on` (action) and `parent` (sub-project) titles from `tags` on import, updated `actionRow()` in `macros.js` to exclude `t.depends_on` and known Action titles from row tag pills (with a `WeakMap` cache on `tiddlers`), updated `projectRow()` to exclude `t.parent` from row tag pills, and added Python and JS tests.
- [x] **FEAT-007: Add a Completed Actions dashboard in the Review tab grouped by completion date**
  - **Files:** [`static/js/render/work.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/work.js), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js), [`templates/base.html`](file:///home/jchoyt/devel/mgsd-web/templates/base.html), [`docs/dashboards.md`](file:///home/jchoyt/devel/mgsd-web/docs/dashboards.md), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html), [`tests/test_app.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_app.py)
  - **Resolution:** Added `completedActionsView` in `work.js` (reusing `completionGroups` from `dashboard-data.js`), wired `/gtd/completed-actions` into `WORK_VIEWS` in `app.js`, added the **Completed Actions** link to the sidebar **Review** tab in `base.html`, updated `docs/dashboards.md`, and added JS and Flask shell test coverage.
