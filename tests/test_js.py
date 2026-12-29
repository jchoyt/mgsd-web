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
import threading

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright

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


def test_dashboard_subgroup_quick_create(static_server, auth_client, make_tiddler):
    import accounts
    import storage

    username = storage.DEFAULT_USER
    accounts.create_user(username, "test-password", display_name="Test User", role="member")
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
    assert auth_client.post("/login", data={"username": username, "password": "test-password"}).status_code == 302
    shell = auth_client.get("/").get_data(as_text=True)
    assert 'id="boot-doc"' in shell
    tokens = ";".join(f"~{quote(path, safe='')}" for path, *_ in cases)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
        page.route(f"{static_server}/", lambda route: route.fulfill(content_type="text/html", body=shell))
        page.goto(f"{static_server}/#{tokens}")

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
