import os
import json
import secrets
from functools import wraps

from flask import Flask, render_template, request, redirect, url_for, abort, Response, jsonify
from flask_login import (
    LoginManager, UserMixin, login_user, logout_user, login_required, current_user,
)

import storage
import accounts
import wikitext
import gtd

app = Flask(__name__)
# Sessions need a secret key; supply a real one via the environment in any
# deployment (a fixed dev fallback keeps local runs frictionless).
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "dev-insecure-key-change-me")
app.jinja_env.globals["gtd"] = gtd  # lets templates call gtd.action_status(t) etc. directly
app.jinja_env.globals["slug_for"] = storage.slug_for_title  # title → tiddler slug (e.g. [P] project links)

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


@app.after_request
def _demo_autosave(response):
    # The demo bypasses the explicit-save model: it has no Save button, so persist
    # its in-memory changes on every request (keeps the doc's mtime = activity,
    # which the idle-TTL sweep relies on). No-op when nothing is dirty.
    if current_user.is_authenticated and current_user.is_demo:
        storage.flush()
    return response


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


def write_disabled(view):
    """Locks a legacy mutation route now that the client store is the sole
    writer (see CLAUDE.md's SPA section) — static/js/actions.js mutates the
    store directly and never calls these anymore; a route wearing this
    decorator is only still reachable by a direct POST to its URL (e.g. a
    legacy server-rendered form on a page loaded outside the river). Returns
    a clear signal rather than silently accepting a write nothing will ever
    read back (GET /api/doc, the client's boot source, doesn't consult it).
    Deleted along with the routes themselves in the next commit."""
    @wraps(view)
    def wrapped(*args, **kwargs):
        return jsonify(error="read_only", message="This endpoint no longer accepts writes — the app saves through PUT /api/doc now."), 409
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


