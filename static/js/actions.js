// actions.js — mutate-then-persist helpers used by the client-rendered
// views (static/js/render/*). Each one applies the change to the store
// immediately (so the re-render the caller triggers afterward is instant,
// no network round-trip in the UI-visible path), then fires the equivalent
// legacy POST so the server's in-memory copy stays in sync — still required
// until the authority flip (a later commit) makes the store the sole
// writer. Every helper ends with the same store.checkDivergence() dual-write
// proof introduced when the store was added, so a client-rendered mutation
// is held to the same correctness bar as a legacy-rendered one.

import * as gtd from "./gtd.js";
import * as doc from "./doc.js";
import * as store from "./store.js";

function findTiddler(slug) {
  return store.getDoc().tiddlers.find((t) => t.slug === slug);
}

export async function setStatus(slug, status) {
  const t = findTiddler(slug);
  if (!t) return;
  const newTags = gtd.setStatus(t, status);
  if (newTags === null) return;
  const completed = gtd.completedDate(t.tags, newTags, t.completed);
  store.mutate((d) => doc.updateTiddler(d, t, { tags: newTags, completed }).doc);
  try {
    await fetch(`/gtd/status/${slug}`, { method: "POST", body: new URLSearchParams({ status }) });
  } catch (err) {
    console.error("setStatus: legacy POST failed", slug, status, err);
  }
  await store.checkDivergence(`/gtd/status/${slug}`);
}

export async function toggleStar(slug) {
  const t = findTiddler(slug);
  if (!t) return;
  store.mutate((d) => doc.updateTiddler(d, t, { starred: !t.starred }).doc);
  try {
    await fetch(`/tiddler/${slug}/star`, { method: "POST" });
  } catch (err) {
    console.error("toggleStar: legacy POST failed", slug, err);
  }
  await store.checkDivergence(`/tiddler/${slug}/star`);
}

export async function completeTickler(slug) {
  const t = findTiddler(slug);
  if (!t) return;
  const nextDue = gtd.advanceDueDate(t.due, t.repeat);
  if (nextDue) {
    store.mutate((d) => doc.updateTiddler(d, t, { due: nextDue }).doc);
  } else {
    const newTags = t.tags.includes("Done") ? t.tags : [...t.tags, "Done"];
    const completed = gtd.completedDate(t.tags, newTags, t.completed);
    store.mutate((d) => doc.updateTiddler(d, t, { tags: newTags, completed }).doc);
  }
  try {
    await fetch(`/gtd/tickler/${slug}/complete`, { method: "POST" });
  } catch (err) {
    console.error("completeTickler: legacy POST failed", slug, err);
  }
  await store.checkDivergence(`/gtd/tickler/${slug}/complete`);
}
