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

if [ -f .env ]; then
  echo "Keeping the existing .env."
else
  secret() { openssl rand -hex 32; }
  (
    umask 077
    sed -e "s|^MYSQL_PASSWORD=.*|MYSQL_PASSWORD=$(secret)|" \
      -e "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=$(secret)|" \
      -e "s|^JWT_SECRET=.*|JWT_SECRET=$(secret)|" \
      -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=$(secret)|" \
      -e "s|^AI_LOCAL_MODEL_API_KEY=.*|AI_LOCAL_MODEL_API_KEY=$(secret)|" \
      -e "s|^APP_URL=.*|APP_URL=https://$domain|" \
      -e "s|^DOMAIN=.*|DOMAIN=$domain|" \
      deploy/env.template > .env
    echo "COMPOSE_FILE=docker-compose.yml:deploy/compose.https.yml" >> .env
  )
fi

# OSRM and the local AI model need extra data or hardware, so they are started separately.
docker compose up -d --build --wait mysql app nginx caddy
docker compose exec -T app node_modules/.bin/drizzle-kit migrate
docker compose exec -T -e ADMIN_EMAIL -e ADMIN_PASSWORD app node scripts/create-admin.mjs

echo "PharmaFlow is running at https://$domain"
echo "Copy BACKUP_PASSPHRASE from .env to a safe place outside this server."
