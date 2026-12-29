# Dashboards & the sidebar

[← Guide home](../README.md) · [Getting started](getting-started.md) · [GTD system](gtd.md) · **Dashboards & sidebar** · [Keyboard & tips](keyboard.md)

Since tiddlers open as cards in the river, so do the dashboards — clicking a
dashboard link in the sidebar opens it as a card **without** clearing the tiddlers
you already have open. You can have your dashboard and a few tiddlers stacked
together, and close each with its ×.

## The sidebar

The sidebar has two tabs:

- **Work** — search, create tiddlers, open working dashboards, and use the
  **+ action / + project / + tickler** quick-create buttons.
- **Review** — Projects Dashboard, Project Review, Completed Actions, Cleanup,
  Manage Tags, and Mismatched Realms.

The tab you're on is remembered as you move around.

**Search** (Work tab) matches tiddler titles and body text; results open as a card
you can click into.

## The GTD dashboard

Open it from **Work → dashboard**. It's your at-a-glance review:

- **Due now** — overdue/ due ticklers (only shown when there are any).
- **Next actions**, **Waiting for**, and **Active projects** panels.
- Each panel has a **quick-add** box (type a title, Enter to create it in that
  category) and a **+** / **view all** to jump to the full list.
- On the dashboard you can filter actions by **context** using the chips at the
  top, and change any item's status right from its row.

## Working views

- **Home** (`Work → home`, the default landing card) — a two-column working
  view showing **ticklers** due now, **next actions**, **future**, and
  **waiting for** actions grouped by project, each with a `+` quick-create
  button.
- **Action Dashboard** — show all statuses, a single status, or Next and Waiting
  together. Group by context, project, or contact, or choose no grouping.
- **Urgent by Project** — open actions tagged `Urgent` on active projects or
  without a project. Each panel's quick-add marks new actions urgent.
- **Starred** — switch between starred next actions and due ticklers, and all
  starred items.
- **Projects Dashboard** — view projects by status or area, or show subprojects
  under their parent. Completed projects in the status view are grouped by date.
- **Ticklers** — see what's due, upcoming in the next seven days, scheduled
  later, unscheduled, or complete. The view can group by contact.
- **Delegated Tasks** — group Waiting For actions and completed delegations by
  contact. Create a contact, then select it on an action. Completing that action
  from Waiting For keeps it in the completed list.
- **Reference Items** — notes tagged `Reference`, grouped by project. References
  for active projects have their own section.
- **Mankoff Dashboard** — next and waiting actions by project, starred items,
  and the last 30 modified tiddlers.

## Review views

- **Project Review** — active projects that lack a next action, active
  subproject, or upcoming tickler, plus Someday/Maybe projects without a tickler
  and future actions without a project.
- **Completed Actions** — completed actions grouped by their completion date
  (newest first, with unknown dates at the bottom).
- **Manage Tags** — browse and bulk-remove custom tags (system tags and
  Project, Context, Contact, Area, and Realm tags are excluded to prevent
  accidental removal).
- **Mismatched Realms** — find missing or conflicting realms across actions,
  projects, subprojects, and areas. Create a realm and assign it on each item's
  card. An existing tag matching the realm's title becomes a realm assignment.

Filters and grouping choices are stored in the dashboard card's URL. Reloading
the page or using the browser's Back button restores the corresponding view.

## Bulk Quick Add

Open **Work → quick add** and paste an outline to create projects and actions in
one batch:

- A plain line starts (or resumes) a **Project** (`Active` if new; if a Project
  with that title already exists, subsequent actions attach to it).
- A line starting with a dot (`.`) adds an **Action** under the current project
  block (defaults to `Next`).
- A **blank line** ends the current project block so later `.Action` lines are
  created without a project.
- Append `|`-separated options after any title:
  - `|N`, `|W`, or `|F` — set an action's status to `Next`, `Waiting For`, or
    `Future` (case-insensitive; pick at most one).
  - `|Existing Project` — link a standalone action to an existing project by
    title (pick at most one).
  - `|Tag` — attach contexts, contacts, realms, or any custom tag (actions
    assigned to a project automatically inherit its `Realm` tags unless you
    specify one).
- Duplicate titles (other than resuming an existing Project) and reserved GTD
  type/status tags after `|` are rejected with a line-numbered validation error
  before anything is created.

```text
Paint the shed|Home
.Buy paint|Errands
.Choose a color|W|Alex

.Check the forecast|F
.Order brushes|Paint the shed|Errands
```

## Cleanup

Open from **Review → Cleanup**. It lists Actions, Projects, and Ticklers completed
at least **30 days ago**. Use the age selector to review items from **14 days**
onward. Each group with eligible items has a **delete all** button with
confirmation. Items with an unknown completion date are listed for individual
review.

Next: **[keyboard & tips →](keyboard.md)**
