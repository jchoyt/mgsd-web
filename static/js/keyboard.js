// keyboard.js — keyboard navigation and row cursor for the story river SPA.
// Tracks the active .gtd-row by tiddler slug (rather than array index) so
// opening/closing cards or status-driven removals never shift the cursor onto
// the wrong row.

let cursorSlug = null;

function main() { return document.querySelector("main.content"); }

function visibleRows() {
  const m = main();
  if (!m) return [];
  return Array.prototype.filter.call(m.querySelectorAll(".gtd-row"), (r) =>
    !r.classList.contains("filtered-out") && r.offsetParent !== null
  );
}

function cursorIndexIn(rows) {
  if (cursorSlug == null) return -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].dataset.slug === cursorSlug) return i;
  }
  return -1;
}

function highlightCursor(rows, index) {
  document.querySelectorAll(".gtd-row.row-cursor").forEach((r) => r.classList.remove("row-cursor"));
  const row = rows[index];
  if (row) {
    row.classList.add("row-cursor");
    cursorSlug = row.dataset.slug || null;
    row.scrollIntoView({ block: "nearest" });
  } else {
    cursorSlug = null;
  }
}

function moveCursor(delta, rows) {
  if (!rows.length) return;
  const current = cursorIndexIn(rows);
  const next = current < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, current + delta));
  highlightCursor(rows, next);
}

function cursorRow(rows) {
  if (!rows.length) return null;
  let index = cursorIndexIn(rows);
  if (index < 0) { index = 0; highlightCursor(rows, index); }
  return rows[index];
}

export function resetCursor() {
  cursorSlug = null;
  document.querySelectorAll(".gtd-row.row-cursor").forEach((r) => r.classList.remove("row-cursor"));
}

function clickIn(rows, selector) {
  const row = cursorRow(rows);
  if (!row) return;
  const el = row.querySelector(selector);
  if (el) el.click();
}

function toggleDone(rows) {
  const row = cursorRow(rows);
  if (!row) return;
  const cb = row.querySelector(".done-checkbox input");
  if (cb) cb.click();
}

function focusCapture() {
  const input = main() && main().querySelector(".quick-add-input");
  if (input) { input.focus(); input.scrollIntoView({ block: "nearest" }); }
}

export function initKeyboard({ hasRiver, openTiddler, swapToEdit, closeLatestCard }) {
  function openCursor(rows, mode) {
    const row = cursorRow(rows);
    if (!row) return;
    const a = row.querySelector("a.gtd-title");
    if (!a) return;
    const href = a.getAttribute("href");
    const m = href.match(/^\/tiddler\/([^\/#?]+)$/);
    if (hasRiver() && m) {
      const opened = openTiddler(m[1]);
      if (mode === "edit") opened.then(() => swapToEdit(m[1]));
      return;
    }
    window.location.href = href + (mode === "edit" ? "/edit" : "");
  }

  document.addEventListener("keydown", (e) => {
    const t = e.target;
    const typing = /^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable;

    if (e.key === "Escape") {
      if (typing) { t.blur(); return; }
      if (closeLatestCard()) { e.preventDefault(); }
      return;
    }
    if (e.key === "/" && !typing) {
      const s = document.querySelector(".search input");
      if (s) { e.preventDefault(); s.focus(); }
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

    switch (e.key) {
      case "j": case "ArrowDown": e.preventDefault(); moveCursor(1, visibleRows()); break;
      case "k": case "ArrowUp": e.preventDefault(); moveCursor(-1, visibleRows()); break;
      case "n": clickIn(visibleRows(), ".btn-next"); break;
      case "w": clickIn(visibleRows(), ".btn-waiting"); break;
      case "f": clickIn(visibleRows(), ".btn-future"); break;
      case "a": clickIn(visibleRows(), ".btn-active"); break;
      case "s": clickIn(visibleRows(), ".btn-someday"); break;
      case "d": case "x": toggleDone(visibleRows()); break;
      case "e": openCursor(visibleRows(), "edit"); break;
      case "o": case "Enter": openCursor(visibleRows(), "view"); break;
      case "c": e.preventDefault(); focusCapture(); break;
    }
  });
}
