#!/usr/bin/env bash
# Installs PharmaFlow with HTTPS on a server that has Docker. Safe to run again.
# Usage: deploy/setup.sh <domain> <admin-email>
set -euo pipefail
cd "$(dirname "$0")/.."

domain=${1:?usage: deploy/setup.sh <domain> <admin-email>}
export ADMIN_EMAIL=${2:?usage: deploy/setup.sh <domain> <admin-email>}

if [ -z "${ADMIN_PASSWORD:-}" ]; then
  read -rsp "Password for $ADMIN_EMAIL (14 characters or more): " ADMIN_PASSWORD
  echo
fi
export ADMIN_PASSWORD
if [ "${#ADMIN_PASSWORD}" -lt 14 ]; then
  echo "The password must have at least 14 characters." >&2
  exit 1
fi

secret() { openssl rand -hex 32; }
if [ -f .env ]; then
  echo "Keeping the existing .env."
  # Installations made before these keys existed.
  grep -q '^WEBHOOK_SIGNING_KEY=.' .env || echo "WEBHOOK_SIGNING_KEY=$(secret)" >> .env
  grep -q '^SECRETS_KEY=.' .env || echo "SECRETS_KEY=$(secret)" >> .env
else
  (
    umask 077
    sed -e "s|^MYSQL_PASSWORD=.*|MYSQL_PASSWORD=$(secret)|" \
      -e "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=$(secret)|" \
      -e "s|^JWT_SECRET=.*|JWT_SECRET=$(secret)|" \
      -e "s|^WEBHOOK_SIGNING_KEY=.*|WEBHOOK_SIGNING_KEY=$(secret)|" \
      -e "s|^SECRETS_KEY=.*|SECRETS_KEY=$(secret)|" \
      -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=$(secret)|" \
      -e "s|^AI_LOCAL_MODEL_API_KEY=.*|AI_LOCAL_MODEL_API_KEY=$(secret)|" \
      -e "s|^APP_URL=.*|APP_URL=https://$domain|" \
      -e "s|^DOMAIN=.*|DOMAIN=$domain|" \
      deploy/env.template > .env
    echo "COMPOSE_FILE=docker-compose.yml:deploy/compose.https.yml" >> .env
  )
fi

# OSRM and the local AI model need extra data or hardware, so they are started separately.
docker compose build app
docker compose up -d --wait mysql
docker compose run --rm -T migrate
deploy/restrict-db-user.sh
docker compose up -d --wait app nginx caddy
docker compose exec -T -e ADMIN_EMAIL -e ADMIN_PASSWORD app node scripts/create-admin.mjs

mkdir -p backups
if ! command -v crontab >/dev/null; then
  echo "Schedule deploy/backup.sh to run every day: this server has no crontab."
elif ! crontab -l 2>/dev/null | grep -q 'deploy/backup\.sh'; then
  (crontab -l 2>/dev/null || true
    echo "0 2 * * * cd '$PWD' && deploy/backup.sh >> backups/backup.log 2>&1") | crontab -
  echo "A backup will run every day at 2:00, server time. Its log is backups/backup.log."
fi

echo "PharmaFlow is running at https://$domain"
echo "Copy .env to a safe place outside this server. Backups cannot be opened without it."
if ! grep -q '^BACKUP_REMOTE=.' .env; then
  echo "Backups stay only on this server until BACKUP_REMOTE is set in .env."
fi
