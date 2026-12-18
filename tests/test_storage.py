"""Unit tests for storage.py — the persistence layer.

Focus areas that carry real logic (not just field plumbing):
  - slugify rules
  - _load_doc backfilling an older/hand-edited document
  - get/put_doc_for_api: rev compare-and-swap, tiddler validation via Tiddler,
    immediate disk persistence (there's no in-memory working copy anymore —
    see CLAUDE.md)
  - the account/document lifecycle helpers (create/clone/delete/sweep)

GTD business logic (status rules, rename/delete reference cascades, etc.)
moved entirely to the client (static/js/gtd.js, doc.js) and is covered by the
shared-fixture tests in tests/test_js.py — there's no Python equivalent left
to test here.
"""

import json
import os
import time

import storage


# --- slugify ---------------------------------------------------------------

def test_slugify_basic():
    assert storage.slugify("Hello World") == "hello-world"


def test_slugify_collapses_and_trims_punctuation():
    assert storage.slugify("  Foo!! Bar??  ") == "foo-bar"


def test_slugify_empty_falls_back_to_untitled():
    assert storage.slugify("!!!") == "untitled"
    assert storage.slugify("") == "untitled"


# --- persistence is forgiving about older / hand-edited docs ---------------

def test_load_doc_backfills_missing_keys():
    path = storage._doc_path(storage.DEFAULT_USER)
    path.write_text(json.dumps({"tiddlers": [{"slug": "x", "title": "X", "body": ""}]}))
    doc = storage._load_doc(storage.DEFAULT_USER)
    assert doc["schema"] == storage.SCHEMA_VERSION
    assert doc["config"] == {}
    assert doc["username"] == storage.DEFAULT_USER
    assert doc["rev"] == 0


def test_load_doc_missing_file_returns_empty_doc():
    doc = storage._load_doc("nobody-yet")
    assert doc["tiddlers"] == [] and doc["rev"] == 0


# --- get/put_doc_for_api -----------------------------------------------------

def test_get_doc_for_api_reads_from_disk(make_tiddler):
    make_tiddler("Thing", body="hi")
    doc = storage.get_doc_for_api()
    assert doc["tiddlers"][0]["title"] == "Thing"


def test_put_doc_for_api_saves_and_increments_rev():
    got = storage.get_doc_for_api()
    doc = storage.put_doc_for_api(got["rev"], [
        {"slug": "new-one", "title": "New One", "body": "hi", "tags": ["Action"]},
    ], {})
    assert doc["rev"] == got["rev"] + 1

    on_disk = json.loads(storage._doc_path(storage.DEFAULT_USER).read_text())
    assert on_disk["rev"] == got["rev"] + 1
    assert on_disk["tiddlers"][0]["title"] == "New One"


def test_put_doc_for_api_rejects_stale_rev():
    got = storage.get_doc_for_api()
    storage.put_doc_for_api(got["rev"], [], {})  # rev is now got["rev"] + 1

    try:
        storage.put_doc_for_api(got["rev"], [], {})  # stale: same old rev again
        assert False, "expected StaleWriteError"
    except storage.StaleWriteError as e:
        assert e.server_doc["rev"] == got["rev"] + 1


def test_put_doc_for_api_normalizes_tiddlers_through_the_schema():
    storage.put_doc_for_api(0, [{
        "slug": "x", "title": "X", "body": "b", "tags": ["Action"],
        "unexpected_field": "should be dropped",
    }], {})
    saved = storage.get_doc_for_api()["tiddlers"][0]
    assert "unexpected_field" not in saved
    assert saved["title"] == "X"


def test_put_doc_for_api_is_the_only_write_path_no_caching():
    # Two independent reads must reflect the same on-disk state — nothing is
    # cached in memory between calls. (Necessary for >1 worker, but not
    # sufficient: the rev CAS is guarded by a process-local threading.Lock,
    # so the deployment pins -w 1. See DEPLOY.md.)
    storage.put_doc_for_api(0, [{"slug": "a", "title": "A", "body": "", "tags": []}], {})
    first = storage.get_doc_for_api()
    on_disk = json.loads(storage._doc_path(storage.DEFAULT_USER).read_text())
    assert first == on_disk


# --- config ------------------------------------------------------------------

def test_load_config_reads_from_disk():
    storage.put_doc_for_api(0, [], {"palette": "dark"})
    assert storage.load_config() == {"palette": "dark"}


def test_load_config_defaults_to_empty():
    assert storage.load_config("nobody-yet") == {}


# --- current-user contextvar: the public API operates on the selected user ---

