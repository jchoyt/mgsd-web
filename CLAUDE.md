# CLAUDE.md

Context for coming up to speed quickly. Keep this current when architecture or
conventions change; `git log` is the detailed history.

## What this is

A personal GTD tool modeled on a TiddlyWiki + MonkeyGTD (mGSD) workflow,
reimplemented as a Flask app. Single user for now; being built toward multi-user.

## Run / dev

- Always use the venv: `venv/bin/python app.py` (serves on :5000, debug reload on).
- Preview/verify via the `preview_*` tools (config in `.claude/launch.json`, name
  `flask-app`), not raw shell servers. Screenshots have been flaky this project —
  prefer `preview_eval` / DOM inspection to verify.
- `migrate_to_json.py` is a one-off (already run); safe to delete. `PyYAML` is now
  only used by it — droppable from requirements once the script goes.

## Architecture (layered; each layer has no dependency on the one above)

- `storage.py` — persistence. **All of a user's content lives in one JSON doc,
  `content/<username>.json`** (`{schema, username, config, tiddlers:[...]}`),
  username is `"user"` for now. The `_load_doc`/`_save_doc` pair is the only code
  that knows it's a file — swap those for a document store to go multi-user.
  Writes are lock-serialized + atomic (temp file + rename). A contextvar request
  cache (opened/closed by Flask hooks) collapses repeated reads. Public API
  (`list/load/save/update_tiddler`, `delete`, `all_tags`, `open/close_cache`) is
  stable — keep it that way so upper layers don't churn.
- `gtd.py` — GTD logic over `storage.Tiddler`, no Flask. Type & status are **tags**
  (Action/Project/Context/Tickler; Next/Waiting For/Future/Done, Active/Someday-Maybe/
  Complete). Relationships: an action links to a project/context by being **tagged
  with that item's title**; sub-project parent and action dependency are dedicated
  fields (`parent`, `depends_on`).
- `wikitext.py` — renders body markdown, resolves `[[wikilinks]]`, expands
  `<<macros>>`, builds the backlink index.
- `app.py` — Flask routes + small view helpers (`_edit_form_context`).
- `templates/`, `static/style.css`, `static/app.js` — UI.

## Tiddler model (`storage.Tiddler`)

Fields: `slug, title, body, tags[], created, modified, due, repeat, completed,
parent, depends_on`. Slug is derived from title, stable after creation, used as the
URL/key. `due`/`repeat` = ticklers; `completed` = ISO date stamped when Done/Complete
first applied; `parent` = project's parent (sub-projects); `depends_on` = an action's
antecedent.

## UX model — IMPORTANT, this was deliberately chosen

- **No standalone view mode.** Clicking any tiddler opens its **view page**
  (`/tiddler/<slug>`), which renders the body *and* hosts editable GTD field widgets.
- **Edit page** (`/tiddler/<slug>/edit`) is a **vanilla editor** — title, raw tags,
  body — identical for every type. GTD-only fields ride as hidden inputs so a raw
  edit can't drop them. It still has a save button (intentionally kept).
- **View-page field widgets autosave on change** → POST to `/tiddler/<slug>/fields`,
  which updates only metadata via `update_tiddler` (title/body never sent, can't be
  mangled). Shows a brief "saved ✓" toast.
- Dashboards are the "view": `/gtd` (dashboard), `/gtd/actions|projects|ticklers`,
  `/cleanup`. A project's view lists its actions grouped by status.
- Sidebar is tabbed: **Work / Review / Tags** (active tab persisted in sessionStorage).
- `static/app.js` is progressive enhancement: `.ajax-form` submit → fetch → refetch
  page and swap `<main>` (`refreshMain`), keyboard shortcuts (j/k move, n/w/f/a/s
  status, d done, c capture, / search), client-side context filter. Everything still
  works with JS off.

## Conventions / gotchas

- `storage.update_tiddler(t, **changes)` for partial updates — preferred over
  re-passing every field to `save_tiddler` (that's how a status tweak keeps `parent`,
  `depends_on`, etc.).
- Two save endpoints: `/save` (full form: vanilla editor, quick-add) and `/fields`
  (metadata only, view widgets). Both keep the depends→Future and completed-date logic.
- Setting an action's dependency bumps it to Future **once** (not enforced after).
- Don't nest `<form>`s — the interactive row macros contain their own forms.
- Test tiddlers: create/delete via the app; the user doesn't mind data drift, but
  clean up obvious throwaways.

## Not built yet / open threads

- **Projects Dashboard** — a placeholder link in the Review tab that goes nowhere.
- Autosave currently only on the view widgets; vanilla edit + quick-add keep buttons
  (by user preference).
- Multi-user (the storage seam is ready), auth/hosting, transclusion.
