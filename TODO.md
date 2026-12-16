# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Features & Maintenance

- [ ] **FEAT-005: Tell Simon Baird about the mGSD web release on GitHub**
  - Send him the repository link and thank him for designing and implementing the original TiddlyWiki mGSD application.
- [ ] **FEAT-006: Hide dependent actions from being shown as labels in dashboards**
  - Dependent actions should not appear as labels/tags on action rows across the various dashboards.
  - Possible approaches: change how next actions are displayed in dashboards, or change how dependent actions are captured/assigned.
  - **Preference:** Prefer changing how dependencies are captured, unless doing so increases complexity too much.
- [x] **FEAT-007: Add a Completed Actions dashboard in the Review tab grouped by completion date**
  - **Files:** [`static/js/render/work.js`](file:///home/jchoyt/devel/mgsd-web/static/js/render/work.js), [`static/app.js`](file:///home/jchoyt/devel/mgsd-web/static/app.js), [`templates/base.html`](file:///home/jchoyt/devel/mgsd-web/templates/base.html), [`docs/dashboards.md`](file:///home/jchoyt/devel/mgsd-web/docs/dashboards.md), [`tests/js/runner.html`](file:///home/jchoyt/devel/mgsd-web/tests/js/runner.html), [`tests/test_app.py`](file:///home/jchoyt/devel/mgsd-web/tests/test_app.py)
  - **Resolution:** Added `completedActionsView` in `work.js` (reusing `completionGroups` from `dashboard-data.js`), wired `/gtd/completed-actions` into `WORK_VIEWS` in `app.js`, added the **Completed Actions** link to the sidebar **Review** tab in `base.html`, updated `docs/dashboards.md`, and added JS and Flask shell test coverage.
