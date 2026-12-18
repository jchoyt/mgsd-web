// wikitext.js — port of wikitext.py: turns a tiddler's raw body into HTML,
// and builds the link/backlink index that makes the wiki feel non-linear.
//
//   1. Macro expansion      <<macroName arg1 arg2>>  ->  wikitext
//   2. Wikilink resolution  [[Title]] or [[Label|Title]]  ->  <a href=...>
//   3. Markdown -> HTML
//   4. Sanitize
//
// Pipeline order is fixed and matches wikitext.py exactly: macros expand
// first (so a macro emitting [[links]] gets them resolved too), then
// wikilinks resolve into raw <a> HTML, then the whole thing — including
// those literal <a> tags — goes through markdown-it (html:true lets them
// survive), then the result is sanitized last.
//
// Depends on window.markdownit and window.DOMPurify (vendored UMD builds —
// see static/vendor/VENDOR.md) and doc.js's slugForTitle. Every function
// takes the tiddler array as a parameter rather than reaching into a store.

import { slugForTitle } from "./doc.js";

const WIKILINK_RE = /\[\[(?:([^|\]]+)\|)?([^\]]+)\]\]/g;
const MACRO_RE = /<<(\w+)([^>]*)>>/g;

let _md = null;
function md() {
  // html:true so the <a> tags injected for [[wikilinks]] render as real,
  // clickable links (with html:false markdown-it escapes them to text).
  // This also lets raw HTML in a body through, which is why sanitize()
  // below runs on every render() — bodies are untrusted, multi-user input.
  if (!_md) _md = window.markdownit("commonmark", { breaks: true, html: true });
  return _md;
}

// --- Macro registry ---------------------------------------------------
// Add new macros here: name -> function(args: string[], tiddlers) -> string
// (wikitext, not HTML — macro output still goes through link resolution +
// markdown).

function stripQuotes(s) {
  return s.replace(/^"+|"+$/g, "");
}

function tagArg(args) {
  let tag = null;
  for (const a of args) if (a.startsWith("tag:")) tag = stripQuotes(a.slice(4));
  return tag;
}

// <<list tag:"project">>  ->  bullet list of tiddlers with that tag.
function macroList(args, tiddlers) {
  const tag = tagArg(args);
  const items = tag ? tiddlers.filter((t) => t.tags.includes(tag)) : tiddlers;
  if (!items.length) return "*(no tiddlers found)*";
  return items.map((t) => `- [[${t.title}]]`).join("\n");
}

function macroToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// <<count tag:"project">>  ->  number of tiddlers with that tag.
function macroCount(args, tiddlers) {
  const tag = tagArg(args);
  const items = tag ? tiddlers.filter((t) => t.tags.includes(tag)) : tiddlers;
  return String(items.length);
}

const MACROS = {
  list: macroList,
  today: macroToday,
  count: macroCount,
};

function expandMacros(text, tiddlers) {
  const replace = (match, name, rawArgsStr) => {
    const rawArgs = rawArgsStr.trim();
    // Naive whitespace split, same as the Python original — this means a
    // quoted value containing a space (tag:"Some Project") splits wrong.
    // That's a pre-existing limitation, reproduced deliberately rather than
    // silently fixed: a "smarter" JS tokenizer here would just be a
    // different, undocumented behavior change.
    const args = rawArgs ? rawArgs.split(/\s+/) : [];
    const fn = MACROS[name];
    if (!fn) return `*(unknown macro: ${name})*`;
    return fn(args, tiddlers);
  };

  // Macros can themselves emit wikitext (e.g. a <<list>> emits [[links]]),
  // so expand until stable rather than doing a single pass — capped at 5
  // passes and MAX_EXPANDED_CHARS to guard against recursive amplification.
  const MAX_EXPANDED_CHARS = 50_000;
  for (let i = 0; i < 5; i++) {
    if (text.length >= MAX_EXPANDED_CHARS) break;
    let budget = MAX_EXPANDED_CHARS - text.length;
    const next = text.replace(MACRO_RE, (match, name, rawArgsStr) => {
      if (budget <= 0) return match;
      const out = replace(match, name, rawArgsStr);
      budget -= Math.max(0, out.length - match.length);
      return out;
    });
    if (next === text) break;
    text = next.length > MAX_EXPANDED_CHARS ? next.slice(0, MAX_EXPANDED_CHARS) : next;
  }
  return text;
}

