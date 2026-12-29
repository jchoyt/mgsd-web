# Getting started

[← Guide home](../README.md) · **Getting started** · [GTD system](gtd.md) · [Dashboards & sidebar](dashboards.md) · [Keyboard & tips](keyboard.md)

## What this is

**mGSD web** is a personal notebook and task manager. Every note, task, project,
and reference is a **tiddler** — a small titled document with tags and a body.
On top of the plain notebook sits a full GTD (Getting Things Done) workflow, so
the same tiddlers double as your actions, projects, and reminders. See the
[GTD system](gtd.md) for that side.

## Running it

It's a local app you run on your own machine:

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python migrate_multiuser.py   # once: creates owner account & demo seed
venv/bin/python app.py
```

Then open **http://localhost:5000** in your browser and sign in (or click **Try the demo** on the login page). See [LOCAL.md](../LOCAL.md) for full local setup options.

## The story river — how the screen works

The app doesn't work like a normal website where every click loads a new page.
Instead it behaves like a **story river**:

- **Clicking a link appends that tiddler as a card at the bottom of the river**
  and scrolls to it. Nothing navigates away.
- **Each card has ↑ / ↓ buttons to reorder it and a × (top-right) to close it.**
  Opening something already open moves it to the bottom and scrolls to it — no
  duplicates.
- Your open cards live in the browser's address bar, so **reload keeps them**, the
  **back/forward buttons** step through what you opened, and you can **bookmark or
  share** a URL to reopen the same set of cards.

You open tiddlers by clicking them anywhere: a `[[wikilink]]` inside another
tiddler, a row on a dashboard, a backlink, or a recent-item on the home screen.

## Viewing and editing a tiddler

When a tiddler is open as a card you see its **rendered body** (formatted
Markdown, clickable links) plus, if it's a GTD item, a set of **editable fields**
(contexts, project, dates, and so on). Changing those fields updates your
working copy in the browser immediately without an extra form-submit step.

To change the **title, tags, or body text**, click **edit** in the card's top-right.
The card turns into a plain editor in place; **save** applies the edit to your
working copy (briefly flashing "saved ✓") and returns to the rendered view, and
**cancel** discards.

To persist your changes to the server, click **save** at the bottom of the
sidebar (it highlights whenever you have unsaved changes, and flashes "saved ✓"
once written to disk). Demo accounts autosave to the server automatically after
a short pause.

## Creating a tiddler

- **+ new tiddler** in the sidebar (Work tab) prompts for a title, creates the
  tiddler immediately, and opens its card in the river.
- The **+ action / + project / + tickler** buttons (and each dashboard panel's
  **+** button) work the same way, pre-tagging the new item for you.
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
  `[[shown text|Actual Title]]` to show different link text. Plain (non-GTD)
  tiddlers show a **"linked from"** list of the tiddlers that point at them
  (omitted on Action, Project, and Tickler cards to keep GTD cards focused).
- **Tags** classify a tiddler (comma-separated in the editor). Tags are also how
  the GTD system marks an item's type and status — see [the GTD guide](gtd.md).
- **Macros** insert dynamic content:
  - `<<list tag:"idea">>` — a bulleted list of tiddlers with that tag
  - `<<count tag:"idea">>` — how many there are
  - `<<today>>` — today's date

## Saving, drafts, and save conflicts

All edits live in your browser's working copy until you persist them:

- **Sidebar Save button:** Whenever you have unsaved changes, the **save**
  button at the bottom of the sidebar highlights. Click it to save your whole
  document to the server (a brief `"saved ✓"` appears bottom-right). Signing out
  with unsaved changes saves automatically first (or asks before discarding if
  the save fails).
- **Local draft backup:** For regular accounts, unsaved changes are mirrored to
  your browser's `localStorage` so an accidental navigation or tab close won't
  lose your work. When you return, the app prompts you to restore or discard the
  draft (or download a JSON backup if the server version moved ahead).
- **Save conflicts (`409`):** If your document was saved from another tab or
  device since you loaded it, clicking **save** prompts you with three choices:
  - `download` — download your local version as a JSON backup first, then decide
  - `reload` — discard your local changes and load the newer server version
  - `overwrite` — save your local version over the server's version
- **Demo accounts:** Ephemeral demo sessions have no Save button; they autosave
  on a 2-second pause and are deleted when you sign out or after idle expiry.

## Account & settings

- **Account (`/account`):** Click your display name at the bottom of the sidebar
  to view your username/role, **Download my data (JSON)** (a full export of your
  tiddlers and settings, including any unsaved edits), **Change password**
  (invalidates other active sessions), or **Delete account** (permanent,
  password-confirmed).
- **Settings (`/settings`):** Click **settings** in the sidebar to choose a
  color palette (**Green**, **Blue**, **Dark gray**, **Orange**, **Purple**,
  **Red**, or **Rose**). The theme applies immediately — click **save** in the
  sidebar to persist it to your account.

Next: **[the GTD system →](gtd.md)**
