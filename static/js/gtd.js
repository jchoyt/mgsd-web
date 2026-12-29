// gtd.js — port of gtd.py.
//
// Adds GTD (mGSD-style) capability on top of the plain tiddler model:
//
//   - An item's "type" is a tag: Action, Project, Context, Tickler.
//   - An item's status is also a tag, cycled through a fixed list:
//         Action:  Next -> Waiting For -> Future -> Done -> (back to Next)
//         Project: Active -> Someday/Maybe -> Complete -> (back to Active)
//   - An Action is linked to a Context or Project by being tagged with that
//     Context/Project's own title — the same trick [[wikilinks]] use, just
//     applied to tags instead of body text. No separate schema needed.
//   - A Tickler is a tiddler tagged "Tickler" with a `due` date and an
//     optional `repeat` interval; completing it either advances the due
//     date (repeating) or marks it Done (one-off).
//
// Tiddler fields are kept snake_case here (depends_on, not dependsOn) because
// these objects ARE the wire format shared with the server — no case
// conversion boundary, so no translation-layer bugs.
//
// Every function here is pure and takes the tiddler array as a parameter
// (never reaches into a global store) — that's what makes this testable in
// isolation, unlike gtd.py's implicit storage.list_tiddlers() calls.

export const ACTION_STATUSES = ["Next", "Waiting For", "Future", "Done"];
export const PROJECT_STATUSES = ["Active", "Someday/Maybe", "Complete"];
export const DONE_STATUSES = new Set(["Done", "Complete"]);
export const CLEANUP_DAYS = 30;
export const REPEAT_INTERVALS = ["Once", "Daily", "Weekly", "Fortnightly", "Monthly", "Yearly"];
export const TYPE_TAGS = ["Action", "Project", "Tickler"];
export const TAG_DEFINITION_TYPES = ["Context", "Contact", "Area", "Realm"];
export const PROTECTED_TAG_TYPES = ["Project", ...TAG_DEFINITION_TYPES];
export const SYSTEM_TAGS = new Set([
  "Action", "Project", "Tickler", "Context", "Contact", "Area", "Realm", "Reference",
  ...ACTION_STATUSES, ...PROJECT_STATUSES,
]);

// Tag names excluded from bulk removal in Manage tags and /tag/<tag>:
// system tags plus titles of any Project, Context, Contact, Area, or Realm.
export function protectedTags(tiddlers) {
  const blocked = new Set(SYSTEM_TAGS);
  for (const t of tiddlers) {
    if (t.title && PROTECTED_TAG_TYPES.some((type) => t.tags.includes(type))) {
      blocked.add(t.title);
    }
  }
  return blocked;
}

// The starting tag set for a quick-create link (?type=Action) that didn't
// pass an explicit ?tags= list — mirrors app.py's _new_tiddler_context().
const NEW_TIDDLER_PREFILL = {
  Action: ["Action", "Next"],
  Project: ["Project", "Active"],
  Tickler: ["Tickler"],
};

// prefillType/tagsParam are the raw ?type=/?tags= query params (tagsParam
// wins if present, comma-split and trimmed; otherwise fall back to the
// type's fixed starter set, or [] for a plain new tiddler).
export function prefillTagsForNew(prefillType, tagsParam) {
  if (tagsParam) return tagsParam.split(",").map((s) => s.trim()).filter(Boolean);
  return NEW_TIDDLER_PREFILL[prefillType] || [];
}

// --- date helpers (calendar-aware month/year math, matching
// dateutil.relativedelta's day-clamping behavior: Jan 31 + 1 month = Feb 28,
// not the naive JS Date rollover to Mar 3) -----------------------------

function pad2(n) { return String(n).padStart(2, "0"); }

function isoDate(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }

