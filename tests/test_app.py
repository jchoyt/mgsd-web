"""Integration tests for app.py — Flask routes exercised through the test
client against isolated storage. This app is now a thin shell: nearly
everything (GTD logic, rendering) moved to the browser (see CLAUDE.md's SPA
section), so these tests focus on what's actually left server-side —
the shell page rendering, and the legacy mutation routes staying gone.
Auth/account/admin/demo flows are covered in test_auth.py; GET/PUT /api/doc
in test_api.py.
"""

import storage


def test_index_renders(app_client):
    res = app_client.get("/")
    assert res.status_code == 200
    assert b'href="/gtd/completed-actions"' in res.data
    assert b'href="/gtd/tags"' in res.data
    assert b'data-tab="tags"' not in res.data
    assert b'id="sidebar-tags"' not in res.data


def test_account_page_renders(app_client):
    assert app_client.get("/account").status_code == 200


# --- the legacy mutation routes and their pages are gone, not just locked --
# The authority flip (see CLAUDE.md) made the client store the sole writer;
# the server no longer has any tiddler-mutation surface or GTD view pages at
# all — everything under /gtd, /cleanup, /tag, /search, /all, /new,
# /tiddler/<slug>(/*), /settings, and /save(-all) is a plain 404 now.

def test_legacy_routes_are_gone(app_client, make_tiddler):
    t = make_tiddler("Thing", tags=["Action", "Next"])
    gone = [
        "/all", "/new", "/search", "/gtd", "/gtd/actions", "/gtd/projects",
        "/gtd/ticklers", "/cleanup", "/settings", "/tag/Action",
        f"/tiddler/{t.slug}", f"/tiddler/{t.slug}/edit", f"/tiddler/{t.slug}/card",
    ]
    for path in gone:
        assert app_client.get(path).status_code == 404, path

    gone_posts = [
        "/save", f"/tiddler/{t.slug}/fields", f"/tiddler/{t.slug}/star",
        f"/tiddler/{t.slug}/convert", f"/tiddler/{t.slug}/delete",
        f"/gtd/status/{t.slug}", f"/gtd/tickler/{t.slug}/complete",
        "/gtd/quickadd", "/cleanup/delete/Action", "/save-all",
    ]
    for path in gone_posts:
        assert app_client.post(path).status_code == 404, path

    # None of the above could have mutated anything (they 404 before running).
    doc = storage.get_doc_for_api()
    assert len(doc["tiddlers"]) == 1
    assert doc["tiddlers"][0]["tags"] == ["Action", "Next"]
