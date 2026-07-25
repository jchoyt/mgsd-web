// dualwrite.js — replays each legacy server mutation against the client
// store, so gtd.js/doc.js get exercised on real data while gtd.py/storage.py
// are still the actual source of truth. Temporary: deleted once the
// authority flip (a later commit) makes the store the sole writer.
//
// mirrorMutation(url, formData) is called from app.js right after each
// existing ajax POST succeeds — same information app.js already has at each
// call site, just also handed here.

import * as gtd from "./gtd.js";
import * as doc from "./doc.js";
import * as store from "./store.js";

function pathOf(url) {
  return new URL(url, window.location.origin).pathname;
}

function trimmed(fd, name) {
  return (fd.get(name) || "").trim();
}

// Shared by /save and /tiddler/<slug>/fields: rebuild an Action/Tickler's tag
// list from the context checkboxes + project dropdown, keeping every tag
// that isn't a registered context/project name (mirrors app.py's
// save()/save_gtd_fields(), which duplicate this same reconstruction).
function rebuildContextProjectTags(existingTags, fd, tiddlers) {
  const knownContexts = gtd.contextNames(tiddlers);
  const knownProjects = gtd.projectNames(tiddlers);
  const tags = existingTags.filter((t) => !knownContexts.has(t) && !knownProjects.has(t));
  for (const c of fd.getAll("context")) if (!tags.includes(c)) tags.push(c);
  const project = trimmed(fd, "project");
  if (project && !tags.includes(project)) tags.push(project);
  return tags;
}

