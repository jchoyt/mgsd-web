# Operations & Maintenance Runbook

Day-2 operations for a production **mGSD web** deployment set up per [DEPLOY.md](../DEPLOY.md). Assumes the default install path `/opt/mgsd-web`, service user `mgsd`, and systemd units `mgsd-web.service`, `caddy.service`, and `mgsd-backup.timer`.

---

## 1. Health checks & monitoring

### Service and endpoint checks

```bash
# Service health
sudo systemctl status mgsd-web caddy mgsd-backup.timer

# Local gunicorn check (expect HTTP 200 on /login)
curl -fsSI http://127.0.0.1:8000/login

# Public HTTPS check (expect HTTP 200 + HSTS/CSP headers)
curl -fsSI https://your-domain.example.com/login
```

### Logs (`journalctl`)

```bash
# Follow live app logs
sudo journalctl -u mgsd-web -f

# Recent errors across app, proxy, and backups
sudo journalctl -u mgsd-web -u caddy -u mgsd-backup.service --since "24 hours ago"

# Verify the last backup run and next scheduled trigger
sudo systemctl list-timers mgsd-backup.timer
sudo journalctl -u mgsd-backup.service -n 50
```

### Disk and permission sanity check

```bash
df -h /opt/mgsd-web
sudo ls -ld /opt/mgsd-web/content /opt/mgsd-web/.env /opt/mgsd-web/.backup-passphrase
# Expected: content/ is 0700 (mgsd:mgsd); .env and .backup-passphrase are 0600
```

---

## 2. Backup prerequisites & restore drill

### Prerequisites

`deploy/backup.sh` requires `gnupg` and `rclone` on the host:

```bash
sudo apt update && sudo apt install -y gnupg rclone
```

Configure the `backup-remote` remote as the `mgsd` user (`sudo -u mgsd rclone config`) and store the symmetric encryption passphrase in `/opt/mgsd-web/.backup-passphrase` (`chmod 600`, owned by `mgsd:mgsd`). Keep a copy of that passphrase in a password manager off-host — without it, backups cannot be decrypted.

### Non-destructive restore drill (run quarterly)

Test decryption and JSON integrity into a temporary directory without touching live data:

```bash
DRILL_DIR="$(mktemp -d)"
chmod 700 "$DRILL_DIR"

# 1. List remote archives and fetch the newest one
sudo -u mgsd rclone lsl backup-remote:mgsd-backups
LATEST="$(sudo -u mgsd rclone lsf backup-remote:mgsd-backups --files-only | sort | tail -n 1)"
sudo -u mgsd rclone copy "backup-remote:mgsd-backups/$LATEST" "$DRILL_DIR"

# 2. Decrypt and extract into the drill directory
sudo -u mgsd gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file /opt/mgsd-web/.backup-passphrase \
  -d "$DRILL_DIR/$LATEST" | tar -xzf - -C "$DRILL_DIR"

# 3. Verify every JSON document parses cleanly
python3 -c '
import glob, json, sys
files = sorted(glob.glob(sys.argv[1] + "/content/*.json"))
assert files, "No JSON files extracted"
for f in files:
    json.load(open(f, encoding="utf-8"))
print(f"OK: verified {len(files)} JSON files")
' "$DRILL_DIR"

# 4. Clean up
rm -rf "$DRILL_DIR"
```

### Live disaster restore

```bash
sudo systemctl stop mgsd-web

# Preserve the current content/ directory as a safety net
sudo mv /opt/mgsd-web/content "/opt/mgsd-web/content.pre-restore.$(date +%Y%m%d-%H%M%S)"

# Decrypt and extract the chosen archive directly into /opt/mgsd-web
sudo -u mgsd gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file /opt/mgsd-web/.backup-passphrase \
  -d /path/to/mgsd-content-YYYYMMDD-HHMMSS.tar.gz.gpg \
  | sudo -u mgsd tar -xzf - -C /opt/mgsd-web

# Enforce restrictive permissions
sudo chown -R mgsd:mgsd /opt/mgsd-web/content
sudo chmod 700 /opt/mgsd-web/content
sudo chmod 600 /opt/mgsd-web/content/*.json

sudo systemctl start mgsd-web
curl -fsSI http://127.0.0.1:8000/login
```

---

## 3. CLI password reset & secret rotation

### Reset a user's password from the host

`accounts.set_password()` hashes the new password and rotates the user's `session_token`, immediately invalidating any active sessions for that account:

```bash
cd /opt/mgsd-web
sudo -u mgsd /opt/mgsd-web/venv/bin/python -c '
import getpass, accounts
user = input("Username: ").strip().lower()
pw = getpass.getpass("New password (8+ chars): ")
assert len(pw) >= 8, "Password must be at least 8 characters"
assert accounts.get_user(user), f"Unknown user: {user}"
accounts.set_password(user, pw)
print("Password updated and existing sessions revoked for", user)
'
```

### Rotate `FLASK_SECRET_KEY`

Rotating the signing key invalidates all active browser sessions (users simply log in again):

