// tiddlerCard.js — lit-html port of templates/_tiddler_card.html: one
// tiddler's rich view as a river card. This is where wikitext.js (markdown +
// sanitize) goes live for the first time — bodyHtml below is untrusted,
// multi-user input, sanitized by wikitext.render() before unsafeHTML injects
// it (the one place in the app this directive is used — see wikitext.js's
// sanitizer config for why DOMPurify is configured explicitly rather than
// left at its defaults).

import { html } from "../../vendor/lit-html/lit-html.js";
import { unsafeHTML } from "../../vendor/lit-html/directives/unsafe-html.js";
import * as gtd from "../gtd.js";
import * as doc from "../doc.js";
import * as wikitext from "../wikitext.js";
import * as actions from "../actions.js";
import { closeCheckbox, starToggle, actionRow, tickerRow, projectRow, keyedRows } from "./macros.js";

// Reads the CURRENT state of every gtd-widgets control from the DOM — same
// idea as FormData(form) in the original, since these controls no longer
// live inside a real <form>. Any one field's @change handler calls this to
// gather its siblings' current values too (matching the original's "submit
// the whole form on any single change" behavior).
function readGtdWidgets(root) {
  return {
    contexts: [...root.querySelectorAll('input[name="context"]:checked')].map((el) => el.value),
    project: root.querySelector('select[name="project"]')?.value,
    dependsOn: root.querySelector('select[name="depends_on"]')?.value,
    due: root.querySelector('input[name="due"]')?.value,
    repeat: root.querySelector('select[name="repeat"]')?.value,
    parent: root.querySelector('select[name="parent"]')?.value,
  };
}

function onWidgetChange(slug, e) {
  const root = e.target.closest(".gtd-widgets");
  actions.updateFields(slug, readGtdWidgets(root));
}

// Also the statuses worth a quick-add "+" on a project's own action groups —
// "Done" is excluded there since there's no reason to quick-create an
// already-done action.
const STATUS_RADIOS = ["Next", "Waiting For", "Future"];

function relationField(t, tiddlers, type, label, single = false) {
  const titles = [...gtd.namesWithTag(tiddlers, type)].filter((title) => title !== t.title).sort();
  if (single && titles.length) {
    const current = t.tags.find((tag) => titles.includes(tag)) || "";
    return html`<div class="gtd-fields">
      <label>${label}
        <select @change=${(e) => actions.setRelationTags(t.slug, type, [e.target.value])}>
          <option value="" ?selected=${!current}>— none —</option>
          ${titles.map((title) => html`<option value=${title} ?selected=${current === title}>${title}</option>`)}
        </select>
      </label>
    </div>`;
  }
  return html`<div class="gtd-fields">
    <span class="gtd-fields-label">${label}</span>
    ${titles.map((title) => html`<label>
      <input type="checkbox" .checked=${t.tags.includes(title)}
        @change=${(e) => {
          const selected = new Set(t.tags.filter((tag) => titles.includes(tag)));
          if (e.target.checked) selected.add(title);
          else selected.delete(title);
          actions.setRelationTags(t.slug, type, [...selected]);
        }}> ${title}
    </label>`)}
    ${titles.length ? "" : html`<a href="/new?tags=${type}">+ new ${type.toLowerCase()}</a>`}
  </div>`;
}

