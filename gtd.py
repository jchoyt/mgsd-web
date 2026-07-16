"""
gtd.py

Adds GTD (mGSD-style) capability on top of the plain tiddler model:

  - An item's "type" is a tag: Action, Project, Context, Tickler.
  - An item's status is also a tag, cycled through a fixed list:
        Action:  Next -> Waiting For -> Future -> Done -> (back to Next)
        Project: Active -> Someday/Maybe -> Complete -> (back to Active)
  - An Action is linked to a Context or Project by being tagged with that
    Context/Project's own title — the same trick our [[wikilinks]] use,
    just applied to tags instead of body text. No separate schema needed.
  - A Tickler is a tiddler tagged "Tickler" with a `due` date and an
    optional `repeat` interval; completing it either advances the due
    date (repeating) or marks it Done (one-off).

This module only knows about storage.Tiddler — no Flask dependency.
"""

from datetime import date, timedelta
from typing import Callable
from dateutil.relativedelta import relativedelta

import storage

ACTION_STATUSES = ["Next", "Waiting For", "Future", "Done"]
PROJECT_STATUSES = ["Active", "Someday/Maybe", "Complete"]
DONE_STATUSES = {"Done", "Complete"}

# How old (in days since completion) an item must be to show up on the Cleanup page.
CLEANUP_DAYS = 30

REPEAT_INTERVALS = ["Once", "Daily", "Weekly", "Fortnightly", "Monthly", "Yearly"]

_REPEAT_DELTAS = {
    "Daily": relativedelta(days=1),
    "Weekly": relativedelta(weeks=1),
    "Fortnightly": relativedelta(weeks=2),
    "Monthly": relativedelta(months=1),
    "Yearly": relativedelta(years=1),
}


# --- type / status helpers ---------------------------------------------

def is_action(t: storage.Tiddler) -> bool:
    return "Action" in t.tags


def is_project(t: storage.Tiddler) -> bool:
    return "Project" in t.tags


def is_tickler(t: storage.Tiddler) -> bool:
    return "Tickler" in t.tags


def is_context(t: storage.Tiddler) -> bool:
    return "Context" in t.tags


def action_status(t: storage.Tiddler) -> str | None:
    return next((s for s in ACTION_STATUSES if s in t.tags), None)


def project_status(t: storage.Tiddler) -> str | None:
    return next((s for s in PROJECT_STATUSES if s in t.tags), None)


def set_status(t: storage.Tiddler, new_status: str) -> list[str] | None:
    """Directly set an Action's or Project's status tag, rather than
    cycling through the sequence. Returns the new tag list, or None if
    `t` isn't an Action/Project or `new_status` isn't valid for it."""
    if is_action(t):
        cycle = ACTION_STATUSES
    elif is_project(t):
        cycle = PROJECT_STATUSES
    else:
        return None

    if new_status not in cycle:
        return None

    kept = [tag for tag in t.tags if tag not in cycle]
    return kept + [new_status]


TYPE_TAGS = ("Action", "Project", "Tickler")


def convert_type(t: storage.Tiddler, new_type: str) -> dict | None:
    """Change t's type tag (Action/Project/Tickler) to `new_type`. Drops the
    other types' status tags and type-only fields (parent, depends_on, due,
    repeat) — they don't apply anymore — and gives the new type its usual
    starting status (Next for an Action, Active for a Project; a Tickler has
    no status tag of its own). Returns an update_tiddler() changes dict, or
    None if `new_type` isn't recognized."""
    if new_type not in TYPE_TAGS:
        return None

    tags = [tag for tag in t.tags
            if tag not in TYPE_TAGS and tag not in ACTION_STATUSES and tag not in PROJECT_STATUSES]
    tags.append(new_type)
    if new_type == "Action":
        tags.append("Next")
    elif new_type == "Project":
        tags.append("Active")

    return {
        "tags": tags,
        "completed": completed_date(t.tags, tags, t.completed),
        "parent": "", "depends_on": "", "due": "", "repeat": "",
    }


def completed_date(prev_tags: list[str], new_tags: list[str], prev_completed: str) -> str:
    """The `completed` date to persist for a save: stamps today when a
    Done/Complete tag is newly applied, clears it if removed, otherwise
    keeps the existing date unchanged."""
    was_done = bool(DONE_STATUSES & set(prev_tags))
    is_done = bool(DONE_STATUSES & set(new_tags))
    if is_done and not was_done:
        return date.today().isoformat()
    if not is_done:
        return ""
    return prev_completed


# --- context / project grouping -----------------------------------------

def context_names() -> set[str]:
    return {t.title for t in storage.list_tiddlers() if is_context(t)}


def project_names() -> set[str]:
    return {t.title for t in storage.list_tiddlers() if is_project(t)}


def action_names() -> set[str]:
    return {t.title for t in storage.list_tiddlers() if is_action(t)}


def context_of(t: storage.Tiddler, known_contexts: set[str]) -> str:
    return next((tag for tag in t.tags if tag in known_contexts), "No context")


def project_of(t: storage.Tiddler, known_projects: set[str]) -> str:
    return next((tag for tag in t.tags if tag in known_projects), "No project")


def context_tags(t: storage.Tiddler, known_contexts: set[str]) -> list[str]:
    """All of t's tags that are registered context names (usually one, but
    nothing stops tagging an action with more than one)."""
    return [tag for tag in t.tags if tag in known_contexts]


def project_tags(t: storage.Tiddler, known_projects: set[str]) -> list[str]:
    """All of t's tags that are registered project names."""
    return [tag for tag in t.tags if tag in known_projects]


