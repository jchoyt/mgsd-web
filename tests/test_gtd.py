"""Unit tests for gtd.py — GTD logic over tiddlers (type/status tags,
relationships, tickler scheduling, cleanup).

Pure-function helpers (set_status, convert_type, completed_date,
advance_due_date) are tested directly; the query helpers that read storage go
through the isolated storage fixture.
"""

from datetime import date, timedelta

import gtd
import storage
from storage import Tiddler


def _t(title="T", tags=None, **kw):
    """Build a bare Tiddler in memory (no persistence needed for pure helpers)."""
    return Tiddler(slug=storage.slugify(title), title=title, body="", tags=list(tags or []), **kw)


# --- type predicates -------------------------------------------------------

def test_type_predicates():
    assert gtd.is_action(_t(tags=["Action"]))
    assert gtd.is_project(_t(tags=["Project"]))
    assert gtd.is_tickler(_t(tags=["Tickler"]))
    assert gtd.is_context(_t(tags=["Context"]))
    assert not gtd.is_action(_t(tags=["Project"]))


def test_action_and_project_status():
    assert gtd.action_status(_t(tags=["Action", "Waiting For"])) == "Waiting For"
    assert gtd.action_status(_t(tags=["Action"])) is None
    assert gtd.project_status(_t(tags=["Project", "Someday/Maybe"])) == "Someday/Maybe"


# --- set_status ------------------------------------------------------------

def test_set_status_replaces_existing_status_tag():
    t = _t(tags=["Action", "Next", "Work"])
    new = gtd.set_status(t, "Done")
    assert "Done" in new
    assert "Next" not in new
    assert "Work" in new  # non-status tag preserved


def test_set_status_rejects_wrong_status_for_type():
    # "Active" is a project status, not valid for an Action
    assert gtd.set_status(_t(tags=["Action", "Next"]), "Active") is None


def test_set_status_none_for_non_action_project():
    assert gtd.set_status(_t(tags=["Context"]), "Next") is None


# --- convert_type ----------------------------------------------------------

def test_convert_action_to_project_swaps_status_and_clears_fields():
    t = _t(tags=["Action", "Waiting For", "SomeContext"], depends_on="x", parent="",
           due="2026-01-01", repeat="Daily")
    changes = gtd.convert_type(t, "Project")
    assert "Project" in changes["tags"]
    assert "Active" in changes["tags"]
    assert "Action" not in changes["tags"]
    assert "Waiting For" not in changes["tags"]
    assert "SomeContext" in changes["tags"]  # ordinary tag kept
    assert changes["depends_on"] == "" and changes["parent"] == ""
    assert changes["due"] == "" and changes["repeat"] == ""


def test_convert_to_tickler_has_no_status_tag():
    changes = gtd.convert_type(_t(tags=["Action", "Next"]), "Tickler")
    assert "Tickler" in changes["tags"]
    assert not (set(gtd.ACTION_STATUSES) & set(changes["tags"]))
    assert not (set(gtd.PROJECT_STATUSES) & set(changes["tags"]))


def test_convert_unknown_type_returns_none():
    assert gtd.convert_type(_t(tags=["Action"]), "Nonsense") is None


# --- completed_date --------------------------------------------------------

def test_completed_stamped_when_newly_done():
    assert gtd.completed_date(["Action", "Next"], ["Action", "Done"], "") == date.today().isoformat()


def test_completed_cleared_when_undone():
    assert gtd.completed_date(["Action", "Done"], ["Action", "Next"], "2020-01-01") == ""


def test_completed_kept_when_still_done():
    assert gtd.completed_date(["Action", "Done"], ["Action", "Done"], "2020-01-01") == "2020-01-01"


# --- advance_due_date ------------------------------------------------------

def test_advance_once_returns_none():
    assert gtd.advance_due_date("2026-01-01", "Once") is None
    assert gtd.advance_due_date("2026-01-01", "") is None


def test_advance_weekly_moves_forward_a_week_from_future_date():
    future = (date.today() + timedelta(days=10)).isoformat()
    nxt = gtd.advance_due_date(future, "Weekly")
    assert date.fromisoformat(nxt) == date.fromisoformat(future) + timedelta(weeks=1)


def test_advance_skips_past_occurrences_into_the_future():
    long_ago = (date.today() - timedelta(days=100)).isoformat()
    nxt = date.fromisoformat(gtd.advance_due_date(long_ago, "Weekly"))
    assert nxt >= date.today()  # skipped forward past all missed weeks


# --- is_overdue ------------------------------------------------------------

