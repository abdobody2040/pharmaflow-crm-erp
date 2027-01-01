#!/usr/bin/env bash
# Loses and restores a throwaway installation made by deploy/setup.sh: uploads a document, backs
# up to an S3 server outside the stack, destroys the data, and expects the same file to come back.
# It changes .env and deletes everything in the database. Never run it on a real server.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ADMIN_EMAIL:?}" "${ADMIN_PASSWORD:?}"
work=$(mktemp -d)
store="rehearsal-offsite-$$"
trap 'docker rm -f "$store" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
step() { echo "== $*"; }

docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$work/ca.crt" 2>/dev/null
web() { curl --fail-with-body --silent --show-error --cacert "$work/ca.crt" "$@"; }
# $1 procedure, $2 JSON body, $3 token
call() {
  web "https://localhost/api/trpc/$1" -H 'content-type: application/json' \
    ${3:+-H "authorization: Bearer $3"} --data "$2"
}
login() { call auth.localLogin "{\"json\":{$1,\"password\":\"$ADMIN_PASSWORD\",\"returnToken\":true}}" | jq -er .result.data.json.token; }

step "Upload a document as a new company"
slug="rehearsal-$$"
root=$(login "\"email\":\"$ADMIN_EMAIL\"")
call platform.provisionTenant "{\"json\":{\"legalName\":\"Rehearsal\",\"displayName\":\"Rehearsal\",\"slug\":\"$slug\",\"planTier\":\"starter\",\"region\":\"EG\",\"adminName\":\"Admin\",\"adminEmail\":\"admin@example.com\",\"adminPassword\":\"$ADMIN_PASSWORD\"}}" "$root" >/dev/null
admin=$(login "\"email\":\"admin@example.com\",\"tenantSlug\":\"$slug\"")
{ printf '%%PDF-1.4\n'; head -c 300000 /dev/urandom; } > "$work/original.pdf"
printf '{"json":{"documentNumber":"SOP-1","title":"Rehearsal","fileName":"sop.pdf","retentionDate":"2035-01-01T00:00:00.000Z","fileBase64":"%s"},"meta":{"values":{"retentionDate":["Date"]}}}' \
  "$(base64 -w0 "$work/original.pdf")" > "$work/document.json"
call documents.register "@$work/document.json" "$admin" >/dev/null
open_document() {
  local url
  rm -f "$work/opened.pdf"
  url=$(web "https://localhost/api/trpc/documents.list" -H "authorization: Bearer $admin" | jq -er '.result.data.json[0].fileUrl') \
    && web "https://localhost$url" -H "authorization: Bearer $admin" -o "$work/opened.pdf" \
    && cmp "$work/original.pdf" "$work/opened.pdf"
}
open_document

step "Back up here and outside, and delete what is too old in both places"
docker run -d --name "$store" --entrypoint sh rclone/rclone:1 -c \
  'mkdir -p /data/backups && exec rclone serve s3 --addr :8080 --auth-key rehearsal,rehearsal-secret /data' >/dev/null
address=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$store")
sed -i '/^BACKUP_REMOTE=/d; /^RCLONE_CONFIG_/d' .env
cat >> .env <<END
BACKUP_REMOTE=offsite:backups/crm
RCLONE_CONFIG_OFFSITE_TYPE=s3
RCLONE_CONFIG_OFFSITE_PROVIDER=Other
RCLONE_CONFIG_OFFSITE_ENDPOINT=http://$address:8080
RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=rehearsal
RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=rehearsal-secret
RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true
END
mkdir -p backups
old="pharmaflow-20200101T000000Z.sql.gz.enc"
recent="pharmaflow-$(date -u -d '5 days ago' +%Y%m%dT%H%M%SZ).sql.gz.enc"
echo old > "backups/$old"
echo recent > "backups/$recent"
docker exec "$store" sh -c "mkdir -p /data/backups/crm && echo old > /data/backups/crm/$old && echo mine > /data/backups/crm/notes.txt"
sed -i 's/^BACKUP_REMOTE=.*/BACKUP_REMOTE=nowhere:backups/' .env
if deploy/backup.sh; then echo "A failed copy was reported as a success." >&2; exit 1; fi
[ -e "backups/$old" ] || { echo "Old backups were deleted although the copy failed." >&2; exit 1; }
sed -i 's/^BACKUP_REMOTE=.*/BACKUP_REMOTE=offsite:backups\/crm/' .env
deploy/backup.sh
outside=$(docker exec "$store" ls /data/backups/crm)
for place in "$(ls backups)" "$outside"; do
  grep -qx "$recent" <<<"$place"
  if grep -qx "$old" <<<"$place"; then echo "An old backup was not deleted." >&2; exit 1; fi
done
grep -qx notes.txt <<<"$outside"
rm -- "backups/$recent"

step "Check both copies"
deploy/check-backup.sh
deploy/check-backup.sh --remote

step "Lose everything, then restore from the outside copy"
rm -r backups
docker compose exec -T app sh -c 'rm -r /data/uploads/*'
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -e "DROP DATABASE \`$MYSQL_DATABASE\`; CREATE DATABASE \`$MYSQL_DATABASE\`"'
if open_document 2>/dev/null; then echo "The data was not lost." >&2; exit 1; fi
newest=$(deploy/restore.sh --fetch)
if deploy/restore.sh "$newest" </dev/null; then echo "Restored without asking." >&2; exit 1; fi
deploy/restore.sh "$newest" --yes
open_document
echo "The document came back unchanged."
