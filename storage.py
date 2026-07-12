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
from datetime import datetime
from pathlib import Path
from dataclasses import dataclass, field

TIDDLER_DIR = Path(__file__).parent / "content" / "tiddlers"
TIDDLER_DIR.mkdir(parents=True, exist_ok=True)

FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?\n)---\s*\n(.*)$", re.DOTALL)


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
    front = yaml.safe_dump(meta, sort_keys=False).strip()
    return f"---\n{front}\n---\n{t.body.strip()}\n"


def list_tiddlers() -> list[Tiddler]:
    """Load every tiddler from disk. Fine for a personal wiki's scale;
    swap for a cached index first if this ever becomes a bottleneck."""
    tiddlers = []
    for path in sorted(TIDDLER_DIR.glob("*.md")):
        raw = path.read_text(encoding="utf-8")
        tiddlers.append(_parse(raw, path.stem))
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
    )
    _path(slug).write_text(_serialize(t), encoding="utf-8")
    return t


def delete_tiddler(slug: str) -> None:
    path = _path(slug)
    if path.exists():
        path.unlink()


def all_tags() -> dict[str, int]:
    """tag -> count, across all tiddlers."""
    counts: dict[str, int] = {}
    for t in list_tiddlers():
        for tag in t.tags:
            counts[tag] = counts.get(tag, 0) + 1
    return counts
