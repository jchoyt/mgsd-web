import { html } from "../../vendor/lit-html/lit-html.js";
import * as actions from "../actions.js";
import * as gtd from "../gtd.js";
import {
  byMostRecentlyChanged, completionGroups, delegatedTasks, groupByTags, hasActiveProject,
  projectReview, realmIssues, ticklerSections,
} from "../dashboard-data.js";
import { closeButton } from "./dashboards.js";
import { actionRow, keyedRows, panel, panelAdd, projectRow, quickAdd, tickerRow } from "./macros.js";

function card(title, controls, sections, { onClose, onMoveUp, onMoveDown }) {
  return html`
    <div class="content-box">
      <header class="page-header">
        <div class="page-title-row">
          <h1>${title}</h1>${closeButton(onClose, onMoveUp, onMoveDown)}
        </div>
        ${controls ? html`<div class="work-controls">${controls}</div>` : ""}
      </header>
      ${sections.map((section) => html`<hr class="section-divider">${section}`)}
    </div>`;
}

function selection(options, key, choices, fallback = choices[0][0]) {
  const value = options.params.get(key);
  return choices.some(([option]) => option === value) ? value : fallback;
}

function select(options, label, key, value, choices) {
  return html`<label>${label}
    <select @change=${(e) => {
      const params = new URLSearchParams(options.params);
      params.set(key, e.target.value);
      options.onNavigate(`${options.path}?${params}`);
    }}>
      ${choices.map(([option, title]) => html`
        <option value=${option} ?selected=${value === option}>${title}</option>
      `)}
    </select>
  </label>`;
}

function createLink(tag) {
  return html`<a class="new-btn-inline" href="/new?tags=${encodeURIComponent(tag)}">+ new ${tag.toLowerCase()}</a>`;
}

function rows(items, row) {
  return html`<ul class="gtd-list">${items.length ? keyedRows(items, (t) => row(t))
    : html`<li class="muted-inline">None</li>`}</ul>`;
}

function titledRow(t, detail = "") {
  return html`<li class="gtd-row" data-slug=${t.slug}>
    <a class="gtd-title" href="/tiddler/${t.slug}">${t.title}</a>
    ${detail ? html`<span class="tickler-due">${detail}</span>` : ""}
  </li>`;
}

function groupedRows(items, row, groups, byTitle, unassigned, addItem) {
  if (!groups || !groups.length) return rows(items, row);
  return groups.map(([label, group]) => {
    const target = byTitle?.get(label);
    return html`<div class="proj-group">
      <h3 class="proj-group-head">
        ${target ? html`<a href="/tiddler/${target.slug}">${label}</a>` : label ?? unassigned}
        ${target && addItem ? addItem(label) : ""}
      </h3>
      ${rows(group, row)}
    </div>`;
  });
}

function groupFor(tiddlers, items, type, row, addTags, addOptions) {
  if (type === "flat") return rows(items, row);
  const matching = tiddlers.filter((t) => t.tags.includes(type));
  const titles = new Map(matching.map((t) => [t.title, t]));
  const addItem = addTags && ((label) => panelAdd([...addTags, label],
    `New ${addTags[0].toLowerCase()} for ${label}`, addOptions));
  return groupedRows(items, row, groupByTags(items, titles), titles, `No ${type.toLowerCase()}`, addItem);
}

function actionRows(tiddlers) {
  const projects = gtd.projectNames(tiddlers);
  const contexts = gtd.contextNames(tiddlers);
  return (t) => actionRow(t, tiddlers, projects, contexts);
}

const ACTION_GROUPS = [["Context", "Context"], ["Project", "Project"], ["Contact", "Contact"], ["flat", "None"]];
const ACTION_FILTERS = [
  ["all", "All statuses"], ["next-waiting", "Next & Waiting"],
  ...gtd.ACTION_STATUSES.map((status) => [status, status]),
];

export function actionsView({ tiddlers }, options) {
  const group = selection(options, "group", ACTION_GROUPS);
  const filter = selection(options, "status", ACTION_FILTERS);
  const labels = { Next: "Next Actions", "Waiting For": "Waiting For", Future: "Future Actions", Done: "Done Actions" };
  const actionList = gtd.actions(tiddlers);
  const action = actionRows(tiddlers);
  const statuses = filter === "all" ? gtd.ACTION_STATUSES
    : filter === "next-waiting" ? ["Next", "Waiting For"] : [filter];
  const sections = statuses.map((status) => {
    const items = actionList.filter((t) => gtd.actionStatus(t) === status);
    const tags = `Action,${status}`;
    const groups = status === "Done" && group === "flat"
      ? groupedRows(items, action, completionGroups(items))
      : groupFor(tiddlers, items, group, action, ["Action", status]);
    return panel(labels[status], html`${status === "Done" ? "" : quickAdd(tags, status)}${groups}`,
      { addTags: status === "Done" ? null : tags });
  });
  if (filter === "all") {
    const unclassified = actionList.filter((t) => !gtd.actionStatus(t));
    if (unclassified.length) sections.push(panel("No status", groupFor(tiddlers, unclassified, group, action, ["Action"])));
  }
  return card("Action Dashboard", html`
    ${select(options, "Show", "status", filter, ACTION_FILTERS)}
    ${select(options, "Group by", "group", group, ACTION_GROUPS)}
    ${group === "Contact" ? createLink("Contact") : ""}
  `, sections, options);
}

