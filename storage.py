"""
storage.py

Per-user document storage. All of a user's content — every tiddler plus a
`config` section reserved for later — lives in one JSON document keyed by
username:

    content/<username>.json

    {
      "schema": 1,
      "username": "user",
      "config": {},
      "tiddlers": [ {"slug": ..., "title": ..., "body": ..., ...}, ... ]
    }

Persistence is split into two layers so the storage medium can change without
touching anything above this module:

  - the *document backend* (_load_doc / _save_doc) is the only code that knows
    the document lives in a JSON file. Swapping it for a document store later
    (Mongo/Dynamo/Firestore, keyed by username) is the whole migration.
  - everything else operates on the in-memory document dict.

Writes are serialized with a lock and written atomically (temp file + rename),
since one file now holds everything a user owns. No Flask/web dependency here.
"""

import re
import json
import threading
import contextvars
from datetime import datetime
from pathlib import Path
from dataclasses import dataclass, field, asdict

DATA_DIR = Path(__file__).parent / "content"
DATA_DIR.mkdir(parents=True, exist_ok=True)

# Single user for now; multi-user will select this per request instead.
DEFAULT_USER = "user"
SCHEMA_VERSION = 1

_write_lock = threading.Lock()


@dataclass
class Tiddler:
    slug: str
    title: str
    body: str
    tags: list = field(default_factory=list)
    created: str = ""
    modified: str = ""
    due: str = ""      # ISO date, only meaningful for tiddlers tagged "Tickler"
    repeat: str = ""   # Once/Daily/Weekly/Fortnightly/Monthly/Yearly
    completed: str = ""  # ISO date the item was marked Done/Complete
    parent: str = ""   # parent project's title, only meaningful for tiddlers tagged "Project"
    depends_on: str = ""  # antecedent action's title; only meaningful for tiddlers tagged "Action"


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug or "untitled"


def _tiddler_from_dict(d: dict) -> Tiddler:
    return Tiddler(
        slug=str(d.get("slug", "")),
        title=str(d.get("title", d.get("slug", ""))),
        body=str(d.get("body", "")),
        tags=list(d.get("tags") or []),
        created=str(d.get("created", "")),
        modified=str(d.get("modified", "")),
        due=str(d.get("due", "") or ""),
        repeat=str(d.get("repeat", "") or ""),
        completed=str(d.get("completed", "") or ""),
        parent=str(d.get("parent", "") or ""),
        depends_on=str(d.get("depends_on", "") or ""),
    )


# --- document backend: the only code that knows where the doc lives ---------

def _doc_path(username: str) -> Path:
    return DATA_DIR / f"{username}.json"


def _empty_doc(username: str) -> dict:
    return {"schema": SCHEMA_VERSION, "username": username, "config": {}, "tiddlers": []}


def _load_doc(username: str = DEFAULT_USER) -> dict:
    path = _doc_path(username)
    if not path.exists():
        return _empty_doc(username)
    doc = json.loads(path.read_text(encoding="utf-8"))
    # Be forgiving about a hand-edited or older-shaped document.
    doc.setdefault("schema", SCHEMA_VERSION)
    doc.setdefault("username", username)
    doc.setdefault("config", {})
    doc.setdefault("tiddlers", [])
    return doc


def _save_doc(username: str, doc: dict) -> None:
    path = _doc_path(username)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=4, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)  # atomic rename: a crash mid-write can't corrupt the live file


# --- per-request cache ------------------------------------------------------
# A single render reads the whole doc many times (tag cloud + GTD queries); an
# open cache loads it once. Writes always re-read from the backend under the
# lock, so a stale cache can never cause a lost write. contextvars keeps
# concurrent requests isolated with no web-framework dependency.

_cache: contextvars.ContextVar = contextvars.ContextVar("user_doc_cache", default=None)


def open_cache() -> None:
    _cache.set({})


def close_cache() -> None:
    _cache.set(None)


def _get_doc(username: str = DEFAULT_USER) -> dict:
    box = _cache.get()
    if box is not None and username in box:
        return box[username]
    doc = _load_doc(username)
    if box is not None:
        box[username] = doc
    return doc


def _cache_put(doc: dict) -> None:
    box = _cache.get()
    if box is not None:
        box[doc["username"]] = doc


# --- tiddler API (unchanged surface for gtd.py / app.py / wikitext.py) -------

def list_tiddlers() -> list[Tiddler]:
    doc = _get_doc()
    return sorted((_tiddler_from_dict(td) for td in doc["tiddlers"]), key=lambda t: t.slug)


def load_tiddler(slug: str) -> Tiddler | None:
    doc = _get_doc()
    td = next((td for td in doc["tiddlers"] if td.get("slug") == slug), None)
    return _tiddler_from_dict(td) if td else None


def save_tiddler(
    title: str,
    body: str,
    tags: list[str],
    slug: str | None = None,
    due: str = "",
    repeat: str = "",
    completed: str = "",
    parent: str = "",
    depends_on: str = "",
) -> Tiddler:
    """Create a new tiddler, or update an existing one if slug is given."""
    now = datetime.now().isoformat(timespec="seconds")
    with _write_lock:
        doc = _load_doc()  # authoritative read, bypassing any request cache
        tiddlers = doc["tiddlers"]
        if slug:
            pos = next((i for i, td in enumerate(tiddlers) if td.get("slug") == slug), None)
            created = tiddlers[pos].get("created", now) if pos is not None else now
        else:
            slug = slugify(title)
            pos = next((i for i, td in enumerate(tiddlers) if td.get("slug") == slug), None)
            created = now
        t = Tiddler(
            slug=slug, title=title, body=body, tags=list(tags),
            created=created, modified=now, due=due, repeat=repeat,
            completed=completed, parent=parent, depends_on=depends_on,
        )
        record = asdict(t)
        if pos is not None:
            tiddlers[pos] = record
        else:
            tiddlers.append(record)
        _save_doc(doc["username"], doc)
        _cache_put(doc)
    return t


def update_tiddler(t: Tiddler, **changes) -> Tiddler:
    """Re-save an existing tiddler with only the named fields changed, keeping
    every other field as-is. Accepts any of: title, body, tags, due, repeat,
    completed, parent, depends_on. Prefer this over calling save_tiddler with
    every field re-passed, so a status/date tweak can't drop an untouched one."""
    return save_tiddler(
        title=changes.get("title", t.title),
        body=changes.get("body", t.body),
        tags=changes.get("tags", t.tags),
        slug=t.slug,
        due=changes.get("due", t.due),
        repeat=changes.get("repeat", t.repeat),
        completed=changes.get("completed", t.completed),
        parent=changes.get("parent", t.parent),
        depends_on=changes.get("depends_on", t.depends_on),
    )


def delete_tiddler(slug: str) -> None:
    with _write_lock:
        doc = _load_doc()
        kept = [td for td in doc["tiddlers"] if td.get("slug") != slug]
        if len(kept) != len(doc["tiddlers"]):
            doc["tiddlers"] = kept
            _save_doc(doc["username"], doc)
        _cache_put(doc)


def all_tags() -> dict[str, int]:
    """tag -> count, across all tiddlers."""
    counts: dict[str, int] = {}
    for t in list_tiddlers():
        for tag in t.tags:
            counts[tag] = counts.get(tag, 0) + 1
    return counts


# --- config (reserved for later; the slot exists in every document today) ---

def load_config() -> dict:
    return dict(_get_doc().get("config", {}))


def save_config(config: dict) -> None:
    with _write_lock:
        doc = _load_doc()
        doc["config"] = dict(config)
        _save_doc(doc["username"], doc)
        _cache_put(doc)
