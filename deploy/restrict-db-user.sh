#!/usr/bin/env bash
# Leaves the application's database user only what the application needs, so it cannot delete
# records, change tables, or remove the audit triggers. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -e "
  REVOKE ALL PRIVILEGES, GRANT OPTION FROM \`$MYSQL_USER\`@\`%\`;
  GRANT SELECT, INSERT, UPDATE ON \`$MYSQL_DATABASE\`.* TO \`$MYSQL_USER\`@\`%\`;"'
echo "The application's database user can now only read, add and update records."
