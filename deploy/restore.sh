#!/usr/bin/env bash
# REPLACES the live database with a backup and puts its uploaded files back.
# On a new server: copy the old .env here, run deploy/setup.sh, then this.
# Usage: deploy/restore.sh <backup-file>      asks first; --yes as second argument does not
#        deploy/restore.sh --fetch [name]     downloads the newest backup from outside the server
#                                             to backups/, or the .sql.gz.enc file you name
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
. deploy/common.sh

if [ "${1:-}" = --fetch ]; then
  mkdir -p backups
  fetch "$PWD/backups" "${2:-}"
  exit
fi

file=${1:?usage: deploy/restore.sh <backup-file>}
verify "$file"
# Read to the end before anything is replaced: a wrong passphrase or half a dump stops here.
decrypt "$file" | gunzip | tail -n 1 | grep -q '^-- Dump completed'
decrypt "$(files_of "$file")" | tar -tz >/dev/null

if [ "${2:-}" != --yes ]; then
  echo "This replaces everything in the live database with $(basename "$file")."
  read -rp "Type RESTORE to continue: " answer
  [ "$answer" = RESTORE ] || { echo "Nothing was changed."; exit 1; }
fi

docker compose stop app
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -e "
  DROP DATABASE \`$MYSQL_DATABASE\`; CREATE DATABASE \`$MYSQL_DATABASE\`;"'
decrypt "$file" | gunzip \
  | docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot "$MYSQL_DATABASE"'
decrypt "$(files_of "$file")" \
  | docker compose run --rm -T --no-deps app sh -c 'tar -xz -C "$STORAGE_DIR"'
# The backup may be older than this version of the program.
docker compose run --rm -T migrate
deploy/restrict-db-user.sh
docker compose up -d --wait app
# Nginx remembers the application's old address, and the health it had before the restore.
docker compose restart nginx
docker compose up -d --wait nginx
echo "Restored $(basename "$file")."
