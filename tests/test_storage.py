"""Unit tests for storage.py — the persistence layer.

Focus areas that carry real logic (not just field plumbing):
  - slugify rules
  - the explicit-save model: mutations stay in memory + mark dirty; only
    flush() touches disk, atomically
  - rename cascade (_rename_references) and delete cascade (_remove_references)
  - slug staying frozen through a rename
"""

import json

import storage


# --- slugify ---------------------------------------------------------------

def test_slugify_basic():
    assert storage.slugify("Hello World") == "hello-world"


def test_slugify_collapses_and_trims_punctuation():
    assert storage.slugify("  Foo!! Bar??  ") == "foo-bar"


def test_slugify_empty_falls_back_to_untitled():
    assert storage.slugify("!!!") == "untitled"
    assert storage.slugify("") == "untitled"


# --- create / load / list --------------------------------------------------

def test_save_and_load_roundtrip(make_tiddler):
    make_tiddler("My Note", body="hi", tags=["Action", "Next"])
    t = storage.load_tiddler("my-note")
    assert t is not None
    assert t.title == "My Note"
    assert t.body == "hi"
    assert t.tags == ["Action", "Next"]
    assert t.created and t.modified  # timestamps stamped


def test_load_missing_returns_none():
    assert storage.load_tiddler("nope") is None


def test_list_is_sorted_by_slug(make_tiddler):
    make_tiddler("Zebra")
    make_tiddler("Apple")
    slugs = [t.slug for t in storage.list_tiddlers()]
    assert slugs == ["apple", "zebra"]


def test_starred_is_the_only_bool_field(make_tiddler):
    make_tiddler("Star", tags=["Action"], starred=True)
    assert storage.load_tiddler("star").starred is True


# --- update_tiddler keeps untouched fields --------------------------------

def test_update_tiddler_preserves_other_fields(make_tiddler):
    make_tiddler("Task", tags=["Action", "Next"], depends_on="Antecedent", parent="")
    t = storage.load_tiddler("task")
    storage.update_tiddler(t, tags=["Action", "Done"])
    again = storage.load_tiddler("task")
    assert again.tags == ["Action", "Done"]
    assert again.depends_on == "Antecedent"  # untouched field survived


def test_created_is_stable_across_updates(make_tiddler):
    make_tiddler("Task")
    created = storage.load_tiddler("task").created
    storage.update_tiddler(storage.load_tiddler("task"), body="changed")
    assert storage.load_tiddler("task").created == created


# --- explicit-save model ---------------------------------------------------

def test_mutation_marks_dirty_but_does_not_write_disk(make_tiddler):
    make_tiddler("Note")
    assert storage.is_dirty() is True
    assert not storage._doc_path(storage.DEFAULT_USER).exists()


def test_flush_writes_disk_and_clears_dirty(make_tiddler):
    make_tiddler("Note", body="content")
    assert storage.flush() is True
    assert storage.is_dirty() is False

    path = storage._doc_path(storage.DEFAULT_USER)
    assert path.exists()
    doc = json.loads(path.read_text())
    assert doc["tiddlers"][0]["title"] == "Note"


def test_flush_noop_when_clean_returns_false(make_tiddler):
    make_tiddler("Note")
    storage.flush()
    assert storage.flush() is False  # nothing left unsaved


def test_delete_marks_dirty(make_tiddler):
    make_tiddler("Note")
    storage.flush()
    storage.delete_tiddler("note")
    assert storage.is_dirty() is True
    assert storage.load_tiddler("note") is None


# --- rename cascade --------------------------------------------------------

def test_rename_rewrites_tag_reference(make_tiddler):
    make_tiddler("Big Project", tags=["Project", "Active"])
    make_tiddler("Do a thing", tags=["Action", "Next", "Big Project"])
    # rename the project (same slug, new title)
    proj = storage.load_tiddler("big-project")
    storage.save_tiddler(title="Bigger Project", body=proj.body, tags=proj.tags, slug=proj.slug)

    action = storage.load_tiddler("do-a-thing")
    assert "Bigger Project" in action.tags
    assert "Big Project" not in action.tags


