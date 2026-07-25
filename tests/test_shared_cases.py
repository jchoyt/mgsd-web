"""Runs the shared JSON fixtures in tests/cases/ against the real Python
implementations (gtd.py, storage.py, wikitext.py). tests/js/runner.html runs
the exact same fixtures against the JS port (gtd.js, doc.js, wikitext.js) in a
real browser (see tests/test_js.py) — proving the two don't silently diverge,
which is the whole point of porting this logic to the browser.

Function names in the fixtures are camelCase (matching the JS port, since
that's what's being validated); DISPATCH below maps each to the actual
snake_case Python function.
"""

import json
from datetime import date
from pathlib import Path

import pytest

import gtd
import storage
import wikitext

CASES_DIR = Path(__file__).parent / "cases"

_TIDDLER_DEFAULTS = dict(
    slug="", title="", body="", tags=[], created="", modified="",
    due="", repeat="", completed="", parent="", depends_on="", starred=False,
)


def load_cases(filename):
    return json.loads((CASES_DIR / filename).read_text())["cases"]


def _t(partial):
    """Build a storage.Tiddler from a partial dict, defaulting the rest."""
    return storage.Tiddler(**{**_TIDDLER_DEFAULTS, **partial})


# --- gtd_cases.json ----------------------------------------------------

DISPATCH = {
    "isAction": lambda t: gtd.is_action(_t(t)),
    "isProject": lambda t: gtd.is_project(_t(t)),
    "isTickler": lambda t: gtd.is_tickler(_t(t)),
    "isContext": lambda t: gtd.is_context(_t(t)),
    "actionStatus": lambda t: gtd.action_status(_t(t)),
    "projectStatus": lambda t: gtd.project_status(_t(t)),
    "setStatus": lambda t, s: gtd.set_status(_t(t), s),
    "convertType": lambda t, nt: gtd.convert_type(_t(t), nt),
    "completedDate": lambda prev, new, pc: gtd.completed_date(prev, new, pc),
    "advanceDueDate": lambda due, repeat: gtd.advance_due_date(due, repeat),
    "isOverdue": lambda t: gtd.is_overdue(_t(t)),
    "displayName": lambda t: gtd.display_name(_t(t)),
}


@pytest.mark.parametrize("case", load_cases("gtd_cases.json"), ids=lambda c: c["name"])
def test_gtd_case(case):
    result = DISPATCH[case["fn"]](*case["args"])

    if case.get("expectMinToday"):
        assert result is not None and result >= date.today().isoformat()
        return

    expect = case["expect"]
    if expect == "__TODAY__":
        expect = date.today().isoformat()
    assert result == expect


# --- doc_cases.json ------------------------------------------------------

_DOC_TEST_USER = "shared-cases-test-user"


def _seed(before_tiddlers):
    storage.set_current_user(_DOC_TEST_USER)
    storage._memory[_DOC_TEST_USER] = {
        "schema": storage.SCHEMA_VERSION,
        "username": _DOC_TEST_USER,
        "config": {},
        "tiddlers": [dict(td) for td in before_tiddlers],
    }
    storage._dirty.discard(_DOC_TEST_USER)


@pytest.mark.parametrize("case", load_cases("doc_cases.json"), ids=lambda c: c["name"])
def test_doc_case(case):
    _seed(case["beforeTiddlers"])
    inp = case["input"]

    if case["op"] == "saveTiddler":
        storage.save_tiddler(
            title=inp["title"], body=inp.get("body", ""), tags=inp.get("tags", []),
            slug=inp.get("slug"), due=inp.get("due", ""), repeat=inp.get("repeat", ""),
            completed=inp.get("completed", ""), parent=inp.get("parent", ""),
            depends_on=inp.get("depends_on", ""), starred=inp.get("starred", False),
        )
    elif case["op"] == "deleteTiddler":
        storage.delete_tiddler(inp["slug"])
    else:
        pytest.fail(f"unknown op {case['op']!r}")

    result = storage._get_doc()["tiddlers"]
    assert len(result) == case["expectTiddlerCount"], case["name"]

    by_slug = {td["slug"]: td for td in result}
    for expected in case["expectTiddlers"]:
        actual = by_slug[expected["slug"]]
        for key, val in expected.items():
            assert actual.get(key) == val, f"{case['name']}: field {key!r} — got {actual.get(key)!r}, want {val!r}"


# --- wikitext_cases.json ---------------------------------------------------

@pytest.mark.parametrize("case", load_cases("wikitext_cases.json"), ids=lambda c: c["name"])
def test_wikitext_case(case):
    _seed([{**_TIDDLER_DEFAULTS, **td} for td in case.get("tiddlers", [])])

    if case["fn"] == "extractLinks":
        result = wikitext.extract_links(*case["args"])
        assert set(result) == set(case["expectSet"])
        return

    result = wikitext.render(*case["args"])
    if case.get("mustContainToday"):
        assert date.today().isoformat() in result, f"{case['name']}\n---\n{result}"
    for s in case.get("mustContain", []):
        assert s in result, f"{case['name']}: expected to contain {s!r}\n---\n{result}"
    for s in case.get("mustNotContain", []):
        assert s not in result, f"{case['name']}: expected NOT to contain {s!r}\n---\n{result}"
