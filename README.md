# notebook — a TiddlyWiki-style GTD tool in Flask

A personal task manager modeled on a TiddlyWiki + MonkeyGTD (mGSD) workflow,
reimplemented as a small Flask app. Everything is a "tiddler"; the GTD system is
layered on top using tags.

## Run it

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python app.py
```

Then open http://localhost:5000.

## How it's organized

Each layer is plain Python with no dependency on the layer above it:

- `storage.py` — persistence. All of a user's content lives in **one JSON
  document**, `content/<username>.json` (currently `user.json`), holding every
  tiddler plus a reserved `config` section. Reads/writes go through a small
  document backend, so the file can later be swapped for a document store to
  support multiple users. Writes are atomic and lock-serialized.
- `gtd.py` — the GTD logic (types, statuses, contexts, projects, ticklers,
  dependencies, cleanup). No Flask dependency.
- `wikitext.py` — renders a tiddler's body: `<<macros>>`, `[[wikilinks]]`,
  markdown → HTML, and the backlink index.
- `app.py` — Flask routes.
- `templates/`, `static/style.css`, `static/app.js` — the UI. `app.js` is
  progressive enhancement (autosave, in-place updates, keyboard control); the app
  works without JavaScript too.

## Using it

- **Clicking a tiddler opens its view** — the body is rendered, and its GTD fields
  (contexts, project, dependency, dates…) are editable widgets that **save the
  moment you change them**.
- **"edit"** opens a plain editor (title, tags, body) for raw content and
  `[[wikilinks]]`.
- **Dashboards are how you review**: `/gtd` (dashboard), and per-type action /
  project / tickler views, plus `/cleanup` for old completed items.
- The sidebar is tabbed (**Work / Review / Tags**). On lists, the keyboard drives
  everything (`j`/`k` to move, `n`/`w`/`f`/`a`/`s` to set status, `d` to complete,
  `c` to capture, `/` to search).

## GTD model (mGSD-style)

An item's **type and status are tags**, so no schema is needed beyond a few
optional fields.

- **Actions** — `Action` + a status: `Next` / `Waiting For` / `Future` / `Done`.
- **Projects** — `Project` + `Active` / `Someday/Maybe` / `Complete`. A project can
  have a **parent project** (sub-projects show as `Parent::Child`).
- **Contexts** — tag a tiddler `Context` to register a context name (e.g. `Home`,
  `Call`); tag an Action with that name to file it there.
- **Ticklers** — `Tickler` + a due date and optional repeat; completing a repeating
  tickler rolls its due date forward.
- **Dependencies** — an action can depend on another; setting that moves it to
  Future (a one-time nudge, not enforced).
- Completing an item stamps a date; the **Cleanup** page bulk-deletes items done
  more than 30 days ago.

## Included / not yet built

Included: tags and `[[wikilinks]]` with backlinks, a small macro system
(`<<list tag:"x">>`, `<<count tag:"x">>`, `<<today>>`), search, tag browsing, the
full GTD system above, and single-file JSON storage.

Not yet built: a real **Projects Dashboard** (currently a placeholder in the Review
tab), multi-user + auth/hosting (the storage layer is structured for it), and
transclusion (`{{Title}}`).

See `CLAUDE.md` for deeper architecture and conventions.
