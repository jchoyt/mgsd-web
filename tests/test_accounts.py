"""Unit tests for accounts.py — the user registry and password handling.

Storage's DATA_DIR is monkeypatched per test (conftest), and users.json lives
under it, so each test gets an empty, isolated registry.
"""

import accounts
import storage


# --- validation ------------------------------------------------------------

def test_reserved_names_rejected():
    for name in ("admin", "demo", "demo-seed", "user", "claude-test"):
        assert accounts.is_reserved(name)
    assert accounts.is_reserved("demo-abc123")  # demo- prefix
    assert not accounts.is_reserved("alice")


def test_validate_username_rules():
    assert accounts.validate_username("ab") is not None          # too short
    assert accounts.validate_username("1abc") is not None        # must start with a letter
    assert accounts.validate_username("Bad Name") is not None    # space / uppercase
    assert accounts.validate_username("admin") is not None       # reserved
    assert accounts.validate_username("alice") is None           # ok


def test_validate_username_taken():
    accounts.create_user("alice", "pw")
    assert accounts.validate_username("alice") is not None
    assert accounts.validate_username("ALICE") is not None       # case-insensitive


# --- CRUD + hashing --------------------------------------------------------

def test_create_and_get_user():
    accounts.create_user("alice", "s3cret", display_name="Alice", role="member")
    u = accounts.get_user("alice")
    assert u["username"] == "alice"
    assert u["display_name"] == "Alice"
    assert u["role"] == "member"
    assert "s3cret" not in u["password_hash"]  # stored hashed, not plaintext


def test_get_missing_user_returns_none():
    assert accounts.get_user("nobody") is None


def test_verify_password():
    accounts.create_user("alice", "s3cret")
    assert accounts.verify_password("alice", "s3cret") is True
    assert accounts.verify_password("alice", "wrong") is False
    assert accounts.verify_password("ghost", "s3cret") is False


def test_username_is_case_normalized():
    accounts.create_user("Alice", "pw")
    assert accounts.get_user("alice") is not None
    assert accounts.verify_password("ALICE", "pw") is True


def test_create_duplicate_raises():
    accounts.create_user("alice", "pw")
    try:
        accounts.create_user("alice", "other")
        assert False, "expected ValueError"
    except ValueError:
        pass


def test_set_password():
    accounts.create_user("alice", "old")
    accounts.set_password("alice", "new")
    assert accounts.verify_password("alice", "new") is True
    assert accounts.verify_password("alice", "old") is False


def test_delete_user():
    accounts.create_user("alice", "pw")
    assert accounts.delete_user("alice") is True
    assert accounts.get_user("alice") is None
    assert accounts.delete_user("alice") is False  # already gone


def test_count_admins():
    accounts.create_user("owner", "pw", role="admin")
    accounts.create_user("member", "pw", role="member")
    assert accounts.count_admins() == 1


def test_registry_persists_to_disk():
    accounts.create_user("alice", "pw")
    assert (storage.DATA_DIR / "users.json").exists()


def test_users_cache_avoids_redundant_reads_and_invalidates_on_external_change(monkeypatch):
    import json

    accounts.create_user("alice", "pw")
    accounts.clear_cache()

    loads = 0
    real_loads = json.loads

    def counting_loads(*args, **kwargs):
        nonlocal loads
        loads += 1
        return real_loads(*args, **kwargs)

    monkeypatch.setattr(accounts.json, "loads", counting_loads)
    assert accounts.get_user("alice")["username"] == "alice"
    assert accounts.get_user("alice")["username"] == "alice"
    assert accounts.list_users()[0]["username"] == "alice"
    assert loads == 1  # cached across repeated reads

    # External disk write (different content/size/inode) invalidates cache.
    path = storage.DATA_DIR / "users.json"
    data = real_loads(path.read_text(encoding="utf-8"))
    data["users"]["alice"]["display_name"] = "Alice Updated"
    storage.write_json_atomic_private(path, data)

    assert accounts.get_user("alice")["display_name"] == "Alice Updated"
    assert loads == 2
