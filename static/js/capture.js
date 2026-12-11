import { slugify, saveTiddler } from "./doc.js";
import { isProject, namesWithTag } from "./gtd.js";

const CAPTURE_STATUSES = new Map([["N", "Next"], ["W", "Waiting For"], ["F", "Future"]]);

// Blank lines end a project block. A dot starts an action; pipe-separated
// options can name an existing project, add tags, or set an action's status.
export function captureOutline(doc, text) {
  const byTitle = new Map(doc.tiddlers.map((t) => [t.title, t]));
  const usedSlugs = new Set(doc.tiddlers.map((t) => t.slug));
  const realms = namesWithTag(doc.tiddlers, "Realm");
  const records = [];
  let currentProject = "";

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) {
      currentProject = "";
      continue;
    }
    const invalid = (message) => { throw new Error(`Line ${index + 1}: ${message}`); };
    const action = line.startsWith(".");
    const [title, ...options] = (action ? line.slice(1) : line).split("|").map((s) => s.trim());
    if (!title) invalid("Enter a title.");
    const existing = byTitle.get(title);
    if (existing) {
      if (action || !isProject(existing) || options.some((tag) => tag && !existing.tags.includes(tag))) {
        invalid(`“${title}” already exists.`);
      }
      currentProject = title;
      continue;
    }
    let slug = slugify(title);
    for (let number = 2; usedSlugs.has(slug); number++) slug = `${slugify(title)}-${number}`;
    const supplied = options.filter(Boolean);
    const statuses = action ? supplied.map((tag) => CAPTURE_STATUSES.get(tag.toUpperCase())).filter(Boolean) : [];
    const projectOptions = action ? supplied.filter((tag) => byTitle.has(tag) && isProject(byTitle.get(tag))) : [];
    if (new Set(statuses).size > 1) invalid("Choose just one action status.");
    if (new Set(projectOptions).size > 1) invalid("Choose just one project.");
    const project = action ? projectOptions[0] || currentProject : "";
    const tags = action
      ? ["Action", statuses[0] || "Next", ...supplied.filter((tag) => !CAPTURE_STATUSES.has(tag.toUpperCase()))]
      : ["Project", "Active", ...supplied];
    if (project) {
      tags.push(project);
      if (!tags.some((tag) => realms.has(tag))) {
        tags.push(...byTitle.get(project).tags.filter((tag) => realms.has(tag)));
      }
    }
    const status = action ? statuses[0] || "Next" : "Active";
    const reserved = ["Action", "Project", "Tickler", "Context", "Contact", "Area", "Realm", "Reference",
      "Next", "Waiting For", "Future", "Done", "Active", "Someday/Maybe", "Complete"];
    if (supplied.some((tag) => reserved.includes(tag) && tag !== status && tag !== tags[0])) {
      invalid("Use N, W, or F for action status and use the names of your existing tiddlers for relationships.");
    }
    const record = { slug, title, body: "", tags: [...new Set(tags)] };
    records.push(record);
    byTitle.set(title, record);
    usedSlugs.add(slug);
    if (!action) currentProject = title;
  }

  if (!records.length) throw new Error("Enter at least one new project or action.");
  return { doc: records.reduce((next, record) => saveTiddler(next, record).doc, doc), records };
}
