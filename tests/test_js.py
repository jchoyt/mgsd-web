"""Runs tests/js/runner.html in headless Chromium (via Playwright) and asserts
zero failures against the fixtures in tests/cases/*.json — regression coverage
for static/js/gtd.js, doc.js, and wikitext.js (the GTD/document logic; the
Python originals these fixtures once also validated, gtd.py/wikitext.py/
storage.py's mutation API, are gone now that the client is the sole writer —
see CLAUDE.md).

Deliberately not the Chrome MCP tools: this needs to be part of the ordinary
`pytest` run (reproducible, one command for the whole suite), not an
interactive/manual step. A plain static file server (not the Flask app) is
enough — this only exercises static/js/*.js and static/vendor/*, none of
which touch Flask, auth, or storage's file backend.
"""

import functools
import http.server
import threading

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright

from pathlib import Path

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
