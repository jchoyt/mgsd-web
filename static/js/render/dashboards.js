// dashboards.js — lit-html ports of the dashboard/list/cleanup/settings
// pages (templates/gtd_dashboard.html, gtd_actions.html, gtd_projects.html,
// gtd_ticklers.html, index.html, cleanup.html, settings.html), rendered as
// view cards in the river instead of fetched-and-DOMParse'd whole pages
// (see static/app.js's buildViewCard). Each view takes the whole doc (or
// the pre-filtered tiddler list, for the /all|/tag|/search family) plus an
// onClose callback — mirroring static/js/render/tiddlerCard.js's shape.

import { html } from "../../vendor/lit-html/lit-html.js";
import * as gtd from "../gtd.js";
import * as doc from "../doc.js";
import * as actions from "../actions.js";
import { panel, quickAdd, actionRow, projectRow, tickerRow, closeCheckbox, starToggle, keyedRows } from "./macros.js";

export function closeButton(onClose, onMoveUp, onMoveDown) {
  return html`<div class="tiddler-actions">
    <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
    <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
    <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>
  </div>`;
}

export function dashboardView(docObj, { onClose, onContextFilter, onMoveUp, onMoveDown } = {}) {
  const tiddlers = docObj.tiddlers;
  const knownProjects = gtd.projectNames(tiddlers);
  const knownContexts = gtd.contextNames(tiddlers);
  const knownContextsSorted = [...knownContexts].sort();

  const ticklersDue = gtd.ticklersDue(tiddlers);
  const nextActions = gtd.actions(tiddlers, "Next", "Done");
  const waitingActions = gtd.actions(tiddlers, "Waiting For", "Done");
  const activeProjects = gtd.projects(tiddlers, "Active", "Complete");

  const rowsOrEmpty = (items, emptyMsg, rowFn) =>
    items.length ? keyedRows(items, rowFn) : html`<li class="muted-inline">${emptyMsg}</li>`;

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>GTD dashboard</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">letter buttons or checkbox to update · <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>n</kbd>/<kbd>w</kbd>/<kbd>f</kbd> actions · <kbd>a</kbd>/<kbd>s</kbd> projects · <kbd>d</kbd> done · <kbd>c</kbd> capture</p>
      </header>

      ${knownContextsSorted.length ? html`
        <div class="context-filter" data-role="context-filter">
          <button type="button" class="ctx-chip active" data-context="" @click=${() => onContextFilter("")}>all</button>
          ${knownContextsSorted.map((ctx) => html`
            <button type="button" class="ctx-chip" data-context=${ctx} @click=${() => onContextFilter(ctx)}>${ctx}</button>
          `)}
        </div>
      ` : ""}

      ${ticklersDue.length ? html`
        ${panel("due now", html`<ul class="gtd-list">${keyedRows(ticklersDue, tickerRow)}</ul>`,
          { addTags: "Tickler", addTitle: "new tickler", alert: true })}
        <hr class="section-divider">
      ` : ""}

      ${panel("next actions", html`
          ${quickAdd("Action,Next", "next")}
          <ul class="gtd-list">${rowsOrEmpty(nextActions.slice(0, 8), "nothing next", (t) => actionRow(t, tiddlers, knownProjects, knownContexts))}</ul>
        `, { addTags: "Action,Next", addTitle: "open full form for a new next action", viewAll: "/gtd/actions?status=Next" })}

      <hr class="section-divider">

      ${panel("waiting for", html`
          ${quickAdd("Action,Waiting For", "waiting")}
          <ul class="gtd-list">${rowsOrEmpty(waitingActions.slice(0, 8), "not waiting on anything", (t) => actionRow(t, tiddlers, knownProjects, knownContexts))}</ul>
        `, { addTags: "Action,Waiting For", addTitle: "open full form for a new waiting-for action", viewAll: `/gtd/actions?status=${encodeURIComponent("Waiting For")}` })}

      <hr class="section-divider">

      ${panel("active projects", html`
          ${quickAdd("Project,Active", "active-projects")}
          <ul class="gtd-list">${rowsOrEmpty(activeProjects.slice(0, 8), "no active projects", projectRow)}</ul>
        `, { addTags: "Project,Active", addTitle: "open full form for a new active project", viewAll: "/gtd/projects?status=Active" })}
    </div>`;
}

export function cleanupView(docObj, { onClose, onMoveUp, onMoveDown, params, onNavigate }) {
  const tiddlers = docObj.tiddlers;
  const days = params.get("days") === "14" ? 14 : gtd.CLEANUP_DAYS;
  const grouped = gtd.groupOldCompleted(gtd.oldCompleted(tiddlers, days));
  const unusedTagItems = gtd.unusedTagTiddlers(tiddlers);
  const tagCounts = doc.allTags(tiddlers);
  const customTags = Object.keys(tagCounts)
    .filter((tag) => !gtd.SYSTEM_TAGS.has(tag))
    .sort((a, b) => a.localeCompare(b));

  function onDeleteAll(typeName, count) {
    return (e) => {
      e.preventDefault();
      if (!confirm(`Delete ${count} old ${typeName.toLowerCase()}(s)? This cannot be undone.`)) return;
      actions.cleanupDelete(typeName, days);
    };
  }

  function onDeleteAllUnusedTags(count) {
    return (e) => {
      e.preventDefault();
      if (!confirm(`Delete ${count} unused tag tiddler(s)? This cannot be undone.`)) return;
      actions.cleanupDeleteUnusedTagTiddlers();
    };
  }

  function onDeleteUnusedTag(t) {
    return (e) => {
      e.preventDefault();
      if (!confirm(`Delete unused tiddler “${t.title}”? This cannot be undone.`)) return;
      actions.deleteTiddler(t.slug);
    };
  }

  function onRemoveTag(tag, count) {
    return (e) => {
      e.preventDefault();
      if (!confirm(`Remove tag “${tag}” from ${count} item${count === 1 ? "" : "s"}?`)) return;
      actions.removeTag(tag);
    };
  }

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>Cleanup</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <div class="work-controls">
          <label>Completed at least
            <select @change=${(e) => onNavigate(e.target.value === "14" ? "/cleanup?days=14" : "/cleanup")}>
              <option value="30" ?selected=${days === 30}>30 days ago</option>
              <option value="14" ?selected=${days === 14}>14 days ago</option>
            </select>
          </label>
        </div>
      </header>

      ${Object.keys(gtd.TYPE_MATCHERS).map((typeName) => {
        const items = grouped[typeName] || [];
        return html`
        <hr class="section-divider">
        <section class="gtd-panel">
          <h2>${typeName}s
            ${items.length ? html`<button type="button" class="panel-delete-btn" @click=${onDeleteAll(typeName, items.length)}>delete all</button>` : ""}
          </h2>
          <ul class="gtd-list">
            ${items.length ? keyedRows(items, (t) => html`
              <li class="gtd-row" data-slug=${t.slug}>
                <a class="gtd-title" href="/tiddler/${t.slug}">${t.title}</a>
                <span class="tickler-due">${t.completed ? `done ${t.completed}` : "done (date unknown)"}</span>
              </li>`) : html`<li class="muted-inline">None</li>`}
          </ul>
        </section>
        `;
      })}

      <hr class="section-divider">
      <section class="gtd-panel">
        <h2>Unused tag definitions
          ${unusedTagItems.length ? html`<button type="button" class="panel-delete-btn" @click=${onDeleteAllUnusedTags(unusedTagItems.length)}>delete all</button>` : ""}
        </h2>
        <p class="subtle">Contexts, contacts, areas, and realms not used on any item.</p>
        <ul class="gtd-list">
          ${unusedTagItems.length ? keyedRows(unusedTagItems, (t) => html`
            <li class="gtd-row" data-slug=${t.slug}>
              <a class="gtd-title" href="/tiddler/${t.slug}">${t.title}</a>
              <span class="tickler-due">${t.tags.filter((tag) => gtd.TAG_DEFINITION_TYPES.includes(tag)).join(", ")}</span>
              <button type="button" class="panel-delete-btn" @click=${onDeleteUnusedTag(t)}>delete</button>
            </li>`) : html`<li class="muted-inline">None</li>`}
        </ul>
      </section>

      <hr class="section-divider">
      <section class="gtd-panel">
        <h2>Manage tags</h2>
        <p class="subtle">Remove an unwanted tag from every item that carries it.</p>
        <ul class="gtd-list">
          ${customTags.length ? customTags.map((tag) => html`
            <li class="gtd-row">
              <a class="gtd-title" href="/tag/${encodeURIComponent(tag)}">#${tag}</a>
              <span class="tickler-due">${tagCounts[tag]} item${tagCounts[tag] === 1 ? "" : "s"}</span>
              <button type="button" class="panel-delete-btn" @click=${onRemoveTag(tag, tagCounts[tag])}>remove tag</button>
            </li>`) : html`<li class="muted-inline">None</li>`}
        </ul>
      </section>
    </div>`;
}

