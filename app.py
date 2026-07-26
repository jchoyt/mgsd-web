import os
import json
import secrets
from functools import wraps

from flask import Flask, render_template, request, redirect, url_for, abort, jsonify
from flask_login import (
    LoginManager, UserMixin, login_user, logout_user, login_required, current_user,
)

import storage
import accounts

app = Flask(__name__)
# Sessions need a secret key; supply a real one via the environment in any
# deployment (a fixed dev fallback keeps local runs frictionless).
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "dev-insecure-key-change-me")

login_manager = LoginManager(app)
login_manager.login_view = "login"

# Endpoints reachable without a login. Everything else is gated in before_request.
PUBLIC_ENDPOINTS = {"login", "register", "demo", "static"}


class User(UserMixin):
    """A logged-in identity. `role` is 'admin' | 'member' | 'demo'. Demo users
    are ephemeral (prefix-named, no registry entry — see the /demo route)."""

    def __init__(self, username, role="member", display_name=""):
        self.id = username
        self.username = username
        self.role = role
        self.display_name = display_name or username

    @property
    def is_demo(self):
        return self.username.startswith(storage.DEMO_PREFIX)

    @property
    def is_admin(self):
        return self.role == "admin"


@login_manager.user_loader
def load_user(username):
    if username.startswith(storage.DEMO_PREFIX):
        # A demo session is valid only while its throwaway doc still exists; once
        # swept (idle-TTL) the login silently lapses.
        if storage.doc_exists(username):
            return User(username, role="demo", display_name="Demo user")
        return None
    rec = accounts.get_user(username)
    if rec:
        return User(username, role=rec["role"], display_name=rec["display_name"])
    return None


@app.before_request
def _select_user_and_gate():
    # Thread the acting user into storage for this request, then enforce login.
    if current_user.is_authenticated:
        storage.set_current_user(current_user.username)
        if current_user.is_demo:
            # Demo autosave (static/app.js) only touches disk when there's
            # something to save; a demo that's just reading for a while
            # would otherwise look idle to sweep_demo and get swept
            # mid-session. Decouple liveness from writes.
            storage.touch_doc(current_user.username)
    else:
        storage.set_current_user(storage.DEFAULT_USER)

    if app.config.get("LOGIN_DISABLED"):  # tests operate as the default user
        return
    if request.endpoint in PUBLIC_ENDPOINTS or current_user.is_authenticated:
        return
    if request.path.startswith("/api/"):
        # A redirect here is actively dangerous: fetch() follows a 302
        # transparently, so the client would see res.ok===true with login-page
        # HTML as the body, conclude a save succeeded, and discard unsaved
        # work. The client-side store must be able to tell "you got logged
        # out" apart from "that worked" — so /api/* always gets JSON, never a
        # redirect to /login.
        return jsonify(error="unauthenticated"), 401
    return redirect(url_for("login", next=request.path))


def _safe_next(target, fallback):
    """Only honor a relative same-site next target (guards against open redirect)."""
    if target and target.startswith("/") and not target.startswith("//"):
        return target
    return fallback


def admin_required(view):
    """Gate a route to admins only. Layered on top of the blanket login gate,
    so unauthenticated requests never reach this check."""
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not (current_user.is_authenticated and current_user.is_admin):
            abort(403)
        return view(*args, **kwargs)
    return wrapped


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user.is_authenticated:
        return redirect(url_for("index"))
    if request.method == "POST":
        username = request.form.get("username", "").strip().lower()
        password = request.form.get("password", "")
        if accounts.verify_password(username, password):
            rec = accounts.get_user(username)
            login_user(User(username, role=rec["role"], display_name=rec["display_name"]))
            return redirect(_safe_next(request.args.get("next"), url_for("index")))
        return render_template("login.html", error="Invalid username or password.", username=username)
    return render_template("login.html")


@app.route("/logout", methods=["POST"])
def logout():
    # Demo teardown: drop the throwaway doc on the way out (the sweep is a backstop).
    if current_user.is_authenticated and current_user.is_demo:
        storage.delete_user_doc(current_user.username)
    logout_user()
    return redirect(url_for("login"))


MIN_PASSWORD_LEN = 8


@app.route("/register", methods=["GET", "POST"])
def register():
    if current_user.is_authenticated:
        return redirect(url_for("index"))
    if request.method == "POST":
        username = request.form.get("username", "").strip().lower()
        password = request.form.get("password", "")
        display_name = request.form.get("display_name", "").strip()
        error = accounts.validate_username(username)
        if not error and len(password) < MIN_PASSWORD_LEN:
            error = f"Password must be at least {MIN_PASSWORD_LEN} characters."
        if error:
            return render_template("register.html", error=error,
                                   username=username, display_name=display_name)
        accounts.create_user(username, password, display_name=display_name)
        storage.create_empty_doc(username)  # persist an empty doc immediately
        rec = accounts.get_user(username)
        login_user(User(username, role=rec["role"], display_name=rec["display_name"]))
        return redirect(url_for("index"))
    return render_template("register.html")


@app.route("/account")
@login_required
def account():
    return render_template("account.html")


@app.route("/account/delete", methods=["POST"])
@login_required
def account_delete():
    # Demo accounts have no registry entry / password — nothing to self-delete
    # (logout tears their doc down instead).
    if current_user.is_demo:
        abort(403)
    username = current_user.username
    # Don't let the last admin delete themselves and orphan the instance.
    if current_user.is_admin and accounts.count_admins() <= 1:
        return render_template(
            "account.html",
            error="You're the only admin — promote another admin before deleting this account.",
        )
    if not accounts.verify_password(username, request.form.get("password", "")):
        return render_template("account.html", error="Password incorrect.")
    accounts.delete_user(username)
    storage.delete_user_doc(username)
    logout_user()
    # The contextvar still names the just-deleted user; rendering goodbye.html
    # runs the palette context processor, which would otherwise re-read
    # storage for them. Point it away first.
    storage.set_current_user(storage.DEFAULT_USER)
    return render_template("goodbye.html")


