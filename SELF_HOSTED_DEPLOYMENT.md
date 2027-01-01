# PharmaFlow Self-Hosted Deployment

This repository includes a **three-service Docker Compose stack**: the Node.js application, MySQL 8.4, and an Nginx reverse proxy. The services share an isolated Docker network, and only Nginx publishes a host port. The database is therefore not exposed directly to the internet.

| Service | Responsibility | Persistent state |
|---|---|---|
| `app` | React build, Express/tRPC API, JWT validation, tenant-scoped authorization | Uploaded files in the named `uploads` volume; the container itself can be replaced safely |
| `mysql` | Authoritative transactional and compliance data | Named `mysql_data` volume |
| `nginx` | Reverse proxy, edge rate limiting, request-size cap, and response security headers | Configuration from a read-only template |

## First Deployment

The quickest path is `deploy/setup.sh <domain> <admin-email>` on a server with Docker Compose 2.24 or later, after pointing the domain's DNS record at the server and opening ports 80 and 443. It generates the secrets, starts the core services with automatic HTTPS through Caddy, applies the migrations, and creates the first platform administrator. It also schedules `deploy/backup.sh`, described under [Uploaded Files and Backups](#uploaded-files-and-backups). The manual equivalent follows.

Copy the repository to the VPS, then create the runtime environment file with `cp deploy/env.template .env`. Replace every placeholder with strong, unique values. In particular, generate a random `JWT_SECRET` with at least 32 characters, and use separate long random credentials for the application database user and MySQL root account. Passwords used in `DATABASE_URL` must be URL-safe or percent-encoded.

Build with `docker compose build app`, start the database with `docker compose up -d --wait mysql`, and apply the reviewed Drizzle migrations with `docker compose run --rm migrate`. Then run `deploy/restrict-db-user.sh`, which leaves the application’s database user only `SELECT`, `INSERT` and `UPDATE`, and start the rest with `docker compose up -d`. The application refuses to start when `DATABASE_URL`, `JWT_SECRET` or `APP_URL` is missing or unsafe, and it accepts changes only from the address in `APP_URL`. The included migration creates the tenant, workforce, audit, visit, sample, and electronic-signature tables. It also creates MySQL triggers that reject `UPDATE` and `DELETE` statements against immutable compliance evidence.

> The managed development database used during app construction is TiDB-compatible and does not support MySQL triggers. The production Compose stack uses **MySQL 8.4**, where the committed migration installs the append-only trigger guards. Application procedures enforce the same restriction in all environments by exposing create-only compliance operations.

## TLS and VPS Hardening

With `deploy/compose.https.yml`, which `deploy/setup.sh` enables, Caddy obtains and renews the HTTPS certificate and redirects HTTP. Without it, the supplied Nginx configuration listens on HTTP only, allowing a VPS operator to choose their organization’s certificate-management approach. Before production use, terminate TLS in Nginx or a trusted network edge, redirect HTTP to HTTPS, and update `APP_URL` to the canonical `https://` URL. Restrict firewall ingress to ports 80 and 443, allow SSH only from approved administration networks, set host time synchronization to UTC/NTP, and keep the encrypted backups described below.

The application disables Express fingerprinting, caps JSON/form requests at 1 MB (24 MB for the procedures that accept a file), applies production security headers, disables API caching, and uses an in-process application API limit of 300 requests per minute for each signed-in user, or for each IP address when nobody is signed in. Nginx applies the independent edge limit of 20 requests per second with a bounded burst. The reverse proxy caps request bodies at 24 MB, which accommodates approved content files and dictated audio. Set `TRUST_PROXY=true` only when this supplied Nginx proxy is the immediate and trusted source of forwarded client IP headers.

