// dashboards.js — lit-html ports of the dashboard/list/cleanup/settings
// pages (templates/gtd_dashboard.html, gtd_actions.html, gtd_projects.html,
// gtd_ticklers.html, index.html, cleanup.html, settings.html), rendered as
// view cards in the river instead of fetched-and-DOMParse'd whole pages
// (see static/app.js's buildViewCard). Each view takes the whole doc (or
// the pre-filtered tiddler list, for the /all|/tag|/search family) plus an
// onClose callback — mirroring static/js/render/tiddlerCard.js's shape.

import { html } from "../../vendor/lit-html/lit-html.js";
import * as gtd from "../gtd.js";
import * as actions from "../actions.js";
import { panel, quickAdd, actionRow, projectRow, tickerRow, closeCheckbox, starToggle, keyedRows } from "./macros.js";

function closeButton(onClose, onMoveUp, onMoveDown) {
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
        ${panel("due now", ticklersDue.length, html`<ul class="gtd-list">${keyedRows(ticklersDue, tickerRow)}</ul>`,
          { addTags: "Tickler", addTitle: "new tickler", alert: true })}
        <hr class="section-divider">
      ` : ""}

      ${panel("next actions", nextActions.length, html`
          ${quickAdd("Action,Next", "next")}
          <ul class="gtd-list">${rowsOrEmpty(nextActions.slice(0, 8), "nothing next", (t) => actionRow(t, tiddlers, knownProjects, knownContexts))}</ul>
        `, { addTags: "Action,Next", addTitle: "open full form for a new next action", viewAll: "/gtd/actions?status=Next" })}

      <hr class="section-divider">

      ${panel("waiting for", waitingActions.length, html`
          ${quickAdd("Action,Waiting For", "waiting")}
          <ul class="gtd-list">${rowsOrEmpty(waitingActions.slice(0, 8), "not waiting on anything", (t) => actionRow(t, tiddlers, knownProjects, knownContexts))}</ul>
        `, { addTags: "Action,Waiting For", addTitle: "open full form for a new waiting-for action", viewAll: `/gtd/actions?status=${encodeURIComponent("Waiting For")}` })}

      <hr class="section-divider">

      ${panel("active projects", activeProjects.length, html`
          ${quickAdd("Project,Active", "active-projects")}
          <ul class="gtd-list">${rowsOrEmpty(activeProjects.slice(0, 8), "no active projects", projectRow)}</ul>
        `, { addTags: "Project,Active", addTitle: "open full form for a new active project", viewAll: "/gtd/projects?status=Active" })}
    </div>`;
}

export function actionsView(docObj, { onClose, onMoveUp, onMoveDown } = {}) {
  const tiddlers = docObj.tiddlers;
  const knownProjects = gtd.projectNames(tiddlers);
  const knownContexts = gtd.contextNames(tiddlers);
  const items = gtd.actions(tiddlers, "Next");
  const grouped = gtd.groupActionsByContext(tiddlers, items);
  const entries = Object.entries(grouped);

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>next actions</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">${items.length} total · grouped by context</p>
      </header>

      ${entries.length ? entries.map(([context, group]) => html`
        <hr class="section-divider">
        ${panel(context, group.length, html`
            ${quickAdd(context !== "No context" ? `Action,Next,${context}` : "Action,Next", context)}
            <ul class="gtd-list">${keyedRows(group, (t) => actionRow(t, tiddlers, knownProjects, knownContexts))}</ul>
          `)}
      `) : html`
        <hr class="section-divider">
        <p class="empty-state">No next actions. <a href="/new?type=Action">Create one.</a></p>
      `}

      <hr class="section-divider">
      <a class="new-btn-inline" href="/new?type=Action">+ new action</a>
    </div>`;
}

export function projectsView(docObj, { onClose, onMoveUp, onMoveDown } = {}) {
  const tiddlers = docObj.tiddlers;
  const active = gtd.projects(tiddlers, "Active");
  const someday = gtd.projects(tiddlers, "Someday/Maybe");
  const complete = gtd.projects(tiddlers, "Complete");
  const rowsOrEmpty = (items, emptyMsg) => items.length ? keyedRows(items, projectRow) : html`<li class="muted-inline">${emptyMsg}</li>`;

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>projects dashboard</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">${active.length} active · ${someday.length} someday/maybe · ${complete.length} complete</p>
      </header>

      <hr class="section-divider">

      <div class="project-columns">
        <div class="project-col">
          ${panel("active", active.length, html`
            ${quickAdd("Project,Active", "active-projects")}
            <ul class="gtd-list">${rowsOrEmpty(active, "no active projects")}</ul>
          `)}
        </div>

        <div class="project-col">
          ${panel("someday / maybe", someday.length, html`
            ${quickAdd("Project,Someday/Maybe", "someday-projects")}
            <ul class="gtd-list">${rowsOrEmpty(someday, "nothing on the someday list")}</ul>
          `)}
          <hr class="section-divider">
          ${panel("complete", complete.length, html`
            <ul class="gtd-list">${rowsOrEmpty(complete, "nothing completed yet")}</ul>
          `)}
        </div>
      </div>

      <hr class="section-divider">
      <a class="new-btn-inline" href="/new?type=Project">+ new project</a>
    </div>`;
}

