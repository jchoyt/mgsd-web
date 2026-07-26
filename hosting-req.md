Recommendation: Oracle Cloud "Always Free" ARM VM
  
  Why it fits: This app is about as cheap to host as software gets — no database, no background jobs, tiny dependency list (Flask/Flask-Login/Werkzeug), and its entire state is a handful of small JSON files. Oracle's Always Free tier
  isn't a trial — it's a permanent free allocation (up to 4 ARM Ampere OCPUs / 24GB RAM / 200GB block storage), which is wildly oversized for this app but costs nothing indefinitely as long as you stay within it.

  Main tradeoff: Oracle's free-tier signup has a reputation for being finicky — occasional "out of capacity" errors for the free ARM shape in some regions, and it requires a credit card for identity verification (you won't be charged if
  you stay in Always Free resources, but the card-on-file makes some people uneasy).

  Setup outline

  1. Create an Oracle Cloud account, provision an "Always Free" Ampere A1 VM (Ubuntu).
  2. Install python3-venv, clone the repo, pip install -r requirements.txt, run migrate_multiuser.py once.
  3. Run the app under gunicorn (it's stateless-per-request now, so multi-worker is safe) behind Caddy as a reverse proxy — Caddy gets you automatic Let's Encrypt HTTPS with almost no config.
  4. Wire gunicorn as a systemd service so it survives reboots.
  5. Set a real FLASK_SECRET_KEY env var (not the dev fallback).
  6. Firewall: only 80/443 open (ufw + Oracle's security list, which defaults to closed).

  Two things you'll still need to solve

  - A domain name. Let's Encrypt needs one to issue a cert. Cheapest path: ~$10–15/yr from Porkbun or Namecheap, or free via DuckDNS if you want to stay at true $0.
  - Backups. The VM's disk is the only copy of your data. A daily cron job tar/encrypting content/ and pushing it to Backblaze B2's free 10GB tier (via rclone or restic) covers this for $0.

● Deployment pieces are ready and gunicorn-tested against app:app:

  - requirements-prod.txt — adds gunicorn on top of requirements.txt
  - deploy/mgsd-web.service — systemd unit, runs gunicorn (3 workers) sandboxed to only write content/, restarts on failure
    [Correction, 2026-07-26: this now runs gunicorn -w 1, not 3 — the rev compare-and-swap in storage.py is guarded by a
    process-local threading.Lock, so >1 worker could silently lose a concurrent save. See DEPLOY.md.]
  - deploy/Caddyfile — reverse proxy with automatic Let's Encrypt HTTPS (just fill in your domain)
  - deploy/backup.sh + mgsd-backup.service/.timer — daily encrypted backup of content/ pushed off-host via rclone
  - DEPLOY.md — full walkthrough tying it together: provision the Oracle free VM, point a domain at it, install, generate FLASK_SECRET_KEY, enable the systemd units, set up Caddy, set up backups, and how to deploy updates later

  Nothing here is committed — it's sitting as untracked files/changes so you can review before I commit. Want me to commit it now, or do you want to adjust anything first (e.g. VM count/sizing, a different backup target than B2)?

✻
