import hmac
import math
import os
import re
import sys
import json
import time
import secrets
import threading
from functools import wraps
from urllib.parse import urlsplit

from flask import Flask, render_template, request, redirect, url_for, abort, jsonify, session, g, make_response
from flask_login import (
    LoginManager, UserMixin, login_user, logout_user, login_required, current_user,
)
from werkzeug.middleware.proxy_fix import ProxyFix

import storage
import accounts

_DEV_SECRET_KEY = "dev-insecure-key-change-me"
MAX_DOC_BYTES = 5 * 1024 * 1024  # generous for a personal GTD doc; catches a runaway client
MAX_TIDDLER_COUNT = 10_000
_SAFE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,127}$")
VALID_PALETTES = {"green", "blue", "dark-gray", "orange", "purple", "red", "rose"}
ALLOWED_CONFIG_KEYS = {"palette"}


def _is_prod() -> bool:
    return os.environ.get("MGSD_ENV", "").lower() == "prod" or "gunicorn" in sys.modules


def validate_secret_key(app_obj=None) -> None:
    """Fail closed if the app is running in production without a strong FLASK_SECRET_KEY."""
    target = app_obj or app
    if target.debug or target.testing:
        return
    key = target.secret_key
    if not isinstance(key, str) or not key or key == _DEV_SECRET_KEY or len(key) < 32:
        raise RuntimeError(
            "FLASK_SECRET_KEY must be set to a random string of at least 32 characters in production."
        )


app = Flask(__name__)
# Sessions need a secret key; supply a real one via the environment in any
# deployment (a fixed dev fallback keeps local debug/test runs frictionless,
# while validate_secret_key fails closed in production).
app.secret_key = os.environ.get("FLASK_SECRET_KEY") or _DEV_SECRET_KEY
app.config["MAX_CONTENT_LENGTH"] = MAX_DOC_BYTES
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = _is_prod()
app.config["CSRF_ENABLED"] = True
app.config["RATE_LIMIT_ENABLED"] = True

# Trust one reverse-proxy hop (Caddy) for X-Forwarded-* only in production or
# when explicitly enabled, so direct non-proxy exposure cannot spoof X-Forwarded-For.
if _is_prod() or os.environ.get("MGSD_TRUST_PROXY") == "1":
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

if _is_prod():
    validate_secret_key(app)

login_manager = LoginManager(app)
login_manager.login_view = "login"

# Endpoints reachable without a login. Everything else is gated in before_request.
PUBLIC_ENDPOINTS = {"login", "register", "demo", "static"}

# --- sliding-window rate limiter (process-local; matches single-worker gunicorn) ---
_RATE_LIMIT_MAX_KEYS = 4096
_RATE_LIMIT_MAX_KEY_LEN = 128
MAX_USERNAME_LEN = 64

_rate_lock = threading.Lock()
# (bucket, key) -> (expires_at, hit_timestamps); insertion order is LRU order.
_rate_hits: dict[tuple[str, str], tuple[float, list[float]]] = {}


def reset_rate_limits() -> None:
    with _rate_lock:
        _rate_hits.clear()


def _client_ip() -> str:
    return request.remote_addr or "unknown"


def _prune_rate_hits(now: float, max_keys: int) -> None:
    """Drop expired entries first; if still at capacity, evict LRU entries."""
    expired = [k for k, (exp, _) in _rate_hits.items() if exp <= now]
    for k in expired:
        del _rate_hits[k]
    while len(_rate_hits) >= max_keys:
        del _rate_hits[next(iter(_rate_hits))]


def _check_rate_limit(bucket: str, key: str, limit: int, window_seconds: int) -> int:
    """Record a hit and return 0 if allowed, else Retry-After in whole seconds."""
    if not app.config.get("RATE_LIMIT_ENABLED", True):
        return 0
    now = time.monotonic()
    cutoff = now - window_seconds
    k = (bucket, key[:_RATE_LIMIT_MAX_KEY_LEN])
    max_keys = max(1, int(app.config.get("RATE_LIMIT_MAX_KEYS", _RATE_LIMIT_MAX_KEYS)))
    with _rate_lock:
        entry = _rate_hits.pop(k, None)
        hits = [t for t in (entry[1] if entry else ()) if t > cutoff]
        if len(hits) >= limit:
            _rate_hits[k] = (hits[-1] + window_seconds, hits)
            return max(1, math.ceil(window_seconds - (now - hits[0])))
        if len(_rate_hits) >= max_keys:
            _prune_rate_hits(now, max_keys)
        hits.append(now)
        _rate_hits[k] = (now + window_seconds, hits)
        return 0


