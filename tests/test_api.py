"""Tests for the client-side document API (GET/PUT /api/doc) and the
boot-doc inlined into the shell — the server-side half of the
browser-rendering migration. See static/js/store.js for the client side."""

import json

import accounts
import storage


def _make_member(username="alice", password="s3cret"):
    accounts.create_user(username, password, display_name=username.title(), role="member")
    storage.create_empty_doc(username)


def _login(client, username="alice", password="s3cret"):
    resp = client.post("/login", data={"username": username, "password": password})
    assert resp.status_code == 302


def _put_tiddler(client, slug, title, body="", tags=None):
    """Add a tiddler to the logged-in client's own document via PUT
    /api/doc — the only write path there is now. Needed (instead of the
    make_tiddler fixture) whenever a test wants the tiddler to land in the
    *session's* document: make_tiddler writes straight to disk from test
    code, outside any request context, so it wouldn't see the contextvar
    the /login request set."""
    got = client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["tiddlers"].append({"slug": slug, "title": title, "body": body, "tags": tags or []})
    resp = client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 200
    return resp


# --- auth: 401, never a redirect ------------------------------------------

def test_api_get_unauthenticated_returns_401_json(auth_client):
    resp = auth_client.get("/api/doc")
    assert resp.status_code == 401
    assert resp.is_json
    assert resp.get_json()["error"] == "unauthenticated"


def test_api_put_unauthenticated_returns_401_json(auth_client):
    resp = auth_client.put("/api/doc", json={"rev": 0, "doc": {}})
    assert resp.status_code == 401
    assert resp.is_json


# --- GET /api/doc ----------------------------------------------------------

def test_api_get_doc_returns_doc_rev_and_user(auth_client):
    _make_member()
    _login(auth_client)
    _put_tiddler(auth_client, "sample", "Sample", tags=["Action", "Next"])
    resp = auth_client.get("/api/doc")
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["rev"] == 1
    assert body["doc"]["rev"] == 1
    assert any(t["title"] == "Sample" for t in body["doc"]["tiddlers"])
    assert body["user"]["username"] == "alice"
    assert body["user"]["role"] == "member"
    assert body["user"]["is_demo"] is False


# --- PUT /api/doc: happy path ----------------------------------------------

def test_api_put_doc_saves_and_increments_rev(auth_client):
    _make_member()
    _login(auth_client)
    got = auth_client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["tiddlers"].append({
        "slug": "new-one", "title": "New One", "body": "hi", "tags": ["Action", "Next"],
    })
    resp = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 200
    assert resp.get_json()["rev"] == got["rev"] + 1

    # actually persisted to disk (a PUT is an explicit save, unlike the
    # legacy in-memory-only mutation routes)
    on_disk = json.loads(storage._doc_path("alice").read_text())
    assert on_disk["rev"] == got["rev"] + 1
    assert any(t["title"] == "New One" for t in on_disk["tiddlers"])


def test_api_put_doc_normalizes_tiddlers_through_the_schema(auth_client):
    # Extra/unknown fields in a client payload must not survive into storage —
    # each tiddler round-trips through Tiddler (see put_doc_for_api).
    _make_member()
    _login(auth_client)
    got = auth_client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["tiddlers"] = [{
        "slug": "x", "title": "X", "body": "b", "tags": ["Action"],
        "unexpected_field": "should be dropped",
    }]
    resp = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 200
    saved = auth_client.get("/api/doc").get_json()["doc"]["tiddlers"][0]
    assert "unexpected_field" not in saved
    assert saved["title"] == "X"


def test_api_put_doc_ignores_username_in_payload(auth_client):
    # The acting user always comes from the session, never the client body —
    # a client can't PUT itself into someone else's document.
    _make_member("alice")
    _make_member("bob")
    _login(auth_client, "alice", "s3cret")
    got = auth_client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["username"] = "bob"
    resp = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 200
    assert not storage.doc_exists("bob") or storage._load_doc("bob")["tiddlers"] == []
    # alice's own doc got the write
    assert storage._load_doc("alice")["rev"] == got["rev"] + 1


# --- PUT /api/doc: conflict -------------------------------------------------

