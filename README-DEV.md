# mGSD web — developer notes

Developer-facing orientation. For the end-user guide see [README.md](README.md)
and [docs/](docs/). For the working context an AI assistant loads each session
(architecture, conventions, current status, open threads), see
[CLAUDE.md](CLAUDE.md) — it's the most detailed and is kept current as things
change. For running a real instance on a public host, see
[DEPLOY.md](DEPLOY.md).

## Run / develop

```
python -m venv venv
venv/bin/pip install -r requirements.txt
venv/bin/python app.py    # serves http://localhost:5000, debug reload on
```

Dependencies: Flask, Flask-Login. That's it server-side — GTD logic and
rendering live entirely in the browser now (see "How it's organized" below),
so there's no markdown/sanitizer/date-math library on the Python side anymore.

Run `venv/bin/python migrate_multiuser.py` once on a fresh checkout to create
the owner account, the demo seed, and the `claude-test` sandbox (see CLAUDE.md).

## Tests

`pytest` tests live in `tests/`: `test_storage.py` (persistence: slugify,
`_load_doc`/`get_doc_for_api`/`put_doc_for_api`, the account/document lifecycle
helpers), `test_api.py` (the `GET`/`PUT /api/doc` routes and the inlined boot
doc), `test_app.py` (what's left of the Flask shell — the legacy routes are
gone, not just locked), `test_auth.py` (login gate, register, account
deletion, demo, admin), `test_accounts.py`, `test_migrate.py`,
`test_security.py`, `test_import_tiddlywiki.py`, and
`test_js.py` — which drives `tests/js/runner.html` in headless Chromium
(via Playwright) to check `static/js/gtd.js`/`doc.js`/`wikitext.js` against
the shared fixtures in `tests/cases/*.json`. That's the *only* remaining
coverage for the GTD/wikitext logic — it moved entirely to the client, so
there's no Python equivalent left to test it against.

Install the dev dependencies and run the suite from the project root:

```
venv/bin/pip install -r requirements-dev.txt
playwright install chromium   # once — ~150MB, cached in ~/.cache/ms-playwright
venv/bin/python -m pytest
```

**Run the suite before every commit** and keep it green — add or update tests
alongside behavior changes.

Useful variations:

```
venv/bin/python -m pytest -v                   # verbose, one line per test
venv/bin/python -m pytest tests/test_storage.py  # a single file
venv/bin/python -m pytest -k demo               # tests matching an expression
```

The tests never touch your real data. An `autouse` fixture in
`tests/conftest.py` redirects `storage.DATA_DIR` to a throwaway pytest tmp dir
and resets the current-user contextvar before/after each test, so every test
starts from an empty document with nothing on disk.

## How it's organized

The server is a thin, stateless-per-request shell now; almost everything that
used to be a Flask route is a client-side render (see CLAUDE.md's "How the SPA
migration went (history)" section for the history of that migration):

- **`storage.py`** — persistence only. All of a user's content lives in **one
  JSON document**, `content/<username>.json`: every tiddler plus a `config`
  section. `_load_doc`/`_save_doc` are the only code that knows it's a file.
  There's no in-memory working copy or dirty tracking anymore — every read
  loads straight from disk and `put_doc_for_api` (the only write path) saves
  straight back, atomically, under a lock. Nothing is cached in a worker's
  memory — but that lock is a `threading.Lock`, so the `rev` compare-and-swap
  is only atomic *within* a process; the deployment pins gunicorn to one
  worker (see DEPLOY.md). Public surface:
  `get_doc_for_api`/`put_doc_for_api` (backing `GET`/`PUT /api/doc`),
  `load_config`, and the account/document lifecycle helpers (`create_empty_doc`,
  `clone_doc`, `delete_user_doc`, `doc_exists`, `sweep_demo`).
- **`accounts.py`** — the user registry + password hashing, in
  `content/users.json`. Kept separate from storage on purpose (auth is a
  different security surface than content).
- **`app.py`** — Flask routes: auth (`/login`, `/logout`, `/register`,
  `/demo`), account (`/account`, `/account/delete`), admin (`/admin/*`), the
  `GET`/`PUT /api/doc` document API, and the app shell (`/`, which just
  renders an empty river — everything in it comes from the browser).
- **`static/js/gtd.js`, `doc.js`, `wikitext.js`** — the GTD logic, document
  mutations (including the rename/delete reference cascades), and
  markdown+wikilink rendering. All client-side now; these are faithful ports
  of what used to be `gtd.py`/`storage.py`/`wikitext.py` (deleted).
- **`static/js/store.js`** — the client-side document store: loads the boot
  doc once, holds it as the working copy, and is the sole writer (every
  mutation goes through `static/js/actions.js` into `store.mutate()`, no
  server round-trip). `store.save()` (`PUT /api/doc`) is the only thing that
  touches disk, wired to the sidebar Save button and to logout.
- **`static/js/render/*.js`** — lit-html render functions, one per view
  (dashboards, the tiddler card, the vanilla editor, the home working view).
- **`templates/`** — just the shell (`base.html`, `river.html`) and the pages
  that are still genuinely server-rendered: auth, account, admin.

## The tiddler model

`storage.Tiddler` (Python) / the tiddler shape in `static/js/doc.js` (JS):
`slug, title, body, tags, created, modified, due, repeat, completed, parent,
depends_on, starred`. The slug is derived from the title, stable after
creation, and used as the URL key (well, hash key now — see below).

## UI model (important, deliberate)

The whole app is a **story river SPA**: `/` is the only page, and it fills
itself in client-side from an inlined boot doc plus the URL hash (e.g.
`/#some-slug` or `/#~%2Fgtd` for a dashboard). Clicking a tiddler or a
dashboard link appends it as a card at the bottom of the river; the open set lives
in the hash so reload/back/forward all work. There's no no-JS fallback and no
separate view/edit pages — see CLAUDE.md's "How the SPA migration went (history)"
section for the full architecture and the phase-by-phase history of how it got here.

## Conventions & gotchas

- The client store is the sole writer — see `static/js/actions.js`. Don't add
  a new mutation path that bypasses `store.mutate()`.
- `account.html` and `admin.html` are still real server-rendered pages:
  `/account` can open as a river view card via an allowlisted same-origin
  fetch-and-lift fallback (or directly), while `/admin` deliberately navigates
  full-page outside the river — auth/account/admin are out of scope for the
  client-side migration.
- `PUT /api/doc` round-trips every tiddler through `storage.Tiddler` /
  `_tiddler_from_dict`, so a malformed or hand-edited client payload can't
  corrupt the stored document.

## Not built yet / open threads

Transclusion. See CLAUDE.md's "open threads" for the current list.
