// persistence.js — client-side dirty tracking, explicit Save button, 409
// conflict resolution, save-before-logout, demo debounced autosave, and
// client-side JSON export. Extracted from app.js so persistence/sync logic
// lives in one place.

import * as store from "./store.js";

let dirty = false;
let demoAutosaveTimer = null;

function saveButton() { return document.querySelector(".sidebar-save"); }

export function updateSaveButton() {
  const btn = saveButton();
  if (btn) btn.classList.toggle("has-changes", dirty);
}

export function markDirty() { dirty = true; updateSaveButton(); }
export function clearDirty() { dirty = false; updateSaveButton(); }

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
  if (choice === "reload") { location.reload(); return false; }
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

  window.addEventListener("beforeunload", (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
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

  // Account export + delegated handlers for server-rendered templates (kept
  // out of inline HTML attributes so the strict nonce CSP holds).
  document.addEventListener("click", (e) => {
    if (e.target.closest(".nav-placeholder")) { e.preventDefault(); return; }
    if (!e.target.closest(".account-export-btn")) return;
    downloadDocBlob(store.getDoc(), store.getUser());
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
