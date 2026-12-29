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
      "tiddlers": [ {"slug": ..., "title": ..., "body": ..., ...}, ... ],
      "rev": 0
    }

Persistence is split into two layers so the storage medium can change without
touching anything above this module:

  - the *document backend* (_load_doc / _save_doc) is the only code that knows
    the document lives in a JSON file. Swapping it for a document store later
    (Mongo/Dynamo/Firestore, keyed by username) is the whole migration.
  - everything else operates on a document dict read fresh from that backend.

**The client owns the document; the server is stateless per request.** All
GTD logic (creating/editing/deleting tiddlers, the rename/delete reference
cascades, tag/status rules) lives in the browser now (static/js/doc.js,
gtd.js) — this module only validates and persists whatever whole document the
client PUTs. There is deliberately no in-memory working copy or dirty
tracking here anymore: every read loads straight from disk and every write
(put_doc_for_api) saves straight to disk, atomically, under `_write_lock`.

Nothing is cached in a worker's memory, but that does *not* mean the app can
be run with more than one worker as-is: `_write_lock` is a threading.Lock, so
put_doc_for_api's rev compare-and-swap is only atomic within a single
process. Across processes two saves for the same user can both read the same
rev, both pass the check, and both write, silently losing one. The deployment
therefore pins gunicorn to `-w 1` (see deploy/mgsd-web.service); lifting that
needs an fcntl.flock on a sidecar lockfile around load-compare-save.
"""

import copy
import json
import os
import re
import time
import threading
import contextvars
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
DEMO_SEED_USER = "demo-seed"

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
    inactive: dict = field(default_factory=dict)  # relationship tags and status of previous types


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug or "untitled"


def _inactive_metadata(value) -> dict:
    if not isinstance(value, dict) or not value:
        return {}

    def string_tags(tags):
        return [tag for tag in tags if isinstance(tag, str)] if isinstance(tags, list) else []

    statuses = value.get("statuses")
    saved_statuses = {}
    if isinstance(statuses, dict):
        for kind in ("Action", "Project", "Tickler"):
            status = statuses.get(kind)
            if isinstance(status, dict):
                completed = status.get("completed")
                saved_statuses[kind] = {
                    "tags": string_tags(status.get("tags")),
                    "completed": completed if isinstance(completed, str) else "",
                }
    return {"tags": string_tags(value.get("tags")), "statuses": saved_statuses}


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
        inactive=_inactive_metadata(d.get("inactive")),
    )


# --- document backend: the only code that knows where the doc lives ---------

_SAFE_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def _doc_path(username: str) -> Path:
    if not isinstance(username, str) or not _SAFE_USERNAME_RE.match(username):
        raise ValueError(f"invalid username for storage path: {username!r}")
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
    # A monotonic counter the server increments on every accepted PUT, so a
    # stale write (a second tab, an expired session that reconnects) gets
    # rejected instead of silently clobbering newer data. Existing on-disk
    # docs predate this field, hence the default rather than a schema bump.
    doc.setdefault("rev", 0)
    return doc


def write_json_atomic_private(path: Path, data: dict) -> None:
    """Atomically write compact JSON with 0600 permissions so credentials and
    user documents are never world-readable, regardless of the process umask."""
    tmp = path.with_name(path.name + ".tmp")
    payload = (json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), 0o600)
            f.write(payload)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    tmp.replace(path)  # atomic rename: a crash mid-write can't corrupt the live file


def _save_doc(username: str, doc: dict) -> None:
    write_json_atomic_private(_doc_path(username), doc)


# --- the client-side document API: GET/PUT /api/doc -------------------------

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
    """The user's document, read fresh from disk. Backs GET /api/doc."""
    return _load_doc(_resolve(username))


