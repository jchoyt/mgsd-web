// macros.js — lit-html port of the reusable pieces of templates/_gtd_macros.html.
// One function per macro, composed the same way the Jinja macros compose.
//
// Escaping is correct by construction: lit-html sets values through DOM APIs
// (text nodes, setAttribute) rather than string concatenation, so there's no
// injection risk from an interpolated title/tag — unlike an innerHTML-string
// approach, no separate escaping discipline is needed here.
//
// Links (tiddler titles, [P] project indicators, tag chips, "+" new-item
// links) are plain <a href="..."> with no click handler — the existing
// document-level initLinkInterception() in app.js already intercepts these
// by href pattern and opens them in the river, exactly as it does for
// server-rendered links. Only actual mutations (status/star/tickler-
// complete) get their own handler, via actions.js.

import { html } from "../../vendor/lit-html/lit-html.js";
import { repeat } from "../../vendor/lit-html/directives/repeat.js";
import * as gtd from "../gtd.js";
import * as doc from "../doc.js";
import * as actions from "../actions.js";

// A row's DOM identity must follow its tiddler (keyed by slug), not its
// position in the list. Without this, a status-change checkbox click that
// removes the row from its list (e.g. Next -> Done drops it off a "next
// actions" panel) lets lit-html reuse that DOM node — checked state and all
// — for whatever item shifts into that slot next, since the browser's own
// click-driven toggle of .checked happens outside lit's dirty-checking.
// repeat() keys nodes by slug so a removed tiddler's node is actually
// removed instead of silently relabeled.
export function keyedRows(items, rowFn) {
  return repeat(items, (t) => t.slug, rowFn);
}

// River card move-up / move-down / close controls, shared across all card
// headers (view cards, tiddler cards, and the inline editor).
export function cardControls(onClose, onMoveUp, onMoveDown) {
  return html`
    <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
    <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
    <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>`;
}

export function closeButton(onClose, onMoveUp, onMoveDown, extraClass = "") {
  const cls = extraClass ? `tiddler-actions ${extraClass}` : "tiddler-actions";
  return html`<div class=${cls}>${cardControls(onClose, onMoveUp, onMoveDown)}</div>`;
}

// The "close" control shared by the detail view, listing cards, and tickler
// rows: one checkbox that marks a GTD item done/complete. Renders nothing for
// a plain, non-GTD tiddler. `onComplete`, if given, fires only when this
// click is the one that actually closes the item out (not when reopening an
// already-done one, and not when completing a repeating tickler just
// reschedules it rather than finishing it) — the tiddler detail view uses
// this to close its own card once there's nothing left to look at.
export function closeCheckbox(t, onComplete) {
  const closed = gtd.isClosed(t);
  if (gtd.isAction(t)) {
    return html`
      <label class="done-checkbox" title=${closed ? "Reopen (mark Next)" : "Close (mark Done)"}>
        <input type="checkbox" .checked=${closed}
               @change=${() => {
                 actions.setStatus(t.slug, closed ? "Next" : "Done");
                 if (!closed && onComplete) onComplete();
               }}>
      </label>`;
  }
  if (gtd.isProject(t)) {
    return html`
      <label class="done-checkbox" title=${closed ? "Reopen (mark Active)" : "Close (mark Complete)"}>
        <input type="checkbox" .checked=${closed}
               @change=${() => {
                 actions.setStatus(t.slug, closed ? "Active" : "Complete");
                 if (!closed && onComplete) onComplete();
               }}>
      </label>`;
  }
  if (gtd.isTickler(t)) {
    const willFinish = !t.repeat || t.repeat === "Once";
    const title = closed ? "Completed" : willFinish ? "Close (mark done)" : "Complete and reschedule";
    return html`
      <label class="done-checkbox" title=${title}>
        <input type="checkbox" .checked=${closed} ?disabled=${closed}
               @change=${(e) => {
                 // Rescheduling keeps `closed === false`, so lit-html's
                 // dirty-check skips resetting `.checked` on a reused DOM
                 // node; clear it explicitly before mutating so the next
                 // occurrence renders unchecked.
                 if (!closed && !willFinish) e.target.checked = false;
                 actions.completeTickler(t.slug);
                 if (!closed && willFinish && onComplete) onComplete();
               }}>
      </label>`;
  }
  return html``;
}

// Starred flag for Action/Project/Tickler. Renders nothing for a plain,
// non-GTD tiddler, so it's safe to drop into any row/card.
export function starToggle(t) {
  if (!(gtd.isAction(t) || gtd.isProject(t) || gtd.isTickler(t))) return html``;
  return html`
    <button type="button" class="star-btn${t.starred ? " on" : ""}"
            title=${t.starred ? "Unstar" : "Star"} aria-pressed=${t.starred ? "true" : "false"}
            @click=${() => actions.toggleStar(t.slug)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .587l3.668 7.431 8.2 1.192-5.934 5.786 1.402 8.174L12 18.896l-7.336 3.868 1.402-8.174L.132 9.21l8.2-1.192z"/></svg>
    </button>`;
}

