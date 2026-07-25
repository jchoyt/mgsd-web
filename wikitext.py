"""
wikitext.py

Turns a tiddler's raw body into HTML, and builds the link/backlink index
that makes the wiki feel non-linear:

  1. Macro expansion   <<macroName arg1 arg2>>  ->  Python function call
  2. Wikilink resolution   [[Title]] or [[Label|Title]]  ->  <a href=...>
  3. Markdown -> HTML

Also exposes build_link_index(), which scans every tiddler once and
returns both the outbound links (title -> set of linked titles) and the
backlinks (title -> set of titles that link to it).
"""

import re
import nh3
from markdown_it import MarkdownIt

import storage

WIKILINK_RE = re.compile(r"\[\[(?:([^|\]]+)\|)?([^\]]+)\]\]")
MACRO_RE = re.compile(r"<<(\w+)([^>]*)>>")

# html:True so the <a> tags we inject for [[wikilinks]] render as real,
# clickable links (with html:False markdown-it escapes them to text). This also
# lets raw HTML in a body through, which is why every render() passes through
# nh3.clean() below before reaching the page — multi-user means bodies are
# untrusted input.
_md = MarkdownIt("commonmark", {"breaks": True, "html": True})

# Only our own wikilink <a> tags need a class; everything else uses nh3's
# built-in tag/attribute allowlist (strips script/style/event handlers/
# javascript: URLs, etc).
_SANITIZE_ALLOWED_CLASSES = {"a": {"wikilink", "wikilink-missing"}}


def _sanitize(html: str) -> str:
    return nh3.clean(html, allowed_classes=_SANITIZE_ALLOWED_CLASSES)

# --- Macro registry ---------------------------------------------------
# Add new macros here: name -> function(args: list[str]) -> str (wikitext,
# not HTML — macro output still goes through link resolution + markdown).

def _macro_list(args: list[str]) -> str:
    """<<list tag:"project">>  ->  bullet list of tiddlers with that tag."""
    tag = None
    for a in args:
        if a.startswith('tag:'):
            tag = a[4:].strip('"')
    tiddlers = storage.list_tiddlers()
    if tag:
        tiddlers = [t for t in tiddlers if tag in t.tags]
    if not tiddlers:
        return "*(no tiddlers found)*"
    return "\n".join(f"- [[{t.title}]]" for t in tiddlers)


def _macro_today(args: list[str]) -> str:
    from datetime import date
    return date.today().isoformat()


def _macro_count(args: list[str]) -> str:
    """<<count tag:"project">>  ->  number of tiddlers with that tag."""
    tag = None
    for a in args:
        if a.startswith('tag:'):
            tag = a[4:].strip('"')
    tiddlers = storage.list_tiddlers()
    if tag:
        tiddlers = [t for t in tiddlers if tag in t.tags]
    return str(len(tiddlers))


MACROS = {
    "list": _macro_list,
    "today": _macro_today,
    "count": _macro_count,
}


def _expand_macros(text: str) -> str:
    def replace(match: re.Match) -> str:
        name = match.group(1)
        raw_args = match.group(2).strip()
        args = raw_args.split() if raw_args else []
        fn = MACROS.get(name)
        if not fn:
            return f"*(unknown macro: {name})*"
        return fn(args)

    # Macros can themselves emit wikitext (e.g. a <<list>> emits [[links]]),
    # so expand until stable rather than doing a single pass.
    for _ in range(5):
        new_text = MACRO_RE.sub(replace, text)
        if new_text == text:
            break
        text = new_text
    return text


def _resolve_links(text: str, existing_titles: set[str]) -> str:
    def replace(match: re.Match) -> str:
        label = match.group(1)
        title = match.group(2)
        display = label or title
        slug = storage.slugify(title)
        css_class = "wikilink" if title in existing_titles else "wikilink wikilink-missing"
        return f'[{display}](/tiddler/{slug} "{title}"){{: .{css_class.replace(" ", ".")} }}'

    # Markdown-it doesn't support the {: .class} attr syntax by default,
    # so we resolve straight to an HTML <a> instead and mark it "raw".
    def replace_html(match: re.Match) -> str:
        label = match.group(1)
        title = match.group(2)
        display = label or title
        slug = storage.slugify(title)
        cls = "wikilink" if title in existing_titles else "wikilink wikilink-missing"
        return f'<a class="{cls}" href="/tiddler/{slug}">{display}</a>'

    return WIKILINK_RE.sub(replace_html, text)


def extract_links(text: str) -> set[str]:
    """Just the linked titles, no rendering — used to build the index."""
    return {m.group(2) for m in WIKILINK_RE.finditer(text)}


def render(text: str) -> str:
    """Full pipeline: macros -> wikilinks -> markdown -> HTML."""
    existing_titles = {t.title for t in storage.list_tiddlers()}
    expanded = _expand_macros(text)
    with_links = _resolve_links(expanded, existing_titles)
    return _sanitize(_md.render(with_links))


def build_link_index() -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    """Returns (outbound, backlinks), both title -> set of titles.

    Runs macro expansion too, so a title that only appears via <<list>>
    still counts as a real outbound link.
    """
    tiddlers = storage.list_tiddlers()
    outbound: dict[str, set[str]] = {}
    backlinks: dict[str, set[str]] = {t.title: set() for t in tiddlers}

    for t in tiddlers:
        expanded = _expand_macros(t.body)
        links = extract_links(expanded)
        outbound[t.title] = links
        for linked_title in links:
            backlinks.setdefault(linked_title, set()).add(t.title)

    return outbound, backlinks