export function ticklersView(docObj, { onClose, onMoveUp, onMoveDown } = {}) {
  const tiddlers = docObj.tiddlers;
  const due = gtd.ticklersDue(tiddlers);
  const upcoming = gtd.ticklersUpcoming(tiddlers);
  const rowsOrEmpty = (items, emptyMsg) => items.length ? keyedRows(items, tickerRow) : html`<li class="muted-inline">${emptyMsg}</li>`;

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>Ticklers</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">date-deferred items — repeating ones reschedule themselves when completed</p>
      </header>

      ${panel("due now", due.length, html`<ul class="gtd-list">${rowsOrEmpty(due, "nothing due")}</ul>`, { alert: true })}

      <hr class="section-divider">

      ${panel("upcoming", upcoming.length, html`<ul class="gtd-list">${rowsOrEmpty(upcoming, "nothing scheduled")}</ul>`)}

      <hr class="section-divider">
      <a class="new-btn-inline" href="/new?type=Tickler">+ new tickler</a>
    </div>`;
}

export function cleanupView(docObj, { onClose, onMoveUp, onMoveDown } = {}) {
  const tiddlers = docObj.tiddlers;
  const grouped = gtd.groupOldCompleted(gtd.oldCompleted(tiddlers));
  const entries = Object.entries(grouped);

  function onDeleteAll(typeName, count) {
    return (e) => {
      e.preventDefault();
      if (!confirm(`Delete ${count} old ${typeName.toLowerCase()}(s)? This cannot be undone.`)) return;
      actions.cleanupDelete(typeName);
    };
  }

  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row"><h1>Cleanup</h1>${closeButton(onClose, onMoveUp, onMoveDown)}</div>
        <p class="subtle">Actions, Projects, and Ticklers marked done more than ${gtd.CLEANUP_DAYS} days ago</p>
      </header>

      ${entries.length ? entries.map(([typeName, items]) => html`
        <hr class="section-divider">
        <section class="gtd-panel">
          <h2>${typeName}s <span class="panel-count">${items.length}</span>
            <button type="button" class="panel-delete-btn" @click=${onDeleteAll(typeName, items.length)}>delete all</button>
          </h2>
          <ul class="gtd-list">
            ${items.map((t) => html`
              <li class="gtd-row" data-slug=${t.slug}>
                <a class="gtd-title" href="/tiddler/${t.slug}">${t.title}</a>
                <span class="tickler-due">done ${t.completed}</span>
              </li>`)}
          </ul>
        </section>
      `) : html`
        <hr class="section-divider">
        <p class="empty-state">Nothing to clean up yet.</p>
      `}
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
