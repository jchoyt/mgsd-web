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

**Explicit-save model.** The process keeps each user's document in memory as the
authoritative working copy: every read and write operates on it directly, and
nothing touches disk until `flush()` is called (wired to the sidebar "Save"
button). This is deliberate — the app targets a cheap cloud document store where
writes cost money, so every change is batched into one explicit save. A per-user
dirty flag records whether the working copy has changes not yet on disk, so the
UI can warn before they're lost.

Writes are serialized with a lock; a flush is written atomically (temp file +
rename), since one file holds everything a user owns. No Flask/web dependency.
"""

import re
import copy
import json
import time
import shutil
import threading
import contextvars
from datetime import datetime
from pathlib import Path
from dataclasses import dataclass, field, asdict

DATA_DIR = Path(__file__).parent / "content"
DATA_DIR.mkdir(parents=True, exist_ok=True)

# Fallback user for a request/CLI/test with no one logged in. Multi-user selects
# the real user per request via the `_current_user` contextvar below.
DEFAULT_USER = "user"
SCHEMA_VERSION = 1

# Prefix marking an ephemeral demo account (see sweep_demo / app's /demo route).
DEMO_PREFIX = "demo-"

_write_lock = threading.Lock()

# The current user for this request, threaded down without churning the public
# API (no `username=` arg on every function). app.before_request sets it from the
# logged-in identity; CLI and tests get DEFAULT_USER. Resolved by `_resolve`.
_current_user: contextvars.ContextVar[str] = contextvars.ContextVar(
    "current_user", default=DEFAULT_USER
)


def set_current_user(username: str) -> None:
    """Select the user whose document the public API operates on for this request."""
    _current_user.set(username)


def current_user() -> str:
    return _current_user.get()


def _resolve(username: str | None) -> str:
    """A None username means 'whoever the contextvar names' (the request's user)."""
    return _current_user.get() if username is None else username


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
    starred: bool = False  # user flag to surface an Action/Project/Tickler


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
        starred=bool(d.get("starred", False)),
    )


# --- document backend: the only code that knows where the doc lives ---------

def _doc_path(username: str) -> Path:
    return DATA_DIR / f"{username}.json"


def _empty_doc(username: str) -> dict:
    return {"schema": SCHEMA_VERSION, "username": username, "config": {}, "tiddlers": [], "rev": 0}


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
    # Added for the client-side document API (GET/PUT /api/doc): a monotonic
    # counter the server increments on every accepted PUT, so a stale write
    # (a second tab, an expired session that reconnects) gets rejected
    # instead of silently clobbering newer data. Existing on-disk docs
    # predate this field, hence the default rather than a schema bump.
    doc.setdefault("rev", 0)
    return doc


def _save_doc(username: str, doc: dict) -> None:
    path = _doc_path(username)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=4, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)  # atomic rename: a crash mid-write can't corrupt the live file


# --- in-memory working copy -------------------------------------------------
# The process holds each user's document in memory and treats it as the single
# authoritative copy: reads and writes both operate on it in place. The doc is
# loaded from disk once, on first access; after that disk is untouched until
# flush() writes it back. `_dirty` names the users whose in-memory copy has
# changes not yet persisted.

_memory: dict[str, dict] = {}
_dirty: set[str] = set()


def _get_doc(username: str | None = None) -> dict:
    username = _resolve(username)
    doc = _memory.get(username)
    if doc is None:
        doc = _load_doc(username)
        _memory[username] = doc
    return doc


def is_dirty(username: str | None = None) -> bool:
    """True if the in-memory working copy has changes not yet written to disk."""
    return _resolve(username) in _dirty


def flush(username: str | None = None) -> bool:
    """Persist the in-memory working copy to disk. Returns True if a write
    happened, False if there was nothing unsaved. This is the *only* path that
    writes tiddler/config changes to disk — every mutation below just updates
    memory and marks the user dirty."""
    username = _resolve(username)
    with _write_lock:
        if username not in _dirty:
            return False
        _save_doc(username, _get_doc(username))
        _dirty.discard(username)
        return True


# --- tiddler API (unchanged surface for gtd.py / app.py / wikitext.py) -------

def list_tiddlers() -> list[Tiddler]:
    doc = _get_doc()
    return sorted((_tiddler_from_dict(td) for td in doc["tiddlers"]), key=lambda t: t.slug)


def load_tiddler(slug: str) -> Tiddler | None:
    doc = _get_doc()
    td = next((td for td in doc["tiddlers"] if td.get("slug") == slug), None)
    return _tiddler_from_dict(td) if td else None


