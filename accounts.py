"""
accounts.py

User registry and password handling — the auth counterpart to storage.py.

Kept separate from storage on purpose: storage.py stays free of any web/security
dependency, while this module owns werkzeug password hashing and the credential
registry. Auth data can't live inside a user's content document either, because a
login has to be looked up *before* we know which content document to load.

All accounts live in one JSON file next to the content docs:

    content/users.json

    {
      "schema": 1,
      "users": {
        "<username>": {
          "password_hash": "...",
          "display_name": "...",
          "role": "admin" | "member",
          "created": "<iso>"
        },
        ...
      }
    }

Ephemeral demo users are NOT in here — they're recognized by the
`storage.DEMO_PREFIX` on their username and have no password (see the /demo route).
Like storage's document backend, `_load`/`_save` are the only file-aware code, so
this swaps for a real user store later without touching callers.
"""

import re
import json
import secrets
import threading
from datetime import datetime

from werkzeug.security import generate_password_hash, check_password_hash

import storage

SCHEMA_VERSION = 1

# Usernames that can never be registered: role/system names plus the demo prefix
# (handled separately). Kept lowercase; validation lower-cases before comparing.
RESERVED_USERNAMES = {"admin", "demo", "demo-seed", "user", "claude-test", "me", "root"}

_USERNAME_RE = re.compile(r"^[a-z][a-z0-9_-]{2,31}$")  # start with a letter, 3-32 chars
_write_lock = threading.Lock()


def _users_path():
    # Resolved at call time (not import) so tests' monkeypatch of DATA_DIR applies.
    return storage.DATA_DIR / "users.json"


def _load() -> dict:
    path = _users_path()
    if not path.exists():
        return {"schema": SCHEMA_VERSION, "users": {}}
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc.setdefault("schema", SCHEMA_VERSION)
    doc.setdefault("users", {})
    return doc


def _save(doc: dict) -> None:
    path = _users_path()
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=4, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)  # atomic


# --- validation ------------------------------------------------------------

def is_reserved(username: str) -> bool:
    u = (username or "").lower()
    return u in RESERVED_USERNAMES or u.startswith(storage.DEMO_PREFIX)


def username_taken(username: str) -> bool:
    return (username or "").lower() in _load()["users"]


def validate_username(username: str) -> str | None:
    """Return an error message if the username is unusable, else None."""
    username = (username or "").strip().lower()
    if not _USERNAME_RE.match(username):
        return "Username must be 3–32 chars, start with a letter, and use only letters, digits, - or _."
    if is_reserved(username):
        return "That username is reserved."
    if username_taken(username):
        return "That username is already taken."
    return None


# --- registry CRUD ---------------------------------------------------------

def create_user(username: str, password: str, display_name: str = "", role: str = "member") -> dict:
    """Create an account. Assumes the username is already validated by the caller
    for user-facing flows; still refuses to clobber an existing one."""
    username = username.strip().lower()
    with _write_lock:
        doc = _load()
        if username in doc["users"]:
            raise ValueError("username already exists")
        record = {
            "password_hash": generate_password_hash(password),
            "display_name": display_name or username,
            "role": role,
            "created": datetime.now().isoformat(timespec="seconds"),
            "session_token": secrets.token_hex(16),
        }
        doc["users"][username] = record
        _save(doc)
        return {"username": username, **record}


def get_user(username: str) -> dict | None:
    rec = _load()["users"].get((username or "").lower())
    return {"username": username.lower(), **rec} if rec else None


def verify_password(username: str, password: str) -> bool:
    rec = _load()["users"].get((username or "").lower())
    return bool(rec) and check_password_hash(rec["password_hash"], password)


def set_password(username: str, password: str) -> None:
    with _write_lock:
        doc = _load()
        rec = doc["users"].get(username.lower())
        if rec:
            rec["password_hash"] = generate_password_hash(password)
            rec["session_token"] = secrets.token_hex(16)
            _save(doc)


def set_role(username: str, role: str) -> None:
    with _write_lock:
        doc = _load()
        rec = doc["users"].get(username.lower())
        if rec:
            rec["role"] = role
            _save(doc)


def delete_user(username: str) -> bool:
    with _write_lock:
        doc = _load()
        if username.lower() in doc["users"]:
            del doc["users"][username.lower()]
            _save(doc)
            return True
        return False


def list_users() -> list[dict]:
    return [{"username": u, **rec} for u, rec in sorted(_load()["users"].items())]


def count_admins() -> int:
    return sum(1 for rec in _load()["users"].values() if rec.get("role") == "admin")
