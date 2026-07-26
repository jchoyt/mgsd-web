#!/usr/bin/env python
"""
migrate_multiuser.py — one-off setup for the multi-user switch.

Run once, from the project root, in the venv:

    venv/bin/python migrate_multiuser.py

It performs three idempotent-ish steps:

  1. **Owner migration.** Renames the legacy single-user document
     `content/user.json` to `content/<owner>.json` and registers the owner as an
     `admin` in the new `content/users.json`. Owner username + password come from
     the OWNER_USERNAME / OWNER_PASSWORD env vars, else an interactive prompt.

  2. **Demo seed.** Builds `content/demo-seed.json`, the read-only template the
     /demo route clones into each throwaway `demo-<token>` account. A small, tidy
     GTD dataset so the demo looks alive on first load.

  3. **claude-test account.** A `member` sandbox for automated/preview testing so
     it never touches real or demo data. Password from CLAUDE_TEST_PASSWORD env
     var, else prompted.

Safe to re-run: existing accounts/files are left in place (it reports and skips).
Like migrate_to_json.py this is a throwaway once the switch is done.
"""

import os
import sys
import getpass
from dataclasses import asdict
from datetime import date, datetime, timedelta

import storage
import accounts

OWNER_DEFAULT = "jchoyt"
DEMO_SEED_USER = "demo-seed"      # NB: reserved; not a real login
CLAUDE_TEST_USER = "claude-test"  # NB: reserved; created directly, bypassing validation


def _prompt(env_var, prompt, secret=False, default=None):
    val = os.environ.get(env_var)
    if val:
        return val
    if secret:
        return getpass.getpass(prompt)
    entered = input(prompt).strip()
    return entered or default


def migrate_owner():
    legacy = storage._doc_path(storage.DEFAULT_USER)  # content/user.json
    username = _prompt("OWNER_USERNAME", f"Owner username [{OWNER_DEFAULT}]: ", default=OWNER_DEFAULT).lower()

    if accounts.get_user(username):
        print(f"  · owner '{username}' already registered — skipping")
        return username

    password = _prompt("OWNER_PASSWORD", f"Password for '{username}': ", secret=True)
    if not password:
        sys.exit("Owner password is required.")

    accounts.create_user(username, password, display_name=username, role="admin")

    target = storage._doc_path(username)
    if legacy.exists() and not target.exists():
        doc = storage._load_doc(storage.DEFAULT_USER)
        doc["username"] = username
        storage._save_doc(username, doc)
        legacy.unlink()
        print(f"  · migrated {legacy.name} → {target.name} ({len(doc['tiddlers'])} tiddlers)")
    elif target.exists():
        print(f"  · {target.name} already exists — left as-is")
    else:
        storage.create_empty_doc(username)
        print(f"  · no legacy data; created empty {target.name}")
    return username


def _seed_tiddler(title, body="", tags=None, **fields):
    now = datetime.now().isoformat(timespec="seconds")
    return asdict(storage.Tiddler(
        slug=storage.slugify(title), title=title, body=body, tags=list(tags or []),
        created=now, modified=now, **fields,
    ))


def build_demo_seed():
    """Create content/demo-seed.json with a small sample GTD dataset. Idempotent:
    only builds when the seed doc doesn't already exist. Builds the document
    directly (rather than through the app, which no longer has a server-side
    tiddler-mutation API — see storage.py) since this only ever runs offline."""
    if storage._doc_path(DEMO_SEED_USER).exists():
        print(f"  · {DEMO_SEED_USER}.json already exists — skipping")
        return

    soon = (date.today() + timedelta(days=2)).isoformat()
    tiddlers = [
        *(_seed_tiddler(ctx, tags=["Context"]) for ctx in ("@Home", "@Computer", "@Errands")),
        _seed_tiddler("Plan spring garden", tags=["Project", "Active"],
                      body="Get the raised beds ready and seeds started."),
        _seed_tiddler("Launch personal site", tags=["Project", "Active"],
                      body="A small site to share notes and projects."),
        _seed_tiddler("Order seed catalog", tags=["Action", "Next", "Plan spring garden", "@Home"]),
        _seed_tiddler("Sketch garden layout", tags=["Action", "Next", "Plan spring garden", "@Computer"]),
        _seed_tiddler("Buy compost", tags=["Action", "Next", "Plan spring garden", "@Errands"], starred=True),
        _seed_tiddler("Pick a domain name", tags=["Action", "Next", "Launch personal site", "@Computer"]),
        _seed_tiddler("Hear back from hosting trial", tags=["Action", "Waiting For", "Launch personal site"]),
        _seed_tiddler("Write the about page", tags=["Action", "Future", "Launch personal site", "@Computer"]),
        # A tickler due soon so the home working view isn't empty
        _seed_tiddler("Water the seedlings", tags=["Tickler"], due=soon, repeat="Weekly"),
    ]
    doc = storage._empty_doc(DEMO_SEED_USER)
    doc["tiddlers"] = tiddlers
    storage._save_doc(DEMO_SEED_USER, doc)
    print(f"  · built {DEMO_SEED_USER}.json (demo template)")


def create_claude_test():
    if accounts.get_user(CLAUDE_TEST_USER):
        print(f"  · '{CLAUDE_TEST_USER}' already registered — skipping")
        return
    password = _prompt("CLAUDE_TEST_PASSWORD", f"Password for '{CLAUDE_TEST_USER}': ", secret=True)
    if not password:
        print(f"  · no password given — skipping '{CLAUDE_TEST_USER}'")
        return
    # Reserved name: create directly (validate_username would reject it).
    accounts.create_user(CLAUDE_TEST_USER, password, display_name="Claude test", role="member")
    storage.create_empty_doc(CLAUDE_TEST_USER)
    print(f"  · created '{CLAUDE_TEST_USER}' sandbox account")


def main():
    print("Multi-user migration:")
    print("1) Owner")
    owner = migrate_owner()
    print("2) Demo seed")
    build_demo_seed()
    print("3) Claude test account")
    create_claude_test()
    print(f"\nDone. Sign in as '{owner}' (admin). Demo available at /demo.")


if __name__ == "__main__":
    main()
