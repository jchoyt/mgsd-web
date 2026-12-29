// persistence.js — client-side dirty tracking, explicit Save button, 409
// conflict resolution, save-before-logout, demo debounced autosave, and
// client-side JSON export. Extracted from app.js so persistence/sync logic
// lives in one place.

import * as store from "./store.js";

let dirty = false;
let demoAutosaveTimer = null;

function saveButton() { return document.querySelector(".sidebar-save"); }

function draftKey() {
  const user = store.getUser();
  if (!user || user.is_demo || !user.username) return null;
  return "mgsd-draft:" + user.username;
}

export function saveDraft() {
  const key = draftKey();
  const d = store.getDoc();
  if (!key || !d) return;
  try {
    localStorage.setItem(key, JSON.stringify({
      rev: d.rev,
      savedAt: new Date().toISOString(),
      doc: d,
    }));
  } catch (e) { /* localStorage unavailable or quota exceeded */ }
}

export function loadDraft() {
  const key = draftKey();
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.doc || !Array.isArray(parsed.doc.tiddlers)) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

export function clearDraft() {
  const key = draftKey();
  if (!key) return;
  try { localStorage.removeItem(key); } catch (e) {}
}

function onBeforeUnload(e) {
  if (!dirty) return;
  saveDraft();
  e.preventDefault();
  e.returnValue = "";
  return "";
}

export function updateSaveButton() {
  const btn = saveButton();
  if (btn) btn.classList.toggle("has-changes", dirty);
}

export function markDirty() {
  if (!dirty) window.addEventListener("beforeunload", onBeforeUnload);
  dirty = true;
  updateSaveButton();
  saveDraft();
}

export function clearDirty() {
  if (dirty) window.removeEventListener("beforeunload", onBeforeUnload);
  dirty = false;
  updateSaveButton();
  clearDraft();
}

// Check for an unsaved localStorage draft left behind when a browser (notably
// Safari) navigated away or crashed before Save. Returns true if restored.
export function restoreDraftIfPresent() {
  const draft = loadDraft();
  const current = store.getDoc();
  if (!draft || !current) return false;

  // If the draft matches what's already on the server, silently discard it.
  if (
    JSON.stringify(draft.doc.tiddlers) === JSON.stringify(current.tiddlers)
    && JSON.stringify(draft.doc.config || {}) === JSON.stringify(current.config || {})
  ) {
    clearDraft();
    return false;
  }

  let shouldRestore = false;
  if (draft.rev === current.rev) {
    shouldRestore = window.confirm(
      "You have unsaved changes from earlier (not yet saved to the server). Restore them?\n\n" +
      "OK — restore your unsaved changes\n" +
      "Cancel — discard them and keep the server version"
    );
  } else {
    while (true) {
      const choice = (window.prompt(
        "You have unsaved local changes from earlier (rev " + draft.rev + "), " +
        "and the server is now at rev " + current.rev + ".\n\n" +
        "Type one of these and press OK:\n" +
        "  restore — restore your local draft (resolve conflict when you click Save)\n" +
        "  discard — discard your local draft and keep the server version\n" +
        "  download — download your local draft as a JSON backup first, then decide\n",
        "download"
      ) || "").trim().toLowerCase();
      if (choice === "download") {
        downloadDocBlob(draft.doc, store.getUser());
        continue;
      }
      if (choice === "restore") { shouldRestore = true; break; }
      if (choice === "discard") { shouldRestore = false; break; }
      // Cancel/blank keeps the draft intact in localStorage rather than dropping it.
      return false;
    }
  }

  if (shouldRestore) {
    store.restoreDraft(draft.doc);
    if (draft.doc.config && draft.doc.config.palette) {
      document.documentElement.setAttribute("data-theme", draft.doc.config.palette);
    }
    markDirty();
    return true;
  }
  clearDraft();
  return false;
}

