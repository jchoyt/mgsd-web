"""Integration tests for app.py — Flask routes exercised through the test
client against isolated storage. These verify the wiring (form parsing, the
Future-on-dependency rule, the explicit-save flush) rather than re-testing the
lower layers.
"""

from datetime import date, timedelta

import storage


# --- basic pages render ----------------------------------------------------

def test_index_renders(app_client):
    assert app_client.get("/").status_code == 200


def test_view_missing_tiddler_404(app_client):
    assert app_client.get("/tiddler/does-not-exist").status_code == 404


def test_view_existing_tiddler(app_client, make_tiddler):
    make_tiddler("Hello", body="world")
    resp = app_client.get("/tiddler/hello")
    assert resp.status_code == 200
    assert b"world" in resp.data


# --- /save -----------------------------------------------------------------

def test_save_creates_tiddler_and_redirects(app_client):
    resp = app_client.post("/save", data={"title": "New One", "body": "b", "tags": "Action, Next"})
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/tiddler/new-one")
    t = storage.load_tiddler("new-one")
    assert t.tags == ["Action", "Next"]


def test_save_requires_title(app_client):
    assert app_client.post("/save", data={"title": "  ", "body": "x"}).status_code == 400


# --- account data export ---------------------------------------------------

def test_account_export_downloads_current_doc(app_client, make_tiddler):
    import json as _json

    make_tiddler("Exportable", body="keep me", tags=["Action", "Next"])
    resp = app_client.get("/account/export")
    assert resp.status_code == 200
    assert resp.mimetype == "application/json"
    assert "attachment" in resp.headers["Content-Disposition"]
    doc = _json.loads(resp.data)
    assert {"schema", "username", "config", "tiddlers"} <= doc.keys()
    assert any(t["title"] == "Exportable" for t in doc["tiddlers"])


def test_account_export_reflects_unsaved_edits(app_client, make_tiddler):
    """Export pulls the live in-memory copy, so an unflushed edit is included
    even though disk still has the old version."""
    import json as _json

    make_tiddler("Draft", body="v1")
    storage.update_tiddler(storage.load_tiddler("draft"), body="v2 unsaved")
    doc = _json.loads(app_client.get("/account/export").data)
    body = next(t["body"] for t in doc["tiddlers"] if t["slug"] == "draft")
    assert body == "v2 unsaved"


def test_save_new_dependency_forces_future(app_client, make_tiddler):
    make_tiddler("Antecedent", tags=["Action", "Next"])
    app_client.post("/save", data={
        "title": "Dependent", "body": "", "tags": "Action, Next", "depends_on": "Antecedent",
    })
    t = storage.load_tiddler("dependent")
    assert "Future" in t.tags
    assert "Next" not in t.tags
    assert t.depends_on == "Antecedent"


def test_save_project_field_appended_to_tags(app_client, make_tiddler):
    make_tiddler("Launch", tags=["Project", "Active"])
    app_client.post("/save", data={"title": "Task", "body": "", "tags": "Action, Next", "project": "Launch"})
    assert "Launch" in storage.load_tiddler("task").tags


# --- /tiddler/<slug>/fields (metadata autosave) ---------------------------

def test_fields_updates_context_without_touching_body(app_client, make_tiddler):
    make_tiddler("Home", tags=["Context"])
    make_tiddler("Chore", body="original body", tags=["Action", "Next"])
    app_client.post("/tiddler/chore/fields", data={"context": "Home"})
    t = storage.load_tiddler("chore")
    assert "Home" in t.tags
    assert t.body == "original body"  # body never sent, preserved


# --- /tiddler/<slug>/star --------------------------------------------------

def test_star_toggles(app_client, make_tiddler):
    make_tiddler("Fav", tags=["Action"])
    app_client.post("/tiddler/fav/star")
    assert storage.load_tiddler("fav").starred is True
    app_client.post("/tiddler/fav/star")
    assert storage.load_tiddler("fav").starred is False


# --- /tiddler/<slug>/convert ----------------------------------------------

