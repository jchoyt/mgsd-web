/*
 * The story river SPA shell (see CLAUDE.md). "/" renders entirely client-side
 * from the inlined boot doc and the URL hash. Persistence/conflict handling
 * lives in static/js/persistence.js and keyboard navigation in
 * static/js/keyboard.js; this file owns the river card stack, URL routing,
 * context filter, and sidebar wiring.
 */
import { render, html } from "./vendor/lit-html/lit-html.js";
import * as store from "./js/store.js";
import * as doc from "./js/doc.js";
import { homeView } from "./js/render/home.js";
import { tiddlerCardView } from "./js/render/tiddlerCard.js";
import { editCardView } from "./js/render/editCard.js";
import {
  dashboardView, cleanupView, tiddlerListView, settingsView, aboutView,
} from "./js/render/dashboards.js";
import * as work from "./js/render/work.js";
import * as actions from "./js/actions.js";
import * as gtd from "./js/gtd.js";
import { initPersistence, markDirty, flashSaved, scheduleDemoAutosave, restoreDraftIfPresent } from "./js/persistence.js";
import { initKeyboard, resetCursor } from "./js/keyboard.js";

const WORK_VIEWS = new Map([
  ["/gtd/actions", work.actionsView],
  ["/gtd/urgent", work.urgentView],
  ["/gtd/starred", work.starredView],
  ["/gtd/projects", work.projectsView],
  ["/gtd/review", work.reviewView],
  ["/gtd/completed-actions", work.completedActionsView],
  ["/gtd/ticklers", work.ticklersView],
  ["/gtd/delegated", work.delegatedView],
  ["/gtd/references", work.referencesView],
  ["/gtd/mankoff", work.mankoffView],
  ["/gtd/realms", work.realmsView],
  ["/gtd/quick-add", work.captureView],
  ["/cleanup", cleanupView],
]);