def test_rename_rewrites_parent_and_depends_on(make_tiddler):
    make_tiddler("Parent Proj", tags=["Project", "Active"])
    make_tiddler("Child Proj", tags=["Project", "Active"], parent="Parent Proj")
    make_tiddler("Dependent", tags=["Action"], depends_on="Parent Proj")

    p = storage.load_tiddler("parent-proj")
    storage.save_tiddler(title="Renamed Parent", body=p.body, tags=p.tags, slug=p.slug)

    assert storage.load_tiddler("child-proj").parent == "Renamed Parent"
    assert storage.load_tiddler("dependent").depends_on == "Renamed Parent"


def test_rename_dedups_when_new_title_already_a_tag(make_tiddler):
    make_tiddler("Old", tags=["Project", "Active"])
    # action tagged with both the old title and the soon-to-be new title
    make_tiddler("Act", tags=["Action", "Old", "New"])
    o = storage.load_tiddler("old")
    storage.save_tiddler(title="New", body=o.body, tags=o.tags, slug=o.slug)
    tags = storage.load_tiddler("act").tags
    assert tags.count("New") == 1  # no duplicate tag


def test_slug_frozen_through_rename(make_tiddler):
    make_tiddler("Original Title")
    t = storage.load_tiddler("original-title")
    storage.save_tiddler(title="Completely Different", body="", tags=[], slug=t.slug)
    # slug does NOT follow the new title
    assert storage.load_tiddler("original-title").title == "Completely Different"
    assert storage.slug_for_title("Completely Different") == "original-title"
    assert storage.slugify("Completely Different") == "completely-different"  # != slug


# --- delete cascade --------------------------------------------------------

def test_delete_strips_tag_reference(make_tiddler):
    make_tiddler("Context Home", tags=["Context"])
    make_tiddler("Errand", tags=["Action", "Next", "Context Home"])
    storage.delete_tiddler("context-home")
    assert "Context Home" not in storage.load_tiddler("errand").tags


def test_delete_clears_parent_and_depends_on(make_tiddler):
    make_tiddler("Anchor", tags=["Project", "Active"])
    make_tiddler("Sub", tags=["Project", "Active"], parent="Anchor")
    make_tiddler("Dep", tags=["Action"], depends_on="Anchor")
    storage.delete_tiddler("anchor")
    assert storage.load_tiddler("sub").parent == ""
    assert storage.load_tiddler("dep").depends_on == ""


# --- slug_for_title --------------------------------------------------------

def test_slug_for_title_falls_back_to_slugify_when_missing():
    assert storage.slug_for_title("Not Created Yet") == "not-created-yet"


# --- all_tags --------------------------------------------------------------

def test_all_tags_counts_across_tiddlers(make_tiddler):
    make_tiddler("A", tags=["Action", "Next"])
    make_tiddler("B", tags=["Action", "Done"])
    counts = storage.all_tags()
    assert counts["Action"] == 2
    assert counts["Next"] == 1
    assert counts["Done"] == 1


# --- config ----------------------------------------------------------------

def test_save_and_load_config(make_tiddler):
    storage.save_config({"palette": "dark"})
    assert storage.load_config() == {"palette": "dark"}
    assert storage.is_dirty() is True


# --- persistence is forgiving about older / hand-edited docs ---------------

def test_load_doc_backfills_missing_keys():
    path = storage._doc_path(storage.DEFAULT_USER)
    path.write_text(json.dumps({"tiddlers": [{"slug": "x", "title": "X", "body": ""}]}))
    doc = storage._load_doc(storage.DEFAULT_USER)
    assert doc["schema"] == storage.SCHEMA_VERSION
    assert doc["config"] == {}
    assert doc["username"] == storage.DEFAULT_USER
