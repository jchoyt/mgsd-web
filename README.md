# notebook — a TiddlyWiki-style wiki in Flask

## Run it

```
pip install -r requirements.txt
python app.py
```

Then open http://localhost:5000. Two sample tiddlers are included.

## How it's organized

- `storage.py` — reads/writes tiddlers as markdown files with YAML frontmatter
  under `content/tiddlers/`. No Flask dependency; plain Python.
- `wikitext.py` — the rendering pipeline: expands `<<macros>>`, resolves
  `[[wikilinks]]`, converts markdown to HTML, and builds the backlink index.
- `app.py` — Flask routes (list, view, edit, save, delete, tag filter, search).
- `templates/`, `static/style.css` — the UI.

## GTD (mGSD-style)

Modeled on MonkeyGTD's tag-based typing: an item's type and status are just
tags, so nothing new was added to storage beyond an optional `due` date and
`repeat` interval (only meaningful on Ticklers).

- **Actions** — tag `Action` + a status tag: `Next`, `Waiting For`, `Future`, `Done`
- **Projects** — tag `Project` + a status tag: `Active`, `Someday/Maybe`, `Complete`
- **Contexts** — tag `Context` on a tiddler registers it as a context name (e.g. `Home`, `Call`, `Errand`); tag an Action with that same name to file it under that context
- **Ticklers** — tag `Tickler`, set a due date, and optionally a repeat
  interval; completing a repeating tickler rolls its due date forward
  instead of finishing it

Visit `/gtd` for the dashboard, or use the sidebar's GTD nav / quick-create
links. Status pills on each row are one-click — clicking cycles to the next
status. `gtd.py` holds all of this logic and has no Flask dependency, same
as `storage.py` and `wikitext.py`.

Not built yet: the Quick Add free-text parser (paste `Project|Area` /
`.subtask|Context` lines to bulk-create items) and dedicated Area pages —
say the word if you want either next.

## What's here vs. what's next

Included: tags, non-linear `[[wikilinks]]` with backlinks, a small macro
system (`<<list tag:"x">>`, `<<count tag:"x">>`, `<<today>>`), search,
tag browsing, and the GTD system above.

Not yet built: transclusion and a plugin system. If you want either later,
the natural extension points are:
- **Transclusion**: add a `{{Title}}` syntax to `wikitext.py` that recursively
  renders and embeds another tiddler's body — watch for infinite loops
  (A transcludes B transcludes A).
- **Auth / hosting**: nothing is wired up yet since this runs locally so far.
  `Flask-Login` with a single hardcoded user is the natural next step before
  you put this on the open internet.
- **Performance at scale**: `storage.list_tiddlers()` re-reads every file on
  every request. Fine for hundreds of tiddlers; if it ever gets slow, add a
  cached index (e.g. SQLite) that's invalidated on save.
