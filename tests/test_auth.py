"""Integration tests for the auth layer — login gate, login/logout.

These use the `auth_client` fixture (real login gate enabled), unlike the app
route tests which run with the gate disabled as the default user.
"""

import os
import time
from dataclasses import asdict
from datetime import datetime

import accounts
import storage


def _make_member(username="alice", password="s3cret"):
    accounts.create_user(username, password, display_name=username.title(), role="member")
    storage.create_empty_doc(username)


def _build_demo_seed():
    """A minimal demo-seed doc so /demo has something to clone. Built
    directly (there's no server-side tiddler-mutation API left — see
    storage.py), same approach as migrate_multiuser.py's real seed builder."""
    now = datetime.now().isoformat(timespec="seconds")
    tiddler = asdict(storage.Tiddler(
        slug="sample-action", title="Sample action", body="", tags=["Action", "Next"],
        created=now, modified=now,
    ))
    doc = storage._empty_doc("demo-seed")
    doc["tiddlers"] = [tiddler]
    storage._save_doc("demo-seed", doc)


def _put_tiddler(client, slug, title, body="", tags=None):
    """Add a tiddler to the logged-in client's own document via PUT
    /api/doc — the only write path there is now."""
    got = client.get("/api/doc").get_json()
    doc = got["doc"]
    doc["tiddlers"].append({"slug": slug, "title": title, "body": body, "tags": tags or []})
    resp = client.put("/api/doc", json={"rev": got["rev"], "doc": doc})
    assert resp.status_code == 200


# --- the gate --------------------------------------------------------------

def test_unauthenticated_request_redirects_to_login(auth_client):
    resp = auth_client.get("/")
    assert resp.status_code == 302
    assert "/login" in resp.headers["Location"]


def test_login_page_is_public(auth_client):
    assert auth_client.get("/login").status_code == 200


# --- login / logout --------------------------------------------------------

def test_login_success_grants_access(auth_client):
    _make_member()
    resp = auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/")
    # now a gated page is reachable
    assert auth_client.get("/").status_code == 200


def test_login_bad_password_rejected(auth_client):
    _make_member()
    resp = auth_client.post("/login", data={"username": "alice", "password": "wrong"})
    assert resp.status_code == 200
    assert b"Invalid username or password" in resp.data
    # still gated
    assert auth_client.get("/").status_code == 302


def test_login_selects_the_users_document(auth_client):
    _make_member("alice")
    _make_member("bob")
    # alice creates a tiddler
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    _put_tiddler(auth_client, "alice-item", "Alice item", tags=["Action", "Next"])
    auth_client.post("/logout")
    # bob logs in and should not see it
    auth_client.post("/login", data={"username": "bob", "password": "s3cret"})
    resp = auth_client.get("/api/doc")
    assert not any(t["title"] == "Alice item" for t in resp.get_json()["doc"]["tiddlers"])


def test_logout_ends_session(auth_client):
    _make_member()
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    assert auth_client.get("/").status_code == 200
    auth_client.post("/logout")
    assert auth_client.get("/").status_code == 302  # gated again


def test_safe_next_redirect_only_relative(auth_client):
    _make_member()
    resp = auth_client.post(
        "/login?next=https://evil.example/x",
        data={"username": "alice", "password": "s3cret"},
    )
    # open-redirect target rejected → falls back to home
    assert resp.headers["Location"].endswith("/")


# --- registration ----------------------------------------------------------

def test_register_creates_account_and_logs_in(auth_client):
    resp = auth_client.post("/register", data={
        "username": "carol", "password": "longenough1", "display_name": "Carol",
    })
    assert resp.status_code == 302
    assert accounts.get_user("carol") is not None
    assert storage.doc_exists("carol")
    # logged straight in
    assert auth_client.get("/").status_code == 200


def test_register_rejects_short_password(auth_client):
    resp = auth_client.post("/register", data={"username": "carol", "password": "short"})
    assert resp.status_code == 200
    assert b"at least" in resp.data
    assert accounts.get_user("carol") is None


def test_register_rejects_reserved_and_taken(auth_client):
    resp = auth_client.post("/register", data={"username": "admin", "password": "longenough1"})
    assert b"reserved" in resp.data
    _make_member("dave")
    resp = auth_client.post("/register", data={"username": "dave", "password": "longenough1"})
    assert b"taken" in resp.data


def test_register_page_is_public(auth_client):
    assert auth_client.get("/register").status_code == 200


