// doc.js — port of storage.py's document-level logic: slug rules, tiddler
// create/update/delete, and the rename/delete reference cascades that keep
// tag-based and title-valued relationships intact.
//
// Every function here is pure: it takes a doc (or tiddler array) and returns
// a new one, via structuredClone, rather than mutating the caller's copy.
// That's what makes these safe to unit-test with plain input/output fixtures
// and safe to run speculatively (see store.js's dual-write divergence check).
//
// Tiddler fields stay snake_case (depends_on) because these objects ARE the
// wire format shared with the server via GET/PUT /api/doc — no case
// conversion boundary to get wrong.

import { ACTION_STATUSES } from "./gtd.js";

export function slugify(title) {
  const s = (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "untitled";
}

// Memoize title -> slug per tiddlers array reference: doc.js produces a fresh
// array via structuredClone on every mutation, so lookups within a snapshot
// are O(1) and old snapshots GC cleanly.
const _slugByTitleCache = new WeakMap();

function titleToSlugMap(tiddlers) {
  let map = _slugByTitleCache.get(tiddlers);
  if (!map) {
    map = new Map();
    for (const t of tiddlers) {
      if (!map.has(t.title)) map.set(t.title, t.slug);
    }
    _slugByTitleCache.set(tiddlers, map);
  }
  return map;
}

// Resolve a tiddler title to its (stable) slug. Slugs are frozen at
// creation, so a renamed tiddler's slug no longer equals slugify(its
// title) — callers that need to *link* to a tiddler by title must go
// through here, not slugify. Falls back to slugify for a title with no
// matching tiddler, so a link to a not-yet-created page still points
// somewhere sensible.
export function slugForTitle(tiddlers, title) {
  const map = titleToSlugMap(tiddlers);
  return map.has(title) ? map.get(title) : slugify(title);
}

// "Today" per the browser's local clock, seconds precision, no timezone —
// the shape of Python's datetime.now().isoformat(timespec="seconds"). The
// server used its own local clock for created/modified; after this port the
// client's clock is authoritative. See CLAUDE.md.
function nowLocalISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// A tiddler was renamed oldTitle → newTitle. Update every reference to it
// held by the OTHER tiddlers so relationships survive the rename: tag-based
// links (an action/tickler tagged with a project's or context's title) and
// the title-valued `parent` (sub-project) and `depends_on` (dependency)
// fields. Body [[wikilinks]] are left as-is. Purely a string swap — no GTD
// knowledge. Mutates the tiddler objects in `tiddlers` in place (caller is
// expected to have already cloned).
function renameReferences(tiddlers, oldTitle, newTitle, skipSlug) {
  for (const td of tiddlers) {
    if (td.slug === skipSlug) continue;
    const renameTag = (tag) => tag === oldTitle ? newTitle : tag;
    if (td.tags?.includes(oldTitle)) td.tags = [...new Set(td.tags.map(renameTag))];
    if (td.inactive?.tags?.includes(oldTitle)) td.inactive.tags = [...new Set(td.inactive.tags.map(renameTag))];
    if (td.parent === oldTitle) td.parent = newTitle;
    if (td.depends_on === oldTitle) td.depends_on = newTitle;
  }
}

function _applySaveTiddler(tiddlers, fields, now) {
  const {
    title, body = "", tags = [],
    slug: inputSlug = null,
    due = "", repeat = "", completed = "", parent = "", depends_on = "", starred = false, inactive,
  } = fields;

  let slug = inputSlug;
  let pos = null;
  let created;

  if (slug) {
    const found = tiddlers.findIndex((td) => td.slug === slug);
    pos = found === -1 ? null : found;
    created = pos !== null ? (tiddlers[pos].created ?? now) : now;
    if (pos !== null) {
      const oldTitle = tiddlers[pos].title || "";
      if (oldTitle && oldTitle !== title) {
        renameReferences(tiddlers, oldTitle, title, slug);
      }
    }
  } else {
    const base = slugify(title);
    const used = new Set(tiddlers.map((td) => td.slug));
    slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    pos = null;
    created = now;
  }

  const record = {
    slug, title, body, tags: [...tags],
    created, modified: now,
    due, repeat, completed, parent, depends_on, starred,
  };
  if (inactive) record.inactive = structuredClone(inactive);

  if (pos !== null) tiddlers[pos] = record;
  else tiddlers.push(record);

  return record;
}

// Create a new tiddler, or update an existing one if fields.slug is given.
// Returns { doc, tiddler } — a new doc (fields.doc is left untouched) and
// the saved tiddler record.
export function saveTiddler(doc, fields) {
  const newDoc = structuredClone(doc);
  const record = _applySaveTiddler(newDoc.tiddlers, fields, nowLocalISO());
  return { doc: newDoc, tiddler: record };
}

// Batch counterpart to saveTiddler: clones doc once instead of once per item.
export function saveTiddlers(doc, records) {
  if (!records || !records.length) return { doc, tiddlers: [] };
  const newDoc = structuredClone(doc);
  const now = nowLocalISO();
  const saved = records.map((fields) => _applySaveTiddler(newDoc.tiddlers, fields, now));
  return { doc: newDoc, tiddlers: saved };
}

// Re-save an existing tiddler with only the named fields changed, keeping
// every other field as-is. Prefer this over calling saveTiddler with every
// field re-passed, so a status/date tweak can't drop an untouched one.
export function updateTiddler(doc, t, changes = {}) {
  return saveTiddler(doc, {
    title: changes.title ?? t.title,
    body: changes.body ?? t.body,
    tags: changes.tags ?? t.tags,
    slug: t.slug,
    due: changes.due ?? t.due,
    repeat: changes.repeat ?? t.repeat,
    completed: changes.completed ?? t.completed,
    parent: changes.parent ?? t.parent,
    depends_on: changes.depends_on ?? t.depends_on,
    starred: changes.starred ?? t.starred,
    inactive: changes.inactive ?? t.inactive,
  });
}

// Returns a new doc with the tiddler removed and dangling references cleaned up.
export function deleteTiddler(doc, slug) {
  return deleteTiddlers(doc, [slug]);
}

// Batch counterpart to deleteTiddler: clones doc once and strips all dangling
// references in a single pass.
export function deleteTiddlers(doc, slugs) {
  if (!slugs || !slugs.length) return doc;
  const slugSet = new Set(slugs);
  const newDoc = structuredClone(doc);
  const removedTitles = new Set();
  const kept = [];
  for (const td of newDoc.tiddlers) {
    if (slugSet.has(td.slug)) {
      if (td.title) removedTitles.add(td.title);
    } else {
      kept.push(td);
    }
  }
  if (kept.length === newDoc.tiddlers.length) return newDoc;
  newDoc.tiddlers = kept;
  if (removedTitles.size) {
    for (const td of newDoc.tiddlers) {
      if (td.tags && td.tags.some((tag) => removedTitles.has(tag))) {
        td.tags = td.tags.filter((tag) => !removedTitles.has(tag));
      }
      if (td.inactive?.tags?.some((tag) => removedTitles.has(tag))) {
        td.inactive.tags = td.inactive.tags.filter((tag) => !removedTitles.has(tag));
      }
      if (removedTitles.has(td.parent)) td.parent = "";
      if (removedTitles.has(td.depends_on)) td.depends_on = "";
    }
  }
  return newDoc;
}

// tag -> count, across all tiddlers.
export function allTags(tiddlers) {
  const counts = {};
  for (const t of tiddlers) {
    for (const tag of t.tags) counts[tag] = (counts[tag] || 0) + 1;
  }
  return counts;
}

// The "new dependency bumps an Action to Future" rule, consolidated here —
// app.py had this duplicated verbatim in two routes (save() and
// save_gtd_fields()). Given the tags about to be saved and the dependency
// change, returns the (possibly adjusted) tag list. Deliberately a one-time
// nudge, not enforced afterward: setting a dependency bumps an action to
// Future once; nothing re-checks depends_on later to hold it there.
export function bumpToFutureOnNewDependency(tags, dependsOn, prevDependsOn) {
  const newlyDependent = dependsOn && dependsOn !== (prevDependsOn || "");
  if (newlyDependent && tags.includes("Action")) {
    return [...tags.filter((tag) => !ACTION_STATUSES.includes(tag)), "Future"];
  }
  return tags;
}
