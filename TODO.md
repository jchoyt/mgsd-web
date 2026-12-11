# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Security

- [ ] **SEC-009: Enforce username format guard inside `storage._doc_path()`** *(Low)*
  - **Where:** [`storage.py`](file:///home/jchoyt/devel/mgsd-web/storage.py#L127-L128)
  - **Details:** `_doc_path(username)` relies solely on upstream callers to validate `username`. Add a defense-in-depth regex check (`^[a-z0-9][a-z0-9_-]{0,63}$`) inside `_doc_path()` so no caller or forged cookie can traverse outside `DATA_DIR`.

---

## Features & Maintenance

- [ ] **FEAT-001: Add self-service password change UI on `/account`**
  - **Where:** [`app.py`](file:///home/jchoyt/devel/mgsd-web/app.py#L155-L185), [`templates/account.html`](file:///home/jchoyt/devel/mgsd-web/templates/account.html), [`accounts.py`](file:///home/jchoyt/devel/mgsd-web/accounts.py#L129-L135)
  - **Details:** `accounts.set_password()` already exists in `accounts.py`, but `/account` currently has no password-change form. Add a route + form requiring the current password and enforcing `MIN_PASSWORD_LEN`.
- [ ] **FEAT-002: Periodic audit/update cadence for vendored `DOMPurify` and `markdown-it`**
  - **Where:** [`static/vendor/VENDOR.md`](file:///home/jchoyt/devel/mgsd-web/static/vendor/VENDOR.md)
  - **Details:** Because client libraries are vendored without `npm audit`, periodically check for `DOMPurify` sanitizer bypass advisories and bump the vendored build + SHA-256 hashes in `VENDOR.md`.
