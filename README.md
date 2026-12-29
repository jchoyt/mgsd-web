# mGSD web

A personal notebook and GTD task manager that works like a **story
river** — everything is a small linked document (a *tiddler*), and clicking a link
opens it as a card stacked on your screen rather than loading a new page. On top
of the notebook sits a full Getting-Things-Done workflow: your notes, actions,
projects, and reminders are all just tiddlers.

## Quick start

It runs locally:

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python migrate_multiuser.py   # once: creates owner account & demo seed
venv/bin/python app.py
```

Then open **http://localhost:5000** and sign in (or click **Try the demo** on the login page). See [LOCAL.md](LOCAL.md) for detailed local setup instructions.

## What it can do

- **Story-river interface** — open tiddlers (and dashboards) as stacked cards;
  links open in place; close with ×; your open set is saved in the URL, so reload,
  back/forward, and bookmarking all work.
- **Write in Markdown** with `[[wikilinks]]`, automatic backlinks, and small
  macros.
- **GTD built in** — Actions, Projects, Contexts, and Ticklers, driven entirely by
  tags, with one-click status changes.
- **Sub-projects and dependencies**, contexts, repeating reminders, and dashboards
  to review it all — plus a Cleanup page for old, completed items.
- **Keyboard-driven** and fully usable without a mouse.

## User guide

- **[Getting started](docs/getting-started.md)** — running it, the story-river
  interface, creating and editing tiddlers, Markdown/links/macros.
- **[The GTD system](docs/gtd.md)** — actions, projects, contexts, ticklers,
  statuses, sub-projects, and dependencies.
- **[Dashboards & the sidebar](docs/dashboards.md)** — the dashboard, type views,
  search, quick-add, and cleanup.
- **[Keyboard & tips](docs/keyboard.md)** — shortcuts and workflow habits.

## For developers & operators

Building on or hacking the code? See **[README-DEV.md](README-DEV.md)** for the
architecture and conventions. Running a public instance? See
**[DEPLOY.md](DEPLOY.md)** and the day-2 runbook in
**[docs/operations.md](docs/operations.md)**.

## Acknowledgments

Simon Baird designed and implemented the original mGSD application for
TiddlyWiki, which inspired mGSD web. Thank you, Simon, for the work this
project builds on. [Original TiddlyWiki mGSD repository](https://github.com/dahukanna/tiddlywiki-mGSD)
