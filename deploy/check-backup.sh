#!/usr/bin/env bash
# Proves a backup can be restored, using a temporary MySQL container without network access.
# The live database is never touched. Usage: deploy/check-backup.sh [backup-file]
set -euo pipefail
cd "$(dirname "$0")/.."

file=${1:-$(ls -1 backups/pharmaflow-*.sql.gz.enc | tail -n 1)}
BACKUP_PASSPHRASE=$(sed -n 's/^BACKUP_PASSPHRASE=//p' .env)
export BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}
(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")

name="pharmaflow-restore-check-$$"
docker run -d --rm --name "$name" --network none \
  -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -e MYSQL_DATABASE=restored mysql:8.4 >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT
# TCP answers only after first-time initialisation has finished.
for _ in $(seq 90); do
  if docker exec "$name" mysqladmin ping -h127.0.0.1 --silent >/dev/null 2>&1; then break; fi
  sleep 1
done
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$file" \
  | gunzip | docker exec -i "$name" mysql restored

query() { docker exec "$name" mysql -N restored -e "$1"; }
tables=$(query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='restored'")
triggers=$(query "SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='restored'")
companies=$(query "SELECT COUNT(*) FROM tenants")
users=$(query "SELECT COUNT(*) FROM users")
echo "Restored $tables tables, $triggers audit triggers, $companies companies and $users users."
if [ "$tables" -eq 0 ] || [ "$triggers" -lt 8 ]; then
  echo "The backup is incomplete." >&2
  exit 1
fi
echo "Backup OK: $file"