// "Today" per the browser's local clock — the server used its own local
// clock for date.today(); after this port, the client's clock becomes
// authoritative for stamping/comparing dates. See CLAUDE.md.
export function todayISO() {
  const d = new Date();
  return isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function daysInMonth(y, m1to12) {
  // day 0 of the *next* month = last day of this one.
  return new Date(y, m1to12, 0).getDate();
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return isoDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

function addMonths(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const total = (m - 1) + n;
  const newY = y + Math.floor(total / 12);
  const newM0 = ((total % 12) + 12) % 12; // 0-11
  const newD = Math.min(d, daysInMonth(newY, newM0 + 1));
  return isoDate(newY, newM0 + 1, newD);
}

const _REPEAT_STEP = {
  Daily: (s) => addDays(s, 1),
  Weekly: (s) => addDays(s, 7),
  Fortnightly: (s) => addDays(s, 14),
  Monthly: (s) => addMonths(s, 1),
  Yearly: (s) => addMonths(s, 12),
};

// --- type / status helpers ---------------------------------------------

export function isAction(t) { return t.tags.includes("Action"); }
export function isProject(t) { return t.tags.includes("Project"); }
export function isTickler(t) { return t.tags.includes("Tickler"); }
export function isContext(t) { return t.tags.includes("Context"); }

export function actionStatus(t) {
  if (t.tags.includes("Done")) return "Done";
  return ACTION_STATUSES.find((s) => t.tags.includes(s)) ?? null;
}

export function projectStatus(t) {
  if (t.tags.includes("Complete")) return "Complete";
  return PROJECT_STATUSES.find((s) => t.tags.includes(s)) ?? null;
}

export function isClosed(t) {
  if (isAction(t)) return actionStatus(t) === "Done";
  if (isProject(t)) return projectStatus(t) === "Complete";
  if (isTickler(t)) return t.tags.includes("Done");
  return false;
}

// Directly set an Action's or Project's status tag, rather than cycling
// through the sequence. Returns the new tag list, or null if `t` isn't an
// Action/Project or `newStatus` isn't valid for it.
export function setStatus(t, newStatus) {
  let cycle;
  if (isAction(t)) cycle = ACTION_STATUSES;
  else if (isProject(t)) cycle = PROJECT_STATUSES;
  else return null;

  if (!cycle.includes(newStatus)) return null;

  const kept = t.tags.filter((tag) => !cycle.includes(tag));
  return [...kept, newStatus];
}

const TYPE_STATUS_TAGS = {
  Action: [...ACTION_STATUSES, "Delegated"],
  Project: PROJECT_STATUSES,
  Tickler: ["Done"],
};
const ALL_TYPE_STATUS_TAGS = new Set(Object.values(TYPE_STATUS_TAGS).flat());
const RELATION_TYPES = {
  Context: ["Action"],
  Area: ["Project"],
  Project: ["Action", "Tickler"],
  Contact: ["Action", "Tickler"],
  Realm: TYPE_TAGS,
};

// The active tags and completion date drive dashboards and cleanup. Keep the
// other types' status and relationship tags separately so they can't affect
// those views. Scalar fields with a single owner stay in their usual fields.
export function convertType(t, newType, tiddlers = [], editedTags = t.tags) {
  const oldType = TYPE_TAGS.find((type) => t.tags.includes(type));
  if (!oldType || !TYPE_TAGS.includes(newType) || oldType === newType) return null;

  const statuses = { ...t.inactive?.statuses };
  statuses[oldType] = { tags: t.tags.filter((tag) => TYPE_STATUS_TAGS[oldType].includes(tag)), completed: t.completed || "" };
  const savedStatus = statuses[newType];
  delete statuses[newType];
  const defaults = NEW_TIDDLER_PREFILL[newType].slice(1);
  const enteredStatus = editedTags.filter((tag) => TYPE_STATUS_TAGS[newType].includes(tag) && !t.tags.includes(tag));
  const statusTags = enteredStatus.length ? enteredStatus
    : savedStatus?.tags.filter((tag) => TYPE_STATUS_TAGS[newType].includes(tag)) ?? defaults;

  const knownRelations = Object.entries(RELATION_TYPES).map(([relation, types]) => [namesWithTag(tiddlers, relation), types]);
  const tags = [];
  const inactiveTags = [];
  for (const tag of new Set([...editedTags, ...(t.inactive?.tags || [])])) {
    if (TYPE_TAGS.includes(tag) || ALL_TYPE_STATUS_TAGS.has(tag)) continue;
    const types = knownRelations.filter(([names]) => names.has(tag)).flatMap(([, types]) => types);
    if (tag === t.depends_on || tag === "Urgent") types.push("Action");
    (types.length && !types.includes(newType) ? inactiveTags : tags).push(tag);
  }

  return {
    tags: [...tags, newType, ...statusTags],
    completed: enteredStatus.length
      ? completedDate(savedStatus?.tags || [], statusTags, savedStatus?.completed || "") : savedStatus?.completed || "",
    inactive: { tags: inactiveTags, statuses },
  };
}

// The `completed` date to persist for a save: stamps today when a
// Done/Complete tag is newly applied, clears it if removed, otherwise keeps
// the existing date unchanged.
export function completedDate(prevTags, newTags, prevCompleted) {
  const wasDone = prevTags.some((tag) => DONE_STATUSES.has(tag));
  const isDone = newTags.some((tag) => DONE_STATUSES.has(tag));
  if (isDone && !wasDone) return todayISO();
  if (!isDone) return "";
  return prevCompleted;
}

// --- context / project grouping -----------------------------------------

export function contextNames(tiddlers) {
  return namesWithTag(tiddlers, "Context");
}

export function projectNames(tiddlers) {
  return namesWithTag(tiddlers, "Project");
}

export function namesWithTag(tiddlers, tag) {
  return new Set(tiddlers.filter((t) => t.tags.includes(tag)).map((t) => t.title));
}

export function actionNames(tiddlers) {
  return new Set(tiddlers.filter(isAction).map((t) => t.title));
}

export function contextOf(t, knownContexts) {
  return t.tags.find((tag) => knownContexts.has(tag)) ?? "No context";
}

export function projectOf(t, knownProjects) {
  return t.tags.find((tag) => knownProjects.has(tag)) ?? "No project";
}

// All of t's tags that are registered context names (usually one, but
// nothing stops tagging an action with more than one).
export function contextTags(t, knownContexts) {
  return t.tags.filter((tag) => knownContexts.has(tag));
}

// All of t's tags that are registered project names.
export function projectTags(t, knownProjects) {
  return t.tags.filter((tag) => knownProjects.has(tag));
}

// A sub-project shows as 'Parent::Child' so an alphabetical sort groups it
// under its parent; everything else shows as its plain title.
export function displayName(t) {
  if (isProject(t) && t.parent) return `${t.parent}::${t.title}`;
  return t.title;
}

// --- tickler scheduling ---------------------------------------------------

// Next due date for a repeating tickler: consistently increments currentDue
// (or today if unset) by exactly one recurrence interval. Returns null for
// 'Once' or an unrecognized repeat — caller should mark the tiddler Done
// instead of rescheduling it.
export function advanceDueDate(currentDue, repeat) {
  const step = _REPEAT_STEP[repeat];
  if (!step) return null;
  return step(currentDue || todayISO());
}

export function isOverdue(t) {
  if (!t.due) return false;
  return t.due <= todayISO();
}

// --- dashboard queries ------------------------------------------------

function cmpStr(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

export function actions(tiddlers, status = null, excludeStatus = null) {
  let items = tiddlers.filter(isAction);
  if (status) items = items.filter((t) => t.tags.includes(status));
  if (excludeStatus) items = items.filter((t) => !t.tags.includes(excludeStatus));
  return [...items].sort((a, b) => cmpStr(b.modified, a.modified)); // reverse=True
}

export function projects(tiddlers, status = null, excludeStatus = null) {
  let items = tiddlers.filter(isProject);
  if (status) items = items.filter((t) => t.tags.includes(status));
  if (excludeStatus) items = items.filter((t) => !t.tags.includes(excludeStatus));
  // Sort by display name ("Parent::Child") so sub-projects sit under their parent.
  return [...items].sort((a, b) => cmpStr(displayName(a).toLowerCase(), displayName(b).toLowerCase()));
}

// Bucket items into an object keyed by keyFn(item), with the keys sorted.
// The shared shape behind grouping by context or by project.
export function groupBy(items, keyFn) {
  const groups = {};
  for (const t of items) {
    const k = keyFn(t);
    (groups[k] ??= []).push(t);
  }
  const sorted = {};
  for (const k of Object.keys(groups).sort()) sorted[k] = groups[k];
  return sorted;
}

export function groupActionsByContext(tiddlers, items) {
  const known = contextNames(tiddlers);
  return groupBy(items, (t) => contextOf(t, known));
}

// Bucket actions under their linked project title (an action's first project
// tag; "No project" if it has none), the same way groupActionsByContext does
// for contexts. Groups are sorted by project name.
export function groupActionsByProject(tiddlers, items) {
  const known = projectNames(tiddlers);
  return groupBy(items, (t) => projectOf(t, known));
}

// Every action tagged with this project's title (how actions link to a project).
export function actionsForProject(tiddlers, projectTitle) {
  return tiddlers.filter((t) => isAction(t) && t.tags.includes(projectTitle));
}

// Every tickler tagged with this project's title (same linking convention as actions).
export function ticklersForProject(tiddlers, projectTitle) {
  return tiddlers.filter((t) => isTickler(t) && t.tags.includes(projectTitle));
}

// Every project whose parent field names this one (how sub-projects link to
// a parent — see displayName's "Parent::Child" convention).
export function subProjectsOf(tiddlers, projectTitle) {
  return tiddlers.filter((t) => isProject(t) && t.parent === projectTitle)
    .sort((a, b) => cmpStr(a.title.toLowerCase(), b.title.toLowerCase()));
}

// Bucket actions into the fixed status order (Next, Waiting For, Future,
// Done); actions with no recognized status are dropped.
export function groupActionsByStatus(items) {
  const groups = {};
  for (const s of ACTION_STATUSES) groups[s] = [];
  for (const t of items) {
    const status = actionStatus(t);
    if (status in groups) groups[status].push(t);
  }
  return groups;
}

export function ticklersDue(tiddlers, today = todayISO()) {
  const items = tiddlers.filter((t) => isTickler(t) && !t.tags.includes("Done"));
  return items.filter((t) => t.due && t.due <= today).sort((a, b) => cmpStr(a.due, b.due));
}

export function ticklersUpcoming(tiddlers, today = todayISO()) {
  const items = tiddlers.filter((t) => isTickler(t) && !t.tags.includes("Done"));
  return items.filter((t) => t.due > today).sort((a, b) => cmpStr(a.due, b.due));
}

// --- cleanup -------------------------------------------------------------

// Item types that can be "completed" and cleaned up, in display order, each
// paired with the predicate that recognizes it. Single source of truth for
// the Cleanup page's grouping and its per-type delete action.
export const TYPE_MATCHERS = {
  Action: isAction,
  Project: isProject,
  Tickler: isTickler,
};

function isValidISODate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

// Actions, Projects, and Ticklers marked Done/Complete more than `days` ago
// (or with no recorded completion date, assumed older than the threshold).
// Pure query — deleting them is the caller's job (doc.js), so this module
// stays free of mutation.
export function oldCompleted(tiddlers, days = CLEANUP_DAYS) {
  const cutoff = addDays(todayISO(), -days);
  const items = [];
  for (const t of tiddlers) {
    if (!t.tags.some((tag) => DONE_STATUSES.has(tag))) continue;
    if (!Object.values(TYPE_MATCHERS).some((matches) => matches(t))) continue;
    if (!t.completed || (isValidISODate(t.completed) && t.completed <= cutoff)) {
      items.push(t);
    }
  }
  return items.sort((a, b) => cmpStr(a.completed || "", b.completed || ""));
}

// Tag-defining tiddlers (Context, Contact, Area, Realm) that no other tiddler
// is tagged with — candidates for deletion on the Cleanup page.
export function unusedTagTiddlers(tiddlers) {
  const usedTags = new Set();
  for (const t of tiddlers) {
    for (const tag of t.tags) usedTags.add(tag);
    for (const tag of t.inactive?.tags || []) usedTags.add(tag);
  }
  return tiddlers
    .filter((t) =>
      t.tags.some((tag) => TAG_DEFINITION_TYPES.includes(tag))
      && !(isAction(t) || isProject(t) || isTickler(t))
      && !usedTags.has(t.title))
    .sort((a, b) => cmpStr(a.title.toLowerCase(), b.title.toLowerCase()));
}

export function groupOldCompleted(items) {
  const groups = {};
  for (const name of Object.keys(TYPE_MATCHERS)) groups[name] = [];
  for (const t of items) {
    for (const [name, matches] of Object.entries(TYPE_MATCHERS)) {
      if (matches(t)) {
        groups[name].push(t);
        break;
      }
    }
  }
  const result = {};
  for (const [name, group] of Object.entries(groups)) if (group.length) result[name] = group;
  return result;
}