def _rate_limited_response(retry_after: int):
    resp = make_response(f"Too many requests. Try again in {retry_after} seconds.", 429)
    resp.headers["Retry-After"] = str(retry_after)
    return resp


def get_csrf_token() -> str:
    tok = session.get("_csrf_token")
    if not tok:
        tok = secrets.token_hex(32)
        session["_csrf_token"] = tok
    return tok


def _verify_csrf() -> None:
    if not app.config.get("CSRF_ENABLED", True) or app.config.get("LOGIN_DISABLED"):
        return
    if request.method not in ("POST", "PUT", "DELETE", "PATCH"):
        return
    expected = session.get("_csrf_token", "")
    if request.path.startswith("/api/"):
        provided = request.headers.get("X-CSRF-Token", "")
    else:
        if request.method != "POST":
            return
        provided = request.form.get("csrf_token", "")
    if not expected or not provided or not hmac.compare_digest(expected, provided):
        abort(400, "Invalid or missing CSRF token.")


class User(UserMixin):
    """A logged-in identity. `role` is 'admin' | 'member' | 'demo'. Demo users
    are ephemeral (prefix-named, no registry entry — see the /demo route)."""

    def __init__(self, username, role="member", display_name="", session_token=""):
        self.username = username
        self.session_token = session_token
        self.id = f"{username}:{session_token}" if session_token else username
        self.role = role
        self.display_name = display_name or username

    @property
    def is_demo(self):
        return self.username.startswith(storage.DEMO_PREFIX)

    @property
    def is_admin(self):
        return self.role == "admin"


@login_manager.user_loader
def load_user(user_id):
    username, sep, token = (user_id or "").partition(":")
    if not sep and username.startswith(storage.DEMO_PREFIX) and username != storage.DEMO_SEED_USER:
        # A demo session is valid only while its throwaway doc still exists; once
        # swept (idle-TTL) the login silently lapses.
        if storage.doc_exists(username):
            return User(username, role="demo", display_name="Demo user")
        return None
    rec = accounts.get_user(username)
    if not rec:
        return None
    expected = rec.get("session_token", "")
    if expected and not hmac.compare_digest(token, expected):
        return None
    if not expected and sep:
        return None
    return User(username, role=rec["role"], display_name=rec["display_name"], session_token=expected)


@app.before_request
def _select_user_and_gate():
    validate_secret_key(app)
    g.csp_nonce = secrets.token_urlsafe(16)

    # Thread the acting user into storage for this request, then enforce login.
    if current_user.is_authenticated:
        storage.set_current_user(current_user.username)
        if current_user.is_demo:
            # Demo autosave (static/app.js) only touches disk when there's
            # something to save; a demo that's just reading for a while
            # would otherwise look idle to sweep_demo and get swept
            # mid-session. Decouple liveness from writes, throttled so rapid
            # bursts don't dirty filesystem metadata on every request.
            storage.touch_doc(current_user.username, min_interval=60.0)
    else:
        storage.set_current_user(storage.DEFAULT_USER)

    if app.config.get("LOGIN_DISABLED"):  # tests operate as the default user
        return
    if request.path == "/demo" and request.method != "POST":
        abort(405)
    if request.endpoint in PUBLIC_ENDPOINTS or current_user.is_authenticated:
        _verify_csrf()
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
def _add_security_headers(resp):
    nonce = getattr(g, "csp_nonce", "")
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    resp.headers.setdefault(
        "Content-Security-Policy",
        (
            "default-src 'self'; "
            f"script-src 'self' 'nonce-{nonce}'; "
            "style-src 'self' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data: https:; "
            "connect-src 'self'; "
            "frame-ancestors 'none'; "
            "base-uri 'self'; "
            "form-action 'self'"
        ),
    )
    return resp


@app.errorhandler(413)
def _handle_too_large(_err):
    if request.path.startswith("/api/"):
        return jsonify(error="too_large"), 413
    return "Request payload too large.", 413


def _safe_next(target, fallback):
    """Only honor a relative same-site next target (guards against open redirect)."""
    if not target or not isinstance(target, str):
        return fallback
    if "\\" in target or any(ord(c) < 32 or ord(c) == 127 for c in target):
        return fallback
    parsed = urlsplit(target)
    if parsed.scheme or parsed.netloc or not target.startswith("/") or target.startswith("//"):
        return fallback
    return target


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
        ip = _client_ip()
        retry = _check_rate_limit("login_ip", ip, limit=10, window_seconds=60)
        if retry:
            return _rate_limited_response(retry)
        if len(username) > MAX_USERNAME_LEN:
            return render_template("login.html", error="Invalid username or password.", username="")
        retry = _check_rate_limit("login_user", f"{ip}:{username}", limit=10, window_seconds=300)
        if retry:
            return _rate_limited_response(retry)
        password = request.form.get("password", "")
        if accounts.verify_password(username, password):
            rec = accounts.get_user(username)
            session.clear()
            login_user(User(
                username, role=rec["role"], display_name=rec["display_name"],
                session_token=rec.get("session_token", ""),
            ))
            return redirect(_safe_next(request.args.get("next"), url_for("index")))
        return render_template("login.html", error="Invalid username or password.", username=username)
    return render_template("login.html")


