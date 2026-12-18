"""Security hardening tests covering SEC-001 through SEC-007."""

import os
import re
import stat

import pytest

import accounts
import app as app_module
import storage


def _extract_csrf(html_text: str) -> str:
    m = re.search(r'name="csrf_token"\s+value="([^"]+)"', html_text)
    assert m, "csrf_token hidden input not found in form"
    return m.group(1)


def _make_member(username="alice", password="s3cretpassword", role="member"):
    accounts.create_user(username, password, display_name=username.title(), role=role)
    storage.create_empty_doc(username)


# --- SEC-002: secret key fails closed in production ------------------------

def test_secret_key_fails_closed_in_production():
    from flask import Flask
    dummy = Flask(__name__)
    dummy.debug = False
    dummy.testing = False
    dummy.secret_key = app_module._DEV_SECRET_KEY
    with pytest.raises(RuntimeError):
        app_module.validate_secret_key(dummy)

    dummy.secret_key = "too-short"
    with pytest.raises(RuntimeError):
        app_module.validate_secret_key(dummy)

    dummy.secret_key = "x" * 32
    app_module.validate_secret_key(dummy)  # passes


# --- SEC-003: CSRF protection & cookie flags -------------------------------

def test_cookie_security_defaults():
    assert app_module.app.config["SESSION_COOKIE_HTTPONLY"] is True
    assert app_module.app.config["SESSION_COOKIE_SAMESITE"] == "Lax"


def test_csrf_rejects_missing_or_bad_token_on_login(sec_client):
    _make_member()
    resp = sec_client.post("/login", data={"username": "alice", "password": "s3cretpassword"})
    assert resp.status_code == 400

    # Fetching /login mints a valid session CSRF token
    page = sec_client.get("/login").get_data(as_text=True)
    tok = _extract_csrf(page)

    bad = sec_client.post("/login", data={
        "csrf_token": "wrong-token", "username": "alice", "password": "s3cretpassword",
    })
    assert bad.status_code == 400

    ok = sec_client.post("/login", data={
        "csrf_token": tok, "username": "alice", "password": "s3cretpassword",
    })
    assert ok.status_code == 302


def test_csrf_protects_admin_and_logout_posts(sec_client):
    _make_member("owner", "s3cretpassword", role="admin")
    _make_member("bob", "s3cretpassword", role="member")

    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    assert sec_client.post("/login", data={
        "csrf_token": tok, "username": "owner", "password": "s3cretpassword",
    }).status_code == 302

    # Missing CSRF token on admin role change -> 400
    assert sec_client.post("/admin/users/bob/role", data={"role": "admin"}).status_code == 400
    assert accounts.get_user("bob")["role"] == "member"

    # Valid CSRF token -> succeeds
    admin_tok = _extract_csrf(sec_client.get("/admin/users").get_data(as_text=True))
    assert sec_client.post("/admin/users/bob/role", data={
        "csrf_token": admin_tok, "role": "admin",
    }).status_code == 302
    assert accounts.get_user("bob")["role"] == "admin"

    # Missing CSRF token on logout -> 400; with token -> 302
    assert sec_client.post("/logout").status_code == 400
    assert sec_client.post("/logout", data={"csrf_token": admin_tok}).status_code == 302


# --- SEC-004: HTTP security headers & CSP nonce ----------------------------

def test_security_headers_and_csp_nonce_present(auth_client):
    resp = auth_client.get("/login")
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"
    assert resp.headers["Referrer-Policy"] == "same-origin"
    csp = resp.headers["Content-Security-Policy"]
    assert "default-src 'self'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "'unsafe-inline'" not in csp

    # Authenticated shell includes matching nonce on inline palette script
    _make_member()
    auth_client.post("/login", data={"username": "alice", "password": "s3cretpassword"})
    home = auth_client.get("/")
    m = re.search(r"'nonce-([^']+)'", home.headers["Content-Security-Policy"])
    assert m
    assert f'<script nonce="{m.group(1)}">' in home.get_data(as_text=True)


# --- SEC-005: MAX_CONTENT_LENGTH enforced ----------------------------------

def test_max_content_length_configured():
    assert app_module.app.config["MAX_CONTENT_LENGTH"] == app_module.MAX_DOC_BYTES


# --- SEC-006: PUT /api/doc strict schema validation ------------------------