function resolveLinks(text, existingTitles, tiddlers) {
  return text.replace(WIKILINK_RE, (match, label, title) => {
    const display = label || title;
    // slugForTitle, not slugify: a renamed tiddler's slug is frozen at
    // creation and no longer equals slugify(its current title).
    const slug = slugForTitle(tiddlers, title);
    const cls = existingTitles.has(title) ? "wikilink" : "wikilink wikilink-missing";
    return `<a class="${cls}" href="/tiddler/${slug}">${display}</a>`;
  });
}

// Just the linked titles, no rendering — used to build the index.
export function extractLinks(text) {
  const links = new Set();
  for (const m of text.matchAll(WIKILINK_RE)) links.add(m[2]);
  return links;
}

// --- sanitization --------------------------------------------------------
// DOMPurify's defaults are considerably more permissive than nh3/ammonia's
// (permits class, id, style, forms, SVG, MathML). This config mirrors nh3's
// *actual* defaults, read directly off the pinned nh3 version this project
// used (venv/bin/python -c "import nh3; print(nh3.ALLOWED_TAGS)" etc.) rather
// than assumed — nh3.ALLOWED_ATTRIBUTES turned out to be a sparse per-tag
// map plus two tags allowed everywhere (title, lang), which DOMPurify has no
// single option for, hence the uponSanitizeAttribute hook below.

const NH3_TAGS = [
  "a", "abbr", "acronym", "area", "article", "aside", "b", "bdi", "bdo", "blockquote",
  "br", "caption", "center", "cite", "code", "col", "colgroup", "data", "dd", "del",
  "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "footer",
  "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "i", "img", "ins",
  "kbd", "li", "map", "mark", "nav", "ol", "p", "pre", "q", "rp", "rt", "rtc", "ruby",
  "s", "samp", "small", "span", "strike", "strong", "sub", "summary", "sup", "table",
  "tbody", "td", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "wbr",
];

// Attributes allowed on every tag (nh3: title, lang — notably NOT id/class/
// style/dir globally; dir is tag-specific, e.g. bdo below).
const NH3_GLOBAL_ATTRS = ["title", "lang"];

// Attributes allowed only on specific tags, beyond the global set.
const NH3_TAG_ATTRS = {
  a: ["href", "hreflang"],
  bdo: ["dir"],
  blockquote: ["cite"],
  col: ["align", "char", "charoff", "span"],
  colgroup: ["align", "char", "charoff", "span"],
  del: ["cite", "datetime"],
  hr: ["align", "size", "width"],
  img: ["align", "alt", "height", "src", "width"],
  ins: ["cite", "datetime"],
  ol: ["start"],
  q: ["cite"],
  table: ["align", "char", "charoff", "summary"],
  tbody: ["align", "char", "charoff"],
  td: ["align", "char", "charoff", "colspan", "headers", "rowspan"],
  tfoot: ["align", "char", "charoff"],
  th: ["align", "char", "charoff", "colspan", "headers", "rowspan", "scope"],
  thead: ["align", "char", "charoff"],
  tr: ["align", "char", "charoff"],
};

const NH3_URL_SCHEMES = [
  "bitcoin", "ftp", "ftps", "geo", "http", "https", "im", "irc", "ircs", "magnet",
  "mailto", "mms", "mx", "news", "nntp", "openpgp4fpr", "sip", "sms", "smsto", "ssh",
  "tel", "url", "webcal", "wtai", "xmpp",
];

// Only our own wikilink <a> tags need a class; nh3 strips class everywhere
// else by default (no global class allowance), enforced via allowed_classes.
const ALLOWED_CLASSES = { a: new Set(["wikilink", "wikilink-missing"]) };

const ALL_ATTR_NAMES = [...new Set([...NH3_GLOBAL_ATTRS, ...Object.values(NH3_TAG_ATTRS).flat(), "class"])];

// Shaped like DOMPurify's own default ALLOWED_URI_REGEXP, with nh3's scheme
// list substituted in: matches a scheme from the allowlist, OR a relative
// URL (starts with a non-letter), OR scheme-looking text with no trailing
// colon. Rejects javascript:, data:, vbscript:, etc.
const ALLOWED_URI_REGEXP = new RegExp(
  `^(?:(?:${NH3_URL_SCHEMES.join("|")}):|[^a-z]|[a-z+.\\-]+(?:[^a-z+.\\-:]|$))`,
  "i"
);