// Shared by /all, /tag/<tag>, and /search — tiddlers is the already-filtered
// list (the filtering itself lives in static/app.js's route dispatch, same
// division of labor as the Python routes it replaces).
export function tiddlerListView(tiddlers, { activeTag, searchQuery, onClose, onMoveUp, onMoveDown } = {}) {
  let title, subtitle;
  if (activeTag) {
    title = `#${activeTag}`;
    subtitle = `${tiddlers.length} tiddler${tiddlers.length !== 1 ? "s" : ""}`;
  } else if (searchQuery) {
    title = `Results for “${searchQuery}”`;
    subtitle = `${tiddlers.length} match${tiddlers.length !== 1 ? "es" : ""}`;
  } else {
    title = "All tiddlers";
    subtitle = `${tiddlers.length} total`;
  }

  return html`
    <header class="page-header">
      <div class="page-title-row"><h1>${title}</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
      <p class="subtle">${subtitle}</p>
    </header>

    <div class="card-grid">
      ${tiddlers.length ? tiddlers.map((t) => {
        const closed = (gtd.isAction(t) && gtd.actionStatus(t) === "Done")
          || (gtd.isProject(t) && gtd.projectStatus(t) === "Complete")
          || (gtd.isTickler(t) && t.tags.includes("Done"));
        const excerpt = t.body.length > 140 ? `${t.body.slice(0, 140)}…` : t.body.slice(0, 140);
        return html`
          <div class="tiddler-card${closed ? " is-done" : ""}">
            <div class="card-head">
              ${closeCheckbox(t)}
              <a class="card-link" href="/tiddler/${t.slug}"><h2>${t.title}</h2></a>
              ${starToggle(t)}
            </div>
            <p class="excerpt">${excerpt}</p>
            ${t.tags.length ? html`<div class="card-tags">${t.tags.map((tag) => html`<span class="tag">${tag}</span>`)}</div>` : ""}
            <time>${t.modified.slice(0, 10)}</time>
          </div>`;
      }) : html`<p class="empty-state">Nothing here yet. <a href="/new">Create your first tiddler.</a></p>`}
    </div>`;
}

