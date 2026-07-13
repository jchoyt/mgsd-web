# The GTD system

[← Guide home](../README.md) · [Getting started](getting-started.md) · **GTD system** · [Dashboards & sidebar](dashboards.md) · [Keyboard & tips](keyboard.md)

The task workflow is modeled on GTD (as popularized by MonkeyGTD/mGSD). The key
idea: **an item's type and status are just tags.** A tiddler tagged `Action` is an
action; add a `Next` tag and it's a next action. Nothing separate to learn about
storage — it's all tiddlers and tags.

You rarely have to type these tags by hand. When you open an item as a card, the
right **dropdowns and checkboxes** appear and set the tags for you (and they save
the moment you change them).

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
file the action under that context. On the [Actions view](dashboards.md) actions
are **grouped by context**, so you can see everything you can do @Phone in one
place. On a tiddler's card, contexts show as **@name** chips.

## Projects and sub-projects

Assign an Action (or Tickler) to a Project with the **project** dropdown on its
card. The project chip then appears on the item.

A Project can itself belong to a **parent project** — pick it from the **parent
project** dropdown on the project's card. Sub-projects display as
**`Parent::Child`**, so an alphabetical sort keeps them grouped under their parent.

**Opening a Project's card** lists all the actions assigned to it, **grouped by
status** (Next / Waiting For / Future / Done), so a project is also a mini
dashboard for its own work.

## Dependent actions

An action can wait on another one. On an action's card, set **depends on** to the
action it follows. Doing so **moves it to Future** once (so it drops out of your
Next list until you're ready) — but it's *not* enforced afterward: you can move it
back to Next whenever you like, even if the other action isn't done. On the card,
the dependency shows as **⊘ after: <that action>**, which you can click to open.

## Ticklers

A tickler is a dated reminder. Tag a tiddler `Tickler`, then on its card set a
**due** date and, optionally, a **repeat** interval (Daily, Weekly, Fortnightly,
Monthly, Yearly, or Once).

- Due (and overdue) ticklers surface in the **due now** panel on the dashboard.
- Completing a **repeating** tickler rolls its due date **forward** to the next
  occurrence instead of finishing it. A one-off (`Once`) tickler is marked Done.

## Completing and cleaning up

When you mark an Action, Project, or Tickler done, its completion date is recorded.
The **[Cleanup page](dashboards.md#cleanup)** gathers everything finished more than
30 days ago, grouped by type, with a one-click **delete all** per group — so old,
done items don't pile up.

Next: **[dashboards & the sidebar →](dashboards.md)**
