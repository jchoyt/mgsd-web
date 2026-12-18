// store.js — the client-side document store. Loads the user's document once
// (from an inlined boot script, so app boot is one request, not two — see
// base.html), holds it as the working copy, and PUTs it back to
// /api/doc on save.
//
// The store is the sole writer: every mutation (static/js/actions.js) goes
// straight through mutate() below, with no legacy server round-trip. Disk
// only gets touched in bulk, via save() — wired to the sidebar Save button
// and to logout in static/app.js. (Earlier in the migration this was a
// mirror behind a dual-write divergence check, proving gtd.js/doc.js agreed
// with gtd.py/storage.py while the Python side was still authoritative —
// deleted along with static/js/dualwrite.js once this flip landed.)

const state = {
  doc: null, // {schema, rev, username, config, tiddlers}
  user: null, // {username, display_name, role, is_demo}
  dirty: false,
};

// Client-rendered views subscribe here to re-render after any mutation, from
// any actions.js call anywhere in the app. Returns an unsubscribe function.
const listeners = new Set();
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function readBootDoc() {
  const el = document.getElementById("boot-doc");
  if (!el) return null;
  // The boot doc is inlined as JSON text; the server escapes '<' as '<'
  // so a body containing "</script>" can't break out of the tag (see app.py).
  return JSON.parse(el.textContent);
}

export function init() {
  const boot = readBootDoc();
  if (!boot) return false;
  state.doc = boot.doc;
  state.user = boot.user;
  state.dirty = false;
  return true;
}

export function getDoc() { return state.doc; }
export function getTiddlers() { return state.doc ? state.doc.tiddlers : []; }
export function getUser() { return state.user; }
export function isDirty() { return state.dirty; }

// Apply a pure function (doc) => newDoc — the mutation functions in doc.js
// already have this shape (they return a new doc rather than mutating in
// place), so callers just do: mutate((d) => docJs.saveTiddler(d, fields).doc)
export function mutate(fn) {
  state.doc = fn(state.doc);
  state.dirty = true;
  for (const fn_ of listeners) fn_();
  return state.doc;
}

// Restore an unsaved localStorage draft on boot, marking the store dirty so
// the Save button highlights and the next save persists it to the server.
export function restoreDraft(draftDoc) {
  state.doc = draftDoc;
  state.dirty = true;
  for (const fn_ of listeners) fn_();
  return state.doc;
}

// Force the local doc's rev to match the server's after a conflict the user
// explicitly chose to resolve by overwriting — the next save() then
// succeeds (compare-and-swap only checks rev; the tiddlers/config the user
// already has in the browser are what gets written).
export function overwriteRev(serverRev) {
  if (state.doc) state.doc.rev = serverRev;
}

export async function save() {
  const headers = { "Content-Type": "application/json" };
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  if (csrfMeta && csrfMeta.content) headers["X-CSRF-Token"] = csrfMeta.content;
  const res = await fetch("/api/doc", {
    method: "PUT",
    headers,
    body: JSON.stringify({ rev: state.doc.rev, doc: state.doc }),
  });

  if (res.status === 401) {
    const err = new Error("session expired");
    err.code = "unauthenticated";
    throw err; // caller keeps the in-memory doc alive and prompts re-login
  }
  if (res.status === 409) {
    const body = await res.json();
    const err = new Error("stale write");
    err.code = "conflict";
    err.serverDoc = body.doc;
    err.serverRev = body.server_rev;
    throw err; // caller offers reload-theirs / overwrite / download-mine
  }
  if (!res.ok) {
    const err = new Error(`save failed: ${res.status}`);
    err.code = "error";
    throw err;
  }

  const body = await res.json();
  state.doc.rev = body.rev;
  state.dirty = false;
  return body;
}