def test_api_put_doc_rejects_non_dict_tiddler_and_bad_tags_and_config(auth_client):
    _make_member()
    auth_client.post("/login", data={"username": "alice", "password": "s3cretpassword"})
    got = auth_client.get("/api/doc").get_json()

    # Non-dict tiddler item -> 400 (not 500)
    bad1 = dict(got["doc"], tiddlers=["not-a-dict"])
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad1}).status_code == 400

    # String tags (would previously split into chars) -> 400
    bad2 = dict(got["doc"], tiddlers=[{"slug": "a", "title": "A", "body": "", "tags": "Action"}])
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad2}).status_code == 400

    # Non-string element in tags -> 400
    bad3 = dict(got["doc"], tiddlers=[{"slug": "a", "title": "A", "body": "", "tags": [123]}])
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad3}).status_code == 400

    # Unknown config key -> 400
    bad4 = dict(got["doc"], config={"unexpected": "value"})
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad4}).status_code == 400

    # Invalid palette -> 400
    bad5 = dict(got["doc"], config={"palette": "javascript:alert(1)"})
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad5}).status_code == 400

    # Valid palette -> 200
    ok = dict(got["doc"], config={"palette": "blue"})
    assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": ok}).status_code == 200


# --- SEC-007: /demo is POST-only and auth endpoints are rate-limited -------

def test_demo_get_is_method_not_allowed(sec_client):
    assert sec_client.get("/demo").status_code == 405


def test_login_rate_limiting(sec_client):
    _make_member()
    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    for _ in range(10):
        resp = sec_client.post("/login", data={
            "csrf_token": tok, "username": "alice", "password": "wrong-password",
        })
        assert resp.status_code == 200

    blocked = sec_client.post("/login", data={
        "csrf_token": tok, "username": "alice", "password": "wrong-password",
    })
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) >= 1


# --- SEC-009: username path-traversal guard in storage._doc_path -----------

def test_storage_doc_path_rejects_traversal_and_bad_usernames():
    for bad in ("../etc/passwd", "demo-../../x", "a/b", "", "Upper", ".hidden", "a" * 65):
        with pytest.raises(ValueError):
            storage._doc_path(bad)
    assert storage._doc_path("demo-deadbeef01234567").name == "demo-deadbeef01234567.json"


# --- SEC-011: bounded rate-limiter memory and capped login username --------

def test_login_rejects_oversized_username_without_storing_in_rate_limiter(sec_client):
    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    huge_user = "a" * 100_000
    resp = sec_client.post("/login", data={
        "csrf_token": tok, "username": huge_user, "password": "wrong-password",
    })
    assert resp.status_code == 200
    body = resp.get_data(as_text=True)
    assert "Invalid username or password." in body
    assert huge_user not in body
    assert all(bucket != "login_user" for bucket, _ in app_module._rate_hits)


