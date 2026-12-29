"""Browser coverage for the JavaScript logic and dashboard quick creation.

Runs tests/js/runner.html in headless Chromium (via Playwright) and asserts
zero failures against the fixtures in tests/cases/*.json — regression coverage
for static/js/gtd.js, doc.js, and wikitext.js (the GTD/document logic; the
Python originals these fixtures once also validated, gtd.py/wikitext.py/
storage.py's mutation API, are gone now that the client is the sole writer —
see CLAUDE.md).

Deliberately not the Chrome MCP tools: this needs to be part of the ordinary
`pytest` run (reproducible, one command for the whole suite), not an
interactive/manual step. The static server serves JavaScript fixtures and
assets. Dashboard tests load the app shell through Flask's test client.
"""

import functools
import http.server
import json
import threading

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import expect, sync_playwright

from pathlib import Path
from urllib.parse import quote

REPO_ROOT = Path(__file__).parent.parent


@pytest.fixture(scope="module")
def static_server():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(REPO_ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    thread.join()


def test_js_logic_matches_python_reference(static_server):
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        console_errors = []
        page.on("pageerror", lambda exc: console_errors.append(str(exc)))
        page.goto(f"{static_server}/tests/js/runner.html")
        page.wait_for_function("window.__jsTestResults !== undefined", timeout=15000)
        results = page.evaluate("window.__jsTestResults")
        browser.close()

    assert not console_errors, "uncaught JS errors:\n" + "\n".join(console_errors)
    assert results["failures"] == [], (
        f"{len(results['failures'])}/{results['total']} JS logic checks failed:\n"
        + "\n".join(results["failures"])
    )


def open_app(page, static_server, auth_client, tokens):
    import accounts
    import storage

    username = storage.DEFAULT_USER
    accounts.create_user(username, "test-password", display_name="Test User", role="member")
    assert auth_client.post("/login", data={"username": username, "password": "test-password"}).status_code == 302

    def serve_shell(route):
        shell = auth_client.get("/")
        assert b'id="boot-doc"' in shell.data
        route.fulfill(content_type="text/html", body=shell.data)

    def save_doc(route):
        response = auth_client.put("/api/doc", json=route.request.post_data_json)
        route.fulfill(status=response.status_code, content_type="application/json", body=response.data)

    page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
    page.route(f"{static_server}/", serve_shell)
    page.route(f"{static_server}/api/doc", save_doc)
    page.goto(f"{static_server}/#{tokens}")


def test_sidebar_download_includes_unsaved_changes(static_server, auth_client):
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        open_app(page, static_server, auth_client, "")
        page.evaluate("""async () => {
            const { quickAdd } = await import('/static/js/actions.js');
            quickAdd('Unsaved action', ['Action', 'Next']);
        }""")
        download_button = page.locator(".sidebar-save + button:has(+ .sidebar-settings)")
        expect(download_button).to_have_text("download")
        with page.expect_download() as result:
            download_button.click()
        download = result.value
        document = json.loads(download.path().read_text())
        assert download.suggested_filename == f"{document['username']}-mgsd.json"
        assert any(t["title"] == "Unsaved action" for t in document["tiddlers"])
        browser.close()


def test_dashboard_subgroup_quick_create(static_server, auth_client, make_tiddler):
    project = "Kitchen, Bath & Beyond"
    area = "Household"
    contact = "Sam, Jr."
    context = "At home"
    make_tiddler(area, tags=["Area"])
    make_tiddler(project, tags=["Project", "Active", area])
    make_tiddler("Existing subproject", tags=["Project", "Active"], parent=project)
    make_tiddler(contact, tags=["Contact"])
    make_tiddler(context, tags=["Context"])
    make_tiddler("Existing next action", tags=["Action", "Next", project, contact, context, "Urgent"], starred=True)
    make_tiddler("Standalone next action", tags=["Action", "Next"])
    make_tiddler("Existing tickler", tags=["Tickler", contact])

    cases = [
        ("/", f"New next action for {project}", "Home action", ["Action", "Next", project], "", False),
        ("/gtd/actions?group=Contact", f"New action for {contact}", "Contact action", ["Action", "Next", contact], "", False),
        ("/gtd/urgent", f"New action for {project}", "Urgent action", ["Action", "Next", "Urgent", project], "", False),
        ("/gtd/starred", f"New action for {context}", "Starred action", ["Action", "Next", context], "", True),
        ("/gtd/projects?group=area", f"New project for {area}", "Area project", ["Project", "Active", area], "", False),
        ("/gtd/projects?group=subprojects", f"New subproject for {project}", "Child project", ["Project", "Active"], project, False),
        ("/gtd/ticklers?group=Contact", f"New tickler for {contact}", "Contact tickler", ["Tickler", contact], "", False),
    ]
    tokens = ";".join(f"~{quote(path, safe='')}" for path, *_ in cases)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        open_app(page, static_server, auth_client, tokens)

        unassigned_heading = page.locator(".home-view .proj-group-head").filter(has_text="No project")
        unassigned_heading.wait_for()
        assert unassigned_heading.locator(".panel-add").count() == 0

        for path, label, title, tags, parent, starred in cases:
            page.once("dialog", lambda dialog: dialog.accept(title))
            card = page.locator(f'.view-card[data-url="{path}"]')
            card.get_by_role("link", name=label, exact=True).click()
            page.get_by_role("heading", name=title, exact=True).wait_for()
            item = page.evaluate("""async (title) => {
                const { getTiddlers } = await import('/static/js/store.js');
                return getTiddlers().find((t) => t.title === title);
            }""", title)
            assert set(item["tags"]) == set(tags)
            assert item["parent"] == parent
            assert item["starred"] is starred

        browser.close()


def test_type_conversion_restores_metadata_after_save_and_reload(static_server, auth_client, make_tiddler):
    project = "Office Move, Phase 1"
    make_tiddler("Office", tags=["Context"])
    make_tiddler("Sam", tags=["Contact"])
    make_tiddler("Work", tags=["Area"])
    other = make_tiddler(project, tags=["Project", "Active"])
    make_tiddler("Confirm booking", tags=["Action", "Next"])
    item = make_tiddler("Follow up", tags=["Action", "Waiting For", "Office", "Sam", project, "Urgent", "Note"],
                        depends_on="Confirm booking", starred=True)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        open_app(page, static_server, auth_client, f"{item.slug};{other.slug}")
        river_card = page.locator(f'#river > .river-card[data-slug="{item.slug}"]')
        card = river_card.locator("article")
        tags = card.locator(".tiddler-tags-line")

        def convert(kind):
            card.get_by_role("button", name=f"→ {kind}", exact=True).click()
            expect(river_card).to_be_focused()
            expect(page.locator("#river > .river-card").last).to_have_attribute("data-slug", item.slug)

        expect(page.locator("#river > .river-card").last).to_have_attribute("data-slug", other.slug)
        convert("Tickler")
        assert card.locator('[name="project"]').input_value() == project
        assert card.get_by_role("checkbox", name="Sam").is_checked()
        assert card.locator('[name="depends_on"], [name="context"], [name="status"]').count() == 0
        assert tags.inner_text() == f"Tags: Sam, {project}, Note, Tickler"
        card.locator('[name="due"]').fill("2030-04-22")
        card.locator('[name="repeat"]').select_option("Monthly")

        convert("Project")
        assert card.locator('[name="due"], [name="repeat"], [name="project"]').count() == 0
        assert set(tags.inner_text().removeprefix("Tags: ").split(", ")) == {"Project", "Active", "Note"}
        card.locator('[name="parent"]').select_option(project)
        card.get_by_role("checkbox", name="Work").check()
        card.get_by_role("link", name="edit").click()
        editor = page.locator("form.editor")
        editor.locator('[name="tags"]').fill("Project, Complete, Work, Note")
        editor.locator('[name="body"]').fill("Keep this note")
        editor.get_by_role("button", name="save").click()

        with page.expect_response(lambda response: response.url.endswith("/api/doc") and response.ok):
            page.locator(".sidebar-save").click()
        page.locator(".sidebar-save.has-changes").wait_for(state="hidden")
        saved_doc = auth_client.get("/api/doc").get_json()["doc"]
        saved_item = next(t for t in saved_doc["tiddlers"] if t["slug"] == item.slug)
        assert saved_item["completed"]
        page.reload()

        convert("Action")
        assert card.get_by_role("radio", name="Waiting For").is_checked()
        assert card.get_by_role("checkbox", name="Office", exact=True).is_checked()
        assert card.locator('[name="depends_on"]').input_value() == "Confirm booking"
        assert card.locator('[name="project"]').input_value() == project
        assert card.locator('[name="parent"], [name="due"], [name="repeat"]').count() == 0
        assert "Work" not in tags.inner_text()
        assert "Urgent" in tags.inner_text()
        assert card.locator(".star-btn").get_attribute("aria-pressed") == "true"

        convert("Tickler")
        assert card.locator('[name="due"]').input_value() == "2030-04-22"
        assert card.locator('[name="repeat"]').input_value() == "Monthly"
        card.get_by_role("link", name="edit").click()
        editor.locator('[name="tags"]').fill(f"Project, {project}, Sam, Note")
        editor.get_by_role("button", name="save").click()
        assert card.locator('[name="parent"]').input_value() == project
        assert card.get_by_role("checkbox", name="Work").is_checked()
        assert "Complete" in tags.inner_text()
        assert card.locator(".tiddler-body").inner_text() == "Keep this note"
        restored = page.evaluate("""async (slug) => {
            const { getTiddlers } = await import('/static/js/store.js');
            return getTiddlers().find((t) => t.slug === slug);
        }""", item.slug)
        assert restored["completed"] == saved_item["completed"]
        assert project in restored["inactive"]["tags"]
        browser.close()