@app.route("/logout", methods=["POST"])
def logout():
    # Demo teardown: drop the throwaway doc on the way out (the sweep is a backstop).
    if current_user.is_authenticated and current_user.is_demo:
        storage.delete_user_doc(current_user.username)
    logout_user()
    session.clear()
    return redirect(url_for("login"))


MIN_PASSWORD_LEN = 8


@app.route("/register", methods=["GET", "POST"])
def register():
    if current_user.is_authenticated:
        return redirect(url_for("index"))
    if request.method == "POST":
        retry = _check_rate_limit("register_ip", _client_ip(), limit=5, window_seconds=3600)
        if retry:
            return _rate_limited_response(retry)
        username = request.form.get("username", "").strip().lower()
        password = request.form.get("password", "")
        raw_display_name = request.form.get("display_name", "").strip()
        display_name = accounts.sanitize_display_name(raw_display_name)
        error = accounts.validate_username(username)
        if not error and len(raw_display_name) > accounts.MAX_DISPLAY_NAME_LEN:
            error = f"Display name must be at most {accounts.MAX_DISPLAY_NAME_LEN} characters."
        if not error and len(password) < MIN_PASSWORD_LEN:
            error = f"Password must be at least {MIN_PASSWORD_LEN} characters."
        if not error and len(password) > accounts.MAX_PASSWORD_LEN:
            error = f"Password must be at most {accounts.MAX_PASSWORD_LEN} characters."
        if error:
            return render_template("register.html", error=error,
                                   username=username[:MAX_USERNAME_LEN],
                                   display_name=display_name)
        accounts.create_user(username, password, display_name=display_name)
        storage.create_empty_doc(username)  # persist an empty doc immediately
        rec = accounts.get_user(username)
        session.clear()
        login_user(User(
            username, role=rec["role"], display_name=rec["display_name"],
            session_token=rec.get("session_token", ""),
        ))
        return redirect(url_for("index"))
    return render_template("register.html")


@app.route("/account")
@login_required
def account():
    return render_template("account.html")


@app.route("/account/password", methods=["POST"])
@login_required
def account_password():
    if current_user.is_demo:
        abort(403)
    username = current_user.username
    retry = _check_rate_limit("account_pw", f"{_client_ip()}:{username}", limit=10, window_seconds=300)
    if retry:
        return _rate_limited_response(retry)
    current_pw = request.form.get("current_password", "")
    new_pw = request.form.get("new_password", "")
    confirm_pw = request.form.get("confirm_password", "")
    if not accounts.verify_password(username, current_pw):
        return render_template("account.html", pw_error="Current password is incorrect.")
    if len(new_pw) < MIN_PASSWORD_LEN:
        return render_template(
            "account.html",
            pw_error=f"New password must be at least {MIN_PASSWORD_LEN} characters.",
        )
    if len(new_pw) > accounts.MAX_PASSWORD_LEN:
        return render_template(
            "account.html",
            pw_error=f"New password must be at most {accounts.MAX_PASSWORD_LEN} characters.",
        )
    if new_pw != confirm_pw:
        return render_template("account.html", pw_error="New passwords do not match.")
    accounts.set_password(username, new_pw)
    rec = accounts.get_user(username)
    session.clear()
    login_user(User(
        username, role=rec["role"], display_name=rec["display_name"],
        session_token=rec.get("session_token", ""),
    ))
    return render_template("account.html", pw_success="Password updated.")


@app.route("/account/delete", methods=["POST"])
@login_required
def account_delete():
    # Demo accounts have no registry entry / password — nothing to self-delete
    # (logout tears their doc down instead).
    if current_user.is_demo:
        abort(403)
    username = current_user.username
    retry = _check_rate_limit("account_del", f"{_client_ip()}:{username}", limit=10, window_seconds=300)
    if retry:
        return _rate_limited_response(retry)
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


