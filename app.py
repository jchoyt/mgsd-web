from flask import Flask, render_template, request, redirect, url_for, abort

import storage
import wikitext
import gtd

app = Flask(__name__)
app.jinja_env.globals["gtd"] = gtd  # lets templates call gtd.action_status(t) etc. directly


@app.context_processor
def inject_sidebar_tags():
    # The sidebar's tag cloud appears on every page, so make it globally
    # available to templates instead of passing it from each route.
    return {"tags": storage.all_tags()}


@app.route("/")
def index():
    tiddlers = sorted(storage.list_tiddlers(), key=lambda t: t.modified, reverse=True)
    tags = storage.all_tags()
    return render_template("index.html", tiddlers=tiddlers, tags=tags)


@app.route("/tiddler/<slug>")
def view_tiddler(slug):
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    html = wikitext.render(t.body)
    _, backlinks = wikitext.build_link_index()
    incoming = [(title, storage.slugify(title)) for title in sorted(backlinks.get(t.title, set()))]
    return render_template("view.html", t=t, html=html, backlinks=incoming)


@app.route("/tiddler/<slug>/edit")
def edit_tiddler(slug):
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    known_contexts = sorted(gtd.context_names())
    known_projects = sorted(gtd.project_names())
    other_tags = [tag for tag in t.tags if tag not in known_contexts and tag not in known_projects]
    selected_project = next((tag for tag in t.tags if tag in known_projects), "")
    return render_template(
        "edit.html", t=t, prefill_tags=", ".join(other_tags),
        checked_contexts=gtd.context_tags(t, set(known_contexts)),
        known_contexts=known_contexts, known_projects=known_projects, selected_project=selected_project,
        is_tickler=gtd.is_tickler(t), is_action=gtd.is_action(t),
    )


@app.route("/new")
def new_tiddler():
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

    known_contexts = sorted(gtd.context_names())
    known_projects = sorted(gtd.project_names())
    other_tags = [tag for tag in tag_list if tag not in known_contexts and tag not in known_projects]
    checked_contexts = [tag for tag in tag_list if tag in known_contexts]
    selected_project = next((tag for tag in tag_list if tag in known_projects), "")
    return render_template(
        "edit.html", t=None, prefill_tags=", ".join(other_tags), prefill_type=prefill_type,
        checked_contexts=checked_contexts, known_contexts=known_contexts,
        known_projects=known_projects, selected_project=selected_project,
        is_tickler="Tickler" in tag_list, is_action="Action" in tag_list,
    )


@app.route("/save", methods=["POST"])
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
    due = request.form.get("due", "").strip()
    repeat = request.form.get("repeat", "").strip()

    if not title:
        abort(400, "Title is required")

    existing = storage.load_tiddler(slug) if slug else None
    completed = gtd.completed_date(existing.tags if existing else [], tags, existing.completed if existing else "")

    t = storage.save_tiddler(title=title, body=body, tags=tags, slug=slug, due=due, repeat=repeat, completed=completed)
    return redirect(url_for("view_tiddler", slug=t.slug))


@app.route("/tiddler/<slug>/delete", methods=["POST"])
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
    status = request.args.get("status", "Next")
    exclude = "Done" if status != "Done" else None
    items = gtd.actions(status=status, exclude_status=exclude)
    grouped = gtd.group_actions_by_context(items)
    return render_template("gtd_actions.html", grouped=grouped, status=status, total=len(items))


@app.route("/gtd/projects")
def gtd_projects():
    status = request.args.get("status", "Active")
    exclude = "Complete" if status != "Complete" else None
    items = gtd.projects(status=status, exclude_status=exclude)
    return render_template("gtd_projects.html", items=items, status=status)


@app.route("/gtd/ticklers")
def gtd_ticklers():
    due = gtd.ticklers_due()
    upcoming = gtd.ticklers_upcoming()
    return render_template("gtd_ticklers.html", due=due, upcoming=upcoming)


@app.route("/gtd/status/<slug>", methods=["POST"])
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
        storage.save_tiddler(
            title=t.title, body=t.body, tags=new_tags, slug=t.slug,
            due=t.due, repeat=t.repeat, completed=completed,
        )
    return redirect(request.referrer or url_for("gtd_dashboard"))


@app.route("/gtd/tickler/<slug>/complete", methods=["POST"])
def gtd_tickler_complete(slug):
    """Repeating ticklers roll forward to their next due date; one-off
    ('Once') ticklers get tagged Done like any other completed item."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)

    next_due = gtd.advance_due_date(t.due, t.repeat)
    if next_due:
        storage.save_tiddler(
            title=t.title, body=t.body, tags=t.tags, slug=t.slug,
            due=next_due, repeat=t.repeat, completed=t.completed,
        )
    else:
        new_tags = t.tags if "Done" in t.tags else t.tags + ["Done"]
        completed = gtd.completed_date(t.tags, new_tags, t.completed)
        storage.save_tiddler(
            title=t.title, body=t.body, tags=new_tags, slug=t.slug,
            due=t.due, repeat=t.repeat, completed=completed,
        )

    return redirect(request.referrer or url_for("gtd_dashboard"))


@app.route("/cleanup")
def cleanup():
    days = 30
    grouped = gtd.group_old_completed(gtd.old_completed(days))
    return render_template("cleanup.html", grouped=grouped, days=days)


@app.route("/cleanup/delete/<type_name>", methods=["POST"])
def cleanup_delete(type_name):
    matcher = {"Action": gtd.is_action, "Project": gtd.is_project, "Tickler": gtd.is_tickler}.get(type_name)
    if not matcher:
        abort(404)
    for t in gtd.old_completed(30):
        if matcher(t):
            storage.delete_tiddler(t.slug)
    return redirect(url_for("cleanup"))


if __name__ == "__main__":
    app.run(debug=True, port=5000)
