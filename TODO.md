# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Features & Maintenance

- [ ] **FEAT-008: Fix post-SPA UI & data bugs (card z-index, nested `.river-card.editing`, slug collision overwrite)** *(Medium)*
  - Update `.card-head` z-index selector in `style.css:217` from `.done-form`/`.star-form` to `.done-checkbox`/`.star-btn`; remove duplicate `.river-card.editing` wrapper in `editCard.js`; avoid overwriting existing tiddlers on slug collision in `doc.saveTiddler`. *(Tag URL encoding was completed in FEAT-011.)*
- [ ] **FEAT-009: Clean up dead CSS/JS, duplicated helpers, and stale UI copy** *(Low)*
  - Remove ~21 unused CSS classes in `style.css`, dead `.nav-placeholder` handler in `persistence.js`, and stale `"(Export/import is planned)"` copy in `templates/account.html:52`; deduplicate card `↑/↓/×` buttons, `gtd.isClosed(t)`, and `bumpToFutureOnNewDependency`; switch non-form status buttons to `type="button"`.
- [x] **FEAT-012: Preserve metadata when switching between next action, tickler, and project** *(Defect)*
  - Retain all metadata when an item changes between any of these three types. Show only metadata that applies to the current type, and show the previously saved values again when switching back.
- [x] **FEAT-013: Add a quick-create button to dashboard subgroup headers**
  - On Home and all other dashboards, add a `+` beside each subgroup heading when items are grouped by subtype. Match the existing `+` on the section header. Clicking the subgroup button creates a project, next action, or tickler according to the section, with the subgroup's value already set.
  - For example, when Home groups Next Actions by project, clicking `+` beside a project's name creates a next action with that project already selected.
  - Convert between next actions, ticklers, and projects without a confirmation dialog. Move the converted card to the bottom of the river and focus it.
- [ ] **FEAT-014: Make Manage tags safer to use**
  - Move **Manage tags** out of the Cleanup card into its own section, add safeguards against accidentally removing tags used by active projects, contacts, realms, contexts, and other items, or do both.
  - When work on this feature is requested, ask the user how active items should be protected before implementing it.
- [ ] **FEAT-015: Make contacts and contexts easy to review and delete**
  - Add a management view with separate groups for contact and context tags. Users can review each group and delete individual entries they no longer need.

---

## Documentation & O&M

- [ ] **DOC-001: Reconcile doc-vs-code and doc-vs-doc inconsistencies** *(Medium)*
  - Fix river open/close order, widget autosave/`"saved ✓"` vs explicit Save button, `+ new tiddler` prompt flow, removed card chips in `docs/gtd.md`, backlinks scope, project card Done exclusion, `/demo` `POST`-only, missing `migrate_multiuser.py` in `README.md`/`docs/getting-started.md`, stale `hosting-req.md` (chat prompt + multi-worker contradiction), and stale `CLAUDE.md`/`README-DEV.md` references.
- [ ] **DOC-002: Add O&M runbooks and expand end-user guides** *(Medium)*
  - O&M (`DEPLOY.md` / `docs/operations.md`): backup prerequisites (`rclone`/`gnupg`), restore drill runbook, health checks & `journalctl` monitoring, CLI password reset & secret rotation, upgrade/rollback, `ProxyFix`/rate-limit troubleshooting, and `scripts/import_tiddlywiki.py` runbook.
  - User docs (`docs/*.md`): Save button & 409 conflict resolution, `/account` (password change, JSON export, delete), `/settings` palettes, Contacts/Areas/Realms/Reference/Urgent/Starred, Home view, Delegated tag, inline tickler date picker, and Bulk Quick Add options.
