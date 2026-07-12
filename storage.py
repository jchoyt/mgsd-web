"""
storage.py

Flat-file tiddler storage. Each tiddler is a single markdown file with a
YAML frontmatter block, living under content/tiddlers/<slug>.md:

    ---
    title: My Note
    tags: [project, idea]
    created: 2026-07-11T10:00:00
    modified: 2026-07-11T10:00:00
    ---
    Body text here, with [[Wikilinks]] and <<macros>>.

This module has no Flask/web dependency on purpose — it's plain Python so
it can be reused, tested, or swapped for a different frontend later.
"""

import re
import yaml
import contextvars
from datetime import datetime
from pathlib import Path
from dataclasses import dataclass, field

TIDDLER_DIR = Path(__file__).parent / "content" / "tiddlers"
TIDDLER_DIR.mkdir(parents=True, exist_ok=True)

FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?\n)---\s*\n(.*)$", re.DOTALL)

# Optional per-request cache. A single page render calls list_tiddlers() many
# times (tag cloud + several GTD queries), each re-reading every file. When a
# caller opens a cache (see app.py's request hooks) those reads collapse to one;
# any write invalidates it. Implemented with contextvars so storage stays free
# of any web-framework dependency and so concurrent requests don't share state.
_cache: contextvars.ContextVar = contextvars.ContextVar("tiddler_cache", default=None)


def open_cache() -> None:
    """Begin caching list_tiddlers() for the current context (e.g. one request)."""
    _cache.set({})


def close_cache() -> None:
    """Stop caching and drop anything held."""
    _cache.set(None)


def _invalidate_cache() -> None:
    box = _cache.get()
    if box is not None:
        box.clear()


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


def _path(slug: str) -> Path:
    return TIDDLER_DIR / f"{slug}.md"


def _parse(raw: str, slug: str) -> Tiddler:
    match = FRONTMATTER_RE.match(raw)
    if not match:
        # No frontmatter found — treat the whole file as body, title from slug.
        return Tiddler(slug=slug, title=slug, body=raw.strip())

    meta_raw, body = match.groups()
    meta = yaml.safe_load(meta_raw) or {}
    return Tiddler(
        slug=slug,
        title=meta.get("title", slug),
        body=body.strip(),
        tags=meta.get("tags", []) or [],
        created=str(meta.get("created", "")),
        modified=str(meta.get("modified", "")),
        due=str(meta.get("due", "") or ""),
        repeat=str(meta.get("repeat", "") or ""),
        completed=str(meta.get("completed", "") or ""),
        parent=str(meta.get("parent", "") or ""),
        depends_on=str(meta.get("depends_on", "") or ""),
    )


def _serialize(t: Tiddler) -> str:
    meta = {
        "title": t.title,
        "tags": t.tags,
        "created": t.created,
        "modified": t.modified,
    }
    if t.due:
        meta["due"] = t.due
    if t.repeat:
        meta["repeat"] = t.repeat
    if t.completed:
        meta["completed"] = t.completed
    if t.parent:
        meta["parent"] = t.parent
    if t.depends_on:
        meta["depends_on"] = t.depends_on
    front = yaml.safe_dump(meta, sort_keys=False).strip()
    return f"---\n{front}\n---\n{t.body.strip()}\n"


def list_tiddlers() -> list[Tiddler]:
    """Load every tiddler from disk, or from the per-request cache if one is
    open. Fine for a personal wiki's scale; swap for a persistent index first
    if this ever becomes a bottleneck."""
    box = _cache.get()
    if box is not None and "all" in box:
        return box["all"]
    tiddlers = []
    for path in sorted(TIDDLER_DIR.glob("*.md")):
        raw = path.read_text(encoding="utf-8")
        tiddlers.append(_parse(raw, path.stem))
    if box is not None:
        box["all"] = tiddlers
    return tiddlers


def load_tiddler(slug: str) -> Tiddler | None:
    path = _path(slug)
    if not path.exists():
        return None
    return _parse(path.read_text(encoding="utf-8"), slug)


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

    if slug:
        existing = load_tiddler(slug)
        created = existing.created if existing else now
    else:
        slug = slugify(title)
        created = now

    t = Tiddler(
        slug=slug, title=title, body=body, tags=tags,
        created=created, modified=now, due=due, repeat=repeat, completed=completed,
        parent=parent, depends_on=depends_on,
    )
    _path(slug).write_text(_serialize(t), encoding="utf-8")
    _invalidate_cache()
    return t


def update_tiddler(t: Tiddler, **changes) -> Tiddler:
    """Re-save an existing tiddler with only the named fields changed, keeping
    every other field as-is. Accepts any of: title, body, tags, due, repeat,
    completed. Prefer this over calling save_tiddler with every field re-passed,
    so a status/date tweak can't accidentally drop an untouched field."""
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
    path = _path(slug)
    if path.exists():
        path.unlink()
    _invalidate_cache()


def all_tags() -> dict[str, int]:
    """tag -> count, across all tiddlers."""
    counts: dict[str, int] = {}
    for t in list_tiddlers():
        for tag in t.tags:
            counts[tag] = counts.get(tag, 0) + 1
    return counts