| Variable | Purpose | Example |
|---|---|---|
| `MYSQL_DATABASE` | Application database name | `pharmaflow` |
| `MYSQL_USER` / `MYSQL_PASSWORD` | Least-privilege application credentials | Environment-specific secret |
| `MYSQL_ROOT_PASSWORD` | Database administration credential | Separate long random secret |
| `JWT_SECRET` | HMAC key for local JWT issuance and validation | 48-byte random value |
| `JWT_SECRET_PREVIOUS` | Old signing key, kept for 8 hours after a planned change of `JWT_SECRET`. Leave empty if the old key leaked | Empty |
| `SECRETS_KEY` | Encrypts the tax authority client secrets and the two-step sign-in secrets in the database | 48-byte random value |
| `WEBHOOK_SIGNING_KEY` | Makes the signing secret of each webhook address; changing it changes all of those secrets | 48-byte random value |
| `SMTP_URL` / `MAIL_FROM` | Mail server and sender for password reset and email confirmation links. Both features are off while empty | `smtps://user:password@smtp.example.com:465` |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | Optional customer-approved hosted-provider credentials | Leave each unused provider blank |
| `BACKUP_PASSPHRASE` | Encrypts backups. They cannot be opened without it | 48-byte random value |
| `BACKUP_KEEP_DAYS` | Days to keep backups, on the server and outside it. `0` keeps all | `30` |
| `BACKUP_REMOTE` | Where backups are copied outside the server. Empty turns the copy off | `offsite:my-bucket/pharmaflow` |
| `RCLONE_CONFIG_OFFSITE_*` | The storage account for `BACKUP_REMOTE`; see `deploy/env.template` | S3-compatible account |
| `APP_PORT` | Internal Node.js listener consumed by Nginx | `3000` |
| `PUBLIC_HTTP_PORT` | Host port published by Nginx | `80` |
| `APP_URL` | Canonical public application URL | `https://crm.example.com` |
| `TRUST_PROXY` | Trust the immediate Nginx proxy for client-IP rate limiting | `true` |
| `OSM_TILE_BACKEND` | Internal URL of the organization’s self-hosted OpenStreetMap tile service | `http://tiles:8080/` |
| `OSRM_BASE_URL` | Internal URL of the self-hosted OSRM service | `http://osrm:5000` |
| `OSRM_DATA_DIR` / `OSRM_DATASET` | Host directory and prepared regional OSRM dataset name | `./osrm-data` / `region-latest.osrm` |
| `AI_LOCAL_MODEL_BASE_URL` / `AI_LOCAL_MODEL_API_KEY` | Private OpenAI-compatible inference endpoint and access key | `http://local-ai:8000` / private secret |
| `AI_LOCAL_MODEL_MODEL` | Open-weight model served by the optional GPU profile | `Qwen/Qwen2.5-7B-Instruct` |

## Uploaded Files and Backups

Receipts, approved content and registered documents are kept on the server, in the `uploads` volume. The application serves them only to signed-in people of the same company who may see the record: an expense receipt opens for its owner and the reviewers, a registered document for administrators, managers, HR and executives. Outside Docker, `STORAGE_DIR` names the folder; the default is `uploads` under the working directory.

`deploy/backup.sh` writes two encrypted files to `backups/`, one with the database and one with the uploaded files. With `BACKUP_REMOTE` set it copies them outside the server through rclone, and only after a good backup and a good copy does it delete the ones older than `BACKUP_KEEP_DAYS`, in both places. It deletes nothing but its own files. `deploy/setup.sh` schedules it for 2:00 every day when the server has `crontab`, with its log in `backups/backup.log`. A failure ends with a non-zero status and a message in that log; nobody is notified, so look at the log regularly.

| Command | What it does |
|---|---|
| `deploy/check-backup.sh` | Restores the newest backup in a temporary database and confirms that every uploaded file it names is in the archive |
| `deploy/check-backup.sh --remote` | The same, with the newest copy outside the server |
| `deploy/restore.sh --fetch` | Downloads the newest copy from outside to `backups/` |
| `deploy/restore.sh <backup-file>` | **Replaces the live database** with the backup, after asking, and puts the uploaded files back |

For a new server: copy the old `.env` into the project folder, run `deploy/setup.sh`, then `deploy/restore.sh --fetch` and `deploy/restore.sh <backup-file>`. Without the old `.env`, backups cannot be opened, and the tax authority and two-step sign-in secrets cannot be read. An account that can also delete on the storage side can be misused by whoever takes over the server, so turn on versioning or object lock at the storage provider where it is offered. A restore also brings back personal data that was erased after the backup was made, so repeat those erasures.

## Self-Hosted Map Tiles

The GPS Operations map intentionally requests tiles through the relative path `/tiles/{z}/{x}/{y}.png`. Nginx proxies that path to `OSM_TILE_BACKEND`, keeping the map free of public tile-provider dependencies. Operate a tile server inside the same private network or VPS environment, set `OSM_TILE_BACKEND` in `.env`, and verify that `https://<host>/tiles/0/0/0.png` returns a tile before enabling the production map. The tile service is infrastructure operated by the customer; it is not part of the application’s three-service Compose stack.

## Self-Hosted OSRM Routing

