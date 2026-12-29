# The GTD system

[← Guide home](../README.md) · [Getting started](getting-started.md) · **GTD system** · [Dashboards & sidebar](dashboards.md) · [Keyboard & tips](keyboard.md)

The task workflow is modeled on GTD (as popularized by MonkeyGTD/mGSD). The key
idea: **an item's type and status are just tags.** A tiddler tagged `Action` is an
action; add a `Next` tag and it's a next action. Nothing separate to learn about
storage — it's all tiddlers and tags.

You rarely have to type these tags by hand. When you open an item as a card, the
right **dropdowns and checkboxes** appear and update the tags in your working
copy as soon as you change them (click **save** in the sidebar to write changes
to the server).

## The four types

| Type | Tag | What it's for |
|------|-----|----------------|
| **Action** | `Action` | A single next physical step you can do |
| **Project** | `Project` | Any outcome that needs more than one action |
| **Context** | `Context` | A place/tool an action needs (e.g. @Home, @Phone) |
| **Tickler** | `Tickler` | A dated reminder that surfaces when due |

## Statuses

Each Action and Project carries one **status** tag:

- **Actions:** `Next` → `Waiting For` → `Future` → `Done`
- **Projects:** `Active` → `Someday/Maybe` → `Complete`

You set status three ways:
- On a **dashboard or list**, each row has small **n / w / f** buttons (Actions)
  or **a / s** buttons (Projects) and a **done checkbox**. One click.
- From the **keyboard** — see [keyboard & tips](keyboard.md).
- Marking something **done** stamps the completion date (used by
  [Cleanup](dashboards.md#cleanup)).

## Contexts

A context is a tiddler tagged `Context` — its **title** becomes the context name
(e.g. a tiddler titled "Home" tagged `Context` creates the **@Home** context).

Once a context exists, every Action's card shows a **checkbox for it**. Tick it to
file the action under that context. On the [Action Dashboard](dashboards.md),
actions can be **grouped by context**, so you can see everything you can do
@Phone in one place.

## Projects and sub-projects

Assign an Action (or Tickler) to a Project with the **project** dropdown on its
card.

A Project can itself belong to a **parent project** — pick it from the **parent
project** dropdown on the project's card. Sub-projects display as
**`Parent::Child`**, so an alphabetical sort keeps them grouped under their parent.

**Opening a Project's card** lists its open actions **grouped by status**
(Next / Waiting For / Future — completed `Done` actions are excluded), along
with its open sub-projects and open ticklers, so a project is also a mini
dashboard for its own active work.

## Dependent actions

An action can wait on another one. On an action's card, set **depends on** to the
action it follows. Doing so **moves it to Future** once (so it drops out of your
Next list until you're ready) — but it's *not* enforced afterward: you can move it
back to Next whenever you like, even if the other action isn't done.

## Ticklers

A tickler is a dated reminder. Tag a tiddler `Tickler`, then on its card set a
**due** date and, optionally, a **repeat** interval (Daily, Weekly, Fortnightly,
Monthly, Yearly, or Once).

- Due (and overdue) ticklers surface in the **due now** panel on the dashboard
  and in the **ticklers** panel on Home.
- **Inline date picker:** In any tickler list, click a tickler's due date (or
  `set date`) right on the row to open a native date picker and reschedule it
  without opening the card.
- Completing a **repeating** tickler rolls its due date **forward** to the next
  occurrence instead of finishing it (`Daily` reschedules to tomorrow; other
  intervals step forward from the due date). A one-off (`Once`) tickler is
  marked `Done`.

## Additional GTD types & markers

Beyond the four core types, mGSD web supports optional taxonomy and priority
tags — each managed through widgets on the tiddler's card once you create a
tiddler with that type tag:

| Type / marker | Tag | How it works |
|---|---|---|
| **Contact** | `Contact` | Assign people to Actions and Ticklers via the **contacts** checkboxes on their card. Completing a `Waiting For` action that has a Contact automatically adds the **`Delegated`** tag so it remains visible under completed delegations in [Delegated Tasks](dashboards.md#working-views). |
| **Area** | `Area` | Group Projects under high-level areas of responsibility (assigned via **areas** on a Project's card, viewable in [Projects Dashboard](dashboards.md#working-views)). |
| **Realm** | `Realm` | Scope Actions, Projects, Ticklers, and Areas (e.g. Work vs. Personal) via the **realm** dropdown. Use [Mismatched Realms](dashboards.md#review-views) to audit missing or conflicting realms across related items. |
| **Reference** | `Reference` | Non-actionable notes that can be linked to one or more Projects and browsed in [Reference Items](dashboards.md#working-views). |
| **Urgent** | `Urgent` | Marks high-priority open actions so they surface in [Urgent by Project](dashboards.md#working-views). |
| **Starred** | *(star toggle)* | Click the **★** button on any Action, Project, or Tickler row or card to pin it to the [Starred](dashboards.md#working-views) and [Mankoff Dashboard](dashboards.md#working-views) views. |

## Completing and cleaning up

When you mark an Action, Project, or Tickler done, its completion date is recorded.
The **[Cleanup page](dashboards.md#cleanup)** gathers everything finished more than
30 days ago, grouped by type, with a one-click **delete all** per group — so old,
done items don't pile up.

Next: **[dashboards & the sidebar →](dashboards.md)**