def test_is_overdue():
    assert gtd.is_overdue(_t(tags=["Tickler"], due=date.today().isoformat())) is True
    assert gtd.is_overdue(_t(tags=["Tickler"], due=(date.today() - timedelta(days=1)).isoformat())) is True
    assert gtd.is_overdue(_t(tags=["Tickler"], due=(date.today() + timedelta(days=1)).isoformat())) is False
    assert gtd.is_overdue(_t(tags=["Tickler"], due="")) is False


# --- display_name ----------------------------------------------------------

def test_display_name_shows_parent_prefix_for_subproject():
    assert gtd.display_name(_t("Child", tags=["Project"], parent="Parent")) == "Parent::Child"
    assert gtd.display_name(_t("Solo", tags=["Project"])) == "Solo"


# --- storage-backed queries ------------------------------------------------

def test_actions_filter_by_status(make_tiddler):
    make_tiddler("A1", tags=["Action", "Next"])
    make_tiddler("A2", tags=["Action", "Done"])
    make_tiddler("P1", tags=["Project", "Active"])
    assert {t.title for t in gtd.actions(status="Next")} == {"A1"}
    assert {t.title for t in gtd.actions(exclude_status="Done")} == {"A1"}


def test_actions_for_project(make_tiddler):
    make_tiddler("Launch", tags=["Project", "Active"])
    make_tiddler("Buy domain", tags=["Action", "Next", "Launch"])
    make_tiddler("Unrelated", tags=["Action", "Next"])
    titles = {t.title for t in gtd.actions_for_project("Launch")}
    assert titles == {"Buy domain"}


def test_group_actions_by_context(make_tiddler):
    make_tiddler("Home", tags=["Context"])
    make_tiddler("Mow lawn", tags=["Action", "Next", "Home"])
    make_tiddler("Floating", tags=["Action", "Next"])
    groups = gtd.group_actions_by_context(gtd.actions())
    assert set(groups["Home"][0].title for _ in [0]) == {"Mow lawn"}
    assert "No context" in groups


def test_group_actions_by_status_buckets_all_statuses(make_tiddler):
    make_tiddler("N", tags=["Action", "Next"])
    make_tiddler("W", tags=["Action", "Waiting For"])
    groups = gtd.group_actions_by_status(gtd.actions())
    assert [t.title for t in groups["Next"]] == ["N"]
    assert [t.title for t in groups["Waiting For"]] == ["W"]
    assert groups["Done"] == []  # empty bucket still present


def test_ticklers_due_and_upcoming(make_tiddler):
    make_tiddler("Overdue", tags=["Tickler"], due=(date.today() - timedelta(days=1)).isoformat())
    make_tiddler("Later", tags=["Tickler"], due=(date.today() + timedelta(days=5)).isoformat())
    make_tiddler("DoneTick", tags=["Tickler", "Done"], due=(date.today() - timedelta(days=1)).isoformat())
    assert [t.title for t in gtd.ticklers_due()] == ["Overdue"]
    assert [t.title for t in gtd.ticklers_upcoming()] == ["Later"]


# --- cleanup ---------------------------------------------------------------

def test_old_completed_only_includes_stale_done_items(make_tiddler):
    old = (date.today() - timedelta(days=gtd.CLEANUP_DAYS + 5)).isoformat()
    recent = (date.today() - timedelta(days=1)).isoformat()
    make_tiddler("StaleDone", tags=["Action", "Done"], completed=old)
    make_tiddler("RecentDone", tags=["Action", "Done"], completed=recent)
    make_tiddler("NotDone", tags=["Action", "Next"])
    titles = {t.title for t in gtd.old_completed()}
    assert titles == {"StaleDone"}


def test_group_old_completed_by_type(make_tiddler):
    old = (date.today() - timedelta(days=gtd.CLEANUP_DAYS + 5)).isoformat()
    make_tiddler("ActionDone", tags=["Action", "Done"], completed=old)
    make_tiddler("ProjectDone", tags=["Project", "Complete"], completed=old)
    groups = gtd.group_old_completed(gtd.old_completed())
    assert [t.title for t in groups["Action"]] == ["ActionDone"]
    assert [t.title for t in groups["Project"]] == ["ProjectDone"]


def test_delete_old_completed_returns_count(make_tiddler):
    old = (date.today() - timedelta(days=gtd.CLEANUP_DAYS + 5)).isoformat()
    make_tiddler("D1", tags=["Action", "Done"], completed=old)
    make_tiddler("D2", tags=["Action", "Done"], completed=old)
    assert gtd.delete_old_completed("Action") == 2
    assert gtd.old_completed() == []


def test_delete_old_completed_unknown_type_returns_negative_one():
    assert gtd.delete_old_completed("Bogus") == -1
