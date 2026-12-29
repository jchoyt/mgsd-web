# Hosting Notes

Recommendation: **Oracle Cloud "Always Free" ARM VM** (or any small Linux VM — see [DEPLOY.md](DEPLOY.md) for the full setup walkthrough).

## Why it fits

This app has no database, no background jobs, a tiny dependency list (Flask, Flask-Login, Werkzeug), and its entire state is a handful of small JSON files under `content/`. Oracle's Always Free tier is a permanent free allocation (up to 4 ARM Ampere OCPUs / 24GB RAM / 200GB block storage), which is more than enough for personal or small-group use at $0/month.

Main tradeoff: Oracle's free-tier signup can occasionally hit "out of capacity" errors for the free ARM shape in some regions and requires a credit card for identity verification.

## Architecture summary

1. **Application server:** gunicorn pinned to **one worker process with 4 threads** (`-w 1 --threads 4`) under `systemd` (`deploy/mgsd-web.service`), sandboxed to only write `content/`. Multi-worker (`-w > 1`) is **not** safe without cross-process `fcntl.flock` sidecar locking in `storage.py` and `accounts.py`, because document `rev` compare-and-swap and user-registry writes rely on process-local `threading.Lock`s.
2. **Reverse proxy & TLS:** Caddy (`deploy/Caddyfile`) handles automatic Let's Encrypt HTTPS, serves `/static/*` directly with `zstd`/`gzip` compression, and proxies dynamic requests to `127.0.0.1:8000`.
3. **Secrets & firewall:** Set a real `FLASK_SECRET_KEY` (32+ random chars) in `/opt/mgsd-web/.env`; allow only ports 22, 80, and 443.
4. **Domain & backups:** Point a domain (e.g., registrar or free DuckDNS) at the VM for Let's Encrypt, and enable the daily encrypted off-host backup timer (`deploy/backup.sh` + `mgsd-backup.service`/`.timer` via `gpg` + `rclone`, e.g. to Backblaze B2's free 10GB tier).