const ROUTES = [
  {
    // POST /save — full vanilla-editor form: create or update.
    test: (p) => p === "/save",
    apply: (fd, store_) => {
      const slug = fd.get("slug") || null;
      const title = trimmed(fd, "title");
      if (!title) return; // server aborts 400; nothing to mirror
      const body = fd.get("body") || "";
      let tags = (fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      for (const ctx of fd.getAll("context")) if (!tags.includes(ctx)) tags.push(ctx);
      const project = trimmed(fd, "project");
      if (project && !tags.includes(project)) tags.push(project);
      const parent = trimmed(fd, "parent");
      const dependsOn = trimmed(fd, "depends_on");
      const due = trimmed(fd, "due");
      const repeat = trimmed(fd, "repeat");
      const starred = !!fd.get("starred");

      store_.mutate((d) => {
        const existing = slug ? d.tiddlers.find((t) => t.slug === slug) : null;
        const finalTags = doc.bumpToFutureOnNewDependency(tags, dependsOn, existing ? existing.depends_on : "");
        const completed = gtd.completedDate(existing ? existing.tags : [], finalTags, existing ? existing.completed : "");
        return doc.saveTiddler(d, {
          title, body, tags: finalTags, slug, due, repeat, completed,
          parent, depends_on: dependsOn, starred,
        }).doc;
      });
    },
  },
  {
    // POST /tiddler/<slug>/fields — view-page GTD widgets (metadata only).
    test: (p) => /^\/tiddler\/[^/]+\/fields$/.test(p),
    slug: (p) => p.match(/^\/tiddler\/([^/]+)\/fields$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => {
        const t = d.tiddlers.find((td) => td.slug === slug);
        if (!t) return d;
        const changes = {};
        if (gtd.isAction(t) || gtd.isTickler(t)) {
          let tags = rebuildContextProjectTags(t.tags, fd, d.tiddlers);
          if (gtd.isAction(t)) {
            const dependsOn = trimmed(fd, "depends_on");
            if (dependsOn && dependsOn !== t.depends_on) {
              tags = [...tags.filter((x) => !gtd.ACTION_STATUSES.includes(x)), "Future"];
            }
            changes.depends_on = dependsOn;
          }
          if (gtd.isTickler(t)) {
            changes.due = trimmed(fd, "due");
            changes.repeat = trimmed(fd, "repeat");
          }
          changes.tags = tags;
          changes.completed = gtd.completedDate(t.tags, tags, t.completed);
        }
        if (gtd.isProject(t)) changes.parent = trimmed(fd, "parent");
        return doc.updateTiddler(d, t, changes).doc;
      });
    },
  },
  {
    // POST /tiddler/<slug>/star
    test: (p) => /^\/tiddler\/[^/]+\/star$/.test(p),
    slug: (p) => p.match(/^\/tiddler\/([^/]+)\/star$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => {
        const t = d.tiddlers.find((td) => td.slug === slug);
        if (!t) return d;
        return doc.updateTiddler(d, t, { starred: !t.starred }).doc;
      });
    },
  },
  {
    // POST /tiddler/<slug>/convert
    test: (p) => /^\/tiddler\/[^/]+\/convert$/.test(p),
    slug: (p) => p.match(/^\/tiddler\/([^/]+)\/convert$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => {
        const t = d.tiddlers.find((td) => td.slug === slug);
        if (!t) return d;
        const changes = gtd.convertType(t, fd.get("type") || "");
        if (!changes) return d;
        return doc.updateTiddler(d, t, changes).doc;
      });
    },
  },
  {
    // POST /tiddler/<slug>/delete
    test: (p) => /^\/tiddler\/[^/]+\/delete$/.test(p),
    slug: (p) => p.match(/^\/tiddler\/([^/]+)\/delete$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => doc.deleteTiddler(d, slug));
    },
  },
  {
    // POST /gtd/status/<slug> — N/W/F/A/S buttons and the Done checkbox.
    test: (p) => /^\/gtd\/status\/[^/]+$/.test(p),
    slug: (p) => p.match(/^\/gtd\/status\/([^/]+)$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => {
        const t = d.tiddlers.find((td) => td.slug === slug);
        if (!t) return d;
        const newTags = gtd.setStatus(t, fd.get("status") || "");
        if (newTags === null) return d;
        const completed = gtd.completedDate(t.tags, newTags, t.completed);
        return doc.updateTiddler(d, t, { tags: newTags, completed }).doc;
      });
    },
  },
  {
    // POST /gtd/tickler/<slug>/complete
    test: (p) => /^\/gtd\/tickler\/[^/]+\/complete$/.test(p),
    slug: (p) => p.match(/^\/gtd\/tickler\/([^/]+)\/complete$/)[1],
    apply: (fd, store_, slug) => {
      store_.mutate((d) => {
        const t = d.tiddlers.find((td) => td.slug === slug);
        if (!t) return d;
        const nextDue = gtd.advanceDueDate(t.due, t.repeat);
        if (nextDue) return doc.updateTiddler(d, t, { due: nextDue }).doc;
        const newTags = t.tags.includes("Done") ? t.tags : [...t.tags, "Done"];
        const completed = gtd.completedDate(t.tags, newTags, t.completed);
        return doc.updateTiddler(d, t, { tags: newTags, completed }).doc;
      });
    },
  },
  {
    // POST /gtd/quickadd — capture box: title + a fixed tag set.
    test: (p) => p === "/gtd/quickadd",
    apply: (fd, store_) => {
      const title = trimmed(fd, "title");
      if (!title) return;
      const tags = (fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      store_.mutate((d) => doc.saveTiddler(d, { title, body: "", tags }).doc);
    },
  },
  {
    // POST /cleanup/delete/<type_name> — bulk-delete old completed items.
    test: (p) => /^\/cleanup\/delete\/[^/]+$/.test(p),
    typeName: (p) => p.match(/^\/cleanup\/delete\/([^/]+)$/)[1],
    apply: (fd, store_, _slug, typeName) => {
      store_.mutate((d) => {
        const old = gtd.oldCompleted(d.tiddlers).filter((t) => gtd.TYPE_MATCHERS[typeName]?.(t));
        let next = d;
        for (const t of old) next = doc.deleteTiddler(next, t.slug);
        return next;
      });
    },
  },
  {
    // POST /settings — palette choice. Config, not a tiddler mutation.
    test: (p) => p === "/settings",
    apply: (fd, store_) => {
      const palette = fd.get("palette");
      if (!palette) return;
      store_.mutate((d) => ({ ...d, config: { ...d.config, palette } }));
    },
  },
];

// Called from app.js right after a legacy mutation POST succeeds. No-op for
// URLs that don't match a known mutation route (e.g. /save-all, which is a
// disk-flush marker with nothing for the client store to replay).
export async function mirrorMutation(url, formData) {
  const path = pathOf(url);
  const route = ROUTES.find((r) => r.test(path));
  if (!route) return;
  const slug = route.slug ? route.slug(path) : null;
  const typeName = route.typeName ? route.typeName(path) : null;
  route.apply(formData, store, slug, typeName);
  await store.checkDivergence(path);
}
