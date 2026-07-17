"""Tests for the one-off multi-user migration helpers (the seed + sandbox
builders). The owner-migration path renames the live user.json and prompts for
a password, so it's exercised by hand, not here."""

import json

import accounts
import storage
import migrate_multiuser as mig


def test_build_demo_seed_creates_sample_content():
    mig.build_demo_seed()
    path = storage._doc_path(mig.DEMO_SEED_USER)
    assert path.exists()
    doc = json.loads(path.read_text())
    titles = {td["title"] for td in doc["tiddlers"]}
    assert "@Home" in titles and "Plan spring garden" in titles
    # a due tickler exists so the demo home view isn't empty
    assert any("Tickler" in td["tags"] and td.get("due") for td in doc["tiddlers"])
    # current user was reset after building
    assert storage.current_user() == storage.DEFAULT_USER


def test_build_demo_seed_is_idempotent():
    mig.build_demo_seed()
    n = len(json.loads(storage._doc_path(mig.DEMO_SEED_USER).read_text())["tiddlers"])
    mig.build_demo_seed()  # second run should skip, not duplicate
    n2 = len(json.loads(storage._doc_path(mig.DEMO_SEED_USER).read_text())["tiddlers"])
    assert n == n2


def test_create_claude_test(monkeypatch):
    monkeypatch.setenv("CLAUDE_TEST_PASSWORD", "sandbox-pw-123")
    mig.create_claude_test()
    assert accounts.get_user(mig.CLAUDE_TEST_USER) is not None
    assert accounts.verify_password(mig.CLAUDE_TEST_USER, "sandbox-pw-123")
    assert storage.doc_exists(mig.CLAUDE_TEST_USER)
