# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Documentation & O&M

- [x] **DOC-001: Reconcile doc-vs-code and doc-vs-doc inconsistencies** *(Medium)*
  - Reconciled river open/close order, widget client-store updates vs explicit sidebar Save/`"saved ✓"`, `+ new tiddler` prompt flow, removed card chips in `docs/gtd.md`, backlinks scope, project card Done exclusion, `/demo` `POST`-only, missing `migrate_multiuser.py` in `README.md`/`docs/getting-started.md`, stale `hosting-req.md` (chat prompt + multi-worker contradiction), and stale `CLAUDE.md`/`README-DEV.md` references.
- [ ] **DOC-002: Add O&M runbooks and expand end-user guides** *(Medium)*
  - O&M (`DEPLOY.md` / `docs/operations.md`): backup prerequisites (`rclone`/`gnupg`), restore drill runbook, health checks & `journalctl` monitoring, CLI password reset & secret rotation, upgrade/rollback, `ProxyFix`/rate-limit troubleshooting, and `scripts/import_tiddlywiki.py` runbook.
  - User docs (`docs/*.md`): Save button & 409 conflict resolution, `/account` (password change, JSON export, delete), `/settings` palettes, Contacts/Areas/Realms/Reference/Urgent/Starred, Home view, Delegated tag, inline tickler date picker, and Bulk Quick Add options.