def _validate_api_tiddlers_and_config(tiddlers, config) -> None:
    if len(tiddlers) > MAX_TIDDLER_COUNT:
        abort(400, "too many tiddlers")
    for td in tiddlers:
        if not isinstance(td, dict):
            abort(400, "each tiddler must be an object")
        slug = td.get("slug")
        if slug is not None and (not isinstance(slug, str) or not _SAFE_SLUG_RE.match(slug)):
            abort(400, "invalid tiddler slug")
        tags = td.get("tags")
        if tags is not None:
            if not isinstance(tags, list) or not all(isinstance(tag, str) for tag in tags):
                abort(400, "tiddler tags must be a list of strings")
    unknown_keys = set(config.keys()) - ALLOWED_CONFIG_KEYS
    if unknown_keys:
        abort(400, "unknown config key")
    if "palette" in config:
        if not isinstance(config["palette"], str) or config["palette"] not in VALID_PALETTES:
            abort(400, "invalid palette")


@app.route("/api/doc", methods=["PUT"])
def api_put_doc():
    # MAX_CONTENT_LENGTH enforces the body limit at the WSGI stream level (including chunked).
    if request.content_length and request.content_length > MAX_DOC_BYTES:
        return jsonify(error="too_large"), 413

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        abort(400)
    client_rev = payload.get("rev")
    doc = payload.get("doc")
    if not isinstance(client_rev, int) or isinstance(client_rev, bool) or not isinstance(doc, dict):
        abort(400)
    if doc.get("schema") != storage.SCHEMA_VERSION:
        abort(400, "unsupported schema version")
    tiddlers = doc.get("tiddlers")
    config = doc.get("config")
    if not isinstance(tiddlers, list) or not isinstance(config, dict):
        abort(400)
    _validate_api_tiddlers_and_config(tiddlers, config)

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


@app.route("/demo", methods=["POST"])
def demo():
    """Start an ephemeral demo: sweep stale demos, then clone the demo-seed into
    a fresh throwaway account and log in. The account (and its data) is deleted on
    sign-out or by the idle-TTL sweep on a later /demo visit."""
    retry = _check_rate_limit("demo_ip", _client_ip(), limit=10, window_seconds=3600)
    if retry:
        return _rate_limited_response(retry)
    storage.sweep_demo()  # opportunistic cleanup (no external scheduler needed)
    if current_user.is_authenticated and not current_user.is_demo:
        return redirect(url_for("index"))  # a real user; don't hijack their session
    if not storage.doc_exists(DEMO_SEED_USER):
        abort(503, "The demo isn't set up yet.")
    username = storage.DEMO_PREFIX + secrets.token_hex(8)
    storage.clone_doc(DEMO_SEED_USER, username)
    session.clear()
    login_user(User(username, role="demo", display_name="Demo user"))
    return redirect(url_for("index"))


def _get_request_doc() -> dict:
    """Load the current user's document at most once per request (cached on
    flask.g, keyed by username so mid-request user switches stay accurate)."""
    user = storage.current_user()
    if getattr(g, "_request_doc_user", None) != user or not hasattr(g, "_request_doc"):
        g._request_doc = storage.get_doc_for_api(user)
        g._request_doc_user = user
    return g._request_doc


def _build_boot_doc_json() -> str:
    # Inlines the user's whole document into the shell so static/js/store.js
    # can boot from it without a second request (see GET /api/doc, which
    # serves the same shape for a later reload/conflict-refresh). Escaping
    # "<" as the \u003c JSON escape is required, not cosmetic: a tiddler body
    # containing a literal "</script>" would otherwise close this tag early
    # and truncate the page (see the boot-doc tests in tests/test_api.py).
    if not current_user.is_authenticated:
        return ""
    doc = _get_request_doc()
    payload = {
        "doc": doc,
        "user": {
            "username": current_user.username,
            "display_name": current_user.display_name,
            "role": current_user.role,
            "is_demo": current_user.is_demo,
        },
    }
    return json.dumps(payload, separators=(",", ":")).replace("<", "\\u003c")


@app.context_processor
def inject_security_context():
    return {
        "csrf_token": get_csrf_token,
        "csp_nonce": getattr(g, "csp_nonce", ""),
    }


@app.context_processor
def inject_palette():
    # base.html sets <html data-theme> from this, on every page — a
    # server-side render so there's no flash of the wrong palette on load.
    # Skip disk reads when logged out (e.g. /login, /register, goodbye.html).
    if not current_user.is_authenticated and not app.config.get("LOGIN_DISABLED"):
        return {"palette": "green"}
    return {"palette": _get_request_doc().get("config", {}).get("palette", "green")}


@app.route("/")
def index():
    # Home is the story river: an empty shell that fills itself from the
    # inlined boot doc and the URL hash, entirely client-side (see app.js).
    return render_template("river.html", boot_doc_json=_build_boot_doc_json())


if __name__ == "__main__":
    app.run(debug=True, port=5000)
