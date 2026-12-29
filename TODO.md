# mGSD web — Issue Tracker & TODOs

Tracked open security, architecture, operational, and UX issues. Completed items are archived in [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md).

> **Archiving rule:** When completing individual items, mark them `[x]` in place in `TODO.md` rather than moving them one by one. Only move completed items to [`TODO_ARCHIVE.md`](file:///home/jchoyt/devel/mgsd-web/TODO_ARCHIVE.md) once **at least half of the issues in `TODO.md` are complete**, and then move all completed items over at once under the matching section headers.

---

## Features & Maintenance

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
