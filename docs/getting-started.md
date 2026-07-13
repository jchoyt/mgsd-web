# Getting started

[← Guide home](../README.md) · **Getting started** · [GTD system](gtd.md) · [Dashboards & sidebar](dashboards.md) · [Keyboard & tips](keyboard.md)

## What this is

**notebook** is a personal notebook and task manager. Every note, task, project,
and reference is a **tiddler** — a small titled document with tags and a body.
On top of the plain notebook sits a full GTD (Getting Things Done) workflow, so
the same tiddlers double as your actions, projects, and reminders. See the
[GTD system](gtd.md) for that side.

## Running it

It's a local app you run on your own machine:

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python app.py
```

Then open **http://localhost:5000** in your browser.

## The story river — how the screen works

The app doesn't work like a normal website where every click loads a new page.
Instead it behaves like a TiddlyWiki **story river**:

- **Clicking a link opens that tiddler as a card at the top of a stack**, pushing
  the ones already open down the page. Nothing navigates away.
- **Each card has a × (top-right) to close it.** Opening something already open
  just brings it back to the top — no duplicates.
- Your open cards live in the browser's address bar, so **reload keeps them**, the
  **back/forward buttons** step through what you opened, and you can **bookmark or
  share** a URL to reopen the same set of cards.

You open tiddlers by clicking them anywhere: a `[[wikilink]]` inside another
tiddler, a row on a dashboard, a backlink, or a recent-item on the home screen.

## Viewing and editing a tiddler

When a tiddler is open as a card you see its **rendered body** (formatted
Markdown, clickable links) plus, if it's a GTD item, a set of **editable fields**
(contexts, project, dates, and so on). Those fields **save the instant you change
them** — a small "saved ✓" appears bottom-right. There is no save button for them.

To change the **title, tags, or body text**, click **edit** in the card's top-right.
The card turns into a plain editor in place; **save** returns it to the rendered
view, **cancel** discards. (This one *does* have a save button.)

## Creating a tiddler

- **+ new tiddler** in the sidebar (Work tab) opens a blank editor.
- The **+ action / + project / + tickler** buttons create a GTD item pre-tagged
  for you.
- The **quick-add** box at the top of each dashboard panel: type a title, press
  Enter, and it's created in that panel's category. Keep typing to add several in
  a row.

A tiddler needs only a **title**. Everything else — tags, body, GTD fields — is
optional and can be added later.

## Writing: Markdown, links, and macros

The body is **Markdown**, so `**bold**`, `# headings`, `- lists`, and
`` `code` `` all work.

- **Wikilinks** connect tiddlers: `[[Paint the fence]]` links to the tiddler with
  that title (creating the connection even before that tiddler exists). Use
  `[[shown text|Actual Title]]` to show different link text. Every tiddler shows a
  **"linked from"** list of the tiddlers that point at it.
- **Tags** classify a tiddler (comma-separated in the editor). Tags are also how
  the GTD system marks an item's type and status — see [the GTD guide](gtd.md).
- **Macros** insert dynamic content:
  - `<<list tag:"idea">>` — a bulleted list of tiddlers with that tag
  - `<<count tag:"idea">>` — how many there are
  - `<<today>>` — today's date

Next: **[the GTD system →](gtd.md)**
