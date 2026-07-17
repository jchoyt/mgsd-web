"""
Shared test fixtures.

The whole app is layered over `storage`, which keeps each user's document in a
module-level in-memory cache (`_memory`) and persists to `content/<user>.json`
under a module-level `DATA_DIR`. Left alone, tests would read and clobber the
developer's real data. Every test therefore runs against a *fresh, isolated*
storage:

  - `DATA_DIR` (and the derived doc path) is redirected into a pytest tmp dir,
  - the in-memory cache and dirty set are cleared before and after each test.

The `isolate_storage` fixture is `autouse`, so this happens for every test with
no per-test boilerplate.
"""

import importlib

import pytest


@pytest.fixture(autouse=True)
def isolate_storage(tmp_path, monkeypatch):
    """Point storage at a throwaway data dir and reset its module globals so
    each test starts from an empty document with nothing on disk."""
    import storage

    data_dir = tmp_path / "content"
    data_dir.mkdir()
    monkeypatch.setattr(storage, "DATA_DIR", data_dir)

    # Wipe the process-wide caches both before and after so nothing leaks
    # between tests (or in from a real run), and reset the request-scoped
    # current-user contextvar to the default so a test can't leak a login.
    storage._memory.clear()
    storage._dirty.clear()
    storage.set_current_user(storage.DEFAULT_USER)
    yield
    storage._memory.clear()
    storage._dirty.clear()
    storage.set_current_user(storage.DEFAULT_USER)


@pytest.fixture
def app_client(isolate_storage):
    """A Flask test client wired to the isolated storage, with the login gate
    disabled so these tests exercise the app as the default (single) user —
    unchanged behavior from before multi-user. Imported lazily so the
    monkeypatched DATA_DIR is already in place."""
    import app as app_module

    app_module.app.config.update(TESTING=True, LOGIN_DISABLED=True)
    return app_module.app.test_client()


@pytest.fixture
def auth_client(isolate_storage):
    """A test client with the real login gate ENABLED, for the auth flows
    (login/logout/register/delete/demo). Tests drive it through the actual
    endpoints."""
    import app as app_module

    app_module.app.config.update(TESTING=True, LOGIN_DISABLED=False)
    app_module.app.secret_key = "test-secret"
    return app_module.app.test_client()


@pytest.fixture
def make_tiddler():
    """Factory that saves a tiddler through the real storage API and returns it,
    so relationship/reference behavior is exercised the same way the app does."""
    import storage

    def _make(title, body="", tags=None, **fields):
        return storage.save_tiddler(title=title, body=body, tags=list(tags or []), **fields)

    return _make