def slug_for_title(title: str) -> str:
    """Resolve a tiddler title to its (stable) slug. Slugs are frozen at
    creation, so a renamed tiddler's slug no longer equals slugify(its title) —
    callers that need to *link* to a tiddler by title must go through here, not
    slugify. Falls back to slugify for a title with no matching tiddler, so a
    link to a not-yet-created page still points somewhere sensible."""
    doc = _get_doc()
    td = next((td for td in doc["tiddlers"] if td.get("title") == title), None)
    return td["slug"] if td else slugify(title)


def _rename_references(tiddlers: list[dict], old_title: str, new_title: str, skip_slug: str) -> None:
    """A tiddler was renamed old_title → new_title. Update every reference to it
    held by the OTHER tiddlers so relationships survive the rename: tag-based
    links (an action/tickler tagged with a project's or context's title) and the
    title-valued `parent` (sub-project) and `depends_on` (dependency) fields.
    Body [[wikilinks]] are left as-is. Purely a string swap — no GTD knowledge."""
    for td in tiddlers:
        if td.get("slug") == skip_slug:
            continue
        tags = td.get("tags")
        if tags and old_title in tags:
            renamed, seen = [], set()
            for tag in tags:
                tag = new_title if tag == old_title else tag
                if tag not in seen:  # drop a dup if new_title was already a tag
                    seen.add(tag)
                    renamed.append(tag)
            td["tags"] = renamed
        if td.get("parent") == old_title:
            td["parent"] = new_title
        if td.get("depends_on") == old_title:
            td["depends_on"] = new_title


def _remove_references(tiddlers: list[dict], title: str) -> None:
    """A tiddler titled `title` was deleted. Strip every now-dangling reference
    to it from the surviving tiddlers: drop it from `tags` (an action/tickler
    tagged with a deleted project's or context's title) and clear the
    title-valued `parent` (a sub-project's parent) and `depends_on` (an action's
    antecedent) fields. The counterpart to `_rename_references`."""
    for td in tiddlers:
        tags = td.get("tags")
        if tags and title in tags:
            td["tags"] = [tag for tag in tags if tag != title]
        if td.get("parent") == title:
            td["parent"] = ""
        if td.get("depends_on") == title:
            td["depends_on"] = ""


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
    starred: bool = False,
) -> Tiddler:
    """Create a new tiddler, or update an existing one if slug is given."""
    now = datetime.now().isoformat(timespec="seconds")
    with _write_lock:
        doc = _get_doc()  # the in-memory working copy is authoritative
        tiddlers = doc["tiddlers"]
        if slug:
            pos = next((i for i, td in enumerate(tiddlers) if td.get("slug") == slug), None)
            created = tiddlers[pos].get("created", now) if pos is not None else now
            if pos is not None:
                old_title = tiddlers[pos].get("title", "")
                if old_title and old_title != title:
                    _rename_references(tiddlers, old_title, title, slug)
        else:
            slug = slugify(title)
            pos = next((i for i, td in enumerate(tiddlers) if td.get("slug") == slug), None)
            created = now
        t = Tiddler(
            slug=slug, title=title, body=body, tags=list(tags),
            created=created, modified=now, due=due, repeat=repeat,
            completed=completed, parent=parent, depends_on=depends_on,
            starred=starred,
        )
        record = asdict(t)
        if pos is not None:
            tiddlers[pos] = record
        else:
            tiddlers.append(record)
        _dirty.add(doc["username"])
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
        starred=changes.get("starred", t.starred),
    )


def delete_tiddler(slug: str) -> None:
    with _write_lock:
        doc = _get_doc()
        gone = next((td for td in doc["tiddlers"] if td.get("slug") == slug), None)
        if gone is not None:
            doc["tiddlers"] = [td for td in doc["tiddlers"] if td.get("slug") != slug]
            _remove_references(doc["tiddlers"], gone.get("title", ""))
            _dirty.add(doc["username"])


def all_tags() -> dict[str, int]:
    """tag -> count, across all tiddlers."""
    counts: dict[str, int] = {}
    for t in list_tiddlers():
        for tag in t.tags:
            counts[tag] = counts.get(tag, 0) + 1
    return counts


class StaleWriteError(Exception):
    """Raised by put_doc_for_api when the client's rev doesn't match the
    server's current rev — a second tab, or a reconnect after an expired
    session, saved over the same document. Carries a deep copy of the
    server's current doc so the caller (the /api/doc route) can hand it back
    in a 409 body without a second read."""

    def __init__(self, server_doc: dict):
        super().__init__("stale write")
        self.server_doc = server_doc


def get_doc_for_api(username: str | None = None) -> dict:
    """A deep copy of the live in-memory document — includes edits from the
    legacy mutation routes not yet flushed to disk, same as export_doc().
    Backs GET /api/doc."""
    return copy.deepcopy(_get_doc(username))


