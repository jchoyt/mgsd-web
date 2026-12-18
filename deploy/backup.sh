#!/usr/bin/env bash
# Encrypts content/ (the only copy of everyone's data) and pushes it to a
# remote configured in `rclone`. Meant to be run daily by
# mgsd-backup.timer, but safe to run by hand.
#
# One-time setup on the host:
#   1. rclone config   -> add a remote named "backup-remote" pointing at
#      wherever you're storing backups (Backblaze B2, S3, another host...).
#   2. Put a strong passphrase (nothing else) in /opt/mgsd-web/.backup-passphrase
#      and chmod 600 it.
set -euo pipefail
umask 077

APP_DIR="/opt/mgsd-web"
STAGE_DIR="$APP_DIR/deploy/backup-tmp"
PASSPHRASE_FILE="$APP_DIR/.backup-passphrase"
RCLONE_REMOTE="backup-remote:mgsd-backups"
KEEP_DAYS=30
# Set PRUNE_REMOTE=0 if your remote uses append-only credentials with a
# provider-side bucket lifecycle rule (e.g. Backblaze B2 / S3 retention).
PRUNE_REMOTE="${PRUNE_REMOTE:-1}"

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="mgsd-content-${TIMESTAMP}.tar.gz.gpg"

mkdir -p "$STAGE_DIR"

# Exclude transient atomic-write temp files and ephemeral hex-suffixed demo
# sessions (while keeping content/demo-seed.json) so tar never aborts under
# `set -e` if one disappears mid-archive.
tar --exclude='content/*.tmp' --exclude='content/demo-[0-9a-f]*.json' -czf - -C "$APP_DIR" content \
  | gpg --batch --yes --pinentry-mode loopback --cipher-algo AES256 --passphrase-file "$PASSPHRASE_FILE" -c -o "$STAGE_DIR/$ARCHIVE"

rclone copy "$STAGE_DIR/$ARCHIVE" "$RCLONE_REMOTE"

# Prune old remote archives (scoped strictly to mgsd-content-*.tar.gz.gpg)
# unless remote retention is handled by a bucket lifecycle policy.
if [[ "$PRUNE_REMOTE" == "1" ]]; then
  rclone delete --min-age "${KEEP_DAYS}d" --include 'mgsd-content-*.tar.gz.gpg' "$RCLONE_REMOTE"
fi

# Local staging copies are just a safety net for the upload step; prune old ones.
find "$STAGE_DIR" -name 'mgsd-content-*.tar.gz.gpg' -mtime +"$KEEP_DAYS" -delete