export function tagView({ tiddlers }, tag, options) {
  const tagged = tiddlers.filter((t) => t.tags.includes(tag));
  const actionList = gtd.actions(tagged);
  const projectList = gtd.projects(tagged);
  const ticklerList = tagged.filter(gtd.isTickler);
  const otherList = tagged.filter((t) => !gtd.isAction(t) && !gtd.isProject(t) && !gtd.isTickler(t));

  const group = selection(options, "group", ACTION_GROUPS);
  const filter = selection(options, "status", ACTION_FILTERS);
  const labels = { Next: "Next Actions", "Waiting For": "Waiting For", Future: "Future Actions", Done: "Done Actions" };
  const action = actionRows(tiddlers);
  const sections = [];

  if (actionList.length) {
    const statuses = filter === "all" ? gtd.ACTION_STATUSES
      : filter === "next-waiting" ? ["Next", "Waiting For"] : [filter];
    for (const status of statuses) {
      const items = actionList.filter((t) => gtd.actionStatus(t) === status);
      if (!items.length && filter === "all") continue;
      const groups = status === "Done" && group === "flat"
        ? groupedRows(items, action, completionGroups(items))
        : groupFor(tiddlers, items, group, action, ["Action", status, tag]);
      sections.push(panel(labels[status], groups));
    }
    if (filter === "all") {
      const unclassified = actionList.filter((t) => !gtd.actionStatus(t));
      if (unclassified.length) sections.push(panel("No status", groupFor(tiddlers, unclassified, group, action, ["Action", tag])));
    }
  }
  if (projectList.length) sections.push(panel("Projects", rows(projectList, projectRow)));
  if (ticklerList.length) sections.push(panel("Ticklers", rows(ticklerList, tickerRow)));
  if (otherList.length) sections.push(panel("Other Items", rows(otherList, titledRow)));
  if (!sections.length) sections.push(panel("Tagged Items", rows([], titledRow)));

  const canRemove = !gtd.SYSTEM_TAGS.has(tag) && tagged.length > 0;
  function onRemoveTag() {
    if (!confirm(`Remove tag “${tag}” from ${tagged.length} item${tagged.length === 1 ? "" : "s"}?`)) return;
    actions.removeTag(tag);
  }

  const controls = (actionList.length || canRemove) ? html`
    ${actionList.length ? select(options, "Show", "status", filter, ACTION_FILTERS) : ""}
    ${actionList.length ? select(options, "Group by", "group", group, ACTION_GROUPS) : ""}
    ${canRemove ? html`<button type="button" class="panel-delete-btn" @click=${onRemoveTag}>remove tag</button>` : ""}
  ` : null;

  return card(`#${tag}`, controls, sections, options);
}

export function urgentView({ tiddlers }, options) {
  const projects = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const urgent = gtd.actions(tiddlers).filter((t) => t.tags.includes("Urgent") && hasActiveProject(t, projects));
  const row = actionRows(tiddlers);
  return card("Urgent by Project", null, ["Next", "Waiting For", "Future"].map((status) => {
    const items = urgent.filter((t) => gtd.actionStatus(t) === status);
    const tags = `Action,${status},Urgent`;
    return panel(status, html`${quickAdd(tags, status)}${groupFor(tiddlers, items, "Project", row, ["Action", status, "Urgent"])}`,
      { addTags: tags });
  }), options);
}