// Brief "saved" confirmation, appended to <body> so it survives card swaps.
export function flashSaved() {
  const el = document.createElement("div");
  el.className = "save-flash";
  el.textContent = "saved ✓";
  document.body.appendChild(el);
  requestAnimationFrame(() => { el.classList.add("show"); });
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => { el.remove(); }, 300);
  }, 1200);
}

// Client-side Blob download of the whole document (account export + conflict
// backup).
export function downloadDocBlob(d, user) {
  if (!d) return;
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = (user ? user.username : d.username || "export") + "-mgsd.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// A save conflict (409) always offers a backup-first path alongside reload /
// overwrite so no choice can silently lose data.
async function resolveConflict(err) {
  const choice = (window.prompt(
    "Couldn't save — this document changed elsewhere (maybe another tab) and is now at rev " + err.serverRev + ".\n\n" +
    "Type one of these and press OK:\n" +
    "  reload — discard your local changes and load the newer version\n" +
    "  overwrite — save your version over theirs anyway (loses their changes)\n" +
    "  download — download your version as a backup first, then decide\n",
    "download"
  ) || "").trim().toLowerCase();

  if (choice === "download") {
    downloadDocBlob(store.getDoc(), store.getUser());
    return resolveConflict(err);
  }
  if (choice === "reload") { clearDirty(); location.reload(); return false; }
  if (choice === "overwrite") { store.overwriteRev(err.serverRev); return true; }
  return false;
}

export async function attemptSave() {
  try {
    await store.save();
  } catch (err) {
    if (err.code === "unauthenticated") {
      alert("Your session has expired — log in again to save. Your changes are kept in this tab until then.");
      return false;
    }
    if (err.code === "conflict") {
      return (await resolveConflict(err)) ? attemptSave() : false;
    }
    alert("Save failed: " + err.message);
    return false;
  }
  return true;
}

// Demo accounts have no visible Save button — autosave on a short debounce
// instead, coalescing rapid mutations into one PUT.
export function scheduleDemoAutosave() {
  const user = store.getUser();
  if (!user || !user.is_demo) return;
  if (demoAutosaveTimer) clearTimeout(demoAutosaveTimer);
  demoAutosaveTimer = setTimeout(() => {
    demoAutosaveTimer = null;
    store.save().then(clearDirty).catch(() => {});
  }, 2000);
}

export function initPersistence() {
  const btn = saveButton();
  if (btn) {
    btn.addEventListener("click", async () => {
      if (await attemptSave()) { clearDirty(); flashSaved(); }
    });
  }

  window.addEventListener("pagehide", () => { if (dirty) saveDraft(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && dirty) saveDraft();
  });

  // Save before signing out so a dirty tab doesn't silently lose work.
  document.querySelectorAll(".logout-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      const user = store.getUser();
      if (!user || user.is_demo || !store.isDirty()) return;
      e.preventDefault();
      const saved = await attemptSave();
      if (!saved && !confirm("Your changes weren't saved. Sign out anyway and lose them?")) return;
      clearDirty();
      form.submit();
    });
  });

  // Document export + delegated handlers for server-rendered templates (kept
  // out of inline HTML attributes so the strict nonce CSP holds).
  document.addEventListener("click", async (e) => {
    if (e.target.closest(".nav-placeholder")) { e.preventDefault(); return; }
    if (!e.target.closest("[data-download-doc]")) return;
    let d = store.getDoc();
    let user = store.getUser();
    if (!d) {
      // /account does not inline #boot-doc; fetch the document on demand.
      try {
        const res = await fetch("/api/doc", { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const body = await res.json();
        d = body.doc;
        user = body.user;
      } catch (err) {
        window.alert("Couldn't download your data: " + err.message);
        return;
      }
    }
    downloadDocBlob(d, user);
  });
  document.addEventListener("submit", (e) => {
    const msg = e.target && e.target.dataset && e.target.dataset.confirm;
    if (msg && !window.confirm(msg)) e.preventDefault();
  });
  document.addEventListener("change", (e) => {
    if (e.target && e.target.classList.contains("admin-role-select") && e.target.form) {
      e.target.form.requestSubmit();
    }
  });

  updateSaveButton();
}
