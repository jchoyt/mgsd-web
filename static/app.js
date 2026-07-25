/*
 * Progressive-enhancement layer for the GTD pages. Everything here is optional:
 * with JS disabled, the same forms submit normally and every link works. With
 * JS on, status changes and quick-adds happen in place (no full-page reload,
 * scroll position kept), contexts filter client-side, and the keyboard drives
 * the whole list. Nothing here is required for correctness — it's all speed.
 *
 * Migration note: this is now a module (see base.html's <script type=module>),
 * which is what lets it import store.js/dualwrite.js below. Every mutation
 * still goes through the legacy server routes exactly as before; the
 * mirrorMutation() calls sprinkled through the submit handlers replay the
 * same mutation against the client-side store as a temporary correctness
 * check (see static/js/dualwrite.js) — nothing renders from the store yet.
 */
import * as store from "./js/store.js";
import { mirrorMutation } from "./js/dualwrite.js";

(function () {
  "use strict";

  var activeContext = "";   // current context filter ("" = show all), kept across refreshes
  var cursorIndex = -1;     // keyboard row cursor into the visible rows

  function main() { return document.querySelector("main.content"); }

  // --- dirty tracking / explicit save ----------------------------------
  // Every mutation now only updates the server's in-memory copy; disk isn't
  // touched until the sidebar "Save" button POSTs /save-all. `dirty` mirrors
  // the server's unsaved state so the Save button can flag it and beforeunload
  // can warn. Seeded from the server on load (data-dirty) so a reload with
  // still-unsaved changes shows up correctly.
  var dirty = document.body.dataset.dirty === "true";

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
        await fetch(form.action, { method: "POST", headers: { "X-Requested-With": "fetch" } });
      } catch (err) { form.submit(); return; }  // fall back to a normal POST
      clearDirty();
      flashSaved();
    });
  }

  // --- in-place submit + refresh ---------------------------------------

  async function ajaxSubmit(form) {
    var refocusPanel = form.classList.contains("quick-add-form") ? form.dataset.panel : null;
    var flash = form.classList.contains("gtd-widgets");  // field widgets: confirm the autosave
    var fd = new FormData(form);
    try {
      await fetch(form.action, { method: "POST", body: fd });
    } catch (err) {
      form.submit();  // network hiccup: fall back to a normal submit
      return;
    }
    markDirty();  // change is in the server's memory, not yet on disk
    await mirrorMutation(form.action, fd);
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
    if (cb) { cb.checked = !cb.checked; cb.form.requestSubmit(); }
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
    // On the river page the home working view lives in #river-empty; its forms
    // are bound by bindHome instead (they must refresh only the home list, not
    // swap the whole <main> and blow away any open cards). Skip them here.
    var onRiver = !!document.getElementById("river");
    m.querySelectorAll("form.ajax-form").forEach(function (f) {
      if (f.closest(".river-card")) return;  // river cards handle their own submits
      if (onRiver && f.closest("#river-empty")) return;  // home view: bound by bindHome
      f.addEventListener("submit", function (e) {
        if (e.defaultPrevented) return;  // an onsubmit confirm() said Cancel
        e.preventDefault();
        ajaxSubmit(f);
      });
    });
    m.querySelectorAll(".ctx-chip").forEach(function (chip) {
      if (onRiver && chip.closest("#river-empty")) return;  // home view: bound by bindHome
      chip.addEventListener("click", function () { setContext(chip.dataset.context); });
    });
  }

  // --- home working view (river's pinned bottom panel) -----------------
  // #river-empty stays visible below the river. Its forms (status flips,
  // quick-add) must update only the home list + any open cards — never swap the
  // whole <main>, which would nuke the river — so they get their own submit path
  // instead of ajaxSubmit/refreshMain.

  function bindHome(empty) {
    if (!empty) return;
    empty.querySelectorAll("form.ajax-form").forEach(function (f) {
      f.addEventListener("submit", function (e) {
        if (e.defaultPrevented) return;  // an onsubmit confirm() said Cancel
        e.preventDefault();
        ajaxSubmitHome(f);
      });
    });
    empty.querySelectorAll(".ctx-chip").forEach(function (chip) {
      chip.addEventListener("click", function () { setContext(chip.dataset.context); });
    });
    // The home card has a close × like every other card. Closing it is an
    // explicit user action (distinct from auto-hiding): it hides the pinned
    // home view; the sidebar "home" link re-opens it (see initLinkInterception).
    var close = empty.querySelector(".card-close");
    if (close) close.addEventListener("click", function () { homeClosed = true; updateEmpty(); });
  }

  async function ajaxSubmitHome(form) {
    var refocusPanel = form.classList.contains("quick-add-form") ? form.dataset.panel : null;
    var fd = new FormData(form);
    try {
      await fetch(form.action, { method: "POST", body: fd });
    } catch (err) {
      form.submit();  // network hiccup: fall back to a normal submit
      return;
    }
    markDirty();
    await mirrorMutation(form.action, fd);
    await syncCards();  // re-renders the home list and every open card
    if (refocusPanel) {
      var empty = document.getElementById("river-empty");
      var input = empty && empty.querySelector('.quick-add-form[data-panel="' + refocusPanel + '"] .quick-add-input');
      if (input) input.focus();
    }
    var rows = visibleRows();
    if (cursorIndex >= 0 && rows.length) {
      cursorIndex = Math.min(cursorIndex, rows.length - 1);
      highlightCursor(rows);
    }
  }

  // Re-fetch "/" and swap in just the home view's body, so a change made on a
  // card (or a home row) keeps the pinned working list current without touching
  // the open cards above it.
  async function refreshHome() {
    var empty = document.getElementById("river-empty");
    if (!empty || !river) return;
    var res = await fetch("/", { headers: { "X-Requested-With": "fetch" } });
    var doc = new DOMParser().parseFromString(await res.text(), "text/html");
    var fresh = doc.getElementById("river-empty");
    if (!fresh) return;
    empty.innerHTML = fresh.innerHTML;
    bindHome(empty);
    applyContextFilter();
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
      var body = await viewCardBody(vurl);
      if (body == null) return null;
      var vc = document.createElement("div");
      vc.className = "river-card view-card";
      vc.dataset.url = vurl;
      vc.innerHTML = body;
      bindViewCard(vc);
      return vc;
    }
    var card = await fetchCard(tok);
    if (card) bindCard(card);
    return card;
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

  async function fetchCard(slug) {
    var res = await fetch("/tiddler/" + slug + "/card");
    if (!res.ok) return null;
    var tmp = document.createElement("div");
    tmp.innerHTML = (await res.text()).trim();
    return tmp.firstElementChild;
  }

  function bindCard(card) {
    card.querySelectorAll("form.ajax-form").forEach(function (f) {
      var isDelete = /\/delete$/.test(f.getAttribute("action") || "");
      f.addEventListener("submit", async function (e) {
        if (e.defaultPrevented) return;  // an onsubmit confirm() said Cancel
        e.preventDefault();
        var fd = new FormData(f);
        try { await fetch(f.action, { method: "POST", body: fd }); }
        catch (err) { f.submit(); return; }
        markDirty();
        await mirrorMutation(f.action, fd);
        // Delete removes the card from the river instead of re-rendering it
        // (the tiddler is gone; re-fetching would 404). Other cards still get
        // synced so any list that referenced it drops the row.
        if (isDelete) { closeCard(card.dataset.slug); syncCards(); return; }
        flashSaved();
        await syncCards();
      });
    });
    var close = card.querySelector(".card-close");
    if (close) close.addEventListener("click", function () { closeCard(card.dataset.slug); });
  }

  async function refreshCard(slug) {
    var card = riverCard(slug);
    if (!card) return;
    var fresh = await fetchCard(slug);
    if (!fresh) return;
    card.replaceWith(fresh);
    bindCard(fresh);
  }

  // Inline editing: a card swaps to the vanilla editor in place and back.
  async function swapToEdit(slug) {
    var card = riverCard(slug);
    if (!card) return;
    var res = await fetch("/tiddler/" + slug + "/edit-card");
    if (!res.ok) return;
    var tmp = document.createElement("div");
    tmp.innerHTML = (await res.text()).trim();
    var editCard = tmp.firstElementChild;
    card.replaceWith(editCard);
    bindEditCard(editCard);
    var title = editCard.querySelector(".title-input");
    if (title) title.focus();
  }

  function bindEditCard(editCard) {
    var slug = editCard.dataset.slug;
    var isNew = !slug;  // a brand-new-tiddler editor has no slug yet
    var form = editCard.querySelector("form.ajax-edit");
    if (form) form.addEventListener("submit", async function (e) {
      if (e.defaultPrevented) return;
      e.preventDefault();
      var fd = new FormData(form);
      var res;
      try { res = await fetch(form.action, { method: "POST", body: fd }); }
      catch (err) { form.submit(); return; }
      markDirty();
      await mirrorMutation(form.action, fd);
      flashSaved();
      if (isNew) {
        // /save redirects to the new tiddler's view; fetch follows it, so
        // res.url carries the freshly-minted slug. Swap the editor for that
        // tiddler's view card and record it in the hash.
        var m = res.url.match(/\/tiddler\/([^\/#?]+)$/);
        if (!m) { location.href = res.url; return; }
        editCard.dataset.slug = m[1];
        await swapToView(m[1]);
        commitState(true);
      } else {
        await swapToView(slug);
      }
      await syncCards();
    });
    // Cancelling (or closing via the ×) a new-tiddler editor just drops the card
    // (nothing was saved); on an existing tiddler it returns to its view card.
    function closeEdit() {
      if (isNew) removeWithAnim(editCard, function () { commitState(true); });
      else swapToView(slug);
    }
    var cancel = editCard.querySelector(".edit-cancel");
    if (cancel) cancel.addEventListener("click", function (e) { e.preventDefault(); closeEdit(); });
    var close = editCard.querySelector(".card-close");
    if (close) close.addEventListener("click", closeEdit);
  }

  async function swapToView(slug) {
    var editCard = riverCard(slug);
    if (!editCard) return;
    var fresh = await fetchCard(slug);
    if (!fresh) return;
    editCard.replaceWith(fresh);
    bindCard(fresh);
  }

  // --- view cards: dashboards / lists opened into the river -------------
  // Any app page (dashboard, tag list, search, cleanup) opens as a card by
  // lifting the <main> out of its full-page render — no server changes needed.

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
        try { await fetch(f.action, { method: "POST", body: fd }); } catch (err) { return; }
        markDirty();
        await mirrorMutation(f.action, fd);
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

  // Settings: picking a palette applies it live (on <html>) and saves it.
  function bindPaletteRadios(root) {
    root.querySelectorAll('input[name="palette"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        document.documentElement.setAttribute("data-theme", radio.value);
        var form = radio.closest("form");
        if (form) {
          var fd = new FormData(form);
          fetch(form.action, { method: "POST", body: fd }).then(function () { mirrorMutation(form.action, fd); });
          markDirty();
        }
      });
    });
  }

  async function refreshViewCard(url) {
    var card = viewCard(url);
    if (!card) return;
    var body = await viewCardBody(url);
    if (body == null) return;
    card.innerHTML = body;
    bindViewCard(card);
    applyContextFilter();
  }

  // Re-render every open card from the server, so a change made on one card (a
  // status flip, an inline edit, a delete) shows up on any other card that
  // displays the same tiddler — the classic case being a tiddler open as its
  // own card while a dashboard listing it is also open. Cards mid-edit are
  // skipped so an in-progress edit isn't thrown away. Each card is looked up
  // live by slug/url inside refreshCard/refreshViewCard, so replacing one
  // never invalidates the others.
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
    var body = await viewCardBody(url);
    if (body == null) { location.href = url; return; }
    var card = document.createElement("div");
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
    var card = await fetchCard(slug);
    if (!card) return;
    insertTop(card);
    bindCard(card);
    commitState(true);
    card.scrollIntoView({ block: "start" });
  }

  function closeCard(slug) {
    var card = riverCard(slug);
    if (card) removeWithAnim(card, function () { commitState(true); });
  }

  // Open the new-tiddler editor as a card on top of the river. The unsaved card
  // has an empty data-slug, so it contributes no hash token (ephemeral until
  // saved); on save, bindEditCard swaps it for the new tiddler's view card.
  async function openNewCard(url) {
    if (!river) { location.href = url; return; }
    var res = await fetch(url.replace(/^\/new/, "/new/card"));
    if (!res.ok) { location.href = url; return; }
    var tmp = document.createElement("div");
    tmp.innerHTML = (await res.text()).trim();
    var editCard = tmp.firstElementChild;
    insertTop(editCard);
    bindEditCard(editCard);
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
      bindHome(document.getElementById("river-empty"));  // home view stays pinned below the river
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

  // Warn before leaving with changes that live only in the server's memory.
  window.addEventListener("beforeunload", function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  store.init();  // load the boot doc, if this page rendered one (see base.html)
  document.addEventListener("keydown", onKey);
  bindMain();
  applyContextFilter();
  initSidebarTabs();
  initRiver();
  initSaveButton();
  updateSaveButton();  // reflect server-seeded dirty state on load
  bindPaletteRadios(document);  // full-page settings (river cards bind their own)
})();
