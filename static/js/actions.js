// actions.js — mutation helpers used by the client-rendered views
// (static/js/render/*). Each one mutates the client store directly via
// gtd.js/doc.js — no network round-trip for the mutation itself. The store
// is now the sole writer (see the migration plan's "authority flip"); the
// legacy per-mutation POST routes these used to also hit are locked to 409
// server-side (app.py) and are deleted outright in a later commit. Saving
// to disk happens separately, in bulk, via store.save() (PUT /api/doc) —
// wired to the sidebar Save button and to logout in static/app.js.

import * as store from "./store.js";
import * as doc from "./doc.js";
import * as gtd from "./gtd.js";
import { captureOutline } from "./capture.js";

function trimmed(fd, name) {
  return (fd.get(name) || "").trim();
}

function delegationTags(previous, tags, tiddlers) {
  if (!tags.includes("Action")) return tags;
  if (!tags.includes("Done")) return tags.filter((tag) => tag !== "Delegated");
  if (!previous?.tags.includes("Waiting For") || tags.includes("Delegated")) return tags;
  const contacts = gtd.namesWithTag(tiddlers, "Contact");
  return tags.some((tag) => contacts.has(tag)) ? [...tags, "Delegated"] : tags;
}

export function setStatus(slug, status) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t) return d;
    const statusTags = gtd.setStatus(t, status);
    if (statusTags === null) return d;
    const newTags = delegationTags(t, statusTags, d.tiddlers);
    const completed = gtd.completedDate(t.tags, newTags, t.completed);
    return doc.updateTiddler(d, t, { tags: newTags, completed }).doc;
  });
}

export function toggleStar(slug) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t) return d;
    return doc.updateTiddler(d, t, { starred: !t.starred }).doc;
  });
}

export function completeTickler(slug) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t || t.tags.includes("Done")) return d;
    const nextDue = gtd.advanceDueDate(t.due, t.repeat);
    if (nextDue) return doc.updateTiddler(d, t, { due: nextDue }).doc;
    const newTags = t.tags.includes("Done") ? t.tags : [...t.tags, "Done"];
    const completed = gtd.completedDate(t.tags, newTags, t.completed);
    return doc.updateTiddler(d, t, { tags: newTags, completed }).doc;
  });
}

export function setTicklerDue(slug, due) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t || !gtd.isTickler(t)) return d;
    return doc.updateTiddler(d, t, { due: (due || "").trim() }).doc;
  });
}

export function setRelationTags(slug, relation, selected) {
  store.mutate((d) => {
    const t = d.tiddlers.find((item) => item.slug === slug);
    if (!t) return d;
    const names = gtd.namesWithTag(d.tiddlers, relation);
    const tags = [...t.tags.filter((tag) => !names.has(tag)), ...selected.filter((tag) => names.has(tag))];
    return doc.updateTiddler(d, t, { tags: [...new Set(tags)] }).doc;
  });
}

export function bulkQuickAdd(text) {
  const { doc: next, records } = captureOutline(store.getDoc(), text);
  store.mutate(() => next);
  return records;
}

export function convertType(slug, newType) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t) return d;
    const changes = gtd.convertType(t, newType);
    if (!changes) return d;
    return doc.updateTiddler(d, t, changes).doc;
  });
}

export function deleteTiddler(slug) {
  store.mutate((d) => doc.deleteTiddler(d, slug));
}

// The vanilla editor's create-or-update (see static/js/render/editCard.js).
// Returns the saved tiddler's slug (minted client-side for a new tiddler,
// via doc.saveTiddler — the same slugify+collision behavior storage.py's
// save_tiddler has), or null for an empty title (mirrors the server's old
// abort(400) — nothing to mutate).
export function saveTiddler(formData) {
  const slug = formData.get("slug") || null;
  const title = trimmed(formData, "title");
  if (!title) return null;
  const body = formData.get("body") || "";
  const tags = (formData.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const ctx of formData.getAll("context")) if (!tags.includes(ctx)) tags.push(ctx);
  const project = trimmed(formData, "project");
  if (project && !tags.includes(project)) tags.push(project);
  // Only present for a brand-new action (see editCard.js's status radios) —
  // absent otherwise, so this is a no-op for every other save path.
  const status = trimmed(formData, "status");
  if (status && !tags.includes(status)) tags.push(status);
  const parent = trimmed(formData, "parent");
  const dependsOn = trimmed(formData, "depends_on");
  const due = trimmed(formData, "due");
  const repeat = trimmed(formData, "repeat");
  const starred = !!formData.get("starred");

  let newSlug = null;
  store.mutate((d) => {
    const existing = slug ? d.tiddlers.find((t) => t.slug === slug) : null;
    const dependencyTags = doc.bumpToFutureOnNewDependency(tags, dependsOn, existing ? existing.depends_on : "");
    const finalTags = delegationTags(existing, dependencyTags, d.tiddlers);
    const completed = gtd.completedDate(existing ? existing.tags : [], finalTags, existing ? existing.completed : "");
    const result = doc.saveTiddler(d, {
      title, body, tags: finalTags, slug, due, repeat, completed,
      parent, depends_on: dependsOn, starred,
    });
    newSlug = result.tiddler.slug;
    return result.doc;
  });
  return newSlug;
}

