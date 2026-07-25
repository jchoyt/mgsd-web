// store.js — the client-side document store. Loads the user's document once
// (from an inlined boot script, so app boot is one request, not two — see
// base.html), holds it as the working copy, and PUTs it back to
// /api/doc on save.
//
// Migration note (see CLAUDE.md / the migration plan): the store is
// currently a MIRROR, not the authority — every mutation still goes through
// a legacy server route first (either directly, for a client-rendered view's
// own actions.js calls, or replayed by static/js/dualwrite.js for a still-
// server-rendered view's form submit), and checkDivergence() below proves
// the replay agrees with what the server actually did. The authority flip
// (making this the sole writer, with Save/logout PUTing it back) is a later
// commit.

const state = {
  doc: null, // {schema, rev, username, config, tiddlers}
  user: null, // {username, display_name, role, is_demo}
  dirty: false,
};

// Client-rendered views subscribe here to re-render after any mutation —
// whether it came from their own actions.js call or was mirrored in by
// dualwrite.js on behalf of a still-server-rendered view elsewhere. Returns
// an unsubscribe function.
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

export async function save() {
  const res = await fetch("/api/doc", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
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

// --- dual-write divergence check (temporary migration aid) ---------------
// Re-fetches the server's live in-memory doc (not disk — GET /api/doc
// reflects unflushed legacy mutations too) and compares it against what the
// client-side replay produced. Any diff means gtd.js/doc.js disagrees with
// gtd.py/storage.py and needs fixing before the rendering flip leans on it.
// Deleted along with dualwrite.js once the authority flip lands.

function sortedTiddlers(tiddlers) {
  return [...tiddlers].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

function stripVolatile(t) {
  // created/modified are wall-clock timestamps stamped independently by the
  // server (Python, on the legacy write) and the client (JS, on the mirrored
  // write) — they will almost never match to the second, and that's not a
  // real divergence. Compare everything else.
  const { created, modified, ...rest } = t;
  return rest;
}

// Order-independent structural equality. Deliberately NOT a JSON.stringify
// comparison: Flask's jsonify() sorts object keys alphabetically, while a JS
// object literal keeps insertion order — two semantically identical
// tiddlers would stringify to different text and falsely report a
// divergence that was really just a key-order artifact of the comparison
// itself, not gtd.js/doc.js disagreeing with gtd.py/storage.py.
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === "object") {
    const ak = Object.keys(a).sort();
    const bk = Object.keys(b).sort();
    if (ak.length !== bk.length || !ak.every((k, i) => k === bk[i])) return false;
    return ak.every((k) => deepEqual(a[k], b[k]));
  }
  return a === b;
}

export async function checkDivergence(label) {
  if (!window.__MGSD_DUALWRITE_CHECK) return;
  try {
    const res = await fetch("/api/doc");
    if (!res.ok) return;
    const serverDoc = (await res.json()).doc;
    const serverTiddlers = sortedTiddlers(serverDoc.tiddlers).map(stripVolatile);
    const clientTiddlers = sortedTiddlers(state.doc.tiddlers).map(stripVolatile);
    const tiddlersMatch = deepEqual(serverTiddlers, clientTiddlers);
    const configMatch = deepEqual(serverDoc.config, state.doc.config);
    if (!tiddlersMatch || !configMatch) {
      console.error("[dual-write divergence]", label, {
        tiddlersMatch, configMatch,
        server: { tiddlers: sortedTiddlers(serverDoc.tiddlers), config: serverDoc.config },
        client: { tiddlers: sortedTiddlers(state.doc.tiddlers), config: state.doc.config },
      });
    }
  } catch (err) {
    console.error("[dual-write divergence check failed]", label, err);
  }
}
