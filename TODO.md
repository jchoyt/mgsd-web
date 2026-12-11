# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Features & Maintenance

- [ ] **Migrate all built-in templates from the legacy TiddlyWiki mGSD app.** Inventory the built-in templates and port their behavior to mGSD web, including their layout, controls, and macros.
  - [ ] **Run the Chromium tests for the dashboard migration.** With the development dependencies installed, run `venv/bin/python -m playwright install chromium` and then `venv/bin/python -m pytest`. The 94 tests outside the Chromium suite passed.
    - [ ] Add Playwright coverage that opens the dashboard links under **Work** and **Review** and checks the expected story-river cards.
    - [ ] Verify that the Action Dashboard restores its status and grouping selections after reload.
    - [ ] Assign a contact to a Waiting For action, mark it done, and assert that it appears under that contact in **Completed Delegated Tasks**.
    - [ ] Verify that a valid **Quick Add** outline creates the expected project and actions with their links, tags, and statuses, and that an invalid outline creates no items.
  - [ ] **Manually smoke-test the dashboards in an existing browser.**
    - [ ] Open the dashboard links under **Work** and **Review** and verify that each opens the expected story-river card.
    - [ ] Change the Action Dashboard's status and grouping, then reload and verify that both selections persist.
    - [ ] Assign a contact to a Waiting For action, mark it done, and verify that it moves to **Completed Delegated Tasks** under that contact.
    - [ ] Paste a project and several actions into **Quick Add**. Verify that the actions have the expected links, tags, and statuses. Submit an invalid outline and check that it creates no items.

- [ ] **FEAT-003: Reschedule daily ticklers from the day they are marked done** *(Defect)*
  - When a daily repeating tickler is marked done, set its next due date to the following calendar day in the user's local time. A tickler due Friday and marked done on Monday should be due Tuesday.

- [ ] **FEAT-004: Clear the completion checkbox after rescheduling a recurring tickler** *(Defect)*
  - Marking a weekly, fortnightly, or yearly tickler done advances its due date but leaves its checkbox checked. Clear the checkbox as soon as the due date advances so the next occurrence is ready to mark done, including when the row remains visible in the list.

- [ ] **FEAT-005: Tell Simon Baird about the mGSD web release on GitHub**
  - Send him the repository link and thank him for designing and implementing the original TiddlyWiki mGSD application.
