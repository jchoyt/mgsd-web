// editCard.js — the vanilla inline editor (title, raw tags, body) rendered as
// a river card when clicking "edit" on an existing tiddler. New tiddlers are
// created via the "+" title-prompt quick-create flow (promptQuickCreate in
// app.js) and then edited via their view card's autosaving GTD widgets or
// swapped into this editor for title/tags/body changes.

import { html } from "../../vendor/lit-html/lit-html.js";

export function editCardView(t, { onSave, onCancel, onClose, onMoveUp, onMoveDown } = {}) {
  const isProject = t.tags.includes("Project");
  const isAction = t.tags.includes("Action");
  const isTickler = t.tags.includes("Tickler");
  const placeholder = isProject ? "Project name" : isAction ? "Action name" : isTickler ? "Tickler name" : "Tiddler title";

  function submit(e) {
    e.preventDefault();
    onSave(new FormData(e.target));
  }
  function cancel(e) {
    e.preventDefault();
    onCancel();
  }

  // Root is the actions bar + form directly, not a .river-card wrapper — the
  // caller (app.js's buildEditCard) already creates <div class="river-card
  // editing" data-slug=...> as the lit-html container.
  return html`
    <div class="tiddler-actions edit-card-actions">
      <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
      <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
      <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>
    </div>
    <form class="editor" @submit=${submit}>
      <input type="hidden" name="slug" value=${t.slug}>
      <input type="hidden" name="parent" value=${t.parent}>
      <input type="hidden" name="depends_on" value=${t.depends_on}>
      <input type="hidden" name="due" value=${t.due}>
      <input type="hidden" name="repeat" value=${t.repeat}>
      <input type="hidden" name="starred" value=${t.starred ? "1" : ""}>

      <input class="title-input" type="text" name="title" placeholder=${placeholder}
             .value=${t.title} required autofocus>

      <textarea class="body-input" name="body" rows="18" .value=${t.body}
                placeholder="Write in markdown. Use [[Wikilinks]] to connect tiddlers, and &lt;&lt;macros&gt;&gt; for dynamic content."></textarea>

      <div class="editor-help">
        <strong>syntax:</strong>
        <code>[[Title]]</code> link ·
        <code>[[Label|Title]]</code> labeled link ·
        <code>&lt;&lt;list tag:"x"&gt;&gt;</code> ·
        <code>&lt;&lt;count tag:"x"&gt;&gt;</code> ·
        <code>&lt;&lt;today&gt;&gt;</code><br>
        Action / Project / Context / Tickler type and status live in the tags;
        contexts, project, dependency and dates are edited on the tiddler itself.
      </div>

      <input class="tags-input" type="text" name="tags" placeholder="tags, comma, separated"
             .value=${t.tags.join(", ")}>

      <div class="editor-actions">
        <button type="submit" class="primary">save</button>
        <a href="#" class="cancel edit-cancel" @click=${cancel}>cancel</a>
      </div>
    </form>`;
}