```bash
NEW_KEY="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
sudo -u mgsd sh -c "printf 'FLASK_SECRET_KEY=%s\n' '$NEW_KEY' > /opt/mgsd-web/.env"
sudo chmod 600 /opt/mgsd-web/.env
sudo systemctl restart mgsd-web
sudo systemctl status mgsd-web
```

> **Note:** Outside Flask debug/test mode, `app.py` fails closed on startup unless `FLASK_SECRET_KEY` is at least 32 characters and not the dev fallback.

---

## 4. Upgrade & rollback

### Standard upgrade

```bash
cd /opt/mgsd-web

# 1. Record current revision for rollback and take a fresh backup
PREV_REV="$(git rev-parse --short HEAD)"
echo "Current rev: $PREV_REV"
sudo systemctl start mgsd-backup.service

# 2. Pull and update dependencies if needed
sudo -u mgsd git pull --ff-only
sudo -u mgsd venv/bin/pip install -r requirements-prod.txt

# 3. Restart and smoke-test
sudo systemctl restart mgsd-web
sudo systemctl status mgsd-web
curl -fsSI http://127.0.0.1:8000/login
```

### Rollback

```bash
cd /opt/mgsd-web
sudo -u mgsd git checkout "$PREV_REV"
sudo -u mgsd venv/bin/pip install -r requirements-prod.txt
sudo systemctl restart mgsd-web
sudo systemctl status mgsd-web
```

(If you rolled back using a detached `HEAD`, return to `main` once the issue is resolved with `sudo -u mgsd git checkout main`.)

---

## 5. `ProxyFix` & rate-limit troubleshooting

### How `ProxyFix` works

`app.py` wraps the WSGI app in `ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)` automatically when running under gunicorn or when `MGSD_ENV=prod` (or explicitly when `MGSD_TRUST_PROXY=1`). This assumes **one** trusted reverse proxy hop (Caddy) in front of gunicorn.

- **Symptom:** Rate limits trigger for unrelated users, or all clients appear as the same IP in logs.
- **Cause:** An extra proxy/CDN (e.g., Cloudflare) sits in front of Caddy, so `x_for=1` resolves Caddy's upstream IP instead of the end user's IP. Either terminate TLS directly at Caddy (recommended) or configure Caddy's `trusted_proxies` so Caddy forwards the real client IP.
- **Symptom:** Login redirects loop or session cookies don't stick over local HTTP testing.
- **Cause:** `SESSION_COOKIE_SECURE` is `True` under gunicorn / `MGSD_ENV=prod`, so browsers only send the session cookie over HTTPS. Access production via Caddy's `https://` URL, not `http://127.0.0.1:8000`.

### Rate limits and lockouts

Rate limits in `app.py` are process-local sliding windows returning `429 Too Many Requests` with a `Retry-After` header:

| Endpoint | Limit | Scope |
|---|---|---|
| `POST /login` | 10 / 60s | per IP |
| `POST /login` | 10 / 300s | per IP + username |
| `POST /register` | 5 / 3600s | per IP |
| `POST /demo` | 10 / 3600s | per IP |
| `POST /account/password` | 10 / 300s | per IP + username |
| `POST /account/delete` | 10 / 300s | per IP + username |

Because `_rate_hits` is kept in process memory, wait for `Retry-After` to elapse — or, in an emergency lockout, restart `mgsd-web` (`sudo systemctl restart mgsd-web`) to clear all rate-limit buckets immediately.

---

## 6. Importing from TiddlyWiki Classic mGSD (`scripts/import_tiddlywiki.py`)

`scripts/import_tiddlywiki.py` converts a TiddlyWiki Classic mGSD HTML export into an **existing, empty** mGSD web account (must be at `rev == 0` with `tiddlers == []`).

### Step 1: Generate a preview (safe while the server is running)

```bash
cd /opt/mgsd-web
sudo -u mgsd /opt/mgsd-web/venv/bin/python -m scripts.import_tiddlywiki \
  /path/to/export.html <username> /tmp/mgsd-import-preview
```

This creates `/tmp/mgsd-import-preview` (`0700`) containing:
- `candidate.json` — the exact document that `--apply` will write (`rev: 1`).
- `report.json` — counts by type/status, `unmatched_tags`, and `ambiguous_relationships`.

Review `report.json`. If `ambiguous_relationships` is non-empty, resolve those in the source export and regenerate the preview into a fresh directory before applying.

### Step 2: Apply the import (with the server stopped)

```bash
sudo systemctl stop mgsd-web

cd /opt/mgsd-web
sudo -u mgsd /opt/mgsd-web/venv/bin/python -m scripts.import_tiddlywiki \
  /path/to/export.html <username> /tmp/mgsd-import-preview --apply

sudo systemctl start mgsd-web
```

`--apply` verifies that the live conversion still matches `candidate.json`, saves a copy of the original empty document to `/tmp/mgsd-import-preview/account-before-import.json`, writes the new document via `storage.put_doc_for_api`, and re-reads it to confirm an exact match. Once you've verified the imported account in the browser, remove `/tmp/mgsd-import-preview`.
