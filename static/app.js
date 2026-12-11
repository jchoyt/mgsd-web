/*
 * The story river SPA (see CLAUDE.md). "/" is the whole app now — a shell
 * that renders entirely client-side from the inlined boot doc and the URL
 * hash (see static/js/store.js). The client store is the sole writer:
 * every mutation goes through static/js/actions.js straight into
 * store.mutate() — no server round-trip for the mutation itself. Disk is
 * only touched in bulk, via store.save() (PUT /api/doc), wired to the
 * sidebar Save button and to logout. account.html/admin.html are the only
 * pages still server-rendered (account's own mutations, and admin, are out
 * of scope for this migration — see CLAUDE.md).
 */
import { render, html } from "./vendor/lit-html/lit-html.js";
import * as store from "./js/store.js";
import * as doc from "./js/doc.js";
import { homeView } from "./js/render/home.js";
import { tiddlerCardView } from "./js/render/tiddlerCard.js";
import { editCardView } from "./js/render/editCard.js";
import {
  dashboardView, actionsView, projectsView, ticklersView, cleanupView, tiddlerListView, settingsView, aboutView,
} from "./js/render/dashboards.js";
import * as actions from "./js/actions.js";
import * as gtd from "./js/gtd.js";

(function () {
  "use strict";

  var activeContext = "";   // current context filter ("" = show all), kept across refreshes
  // Keyboard row cursor, tracked by the tiddler slug under it rather than a raw
  // index into visibleRows(). Rows come from every visible .gtd-row on the page
  // (home included, whenever it's one of the open cards), a list whose
  // length and order changes whenever a card opens/closes or a status
  // change removes a row from one of the panels — a plain index goes stale
  // across any of those and ends up highlighting (or acting on) the wrong
  // row. null = no cursor yet, or the previously-cursored row no longer
  // exists.
  var cursorSlug = null;

  function main() { return document.querySelector("main.content"); }

  // --- dirty tracking / explicit save ----------------------------------
  // `dirty` mirrors store.isDirty(): false on boot (a fresh load always
  // boots from the doc PUT/save last left on disk, so there's nothing
  // unsaved yet — see store.js's init()), set by the store.onChange
  // subscription below whenever any mutation lands, cleared on a
  // successful Save.
  var dirty = false;

  function saveButton() { return document.querySelector(".sidebar-save"); }

  function updateSaveButton() {
    var btn = saveButton();
    if (btn) btn.classList.toggle("has-changes", dirty);
  }

  function markDirty() { dirty = true; updateSaveButton(); }
  function clearDirty() { dirty = false; updateSaveButton(); }

  // A save conflict (409: someone/something else saved since this tab
  // loaded its copy — e.g. another tab, or a reconnect after an expired
  // session) always offers a way out that can't lose data, alongside the
  // two that pick a side. This app has no custom modal UI (see CLAUDE.md),
  // so it's a native prompt() rather than a designed dialog.
  async function resolveConflict(err) {
    var choice = (window.prompt(
      "Couldn't save — this document changed elsewhere (maybe another tab) and is now at rev " + err.serverRev + ".\n\n" +
      "Type one of these and press OK:\n" +
      "  reload — discard your local changes and load the newer version\n" +
      "  overwrite — save your version over theirs anyway (loses their changes)\n" +
      "  download — download your version as a backup first, then decide\n",
      "download"
    ) || "").trim().toLowerCase();

    if (choice === "download") {
      downloadDocBlob(store.getDoc(), store.getUser());
      return resolveConflict(err);  // ask again now that a backup exists
    }
    if (choice === "reload") { location.reload(); return false; }
    if (choice === "overwrite") { store.overwriteRev(err.serverRev); return true; }
    return false;  // cancelled or unrecognized: leave it unsaved
  }

  // Runs store.save(), handling auth/conflict/other failures. Returns true
  // on a successful save (including one that resolved a conflict).
  async function attemptSave() {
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

  function initSaveButton() {
    var btn = saveButton();
    if (!btn) return;
    btn.addEventListener("click", async function () {
      if (await attemptSave()) { clearDirty(); flashSaved(); }
    });
  }

  // Brief "saved" confirmation, appended to <body> so it survives the main swap.
  function flashSaved() {
    var el = document.createElement("div");
    el.className = "save-flash";
    el.textContent = "saved ✓";
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.classList.add("show"); });
    setTimeout(function () {
      el.classList.remove("show");
      setTimeout(function () { el.remove(); }, 300);
    }, 1200);
  }

  // --- context filter (client-side) ------------------------------------

  function setContext(ctx) {
    activeContext = ctx;
    applyContextFilter();
  }

  function applyContextFilter() {
    var m = main();
    if (!m) return;
    m.querySelectorAll(".ctx-chip").forEach(function (chip) {
      chip.classList.toggle("active", chip.dataset.context === activeContext);
    });
    m.querySelectorAll(".gtd-row[data-contexts]").forEach(function (row) {
      var ctxs = (row.dataset.contexts || "").split("|").filter(Boolean);
      var show = !activeContext || ctxs.indexOf(activeContext) !== -1;
      row.classList.toggle("filtered-out", !show);
    });
  }

  // --- keyboard ---------------------------------------------------------

  function visibleRows() {
    var m = main();
    if (!m) return [];
    return Array.prototype.filter.call(m.querySelectorAll(".gtd-row"), function (r) {
      return !r.classList.contains("filtered-out") && r.offsetParent !== null;
    });
  }

  // Where cursorSlug currently sits in `rows`, or -1 if it's unset or that
  // row isn't in the list anymore (closed card, filtered out, or removed by
  // a status change).
  function cursorIndexIn(rows) {
    if (cursorSlug == null) return -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].dataset.slug === cursorSlug) return i;
    }
    return -1;
  }

  function highlightCursor(rows, index) {
    document.querySelectorAll(".gtd-row.row-cursor").forEach(function (r) {
      r.classList.remove("row-cursor");
    });
    var row = rows[index];
    if (row) { row.classList.add("row-cursor"); cursorSlug = row.dataset.slug || null; row.scrollIntoView({ block: "nearest" }); }
    else { cursorSlug = null; }
  }

  function moveCursor(delta, rows) {
    if (!rows.length) return;
    var current = cursorIndexIn(rows);
    var next = current < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, current + delta));
    highlightCursor(rows, next);
  }

  function cursorRow(rows) {
    if (!rows.length) return null;
    var index = cursorIndexIn(rows);
    if (index < 0) { index = 0; highlightCursor(rows, index); }
    return rows[index];
  }

  // Opening or closing a card changes which rows exist well beyond whatever
  // the cursor was last on — start the next j/k fresh rather than resuming
  // at a position that may now point at an unrelated row.
  function resetCursor() {
    cursorSlug = null;
    document.querySelectorAll(".gtd-row.row-cursor").forEach(function (r) {
      r.classList.remove("row-cursor");
    });
  }

  function clickIn(rows, selector) {
    var row = cursorRow(rows);
    if (!row) return;
    var el = row.querySelector(selector);
    if (el) el.click();
  }

  function toggleDone(rows) {
    var row = cursorRow(rows);
    if (!row) return;
    var cb = row.querySelector(".done-checkbox input");
    // .click() toggles .checked AND dispatches 'change' — works whether the
    // checkbox is a legacy form control (form.requestSubmit() via its own
    // change listener) or a client-rendered one with a lit @change binding
    // and no enclosing <form> at all.
    if (cb) cb.click();
  }

  function openCursor(rows, mode) {
    var row = cursorRow(rows);
    if (!row) return;
    var a = row.querySelector("a.gtd-title");
    if (!a) return;
    var href = a.getAttribute("href");
    var m = href.match(/^\/tiddler\/([^\/#?]+)$/);
    if (river && m) {  // open into the river; for edit, swap to the editor once it's in
      var opened = openTiddler(m[1]);
      if (mode === "edit") opened.then(function () { swapToEdit(m[1]); });
      return;
    }
    window.location.href = href + (mode === "edit" ? "/edit" : "");
  }

  // Closes the most recently opened card — now the last one in the river,
  // since new cards land at the bottom (see insertCard).
  function closeLatestCard() {
    var card = river && river.lastElementChild;
    if (!card) return;
    if (card.dataset.slug) closeCard(card.dataset.slug);
    else removeWithAnim(card, function () { commitState(true); });
  }

  function focusCapture() {
    var input = main() && main().querySelector(".quick-add-input");
    if (input) { input.focus(); input.scrollIntoView({ block: "nearest" }); }
  }

  function onKey(e) {
    var t = e.target;
    var typing = /^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable;

    if (e.key === "Escape") {
      if (typing) { t.blur(); return; }
      if (river && river.lastElementChild) { e.preventDefault(); closeLatestCard(); return; }
      return;
    }
    if (e.key === "/" && !typing) {
      var s = document.querySelector(".search input");
      if (s) { e.preventDefault(); s.focus(); }
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

    var rows = visibleRows();
    switch (e.key) {
      case "j": case "ArrowDown": e.preventDefault(); moveCursor(1, rows); break;
      case "k": case "ArrowUp": e.preventDefault(); moveCursor(-1, rows); break;
      case "n": clickIn(rows, ".btn-next"); break;
      case "w": clickIn(rows, ".btn-waiting"); break;
      case "f": clickIn(rows, ".btn-future"); break;
      case "a": clickIn(rows, ".btn-active"); break;
      case "s": clickIn(rows, ".btn-someday"); break;
      case "d": case "x": toggleDone(rows); break;
      case "e": openCursor(rows, "edit"); break;
      case "o": case "Enter": openCursor(rows, "view"); break;
      case "c": e.preventDefault(); focusCapture(); break;
    }
  }

  // --- sidebar tag cloud --------------------------------------------------
  // Document-derived, so there's nothing for the server to render (see
  // base.html) — appears on every authenticated page (river or a full-page
  // account/admin load), not just "/", so this runs unconditionally at boot
  // rather than only inside initRiver().
  function renderSidebarTags() {
    var list = document.getElementById("sidebar-tags");
    var d = store.getDoc();
    if (!list || !d) return;
    var counts = doc.allTags(d.tiddlers);
    var tags = Object.keys(counts).sort();
    render(html`
      ${tags.length ? tags.map(function (tag) { return html`
        <li><a href="/tag/${tag}">${tag} <span class="count">${counts[tag]}</span></a></li>
      `; }) : html`<li class="muted">no tags yet</li>`}
    `, list);
  }

  // --- story river (SPA) ------------------------------------------------
  // The home page holds #river, a stack of open cards — home (url "/") is
  // just one of them, defaulting to open when the hash is empty (see
  // reconcile()) but otherwise an ordinary card: movable, closable, no
  // pinned position. Clicking a tiddler link opens it as a card at the
  // bottom; the open set lives in the URL hash so reload restores it. A
  // card's own forms (autosave widgets, status buttons) re-render just
  // that card instead of the whole page.

  var river = null;
  var HOME_TOKEN = "~" + encodeURIComponent("/");

  function riverCard(slug) {
    return river && river.querySelector('.river-card[data-slug="' + slug + '"]');
  }

  // Insert a new card at the bottom (newest-last) with a one-shot enter
  // animation. The class is cleared on a timer (not animationend/rAF) so
  // the card is never left hidden if animations don't run (background tab,
  // reduced-motion, headless).
  function insertCard(card) {
    river.appendChild(card);
    card.classList.add("card-enter");
    setTimeout(function () { card.classList.remove("card-enter"); }, 260);
    resetCursor();
  }

  // Swap card with its previous/next sibling among the river's direct
  // children (delta -1/+1). No-ops silently at either end — the up/down
  // buttons are hidden there anyway (see #river > .river-card:first-child /
  // :last-child in style.css), so this is just a safety backstop.
  function moveCard(card, delta) {
    var siblings = Array.prototype.slice.call(river.querySelectorAll(":scope > .river-card"));
    var idx = siblings.indexOf(card);
    if (idx < 0) return;
    var targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;
    if (delta < 0) river.insertBefore(card, siblings[targetIdx]);
    else river.insertBefore(card, siblings[targetIdx].nextElementSibling);
    commitState(false);
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  // Fade a card out, then remove it and run `done`.
  function removeWithAnim(card, done) {
    var finished = false;
    function finish() { if (finished) return; finished = true; if (card.parentNode) card.remove(); if (done) done(); }
    card.classList.add("card-leave");
    card.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 300);
    resetCursor();
  }

  // Each open card serializes to a token: a slug for a tiddler, or "~" + encoded
  // url for a view card (dashboard/list). The token list (top→bottom) is the URL
  // hash, so the river state is a permalink and back/forward step through it.
  function cardToken(card) {
    if (card.dataset.url) return "~" + encodeURIComponent(card.dataset.url);
    return card.dataset.slug || "";
  }

  function commitState(push) {
    var tokens = Array.prototype.map.call(river.querySelectorAll(".river-card"), cardToken).filter(Boolean);
    var url = location.pathname + location.search + (tokens.length ? "#" + tokens.join(";") : "");
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }

  async function cardForToken(tok) {
    if (tok.charAt(0) === "~") {
      var vurl = decodeURIComponent(tok.slice(1));
      var vc = buildViewCard(vurl);
      if (vc) return vc;
      var body = await viewCardBody(vurl);
      if (body == null) return null;
      vc = document.createElement("div");
      vc.className = "river-card view-card";
      vc.dataset.url = vurl;
      vc.innerHTML = body;
      bindViewCard(vc);
      return vc;
    }
    return buildTiddlerCard(tok);
  }

  // Rebuild the river to match the URL hash — on initial load and on
  // back/forward. An empty hash defaults to just the home card, so a bare
  // "/" (or a session where everything's been closed) isn't blank.
  async function reconcile() {
    var tokens = location.hash.replace(/^#/, "").split(/[;:]/).filter(Boolean);
    if (!tokens.length) tokens = [HOME_TOKEN];
    var have = {};
    Array.prototype.forEach.call(river.querySelectorAll(".river-card"), function (c) { have[cardToken(c)] = c; });
    Object.keys(have).forEach(function (tok) { if (tokens.indexOf(tok) === -1) have[tok].remove(); });
    var prev = null;
    for (var i = 0; i < tokens.length; i++) {
      var card = have[tokens[i]] || await cardForToken(tokens[i]);
      if (!card) continue;
      if (prev) { if (prev.nextElementSibling !== card) river.insertBefore(card, prev.nextElementSibling); }
      else { if (river.firstElementChild !== card) river.insertBefore(card, river.firstElementChild); }
      prev = card;
    }
    resetCursor();
  }

  // Client-rendered tiddler card (see static/js/render/tiddlerCard.js). Its
  // mutation controls (@click/@change) persist-then-mirror via
  // static/js/actions.js directly — no <form>, no bindCard step needed. The
  // template's root is the <article>, not the .river-card wrapper: that
  // wrapper is created/kept once here so re-renders (refreshCard) render
  // INTO the same live element, giving lit-html's diffing something to
  // diff against (preserving scroll/focus) instead of replacing wholesale.
  function renderTiddlerCardInto(container, t) {
    var slug = t.slug;
    render(tiddlerCardView(t, store.getDoc().tiddlers, {
      onClose: function () { closeCard(slug); },
      onMoveUp: function () { moveCard(container, -1); },
      onMoveDown: function () { moveCard(container, 1); },
    }), container);
  }

  function buildTiddlerCard(slug) {
    var t = store.getDoc().tiddlers.find(function (td) { return td.slug === slug; });
    if (!t) return null;
    var card = document.createElement("div");
    card.className = "river-card";
    card.dataset.slug = slug;
    renderTiddlerCardInto(card, t);
    return card;
  }

  async function refreshCard(slug) {
    var card = riverCard(slug);
    if (!card) return;
    var t = store.getDoc().tiddlers.find(function (td) { return td.slug === slug; });
    if (!t) { closeCard(slug); return; }  // deleted elsewhere — drop the card, don't render nothing
    renderTiddlerCardInto(card, t);
  }

  // Inline editing: a card swaps to the vanilla editor in place and back
  // (see static/js/render/editCard.js). isNew (no slug yet) is captured in
  // the closure so save/cancel/close know whether to drop the card or
  // return to a view card.
  function renderEditCard(container, t, prefillTags) {
    var isNew = !t;
    function closeEdit() {
      if (isNew) removeWithAnim(container, function () { commitState(true); });
      else swapToView(t.slug);
    }
    async function handleSave(fd) {
      // actions.saveTiddler mutates the store synchronously and mints the
      // new tiddler's slug itself (no server round-trip, so no redirect to
      // follow for it anymore) — returns null only for an empty title
      // (mirrors the old server-side abort(400): nothing to do).
      var newSlug = actions.saveTiddler(fd);
      if (!newSlug) return;
      flashSaved();
      if (isNew) {
        container.dataset.slug = newSlug;
        await swapToView(newSlug);
        commitState(true);
      } else {
        await swapToView(t.slug);
      }
      await syncCards();
    }
    render(editCardView(t, store.getDoc().tiddlers, prefillTags || [], {
      onSave: handleSave,
      onCancel: closeEdit,
      onClose: closeEdit,
      onMoveUp: function () { moveCard(container, -1); },
      onMoveDown: function () { moveCard(container, 1); },
    }), container);
  }

  function buildEditCard(slug) {
    var t = store.getDoc().tiddlers.find(function (td) { return td.slug === slug; });
    if (!t) return null;
    var card = document.createElement("div");
    card.className = "river-card editing";
    card.dataset.slug = slug;
    renderEditCard(card, t, []);
    return card;
  }

  // The unsaved card has an empty data-slug, so it contributes no hash token
  // (ephemeral until saved) — see commitState's cardToken.
  function buildNewEditCard(prefillTags) {
    var card = document.createElement("div");
    card.className = "river-card editing";
    renderEditCard(card, null, prefillTags);
    return card;
  }

  function swapToEdit(slug) {
    var card = riverCard(slug);
    if (!card) return;
    var editCard = buildEditCard(slug);
    if (!editCard) return;
    card.replaceWith(editCard);
    var title = editCard.querySelector(".title-input");
    if (title) title.focus();
  }

  async function swapToView(slug) {
    var editCard = riverCard(slug);
    if (!editCard) return;
    var fresh = buildTiddlerCard(slug);
    if (!fresh) return;
    editCard.replaceWith(fresh);
  }

  // --- view cards: dashboards / lists opened into the river -------------
  // The GTD dashboards/lists/cleanup/settings render client-side (see
  // static/js/render/dashboards.js), routed by URL below — the same division
  // of routes as the Python side, minus the ones this migration hasn't
  // reached yet (account's export/delete are server-only for now), which
  // still fall back to fetching the full page and lifting its <main> out
  // (viewCardBody, below).

  function clientViewTemplate(url, container) {
    var u = new URL(url, location.origin);
    var path = u.pathname;
    var params = u.searchParams;
    var d = store.getDoc();
    var onClose = function () { removeWithAnim(container, function () { commitState(true); }); };
    var onMoveUp = function () { moveCard(container, -1); };
    var onMoveDown = function () { moveCard(container, 1); };

    if (path === "/") return homeView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/gtd") return dashboardView(d, { onClose: onClose, onContextFilter: setContext, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/gtd/actions") return actionsView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/gtd/projects") return projectsView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/gtd/ticklers") return ticklersView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/cleanup") return cleanupView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/all") return tiddlerListView(d.tiddlers, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/settings") return settingsView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/about") return aboutView({ onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });

    var tagMatch = path.match(/^\/tag\/([^\/]+)$/);
    if (tagMatch) {
      var tag = decodeURIComponent(tagMatch[1]);
      var tagged = d.tiddlers.filter(function (t) { return t.tags.indexOf(tag) !== -1; });
      return tiddlerListView(tagged, { activeTag: tag, onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    }
    if (path === "/search") {
      var q = (params.get("q") || "").trim().toLowerCase();
      var results = q ? d.tiddlers.filter(function (t) {
        return t.title.toLowerCase().indexOf(q) !== -1 || t.body.toLowerCase().indexOf(q) !== -1;
      }) : [];
      return tiddlerListView(results, { searchQuery: q, onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    }
    return null;
  }

  // Renders url's client view into container if it's a known route; returns
  // false (leaving container untouched) for anything not yet ported, so the
  // caller can fall back to the legacy fetch-and-lift path.
  function renderClientViewCard(container, url) {
    var tpl = clientViewTemplate(url, container);
    if (tpl == null) return false;
    render(tpl, container);
    return true;
  }

  function buildViewCard(url) {
    var container = document.createElement("div");
    container.className = "river-card view-card";
    container.dataset.url = url;
    return renderClientViewCard(container, url) ? container : null;
  }

  function viewCard(url) {
    return river.querySelector('.river-card.view-card[data-url="' + url + '"]');
  }

  // Only /account still uses the server-rendered fetch-and-lift fallback;
  // allowlist it explicitly so a crafted URL hash (#~https://...) cannot
  // fetch and inject arbitrary HTML into the authenticated origin.
  var SERVER_VIEW_PATHS = { "/account": true };

  function isAllowedServerView(url) {
    try {
      var u = new URL(url, location.origin);
      return u.origin === location.origin && !!SERVER_VIEW_PATHS[u.pathname];
    } catch (e) {
      return false;
    }
  }

  async function viewCardBody(url) {
    if (!isAllowedServerView(url)) return null;
    var res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) return null;
    var doc = new DOMParser().parseFromString(await res.text(), "text/html");
    var content = doc.querySelector("main.content");
    if (!content) return null;
    // Put the close button inline with the page's own title (.page-title-row),
    // same as a tiddler's own close button sits next to its h1. Every page that
    // opens as a view card has a .page-title-row; the fallback below just keeps
    // the card closeable if a future one doesn't.
    var actions = doc.createElement("div");
    actions.className = "tiddler-actions";
    actions.innerHTML =
      '<button type="button" class="card-move-up" title="move up" aria-label="move up">↑</button>' +
      '<button type="button" class="card-move-down" title="move down" aria-label="move down">↓</button>' +
      '<button type="button" class="card-close" title="close" aria-label="close">×</button>';
    var titleRow = content.querySelector(".page-title-row");
    if (titleRow) {
      titleRow.appendChild(actions);
      return content.innerHTML;
    }
    return actions.outerHTML + content.innerHTML;
  }

  // The only remaining consumer of the fetch-and-lift fallback is /account
  // (see clientViewTemplate above) — it has no forms of its own that need
  // ajax wiring, just the close button viewCardBody synthesized onto it.
  function bindViewCard(card) {
    var close = card.querySelector(".card-close");
    if (close) close.addEventListener("click", function () { removeWithAnim(card, function () { commitState(true); }); });
    var up = card.querySelector(".card-move-up");
    if (up) up.addEventListener("click", function () { moveCard(card, -1); });
    var down = card.querySelector(".card-move-down");
    if (down) down.addEventListener("click", function () { moveCard(card, 1); });
  }

  async function refreshViewCard(url) {
    var card = viewCard(url);
    if (!card) return;
    if (renderClientViewCard(card, url)) { applyContextFilter(); return; }
    var body = await viewCardBody(url);
    if (body == null) return;
    card.innerHTML = body;
    bindViewCard(card);
    applyContextFilter();
  }

  // Re-render every open card — tiddler cards from the store, view cards
  // (dashboards/lists — not yet client-rendered) still from the server — so
  // a change made on one shows up on any other card displaying the same
  // tiddler: the classic case being a tiddler open as its own card while a
  // dashboard listing it is also open. Cards mid-edit are skipped so an
  // in-progress edit isn't thrown away. Each card is looked up live by
  // slug/url inside refreshCard/refreshViewCard, so replacing one never
  // invalidates the others.
  async function syncCards() {
    if (!river) return;
    var cards = Array.prototype.slice.call(river.querySelectorAll(".river-card"));
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (c.classList.contains("editing")) continue;
      if (c.dataset.slug) await refreshCard(c.dataset.slug);
      else if (c.dataset.url) await refreshViewCard(c.dataset.url);
    }
  }

  async function openViewCard(url) {
    if (!river) {
      // No river on this page (a dashboard/list loaded as a full page, e.g. by
      // direct URL). Reopen on "/" with this card focused at the bottom; if
      // the current page is itself a dashboard/list, carry it along as a
      // card above it so it flows up instead of just vanishing.
      var current = location.pathname + location.search;
      var tokens = [];
      if (current !== url && /^\/(gtd|cleanup|tag|search|all|settings|account)(\/|\?|$)/.test(current)) {
        tokens.push("~" + encodeURIComponent(current));
      }
      tokens.push("~" + encodeURIComponent(url));
      location.href = "/#" + tokens.join(";");
      return;
    }
    var existing = viewCard(url);
    if (existing) { river.appendChild(existing); existing.scrollIntoView({ block: "start", behavior: "smooth" }); commitState(false); return; }
    var card = buildViewCard(url);
    if (card) {
      insertCard(card);
      commitState(true);
      card.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    var body = await viewCardBody(url);
    if (body == null) return;
    card = document.createElement("div");
    card.className = "river-card view-card";
    card.dataset.url = url;
    card.innerHTML = body;
    insertCard(card);
    bindViewCard(card);
    commitState(true);
    card.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function openTiddler(slug) {
    if (!river) { location.href = "/#" + slug; return; }
    var existing = riverCard(slug);
    if (existing) { river.appendChild(existing); existing.scrollIntoView({ block: "start", behavior: "smooth" }); commitState(false); return; }
    var card = buildTiddlerCard(slug);
    if (!card) return;
    insertCard(card);
    commitState(true);
    card.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  function closeCard(slug) {
    var card = riverCard(slug);
    if (card) removeWithAnim(card, function () { commitState(true); });
  }

  // Open the new-tiddler editor as a card at the bottom of the river. The
  // unsaved card has an empty data-slug, so it contributes no hash token
  // (ephemeral until saved); on save, renderEditCard's handleSave swaps it
  // for the new tiddler's view card.
  function openNewCard(url) {
    if (!river) { location.href = url; return; }
    var params = new URL(url, location.origin).searchParams;
    var prefillTags = gtd.prefillTagsForNew(params.get("type") || "", params.get("tags") || "");
    var editCard = buildNewEditCard(prefillTags);
    insertCard(editCard);
    editCard.scrollIntoView({ block: "start", behavior: "smooth" });
    var title = editCard.querySelector(".title-input");
    if (title) title.focus();
  }

  // The "+" quick-create flow (matches the original MonkeyGTD's newSavedTiddler
  // button): a single-field browser prompt() for a title, nothing else. OK/Enter
  // with text creates the tiddler and opens its card in the river; Cancel or Esc
  // — which the native prompt() already treats identically, returning null —
  // creates nothing. Every "+" link uses this now, typed or not — prefillTags
  // is [] for a bare "+ new tiddler", which both skips prefilling any tags and
  // falls the prompt's label back to "tiddler" (see below).
  function promptQuickCreate(prefillTags) {
    var typeTag = gtd.TYPE_TAGS.find(function (tt) { return prefillTags.includes(tt); });
    var label = typeTag ? typeTag.toLowerCase() : "tiddler";
    var title = window.prompt("Enter name for new " + label + ":", "");
    if (!title) return; // null (Cancel/Esc) or empty string
    title = title.trim();
    if (!title) return;
    var slug = actions.quickAdd(title, prefillTags.join(","));
    if (slug) openTiddler(slug);
  }

  // Intercept tiddler links app-wide: open in the river instead of navigating.
  // (An /edit link is left alone so it still opens the vanilla editor for now.)
  function initLinkInterception() {
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      var a = e.target.closest('a[href]');
      if (!a) return;
      // Native-download links (e.g. the account data export) and links that
      // opt into a new tab must reach the browser untouched — the SPA router
      // would otherwise fetch them as a view card and swallow the download.
      if (a.hasAttribute("download") || a.target) return;
      var href = a.getAttribute("href");
      // home link → open (or refocus) home as an ordinary river card, same as
      // any dashboard link below, instead of a full navigation (which would
      // reload the page, drop the river, and trip the unsaved-changes
      // warning). When there's no river on the page (a full-page fallback),
      // fall through and navigate.
      if (href === "/" && river) { e.preventDefault(); openViewCard("/"); return; }
      // "edit" on a river card → edit inline instead of navigating to the editor page
      var em = href.match(/^\/tiddler\/([^\/#?]+)\/edit$/);
      if (em && river && a.closest(".river-card")) { e.preventDefault(); swapToEdit(em[1]); return; }
      // tiddler link → open in the river
      var m = href.match(/^\/tiddler\/([^\/#?]+)$/);
      if (m) { e.preventDefault(); openTiddler(m[1]); return; }
      // new-tiddler "+" link, of any kind — sidebar, panel headers, project
      // group headers, or the bare "+ new tiddler"/"create your first
      // tiddler" links with no type at all: prompt for just the title and
      // create+open immediately (see promptQuickCreate). gtd.prefillTagsForNew
      // returns [] when there's no type/tags to prefill, which is exactly
      // what a plain untyped tiddler needs, and promptQuickCreate's label
      // falls back to "tiddler" for an empty tag list — matching the
      // reference's own generic "Enter name for new tiddler:" prompt.
      if (/^\/new(\/|\?|$)/.test(href)) {
        e.preventDefault();
        var newParams = new URL(href, location.origin).searchParams;
        promptQuickCreate(gtd.prefillTagsForNew(newParams.get("type") || "", newParams.get("tags") || ""));
        return;
      }
      // dashboards / lists / settings → open as a view card in the river
      // (openViewCard falls back to opening the river on "/" when there's no
      // river on the current page, same as openTiddler above)
      if (!a.getAttribute("target") && /^\/(gtd|cleanup|tag|search|all|settings|account|about)(\/|\?|$)/.test(href)) {
        e.preventDefault();
        openViewCard(href);
      }
    });
  }

  // The sidebar search submits a GET to /search, which would navigate away from
  // the river. Open the results as a view card instead (openViewCard falls back
  // to opening the river on "/" when there's none on the current page). An empty
  // query is left to navigate normally.
  function initSearchForm() {
    var form = document.querySelector("form.search");
    if (!form) return;
    form.addEventListener("submit", function (e) {
      var input = form.querySelector('input[name="q"]');
      var q = input ? input.value.trim() : "";
      if (!q) return;
      e.preventDefault();
      openViewCard(form.getAttribute("action") + "?q=" + encodeURIComponent(q));
    });
  }

  // Demo accounts have no visible Save button (explicit save doesn't fit an
  // account that's deleted on logout anyway) — autosave on a short debounce
  // instead, so a demo's work survives a reload mid-session. Coalesces
  // rapid successive mutations into one PUT; best-effort (a failed
  // autosave just tries again on the next mutation, no user-facing error —
  // this is a convenience, not a guarantee, for an ephemeral account).
  var demoAutosaveTimer = null;
  function scheduleDemoAutosave() {
    var user = store.getUser();
    if (!user || !user.is_demo) return;
    if (demoAutosaveTimer) clearTimeout(demoAutosaveTimer);
    demoAutosaveTimer = setTimeout(function () {
      demoAutosaveTimer = null;
      store.save().then(clearDirty).catch(function () {});
    }, 2000);
  }

  function initRiver() {
    river = document.getElementById("river");
    initLinkInterception();  // links work from any page (dashboards → /#slug)
    initSearchForm();
    if (river) {
      // syncCards() re-renders every open river card (home included, once
      // reconcile() has built it in) — one subscription covers "keep
      // everything visible in sync" for any mutation, from any actions.js
      // call anywhere in the app (the store's only writer now).
      // markDirty()/renderSidebarTags() here too, since there's no other
      // write path left to hang them off of.
      store.onChange(function () { markDirty(); syncCards(); renderSidebarTags(); scheduleDemoAutosave(); });
      reconcile();  // build the river from the URL (defaults to home when empty)
      window.addEventListener("popstate", function () { reconcile(); });  // back/forward
    }
  }

  // Sidebar tabs — remember the active tab across full-page navigations.
  function initSidebarTabs() {
    var tabs = document.querySelectorAll(".sidebar-tab");
    if (!tabs.length) return;
    function activate(name) {
      document.querySelectorAll(".sidebar-tab").forEach(function (t) {
        t.classList.toggle("active", t.dataset.tab === name);
      });
      document.querySelectorAll(".sidebar-panel").forEach(function (p) {
        p.classList.toggle("active", p.dataset.panel === name);
      });
      try { sessionStorage.setItem("sidebarTab", name); } catch (e) {}
    }
    tabs.forEach(function (t) {
      t.addEventListener("click", function () { activate(t.dataset.tab); });
    });
    var saved;
    try { saved = sessionStorage.getItem("sidebarTab"); } catch (e) {}
    if (saved) activate(saved);
  }

  // Warn before leaving with changes that live only in this browser tab.
  window.addEventListener("beforeunload", function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  // Save before signing out so a dirty tab doesn't silently lose work —
  // best-effort: a failed save still lets the user log out (rather than
  // trap them on the page) but warns them first. A demo account's doc is
  // deleted on logout regardless, so there's nothing worth saving for it.
  function initLogout() {
    document.querySelectorAll(".logout-form").forEach(function (form) {
      form.addEventListener("submit", async function (e) {
        var user = store.getUser();
        if (!user || user.is_demo || !store.isDirty()) return;
        e.preventDefault();
        var saved = await attemptSave();  // same reload/overwrite/download flow as the Save button
        if (!saved && !confirm("Your changes weren't saved. Sign out anyway and lose them?")) return;
        // Either way we're proceeding with the navigation now — clear dirty
        // first, or the beforeunload guard's native "Leave site?" dialog
        // blocks form.submit() right back (it reads this local flag, not
        // store.isDirty()).
        clearDirty();
        form.submit();
      });
    });
  }

  // The account page's data export: a client-side Blob download of the
  // whole document (replaces the old server /account/export route — the
  // server no longer holds a separate in-memory copy for it to serve, and
  // this can include not-yet-saved edits the same way that route promised
  // to). Delegated so it works whether the button arrived via a direct
  // full-page load of /account or was fetched into a river view card.
  // Also reused by the save-conflict flow's "download mine" option below.
  function downloadDocBlob(d, user) {
    if (!d) return;
    var blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = (user ? user.username : d.username || "export") + "-mgsd.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function initAccountExport() {
    document.addEventListener("click", function (e) {
      if (e.target.closest(".nav-placeholder")) { e.preventDefault(); return; }
      if (!e.target.closest(".account-export-btn")) return;
      downloadDocBlob(store.getDoc(), store.getUser());
    });
    document.addEventListener("submit", function (e) {
      var msg = e.target && e.target.dataset && e.target.dataset.confirm;
      if (msg && !window.confirm(msg)) e.preventDefault();
    });
    document.addEventListener("change", function (e) {
      if (e.target && e.target.classList.contains("admin-role-select") && e.target.form) {
        e.target.form.requestSubmit();
      }
    });
  }

  store.init();  // load the boot doc, if this page rendered one (see base.html)
  document.addEventListener("keydown", onKey);
  applyContextFilter();
  renderSidebarTags();
  initSidebarTabs();
  initRiver();
  initSaveButton();
  initLogout();
  initAccountExport();
  updateSaveButton();  // reflect dirty state on load (false unless store.init() left something odd)
})();
