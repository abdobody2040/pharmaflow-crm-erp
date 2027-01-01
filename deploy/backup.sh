#!/usr/bin/env bash
# Writes an encrypted backup of the database and the uploaded files to backups/, copies it outside
# the server when BACKUP_REMOTE is set, then deletes backups older than BACKUP_KEEP_DAYS.
# Usage: deploy/backup.sh   (deploy/setup.sh schedules it every day)
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
. deploy/common.sh

keep=$(setting BACKUP_KEEP_DAYS)
keep=${keep:-30}
[[ $keep =~ ^[0-9]+$ ]] || { echo "BACKUP_KEEP_DAYS must be a number of days." >&2; exit 1; }
remote=$(setting BACKUP_REMOTE)

mkdir -p backups
file="backups/pharmaflow-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.enc"
files=$(files_of "$file")

# A failed run leaves only .partial files, which are never mistaken for a backup.
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump \
  --single-transaction --no-tablespaces --triggers --hex-blob --set-gtid-purged=OFF \
  -uroot "$MYSQL_DATABASE"' \
  | gzip | encrypt "$file.partial"
# After the database, so every file that it names is included. Files are never changed once
# written; tar's status 1 only means that new ones arrived meanwhile.
docker compose run --rm -T --no-deps app sh -c \
  'tar -cz --exclude="*.partial" -C "$STORAGE_DIR" . || [ $? -eq 1 ]' \
  | encrypt "$files.partial"
mv "$files.partial" "$files"
mv "$file.partial" "$file"
for written in "$file" "$files"; do
  (cd backups && sha256sum "$(basename "$written")" > "$(basename "$written").sha256")
done
echo "Backup written: $file"

if [ -n "$remote" ]; then
  # Sends every backup the other side lacks, so a day when it was down is made up for.
  if ! offsite "$PWD/backups" copy /backups "$remote" --ignore-existing \
    --include 'pharmaflow-*.enc' --include 'pharmaflow-*.enc.sha256'; then
    echo "The backup is on this server, but it could not be copied to $remote." >&2
    exit 1
  fi
  echo "Copied to $remote"
fi

# Reached only after a good backup, so a server whose backups fail keeps its old ones.
if [ "$keep" -gt 0 ]; then
  cutoff=$(date -u -d "$keep days ago" +%Y%m%dT%H%M%SZ)
  expired() {
    local name stamp
    while IFS= read -r name; do
      stamp=${name#pharmaflow-}
      stamp=${stamp%%.*}
      if [[ $stamp =~ ^[0-9]{8}T[0-9]{6}Z$ && $stamp < $cutoff ]]; then echo "$name"; fi
    done
  }
  (cd backups && ls -1 | expired | while IFS= read -r name; do rm -- "$name"; done)
  if [ -n "$remote" ]; then
    old=$(offsite "$PWD/backups" lsf --files-only "$remote" </dev/null | expired)
    if [ -n "$old" ]; then
      offsite "$PWD/backups" delete "$remote" --files-from-raw - <<<"$old"
    fi
  fi
fi