def test_current_user_selects_the_document():
    storage.set_current_user("alice")
    storage.put_doc_for_api(0, [{"slug": "a", "title": "Alice Note", "body": "", "tags": []}], {})
    storage.set_current_user("bob")
    storage.put_doc_for_api(0, [{"slug": "b", "title": "Bob Note", "body": "", "tags": []}], {})

    storage.set_current_user("alice")
    titles = [t["title"] for t in storage.get_doc_for_api()["tiddlers"]]
    assert titles == ["Alice Note"]  # bob's note is invisible to alice
    assert storage.current_user() == "alice"


# --- account/document lifecycle -------------------------------------------

def test_create_empty_doc_persists_immediately():
    storage.create_empty_doc("newbie")
    path = storage._doc_path("newbie")
    assert path.exists()
    doc = json.loads(path.read_text())
    assert doc["username"] == "newbie" and doc["tiddlers"] == []


def test_clone_doc_copies_content_and_restamps_username(make_tiddler):
    storage.set_current_user("demo-seed")
    make_tiddler("Sample", body="hi", tags=["Action", "Next"])

    storage.clone_doc("demo-seed", "demo-abc")
    clone = storage.get_doc_for_api("demo-abc")
    assert clone["tiddlers"][0]["body"] == "hi"
    assert clone["username"] == "demo-abc"

    # editing the clone must not touch the seed
    storage.put_doc_for_api(0, [{"slug": "sample", "title": "Sample", "body": "changed", "tags": []}], {}, "demo-abc")
    assert storage.get_doc_for_api("demo-seed")["tiddlers"][0]["body"] == "hi"


def test_delete_user_doc_removes_file():
    storage.create_empty_doc("goner")
    assert storage._doc_path("goner").exists()
    storage.delete_user_doc("goner")
    assert not storage._doc_path("goner").exists()


def test_doc_exists():
    assert storage.doc_exists("ghost") is False
    storage.create_empty_doc("ghost")
    assert storage.doc_exists("ghost") is True


def test_sweep_demo_removes_idle_docs_only():
    storage.create_empty_doc("demo-old")
    storage.create_empty_doc("demo-fresh")
    # age demo-old well past the TTL, leave demo-fresh recent
    old = storage._doc_path("demo-old")
    stale = time.time() - 10_000
    os.utime(old, (stale, stale))

    removed = storage.sweep_demo(idle_seconds=7200)
    assert removed == 1
    assert not storage._doc_path("demo-old").exists()
    assert storage._doc_path("demo-fresh").exists()


def test_sweep_demo_ignores_real_accounts():
    storage.create_empty_doc("realuser")
    old = storage._doc_path("realuser")
    stale = time.time() - 10_000
    os.utime(old, (stale, stale))

    storage.sweep_demo(idle_seconds=7200)
    assert storage._doc_path("realuser").exists()  # no demo- prefix, untouched


def test_sweep_demo_preserves_demo_seed_even_when_old_or_over_cap():
    storage.create_empty_doc("demo-seed")
    storage.create_empty_doc("demo-0123456789abcdef")
    storage.create_empty_doc("demo-fedcba9876543210")

    stale = time.time() - 100_000
    seed_path = storage._doc_path("demo-seed")
    os.utime(seed_path, (stale, stale))

    # Even with idle_seconds=1 and cap=1, demo-seed must never be swept.
    removed = storage.sweep_demo(idle_seconds=1, cap=1)
    assert removed == 1
    assert seed_path.exists()


def test_touch_doc_bumps_mtime_without_rewriting_content():
    storage.create_empty_doc("demo-active")
    path = storage._doc_path("demo-active")
    before_bytes = path.read_bytes()
    stale = time.time() - 10_000
    os.utime(path, (stale, stale))

    storage.touch_doc("demo-active")
    assert path.stat().st_mtime > stale
    assert path.read_bytes() == before_bytes  # content untouched, only mtime


def test_touch_doc_missing_file_is_a_noop():
    assert storage.touch_doc("nobody-here") is False  # must not raise


def test_touch_doc_respects_min_interval():
    storage.create_empty_doc("demo-throttle")
    path = storage._doc_path("demo-throttle")
    # Fresh file: throttled touch is skipped.
    assert storage.touch_doc("demo-throttle", min_interval=60.0) is False
    # Backdated file: touch proceeds and updates mtime.
    stale = time.time() - 120
    os.utime(path, (stale, stale))
    assert storage.touch_doc("demo-throttle", min_interval=60.0) is True
    assert path.stat().st_mtime > stale


def test_storage_writes_compact_json():
    storage.create_empty_doc("compact-user")
    raw = storage._doc_path("compact-user").read_text(encoding="utf-8")
    # Single trailing newline, no multi-line pretty-print indentation.
    assert raw.count("\n") == 1
    assert "\n    " not in raw