# --- account deletion ------------------------------------------------------

def test_account_delete_removes_user_and_data(auth_client):
    accounts.create_user("erin", "s3cret1x", role="member")
    storage.create_empty_doc("erin")
    auth_client.post("/login", data={"username": "erin", "password": "s3cret1x"})
    _put_tiddler(auth_client, "erin-item", "Erin item", tags=["Action", "Next"])

    resp = auth_client.post("/account/delete", data={"password": "s3cret1x"})
    assert resp.status_code == 200
    assert b"deleted" in resp.data.lower()
    assert accounts.get_user("erin") is None
    assert not storage.doc_exists("erin")
    # session ended
    assert auth_client.get("/").status_code == 302


def test_account_delete_requires_correct_password(auth_client):
    _make_member("frank")
    auth_client.post("/login", data={"username": "frank", "password": "s3cret"})
    resp = auth_client.post("/account/delete", data={"password": "nope"})
    assert b"incorrect" in resp.data.lower()
    assert accounts.get_user("frank") is not None  # still there


def test_last_admin_cannot_self_delete(auth_client):
    accounts.create_user("owner", "s3cret1x", role="admin")
    storage.create_empty_doc("owner")
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/account/delete", data={"password": "s3cret1x"})
    assert b"only admin" in resp.data.lower()
    assert accounts.get_user("owner") is not None


# --- self-service password change ------------------------------------------

def test_account_password_change_succeeds(auth_client):
    _make_member("grace", "oldpass123")
    auth_client.post("/login", data={"username": "grace", "password": "oldpass123"})
    resp = auth_client.post("/account/password", data={
        "current_password": "oldpass123",
        "new_password": "newpassword456",
        "confirm_password": "newpassword456",
    })
    assert resp.status_code == 200
    assert b"Password updated" in resp.data
    assert accounts.verify_password("grace", "newpassword456") is True
    assert accounts.verify_password("grace", "oldpass123") is False


def test_account_password_change_validation_errors(auth_client):
    _make_member("heidi", "oldpass123")
    auth_client.post("/login", data={"username": "heidi", "password": "oldpass123"})

    # Wrong current password
    r1 = auth_client.post("/account/password", data={
        "current_password": "wrong",
        "new_password": "newpassword456",
        "confirm_password": "newpassword456",
    })
    assert b"incorrect" in r1.data.lower()
    assert accounts.verify_password("heidi", "oldpass123") is True

    # Too short
    r2 = auth_client.post("/account/password", data={
        "current_password": "oldpass123",
        "new_password": "short",
        "confirm_password": "short",
    })
    assert b"at least" in r2.data.lower()
    assert accounts.verify_password("heidi", "oldpass123") is True

    # Confirmation mismatch
    r3 = auth_client.post("/account/password", data={
        "current_password": "oldpass123",
        "new_password": "newpassword456",
        "confirm_password": "different456",
    })
    assert b"do not match" in r3.data.lower()
    assert accounts.verify_password("heidi", "oldpass123") is True


def test_demo_cannot_change_password(auth_client):
    _build_demo_seed()
    auth_client.post("/demo")
    resp = auth_client.post("/account/password", data={
        "current_password": "x",
        "new_password": "newpassword456",
        "confirm_password": "newpassword456",
    })
    assert resp.status_code == 403


# --- ephemeral demo --------------------------------------------------------

def test_demo_is_public_and_clones_the_seed(auth_client):
    _build_demo_seed()
    resp = auth_client.post("/demo")
    assert resp.status_code == 302  # minted + logged in, redirect home
    # exactly one demo doc now exists, cloned from the seed
    demos = list(storage.DATA_DIR.glob("demo-*.json"))
    demos = [p for p in demos if p.stem != "demo-seed"]
    assert len(demos) == 1
    # the demo session can reach the app and sees the seeded content
    doc = auth_client.get("/api/doc").get_json()["doc"]
    assert any(t["title"] == "Sample action" for t in doc["tiddlers"])


def test_demo_sessions_are_isolated(auth_client):
    _build_demo_seed()
    auth_client.post("/demo")
    # a demo edits its copy; the seed must be untouched
    _put_tiddler(auth_client, "demo-only-note", "Demo-only note", tags=["Action", "Next"])
    seed = storage.get_doc_for_api("demo-seed")
    assert not any(t["title"] == "Demo-only note" for t in seed["tiddlers"])


def test_demo_has_no_save_button(auth_client):
    _build_demo_seed()
    auth_client.post("/demo")
    assert b"sidebar-save" not in auth_client.get("/").data  # explicit-save hidden for demo