const PALETTES = [
  ["green", "Green"],
  ["blue", "Blue"],
  ["dark-gray", "Dark gray"],
  ["orange", "Orange"],
  ["purple", "Purple"],
  ["red", "Red"],
  ["rose", "Rose"],
];

export function settingsView(docObj, { onClose, onMoveUp, onMoveDown } = {}) {
  const current = (docObj.config && docObj.config.palette) || "green";

  function onChange(slug) {
    return () => {
      document.documentElement.setAttribute("data-theme", slug);
      actions.setPalette(slug);
    };
  }

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>Settings</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">preferences</p>
      </header>

      <form class="settings-form">
        <fieldset class="settings-group">
          <legend>color palette</legend>
          ${PALETTES.map(([slug, label]) => html`
            <label class="palette-option">
              <input type="radio" name="palette" .checked=${slug === current} @change=${onChange(slug)}>
              <span class="palette-dot" data-palette=${slug}></span>
              ${label}
            </label>
          `)}
        </fieldset>
      </form>
    </div>`;
}

export function aboutView({ onClose, onMoveUp, onMoveDown } = {}) {
  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>About mGSD web</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">what this is, and why</p>
      </header>

      <p>mGSD web is a personal notebook and task manager built around a single
      idea: every note, task, project, and reference is a <strong>tiddler</strong>
      — a small titled document with tags and a body. A full GTD (Getting Things
      Done) workflow rides on top of that plain notebook, so the same tiddlers
      double as your actions, projects, contexts, and reminders — nothing
      separate to learn or maintain.</p>

      <p>The screen works like a <strong>story river</strong>: clicking any link
      opens that item as a card stacked on top of what's already open, instead of
      navigating to a new page. Your open cards live in the URL, so reloading,
      the back/forward buttons, and bookmarking a set of open cards all just
      work.</p>

      <hr class="section-divider">

      <h2>What it gives you</h2>
      <ul>
        <li><strong>One system for notes and tasks.</strong> Actions, Projects,
        Contexts, and Ticklers are just tagged tiddlers, so nothing you write is
        siloed from anything else you write.</li>
        <li><strong>Fast status changes.</strong> One-click buttons and
        checkboxes on dashboards and cards move an item between
        Next/Waiting For/Future/Done or Active/Someday/Complete — no forms.</li>
        <li><strong>Sub-projects and dependencies</strong> for anything more
        complicated than a flat list of tasks.</li>
        <li><strong>Dated reminders (Ticklers)</strong>, including repeating
        ones, that surface automatically when due.</li>
        <li><strong>Dashboards built for review</strong> — actions grouped by
        context, a projects dashboard, ticklers due, and a Cleanup page that
        clears out old completed items in one click.</li>
        <li><strong>Markdown, wikilinks, and backlinks</strong> so your notes
        connect to each other the way a wiki does.</li>
        <li><strong>Keyboard-driven</strong> — fully usable without reaching for
        the mouse.</li>
      </ul>

      <hr class="section-divider">

      <h2>Credits</h2>
      <p class="subtle">An adaptation of the TiddlyWiki powered GTD® system
      formerly known as MonkeyGTD by Simon Baird.</p>
      <p class="subtle">Getting Things Done (GTD) is a personal productivity
      system developed by David Allen and published in a book of the same name.
      Getting Things Done is a registered trademark of the David Allen Company -
      refer to their official publications for information on how to fully use
      their system.</p>
    </div>`;
}
