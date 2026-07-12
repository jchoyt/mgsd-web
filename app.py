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
    return render_template("edit.html", t=t)


@app.route("/new")
def new_tiddler():
    # Quick-create links (e.g. "+ Action") pass ?type=Action to prefill
    # the right starting tags, so the person doesn't have to type them.
    prefill_type = request.args.get("type", "")
    prefill_tags = {
        "Action": "Action, Next",
        "Project": "Project, Active",
        "Tickler": "Tickler",
    }.get(prefill_type, "")
    return render_template("edit.html", t=None, prefill_tags=prefill_tags, prefill_type=prefill_type)


@app.route("/save", methods=["POST"])
def save():
    slug = request.form.get("slug") or None
    title = request.form.get("title", "").strip()
    body = request.form.get("body", "")
    tags_raw = request.form.get("tags", "")
    tags = [t.strip() for t in tags_raw.split(",") if t.strip()]
    due = request.form.get("due", "").strip()
    repeat = request.form.get("repeat", "").strip()

    if not title:
        abort(400, "Title is required")

    t = storage.save_tiddler(title=title, body=body, tags=tags, slug=slug, due=due, repeat=repeat)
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


@app.route("/gtd/cycle/<slug>", methods=["POST"])
def gtd_cycle(slug):
    """Inline one-click status control: advances an Action or Project to
    its next status tag (Next -> Waiting For -> Future -> Done -> ...)."""
    t = storage.load_tiddler(slug)
    if not t:
        abort(404)
    new_tags = gtd.cycle_status(t)
    if new_tags is not None:
        storage.save_tiddler(title=t.title, body=t.body, tags=new_tags, slug=t.slug, due=t.due, repeat=t.repeat)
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
        storage.save_tiddler(title=t.title, body=t.body, tags=t.tags, slug=t.slug, due=next_due, repeat=t.repeat)
    else:
        new_tags = t.tags if "Done" in t.tags else t.tags + ["Done"]
        storage.save_tiddler(title=t.title, body=t.body, tags=new_tags, slug=t.slug, due=t.due, repeat=t.repeat)

    return redirect(request.referrer or url_for("gtd_dashboard"))


if __name__ == "__main__":
    app.run(debug=True, port=5000)
