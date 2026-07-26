// home.js — client-side render of the home working view, replacing the
// server round-trip that templates/_home.html + app.py's index() used to
// do. Mirrors index()'s data shape exactly (ticklersDue/next/waiting/future
// grouped by project) so the view is unchanged from the user's perspective
// — only where the HTML comes from has changed. Opened as an ordinary view
// card (url "/", see clientViewTemplate in app.js) — no special pinned
// position; it can be moved and closed like any other card.

import { html } from "../../vendor/lit-html/lit-html.js";
import * as gtd from "../gtd.js";
import { panel, projectGroup, tickerRow, keyedRows } from "./macros.js";

function sum(grouped) {
  return Object.values(grouped).reduce((total, items) => total + items.length, 0);
}

export function homeView(doc, { onClose, onMoveUp, onMoveDown } = {}) {
  const tiddlers = doc.tiddlers;
  // Sets, not sorted arrays: actionRow only ever does membership tests
  // (gtd.projectTags/contextTags use .has()) — nothing here iterates these
  // in a particular order, so there's no reason to convert.
  const knownProjects = gtd.projectNames(tiddlers);
  const knownContexts = gtd.contextNames(tiddlers);

  const ticklersDue = gtd.ticklersDue(tiddlers);
  const nextGrouped = gtd.groupActionsByProject(tiddlers, gtd.actions(tiddlers, "Next", "Done"));
  const waitingGrouped = gtd.groupActionsByProject(tiddlers, gtd.actions(tiddlers, "Waiting For", "Done"));
  const futureGrouped = gtd.groupActionsByProject(tiddlers, gtd.actions(tiddlers, "Future", "Done"));

  const group = (grouped, emptyMsg) => projectGroup(grouped, tiddlers, knownProjects, knownContexts, emptyMsg);

  return html`
    <div class="content-box home-view">
      <header class="page-header">
        <div class="page-title-row">
          <h1>home</h1>
          <div class="tiddler-actions">
            <button type="button" class="card-move-up" title="move up" aria-label="move up" @click=${onMoveUp}>↑</button>
            <button type="button" class="card-move-down" title="move down" aria-label="move down" @click=${onMoveDown}>↓</button>
            <button type="button" class="card-close" title="close" aria-label="close" @click=${onClose}>×</button>
          </div>
        </div>
        <p class="subtle">your working view · <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>n</kbd>/<kbd>w</kbd>/<kbd>f</kbd> status · <kbd>d</kbd> done · <kbd>c</kbd> capture</p>
      </header>

      <div class="home-columns">
        <div class="home-col">
          ${ticklersDue.length ? html`
            ${panel("ticklers", null, html`<ul class="gtd-list">${keyedRows(ticklersDue, tickerRow)}</ul>`,
              { addTags: "Tickler", addTitle: "new tickler" })}
            <hr class="section-divider">
          ` : ""}

          ${panel("next actions", sum(nextGrouped), group(nextGrouped, "nothing next"),
            { addTags: "Action,Next", addTitle: "new next action" })}
        </div>

        <div class="home-col">
          ${panel("future", sum(futureGrouped), group(futureGrouped, "nothing on the back burner"),
            { addTags: "Action,Future", addTitle: "new future action" })}
          <hr class="section-divider">
          ${panel("waiting for", sum(waitingGrouped), group(waitingGrouped, "not waiting on anything"),
            { addTags: "Action,Waiting For", addTitle: "new waiting-for action" })}
        </div>
      </div>
    </div>`;
}
