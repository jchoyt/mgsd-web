"""Integration tests for app.py — Flask routes exercised through the test
client against isolated storage. These verify the wiring (form parsing, the
Future-on-dependency rule, the explicit-save flush) rather than re-testing the
lower layers.
"""

from datetime import date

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


# --- legacy mutation routes are locked (the authority flip) ----------------
# The client store is now the sole writer (static/js/actions.js mutates it
# directly; see CLAUDE.md's SPA section) — these routes are only still
# reachable by a direct POST to their URL and must refuse rather than
# silently diverge from what the client believes happened. See
# write_disabled in app.py. (Deleted outright, along with the routes
# themselves, once the rest of the dead server surface goes with them.)

def test_legacy_mutation_routes_locked(app_client, make_tiddler):
    t = make_tiddler("Thing", tags=["Action", "Next"])
    make_tiddler("Home", tags=["Context"])
    locked = [
        ("/save", {"title": "New One", "body": "b", "tags": "Action, Next"}),
        (f"/tiddler/{t.slug}/fields", {"context": "Home"}),
        (f"/tiddler/{t.slug}/star", {}),
        (f"/tiddler/{t.slug}/convert", {"type": "Project"}),
        (f"/tiddler/{t.slug}/delete", {}),
        (f"/gtd/status/{t.slug}", {"status": "Done"}),
        (f"/gtd/tickler/{t.slug}/complete", {}),
        ("/gtd/quickadd", {"title": "Quick", "tags": "Action"}),
        ("/cleanup/delete/Action", {}),
        ("/save-all", {}),
        ("/settings", {"palette": "blue"}),
    ]
    for url, data in locked:
        resp = app_client.post(url, data=data)
        assert resp.status_code == 409, url
        assert resp.get_json()["error"] == "read_only", url

    # None of the above actually mutated anything.
    unchanged = storage.load_tiddler(t.slug)
    assert unchanged.tags == ["Action", "Next"]
    assert unchanged.starred is False
    assert storage.load_tiddler("new-one") is None
    assert storage.load_tiddler("quick") is None
    assert storage.load_config().get("palette") != "blue"


def test_settings_get_still_renders(app_client):
    # Only the POST branch is locked — the page itself (still server-
    # rendered, reachable outside the river) must keep working.
    assert app_client.get("/settings").status_code == 200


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
