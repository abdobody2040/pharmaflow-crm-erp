#!/usr/bin/env bash
# Writes an encrypted database backup to backups/. Old backups are kept: remove them yourself.
# Usage: deploy/backup.sh   (daily cron: 0 2 * * * /path/to/deploy/backup.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

BACKUP_PASSPHRASE=$(sed -n 's/^BACKUP_PASSPHRASE=//p' .env)
export BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}
mkdir -p backups
file="backups/pharmaflow-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.enc"

# A failed run leaves only a .partial file, which is never mistaken for a backup.
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump \
  --single-transaction --no-tablespaces --triggers --hex-blob --set-gtid-purged=OFF \
  -u"$MYSQL_USER" "$MYSQL_DATABASE"' \
  | gzip \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$file.partial"
mv "$file.partial" "$file"
(cd backups && sha256sum "$(basename "$file")" > "$(basename "$file").sha256")
echo "Backup written: $file"
