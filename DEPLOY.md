# Deploying mGSD web

A from-scratch walkthrough for putting this app on a public host at $0/month,
using an Oracle Cloud "Always Free" VM, gunicorn, Caddy (automatic HTTPS), and
an encrypted off-host backup of `content/`. Any small Linux VM works the same
way — swap in your provider's console for the "provision a VM" step. (Just want
to run it on your own machine? See [LOCAL.md](LOCAL.md).)

The app itself needs nothing exotic: no database, no background workers,
three Python dependencies. Everything it persists lives in small JSON files
under `content/`, so the only things this guide adds beyond "run the app" are
a process supervisor, TLS, and a backup of that one directory.

## 1. Provision the VM

Oracle Cloud Free Tier → Compute → Create Instance → shape `VM.Standard.A1.Flex`
(Ampere/ARM, Always Free eligible) → Ubuntu 22.04+ image → smallest free shape
(1 OCPU / 6GB is already overkill for this app). Note the public IP.

Open inbound ports 80 and 443 in the instance's security list (Oracle) or
`ufw` (once you're on the box):

```
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

## 2. Point a domain at it

Caddy needs a real domain to issue a Let's Encrypt cert (a bare IP won't get
you valid HTTPS). Add an A record for your domain/subdomain pointing at the
VM's public IP. Any registrar works; if you want to stay at true $0, a free
DDNS subdomain (e.g. DuckDNS) is fine too.

## 3. Install the app

```
sudo apt update && sudo apt install -y python3-venv git

sudo useradd --system --create-home --shell /usr/sbin/nologin mgsd
sudo git clone <your-repo-url> /opt/mgsd-web
sudo chown -R mgsd:mgsd /opt/mgsd-web

sudo -u mgsd python3 -m venv /opt/mgsd-web/venv
sudo -u mgsd /opt/mgsd-web/venv/bin/pip install -r /opt/mgsd-web/requirements-prod.txt
sudo -u mgsd /opt/mgsd-web/venv/bin/python /opt/mgsd-web/migrate_multiuser.py
sudo chmod 700 /opt/mgsd-web/content
```

`migrate_multiuser.py` creates the owner account, the demo seed, and the
`claude-test` sandbox — see CLAUDE.md if you want to skip any of those.

## 4. Secret key

```
python3 -c "import secrets; print(secrets.token_hex(32))"
```

Put it in an env file the systemd unit reads:

```
sudo -u mgsd tee /opt/mgsd-web/.env <<'EOF'
FLASK_SECRET_KEY=<paste the generated value>
EOF
sudo chmod 600 /opt/mgsd-web/.env
```

## 5. Run it under systemd

```
sudo cp /opt/mgsd-web/deploy/mgsd-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mgsd-web
sudo systemctl status mgsd-web   # confirm it's up on 127.0.0.1:8000
```

`deploy/mgsd-web.service` runs gunicorn with **one worker process and 4 threads**
(`-w 1 --threads 4`), restarts on failure, and is sandboxed so it can only write
to `content/`. Multiple threads prevent a slow client from blocking others while
still sharing the same process-local locks; one worker is plenty for personal
traffic, since requests are short and infrequent and all the GTD work happens in
the browser.

**Don't raise `-w` without reading this.** The app is stateless per request,
so nothing is cached in a worker's memory — but both `storage.put_doc_for_api`'s
`rev` compare-and-swap and `accounts.py`'s user-registry writes are guarded by
`threading.Lock`, which only excludes threads *inside one process*. With
multiple worker processes, two saves for the same user (two tabs, laptop + phone)
or concurrent account mutations can both read the same file, both pass the
check, and both write. The file never corrupts — atomic rename sees to that —
but one write is silently lost.

To run more than one worker process safely, first put an `fcntl.flock` around
load-compare-save in **both** `storage.py` (`put_doc_for_api`) and `accounts.py`
(`_load`/`_save` callers). Each must lock a **sidecar** file
(`content/<user>.json.lock`, `content/users.json.lock`), not the document itself:
atomic `tmp.replace(path)` swaps the inode, so a lock held on the old inode
wouldn't exclude a process holding the new one.

## 6. TLS via Caddy

```
sudo apt install -y caddy   # or the official Caddy apt repo if not in your distro's default
```

Edit `deploy/Caddyfile`'s placeholder domain, then:

```
sudo cp /opt/mgsd-web/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy fetches and renews the Let's Encrypt cert automatically, serves
`/static/*` directly from `/opt/mgsd-web/static` with `zstd`/`gzip` compression
(and immutable caching for `/static/vendor/*`), and proxies dynamic requests to
gunicorn on `127.0.0.1:8000`. Visit `https://your-domain` — you should hit
`/login`.

## 7. Back up `content/`

The VM's disk is the only copy of everyone's data. `deploy/backup.sh` tars
`content/`, encrypts it (gpg, symmetric), and pushes it off-host via
`rclone` — e.g. to Backblaze B2's free 10GB tier.

One-time setup (install `gnupg` and `rclone` first):

```
sudo apt update && sudo apt install -y gnupg rclone

sudo -u mgsd rclone config   # add a remote named "backup-remote"

# a strong passphrase, nothing else, in this file:
sudo -u mgsd sh -c 'echo "<a long random passphrase>" > /opt/mgsd-web/.backup-passphrase'
sudo chmod 600 /opt/mgsd-web/.backup-passphrase
```

Then install the daily timer:

```
sudo cp /opt/mgsd-web/deploy/mgsd-backup.service /opt/mgsd-web/deploy/mgsd-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mgsd-backup.timer

# test it once by hand:
sudo systemctl start mgsd-backup.service
sudo journalctl -u mgsd-backup.service
```

To restore: `gpg -d` the archive with the same passphrase, then `tar -xzf -`
into place.

By default, `deploy/backup.sh` retains 30 days (`KEEP_DAYS=30`) of archives
both locally in `deploy/backup-tmp/` and on `$RCLONE_REMOTE` via
`rclone delete --min-age 30d`. If you prefer append-only remote credentials
with a bucket lifecycle rule on your storage provider, set `PRUNE_REMOTE=0`
in `mgsd-backup.service` (or in `deploy/backup.sh`).

## 8. Deploying updates later

```
cd /opt/mgsd-web
sudo -u mgsd git pull
sudo -u mgsd venv/bin/pip install -r requirements-prod.txt   # only if deps changed
sudo systemctl restart mgsd-web
```

## Files in `deploy/`

- `mgsd-web.service` — systemd unit running the app under gunicorn.
- `Caddyfile` — reverse proxy + automatic HTTPS config.
- `backup.sh`, `mgsd-backup.service`, `mgsd-backup.timer` — daily encrypted
  off-host backup of `content/`.

## Day-2 operations

For restore drills, health checks and `journalctl` monitoring, CLI password
resets, `FLASK_SECRET_KEY` rotation, upgrade/rollback, `ProxyFix`/rate-limit
troubleshooting, and the TiddlyWiki Classic import runbook, see
**[docs/operations.md](docs/operations.md)**.
