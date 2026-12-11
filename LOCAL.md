# Running mGSD web Locally

A step-by-step guide for running **mGSD web** on your own machine for personal use or development. For deploying to a public Linux VM with HTTPS and backups, see [DEPLOY.md](DEPLOY.md).

---

## Prerequisites

- **Python 3.10+** (with `venv` and `pip`)
- A modern web browser (the UI is a client-side SPA with no JS build step)

---

## 1. First-time setup

From the project root (`mgsd-web/`):

```bash
python3 -m venv venv
venv/bin/pip install -r requirements.txt
```

### Initialize accounts and demo seed

Every route is login-gated, so run the one-time setup script to create your admin account, the demo seed (`content/demo-seed.json`), and an optional `claude-test` sandbox account:

```bash
venv/bin/python migrate_multiuser.py
```

The script will prompt you for:
1. **Owner username** (default: `jchoyt`) and password — created with the `admin` role. If a legacy `content/user.json` exists, it migrates it automatically.
2. **Demo seed** — builds `content/demo-seed.json` with sample GTD items (skipped if it already exists).
3. **`claude-test` password** — press Enter with no password to skip creating the sandbox account.

> **Tip:** You can also pass credentials via environment variables (`OWNER_USERNAME`, `OWNER_PASSWORD`, `CLAUDE_TEST_PASSWORD`) for non-interactive setup.

---

## 2. Start the local server

```bash
venv/bin/python app.py
```

Open **http://localhost:5000** in your browser.

- You'll be redirected to `/login`. Sign in with the owner account you just created, click **Create an account** to register a new member, or click **Try the demo** for an ephemeral sandbox session.
- Running `app.py` directly enables Flask debug mode with auto-reload and uses the built-in dev fallback `FLASK_SECRET_KEY` (no env var required locally).
- **Saving changes:** Regular accounts keep edits in the browser until you click **save** in the bottom-left sidebar (or sign out, which prompts/saves automatically). Demo accounts autosave on a 2-second debounce and are deleted on sign-out.

### Where your local data lives

All persisted state is stored as JSON files under `content/` (gitignored):
- `content/users.json` — registered accounts and hashed passwords
- `content/<username>.json` — each user's tiddlers and settings (e.g., `content/jchoyt.json`)
- `content/demo-seed.json` — read-only template cloned for each `/demo` session

---

## 3. Running locally with gunicorn (production-like mode)

To test the app under gunicorn as configured for production:

```bash
venv/bin/pip install -r requirements-prod.txt
export FLASK_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
venv/bin/gunicorn -w 1 --threads 4 -b 127.0.0.1:8000 app:app
```

> **Note:** Outside Flask debug/test mode, `app.py` fails closed unless `FLASK_SECRET_KEY` is set to a random string of at least 32 characters. Keep `-w 1` (single worker process) because document and account writes use process-local locks; see [DEPLOY.md](DEPLOY.md).

---

## 4. Running tests & maintenance checks

Install dev dependencies once:

```bash
venv/bin/pip install -r requirements-dev.txt
venv/bin/playwright install chromium   # ~150MB, needed for tests/test_js.py
```

Run the full test suite (uses an isolated temporary directory — never touches `content/`):

```bash
venv/bin/python -m pytest
```

Verify vendored JS checksums (and optionally check npm for newer releases):

```bash
python3 scripts/check_vendor.py
python3 scripts/check_vendor.py --check-upstream
```

---

## Troubleshooting

- **Port 5000 already in use:** Stop the existing process or run Flask on another port:
  ```bash
  venv/bin/flask --app app run --debug --port 5001
  ```
- **"The demo isn't set up yet" (`503`):** Run `venv/bin/python migrate_multiuser.py` to generate `content/demo-seed.json`.
- **Broken `venv` after moving/renaming the project folder:** Recreate the virtual environment cleanly:
  ```bash
  rm -rf venv
  python3 -m venv venv
  venv/bin/pip install -r requirements.txt
  ```