def put_doc_for_api(client_rev: int, tiddlers: list[dict], config: dict,
                     username: str | None = None) -> dict:
    """Compare-and-swap the whole document for PUT /api/doc. If client_rev
    matches the server's current rev, replaces tiddlers/config, bumps rev,
    and saves to disk immediately — this is the only write path there is now.
    Each tiddler is round-tripped through Tiddler (via _tiddler_from_dict) so
    a malformed or hand-edited client payload can't corrupt the stored
    document with unknown fields or wrong types. Returns the new doc.
    Raises StaleWriteError if client_rev is stale."""
    username = _resolve(username)
    with _write_lock:
        doc = _load_doc(username)
        if doc.get("rev", 0) != client_rev:
            raise StaleWriteError(copy.deepcopy(doc))
        doc["tiddlers"] = [asdict(_tiddler_from_dict(td)) for td in tiddlers]
        doc["config"] = config
        doc["rev"] = doc.get("rev", 0) + 1
        _save_doc(username, doc)
        return doc


def load_config(username: str | None = None) -> dict:
    """The user's `config` section, read fresh from disk (e.g. for the
    server-rendered <html data-theme> — see app.py's inject_palette)."""
    return dict(_load_doc(_resolve(username)).get("config", {}))


# --- account/document lifecycle ---------------------------------------------
# Whole-document operations used by registration, account deletion, and the
# ephemeral demo. Each goes through the same document backend as everything
# else; none of them need the current-user contextvar since they always take
# an explicit username.

def create_empty_doc(username: str) -> None:
    """Persist a fresh, empty document for a brand-new account so it exists on
    disk immediately (registration) rather than waiting for a first save."""
    with _write_lock:
        _save_doc(username, _empty_doc(username))


def clone_doc(src: str, dst: str) -> None:
    """Copy the src user's document to a new dst user (e.g. demo-seed → a
    fresh demo-<token>), restamping the username."""
    with _write_lock:
        doc = _load_doc(src)
        doc = json.loads(json.dumps(doc))  # deep copy
        doc["username"] = dst
        _save_doc(dst, doc)


def delete_user_doc(username: str) -> None:
    """Delete a user's document from disk. Used by account deletion and demo
    teardown."""
    with _write_lock:
        _doc_path(username).unlink(missing_ok=True)


def doc_exists(username: str) -> bool:
    """Whether a user's document exists on disk. Used to validate an
    ephemeral demo session — a swept demo's doc is gone, so its login is no
    longer valid."""
    return _doc_path(username).exists()


def touch_doc(username: str, min_interval: float = 0.0) -> bool:
    """Bump a doc file's mtime without rewriting its content. Demo users
    autosave on a debounce (see static/app.js), so an active demo that's
    only reading — not mutating — for a while would otherwise look idle to
    sweep_demo below and get swept mid-session; called from app.py's
    before_request to decouple liveness from writes.

    When `min_interval > 0`, skips the utime syscall if the file's mtime is
    already newer than `now - min_interval`. Returns True if touched."""
    path = _doc_path(username)
    try:
        st = path.stat()
    except FileNotFoundError:
        return False
    if min_interval > 0 and (time.time() - st.st_mtime) < min_interval:
        return False
    try:
        os.utime(path, None)
    except FileNotFoundError:
        return False
    return True


def sweep_demo(idle_seconds: int = 7200, cap: int = 50) -> int:
    """Delete ephemeral demo documents (username starts with DEMO_PREFIX,
    excluding DEMO_SEED_USER) that have been idle longer than idle_seconds,
    keyed on file mtime so an active demo isn't wiped mid-use. If more than
    `cap` demo docs are live, the oldest beyond the cap are swept regardless
    of age. Returns how many were removed.

    Standalone so it can be triggered opportunistically (on each /demo start) or
    from a cron/background thread."""
    now = time.time()
    entries: list[tuple[float, Path]] = []
    for p in DATA_DIR.glob(f"{DEMO_PREFIX}*.json"):
        if p.stem == DEMO_SEED_USER:
            continue
        try:
            mtime = p.stat().st_mtime
        except FileNotFoundError:
            continue
        entries.append((mtime, p))
    entries.sort(key=lambda item: item[0])
    expired = [p for mtime, p in entries if now - mtime > idle_seconds]
    if len(entries) > cap:  # oldest-first beyond the cap, even if not yet idle
        over = [p for _, p in entries[: len(entries) - cap]]
        expired = list({p for p in expired + over})
    for path in expired:
        username = path.stem
        delete_user_doc(username)
    return len(expired)
