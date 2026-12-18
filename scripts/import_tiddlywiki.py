#!/usr/bin/env python3
"""Preview a TiddlyWiki Classic mGSD import, then apply it with the server stopped.

Run from the repository root with `python -m scripts.import_tiddlywiki`.
Pass the source HTML, account name, and a private preview directory. Repeat
with --apply after checking candidate.json and report.json in that directory.
"""

import argparse
from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import datetime
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re

import storage


TASK_TYPES = ("Action", "Project", "Tickler", "Context", "Area")
ACTION_STATUSES = ("Done", "Next", "Waiting For", "Future")
PROJECT_STATUSES = ("Complete", "Active", "Someday/Maybe")
STATUSES = set(ACTION_STATUSES + PROJECT_STATUSES)
REPEATS = {"Once", "Daily", "Weekly", "Fortnightly", "Monthly", "Yearly"}
TAG_PATTERN = re.compile(r"""\[\[([\s\S]*?)\]\]|"((?:\\\"|[^"])+)"|'((?:\\'|[^'])+)'|\{\{([\s\S]*?)\}\}|([^"'\s]\S*)""")
WIKILINK_PATTERN = re.compile(r"\[\[(?:([^|\]]+)\|)?([^\]]+)\]\]")
BARE_URL = re.compile(r"(?<![\[<(\w])https?://[^\s<>\[\]()]+[^\s<>\[\]().,;:!?]")


@dataclass
class LegacyTiddler:
    attrs: dict
    body_parts: list[str] = field(default_factory=list)

    @property
    def title(self):
        return self.attrs["title"]

    @property
    def tags(self):
        tokens = TAG_PATTERN.findall(self.attrs.get("tags", ""))
        return list(dict.fromkeys(next(value for value in token if value) for token in tokens if any(token)))


class WikiStore(HTMLParser):
    def __init__(self):
        super().__init__()
        self.div_depth = 0
        self.in_pre = False
        self.current = None
        self.tiddlers = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div" and attrs.get("id") == "storeArea":
            self.div_depth = 1
        elif tag == "div" and self.div_depth:
            self.div_depth += 1
            if self.div_depth == 2 and attrs.get("title"):
                self.current = LegacyTiddler(attrs)
                self.tiddlers.append(self.current)
        elif tag == "pre" and self.current and self.div_depth == 2:
            self.in_pre = True

    def handle_endtag(self, tag):
        if tag == "pre":
            self.in_pre = False
        elif tag == "div" and self.div_depth:
            if self.div_depth == 2:
                self.current = None
            self.div_depth -= 1

    def handle_data(self, data):
        if self.in_pre:
            self.current.body_parts.append(data)


def legacy_timestamp(value):
    if not value:
        return ""
    if not re.fullmatch(r"[0-9]{12}", value):
        raise ValueError(f"Invalid TiddlyWiki timestamp: {value!r}")
    return datetime.strptime(value, "%Y%m%d%H%M").isoformat(timespec="seconds")


def markdown_body(body):
    # Classic pretty links support both URLs and tiddler titles.
    def pretty_link(match):
        label, target = match.groups()
        if target.startswith(("http://", "https://", "mailto:")):
            return f"[{label or target}](<{target}>)"
        return match[0]

    body = WIKILINK_PATTERN.sub(pretty_link, body)
    body = BARE_URL.sub(r"<\g<0>>", body)
    return re.sub(r"(?m)^(!{1,6})(?=\S| ) *", lambda match: "#" * len(match[1]) + " ", body)