@app.route("/account/export")
@login_required
def account_export():
    # Let a user download their own data. It's just their content document —
    # tiddlers + settings, nothing else (password hashes live in
    # accounts/users.json, not here) — so there's nothing sensitive to guard.
    # Served from the live in-memory copy so it captures unsaved edits too.
    doc = storage.export_doc()
    payload = json.dumps(doc, indent=2, ensure_ascii=False)
    filename = f"{doc.get('username') or storage.current_user()}-mgsd.json"
    return Response(
        payload,
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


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
    # runs the sidebar/palette context processors, which would otherwise re-read
    # storage and recreate an empty in-memory doc for them. Point it away first.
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


# Color palettes selectable in Settings; the first is the default. Each slug maps
# to a [data-theme="slug"] block in style.css.
PALETTES = [
    ("green", "Green"),
    ("blue", "Blue"),
    ("dark-gray", "Dark gray"),
    ("orange", "Orange"),
    ("purple", "Purple"),
]


@app.context_processor
def inject_sidebar_tags():
    # The sidebar's tag cloud appears on every page, so make it globally
    # available to templates instead of passing it from each route.
    return {"tags": storage.all_tags()}


@app.context_processor
def inject_palette():
    # base.html sets <html data-theme> from this, on every page.
    return {"palette": storage.load_config().get("palette", "green")}


@app.context_processor
def inject_dirty():
    # The sidebar "Save" button and the beforeunload guard read this to know
    # whether the in-memory working copy has changes not yet written to disk.
    return {"is_dirty": storage.is_dirty()}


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


def _edit_form_context(tag_list, t=None):
    """Shared render context for the new/edit tiddler form. Splits a tag list
    into the pieces the form owns separately: context checkboxes, the project
    dropdown's selection, and the freeform tags box (everything else). Any
    project tags beyond the one the dropdown selects stay in the freeform box
    so multi-project items round-trip instead of silently losing tags."""
    known_contexts = sorted(gtd.context_names())
    known_projects = sorted(gtd.project_names())
    known_actions = sorted(gtd.action_names())
    selected_project = next((tag for tag in tag_list if tag in known_projects), "")
    other_tags = [tag for tag in tag_list if tag not in known_contexts and tag != selected_project]
    return {
        "t": t,
        "prefill_tags": ", ".join(other_tags),
        "checked_contexts": [tag for tag in tag_list if tag in known_contexts],
        "known_contexts": known_contexts,
        "known_projects": known_projects,
        "known_actions": known_actions,
        "selected_project": selected_project,
        "selected_parent": t.parent if t else "",
        "selected_depends": t.depends_on if t else "",
        "is_tickler": "Tickler" in tag_list,
        "is_action": "Action" in tag_list,
        "is_project": "Project" in tag_list,
    }


@app.route("/")
def index():
    # Home is the story river; it fills itself from the URL hash client-side. Its
    # empty state (first load / all cards closed) is the home working view: due
    # ticklers + Next/Waiting actions on the left, Future on the right, each list
    # grouped by project.
    return render_template(
        "river.html",
        ticklers_due=gtd.ticklers_due(),
        next_grouped=gtd.group_actions_by_project(gtd.actions(status="Next", exclude_status="Done")),
        waiting_grouped=gtd.group_actions_by_project(gtd.actions(status="Waiting For", exclude_status="Done")),
        future_grouped=gtd.group_actions_by_project(gtd.actions(status="Future", exclude_status="Done")),
    )


@app.route("/all")
def all_tiddlers():
    tiddlers = sorted(storage.list_tiddlers(), key=lambda t: t.modified, reverse=True)
    return render_template("index.html", tiddlers=tiddlers, tags=storage.all_tags())


def _view_context(t):
    """Shared render context for a tiddler's rich view — the full page and the
    river-card fragment render the same thing."""
    ctx = _edit_form_context(t.tags, t=t)
    ctx["html"] = wikitext.render(t.body)
    _, backlinks = wikitext.build_link_index()
    ctx["backlinks"] = [(title, storage.slugify(title)) for title in sorted(backlinks.get(t.title, set()))]
    if gtd.is_project(t):
        grouped = gtd.group_actions_by_status(gtd.actions_for_project(t.title))
        ctx["project_actions"] = grouped
        ctx["project_action_total"] = sum(len(v) for v in grouped.values())
    else:
        ctx["project_actions"] = None
        ctx["project_action_total"] = 0
    return ctx


@app.route("/tiddler/<slug>")
def view_tiddler(slug):
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    return render_template("view.html", **_view_context(t))


@app.route("/tiddler/<slug>/card")
def tiddler_card(slug):
    """The rich view as a bare fragment (no shell), for the story river."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    return render_template("_tiddler_card.html", **_view_context(t))


@app.route("/tiddler/<slug>/edit")
def edit_tiddler(slug):
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    return render_template("edit.html", **_edit_form_context(t.tags, t=t))


@app.route("/tiddler/<slug>/edit-card")
def tiddler_edit_card(slug):
    """The vanilla editor as a bare fragment, for inline editing in the river."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    return render_template("_edit_card.html", **_edit_form_context(t.tags, t=t))


def _new_tiddler_context():
    # Quick-create links (e.g. "+ Action") pass ?type=Action to prefill the
    # right starting tags. Dashboard panel "+" links pass ?tags=... directly
    # so a new item can start in a specific status (e.g. "Action,Waiting For").
    prefill_type = request.args.get("type", "")
    tags_param = request.args.get("tags", "")
    if tags_param:
        tag_list = [tag.strip() for tag in tags_param.split(",") if tag.strip()]
    else:
        tag_list = {
            "Action": ["Action", "Next"],
            "Project": ["Project", "Active"],
            "Tickler": ["Tickler"],
        }.get(prefill_type, [])
    return _edit_form_context(tag_list, t=None)


@app.route("/new")
def new_tiddler():
    return render_template("edit.html", **_new_tiddler_context())


@app.route("/new/card")
def new_tiddler_card():
    """The vanilla editor for a brand-new tiddler as a bare fragment, so the
    story river can open the new-tiddler form as a card instead of navigating."""
    return render_template("_edit_card.html", **_new_tiddler_context())


@app.route("/save", methods=["POST"])
@write_disabled
def save():
    slug = request.form.get("slug") or None
    title = request.form.get("title", "").strip()
    body = request.form.get("body", "")
    tags_raw = request.form.get("tags", "")
    tags = [t.strip() for t in tags_raw.split(",") if t.strip()]
    for ctx in request.form.getlist("context"):
        if ctx not in tags:
            tags.append(ctx)
    project = request.form.get("project", "").strip()
    if project and project not in tags:
        tags.append(project)
    parent = request.form.get("parent", "").strip()
    depends_on = request.form.get("depends_on", "").strip()
    due = request.form.get("due", "").strip()
    repeat = request.form.get("repeat", "").strip()
    starred = bool(request.form.get("starred"))  # hidden field carries it through a raw edit

    if not title:
        abort(400, "Title is required")

    existing = storage.load_tiddler(slug) if slug else None

    # Assigning a new dependency drops the action to Future as a one-time
    # convenience — deliberately not enforced afterward, so the user can move
    # it back to Next whenever they like even if the antecedent isn't done.
    newly_dependent = depends_on and depends_on != (existing.depends_on if existing else "")
    if newly_dependent and "Action" in tags:
        tags = [tag for tag in tags if tag not in gtd.ACTION_STATUSES] + ["Future"]

    completed = gtd.completed_date(existing.tags if existing else [], tags, existing.completed if existing else "")

    t = storage.save_tiddler(title=title, body=body, tags=tags, slug=slug, due=due, repeat=repeat,
                             completed=completed, parent=parent, depends_on=depends_on, starred=starred)
    return redirect(url_for("view_tiddler", slug=t.slug))


@app.route("/tiddler/<slug>/fields", methods=["POST"])
@write_disabled
def save_gtd_fields(slug):
    """Persist the GTD metadata edited on a tiddler's view page (contexts,
    project, parent, dependency, due/repeat). Uses update_tiddler so title and
    body are never sent through the form and can't be mangled."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    changes = {}

    # Contexts and project are tag-backed: rebuild the tag list from the widgets,
    # keeping every tag that isn't a context or project name.
    if gtd.is_action(t) or gtd.is_tickler(t):
        known_contexts = gtd.context_names()
        known_projects = gtd.project_names()
        tags = [tag for tag in t.tags if tag not in known_contexts and tag not in known_projects]
        for c in request.form.getlist("context"):
            if c not in tags:
                tags.append(c)
        project = request.form.get("project", "").strip()
        if project and project not in tags:
            tags.append(project)

        if gtd.is_action(t):
            depends_on = request.form.get("depends_on", "").strip()
            # a newly-set dependency bumps the action to Future (not enforced after)
            if depends_on and depends_on != t.depends_on:
                tags = [x for x in tags if x not in gtd.ACTION_STATUSES] + ["Future"]
            changes["depends_on"] = depends_on
        if gtd.is_tickler(t):
            changes["due"] = request.form.get("due", "").strip()
            changes["repeat"] = request.form.get("repeat", "").strip()

        changes["tags"] = tags
        changes["completed"] = gtd.completed_date(t.tags, tags, t.completed)

    if gtd.is_project(t):
        changes["parent"] = request.form.get("parent", "").strip()

    storage.update_tiddler(t, **changes)
    return redirect(url_for("view_tiddler", slug=t.slug))


@app.route("/tiddler/<slug>/star", methods=["POST"])
@write_disabled
def toggle_star(slug):
    """Flip the Starred flag on an Action/Project/Tickler (metadata-only)."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    storage.update_tiddler(t, starred=not t.starred)
    return redirect(request.referrer or url_for("view_tiddler", slug=t.slug))


@app.route("/tiddler/<slug>/convert", methods=["POST"])
@write_disabled
def convert_tiddler_type(slug):
    """Switch an Action/Project/Tickler to one of the other two types."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    changes = gtd.convert_type(t, request.form.get("type", ""))
    if changes is None:
        abort(400, "Unknown type")
    storage.update_tiddler(t, **changes)
    return redirect(url_for("view_tiddler", slug=t.slug))


@app.route("/tiddler/<slug>/delete", methods=["POST"])
@write_disabled
def delete(slug):
    storage.delete_tiddler(slug)
    return redirect(url_for("index"))


@app.route("/tag/<tag>")
def by_tag(tag):
    tiddlers = [t for t in storage.list_tiddlers() if tag in t.tags]
    return render_template("index.html", tiddlers=tiddlers, tags=storage.all_tags(), active_tag=tag)


@app.route("/search")
def search():
    q = request.args.get("q", "").strip().lower()
    results = []
    if q:
        for t in storage.list_tiddlers():
            if q in t.title.lower() or q in t.body.lower():
                results.append(t)
    return render_template("index.html", tiddlers=results, tags=storage.all_tags(), search_query=q)


@app.route("/gtd")
def gtd_dashboard():
    next_actions = gtd.actions(status="Next", exclude_status="Done")
    waiting_actions = gtd.actions(status="Waiting For", exclude_status="Done")
    active_projects = gtd.projects(status="Active", exclude_status="Complete")
    ticklers_due = gtd.ticklers_due()
    return render_template(
        "gtd_dashboard.html",
        next_actions=next_actions,
        waiting_actions=waiting_actions,
        active_projects=active_projects,
        ticklers_due=ticklers_due,
    )


@app.route("/gtd/actions")
def gtd_actions():
    # Deliberately Next-only: this page is the "next actions" list. Other
    # statuses (Waiting For / Future / Done) are surfaced elsewhere.
    items = gtd.actions(status="Next")
    grouped = gtd.group_actions_by_context(items)
    return render_template("gtd_actions.html", grouped=grouped, total=len(items))


@app.route("/gtd/projects")
def gtd_projects():
    # A two-column dashboard, not a single switchable list: active on the left;
    # someday/maybe then complete on the right.
    return render_template(
        "gtd_projects.html",
        active=gtd.projects(status="Active"),
        someday=gtd.projects(status="Someday/Maybe"),
        complete=gtd.projects(status="Complete"),
    )


@app.route("/gtd/ticklers")
def gtd_ticklers():
    due = gtd.ticklers_due()
    upcoming = gtd.ticklers_upcoming()
    return render_template("gtd_ticklers.html", due=due, upcoming=upcoming)


@app.route("/gtd/status/<slug>", methods=["POST"])
@write_disabled
def gtd_set_status(slug):
    """Direct status-set for the N/W/F/A/S buttons and Done checkbox on
    action and project rows."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    new_status = request.form.get("status", "")
    new_tags = gtd.set_status(t, new_status)
    if new_tags is not None:
        completed = gtd.completed_date(t.tags, new_tags, t.completed)
        storage.update_tiddler(t, tags=new_tags, completed=completed)
    return redirect(request.referrer or url_for("gtd_dashboard"))


@app.route("/gtd/tickler/<slug>/complete", methods=["POST"])
@write_disabled
def gtd_tickler_complete(slug):
    """Repeating ticklers roll forward to their next due date; one-off
    ('Once') ticklers get tagged Done like any other completed item."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)

    next_due = gtd.advance_due_date(t.due, t.repeat)
    if next_due:
        storage.update_tiddler(t, due=next_due)
    else:
        new_tags = t.tags if "Done" in t.tags else t.tags + ["Done"]
        completed = gtd.completed_date(t.tags, new_tags, t.completed)
        storage.update_tiddler(t, tags=new_tags, completed=completed)

    return redirect(request.referrer or url_for("gtd_dashboard"))


@app.route("/gtd/quickadd", methods=["POST"])
@write_disabled
def gtd_quickadd():
    """Create an item from just a title plus a fixed set of tags (the panel's
    status), for the inline capture box at the top of each dashboard list."""
    title = request.form.get("title", "").strip()
    tags_raw = request.form.get("tags", "")
    tags = [tag.strip() for tag in tags_raw.split(",") if tag.strip()]
    if title:
        storage.save_tiddler(title=title, body="", tags=tags)
    return redirect(request.referrer or url_for("gtd_dashboard"))


@app.route("/cleanup")
def cleanup():
    grouped = gtd.group_old_completed(gtd.old_completed())
    return render_template("cleanup.html", grouped=grouped, days=gtd.CLEANUP_DAYS)


@app.route("/cleanup/delete/<type_name>", methods=["POST"])
@write_disabled
def cleanup_delete(type_name):
    if gtd.delete_old_completed(type_name) < 0:
        abort(404)
    return redirect(url_for("cleanup"))


@app.route("/save-all", methods=["POST"])
@write_disabled
def save_all():
    """Formerly flushed the in-memory working copy to disk for the sidebar
    Save button. Locked like the other legacy mutation routes (write_disabled
    short-circuits before this body ever runs) — leaving it reachable would
    be a real data-loss hazard, not just a dead end: nothing updates
    in-memory storage anymore, so its flush() would overwrite whatever the
    client's last PUT /api/doc correctly saved with permanently stale data."""
    storage.flush()
    if request.headers.get("X-Requested-With") == "fetch":
        return ("", 204)  # ajax path: app.js clears the dirty flag itself
    return redirect(request.referrer or url_for("index"))


@app.route("/settings", methods=["GET", "POST"])
def settings():
    if request.method == "POST":
        # Locked like the other legacy mutation routes (see write_disabled) —
        # can't share that decorator since this view also serves GET, which
        # stays open (the full-page settings fallback still needs to render).
        return jsonify(error="read_only", message="This endpoint no longer accepts writes — the app saves through PUT /api/doc now."), 409
    current = storage.load_config().get("palette", "green")
    return render_template("settings.html", palettes=PALETTES, current=current)


if __name__ == "__main__":
    app.run(debug=True, port=5000)
