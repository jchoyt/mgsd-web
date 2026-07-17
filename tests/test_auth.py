"""Integration tests for the auth layer — login gate, login/logout.

These use the `auth_client` fixture (real login gate enabled), unlike the app
route tests which run with the gate disabled as the default user.
"""

import accounts
import storage


def _make_member(username="alice", password="s3cret"):
    accounts.create_user(username, password, display_name=username.title(), role="member")
    storage.create_empty_doc(username)


# --- the gate --------------------------------------------------------------

def test_unauthenticated_request_redirects_to_login(auth_client):
    resp = auth_client.get("/gtd")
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
    assert auth_client.get("/gtd").status_code == 200


def test_login_bad_password_rejected(auth_client):
    _make_member()
    resp = auth_client.post("/login", data={"username": "alice", "password": "wrong"})
    assert resp.status_code == 200
    assert b"Invalid username or password" in resp.data
    # still gated
    assert auth_client.get("/gtd").status_code == 302


def test_login_selects_the_users_document(auth_client, monkeypatch):
    _make_member("alice")
    _make_member("bob")
    # alice creates a tiddler
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    auth_client.post("/gtd/quickadd", data={"title": "Alice item", "tags": "Action,Next"})
    auth_client.post("/logout")
    # bob logs in and should not see it
    auth_client.post("/login", data={"username": "bob", "password": "s3cret"})
    resp = auth_client.get("/all")
    assert b"Alice item" not in resp.data


def test_logout_ends_session(auth_client):
    _make_member()
    auth_client.post("/login", data={"username": "alice", "password": "s3cret"})
    assert auth_client.get("/gtd").status_code == 200
    auth_client.post("/logout")
    assert auth_client.get("/gtd").status_code == 302  # gated again


def test_safe_next_redirect_only_relative(auth_client):
    _make_member()
    resp = auth_client.post(
        "/login?next=https://evil.example/x",
        data={"username": "alice", "password": "s3cret"},
    )
    # open-redirect target rejected → falls back to home
    assert resp.headers["Location"].endswith("/")
