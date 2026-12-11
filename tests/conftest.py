"""
Shared test fixtures.

The whole app is layered over `storage`, which persists to
`content/<user>.json` under a module-level `DATA_DIR`. Left alone, tests would
read and clobber the developer's real data. Every test therefore runs against
a *fresh, isolated* storage: `DATA_DIR` (and the derived doc path) is
redirected into a pytest tmp dir, and the current-user contextvar is reset so
a test can't leak a login into the next one.

The `isolate_storage` fixture is `autouse`, so this happens for every test with
no per-test boilerplate.
"""

import pytest


@pytest.fixture(autouse=True)
def isolate_storage(tmp_path, monkeypatch):
    """Point storage at a throwaway data dir and reset the current-user
    contextvar so each test starts from an empty document with nothing on
    disk and no leaked login."""
    import storage

    data_dir = tmp_path / "content"
    data_dir.mkdir()
    monkeypatch.setattr(storage, "DATA_DIR", data_dir)

    storage.set_current_user(storage.DEFAULT_USER)
    yield
    storage.set_current_user(storage.DEFAULT_USER)


@pytest.fixture
def app_client(isolate_storage):
    """A Flask test client wired to the isolated storage, with the login gate
    disabled so these tests exercise the app as the default (single) user —
    unchanged behavior from before multi-user. Imported lazily so the
    monkeypatched DATA_DIR is already in place."""
    import app as app_module

    app_module.reset_rate_limits()
    app_module.app.config.update(
        TESTING=True, LOGIN_DISABLED=True, CSRF_ENABLED=False, RATE_LIMIT_ENABLED=False,
    )
    return app_module.app.test_client()


@pytest.fixture
def auth_client(isolate_storage):
    """A test client with the real login gate ENABLED, for the auth flows
    (login/logout/register/delete/demo). Tests drive it through the actual
    endpoints."""
    import app as app_module

    app_module.reset_rate_limits()
    app_module.app.config.update(
        TESTING=True, LOGIN_DISABLED=False, CSRF_ENABLED=False, RATE_LIMIT_ENABLED=False,
    )
    app_module.app.secret_key = "test-secret"
    return app_module.app.test_client()


@pytest.fixture
def sec_client(isolate_storage):
    """A test client with full security controls enabled (login gate, CSRF,
    and rate limiting), for testing security hardening in tests/test_security.py."""
    import app as app_module

    app_module.reset_rate_limits()
    app_module.app.config.update(
        TESTING=True, LOGIN_DISABLED=False, CSRF_ENABLED=True, RATE_LIMIT_ENABLED=True,
    )
    app_module.app.secret_key = "a" * 64
    return app_module.app.test_client()


@pytest.fixture
def make_tiddler():
    """Factory that appends a tiddler straight to the current user's on-disk
    document and returns it as a storage.Tiddler. There's no server-side
    tiddler-mutation API left to save it through (GTD logic — including the
    rename/delete reference cascades — moved entirely to the client; see
    static/js/doc.js and its shared-fixture tests) — this fixture mirrors
    what a client's PUT /api/doc would produce, for tests that just need a
    tiddler to already exist."""
    import storage
    from dataclasses import asdict
    from datetime import datetime

    def _make(title, body="", tags=None, **fields):
        username = storage.current_user()
        doc = storage._load_doc(username)
        now = datetime.now().isoformat(timespec="seconds")
        t = storage.Tiddler(
            slug=storage.slugify(title), title=title, body=body, tags=list(tags or []),
            created=now, modified=now, **fields,
        )
        doc["tiddlers"].append(asdict(t))
        storage._save_doc(username, doc)
        return t

    return _make
