# Dashboards & the sidebar

[← Guide home](../README.md) · [Getting started](getting-started.md) · [GTD system](gtd.md) · **Dashboards & sidebar** · [Keyboard & tips](keyboard.md)

Since tiddlers open as cards in the river, so do the dashboards — clicking a
dashboard link in the sidebar opens it as a card **without** clearing the tiddlers
you already have open. You can have your dashboard and a few tiddlers stacked
together, and close each with its ×.

## The sidebar

The sidebar has three tabs:

- **Work** — your day-to-day controls: **search**, **+ new tiddler**, links to the
  dashboards below, and **+ action / + project / + tickler** quick-create buttons.
- **Review** — reserved for review-oriented views (a Projects Dashboard is planned
  here; the link is currently a placeholder).
- **Tags** — a browsable list of every tag with its count. Click one to open that
  tag's tiddlers.

The tab you're on is remembered as you move around.

**Search** (Work tab) matches tiddler titles and body text; results open as a card
you can click into.

## The GTD dashboard

Open it from **Work → dashboard** (`/gtd`). It's your at-a-glance review:

- **Due now** — overdue/ due ticklers (only shown when there are any).
- **Next actions**, **Waiting for**, and **Active projects** panels.
- Each panel has a **quick-add** box (type a title, Enter to create it in that
  category) and a **+** / **view all** to jump to the full list.
- On the dashboard you can filter actions by **context** using the chips at the
  top, and change any item's status right from its row.

## The type views

- **Actions** (`/gtd/actions`) — all actions for a chosen status, **grouped by
  context**. Switch status with the filter at the top.
- **Projects** (`/gtd/projects`) — projects for a chosen status, sub-projects shown
  as `Parent::Child` and sorted under their parents.
- **Ticklers** (`/gtd/ticklers`) — what's due now and what's coming up.

## Cleanup

Open from **Work → cleanup** (`/cleanup`). It lists everything you marked done more
than **30 days ago**, grouped into Actions / Projects / Ticklers. Each group has a
**delete all** button (with a confirmation) so you can clear out old, completed
items in one go. Anything completed more recently is left alone.

Next: **[keyboard & tips →](keyboard.md)**