def convert(source):
    parser = WikiStore()
    parser.feed(source.read_text(encoding="utf-8-sig"))
    parser.close()
    selected = []
    titles_by_type = {kind: set() for kind in TASK_TYPES}
    imported_titles = set()
    for record in parser.tiddlers:
        kinds = [kind for kind in TASK_TYPES if kind in record.tags]
        if not kinds or "systemConfig" in record.tags:
            continue
        if len(kinds) != 1 or record.title in imported_titles:
            raise ValueError(f"Ambiguous type or duplicate title: {record.title!r}")
        kind = kinds[0]
        selected.append((record, kind))
        titles_by_type[kind].add(record.title)
        imported_titles.add(record.title)
    if not selected:
        raise ValueError("No mGSD task records found in storeArea")

    report = {
        "source_tiddlers": len(parser.tiddlers),
        "counts": dict(Counter(kind for _, kind in selected)),
        "statuses": {},
        "ambiguous_relationships": [],
        "unresolved_wikilinks": [],
        "unmatched_tags": [],
        "without_completion_date": [],
        "legacy_dates": [],
    }
    all_titles = {record.title for record in parser.tiddlers}
    used_slugs = set()
    tiddlers = []
    for record, kind in selected:
        original = record.tags
        tags = original.copy()
        starred = kind in ("Action", "Project", "Tickler") and "Starred" in tags
        if starred:
            tags.remove("Starred")
        status = ""
        if kind in ("Action", "Project"):
            order = ACTION_STATUSES if kind == "Action" else PROJECT_STATUSES
            status = next((value for value in order if value in tags), "")
            tags = [tag for tag in tags if tag not in STATUSES]
            if status:
                tags.append(status)
        elif kind == "Tickler" and "Actioned" in tags:
            tags.remove("Actioned")
            status = "Done"
            if status not in tags:
                tags.append(status)

        known_type = {"Action": "Action", "Project": "Project"}.get(kind)
        references = [tag for tag in original if known_type and tag in titles_by_type[known_type]]
        relationship = references[0] if len(references) == 1 and references[0] != record.title else ""
        if relationship and relationship in tags:
            tags.remove(relationship)
        if references and not relationship:
            report["ambiguous_relationships"].append({"title": record.title, "references": references})

        base_slug = storage.slugify(record.title)
        slug = base_slug
        index = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{index}"
            index += 1
        used_slugs.add(slug)

        body = markdown_body("".join(record.body_parts))
        for _, target in WIKILINK_PATTERN.findall(body):
            if target not in imported_titles:
                report["unresolved_wikilinks"].append({"title": record.title, "target": target})
        date = legacy_timestamp(record.attrs.get("mgtd_date"))
        if date:
            report["legacy_dates"].append({"title": record.title, "mgtd_date": date})
            if kind != "Tickler":
                body = f"{body.rstrip()}\n\nLegacy mGSD date: {date}.".lstrip("\n")
        repeats = REPEATS.intersection(original) if kind == "Tickler" else set()
        if len(repeats) > 1:
            raise ValueError(f"Multiple tickler intervals: {record.title!r}")
        repeat = next(iter(repeats), "")
        if repeat:
            tags.remove(repeat)
        if status in ("Done", "Complete"):
            report["without_completion_date"].append(record.title)
        if kind in ("Action", "Project", "Tickler"):
            counts = report["statuses"].setdefault(kind, {})
            counts[status or "No status"] = counts.get(status or "No status", 0) + 1
        unmatched = [tag for tag in tags if tag not in all_titles and tag not in {*TASK_TYPES, *STATUSES}]
        if unmatched:
            report["unmatched_tags"].append({"title": record.title, "tags": unmatched})

        tiddlers.append(asdict(storage.Tiddler(
            slug=slug, title=record.title, body=body, tags=tags,
            created=legacy_timestamp(record.attrs.get("created")),
            modified=legacy_timestamp(record.attrs.get("modified")),
            due=date[:10] if kind == "Tickler" else "",
            repeat=repeat, starred=starred,
            parent=relationship if kind == "Project" else "",
            depends_on=relationship if kind == "Action" else "",
        )))
    return tiddlers, report


def write_private(path, contents):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as output:
        output.write(contents)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("username")
    parser.add_argument("preview_dir", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    target = storage._doc_path(args.username)
    if not target.is_file():
        parser.error("The target account document must already exist")
    original_bytes = target.read_bytes()
    original = json.loads(original_bytes)
    if (original.get("username") != args.username or original.get("schema") != storage.SCHEMA_VERSION
            or original.get("rev") != 0 or original.get("tiddlers") != []):
        parser.error("The target must be the named, empty account at revision 0")

    tiddlers, report = convert(args.source)
    candidate = {**original, "tiddlers": tiddlers, "rev": 1}
    candidate_path = args.preview_dir / "candidate.json"
    if args.apply:
        if json.loads(candidate_path.read_text(encoding="utf-8")) != candidate:
            parser.error("The conversion differs from the preview. Generate a fresh preview.")
        if report["ambiguous_relationships"]:
            parser.error("Resolve ambiguous relationships before applying")
        if target.read_bytes() != original_bytes:
            parser.error("The target account changed during conversion")
        write_private(args.preview_dir / "account-before-import.json", original_bytes)
        result = storage.put_doc_for_api(0, tiddlers, original["config"], username=args.username)
        if result != candidate or storage.get_doc_for_api(args.username) != candidate:
            raise RuntimeError("Saved document differs from the preview")
    else:
        args.preview_dir.mkdir(mode=0o700, exist_ok=True)
        for path, value in [(candidate_path, candidate), (args.preview_dir / "report.json", report)]:
            write_private(path, (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))

    print(json.dumps({"applied": args.apply, "counts": report["counts"], "statuses": report["statuses"]}, indent=2))


if __name__ == "__main__":
    main()