// A dashboard panel's inline capture box: title + Enter to save, with a
// fixed tag set (the panel's status). Lit reuses the same input node across
// re-renders (no key/value binding on it), so a mutation triggered by this
// same submit — which re-renders the panel via store.onChange — doesn't
// disturb whatever the user is mid-typing in a sibling instance.
export function quickAdd(tags, panelName) {
  async function onSubmit(e) {
    e.preventDefault();
    const input = e.target.querySelector(".quick-add-input");
    const title = input.value.trim();
    if (!title) return;
    input.value = "";
    await actions.quickAdd(title, tags);
  }
  return html`
    <form class="quick-add-form" data-panel=${panelName} @submit=${onSubmit}>
      <input type="text" name="title" class="quick-add-input" placeholder="+ quick add — type a title, Enter to save" autocomplete="off">
    </form>`;
}

const STATUS_BUTTONS = [
  ["Next", "n", "btn-next"],
  ["Waiting For", "w", "btn-waiting"],
  ["Future", "f", "btn-future"],
];

const _actionNamesCache = new WeakMap();
function cachedActionNames(tiddlers) {
  if (!Array.isArray(tiddlers)) return new Set();
  let names = _actionNamesCache.get(tiddlers);
  if (!names) {
    names = gtd.actionNames(tiddlers);
    _actionNamesCache.set(tiddlers, names);
  }
  return names;
}

// One <li class="gtd-row"> for an Action: done checkbox, Next/Waiting/Future
// status-switch buttons, star, title link (+ optional [P] project
// indicator), remaining tags. `tiddlers` is needed to resolve a linked
// project's title to its frozen slug (doc.slugForTitle).
export function actionRow(t, tiddlers, knownProjects, knownContexts, hideProject = false) {
  const status = gtd.actionStatus(t);
  const projTags = gtd.projectTags(t, knownProjects);
  const ctxTags = gtd.contextTags(t, knownContexts);
  const exclude = new Set(["Action", "Next", "Waiting For", "Future", "Done", ...projTags, ...ctxTags]);
  if (t.depends_on) exclude.add(t.depends_on);
  const knownActions = cachedActionNames(tiddlers);
  const otherTags = t.tags.filter((tag) => !exclude.has(tag) && !knownActions.has(tag));

  return html`
    <li class="gtd-row" data-slug=${t.slug} data-contexts=${ctxTags.join("|")}>
      <label class="done-checkbox" title=${status === "Done" ? "Mark not done" : "Mark complete"}>
        <input type="checkbox" .checked=${status === "Done"}
               @change=${() => actions.setStatus(t.slug, status === "Done" ? "Next" : "Done")}>
      </label>
      <span class="status-switch">
        ${STATUS_BUTTONS.map(([code, letter, cls]) => html`
          <button type="button" class="status-btn ${cls}${status === code ? " active" : ""}"
                  title="Mark ${code}" @click=${() => actions.setStatus(t.slug, code)}>${letter}</button>
        `)}
      </span>
      ${starToggle(t)}
      <span class="gtd-title-cell">
        <a class="gtd-title${status === "Done" ? " is-done" : ""}" href="/tiddler/${t.slug}">${t.title}</a>
        ${!hideProject ? projTags.map((proj) => html`
          <a class="row-indicator" href="/tiddler/${doc.slugForTitle(tiddlers, proj)}" title=${proj}>[P]</a>
        `) : ""}
      </span>
      <span class="gtd-row-tags">
        ${otherTags.map((tag) => html`<a class="tag" href="/tag/${encodeURIComponent(tag)}">${tag}</a>`)}
      </span>
    </li>`;
}

const PROJECT_STATUS_BUTTONS = [
  ["Active", "A", "btn-active"],
  ["Someday/Maybe", "S", "btn-someday"],
];
const PROJECT_OWN_TAGS = new Set(["Project", "Active", "Someday/Maybe", "Complete"]);

