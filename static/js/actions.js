// actions.js — persist-then-mirror helpers used by the client-rendered
// views (static/js/render/*). Each one fires the same legacy POST a
// server-rendered form would have — keeping the server's in-memory copy in
// sync, still required until the authority flip makes the store the sole
// writer — then replays the identical mutation into the client store via
// dualwrite.js's route table, reusing that logic rather than re-deriving it
// a third time (the Python route, the dualwrite mirror, and this). This
// also matches the app's existing UX exactly: every mutation, old or new,
// waits for the server round-trip before the view re-renders (via
// store.js's onChange) — the legacy flow was never optimistic either.

import { mirrorMutation } from "./dualwrite.js";

async function persistAndMirror(url, formData) {
  try {
    await fetch(url, { method: "POST", body: formData });
  } catch (err) {
    console.error("actions: legacy POST failed", url, err);
  }
  await mirrorMutation(url, formData);
}

export async function setStatus(slug, status) {
  await persistAndMirror(`/gtd/status/${slug}`, new URLSearchParams({ status }));
}

// POST /save — the vanilla editor's create-or-update. Unlike the other
// helpers here, the caller needs the response (a brand-new tiddler has no
// slug until the server mints one and redirects to its view; fetch follows
// that redirect transparently, so res.url carries the new slug).
export async function saveTiddler(formData) {
  let res;
  try {
    res = await fetch("/save", { method: "POST", body: formData });
  } catch (err) {
    console.error("actions: legacy POST failed", "/save", err);
  }
  await mirrorMutation("/save", formData);
  return res;
}

export async function toggleStar(slug) {
  await persistAndMirror(`/tiddler/${slug}/star`, new URLSearchParams());
}

export async function completeTickler(slug) {
  await persistAndMirror(`/gtd/tickler/${slug}/complete`, new URLSearchParams());
}

export async function convertType(slug, newType) {
  await persistAndMirror(`/tiddler/${slug}/convert`, new URLSearchParams({ type: newType }));
}

export async function deleteTiddler(slug) {
  await persistAndMirror(`/tiddler/${slug}/delete`, new URLSearchParams());
}

// fields: { contexts?: string[], project?: string, dependsOn?: string,
// due?: string, repeat?: string, parent?: string } — only the keys relevant
// to the tiddler's type will actually be present (see
// static/js/render/tiddlerCard.js's readGtdWidgets), matching how the
// original form only ever rendered the fields relevant to that type.
export async function updateFields(slug, fields) {
  const fd = new URLSearchParams();
  for (const c of fields.contexts || []) fd.append("context", c);
  if (fields.project !== undefined) fd.set("project", fields.project);
  if (fields.dependsOn !== undefined) fd.set("depends_on", fields.dependsOn);
  if (fields.due !== undefined) fd.set("due", fields.due);
  if (fields.repeat !== undefined) fd.set("repeat", fields.repeat);
  if (fields.parent !== undefined) fd.set("parent", fields.parent);
  await persistAndMirror(`/tiddler/${slug}/fields`, fd);
}

// POST /gtd/quickadd — the dashboard panels' inline capture box: a title
// plus a fixed tag set (the panel's status).
export async function quickAdd(title, tags) {
  await persistAndMirror("/gtd/quickadd", new URLSearchParams({ title, tags }));
}

// POST /cleanup/delete/<type_name> — the cleanup page's "delete all" button.
export async function cleanupDelete(typeName) {
  await persistAndMirror(`/cleanup/delete/${typeName}`, new URLSearchParams());
}

// POST /settings — palette choice. Config, not a tiddler mutation.
export async function setPalette(palette) {
  await persistAndMirror("/settings", new URLSearchParams({ palette }));
}
