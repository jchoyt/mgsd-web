/*
 * The story river SPA (see CLAUDE.md). The client store (static/js/store.js)
 * is the sole writer: every client-rendered view's mutation goes through
 * static/js/actions.js straight into store.mutate() — no server round-trip
 * for the mutation itself. Disk is only touched in bulk, via store.save()
 * (PUT /api/doc), wired to the sidebar Save button and to logout.
 *
 * A handful of legacy server-rendered forms (ajax-form, from the templates
 * this migration hasn't deleted yet) are still reachable by a *direct* URL
 * outside the river — their POST routes are now locked to 409 server-side
 * (app.py), so ajaxSubmit below just reports the failure rather than
 * pretending it worked. Gone once the dead server surface is deleted.
 */
import { render } from "./vendor/lit-html/lit-html.js";
import * as store from "./js/store.js";
import { homeView } from "./js/render/home.js";
import { tiddlerCardView } from "./js/render/tiddlerCard.js";
import { editCardView } from "./js/render/editCard.js";
import {
  dashboardView, actionsView, projectsView, ticklersView, cleanupView, tiddlerListView, settingsView,
} from "./js/render/dashboards.js";
import * as actions from "./js/actions.js";
import * as gtd from "./js/gtd.js";

(function () {
  "use strict";

  var activeContext = "";   // current context filter ("" = show all), kept across refreshes
  var cursorIndex = -1;     // keyboard row cursor into the visible rows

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

  function initSaveButton() {
    var form = document.querySelector(".sidebar-save-form");
    if (!form) return;
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      try {
        await store.save();
      } catch (err) {
        if (err.code === "unauthenticated") {
          alert("Your session has expired — log in again to save. Your changes are kept in this tab until then.");
        } else if (err.code === "conflict") {
          alert("Couldn't save: this document changed elsewhere since you loaded it (maybe another tab). Reload to get the latest version before trying again — this save was rejected rather than risk overwriting it.");
        } else {
          alert("Save failed: " + err.message);
        }
        return;
      }
      clearDirty();
      flashSaved();
    });
  }

  // --- in-place submit + refresh ---------------------------------------
  // The only remaining users of this are legacy server-rendered forms
  // (ajax-form) on pages this migration hasn't deleted yet, reachable only
  // by a direct URL outside the river — see the file header comment.

  async function ajaxSubmit(form) {
    var refocusPanel = form.classList.contains("quick-add-form") ? form.dataset.panel : null;
    var flash = form.classList.contains("gtd-widgets");  // field widgets: confirm the autosave
    var fd = new FormData(form);
    var res;
    try {
      res = await fetch(form.action, { method: "POST", body: fd });
    } catch (err) {
      form.submit();  // network hiccup: fall back to a normal submit
      return;
    }
    if (!res.ok) {
      alert("This page can no longer save changes directly — go to the home page to use the current app.");
      return;
    }
    markDirty();
    if (flash) flashSaved();
    await refreshMain(refocusPanel);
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

  // Re-fetch the current page and swap in its <main>, so the DOM reflects the
  // change without a navigation (window scroll position is preserved).
  async function refreshMain(refocusPanel) {
    var res = await fetch(window.location.href, { headers: { "X-Requested-With": "fetch" } });
    var doc = new DOMParser().parseFromString(await res.text(), "text/html");
    var fresh = doc.querySelector("main.content");
    if (!fresh) { window.location.reload(); return; }
    main().replaceWith(fresh);
    // On "/", <main> holds #river; replacing it detaches the old node, so
    // re-point `river` at the fresh one (the home view's forms live in #river-empty
    // and route through here). No cards are open when the home view is showing, so
    // nothing is lost. Elsewhere there's no #river and this is just null.
    river = document.getElementById("river");
    if (river) updateEmpty();
    bindMain();
    applyContextFilter();
    if (refocusPanel) {
      var input = main().querySelector('.quick-add-form[data-panel="' + refocusPanel + '"] .quick-add-input');
      if (input) input.focus();
    }
    var rows = visibleRows();
    if (cursorIndex >= 0 && rows.length) {
      cursorIndex = Math.min(cursorIndex, rows.length - 1);
      highlightCursor(rows);
    }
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

  function highlightCursor(rows) {
    document.querySelectorAll(".gtd-row.row-cursor").forEach(function (r) {
      r.classList.remove("row-cursor");
    });
    var row = rows[cursorIndex];
    if (row) { row.classList.add("row-cursor"); row.scrollIntoView({ block: "nearest" }); }
  }

  function moveCursor(delta, rows) {
    if (!rows.length) return;
    cursorIndex = Math.max(0, Math.min(rows.length - 1, (cursorIndex < 0 ? 0 : cursorIndex + delta)));
    highlightCursor(rows);
  }

  function cursorRow(rows) {
    if (!rows.length) return null;
    if (cursorIndex < 0) { cursorIndex = 0; highlightCursor(rows); }
    return rows[cursorIndex];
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

  function closeTopCard() {
    var card = river && river.firstElementChild;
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
      if (river && river.firstElementChild) { e.preventDefault(); closeTopCard(); return; }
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

  // --- wiring -----------------------------------------------------------

  function bindMain() {
    var m = main();
    if (!m) return;
    // On the river page the home working view lives in #river-empty and is
    // client-rendered (see renderHomeView) — its own re-render handles
    // whatever bindMain would otherwise wire up here. Skip it.
    var onRiver = !!document.getElementById("river");
    m.querySelectorAll("form.ajax-form").forEach(function (f) {
      if (f.closest(".river-card")) return;  // river cards handle their own submits
      if (onRiver && f.closest("#river-empty")) return;  // home view: client-rendered
      f.addEventListener("submit", function (e) {
        if (e.defaultPrevented) return;  // an onsubmit confirm() said Cancel
        e.preventDefault();
        ajaxSubmit(f);
      });
    });
    m.querySelectorAll(".ctx-chip").forEach(function (chip) {
      if (onRiver && chip.closest("#river-empty")) return;  // home view: client-rendered
      chip.addEventListener("click", function () { setContext(chip.dataset.context); });
    });
  }

  // --- home working view (river's pinned bottom panel) -----------------
  // #river-empty stays visible below the river. It's rendered client-side
  // from the store (see static/js/render/home.js) — renderHomeView() re-runs
  // on load and whenever the store changes (store.onChange, wired in
  // initRiver), from any actions.js mutation anywhere in the app. No fetch
  // involved.

  // river.html still server-renders _home.html today (that leftover markup
  // is removed once the server routes it replaces are deleted, later in the
  // migration). lit-html's render() doesn't clear pre-existing static markup
  // on its first call into a container — it just appends its own tracked
  // nodes alongside it — so that server-rendered copy must be wiped once, up
  // front, or the home view would visibly double up.
  var homeViewCleared = false;

  function renderHomeView() {
    var empty = document.getElementById("river-empty");
    if (!empty) return;
    if (!homeViewCleared) { empty.innerHTML = ""; homeViewCleared = true; }
    render(homeView(store.getDoc(), { onClose: function () { homeClosed = true; updateEmpty(); } }), empty);
    applyContextFilter();  // reapply any active context filter to the fresh rows
  }

  function refreshHome() {
    if (!river) return;
    renderHomeView();
  }

  // --- story river (SPA) ------------------------------------------------
  // The home page holds #river, a stack of open tiddler cards. Clicking a
  // tiddler link opens it as a card on top; the open set lives in the URL hash
  // so reload restores it. A card's own forms (autosave widgets, status
  // buttons) re-render just that card instead of the whole page.

  var river = null;
  var homeClosed = false;  // only set by the home card's own × (never auto-hidden)

  function riverCard(slug) {
    return river && river.querySelector('.river-card[data-slug="' + slug + '"]');
  }

  function updateEmpty() {
    // The home working view stays pinned below the river: opening/closing other
    // cards never hides it (cards just stack on top). It's only hidden when the
    // user explicitly closes it via its own × (homeClosed); the "home" link
    // re-opens it.
    var empty = document.getElementById("river-empty");
    if (empty) empty.style.display = homeClosed ? "none" : "";
  }

  // Insert a new card at the top with a one-shot enter animation. The class is
  // cleared on a timer (not animationend/rAF) so the card is never left hidden
  // if animations don't run (background tab, reduced-motion, headless).
  function insertTop(card) {
    river.insertBefore(card, river.firstChild);
    card.classList.add("card-enter");
    setTimeout(function () { card.classList.remove("card-enter"); }, 260);
  }

  // Fade a card out, then remove it and run `done`.
  function removeWithAnim(card, done) {
    var finished = false;
    function finish() { if (finished) return; finished = true; if (card.parentNode) card.remove(); if (done) done(); }
    card.classList.add("card-leave");
    card.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 300);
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
    updateEmpty();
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

  // Rebuild the river to match the URL hash — on initial load and on back/forward.
  async function reconcile() {
    var tokens = location.hash.replace(/^#/, "").split(/[;:]/).filter(Boolean);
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
    updateEmpty();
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

    if (path === "/gtd") return dashboardView(d, { onClose: onClose, onContextFilter: setContext });
    if (path === "/gtd/actions") return actionsView(d, { onClose: onClose });
    if (path === "/gtd/projects") return projectsView(d, { onClose: onClose });
    if (path === "/gtd/ticklers") return ticklersView(d, { onClose: onClose });
    if (path === "/cleanup") return cleanupView(d, { onClose: onClose });
    if (path === "/all") return tiddlerListView(d.tiddlers, { onClose: onClose });
    if (path === "/settings") return settingsView(d, { onClose: onClose });

    var tagMatch = path.match(/^\/tag\/([^\/]+)$/);
    if (tagMatch) {
      var tag = decodeURIComponent(tagMatch[1]);
      var tagged = d.tiddlers.filter(function (t) { return t.tags.indexOf(tag) !== -1; });
      return tiddlerListView(tagged, { activeTag: tag, onClose: onClose });
    }
    if (path === "/search") {
      var q = (params.get("q") || "").trim().toLowerCase();
      var results = q ? d.tiddlers.filter(function (t) {
        return t.title.toLowerCase().indexOf(q) !== -1 || t.body.toLowerCase().indexOf(q) !== -1;
      }) : [];
      return tiddlerListView(results, { searchQuery: q, onClose: onClose });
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

  async function viewCardBody(url) {
    var res = await fetch(url);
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
    actions.innerHTML = '<button type="button" class="card-close" title="close" aria-label="close">×</button>';
    var titleRow = content.querySelector(".page-title-row");
    if (titleRow) {
      titleRow.appendChild(actions);
      return content.innerHTML;
    }
    return actions.outerHTML + content.innerHTML;
  }

  function bindViewCard(card) {
    var url = card.dataset.url;
    card.querySelectorAll("form.ajax-form").forEach(function (f) {
      f.addEventListener("submit", async function (e) {
        if (e.defaultPrevented) return;  // an onsubmit confirm() said Cancel
        e.preventDefault();
        var fd = new FormData(f);
        var res;
        try { res = await fetch(f.action, { method: "POST", body: fd }); } catch (err) { return; }
        if (!res.ok) { alert("This page can no longer save changes directly — go to the home page to use the current app."); return; }
        markDirty();
        await syncCards();
      });
    });
    card.querySelectorAll(".ctx-chip").forEach(function (chip) {
      chip.addEventListener("click", function () { setContext(chip.dataset.context); });
    });
    bindPaletteRadios(card);
    var close = card.querySelector(".card-close");
    if (close) close.addEventListener("click", function () { removeWithAnim(card, function () { commitState(true); }); });
  }

  // Settings: picking a palette applies it live (on <html>). Only reachable
  // today via a direct full-page load of /settings (the river's own
  // settingsView in dashboards.js handles this with actions.setPalette
  // instead) — /settings's POST is a locked legacy route now, so this can
  // no longer actually persist the choice; it stays for the live-preview
  // feel until the dead server surface goes away.
  function bindPaletteRadios(root) {
    root.querySelectorAll('input[name="palette"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        document.documentElement.setAttribute("data-theme", radio.value);
      });
    });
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
    await refreshHome();  // keep the pinned home working list in sync too
  }

  async function openViewCard(url) {
    if (!river) {
      // No river on this page (a dashboard/list loaded as a full page, e.g. by
      // direct URL). Reopen on "/" with this card on top; if the current page
      // is itself a dashboard/list, carry it along as a card underneath so it
      // flows down instead of just vanishing.
      var current = location.pathname + location.search;
      var tokens = ["~" + encodeURIComponent(url)];
      if (current !== url && /^\/(gtd|cleanup|tag|search|all|settings|account)(\/|\?|$)/.test(current)) {
        tokens.push("~" + encodeURIComponent(current));
      }
      location.href = "/#" + tokens.join(";");
      return;
    }
    var existing = viewCard(url);
    if (existing) { river.insertBefore(existing, river.firstChild); existing.scrollIntoView({ block: "start" }); commitState(false); return; }
    var card = buildViewCard(url);
    if (card) {
      insertTop(card);
      commitState(true);
      card.scrollIntoView({ block: "start" });
      return;
    }
    var body = await viewCardBody(url);
    if (body == null) { location.href = url; return; }
    card = document.createElement("div");
    card.className = "river-card view-card";
    card.dataset.url = url;
    card.innerHTML = body;
    insertTop(card);
    bindViewCard(card);
    commitState(true);
    card.scrollIntoView({ block: "start" });
  }

  async function openTiddler(slug) {
    if (!river) { location.href = "/#" + slug; return; }
    var existing = riverCard(slug);
    if (existing) { river.insertBefore(existing, river.firstChild); existing.scrollIntoView({ block: "start" }); commitState(false); return; }
    var card = buildTiddlerCard(slug);
    if (!card) return;
    insertTop(card);
    commitState(true);
    card.scrollIntoView({ block: "start" });
  }

  function closeCard(slug) {
    var card = riverCard(slug);
    if (card) removeWithAnim(card, function () { commitState(true); });
  }

  // Open the new-tiddler editor as a card on top of the river. The unsaved card
  // has an empty data-slug, so it contributes no hash token (ephemeral until
  // saved); on save, renderEditCard's handleSave swaps it for the new
  // tiddler's view card.
  function openNewCard(url) {
    if (!river) { location.href = url; return; }
    var params = new URL(url, location.origin).searchParams;
    var prefillTags = gtd.prefillTagsForNew(params.get("type") || "", params.get("tags") || "");
    var editCard = buildNewEditCard(prefillTags);
    insertTop(editCard);
    var title = editCard.querySelector(".title-input");
    if (title) title.focus();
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
      // home link → the home working view is pinned at the bottom of the river,
      // so just scroll to it instead of a full navigation (which would reload the
      // page, drop the river, and trip the unsaved-changes warning). When there's
      // no river on the page (a full-page fallback), fall through and navigate.
      if (href === "/" && river) {
        e.preventDefault();
        if (homeClosed) { homeClosed = false; updateEmpty(); }  // re-open if the user closed it
        var empty = document.getElementById("river-empty");
        if (empty) empty.scrollIntoView({ block: "start", behavior: "smooth" });
        return;
      }
      // "edit" on a river card → edit inline instead of navigating to the editor page
      var em = href.match(/^\/tiddler\/([^\/#?]+)\/edit$/);
      if (em && river && a.closest(".river-card")) { e.preventDefault(); swapToEdit(em[1]); return; }
      // tiddler link → open in the river
      var m = href.match(/^\/tiddler\/([^\/#?]+)$/);
      if (m) { e.preventDefault(); openTiddler(m[1]); return; }
      // new-tiddler form → open the editor as a card in the river
      if (/^\/new(\/|\?|$)/.test(href)) { e.preventDefault(); openNewCard(href); return; }
      // dashboards / lists / settings → open as a view card in the river
      // (openViewCard falls back to opening the river on "/" when there's no
      // river on the current page, same as openTiddler above)
      if (!a.getAttribute("target") && /^\/(gtd|cleanup|tag|search|all|settings|account)(\/|\?|$)/.test(href)) {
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

  function initRiver() {
    river = document.getElementById("river");
    initLinkInterception();  // links work from any page (dashboards → /#slug)
    initSearchForm();
    if (river) {
      renderHomeView();  // home view stays pinned below the river
      // syncCards() re-renders every open river card AND ends with
      // refreshHome() — one subscription covers "keep everything visible in
      // sync" for any mutation, from any actions.js call anywhere in the
      // app. markDirty() here too, since that's every mutation there is now
      // (actions.js is the only writer) — the legacy ajaxSubmit/bindViewCard
      // call sites mark dirty themselves only because they're a separate,
      // now largely inert, code path (see the file header comment).
      store.onChange(function () { markDirty(); syncCards(); });
      reconcile();  // build the river from the URL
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
        try {
          await store.save();
        } catch (err) {
          alert("Couldn't save your changes before signing out (" + err.code + "). Signing out anyway — they'll be lost.");
        }
        // Either way we're proceeding with the navigation now (a failed save
        // was already reported above) — clear dirty first, or the
        // beforeunload guard's native "Leave site?" dialog blocks form.submit()
        // right back (it reads this local flag, not store.isDirty()).
        clearDirty();
        form.submit();
      });
    });
  }

  store.init();  // load the boot doc, if this page rendered one (see base.html)
  document.addEventListener("keydown", onKey);
  bindMain();
  applyContextFilter();
  initSidebarTabs();
  initRiver();
  initSaveButton();
  initLogout();
  updateSaveButton();  // reflect dirty state on load (false unless store.init() left something odd)
  bindPaletteRadios(document);  // full-page settings (river cards bind their own)
})();