def test_demo_put_persists_immediately(auth_client):
    """Demo users have no visible Save button — autosaving them without one
    is a debounced-PUT feature reserved for a later commit (see CLAUDE.md's
    SPA section). What already holds true today: PUT /api/doc writes
    straight to disk for any user, demo included — there's no in-memory
    working copy left to lose it from."""
    _build_demo_seed()
    auth_client.post("/demo")
    _put_tiddler(auth_client, "auto-note", "Auto note", tags=["Action", "Next"])

    demo_path = next(p for p in storage.DATA_DIR.glob("demo-*.json") if p.stem != "demo-seed")
    import json
    saved = json.loads(demo_path.read_text())
    assert any(td["title"] == "Auto note" for td in saved["tiddlers"])


def test_demo_logout_deletes_its_doc(auth_client):
    _build_demo_seed()
    auth_client.post("/demo")
    demo_path = next(p for p in storage.DATA_DIR.glob("demo-*.json") if p.stem != "demo-seed")
    auth_client.post("/logout")
    assert not demo_path.exists()


def _make_admin(username="owner", password="s3cret1x"):
    accounts.create_user(username, password, role="admin")
    storage.create_empty_doc(username)


# --- admin ------------------------------------------------------------------

def test_admin_page_requires_admin_role(auth_client):
    _make_member("alice")
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    assert auth_client.get("/admin").status_code == 403
    assert auth_client.get("/admin/users").status_code == 403


def test_admin_users_lists_accounts(auth_client):
    _make_admin()
    _make_member("alice")
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.get("/admin/users")
    assert resp.status_code == 200
    assert b"owner" in resp.data
    assert b"alice" in resp.data


def test_admin_can_promote_member_to_admin(auth_client):
    _make_admin()
    _make_member("alice")
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/admin/users/alice/role", data={"role": "admin"})
    assert resp.status_code == 302
    assert accounts.get_user("alice")["role"] == "admin"


def test_admin_can_demote_admin_when_others_remain(auth_client):
    _make_admin("owner")
    _make_admin("deputy", "s3cret1x")
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/admin/users/deputy/role", data={"role": "member"})
    assert resp.status_code == 302
    assert accounts.get_user("deputy")["role"] == "member"


def test_admin_cannot_change_own_role(auth_client):
    _make_admin()
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/admin/users/owner/role", data={"role": "member"})
    assert resp.status_code == 400
    assert accounts.get_user("owner")["role"] == "admin"


def test_admin_can_delete_other_user(auth_client):
    _make_admin()
    _make_member("alice")
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/admin/users/alice/delete")
    assert resp.status_code == 302
    assert accounts.get_user("alice") is None
    assert not storage.doc_exists("alice")


def test_admin_cannot_delete_self(auth_client):
    _make_admin()
    auth_client.post("/login", data={"username": "owner", "password": "s3cret1x"})
    resp = auth_client.post("/admin/users/owner/delete")
    assert resp.status_code == 400
    assert accounts.get_user("owner") is not None


def test_non_admin_cannot_mutate_users(auth_client):
    _make_member("alice")
    _make_member("bob")
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    assert auth_client.post("/admin/users/bob/role", data={"role": "admin"}).status_code == 403
    assert auth_client.post("/admin/users/bob/delete").status_code == 403


def test_demo_visit_sweeps_idle_demos(auth_client):
    _build_demo_seed()
    # a stale demo doc left over from a previous visitor
    storage.clone_doc("demo-seed", "demo-stale")
    stale = time.time() - 10_000
    os.utime(storage._doc_path("demo-stale"), (stale, stale))
    auth_client.post("/demo")  # triggers sweep_demo()
    assert not storage._doc_path("demo-stale").exists()


def test_demo_request_touches_its_doc_even_without_a_write(auth_client):
    """A demo autosaves on a client-side debounce (see static/app.js) — a
    request that doesn't happen to save anything shouldn't look idle to
    sweep_demo's mtime check regardless (before_request touches it)."""
    _build_demo_seed()
    auth_client.post("/demo")
    demo_path = next(p for p in storage.DATA_DIR.glob("demo-*.json") if p.stem != "demo-seed")
    stale = time.time() - 10_000
    os.utime(demo_path, (stale, stale))

    auth_client.get("/")  # a plain read — no PUT /api/doc involved
    assert demo_path.stat().st_mtime > stale