def display_name(t: storage.Tiddler) -> str:
    """A sub-project shows as 'Parent::Child' so an alphabetical sort groups it
    under its parent; everything else shows as its plain title."""
    if is_project(t) and t.parent:
        return f"{t.parent}::{t.title}"
    return t.title


# --- tickler scheduling ---------------------------------------------------

def advance_due_date(current_due: str, repeat: str) -> str | None:
    """Next due date for a repeating tickler, skipping past any occurrences
    already in the past. Returns None for 'Once' or an unrecognized repeat
    — caller should mark the tiddler Done instead of rescheduling it."""
    delta = _REPEAT_DELTAS.get(repeat)
    if not delta:
        return None

    base = date.fromisoformat(current_due) if current_due else date.today()
    next_due = base + delta
    today = date.today()
    while next_due < today:
        next_due += delta
    return next_due.isoformat()


def is_overdue(t: storage.Tiddler) -> bool:
    if not t.due:
        return False
    return date.fromisoformat(t.due) <= date.today()


# --- dashboard queries ------------------------------------------------

def actions(status: str | None = None, exclude_status: str | None = None) -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_action(t)]
    if status:
        items = [t for t in items if status in t.tags]
    if exclude_status:
        items = [t for t in items if exclude_status not in t.tags]
    return sorted(items, key=lambda t: t.modified, reverse=True)


def projects(status: str | None = None, exclude_status: str | None = None) -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_project(t)]
    if status:
        items = [t for t in items if status in t.tags]
    if exclude_status:
        items = [t for t in items if exclude_status not in t.tags]
    # Sort by display name ("Parent::Child") so sub-projects sit under their parent.
    return sorted(items, key=lambda t: display_name(t).lower())


def group_by(items: list[storage.Tiddler],
             key_fn: Callable[[storage.Tiddler], str]) -> dict[str, list[storage.Tiddler]]:
    """Bucket items into a dict keyed by key_fn(item), with the keys sorted.
    The shared shape behind grouping by context or by project."""
    groups: dict[str, list[storage.Tiddler]] = {}
    for t in items:
        groups.setdefault(key_fn(t), []).append(t)
    return dict(sorted(groups.items()))


def group_actions_by_context(items: list[storage.Tiddler]) -> dict[str, list[storage.Tiddler]]:
    known = context_names()
    return group_by(items, lambda t: context_of(t, known))


def group_actions_by_project(items: list[storage.Tiddler]) -> dict[str, list[storage.Tiddler]]:
    """Bucket actions under their linked project title (an action's first project
    tag; "No project" if it has none), the same way group_actions_by_context does
    for contexts. Groups are sorted by project name."""
    known = project_names()
    return group_by(items, lambda t: project_of(t, known))


def actions_for_project(project_title: str) -> list[storage.Tiddler]:
    """Every action tagged with this project's title (how actions link to a project)."""
    return [t for t in storage.list_tiddlers() if is_action(t) and project_title in t.tags]


def group_actions_by_status(items: list[storage.Tiddler]) -> dict[str, list[storage.Tiddler]]:
    """Bucket actions into the fixed status order (Next, Waiting For, Future,
    Done); actions with no recognized status are dropped."""
    groups: dict[str, list[storage.Tiddler]] = {s: [] for s in ACTION_STATUSES}
    for t in items:
        status = action_status(t)
        if status in groups:
            groups[status].append(t)
    return groups


def ticklers_due() -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_tickler(t) and "Done" not in t.tags]
    due = [t for t in items if is_overdue(t)]
    return sorted(due, key=lambda t: t.due)


def ticklers_upcoming() -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_tickler(t) and "Done" not in t.tags]
    upcoming = [t for t in items if t.due and not is_overdue(t)]
    return sorted(upcoming, key=lambda t: t.due)


# --- cleanup -------------------------------------------------------------

# Item types that can be "completed" and cleaned up, in display order, each
# paired with the predicate that recognizes it. Single source of truth for the
# Cleanup page's grouping and its per-type delete action.
TYPE_MATCHERS = {
    "Action": is_action,
    "Project": is_project,
    "Tickler": is_tickler,
}


def old_completed(days: int = CLEANUP_DAYS) -> list[storage.Tiddler]:
    """Actions, Projects, and Ticklers marked Done/Complete more than
    `days` ago."""
    cutoff = date.today() - timedelta(days=days)
    items = []
    for t in storage.list_tiddlers():
        if not t.completed or not (DONE_STATUSES & set(t.tags)):
            continue
        if not any(matches(t) for matches in TYPE_MATCHERS.values()):
            continue
        try:
            completed_on = date.fromisoformat(t.completed)
        except ValueError:
            continue
        if completed_on <= cutoff:
            items.append(t)
    return sorted(items, key=lambda t: t.completed)


def group_old_completed(items: list[storage.Tiddler]) -> dict[str, list[storage.Tiddler]]:
    groups: dict[str, list[storage.Tiddler]] = {name: [] for name in TYPE_MATCHERS}
    for t in items:
        for name, matches in TYPE_MATCHERS.items():
            if matches(t):
                groups[name].append(t)
                break
    return {name: group for name, group in groups.items() if group}


def delete_old_completed(type_name: str, days: int = CLEANUP_DAYS) -> int:
    """Delete every old-completed item of the given type. Returns the count
    deleted, or -1 if `type_name` isn't a recognized item type."""
    matches = TYPE_MATCHERS.get(type_name)
    if not matches:
        return -1
    deleted = 0
    for t in old_completed(days):
        if matches(t):
            storage.delete_tiddler(t.slug)
            deleted += 1
    return deleted