export function starredView({ tiddlers }, options) {
  const choices = [["next", "Starred Next Actions"], ["all", "All Starred Items"]];
  const mode = selection(options, "mode", choices);
  const action = actionRows(tiddlers);
  const items = tiddlers.filter((t) => t.starred || t.tags.includes("Starred"));
  const starredActions = gtd.actions(items);
  const projects = gtd.projects(items);
  const ticklers = ticklerSections(items);
  const activeProjects = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const sections = mode === "next" ? [
    panel("Starred Next Actions", groupFor(tiddlers, starredActions.filter((t) => gtd.actionStatus(t) === "Next"
      && hasActiveProject(t, activeProjects)), "Context", action, ["Action", "Next"], { starred: true })),
    panel("Starred Ticklers Requiring Action", rows(ticklers.due, tickerRow)),
  ] : [
    panel("Starred Actions", rows(starredActions.filter((t) => gtd.actionStatus(t) !== "Done"), action)),
    panel("Starred Done Actions", rows(starredActions.filter((t) => gtd.actionStatus(t) === "Done"), action)),
    panel("Starred Projects", rows(projects.filter((t) => gtd.projectStatus(t) !== "Complete"), projectRow)),
    panel("Starred Completed Projects", rows(projects.filter((t) => gtd.projectStatus(t) === "Complete"), projectRow)),
    panel("Starred Ticklers", rows([...ticklers.due, ...ticklers.week, ...ticklers.later,
      ...ticklers.unscheduled, ...ticklers.completed], tickerRow)),
    panel("Other Starred Items", rows(items.filter((t) => !gtd.isAction(t) && !gtd.isProject(t) && !gtd.isTickler(t)), titledRow)),
  ];
  return card("Starred", select(options, "Show", "mode", mode, choices), sections, options);
}

export function projectsView({ tiddlers }, options) {
  const choices = [["status", "Status"], ["area", "Area"], ["subprojects", "Parent project"]];
  const modes = [["all", "All statuses"], ...gtd.PROJECT_STATUSES.map((status) => [status, status])];
  const group = selection(options, "group", choices);
  const status = selection(options, "status", modes);
  const items = gtd.projects(tiddlers).filter((t) => status === "all" || gtd.projectStatus(t) === status);
  const byProject = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const sections = group === "subprojects" ? [...byProject].flatMap(([title, project]) => {
    const children = items.filter((t) => t.parent === title);
    return children.length ? [panel(html`<a href="/tiddler/${project.slug}">${title}</a>`, rows(children, projectRow), {
      addTags: ["Project", status === "all" ? "Active" : status],
      addTitle: `New subproject for ${title}`,
      addOptions: { parent: title },
    })] : [];
  }) : gtd.PROJECT_STATUSES.filter((kind) => status === "all" || kind === status).map((kind) => {
    const matching = items.filter((t) => gtd.projectStatus(t) === kind);
    const content = group === "area" ? groupFor(tiddlers, matching, "Area", projectRow, ["Project", kind])
      : kind === "Complete" ? groupedRows(matching, projectRow, completionGroups(matching)) : rows(matching, projectRow);
    const tags = `Project,${kind}`;
    return panel(kind, html`${kind === "Complete" ? "" : quickAdd(tags, kind)}${content}`,
      { addTags: kind === "Complete" ? null : tags });
  });
  if (group === "subprojects" && !sections.length) sections.push(panel("Subprojects", rows([], projectRow)));
  if (group !== "subprojects" && status === "all") {
    const unclassified = items.filter((t) => !gtd.projectStatus(t));
    if (unclassified.length) sections.push(panel("No status", rows(unclassified, projectRow)));
  }
  return card("Projects Dashboard", html`
    ${select(options, "Show", "status", status, modes)}
    ${select(options, "Group by", "group", group, choices)}
    ${group === "area" ? createLink("Area") : ""}
  `, sections, options);
}

export function reviewView({ tiddlers }, options) {
  const review = projectReview(tiddlers);
  return card("Project Review", null, [
    panel("Active Projects With No Next Action", html`
      <p class="subtle">Active projects without a next action, active subproject, or upcoming tickler.</p>
      ${rows(review.stalled, projectRow)}
    `),
    panel("Someday/Maybe Projects With No Tickler", rows(review.someday, projectRow)),
    panel("Future Actions Without a Project", groupFor(tiddlers, review.standalone, "Context", actionRows(tiddlers), ["Action", "Future"])),
  ], options);
}

export function completedActionsView({ tiddlers }, options) {
  const done = gtd.actions(tiddlers).filter((t) => gtd.actionStatus(t) === "Done");
  const row = actionRows(tiddlers);
  return card("Completed Actions", null, [
    panel("By Completion Date", groupedRows(done, row, completionGroups(done))),
  ], options);
}

export function ticklersView({ tiddlers }, options) {
  const choices = [["flat", "None"], ["Contact", "Contact"]];
  const group = selection(options, "group", choices);
  const ticklers = ticklerSections(tiddlers);
  const sections = [
    ["Due Now", ticklers.due], ["Next 7 Days", ticklers.week], ["Later", ticklers.later],
    ["Unscheduled", ticklers.unscheduled], ["Completed", ticklers.completed, "Done"],
  ];
  return card("Ticklers", html`
    ${select(options, "Group by", "group", group, choices)}
    ${createLink("Tickler")}
    ${group === "Contact" ? createLink("Contact") : ""}
  `, sections.map(([title, items, status]) => panel(title,
    groupFor(tiddlers, items, group, tickerRow, status ? ["Tickler", status] : ["Tickler"]))),
  options);
}

