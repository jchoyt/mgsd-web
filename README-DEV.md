# notebook — developer notes

Developer-facing orientation. For the end-user guide see [README.md](README.md)
and [docs/](docs/). For the working context an AI assistant loads each session
(architecture, conventions, current status, open threads), see
[CLAUDE.md](CLAUDE.md) — it's the most detailed and is kept current as things
change.

## Run / develop

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python app.py    # serves http://localhost:5000, debug reload on
```

Dependencies: Flask, markdown-it-py, PyYAML (used only by the one-off migration
script now), python-dateutil.

## Tests

`pytest` unit + integration tests live in `tests/`, layered the same way the
code is: `test_storage.py` (persistence, the explicit-save model, rename/delete
cascades), `test_gtd.py` (GTD logic), `test_wikitext.py` (rendering + backlinks),
and `test_app.py` (Flask routes through the test client).

Install the dev dependencies (pytest, on top of the app's) and run the suite from
the project root:

```
venv/bin/pip install -r requirements-dev.txt
venv/bin/python -m pytest
```

**Run the suite before every commit** and keep it green — add or update tests
alongside behavior changes.

Useful variations:

```
venv/bin/python -m pytest -v                 # verbose, one line per test
venv/bin/python -m pytest tests/test_gtd.py  # a single file
venv/bin/python -m pytest -k rename          # tests matching an expression
```

The tests never touch your real data. An `autouse` fixture in
`tests/conftest.py` redirects `storage.DATA_DIR` to a throwaway pytest tmp dir
and clears storage's in-memory caches before/after each test, so every test
starts from an empty document with nothing on disk (`content/user.json` is left
alone).

## How it's organized

Layered, each layer with no dependency on the one above it:

- **`storage.py`** — persistence. All of a user's content lives in **one JSON
  document**, `content/<username>.json` (currently `user.json`): every tiddler plus
  a reserved `config` section. Reads/writes go through a small document backend
  (`_load_doc`/`_save_doc`) — the only code that knows it's a file — so it can later
  be swapped for a document store to go multi-user. Writes are atomic (temp file +
  rename) and lock-serialized; a per-request cache collapses repeated reads. The
  public API (`list/load/save/update_tiddler`, `delete`, `all_tags`) is stable.
- **`gtd.py`** — the GTD logic (types, statuses, contexts, projects, sub-projects,
  dependencies, ticklers, cleanup). No Flask dependency. Type and status are tags;
  an action links to a project/context by being tagged with its title; `parent`
  (sub-projects) and `depends_on` (dependencies) are dedicated fields.
- **`wikitext.py`** — renders a tiddler's body: macros, `[[wikilinks]]`, Markdown →
  HTML, and the backlink index.
- **`app.py`** — Flask routes and small view helpers.
- **`templates/`, `static/style.css`, `static/app.js`** — the UI. `app.js` is
  progressive enhancement (the story-river SPA, autosave, keyboard); everything has
  a server-rendered, no-JavaScript fallback.

## The tiddler model

`storage.Tiddler` fields: `slug, title, body, tags, created, modified, due,
repeat, completed, parent, depends_on`. The slug is derived from the title, stable
after creation, and used as the URL key.

## UI model (important, deliberate)

- The **view** page renders the body and hosts the editable GTD field widgets
  (which autosave to `/tiddler/<slug>/fields`). The **edit** page is a plain
  title/tags/body editor identical for all types; GTD-only fields ride along as
  hidden inputs so a raw edit can't drop them.
- The home page is a **story river**: `app.js` opens tiddlers and dashboards as
  cards, keeps the open set in the URL hash, and gives back/forward + reload
  restore. Card fragments come from `/tiddler/<slug>/card` and
  `/tiddler/<slug>/edit-card`; dashboards are lifted from their full-page `<main>`.

## Conventions & gotchas

- Prefer `storage.update_tiddler(t, **changes)` for partial updates.
- Two save endpoints: `/save` (full form) and `/tiddler/<slug>/fields` (GTD
  metadata only, so title/body are never round-tripped through the form).
- Don't nest `<form>`s — the interactive row macros contain their own forms.
- `markdown-it` runs with `html:True` so injected `[[wikilink]]` anchors render;
  **sanitize before multi-user.**
- `migrate_to_json.py` is a one-off (already run) that folded the old per-file
  markdown tiddlers into `user.json`; safe to delete.

## Not built yet / open threads

A real **Projects Dashboard** (currently a placeholder in the Review tab),
multi-user + auth/hosting (the storage layer is structured for it), and
transclusion. See CLAUDE.md's "open threads" for the current list.
