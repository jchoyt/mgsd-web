import * as gtd from "./gtd.js";

export function groupByTags(items, names, { firstOnly = false } = {}) {
  const groups = new Map();
  for (const item of items) {
    const tags = item.tags.filter((tag) => names.has(tag));
    const groupTags = tags.length ? (firstOnly ? tags.slice(0, 1) : tags) : [null];
    for (const tag of new Set(groupTags)) {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(item);
    }
  }
  return [...groups].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : a.localeCompare(b));
}

export function byMostRecentlyChanged(items) {
  return [...items].sort((a, b) => (b.modified || b.created || "").localeCompare(a.modified || a.created || ""));
}

export function completionGroups(items) {
  const byDate = new Map();
  for (const item of items) {
    const date = item.completed || "Completion date unknown";
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(item);
  }
  return [...byDate].sort(([a], [b]) => {
    if (a === "Completion date unknown") return 1;
    if (b === "Completion date unknown") return -1;
    return b.localeCompare(a);
  });
}

export function ticklerSections(tiddlers, today = gtd.todayISO()) {
  const upcoming = gtd.ticklersUpcoming(tiddlers, today);
  const weekEnd = gtd.addDays(today, 7);
  return {
    due: gtd.ticklersDue(tiddlers, today),
    week: upcoming.filter((t) => t.due <= weekEnd),
    later: upcoming.filter((t) => t.due > weekEnd),
    unscheduled: tiddlers.filter((t) => gtd.isTickler(t) && !t.due && !t.tags.includes("Done")),
    completed: byMostRecentlyChanged(tiddlers.filter((t) => gtd.isTickler(t) && t.tags.includes("Done"))),
  };
}

export function projectReview(tiddlers, today = gtd.todayISO()) {
  const projects = gtd.projects(tiddlers);
  const activeParents = new Set(projects.filter((t) => gtd.projectStatus(t) === "Active").map((t) => t.parent));
  const ticks = ticklerSections(tiddlers, today);
  const projectsWithTicklers = new Set([...ticks.due, ...ticks.week, ...ticks.later, ...ticks.unscheduled]
    .flatMap((t) => t.tags));
  const projectsWithUpcomingTicklers = new Set([...ticks.week, ...ticks.later].flatMap((t) => t.tags));
  const nextProjectTags = new Set(tiddlers.filter((t) => gtd.isAction(t) && gtd.actionStatus(t) === "Next")
    .flatMap((t) => t.tags));
  const projectNames = gtd.projectNames(tiddlers);
  return {
    stalled: projects.filter((t) => gtd.projectStatus(t) === "Active" && !activeParents.has(t.title)
      && !nextProjectTags.has(t.title) && !projectsWithUpcomingTicklers.has(t.title)),
    someday: projects.filter((t) => gtd.projectStatus(t) === "Someday/Maybe" && !projectsWithTicklers.has(t.title)),
    standalone: gtd.actions(tiddlers).filter((t) => gtd.actionStatus(t) === "Future"
      && !t.tags.some((tag) => projectNames.has(tag))),
  };
}

export function delegatedTasks(tiddlers) {
  const contacts = gtd.namesWithTag(tiddlers, "Contact");
  const assigned = gtd.actions(tiddlers).filter((t) => t.tags.some((tag) => contacts.has(tag)));
  return {
    waiting: assigned.filter((t) => gtd.actionStatus(t) === "Waiting For"),
    done: assigned.filter((t) => gtd.actionStatus(t) === "Done"
      && (t.tags.includes("Delegated") || t.tags.includes("Waiting For"))),
  };
}

export function hasActiveProject(t, projects) {
  const linked = t.tags.filter((tag) => projects.has(tag));
  return !linked.length || linked.some((tag) => gtd.projectStatus(projects.get(tag)) === "Active");
}

export function realmIssues(tiddlers) {
  const realms = gtd.namesWithTag(tiddlers, "Realm");
  const projects = new Map(gtd.projects(tiddlers).map((t) => [t.title, t]));
  const areas = new Map(tiddlers.filter((t) => t.tags.includes("Area")).map((t) => [t.title, t]));
  const namedRealms = (t) => t.tags.filter((tag) => realms.has(tag));

  function issues(items, parents, parentNames) {
    return items.flatMap((item) => {
      const own = namedRealms(item);
      const names = parentNames(item);
      if (!names.length) {
        return own.length === 1 ? [] : [{ item, reason: own.length ? "Multiple realms" : "Missing realm" }];
      }
      return names.flatMap((name) => {
        const parent = parents.get(name);
        const theirs = parent ? namedRealms(parent) : [];
        if (own.length === 1 && theirs.length === 1 && own[0] === theirs[0]) return [];
        const reason = !parent ? "Missing parent" : !own.length || !theirs.length ? "Missing realm"
          : own.length > 1 || theirs.length > 1 ? "Multiple realms" : "Different realms";
        return [{ item, parent, parentName: name, reason }];
      });
    });
  }

  const projectItems = [...projects.values()];
  return {
    actions: issues(gtd.actions(tiddlers), projects, (t) => t.tags.filter((tag) => projects.has(tag))),
    areas: issues(projectItems, areas, (t) => t.tags.filter((tag) => areas.has(tag))),
    subprojects: issues(projectItems.filter((t) => t.parent), projects, (t) => [t.parent]),
  };
}