def test_api_put_doc_stale_rev_returns_409_with_server_doc(auth_client):
    _make_member()
    _login(auth_client)
    got = auth_client.get("/api/doc").get_json()

    # a first save moves the server ahead
    doc1 = got["doc"]
    doc1["tiddlers"].append({"slug": "a", "title": "A", "body": "", "tags": []})
    r1 = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc1})
    assert r1.status_code == 200

    # a second client still holding the OLD rev tries to save
    doc2 = got["doc"]
    doc2["tiddlers"].append({"slug": "b", "title": "B", "body": "", "tags": []})
    r2 = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc2})
    assert r2.status_code == 409
    body = r2.get_json()
    assert body["error"] == "stale"
    assert body["server_rev"] == got["rev"] + 1
    assert any(t["title"] == "A" for t in body["doc"]["tiddlers"])


# --- PUT /api/doc: validation ----------------------------------------------

def test_api_put_doc_rejects_wrong_schema(auth_client):
    _make_member()
    _login(auth_client)
    got = auth_client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["schema"] = 999
    resp = auth_client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 400


def test_api_put_doc_rejects_malformed_body(auth_client):
    _make_member()
    _login(auth_client)
    assert auth_client.put("/api/doc", json={"rev": "not-an-int", "doc": {}}).status_code == 400
    assert auth_client.put("/api/doc", json={"rev": 0}).status_code == 400
    assert auth_client.put("/api/doc", data="not json", content_type="application/json").status_code == 400


def test_api_put_doc_rejects_oversized_payload(auth_client):
    _make_member()
    _login(auth_client)
    resp = auth_client.put(
        "/api/doc",
        data="x" * (6 * 1024 * 1024),
        content_type="application/json",
        headers={"Content-Length": str(6 * 1024 * 1024)},
    )
    assert resp.status_code == 413


# --- boot doc inlined into the shell ---------------------------------------

def test_boot_doc_is_inlined_for_authenticated_users(auth_client):
    _make_member()
    _login(auth_client)
    _put_tiddler(auth_client, "boot-test", "Boot Test", tags=["Action", "Next"])
    html = auth_client.get("/").get_data(as_text=True)
    assert '<script type="application/json" id="boot-doc">' in html
    assert '"Boot Test"' in html


def test_boot_doc_escapes_embedded_script_close_tag(auth_client):
    # A body containing a literal "</script>" must not be able to break out
    # of the inlined <script> tag and truncate the page.
    _make_member()
    _login(auth_client)
    _put_tiddler(auth_client, "dangerous", "Dangerous", body="</script><script>window.__pwned = true</script>")
    html = auth_client.get("/").get_data(as_text=True)
    assert "</script><script>window.__pwned" not in html
    # Only "<" needs escaping to break up the "</script" sequence the HTML
    # parser looks for — the trailing ">" is harmless either way.
    assert "\\u003c/script>" in html


def test_boot_doc_absent_when_unauthenticated(auth_client):
    html = auth_client.get("/login").get_data(as_text=True)
    assert "boot-doc" not in html


def test_boot_doc_not_inlined_on_account_or_admin(auth_client):
    accounts.create_user("boss", "s3cret", display_name="Boss", role="admin")
    storage.create_empty_doc("boss")
    _login(auth_client, "boss", "s3cret")
    assert "boot-doc" not in auth_client.get("/account").get_data(as_text=True)
    assert "boot-doc" not in auth_client.get("/admin/users").get_data(as_text=True)


def test_index_reads_user_doc_only_once_per_request(auth_client, monkeypatch):
    _make_member()
    _login(auth_client)
    calls = []
    real_load = storage._load_doc

    def counting_load(username=storage.DEFAULT_USER):
        calls.append(username)
        return real_load(username)

    monkeypatch.setattr(storage, "_load_doc", counting_load)
    resp = auth_client.get("/")
    assert resp.status_code == 200
    assert calls == ["alice"]


def test_logged_out_pages_skip_doc_load(auth_client, monkeypatch):
    calls = []
    real_load = storage._load_doc

    def counting_load(username=storage.DEFAULT_USER):
        calls.append(username)
        return real_load(username)

    monkeypatch.setattr(storage, "_load_doc", counting_load)
    assert auth_client.get("/login").status_code == 200
    assert auth_client.get("/register").status_code == 200
    assert calls == []
