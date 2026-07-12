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

from datetime import date
from dateutil.relativedelta import relativedelta

import storage

ACTION_STATUSES = ["Next", "Waiting For", "Future", "Done"]
PROJECT_STATUSES = ["Active", "Someday/Maybe", "Complete"]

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


def cycle_status(t: storage.Tiddler) -> list[str] | None:
    """Returns the new tag list with the status advanced one step, or
    None if this tiddler isn't an Action or Project."""
    if is_action(t):
        cycle, current = ACTION_STATUSES, action_status(t)
    elif is_project(t):
        cycle, current = PROJECT_STATUSES, project_status(t)
    else:
        return None

    idx = cycle.index(current) if current in cycle else -1
    new_status = cycle[(idx + 1) % len(cycle)]
    kept = [tag for tag in t.tags if tag not in cycle]
    return kept + [new_status]


# --- context / project grouping -----------------------------------------

def context_names() -> set[str]:
    return {t.title for t in storage.list_tiddlers() if is_context(t)}


def project_names() -> set[str]:
    return {t.title for t in storage.list_tiddlers() if is_project(t)}


def context_of(t: storage.Tiddler, known_contexts: set[str]) -> str:
    return next((tag for tag in t.tags if tag in known_contexts), "No context")


def project_of(t: storage.Tiddler, known_projects: set[str]) -> str:
    return next((tag for tag in t.tags if tag in known_projects), "No project")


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
    return sorted(items, key=lambda t: t.modified, reverse=True)


def group_actions_by_context(items: list[storage.Tiddler]) -> dict[str, list[storage.Tiddler]]:
    known = context_names()
    groups: dict[str, list[storage.Tiddler]] = {}
    for t in items:
        ctx = context_of(t, known)
        groups.setdefault(ctx, []).append(t)
    return dict(sorted(groups.items()))


def ticklers_due() -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_tickler(t) and "Done" not in t.tags]
    due = [t for t in items if is_overdue(t)]
    return sorted(due, key=lambda t: t.due)


def ticklers_upcoming() -> list[storage.Tiddler]:
    items = [t for t in storage.list_tiddlers() if is_tickler(t) and "Done" not in t.tags]
    upcoming = [t for t in items if t.due and not is_overdue(t)]
    return sorted(upcoming, key=lambda t: t.due)
