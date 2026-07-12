"""
One-off migration: fold the old per-file tiddlers (content/tiddlers/*.md, YAML
frontmatter + markdown body) into a single content/user.json document, then
remove the old files and directory.

Run once:  python migrate_to_json.py
Safe to delete this script afterward; storage.py no longer knows the old format.
"""

import re
import json
import yaml
from pathlib import Path

ROOT = Path(__file__).parent
OLD_DIR = ROOT / "content" / "tiddlers"
NEW_FILE = ROOT / "content" / "user.json"
FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?\n)---\s*\n(.*)$", re.DOTALL)


def parse(raw: str, slug: str) -> dict:
    match = FRONTMATTER_RE.match(raw)
    if not match:
        meta, body = {}, raw.strip()
    else:
        meta_raw, body = match.groups()
        meta = yaml.safe_load(meta_raw) or {}
        body = body.strip()
    return {
        "slug": slug,
        "title": meta.get("title", slug),
        "body": body,
        "tags": meta.get("tags", []) or [],
        "created": str(meta.get("created", "")),
        "modified": str(meta.get("modified", "")),
        "due": str(meta.get("due", "") or ""),
        "repeat": str(meta.get("repeat", "") or ""),
        "completed": str(meta.get("completed", "") or ""),
        "parent": str(meta.get("parent", "") or ""),
        "depends_on": str(meta.get("depends_on", "") or ""),
    }


def main() -> None:
    if NEW_FILE.exists():
        print(f"{NEW_FILE} already exists; aborting so nothing is overwritten.")
        return
    if not OLD_DIR.exists():
        print(f"{OLD_DIR} not found; nothing to migrate.")
        return

    paths = sorted(OLD_DIR.glob("*.md"))
    tiddlers = [parse(p.read_text(encoding="utf-8"), p.stem) for p in paths]
    doc = {"schema": 1, "username": "user", "config": {}, "tiddlers": tiddlers}
    NEW_FILE.write_text(json.dumps(doc, indent=4, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(tiddlers)} tiddlers to {NEW_FILE}")

    for p in paths:
        p.unlink()
    try:
        OLD_DIR.rmdir()
        print(f"Removed {OLD_DIR}")
    except OSError:
        print(f"Left {OLD_DIR} in place (not empty)")


if __name__ == "__main__":
    main()
