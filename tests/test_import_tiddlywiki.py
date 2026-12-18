"""Tests for scripts/import_tiddlywiki.py."""

from scripts.import_tiddlywiki import convert


SAMPLE_WIKI = """<!doctype html>
<html>
<body>
<div id="storeArea">
<div title="Errands" tags="Context" created="202601010900" modified="202601010900"><pre></pre></div>
<div title="House" tags="Project Active HomeArea" created="202601010900" modified="202601010900"><pre></pre></div>
<div title="Shed" tags="Project Active House HomeArea" created="202601010900" modified="202601010900"><pre></pre></div>
<div title="Buy paint" tags="Action Next House Errands" created="202601010900" modified="202601010900"><pre></pre></div>
<div title="Paint shed" tags="Action Future House [[Buy paint]] Urgent" created="202601010900" modified="202601010900"><pre></pre></div>
</div>
</body>
</html>
"""


def test_convert_strips_promoted_dependency_and_parent_tags(tmp_path):
    source = tmp_path / "mgsd.html"
    source.write_text(SAMPLE_WIKI, encoding="utf-8")

    tiddlers, report = convert(source)
    by_title = {t["title"]: t for t in tiddlers}

    assert report["ambiguous_relationships"] == []

    paint_shed = by_title["Paint shed"]
    assert paint_shed["depends_on"] == "Buy paint"
    assert "Buy paint" not in paint_shed["tags"]
    assert "House" in paint_shed["tags"]
    assert "Urgent" in paint_shed["tags"]

    shed = by_title["Shed"]
    assert shed["parent"] == "House"
    assert "House" not in shed["tags"]
    assert "HomeArea" in shed["tags"]
