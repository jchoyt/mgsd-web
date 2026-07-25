"""Unit tests for wikitext.py — body rendering (macros, wikilinks, markdown)
and the backlink index."""

import storage
import wikitext


# --- wikilink resolution ---------------------------------------------------

def test_wikilink_to_existing_tiddler_is_plain_wikilink(make_tiddler):
    make_tiddler("Target Page")
    html = wikitext.render("See [[Target Page]]")
    assert 'href="/tiddler/target-page"' in html
    assert 'class="wikilink"' in html
    assert "wikilink-missing" not in html


def test_wikilink_to_missing_tiddler_marked_missing():
    html = wikitext.render("See [[Ghost]]")
    assert "wikilink-missing" in html
    assert 'href="/tiddler/ghost"' in html


def test_wikilink_with_label(make_tiddler):
    make_tiddler("Real Title")
    html = wikitext.render("[[click here|Real Title]]")
    assert ">click here</a>" in html
    assert 'href="/tiddler/real-title"' in html


def test_extract_links_returns_titles_not_labels():
    links = wikitext.extract_links("[[A]] and [[label|B]] and text")
    assert links == {"A", "B"}


def test_wikilink_to_renamed_tiddler_uses_frozen_slug(make_tiddler):
    # Slugs are frozen at creation (storage.slug_for_title), so a renamed
    # tiddler's slug no longer equals slugify(its new title). A link must
    # resolve through the frozen slug, not slugify — otherwise it renders
    # styled as valid but hrefs a slug that doesn't exist.
    t = make_tiddler("Original Title")
    storage.save_tiddler(title="Renamed Title", body="", tags=[], slug=t.slug)
    html = wikitext.render("See [[Renamed Title]]")
    assert f'href="/tiddler/{t.slug}"' in html
    assert 'href="/tiddler/renamed-title"' not in html
    assert 'class="wikilink"' in html
    assert "wikilink-missing" not in html


# --- markdown --------------------------------------------------------------

def test_markdown_renders_and_injected_anchors_survive(make_tiddler):
    # html:True must be on so the injected <a> for a wikilink isn't escaped
    make_tiddler("Page")
    html = wikitext.render("**bold** and [[Page]]")
    assert "<strong>bold</strong>" in html
    assert "<a " in html  # anchor rendered as real HTML, not escaped


# --- sanitization -----------------------------------------------------------

def test_script_tag_is_stripped():
    html = wikitext.render("<script>alert('xss')</script>hello")
    assert "<script" not in html
    assert "alert" not in html
    assert "hello" in html


def test_event_handler_attribute_is_stripped():
    html = wikitext.render("<img src=x onerror=\"alert('xss')\">")
    assert "onerror" not in html


def test_javascript_href_is_stripped():
    html = wikitext.render('<a href="javascript:alert(1)">click</a>')
    assert "javascript:" not in html


def test_wikilink_class_survives_sanitization(make_tiddler):
    make_tiddler("Target Page")
    html = wikitext.render("See [[Target Page]]")
    assert 'class="wikilink"' in html


# --- macros ----------------------------------------------------------------

def test_macro_today_expands_to_iso_date():
    from datetime import date
    html = wikitext.render("<<today>>")
    assert date.today().isoformat() in html


def test_macro_count_by_tag(make_tiddler):
    make_tiddler("P1", tags=["Project"])
    make_tiddler("P2", tags=["Project"])
    make_tiddler("A1", tags=["Action"])
    html = wikitext.render('<<count tag:"Project">>')
    assert "2" in html


def test_macro_list_emits_wikilinks_that_resolve(make_tiddler):
    make_tiddler("Alpha", tags=["Project"])
    make_tiddler("Beta", tags=["Project"])
    html = wikitext.render('<<list tag:"Project">>')
    # list emits [[links]] which then resolve to anchors
    assert 'href="/tiddler/alpha"' in html
    assert 'href="/tiddler/beta"' in html


def test_macro_list_empty_message(make_tiddler):
    html = wikitext.render('<<list tag:"Nonexistent">>')
    assert "no tiddlers found" in html


def test_unknown_macro_reports_itself():
    html = wikitext.render("<<frobnicate>>")
    assert "unknown macro: frobnicate" in html


# --- backlink index --------------------------------------------------------

def test_build_link_index_outbound_and_backlinks(make_tiddler):
    make_tiddler("Home", body="links to [[Work]] and [[Play]]")
    make_tiddler("Work", body="")
    make_tiddler("Play", body="")
    outbound, backlinks = wikitext.build_link_index()
    assert outbound["Home"] == {"Work", "Play"}
    assert backlinks["Work"] == {"Home"}
    assert backlinks["Play"] == {"Home"}


def test_build_link_index_counts_macro_emitted_links(make_tiddler):
    make_tiddler("Index", body='<<list tag:"Project">>')
    make_tiddler("ProjA", tags=["Project"])
    outbound, backlinks = wikitext.build_link_index()
    assert "ProjA" in outbound["Index"]
    assert "Index" in backlinks["ProjA"]