export function delegatedView({ tiddlers }, options) {
  const { waiting, done } = delegatedTasks(tiddlers);
  const row = actionRows(tiddlers);
  return card("Delegated Tasks", html`${createLink("Contact")}${createLink("Action")}`, [
    panel("Delegated / Waiting For", groupFor(tiddlers, waiting, "Contact", row, ["Action", "Waiting For"]),
      { addTags: "Action,Waiting For" }),
    panel("Completed Delegated Tasks", groupFor(tiddlers, done, "Contact", row, ["Action", "Done", "Delegated"])),
  ], options);
}

export function referencesView({ tiddlers }, options) {
  const projects = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const references = tiddlers.filter((t) => t.tags.includes("Reference"));
  const inActiveProject = (t) => t.tags.some((tag) => projects.has(tag)) && hasActiveProject(t, projects);
  return card("Reference Items", createLink("Reference"), [
    panel("Reference Items for Active Projects", groupFor(tiddlers, references.filter(inActiveProject), "Project", titledRow)),
    panel("Other Reference Items", groupFor(tiddlers, references.filter((t) => !inActiveProject(t)), "Project", titledRow)),
  ], options);
}

export function mankoffView({ tiddlers }, options) {
  const projects = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const starred = tiddlers.filter((t) => t.starred || t.tags.includes("Starred"));
  const actionsInProgress = gtd.actions(tiddlers).filter((t) => hasActiveProject(t, projects));
  const action = actionRows(tiddlers);
  return card("Mankoff Dashboard", html`<p class="subtle">Contributed to the original mGSD by Ken Mankoff.</p>`, [
    ...["Next", "Waiting For"].map((status) => panel(status, groupFor(tiddlers,
      actionsInProgress.filter((t) => gtd.actionStatus(t) === status), "Project", action, ["Action", status]))),
    panel("Starred Actions", rows(gtd.actions(starred).filter((t) => gtd.actionStatus(t) !== "Done"), action)),
    panel("Starred Projects", rows(gtd.projects(starred).filter((t) => gtd.projectStatus(t) !== "Complete"), projectRow)),
    panel("Other Starred Items", rows(starred.filter((t) => !gtd.isAction(t) && !gtd.isProject(t)),
      (t) => gtd.isTickler(t) ? tickerRow(t) : titledRow(t))),
    panel("Last 30 Modifications", rows(byMostRecentlyChanged(tiddlers.filter((t) => t.modified)).slice(0, 30),
      (t) => titledRow(t, t.modified.slice(0, 10)))),
  ], options);
}

export function realmsView({ tiddlers }, options) {
  const issues = realmIssues(tiddlers);
  const panels = [
    ["Actions and Projects", issues.actions], ["Projects and Areas", issues.areas], ["Subprojects and Parents", issues.subprojects],
  ];
  return card("Mismatched Realms", html`${createLink("Realm")}${createLink("Area")}`, panels.map(([title, entries]) =>
    panel(title, html`<ul class="gtd-list">
      ${entries.length ? entries.map(({ item, parent, parentName, reason }) => html`
        <li class="gtd-row" data-slug=${item.slug}>
          <a class="gtd-title" href="/tiddler/${item.slug}">${item.title}</a>
          ${parent ? html`<a href="/tiddler/${parent.slug}">${parent.title}</a>` : parentName || ""}
          <span class="tickler-due">${reason}</span>
        </li>
      `) : html`<li class="muted-inline">None</li>`}
    </ul>`)), options);
}

export function captureView(_doc, options) {
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const outline = form.elements.namedItem("outline");
    const status = form.querySelector("[role=status]");
    try {
      const records = actions.bulkQuickAdd(outline.value);
      outline.value = "";
      status.textContent = `Created ${records.length} ${records.length === 1 ? "item" : "items"}.`;
    } catch (err) {
      status.textContent = err.message;
    }
    outline.focus();
  }
  return card("Quick Add", null, [html`
    <form class="bulk-capture" @submit=${submit}>
      <p class="subtle">Enter project titles on their own lines. Start actions with a dot. A blank line ends a project.
        Use | to add tags or name an existing project. Use |W for Waiting For or |F for Future.</p>
      <label>Project and action outline
        <textarea name="outline" rows="10" placeholder="Paint the shed&#10;.Buy paint|Errand&#10;.Choose a color|W"></textarea>
      </label>
      <div class="work-controls"><button class="new-btn-inline" type="submit">Create items</button> <span role="status"></span></div>
    </form>
  `], options);
}
