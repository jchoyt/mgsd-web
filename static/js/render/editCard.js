// editCard.js — lit-html port of templates/_edit_card.html: the vanilla
// editor (title/tags/body, identical for every type), rendered as a river
// card. Used both for editing an existing tiddler in place and for a
// brand-new tiddler (which additionally exposes the GTD-only fields up
// front, since there's no slug yet to autosave against — see
// static/js/render/tiddlerCard.js for the autosaving view-page widgets that
// cover those fields afterward).

import { html } from "../../vendor/lit-html/lit-html.js";
import * as gtd from "../gtd.js";

const REPEAT_OPTIONS = ["Once", "Daily", "Weekly", "Fortnightly", "Monthly", "Yearly"];
const STATUS_RADIOS = ["Next", "Waiting For", "Future"];

// t: existing Tiddler, or null for a brand-new one. prefillTags: the tag
// list a new tiddler starts with (ignored when t is set — see
// gtd.prefillTagsForNew for how it's derived from ?type=/?tags=).
export function editCardView(t, tiddlers, prefillTags, { onSave, onCancel, onClose, onMoveUp, onMoveDown } = {}) {
  const tagList = t ? t.tags : prefillTags;
  const knownContexts = [...gtd.contextNames(tiddlers)].sort();
  const knownProjects = [...gtd.projectNames(tiddlers)].sort();
  const knownActions = [...gtd.actionNames(tiddlers)].sort();
  const selectedProject = tagList.find((tag) => knownProjects.includes(tag)) || "";

  const isProject = tagList.includes("Project");
  const isAction = tagList.includes("Action");
  const isTickler = tagList.includes("Tickler");

  // A brand-new action gets its own status control (mirrors the view page's
  // radios, see tiddlerCard.js) instead of leaving Next/Waiting For/Future
  // sitting in the raw tags text — pull whichever's present out of
  // otherTags, same as `selectedProject` already is, so there's one source
  // of truth for it. null for an existing edit (no status control there —
  // status stays part of the free-text tags, same as before) or a new
  // non-action, so the exclusion below is a no-op in both those cases.
  const initialStatus = (!t && isAction) ? (STATUS_RADIOS.find((s) => tagList.includes(s)) || "Next") : null;
  const otherTags = tagList.filter((tag) => !knownContexts.includes(tag) && tag !== selectedProject && tag !== initialStatus);

  const placeholder = isProject ? "Project name" : isAction ? "Action name" : isTickler ? "Tickler name" : "Tiddler title";

  function submit(e) {
    e.preventDefault();
    onSave(new FormData(e.target));
  }
  function cancel(e) {
    e.preventDefault();
    onCancel();
  }

  return html`
    <div class="river-card editing" data-slug=${t ? t.slug : ""}>
      <div class="tiddler-actions edit-card-actions">
        <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
        <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
        <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>
      </div>
      <form class="editor" @submit=${submit}>
        ${t ? html`
          <input type="hidden" name="slug" value=${t.slug}>
          <input type="hidden" name="parent" value=${t.parent}>
          <input type="hidden" name="depends_on" value=${t.depends_on}>
          <input type="hidden" name="due" value=${t.due}>
          <input type="hidden" name="repeat" value=${t.repeat}>
          <input type="hidden" name="starred" value=${t.starred ? "1" : ""}>
        ` : ""}

        <input class="title-input" type="text" name="title" placeholder=${placeholder}
               .value=${t ? t.title : ""} required autofocus>

        ${!t && (isProject || isAction || isTickler) ? html`
          <div class="gtd-fields-group">
            ${isProject ? html`
              <div class="gtd-fields">
                <label>parent project
                  <select name="parent">
                    <option value="">— none —</option>
                    ${knownProjects.map((p) => html`<option value=${p}>${p}</option>`)}
                  </select>
                </label>
                <span class="gtd-fields-hint">makes this a sub-project, shown as “parent::this”</span>
              </div>
            ` : ""}

            ${isAction || isTickler ? html`
              <div class="gtd-fields">
                <label>project
                  <select name="project">
                    <option value="">— none —</option>
                    ${knownProjects.map((p) => html`<option value=${p} ?selected=${p === selectedProject}>${p}</option>`)}
                  </select>
                </label>
              </div>
            ` : ""}

            ${isAction ? html`
              <div class="gtd-fields">
                <label>depends on
                  <select name="depends_on">
                    <option value="">— nothing —</option>
                    ${knownActions.map((a) => html`<option value=${a}>${a}</option>`)}
                  </select>
                </label>
                <span class="gtd-fields-hint">setting this starts the action in Future</span>
              </div>
            ` : ""}

            ${isAction ? html`
              <div class="gtd-fields">
                <span class="gtd-fields-label">status</span>
                ${STATUS_RADIOS.map((s) => html`
                  <label><input type="radio" name="status" value=${s} ?checked=${s === initialStatus}> ${s}</label>
                `)}
              </div>
            ` : ""}

            ${isTickler ? html`
              <div class="gtd-fields">
                <label>due <input type="date" name="due"></label>
                <label>repeat
                  <select name="repeat">
                    <option value="">—</option>
                    ${REPEAT_OPTIONS.map((interval) => html`<option value=${interval}>${interval}</option>`)}
                  </select>
                </label>
              </div>
            ` : ""}

            ${isAction ? html`
              <div class="gtd-fields">
                <span class="gtd-fields-label">contexts</span>
                ${knownContexts.length ? knownContexts.map((ctx) => html`
                  <label><input type="checkbox" name="context" value=${ctx}> ${ctx}</label>
                `) : html`<span class="gtd-fields-hint">no contexts yet — tag a tiddler "Context" to create one</span>`}
              </div>
            ` : ""}
          </div>
        ` : ""}

        <textarea class="body-input" name="body" rows="18" .value=${t ? t.body : ""}
                  placeholder="Write in markdown. Use [[Wikilinks]] to connect tiddlers, and &lt;&lt;macros&gt;&gt; for dynamic content."></textarea>

        <div class="editor-help">
          <strong>syntax:</strong>
          <code>[[Title]]</code> link ·
          <code>[[Label|Title]]</code> labeled link ·
          <code>&lt;&lt;list tag:"x"&gt;&gt;</code> ·
          <code>&lt;&lt;count tag:"x"&gt;&gt;</code> ·
          <code>&lt;&lt;today&gt;&gt;</code>
          ${t ? html`<br>
          Action / Project / Context / Tickler type and status live in the tags;
          contexts, project, dependency and dates are edited on the tiddler itself.` : ""}
        </div>

        <input class="tags-input" type="text" name="tags" placeholder="tags, comma, separated"
               .value=${otherTags.join(", ")}>

        <div class="editor-actions">
          <button type="submit" class="primary">save</button>
          <a href="#" class="cancel edit-cancel" @click=${cancel}>cancel</a>
        </div>
      </form>
    </div>`;
}