The Compose stack includes a private **OSRM** service used only by the application container. Before starting it, place a regional OpenStreetMap `.osm.pbf` extract into `OSRM_DATA_DIR` and prepare the dataset on the VPS using the same OSRM image: `osrm-extract -p /opt/car.lua /data/<region>.osm.pbf`, followed by `osrm-partition /data/<region>.osrm` and `osrm-customize /data/<region>.osrm`. Set `OSRM_DATASET` to the generated `.osrm` base filename, then start the stack. The API preserves priority groups (critical through low) and sends each group to OSRM’s trip service; it gracefully returns a Haversine fallback when the private routing service is unavailable.

## Private AI Inference

The `local-ai` Compose profile is an optional **GPU-only** OpenAI-compatible vLLM service. On a VPS with the NVIDIA Container Toolkit installed, set a private `AI_LOCAL_MODEL_API_KEY`, select an approved Llama/Qwen-class model in `AI_LOCAL_MODEL_MODEL`, then run `docker compose --profile local-ai up -d`. The service remains on the private Docker network and is not published through Nginx. AI tenant policies marked `sensitive` always select this local route, even when a hosted provider is configured as the tenant default. If the service is unavailable, the application blocks the sensitive request rather than falling back to a hosted model.

## MySQL Geospatial Architecture

This deployment remains **MySQL-only**. PostGIS is not used because it is a PostgreSQL extension and would require replacing or adding a second transactional database. GPS operations therefore persist tenant-scoped latitude and longitude evidence in MySQL and evaluate radius-based HCP and territory geofences with a server-side Haversine calculation. This produces distance, near/far, enter/exit, mileage, and idle-rule outcomes without introducing cross-database replication or weakening the existing tenant model. If future requirements need polygon topology, routing, or large-scale spatial joins, evaluate a separately governed PostgreSQL/PostGIS analytics service rather than altering regulated transactional records in place.

## Production MySQL 8.4 Validation

Before production go-live, run the migration with `docker compose run --rm migrate`. Then verify that MySQL registered the immutable-record guards using `docker compose exec mysql mysql -u root -p -e "USE <MYSQL_DATABASE>; SHOW TRIGGERS;"`. The result must include two triggers—one `BEFORE UPDATE` and one `BEFORE DELETE`—for each of `auditEvents`, `visitLogs`, `sampleTransactions`, and `electronicSignatures`.

Use a controlled non-production tenant record on the target MySQL instance to execute negative tests. First select one identifier from each affected table. Then issue an `UPDATE` and a `DELETE` against that identifier inside a disposable verification session. MySQL must reject every operation with the configured append-only message; roll back or discard the controlled data afterward. Record the migration output, trigger listing, rejection results, server timestamp/NTP status, image version, and operator identity in the deployment qualification evidence. Do not perform these negative tests against live regulated records.

## Compliance Architecture Boundary

The foundation applies strict application-side tenant predicates and role checks before tenant queries. Global super-admin operations use a separate procedure class and do not grant a tenant user cross-tenant access. Regulated visit logs, sample transactions, electronic signatures, and audit events have no update or deletion procedures. Corrections must use a newly inserted superseding or compensating record, while employee and tenant removal is represented by a lifecycle status transition plus a hash-linked audit event.

This architecture is designed to support later validation work, but **does not itself certify the deployment as compliant with 21 CFR Part 11**. Formal validation requires the customer’s controlled SOPs, risk assessment, access reviews, qualification evidence, deployment controls, training records, and retained validation documentation.

## Multi-Tenant Operations and Provisioning

The platform operator creates tenant companies only through the **Tenant Management** workspace, available exclusively to a `super_admin`. Provisioning creates a new tenant identifier, plan tier, region, first tenant administrator, default role definitions, and a hash-linked audit event in one transaction. The first administrator receives no platform-wide privileges; all tenant operations use that tenant identifier as a mandatory query predicate.

Use a unique DNS name or subdomain only as a routing convenience; it is not the tenant security boundary. Tenant separation is enforced by server-side tenant scope resolution, procedure role gates, foreign-key ownership, and audit evidence. Operators must use status lifecycle changes to suspend or archive tenant access rather than deleting tenant data. Before an operator changes a plan tier or tenant status, they must record a specific reason, which is included in the platform audit trail.

| Operator activity | Required control |
|---|---|
| Provision a company | Use the super-admin Tenant Management form; verify the generated tenant, admin, plan, and region. |
| Suspend a company | Use a documented reason and verify tenant users cannot invoke protected tenant procedures. |
| Rotate credentials | Rotate application, MySQL, JWT, and optional provider credentials through the VPS secret-management process; do not commit `.env`. |
| Apply a release | Take an encrypted backup, review migration SQL, apply migrations, run `pnpm check && pnpm test`, then retain the release/change-control evidence. |
| Review access | Run periodic tenant access reviews from the Compliance Review workspace and resolve findings under the customer’s SOP. |
