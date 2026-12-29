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
    const changes = gtd.convertType(t, newType, d.tiddlers);
    if (!changes) return d;
    return doc.updateTiddler(d, t, changes).doc;
  });
}

export function deleteTiddler(slug) {
  store.mutate((d) => doc.deleteTiddler(d, slug));
}

function parseEditedTags(rawTags, previous) {
  if (rawTags === previous.join(", ")) return [...previous];
  const tags = rawTags.split(",").map((tag) => tag.trim()).filter(Boolean);
  // A title used as a relationship tag can contain a comma. If the user
  // kept it while editing other tags, retain it as one tag.
  for (const tag of previous.filter((tag) => tag.includes(","))) {
    const parts = tag.split(",").map((part) => part.trim()).filter(Boolean);
    if (!parts.length) continue;
    const start = tags.findIndex((_, index) => parts.every((part, i) => tags[index + i] === part));
    if (start >= 0) tags.splice(start, parts.length, tag);
  }
  return tags;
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
  let newSlug = null;
  store.mutate((d) => {
    const existing = slug ? d.tiddlers.find((t) => t.slug === slug) : null;
    const tags = parseEditedTags(formData.get("tags") || "", existing?.tags ?? []);
    for (const tag of [...formData.getAll("context"), trimmed(formData, "project"), trimmed(formData, "status")]) {
      if (tag && !tags.includes(tag)) tags.push(tag);
    }
    const newType = gtd.TYPE_TAGS.find((type) => tags.includes(type));
    const conversion = existing && gtd.convertType(existing, newType, d.tiddlers, tags);
    const field = (name) => formData.has(name) ? trimmed(formData, name) : existing?.[name];
    const dependsOn = field("depends_on");
    const dependencyTags = doc.bumpToFutureOnNewDependency(conversion?.tags ?? tags, dependsOn, existing?.depends_on);
    const finalTags = delegationTags(existing, dependencyTags, d.tiddlers);
    const completed = conversion?.completed ?? gtd.completedDate(existing?.tags ?? [], finalTags, existing?.completed ?? "");
    const result = doc.saveTiddler(d, {
      title, body, tags: finalTags, slug, completed,
      parent: field("parent"), depends_on: dependsOn, due: field("due"), repeat: field("repeat"),
      starred: formData.has("starred") ? !!formData.get("starred") : existing?.starred,
      inactive: conversion?.inactive ?? existing?.inactive,
    });
    newSlug = result.tiddler.slug;
    return result.doc;
  });
  return newSlug;
}

// fields: { contexts?: string[], project?: string, dependsOn?: string,
// due?: string, repeat?: string, parent?: string } — the changed widget
// supplies its value, leaving unrelated fields and relationships intact.
export function updateFields(slug, fields) {
  store.mutate((d) => {
    const t = d.tiddlers.find((td) => td.slug === slug);
    if (!t) return d;
    const changes = {};
    if (gtd.isAction(t) || gtd.isTickler(t)) {
      let tags = t.tags;
      if (fields.contexts !== undefined && gtd.isAction(t)) {
        const known = gtd.contextNames(d.tiddlers);
        tags = [...new Set([...tags.filter((tag) => !known.has(tag)), ...fields.contexts])];
      }
      if (fields.project !== undefined) {
        const known = gtd.projectNames(d.tiddlers);
        tags = tags.filter((tag) => !known.has(tag));
        if (fields.project) tags.push(fields.project);
      }
      if (fields.dependsOn !== undefined && gtd.isAction(t)) {
        changes.depends_on = fields.dependsOn;
        tags = doc.bumpToFutureOnNewDependency(tags, changes.depends_on, t.depends_on);
      }
      if (gtd.isTickler(t)) {
        changes.due = fields.due;
        changes.repeat = fields.repeat;
      }
      changes.tags = delegationTags(t, tags, d.tiddlers);
      changes.completed = gtd.completedDate(t.tags, changes.tags, t.completed);
    }
    if (gtd.isProject(t)) changes.parent = fields.parent;
    return doc.updateTiddler(d, t, changes).doc;
  });
}

// The dashboard panels' inline capture box (and the river's "+" quick-create
// prompt — see app.js's promptQuickCreate): a title plus a fixed tag set
// (the panel's status). Returns the new tiddler's slug (null if title was
// blank) so a caller that wants to open it — the prompt flow does — can.
export function quickAdd(title, prefillTags, { parent = "", starred = false } = {}) {
  const t = (title || "").trim();
  if (!t) return null;
  const tags = Array.isArray(prefillTags) ? [...new Set(prefillTags)]
    : (prefillTags || "").split(",").map((s) => s.trim()).filter(Boolean);
  let slug = null;
  store.mutate((d) => {
    const completed = gtd.completedDate([], tags, "");
    const result = doc.saveTiddler(d, { title: t, body: "", tags, parent, starred, completed });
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
    return doc.deleteTiddlers(d, old.map((t) => t.slug));
  });
}

// Delete all unused Context/Contact/Area/Realm tiddlers (0 items tagged with them).
export function cleanupDeleteUnusedTagTiddlers() {
  store.mutate((d) => {
    const unused = gtd.unusedTagTiddlers(d.tiddlers);
    return doc.deleteTiddlers(d, unused.map((t) => t.slug));
  });
}

// Strip a custom (non-system, non-relationship) tag from every tiddler that carries it.
export function removeTag(tag) {
  if (!tag || gtd.SYSTEM_TAGS.has(tag)) return;
  store.mutate((d) => {
    if (gtd.protectedTags(d.tiddlers).has(tag)) return d;
    const updates = d.tiddlers
      .filter((t) => t.tags.includes(tag) || t.inactive?.tags?.includes(tag))
      .map((t) => ({
        ...t,
        tags: t.tags.filter((x) => x !== tag),
        inactive: t.inactive?.tags ? { ...t.inactive, tags: t.inactive.tags.filter((x) => x !== tag) } : t.inactive,
      }));
    return doc.saveTiddlers(d, updates).doc;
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
