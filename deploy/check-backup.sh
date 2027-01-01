#!/usr/bin/env bash
# Proves a backup can be restored, using a temporary MySQL container without network access.
# The live database is never touched.
# Usage: deploy/check-backup.sh [backup-file]   checks that backup, or the newest one
#        deploy/check-backup.sh --remote        fetches and checks the newest copy outside the server
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
. deploy/common.sh

name="pharmaflow-restore-check-$$"
fetched=
cleanup() {
  docker stop "$name" >/dev/null 2>&1 || true
  if [ -n "$fetched" ]; then rm -rf "$fetched"; fi
}
trap cleanup EXIT

if [ "${1:-}" = --remote ]; then
  fetched=$(mktemp -d)
  file=$(fetch "$fetched")
else
  file=${1:-$(ls -1 backups/pharmaflow-*.sql.gz.enc | tail -n 1)}
fi
verify "$file"

docker run -d --rm --name "$name" --network none \
  -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -e MYSQL_DATABASE=restored mysql:8.4 >/dev/null
# TCP answers only after first-time initialisation has finished.
for _ in $(seq 90); do
  if docker exec "$name" mysqladmin ping -h127.0.0.1 --silent >/dev/null 2>&1; then break; fi
  sleep 1
done
decrypt "$file" | gunzip | docker exec -i "$name" mysql restored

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

# Every uploaded file that a record names must be in the archive.
archived=$(decrypt "$(files_of "$file")" | tar -tz | sed -n 's|^\./\(.*[^/]\)$|\1|p' | sort)
named=$(query "
  SELECT receiptKey FROM expenseReports WHERE receiptKey IS NOT NULL
  UNION SELECT assetKey FROM approvedContent WHERE assetKey IS NOT NULL
  UNION SELECT fileKey FROM documentRecords WHERE fileKey LIKE CONCAT(tenantId, '/documents/%')" | sort)
missing=$(comm -13 <(echo "$archived") <(echo "$named") | sed '/^$/d')
echo "The archive holds $(grep -c . <<<"$archived" || true) uploaded files."
if [ -n "$missing" ]; then
  echo "These uploaded files are missing from the backup:" >&2
  echo "$missing" >&2
  exit 1
fi
echo "Backup OK: $(basename "$file")"