def put_doc_for_api(client_rev: int, tiddlers: list[dict], config: dict,
                     username: str | None = None) -> dict:
    """Compare-and-swap the whole document for PUT /api/doc. If client_rev
    matches the server's current rev, replaces tiddlers/config, bumps rev,
    and flushes to disk immediately — a PUT *is* an explicit save, unlike
    every other mutation in this module. Each tiddler is round-tripped
    through Tiddler (via _tiddler_from_dict/asdict) so a malformed or
    hand-edited client payload can't corrupt the stored document with
    unknown fields or wrong types. Returns a deep copy of the new server doc.
    Raises StaleWriteError if client_rev is stale."""
    username = _resolve(username)
    with _write_lock:
        doc = _get_doc(username)
        if doc.get("rev", 0) != client_rev:
            raise StaleWriteError(copy.deepcopy(doc))
        doc["tiddlers"] = [asdict(_tiddler_from_dict(td)) for td in tiddlers]
        doc["config"] = config
        doc["rev"] = doc.get("rev", 0) + 1
        _dirty.discard(username)  # flushing unconditionally below
        _save_doc(username, doc)
        return copy.deepcopy(doc)


def export_doc(username: str | None = None) -> dict:
    """A deep copy of the user's whole document — the live in-memory working
    copy, so it includes not-yet-flushed edits. Deep-copied so a caller
    serializing it can't mutate the authoritative doc. Backs the account
    "download my data" export; it's the user's own tiddlers + config only
    (credentials live in accounts/users.json, never here)."""
    return copy.deepcopy(_get_doc(username))


# --- config (reserved for later; the slot exists in every document today) ---

def load_config() -> dict:
    return dict(_get_doc().get("config", {}))


def save_config(config: dict) -> None:
    with _write_lock:
        doc = _get_doc()
        doc["config"] = dict(config)
        _dirty.add(doc["username"])


# --- account/document lifecycle ---------------------------------------------
# Whole-document operations used by registration, account deletion, and the
# ephemeral demo. Each keeps the in-memory cache and disk in step, and goes
# through the same document backend as everything else.

def create_empty_doc(username: str) -> None:
    """Persist a fresh, empty document for a brand-new account so it exists on
    disk immediately (registration) rather than lazily on first flush."""
    with _write_lock:
        doc = _empty_doc(username)
        _memory[username] = doc
        _save_doc(username, doc)
        _dirty.discard(username)


def clone_doc(src: str, dst: str) -> None:
    """Copy the src user's document to a new dst user (e.g. demo-seed → a fresh
    demo-<token>). Loads src through the normal path so an in-memory-only src is
    honored, restamps the username, and persists dst so it's immediately live."""
    with _write_lock:
        src_doc = _memory.get(src) or _load_doc(src)
        doc = json.loads(json.dumps(src_doc))  # deep copy
        doc["username"] = dst
        _memory[dst] = doc
        _save_doc(dst, doc)
        _dirty.discard(dst)


def delete_user_doc(username: str) -> None:
    """Delete a user's document from disk and evict it from the caches. Used by
    account deletion and demo teardown."""
    with _write_lock:
        _memory.pop(username, None)
        _dirty.discard(username)
        path = _doc_path(username)
        path.unlink(missing_ok=True)


def doc_exists(username: str) -> bool:
    """Whether a user's document exists (loaded in memory or on disk). Used to
    validate an ephemeral demo session — a swept demo's doc is gone, so its
    login is no longer valid."""
    return username in _memory or _doc_path(username).exists()


def sweep_demo(idle_seconds: int = 7200, cap: int = 50) -> int:
    """Delete ephemeral demo documents (username starts with DEMO_PREFIX) that
    have been idle longer than idle_seconds, keyed on file mtime so an active
    demo isn't wiped mid-use. If more than `cap` demo docs are live, the oldest
    beyond the cap are swept regardless of age. Returns how many were removed.

    Standalone so it can be triggered opportunistically (on each /demo start) or
    from a cron/background thread. Also evicts any matching in-memory-only docs
    (created but never flushed) whose file is already gone."""
    now = time.time()
    docs = sorted(
        (p for p in DATA_DIR.glob(f"{DEMO_PREFIX}*.json")),
        key=lambda p: p.stat().st_mtime,
    )
    expired = [p for p in docs if now - p.stat().st_mtime > idle_seconds]
    if len(docs) > cap:  # oldest-first beyond the cap, even if not yet idle
        over = docs[: len(docs) - cap]
        expired = list({p for p in expired + over})
    for path in expired:
        username = path.stem
        delete_user_doc(username)
    return len(expired)