def test_convert_type(app_client, make_tiddler):
    make_tiddler("Thing", tags=["Action", "Next"])
    app_client.post("/tiddler/thing/convert", data={"type": "Project"})
    t = storage.load_tiddler("thing")
    assert "Project" in t.tags and "Active" in t.tags


def test_convert_unknown_type_400(app_client, make_tiddler):
    make_tiddler("Thing", tags=["Action"])
    assert app_client.post("/tiddler/thing/convert", data={"type": "Bad"}).status_code == 400


# --- /tiddler/<slug>/delete ------------------------------------------------

def test_delete_removes_tiddler(app_client, make_tiddler):
    make_tiddler("Doomed")
    app_client.post("/tiddler/doomed/delete")
    assert storage.load_tiddler("doomed") is None


# --- /gtd/status -----------------------------------------------------------

def test_set_status_via_route(app_client, make_tiddler):
    make_tiddler("Act", tags=["Action", "Next"])
    app_client.post("/gtd/status/act", data={"status": "Done"})
    t = storage.load_tiddler("act")
    assert "Done" in t.tags and "Next" not in t.tags
    assert t.completed == date.today().isoformat()  # done stamps completed


# --- /gtd/tickler/<slug>/complete -----------------------------------------

def test_tickler_complete_once_marks_done(app_client, make_tiddler):
    make_tiddler("OneOff", tags=["Tickler"], due=date.today().isoformat(), repeat="Once")
    app_client.post("/gtd/tickler/oneoff/complete")
    assert "Done" in storage.load_tiddler("oneoff").tags


def test_tickler_complete_repeating_rolls_due_date(app_client, make_tiddler):
    due = (date.today() + timedelta(days=3)).isoformat()
    make_tiddler("Weekly", tags=["Tickler"], due=due, repeat="Weekly")
    app_client.post("/gtd/tickler/weekly/complete")
    t = storage.load_tiddler("weekly")
    assert "Done" not in t.tags
    assert date.fromisoformat(t.due) == date.fromisoformat(due) + timedelta(weeks=1)


# --- /gtd/quickadd ---------------------------------------------------------

def test_quickadd_creates_with_tags(app_client):
    app_client.post("/gtd/quickadd", data={"title": "Quick", "tags": "Action, Next"})
    t = storage.load_tiddler("quick")
    assert t is not None and t.tags == ["Action", "Next"]


def test_quickadd_ignores_blank_title(app_client):
    app_client.post("/gtd/quickadd", data={"title": "   ", "tags": "Action"})
    assert storage.list_tiddlers() == []


# --- dashboards render ------------------------------------------------------

def test_dashboards_render(app_client, make_tiddler):
    make_tiddler("A", tags=["Action", "Next"])
    make_tiddler("P", tags=["Project", "Active"])
    make_tiddler("Tk", tags=["Tickler"], due=date.today().isoformat())
    for path in ("/gtd", "/gtd/actions", "/gtd/projects", "/gtd/ticklers", "/cleanup", "/all"):
        assert app_client.get(path).status_code == 200


def test_search(app_client, make_tiddler):
    make_tiddler("Findable", body="unique needle here")
    resp = app_client.get("/search?q=needle")
    assert resp.status_code == 200
    assert b"Findable" in resp.data


# --- explicit-save flow: /save-all is the only disk write ------------------

def test_save_all_flushes_to_disk(app_client, make_tiddler):
    make_tiddler("Persisted")
    path = storage._doc_path(storage.DEFAULT_USER)
    assert not path.exists()          # mutation only touched memory
    assert storage.is_dirty() is True

    resp = app_client.post("/save-all")
    assert resp.status_code in (200, 302)
    assert path.exists()              # now on disk
    assert storage.is_dirty() is False


def test_save_all_ajax_returns_204(app_client, make_tiddler):
    make_tiddler("X")
    resp = app_client.post("/save-all", headers={"X-Requested-With": "fetch"})
    assert resp.status_code == 204


# --- settings persists palette ---------------------------------------------

def test_settings_saves_palette(app_client):
    app_client.post("/settings", data={"palette": "green"})
    assert storage.load_config().get("palette") == "green"
