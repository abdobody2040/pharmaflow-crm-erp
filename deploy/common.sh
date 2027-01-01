# Shared by the backup scripts. Run from the project folder.
setting() { sed -n "s/^$1=//p" .env; }

BACKUP_PASSPHRASE=$(setting BACKUP_PASSPHRASE)
export BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}

encrypt() { openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$1"; }

# The archive of uploaded files that belongs to a database backup.
files_of() { echo "${1%.sql.gz.enc}.files.tar.gz.enc"; }

verify() {
  local file
  for file in "$1" "$(files_of "$1")"; do
    (cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
  done
}

# Runs rclone with the storage account from .env and the folder $1 as /backups.
# The account's keys are passed by name, so they never show in the process list.
offsite() {
  local folder=$1 line names=()
  shift
  while IFS= read -r line; do
    export "${line?}"
    names+=(-e "${line%%=*}")
  done < <(grep '^RCLONE_CONFIG_' .env)
  docker run --rm -i --user "$(id -u):$(id -g)" -e RCLONE_CONFIG=/dev/null \
    "${names[@]}" -v "$folder:/backups" rclone/rclone:1 "$@"
}

# Downloads one backup from outside the server into the folder $1 and prints where it is.
# $2 is the name of its .sql.gz.enc file; without it, the newest one.
fetch() {
  local folder=$1 name=${2:-} remote
  remote=$(setting BACKUP_REMOTE)
  : "${remote:?set BACKUP_REMOTE in .env}"
  if [ -z "$name" ]; then
    name=$(offsite "$folder" lsf --files-only --include 'pharmaflow-*.sql.gz.enc' "$remote" </dev/null | sort | tail -n 1)
    : "${name:?there is no backup in $remote}"
  fi
  offsite "$folder" copy "$remote" /backups --include "${name%.sql.gz.enc}.*" </dev/null
  echo "$folder/$name"
}