// fields: { contexts?: string[], project?: string, dependsOn?: string,
// due?: string, repeat?: string, parent?: string } — only the keys relevant
// to the tiddler's type will actually be present (see
// static/js/render/tiddlerCard.js's readGtdWidgets), matching how the
// original form only ever rendered the fields relevant to that type.
export function updateFields(slug, fields) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t) return d;
    const changes = {};
    if (gtd.isAction(t) || gtd.isTickler(t)) {
      const knownContexts = gtd.contextNames(d.tiddlers);
      const knownProjects = gtd.projectNames(d.tiddlers);
      let tags = t.tags.filter((tag) => !knownContexts.has(tag) && !knownProjects.has(tag));
      for (const c of fields.contexts || []) if (!tags.includes(c)) tags.push(c);
      const project = (fields.project || "").trim();
      if (project && !tags.includes(project)) tags.push(project);
      if (gtd.isAction(t)) {
        const dependsOn = (fields.dependsOn || "").trim();
        if (dependsOn && dependsOn !== t.depends_on) {
          tags = [...tags.filter((x) => !gtd.ACTION_STATUSES.includes(x)), "Future"];
        }
        changes.depends_on = dependsOn;
      }
      if (gtd.isTickler(t)) {
        changes.due = (fields.due || "").trim();
        changes.repeat = (fields.repeat || "").trim();
      }
      changes.tags = delegationTags(t, tags, d.tiddlers);
      changes.completed = gtd.completedDate(t.tags, changes.tags, t.completed);
    }
    if (gtd.isProject(t)) changes.parent = (fields.parent || "").trim();
    return doc.updateTiddler(d, t, changes).doc;
  });
}

// The dashboard panels' inline capture box (and the river's "+" quick-create
// prompt — see app.js's promptQuickCreate): a title plus a fixed tag set
// (the panel's status). Returns the new tiddler's slug (null if title was
// blank) so a caller that wants to open it — the prompt flow does — can.
export function quickAdd(title, tagsStr) {
  const t = (title || "").trim();
  if (!t) return null;
  const tags = (tagsStr || "").split(",").map((s) => s.trim()).filter(Boolean);
  let slug = null;
  store.mutate((d) => {
    const result = doc.saveTiddler(d, { title: t, body: "", tags });
    slug = result.tiddler.slug;
    return result.doc;
  });
  return slug;
}

// The cleanup page's "delete all" button, for one item type at a time.
export function cleanupDelete(typeName, days) {
  store.mutate((d) => {
    const matches = gtd.TYPE_MATCHERS[typeName];
    if (!matches) return d;
    const old = gtd.oldCompleted(d.tiddlers, days).filter(matches);
    let next = d;
    for (const t of old) next = doc.deleteTiddler(next, t.slug);
    return next;
  });
}

// Delete all unused Context/Contact/Area/Realm tiddlers (0 items tagged with them).
export function cleanupDeleteUnusedTagTiddlers() {
  store.mutate((d) => {
    const unused = gtd.unusedTagTiddlers(d.tiddlers);
    let next = d;
    for (const t of unused) next = doc.deleteTiddler(next, t.slug);
    return next;
  });
}

// Strip a non-system tag from every tiddler that carries it.
export function removeTag(tag) {
  if (!tag || gtd.SYSTEM_TAGS.has(tag)) return;
  store.mutate((d) => {
    let next = d;
    for (const t of d.tiddlers) {
      if (!t.tags.includes(tag)) continue;
      const current = next.tiddlers.find((item) => item.slug === t.slug);
      if (!current) continue;
      next = doc.updateTiddler(next, current, { tags: current.tags.filter((x) => x !== tag) }).doc;
    }
    return next;
  });
}

// Settings' palette choice. Config, not a tiddler mutation. Also mirrored to
// localStorage (keyed by username) so base.html's inline <head> script can
// apply it before first paint on the next load even if this change hasn't
// been saved yet — the server can only render <html data-theme> from the
// last-saved disk copy, and without this mirror an unsaved palette change
// would flash the old color for an instant on reload.
export function setPalette(palette) {
  store.mutate((d) => ({ ...d, config: { ...d.config, palette } }));
  try {
    const user = store.getUser();
    if (user) localStorage.setItem("mgsd-palette:" + user.username, palette);
  } catch (e) { /* localStorage unavailable (private mode, etc.) — server render still applies */ }
}