let _hooksInstalled = false;
function installSanitizeHooks(DOMPurify) {
  if (_hooksInstalled) return;
  _hooksInstalled = true;

  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
    const tag = node.nodeName.toLowerCase();
    const name = data.attrName;

    if (name === "class") {
      const allowed = ALLOWED_CLASSES[tag];
      const kept = allowed ? (data.attrValue || "").split(/\s+/).filter((c) => allowed.has(c)) : [];
      if (!kept.length) { data.keepAttr = false; return; }
      data.attrValue = kept.join(" ");
      return;
    }

    if (NH3_GLOBAL_ATTRS.includes(name)) return; // title/lang allowed everywhere

    const tagAttrs = NH3_TAG_ATTRS[tag];
    if (!tagAttrs || !tagAttrs.includes(name)) data.keepAttr = false;
  });

  // nh3 auto-injects rel="noopener noreferrer" on every <a>; DOMPurify does not.
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.nodeName.toLowerCase() === "a" && node.hasAttribute("href")) {
      node.setAttribute("rel", "noopener noreferrer");
    }
  });
}

function sanitize(html) {
  const DOMPurify = window.DOMPurify;
  installSanitizeHooks(DOMPurify);
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: NH3_TAGS,
    ALLOWED_ATTR: ALL_ATTR_NAMES,
    ALLOWED_URI_REGEXP,
  });
}

// --- full pipeline ---------------------------------------------------

// Memoize the title Set per tiddlers array reference (O(1) per snapshot).
const _titlesCache = new WeakMap();
function titleSet(tiddlers) {
  let set = _titlesCache.get(tiddlers);
  if (!set) {
    set = new Set(tiddlers.map((t) => t.title));
    _titlesCache.set(tiddlers, set);
  }
  return set;
}

// Bounded LRU cache of sanitized HTML keyed on the post-macro, post-wikilink
// markdown string. Unchanged open cards hit this across store mutations
// without re-running markdown-it or DOMPurify, while any macro or link target
// change produces a new key automatically.
const _RENDER_CACHE_MAX = 500;
const _renderHtmlCache = new Map();

// Full pipeline: macros -> wikilinks -> markdown -> HTML, for a tiddler body.
export function render(text, tiddlers) {
  const expanded = text.includes("<<") ? expandMacros(text, tiddlers) : text;
  const withLinks = expanded.includes("[[")
    ? resolveLinks(expanded, titleSet(tiddlers), tiddlers)
    : expanded;
  if (_renderHtmlCache.has(withLinks)) {
    const cached = _renderHtmlCache.get(withLinks);
    _renderHtmlCache.delete(withLinks);
    _renderHtmlCache.set(withLinks, cached);
    return cached;
  }
  const rendered = sanitize(md().render(withLinks));
  if (_renderHtmlCache.size >= _RENDER_CACHE_MAX) {
    _renderHtmlCache.delete(_renderHtmlCache.keys().next().value);
  }
  _renderHtmlCache.set(withLinks, rendered);
  return rendered;
}

// Memoized by the `tiddlers` array reference: doc.js produces a fresh array via
// structuredClone on every mutation, so every open card rendered against the
// same store snapshot shares one link-index scan (and old snapshots GC cleanly).
const _linkIndexCache = new WeakMap();

// Returns { outbound, backlinks }, both Map<title, Set<title>>.
//
// Runs macro expansion too, so a title that only appears via <<list>> still
// counts as a real outbound link.
export function buildLinkIndex(tiddlers) {
  const cached = _linkIndexCache.get(tiddlers);
  if (cached) return cached;

  const outbound = new Map();
  const backlinks = new Map();
  for (const t of tiddlers) backlinks.set(t.title, new Set());

  for (const t of tiddlers) {
    const expanded = expandMacros(t.body, tiddlers);
    const links = extractLinks(expanded);
    outbound.set(t.title, links);
    for (const linkedTitle of links) {
      if (!backlinks.has(linkedTitle)) backlinks.set(linkedTitle, new Set());
      backlinks.get(linkedTitle).add(t.title);
    }
  }

  const index = { outbound, backlinks };
  _linkIndexCache.set(tiddlers, index);
  return index;
}