export function tiddlerCardView(t, tiddlers, { onClose, onMoveUp, onMoveDown } = {}) {
  const isAction = gtd.isAction(t);
  const isProject = gtd.isProject(t);
  const isTickler = gtd.isTickler(t);

  const knownContexts = gtd.contextNames(tiddlers);
  const knownProjects = gtd.projectNames(tiddlers);
  const knownActions = gtd.actionNames(tiddlers);
  const knownContextsSorted = [...knownContexts].sort();
  const knownProjectsSorted = [...knownProjects].sort();
  const knownActionsSorted = [...knownActions].sort();

  const selectedProject = t.tags.find((tag) => knownProjects.has(tag)) || "";
  const checkedContexts = new Set(gtd.contextTags(t, knownContexts));

  const currentType = isAction ? "Action" : isProject ? "Project" : isTickler ? "Tickler" : "";
  const otherTypes = gtd.TYPE_TAGS.filter((x) => currentType && x !== currentType);

  const closed = isAction ? gtd.actionStatus(t) === "Done"
    : isProject ? gtd.projectStatus(t) === "Complete"
    : isTickler ? t.tags.includes("Done")
    : false;

  const bodyHtml = wikitext.render(t.body, tiddlers);

  // Only plain (non-GTD) tiddlers render the "linked from" backlinks aside;
  // skip scanning the link index for Action/Project/Tickler cards.
  let backlinkEntries = [];
  if (!(isAction || isProject || isTickler)) {
    const { backlinks } = wikitext.buildLinkIndex(tiddlers);
    backlinkEntries = [...(backlinks.get(t.title) || [])].sort()
      .map((title) => [title, doc.slugForTitle(tiddlers, title)]);
  }

  let projectActions = null;
  let projectTicklers = null;
  let projectSubProjects = null;
  if (isProject) {
    projectActions = gtd.groupActionsByStatus(
      gtd.actionsForProject(tiddlers, t.title).filter((a) => gtd.actionStatus(a) !== "Done"));
    projectTicklers = gtd.ticklersForProject(tiddlers, t.title)
      .filter((tk) => !tk.tags.includes("Done"))
      .sort((a, b) => (a.due || "9999-99-99").localeCompare(b.due || "9999-99-99"));
    projectSubProjects = gtd.subProjectsOf(tiddlers, t.title).filter((p) => gtd.projectStatus(p) !== "Complete");
  }

  // "+" next to a project's Actions/Ticklers group header — opens the full
  // new-item form pre-tagged with this project (and, for an action, the
  // given status). status is omitted for a tickler — it has no such tag.
  function projectAddLink(typeTag, status, title) {
    const parts = [typeTag, t.title];
    if (status) parts.push(status);
    const tags = encodeURIComponent(parts.join(","));
    return html`<a class="panel-add" href="/new?tags=${tags}" title=${title}>+</a>`;
  }

  function onConvert(target) {
    if (!confirm(`Convert this ${currentType} to a ${target}? Clears status, due date, dependency and parent fields specific to ${currentType}.`)) return;
    actions.convertType(t.slug, target);
  }
  function onDelete() {
    if (!confirm("Delete this tiddler?")) return;
    actions.deleteTiddler(t.slug);
    if (onClose) onClose();
  }

  // Root is <article>, not a .river-card wrapper — the caller (app.js's
  // buildTiddlerCard/refreshCard) owns that persistent element and renders
  // this into it, so re-renders diff against the same live DOM instead of
  // creating a fresh (and, if this template included its own wrapper, a
  // NESTED duplicate) .river-card every time.
  return html`
      <article class="tiddler">
        <header class="tiddler-header">
          <div class="tiddler-title-row">
            ${closeCheckbox(t, onClose)}
            <h1 class=${closed ? "is-done" : ""}>${t.title}</h1>
            ${starToggle(t)}
          </div>
          <div class="tiddler-actions">
            <a href="/tiddler/${t.slug}/edit">edit</a>
            ${otherTypes.map((target) => html`
              <button type="button" @click=${() => onConvert(target)}>→ ${target}</button>
            `)}
            <button type="button" @click=${onDelete}>delete</button>
            <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
            <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
            <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>
          </div>
        </header>

        ${isAction || isProject || isTickler ? html`
          ${isAction ? html`
            <div class="gtd-fields">
              <span class="gtd-fields-label">status</span>
              ${STATUS_RADIOS.map((s) => html`
                <label><input type="radio" name="status" .checked=${gtd.actionStatus(t) === s}
                       @change=${() => actions.setStatus(t.slug, s)}> ${s}</label>
              `)}
            </div>
          ` : ""}

          <div class="gtd-widgets">
            ${isProject ? html`
              <div class="gtd-fields">
                <label>parent project
                  <select name="parent" @change=${(e) => onWidgetChange(t.slug, e)}>
                    <option value="">— none —</option>
                    ${knownProjectsSorted.filter((p) => p !== t.title).map((p) => html`
                      <option value=${p} ?selected=${p === t.parent}>${p}</option>
                    `)}
                  </select>
                </label>
                <span class="gtd-fields-hint">makes this a sub-project, shown as "parent::this"</span>
              </div>
            ` : ""}

            ${isAction || isTickler ? html`
              <div class="gtd-fields">
                <label>project
                  <select name="project" @change=${(e) => onWidgetChange(t.slug, e)}>
                    <option value="">— none —</option>
                    ${knownProjectsSorted.map((p) => html`
                      <option value=${p} ?selected=${p === selectedProject}>${p}</option>
                    `)}
                  </select>
                </label>
              </div>
            ` : ""}

            ${isAction ? html`
              <div class="gtd-fields">
                <label>depends on
                  <select name="depends_on" @change=${(e) => onWidgetChange(t.slug, e)}>
                    <option value="">— nothing —</option>
                    ${knownActionsSorted.filter((a) => a !== t.title).map((a) => html`
                      <option value=${a} ?selected=${a === t.depends_on}>${a}</option>
                    `)}
                  </select>
                </label>
                <span class="gtd-fields-hint">newly setting this moves the action to Future</span>
              </div>
            ` : ""}

            ${isTickler ? html`
              <div class="gtd-fields">
                <label>due <input type="date" name="due" .value=${t.due} @change=${(e) => onWidgetChange(t.slug, e)}></label>
                <label>repeat
                  <select name="repeat" @change=${(e) => onWidgetChange(t.slug, e)}>
                    <option value="">—</option>
                    ${gtd.REPEAT_INTERVALS.map((interval) => html`
                      <option value=${interval} ?selected=${t.repeat === interval}>${interval}</option>
                    `)}
                  </select>
                </label>
              </div>
            ` : ""}

            ${isAction ? html`
              <div class="gtd-fields">
                <span class="gtd-fields-label">contexts</span>
                ${knownContextsSorted.length ? knownContextsSorted.map((ctx) => html`
                  <label><input type="checkbox" name="context" value=${ctx} .checked=${checkedContexts.has(ctx)}
                         @change=${(e) => onWidgetChange(t.slug, e)}> ${ctx}</label>
                `) : html`<span class="gtd-fields-hint">no contexts yet — tag a tiddler "Context" to create one</span>`}
              </div>
            ` : ""}
          </div>
        ` : ""}

        ${isAction || isTickler ? relationField(t, tiddlers, "Contact", "contacts") : ""}
        ${isProject ? relationField(t, tiddlers, "Area", "areas") : ""}
        ${isAction || isProject || isTickler || t.tags.includes("Area")
          ? relationField(t, tiddlers, "Realm", "realm", true) : ""}
        ${t.tags.includes("Reference") && !isAction && !isProject && !isTickler
          ? relationField(t, tiddlers, "Project", "projects") : ""}

        <div class="tiddler-body">${unsafeHTML(bodyHtml)}</div>

        ${projectActions !== null ? html`
          <hr class="section-divider">
          <div class="project-columns">
            <div class="project-col">
              <section class="gtd-panel project-actions">
                <h2>Actions
                  ${projectAddLink("Action", "Next", "new next action for this project")}
                </h2>
                ${gtd.ACTION_STATUSES.map((status) => {
                  const items = projectActions[status];
                  const quickAddable = STATUS_RADIOS.includes(status);
                  if (!quickAddable && !items.length) return "";
                  return html`
                    <div class="project-actions-group">
                      <h3>${status}
                        ${quickAddable ? projectAddLink("Action", status, `new ${status.toLowerCase()} action for this project`) : ""}
                      </h3>
                      <ul class="gtd-list">${items.length
                        ? keyedRows(items, (a) => actionRow(a, tiddlers, knownProjects, knownContexts, true))
                        : html`<li class="muted-inline">nothing here yet</li>`}</ul>
                    </div>`;
                })}
              </section>
            </div>

            <div class="project-col">
              <section class="gtd-panel project-actions">
                <h2>Sub-projects</h2>
                <ul class="gtd-list">${projectSubProjects.length
                  ? keyedRows(projectSubProjects, projectRow)
                  : html`<li class="muted-inline">no sub-projects</li>`}</ul>
              </section>

              <hr class="section-divider">

              <section class="gtd-panel project-actions">
                <h2>Ticklers
                  ${projectAddLink("Tickler", null, "new tickler for this project")}
                </h2>
                <ul class="gtd-list">${projectTicklers.length
                  ? keyedRows(projectTicklers, tickerRow)
                  : html`<li class="muted-inline">nothing here yet</li>`}</ul>
              </section>
            </div>
          </div>
        ` : ""}

        ${!(isAction || isProject || isTickler) ? html`
          <hr class="section-divider">
          <aside class="backlinks">
            <h3>linked from</h3>
            ${backlinkEntries.length ? html`
              <ul>${backlinkEntries.map(([title, slug]) => html`<li><a href="/tiddler/${slug}">${title}</a></li>`)}</ul>
            ` : html`<p class="muted">nothing links here yet</p>`}
          </aside>
        ` : ""}

        <hr class="section-divider">
        <footer class="tiddler-meta">
          <span>created ${t.created.slice(0, 10)}</span>
          <span>modified ${t.modified.slice(0, 10)}</span>
        </footer>
        ${t.tags.length ? html`<p class="tiddler-tags-line">Tags: ${t.tags.join(", ")}</p>` : ""}
      </article>`;
}
