# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues.

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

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
- [ ] **SEC-008: Escape dynamic values in `querySelector` attribute selectors (`CSS.escape`)** *(Low)*
  - **Where:** [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L306), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L566)
  - **Details:** `riverCard(slug)` and `viewCard(url)` interpolate `slug` and `url` directly into `[data-slug="..."]` / `[data-url="..."]` selectors. A search query or hash token containing `"` or `\` throws a `DOMException` and breaks reconciliation. Wrap values with `CSS.escape(...)`.
- [ ] **SEC-009: Enforce username format guard inside `storage._doc_path()`** *(Low)*
  - **Where:** [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L127-L128)
  - **Details:** `_doc_path(username)` relies solely on upstream callers to validate `username`. Add a defense-in-depth regex check (`^[a-z0-9][a-z0-9_-]{0,63}$`) inside `_doc_path()` so no caller or forged cookie can traverse outside `DATA_DIR`.

---

## Architecture & Operations

- [ ] **ARCH-001: Enable multi-threaded gunicorn worker and document `accounts.py` cross-process locking**
  - **Where:** [`deploy/mgsd-web.service`](file:///home/jchoyt/devel/mgsd-web/deploy/mgsd-web.service#L18), [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L50), [`DEPLOY.md`](file:///home/jchoyt/devel/mgsd-web/DEPLOY.md#L82-L95)
  - **Details:** `gunicorn -w 1` defaults to a single synchronous thread, so one slow client stalls all users. Add `--threads 4` (threads share the process, keeping `threading.Lock` valid). Also update `DEPLOY.md` to note that raising `-w` beyond 1 requires `fcntl.flock` sidecar locks in **both** `storage.py` and `accounts.py`.
- [ ] **ARCH-002: Exclude transient `*.tmp` and `demo-*.json` files from `deploy/backup.sh`**
  - **Where:** [`deploy/backup.sh`](file:///home/jchoyt/devel/mgsd-web/deploy/backup.sh#L24-L25)
  - **Details:** With `set -euo pipefail`, GNU `tar` can abort the daily backup if an ephemeral `demo-*.json` or `*.tmp` file is created or deleted mid-archive. Pass `--exclude='content/*.tmp' --exclude='content/demo-*.json'` to `tar`.
- [ ] **ARCH-003: Memoize `wikitext.buildLinkIndex` and skip backlink computation on GTD cards**
  - **Where:** [`static/js/wikitext.js`](file:///home/jchoyt/devel/mgsd-web/static/js/wikitext.js#L243-L259), [`static/js/render/tiddlerCard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/tiddlerCard.js#L68-L70), [`static/js/render/tiddlerCard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/tiddlerCard.js#L255)
  - **Details:** Every store mutation triggers `syncCards()`, and every open `tiddlerCard` rescans and macro-expands all tiddlers via `buildLinkIndex(tiddlers)` — even for Action/Project/Tickler cards that never render backlinks. Only compute backlinks for plain tiddlers and memoize `buildLinkIndex` by `tiddlers` array reference (`WeakMap`).
- [ ] **ARCH-004: Resolve unreachable new-tiddler editor code and modularize `static/app.js`**
  - **Where:** [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L480-L485), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js#L691-L700), [`static/js/render/editCard.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/editCard.js#L70-L137), [`CLAUDE.md`](file:///home/jchoyt/devel/mgsd-web/CLAUDE.md#L138-L143)
  - **Details:** Switching `/new` links to `promptQuickCreate` left `openNewCard`, `buildNewEditCard`, and `editCard.js`'s brand-new-tiddler GTD form unreachable. Decide whether to prune them (and update `CLAUDE.md`) or wire them to a secondary entry point. Also consider splitting keyboard handling and save/conflict UI out of the ~920-line `app.js`.

---

## Features & Maintenance

- [ ] **FEAT-001: Add self-service password change UI on `/account`**
  - **Where:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L155-L185), [`templates/account.html`](file:///home/jchoyt/devel/mgsd-web/templates/account.html), [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L129-L135)
  - **Details:** `accounts.set_password()` already exists in `accounts.py`, but `/account` currently has no password-change form. Add a route + form requiring the current password and enforcing `MIN_PASSWORD_LEN`.
- [ ] **FEAT-002: Periodic audit/update cadence for vendored `DOMPurify` and `markdown-it`**
  - **Where:** [`static/vendor/VENDOR.md`](file:///home/jchoyt/devel/mgsd-web/static/vendor/VENDOR.md)
  - **Details:** Because client libraries are vendored without `npm audit`, periodically check for `DOMPurify` sanitizer bypass advisories and bump the vendored build + SHA-256 hashes in `VENDOR.md`.