(function () {
  "use strict";

  var activeContext = "";   // current context filter ("" = show all), kept across refreshes
  var river = null;
  var HOME_TOKEN = "~" + encodeURIComponent("/");

  function main() { return document.querySelector("main.content"); }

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
    m.querySelectorAll(".context-filter").forEach(function (filter) {
      filter.closest(".content-box").querySelectorAll(".gtd-row[data-contexts]").forEach(function (row) {
        var ctxs = (row.dataset.contexts || "").split("|").filter(Boolean);
        var show = !activeContext || ctxs.indexOf(activeContext) !== -1;
        row.classList.toggle("filtered-out", !show);
      });
    });
  }

  // --- sidebar tag cloud --------------------------------------------------

  function renderSidebarTags() {
    var list = document.getElementById("sidebar-tags");
    var d = store.getDoc();
    if (!list || !d) return;
    var counts = doc.allTags(d.tiddlers);
    var tags = Object.keys(counts).sort();
    render(html`
      ${tags.length ? tags.map(function (tag) { return html`
        <li><a href="/tag/${encodeURIComponent(tag)}">${tag} <span class="count">${counts[tag]}</span></a></li>
      `; }) : html`<li class="muted">no tags yet</li>`}
    `, list);
  }

  // --- story river (SPA) ------------------------------------------------

  function riverCard(slug) {
    return river && river.querySelector('.river-card[data-slug="' + CSS.escape(slug) + '"]');
  }

  function insertCard(card) {
    river.appendChild(card);
    card.classList.add("card-enter");
    setTimeout(function () { card.classList.remove("card-enter"); }, 260);
    resetCursor();
  }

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

  function removeWithAnim(card, done) {
    var finished = false;
    function finish() { if (finished) return; finished = true; if (card.parentNode) card.remove(); if (done) done(); }
    card.classList.add("card-leave");
    card.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 300);
    resetCursor();
  }

  function closeLatestCard() {
    var card = river && river.lastElementChild;
    if (!card) return false;
    if (card.dataset.slug) closeCard(card.dataset.slug);
    else removeWithAnim(card, function () { commitState(true); });
    return true;
  }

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

  function renderTiddlerCardInto(container, t) {
    var slug = t.slug;
    render(tiddlerCardView(t, store.getDoc().tiddlers, {
      onClose: function () { closeCard(slug); },
      onMoveUp: function () { moveCard(container, -1); },
      onMoveDown: function () { moveCard(container, 1); },
      onConvert: function (target) {
        actions.convertType(slug, target);
        openTiddler(slug, { focus: true });
      },
    }), container);
  }

  function buildTiddlerCard(slug) {
    var t = store.getDoc().tiddlers.find(function (td) { return td.slug === slug; });
    if (!t) return null;
    var card = document.createElement("div");
    card.className = "river-card";
    card.dataset.slug = slug;
    card.tabIndex = -1;
    renderTiddlerCardInto(card, t);
    return card;
  }

  async function refreshCard(slug) {
    var card = riverCard(slug);
    if (!card) return;
    var t = store.getDoc().tiddlers.find(function (td) { return td.slug === slug; });
    if (!t) { closeCard(slug); return; }
    renderTiddlerCardInto(card, t);
  }

  function renderEditCard(container, t) {
    function closeEdit() { swapToView(t.slug); }
    async function handleSave(fd) {
      var savedSlug = actions.saveTiddler(fd);
      if (!savedSlug) return;
      flashSaved();
      await swapToView(t.slug);
    }
    render(editCardView(t, {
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
    renderEditCard(card, t);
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
    var view = WORK_VIEWS.get(path);
    if (view) return view(d, {
      path: path, params: params, onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown,
      onNavigate: function (next) {
        var existing = viewCard(next);
        if (existing && existing !== container) existing.remove();
        container.dataset.url = next;
        renderClientViewCard(container, next);
        resetCursor();
        commitState(true);
      },
    });
    if (path === "/all") return tiddlerListView(d.tiddlers, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/settings") return settingsView(d, { onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });
    if (path === "/about") return aboutView({ onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown });

    var tagMatch = path.match(/^\/tag\/([^\/]+)$/);
    if (tagMatch) {
      var tag;
      try { tag = decodeURIComponent(tagMatch[1]); } catch (e) { tag = tagMatch[1]; }
      return work.tagView(d, tag, {
        path: path, params: params, onClose: onClose, onMoveUp: onMoveUp, onMoveDown: onMoveDown,
        onNavigate: function (next) {
          var existing = viewCard(next);
          if (existing && existing !== container) existing.remove();
          container.dataset.url = next;
          renderClientViewCard(container, next);
          resetCursor();
          commitState(true);
        },
      });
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
    return river.querySelector('.river-card.view-card[data-url="' + CSS.escape(url) + '"]');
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
    var parsed = new DOMParser().parseFromString(await res.text(), "text/html");
    var content = parsed.querySelector("main.content");
    if (!content) return null;
    var act = parsed.createElement("div");
    act.className = "tiddler-actions";
    act.innerHTML =
      '<button type="button" class="card-move-up" title="move up" aria-label="move up">↑</button>' +
      '<button type="button" class="card-move-down" title="move down" aria-label="move down">↓</button>' +
      '<button type="button" class="card-close" title="close" aria-label="close">×</button>';
    var titleRow = content.querySelector(".page-title-row");
    if (titleRow) {
      titleRow.appendChild(act);
      return content.innerHTML;
    }
    return act.outerHTML + content.innerHTML;
  }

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

  async function openTiddler(slug, { focus = false } = {}) {
    if (!river) { location.href = "/#" + slug; return; }
    var card = riverCard(slug);
    if (card) {
      river.appendChild(card);
      commitState(false);
    } else {
      card = buildTiddlerCard(slug);
      if (!card) return;
      insertCard(card);
      commitState(true);
    }
    if (focus) card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  function closeCard(slug) {
    var card = riverCard(slug);
    if (card) removeWithAnim(card, function () { commitState(true); });
  }

  // The "+" quick-create flow (matches MonkeyGTD's newSavedTiddler): a
  // single-field browser prompt() for a title, then create + open its card.
  function promptQuickCreate(prefillTags, fields) {
    var typeTag = gtd.TYPE_TAGS.find(function (tt) { return prefillTags.includes(tt); });
    var label = typeTag ? typeTag.toLowerCase() : "tiddler";
    var title = window.prompt("Enter name for new " + label + ":", "");
    if (!title) return;
    title = title.trim();
    if (!title) return;
    var slug = actions.quickAdd(title, prefillTags, fields);
    if (slug) openTiddler(slug);
  }

  function initLinkInterception() {
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      var a = e.target.closest("a[href]");
      if (!a) return;
      if (a.hasAttribute("download") || a.target) return;
      var href = a.getAttribute("href");
      if (href === "/" && river) { e.preventDefault(); openViewCard("/"); return; }
      var em = href.match(/^\/tiddler\/([^\/#?]+)\/edit$/);
      if (em && river && a.closest(".river-card")) { e.preventDefault(); swapToEdit(em[1]); return; }
      var m = href.match(/^\/tiddler\/([^\/#?]+)$/);
      if (m) { e.preventDefault(); openTiddler(m[1]); return; }
      if (/^\/new(\/|\?|$)/.test(href)) {
        e.preventDefault();
        var newParams = new URL(href, location.origin).searchParams;
        var prefillTags = newParams.has("tag") ? newParams.getAll("tag")
          : gtd.prefillTagsForNew(newParams.get("type") || "", newParams.get("tags") || "");
        promptQuickCreate(prefillTags, {
          parent: prefillTags.includes("Project") ? newParams.get("parent") || "" : "",
          starred: newParams.get("starred") === "1",
        });
        return;
      }
      if (!a.getAttribute("target") && /^\/(gtd|cleanup|tag|search|all|settings|account|about)(\/|\?|$)/.test(href)) {
        e.preventDefault();
        openViewCard(href);
      }
    });
  }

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
    initLinkInterception();
    initSearchForm();
    if (river) {
      store.onChange(function () { markDirty(); syncCards(); renderSidebarTags(); scheduleDemoAutosave(); });
      reconcile();
      window.addEventListener("popstate", function () { reconcile(); });
    }
  }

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

  store.init();
  if (document.getElementById("river")) restoreDraftIfPresent();
  initKeyboard({
    hasRiver: function () { return !!river; },
    openTiddler: openTiddler,
    swapToEdit: swapToEdit,
    closeLatestCard: closeLatestCard,
  });
  applyContextFilter();
  renderSidebarTags();
  initSidebarTabs();
  initRiver();
  initPersistence();
})();