MAX_DOC_BYTES = 5 * 1024 * 1024  # generous for a personal GTD doc; catches a runaway client


@app.route("/api/doc", methods=["GET"])
def api_get_doc():
    doc = storage.get_doc_for_api()
    return jsonify({
        "rev": doc.get("rev", 0),
        "doc": doc,
        "user": {
            "username": current_user.username,
            "display_name": current_user.display_name,
            "role": current_user.role,
            "is_demo": current_user.is_demo,
        },
    })


@app.route("/api/doc", methods=["PUT"])
def api_put_doc():
    # Checked before parsing the body — no reason to decode a runaway payload.
    if request.content_length and request.content_length > MAX_DOC_BYTES:
        return jsonify(error="too_large"), 413

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        abort(400)
    client_rev = payload.get("rev")
    doc = payload.get("doc")
    if not isinstance(client_rev, int) or not isinstance(doc, dict):
        abort(400)
    if doc.get("schema") != storage.SCHEMA_VERSION:
        abort(400, "unsupported schema version")
    tiddlers = doc.get("tiddlers")
    config = doc.get("config")
    if not isinstance(tiddlers, list) or not isinstance(config, dict):
        abort(400)

    # doc["username"] from the client is never read — the acting user is
    # always the session's, via storage's current-user contextvar. Same for
    # doc["rev"]: only the top-level `rev` field (compared server-side) matters.
    try:
        new_doc = storage.put_doc_for_api(client_rev, tiddlers, config)
    except storage.StaleWriteError as e:
        return jsonify(error="stale", server_rev=e.server_doc.get("rev", 0), doc=e.server_doc), 409

    return jsonify(rev=new_doc.get("rev", 0))


@app.route("/admin")
@login_required
@admin_required
def admin_home():
    return redirect(url_for("admin_users"))


@app.route("/admin/users")
@login_required
@admin_required
def admin_users():
    return render_template("admin.html", users=accounts.list_users())


@app.route("/admin/users/<username>/role", methods=["POST"])
@login_required
@admin_required
def admin_set_role(username):
    username = username.lower()
    if username == current_user.username:
        abort(400)  # use /account, not this page, to change your own role
    role = request.form.get("role")
    if role not in ("admin", "member"):
        abort(400)
    rec = accounts.get_user(username)
    if not rec:
        abort(404)
    if rec["role"] == "admin" and role != "admin" and accounts.count_admins() <= 1:
        return render_template(
            "admin.html", users=accounts.list_users(),
            error="Can't demote the only admin.",
        )
    accounts.set_role(username, role)
    return redirect(url_for("admin_users"))


@app.route("/admin/users/<username>/delete", methods=["POST"])
@login_required
@admin_required
def admin_delete_user(username):
    username = username.lower()
    if username == current_user.username:
        abort(400)  # use /account to delete your own account
    rec = accounts.get_user(username)
    if not rec:
        abort(404)
    accounts.delete_user(username)
    storage.delete_user_doc(username)
    return redirect(url_for("admin_users"))


DEMO_SEED_USER = "demo-seed"


@app.route("/demo")
def demo():
    """Start an ephemeral demo: sweep stale demos, then clone the demo-seed into
    a fresh throwaway account and log in. The account (and its data) is deleted on
    sign-out or by the idle-TTL sweep on a later /demo visit."""
    storage.sweep_demo()  # opportunistic cleanup (no external scheduler needed)
    if current_user.is_authenticated and not current_user.is_demo:
        return redirect(url_for("index"))  # a real user; don't hijack their session
    if not storage.doc_exists(DEMO_SEED_USER):
        abort(503, "The demo isn't set up yet.")
    username = storage.DEMO_PREFIX + secrets.token_hex(8)
    storage.clone_doc(DEMO_SEED_USER, username)
    login_user(User(username, role="demo", display_name="Demo user"))
    return redirect(url_for("index"))


@app.context_processor
def inject_palette():
    # base.html sets <html data-theme> from this, on every page — a
    # server-side render so there's no flash of the wrong palette on load.
    return {"palette": storage.load_config().get("palette", "green")}


@app.context_processor
def inject_boot_doc():
    # Inlines the user's whole document into the shell so static/js/store.js
    # can boot from it without a second request (see GET /api/doc, which
    # serves the same shape for a later reload/conflict-refresh). Escaping
    # "<" as the < JSON escape is required, not cosmetic: a tiddler body
    # containing a literal "</script>" would otherwise close this tag early
    # and truncate the page (see the boot-doc tests in tests/test_api.py).
    if not current_user.is_authenticated:
        return {}
    doc = storage.get_doc_for_api()
    payload = {
        "doc": doc,
        "user": {
            "username": current_user.username,
            "display_name": current_user.display_name,
            "role": current_user.role,
            "is_demo": current_user.is_demo,
        },
    }
    return {"boot_doc_json": json.dumps(payload).replace("<", "\\u003c")}


@app.route("/")
def index():
    # Home is the story river: an empty shell that fills itself from the
    # inlined boot doc and the URL hash, entirely client-side (see app.js).
    return render_template("river.html")


if __name__ == "__main__":
    app.run(debug=True, port=5000)