def test_rate_limiter_prunes_expired_and_bounds_table_size(monkeypatch):
    app_module.reset_rate_limits()
    monkeypatch.setitem(app_module.app.config, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setitem(app_module.app.config, "RATE_LIMIT_MAX_KEYS", 4)

    now = [1000.0]
    monkeypatch.setattr(app_module.time, "monotonic", lambda: now[0])

    # Expired keys are pruned first when capacity is reached.
    assert app_module._check_rate_limit("b", "old1", limit=5, window_seconds=10) == 0
    assert app_module._check_rate_limit("b", "old2", limit=5, window_seconds=10) == 0
    now[0] = 1020.0  # old1 and old2 are now expired
    for i in range(4):
        assert app_module._check_rate_limit("b", f"active-{i}", limit=5, window_seconds=60) == 0
    assert ("b", "old1") not in app_module._rate_hits
    assert ("b", "old2") not in app_module._rate_hits
    assert len(app_module._rate_hits) == 4

    # Under an active flood beyond capacity, LRU entries are evicted so size stays bounded.
    for i in range(10):
        assert app_module._check_rate_limit("b", f"flood-{i}", limit=5, window_seconds=60) == 0
    assert len(app_module._rate_hits) <= 4

    # Oversized keys are truncated defensively inside _check_rate_limit itself.
    app_module.reset_rate_limits()
    assert app_module._check_rate_limit("b", "x" * 5000, limit=5, window_seconds=60) == 0
    stored_keys = [key for _, key in app_module._rate_hits]
    assert len(stored_keys) == 1
    assert len(stored_keys[0]) == app_module._RATE_LIMIT_MAX_KEY_LEN
    app_module.reset_rate_limits()


# --- SEC-010: demo-seed is never loaded as a live demo session -------------

def test_load_user_refuses_demo_seed():
    storage.create_empty_doc(storage.DEMO_SEED_USER)
    assert app_module.load_user(storage.DEMO_SEED_USER) is None


# --- SEC-012: _safe_next blocks open redirects including /\evil.com --------

def test_safe_next_rejects_external_and_backslash_redirects():
    for bad in (
        "//evil.com",
        "/\\evil.com",
        "/path\\to\\evil",
        "https://evil.com/path",
        "http://evil.com",
        "javascript:alert(1)",
        "/ok\r\nInjected: 1",
        "relative/path",
        "",
        None,
    ):
        assert app_module._safe_next(bad, "/") == "/"

    for good in ("/", "/account", "/admin/users", "/?foo=1#bar"):
        assert app_module._safe_next(good, "/") == good


def test_login_ignores_backslash_open_redirect(sec_client):
    _make_member()
    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    resp = sec_client.post(
        "/login?next=/\\evil.com",
        data={"csrf_token": tok, "username": "alice", "password": "s3cretpassword"},
    )
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/")
    assert "evil.com" not in resp.headers["Location"]


# --- SEC-013: password change revokes other sessions & login clears session -

def test_password_change_invalidates_other_sessions(sec_client):
    _make_member()
    client_a = sec_client
    client_b = app_module.app.test_client()

    tok_a = _extract_csrf(client_a.get("/login").get_data(as_text=True))
    assert client_a.post(
        "/login", data={"csrf_token": tok_a, "username": "alice", "password": "s3cretpassword"},
    ).status_code == 302

    tok_b = _extract_csrf(client_b.get("/login").get_data(as_text=True))
    assert client_b.post(
        "/login", data={"csrf_token": tok_b, "username": "alice", "password": "s3cretpassword"},
    ).status_code == 302

    assert client_a.get("/account").status_code == 200
    assert client_b.get("/account").status_code == 200

    pw_tok = _extract_csrf(client_a.get("/account").get_data(as_text=True))
    resp = client_a.post("/account/password", data={
        "csrf_token": pw_tok,
        "current_password": "s3cretpassword",
        "new_password": "new-s3cretpassword",
        "confirm_password": "new-s3cretpassword",
    })
    assert resp.status_code == 200
    assert "Password updated." in resp.get_data(as_text=True)

    # The session that changed the password stays logged in with a fresh CSRF token.
    after_a = client_a.get("/account")
    assert after_a.status_code == 200
    assert _extract_csrf(after_a.get_data(as_text=True)) != pw_tok

    # Any other previously authenticated session is now rejected.
    after_b = client_b.get("/account")
    assert after_b.status_code == 302
    assert "/login" in after_b.headers["Location"]


def test_login_rotates_csrf_token(sec_client):
    _make_member()
    pre_tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    resp = sec_client.post(
        "/login", data={"csrf_token": pre_tok, "username": "alice", "password": "s3cretpassword"},
    )
    assert resp.status_code == 302
    post_tok = _extract_csrf(sec_client.get("/account").get_data(as_text=True))
    assert post_tok != pre_tok


# --- SEC-014: cap display_name and password lengths ------------------------

def test_register_rejects_oversized_display_name_and_password(sec_client):
    tok = _extract_csrf(sec_client.get("/register").get_data(as_text=True))
    huge_name = "N" * 10_000
    r1 = sec_client.post("/register", data={
        "csrf_token": tok, "username": "bobuser",
        "display_name": huge_name, "password": "s3cretpassword",
    })
    assert r1.status_code == 200
    body = r1.get_data(as_text=True)
    assert f"at most {accounts.MAX_DISPLAY_NAME_LEN}" in body
    assert huge_name not in body
    assert accounts.get_user("bobuser") is None

    r2 = sec_client.post("/register", data={
        "csrf_token": tok, "username": "bobuser",
        "display_name": "Bob", "password": "p" * (accounts.MAX_PASSWORD_LEN + 1),
    })
    assert r2.status_code == 200
    assert f"at most {accounts.MAX_PASSWORD_LEN}" in r2.get_data(as_text=True)
    assert accounts.get_user("bobuser") is None

    rec = accounts.create_user("carol", "s3cretpassword", display_name="  Ca\r\nrol\x00  ")
    assert rec["display_name"] == "Carol"
    with pytest.raises(ValueError):
        accounts.create_user("dave", "p" * (accounts.MAX_PASSWORD_LEN + 1))


def test_oversized_password_rejected_before_hashing(sec_client, monkeypatch):
    _make_member()

    def _boom(*_args, **_kwargs):
        raise AssertionError("check_password_hash should not be called for oversized passwords")

    with monkeypatch.context() as mp:
        mp.setattr(accounts, "check_password_hash", _boom)
        assert accounts.verify_password("alice", "p" * (accounts.MAX_PASSWORD_LEN + 1)) is False

    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    assert sec_client.post(
        "/login", data={"csrf_token": tok, "username": "alice", "password": "s3cretpassword"},
    ).status_code == 302
    pw_tok = _extract_csrf(sec_client.get("/account").get_data(as_text=True))
    long_pw = "p" * (accounts.MAX_PASSWORD_LEN + 1)
    resp = sec_client.post("/account/password", data={
        "csrf_token": pw_tok,
        "current_password": "s3cretpassword",
        "new_password": long_pw,
        "confirm_password": long_pw,
    })
    assert resp.status_code == 200
    assert f"at most {accounts.MAX_PASSWORD_LEN}" in resp.get_data(as_text=True)
    assert accounts.verify_password("alice", "s3cretpassword") is True


# --- SEC-015: users.json and user docs are written with 0600 permissions ---

def test_users_and_docs_are_written_mode_0600():
    # Even if a stale .tmp exists with permissive 0644 mode, atomic write enforces 0600.
    stale_tmp = storage.DATA_DIR / "users.json.tmp"
    stale_tmp.write_text("stale", encoding="utf-8")
    os.chmod(stale_tmp, 0o644)

    accounts.create_user("alice", "s3cretpassword")
    storage.create_empty_doc("alice")

    users_mode = stat.S_IMODE(accounts._users_path().stat().st_mode)
    doc_mode = stat.S_IMODE(storage._doc_path("alice").stat().st_mode)
    assert users_mode == 0o600
    assert doc_mode == 0o600


# --- SEC-016: defense-in-depth hardening -----------------------------------

def test_api_put_requires_csrf_header(sec_client):
    _make_member()
    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    assert sec_client.post(
        "/login", data={"csrf_token": tok, "username": "alice", "password": "s3cretpassword"},
    ).status_code == 302

    index_html = sec_client.get("/").get_data(as_text=True)
    m = re.search(r'<meta name="csrf-token" content="([^"]+)">', index_html)
    assert m, "meta csrf-token not found in base.html"
    api_csrf = m.group(1)

    got = sec_client.get("/api/doc").get_json()
    payload = {"rev": got["rev"], "doc": got["doc"]}

    # Missing or wrong X-CSRF-Token is rejected with 400.
    assert sec_client.put("/api/doc", json=payload).status_code == 400
    assert sec_client.put("/api/doc", json=payload, headers={"X-CSRF-Token": "wrong"}).status_code == 400
    # Valid X-CSRF-Token succeeds.
    assert sec_client.put("/api/doc", json=payload, headers={"X-CSRF-Token": api_csrf}).status_code == 200


def test_api_put_rejects_bad_slug_and_excessive_tiddler_count(auth_client, monkeypatch):
    _make_member()
    assert auth_client.post(
        "/login", data={"username": "alice", "password": "s3cretpassword"},
    ).status_code == 302
    got = auth_client.get("/api/doc").get_json()

    for bad_slug in ("../evil", "Upper", "", "a/b", "a" * 129, 123):
        bad_doc = dict(got["doc"], tiddlers=[{"slug": bad_slug, "title": "x", "tags": []}])
        assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": bad_doc}).status_code == 400

    with monkeypatch.context() as mp:
        mp.setattr(app_module, "MAX_TIDDLER_COUNT", 2)
        too_many = dict(got["doc"], tiddlers=[
            {"slug": f"t-{i}", "title": f"T{i}", "tags": []} for i in range(3)
        ])
        assert auth_client.put("/api/doc", json={"rev": got["rev"], "doc": too_many}).status_code == 400


def test_account_password_and_delete_are_rate_limited(sec_client):
    _make_member()
    tok = _extract_csrf(sec_client.get("/login").get_data(as_text=True))
    assert sec_client.post(
        "/login", data={"csrf_token": tok, "username": "alice", "password": "s3cretpassword"},
    ).status_code == 302
    acct_tok = _extract_csrf(sec_client.get("/account").get_data(as_text=True))

    for _ in range(10):
        r = sec_client.post("/account/password", data={
            "csrf_token": acct_tok,
            "current_password": "wrong-password",
            "new_password": "new-password-123",
            "confirm_password": "new-password-123",
        })
        assert r.status_code == 200
    assert sec_client.post("/account/password", data={
        "csrf_token": acct_tok,
        "current_password": "wrong-password",
        "new_password": "new-password-123",
        "confirm_password": "new-password-123",
    }).status_code == 429

    for _ in range(10):
        r = sec_client.post("/account/delete", data={
            "csrf_token": acct_tok, "password": "wrong-password",
        })
        assert r.status_code == 200
    assert sec_client.post("/account/delete", data={
        "csrf_token": acct_tok, "password": "wrong-password",
    }).status_code == 429