// One <li class="gtd-row"> for a Project: done checkbox, Active/Someday
// status-switch buttons, star, title (shown as "parent::child" for a
// sub-project via gtd.displayName), remaining tags.
export function projectRow(t) {
  const status = gtd.projectStatus(t);
  const otherTags = t.tags.filter((tag) => !PROJECT_OWN_TAGS.has(tag) && (!t.parent || tag !== t.parent));

  return html`
    <li class="gtd-row" data-slug=${t.slug}>
      <label class="done-checkbox" title=${status === "Complete" ? "Mark not complete" : "Mark complete"}>
        <input type="checkbox" .checked=${status === "Complete"}
               @change=${() => actions.setStatus(t.slug, status === "Complete" ? "Active" : "Complete")}>
      </label>
      <span class="status-switch">
        ${PROJECT_STATUS_BUTTONS.map(([code, letter, cls]) => html`
          <button type="button" class="status-btn ${cls}${status === code ? " active" : ""}"
                  title="Mark ${code}" @click=${() => actions.setStatus(t.slug, code)}>${letter}</button>
        `)}
      </span>
      ${starToggle(t)}
      <a class="gtd-title${status === "Complete" ? " is-done" : ""}" href="/tiddler/${t.slug}">${gtd.displayName(t)}</a>
      <span class="gtd-row-tags">
        ${otherTags.map((tag) => html`<a class="tag" href="/tag/${encodeURIComponent(tag)}">${tag}</a>`)}
      </span>
    </li>`;
}

// A dashboard section: the titled <h2> (optional "+" new-item link and "view
// all" link) wrapping whatever body is passed. One place owns the panel
// chrome so a new view just supplies a title and a body.
export function panel(title, body, { addTags = null, addTitle = null, addOptions, viewAll = null, alert = false } = {}) {
  return html`
    <section class="gtd-panel${alert ? " gtd-panel-alert" : ""}">
      <h2>${title}
        ${addTags ? panelAdd(addTags, addTitle || `new ${title}`, addOptions) : ""}
        ${viewAll ? html` <a class="panel-link" href=${viewAll}>view all</a>` : ""}
      </h2>
      ${body}
    </section>`;
}

export function panelAdd(tags, title, { parent, starred } = {}) {
  const params = new URLSearchParams();
  if (Array.isArray(tags)) {
    for (const tag of tags) params.append("tag", tag);
  } else {
    params.set("tags", tags);
  }
  if (parent) params.set("parent", parent);
  if (starred) params.set("starred", "1");
  return html`<a class="panel-add" href=${`/new?${params}`} title=${title} aria-label=${title}>+</a>`;
}

// Each project gets a subheading, so the action rows can omit the [P] indicator.
export function projectGroup(grouped, tiddlers, knownProjects, knownContexts, emptyMsg, status) {
  if (!grouped.length) {
    return html`<ul class="gtd-list"><li class="muted-inline">${emptyMsg}</li></ul>`;
  }
  return grouped.map(([project, items]) => html`
    <div class="proj-group">
      <h3 class="proj-group-head">
        ${project !== null
          ? html`<a href="/tiddler/${doc.slugForTitle(tiddlers, project)}">${project}</a>
              ${panelAdd(["Action", status, project], `New ${status.toLowerCase()} action for ${project}`)}`
          : html`<span class="proj-none">No project</span>`}
      </h3>
      <ul class="gtd-list">
        ${keyedRows(items, (t) => actionRow(t, tiddlers, knownProjects, knownContexts, true))}
      </ul>
    </div>`);
}

function openDatePicker(e) {
  const input = e.currentTarget.nextElementSibling;
  if (!input) return;
  if (typeof input.showPicker === "function") {
    try { input.showPicker(); return; } catch (_) {}
  }
  input.focus();
  input.click();
}

// One <li class="gtd-row tickler-row"> for a Tickler: close checkbox, star,
// title, repeat badge, clickable due date (pops up native date picker).
export function tickerRow(t) {
  const done = t.tags.includes("Done");
  return html`
    <li class="gtd-row tickler-row" data-slug=${t.slug}>
      ${closeCheckbox(t)}
      ${starToggle(t)}
      <a class="gtd-title" href="/tiddler/${t.slug}">${t.title}</a>
      ${t.repeat && t.repeat !== "Once" ? html`<span class="tickler-repeat" title="repeats ${t.repeat}">↻ ${t.repeat}</span>` : ""}
      ${done
        ? html`<span class="tickler-due">${t.completed ? `done ${t.completed}` : t.due}</span>`
        : html`
          <span class="tickler-due-picker">
            <button type="button"
                    class="tickler-due tickler-due-btn${gtd.isOverdue(t) ? " overdue" : ""}${!t.due ? " unset" : ""}"
                    title="Click to choose next due date"
                    @click=${openDatePicker}>${t.due || "set date"}</button>
            <input type="date" class="tickler-date-input" tabindex="-1"
                   aria-label="Due date for ${t.title}"
                   .value=${t.due || ""}
                   @change=${(e) => actions.setTicklerDue(t.slug, e.target.value)}>
          </span>`}
    </li>`;
}
