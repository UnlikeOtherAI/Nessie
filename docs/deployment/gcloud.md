# Google Cloud: Cloud Run topology

Chapter of [deployment.md](../deployment.md). Live prod is Hetzner ([redeploying.md](redeploying.md)).

## What is proven, and what is not

- **No live apply:** no GCP project; `infrastructure/terraform/` has not run `terraform fmt -check`, `validate`, `plan`, or `apply`.
- **GCS S3-interop untested:** `packages/runtime/src/storage/s3.ts` uses `@aws-sdk/lib-storage` multipart `Upload` on XML API. Smoke-test multi-GiB upload + signed download first (failure → native streaming GCS backend).
- **Worker pool unvalidated:** `google_cloud_run_v2_worker_pool` unchecked against provider download.
- **Proxy hop count placeholder:** measure against real LB (below).

## Topology

|Component|GCP|Notes|
|---|---|---|
|API|Cloud Run service, gen2, CPU always on, min 1, timeout 3600 s|Holds PG `LISTEN` + maintenance sweeps|
|Worker|Cloud Run **worker pool** (no ingress/port, always-on CPU)|Polls `queue_jobs`|
|Gateway|Cloud Run service, min 0|Optional stateless push relay|
|Migrations|Cloud Run job (same image, override)|Gates every rollout|
|Postgres|Cloud SQL PG 17, regional HA, private IP|pgvector on 17|
|Storage|GCS via S3-interop|Streaming S3 backend|
|Queue/realtime|Postgres|No Pub/Sub, no Redis|
|Ingress|External HTTPS LB, classic managed cert|API only; blocks `run.app`|

Admin/web SPAs not modelled (still Hetzner static images).

## The tree

`infrastructure/terraform/` (Pub/Sub & Redis modules deleted):

|Module|Holds|
|---|---|
|`network`|VPC, direct-VPC-egress subnet, private services peering|
|`database`|Cloud SQL PG 17, private IP, `max_connections`, backups, app password|
|`storage`|GCS bucket, SA, interop HMAC key|
|`secrets`|Secret Manager (4 generated+populated, rest empty)|
|`registry`|Artifact Registry Docker repo + cleanup|
|`iam`|Per-job SAs; optional deploy identity + GitHub OIDC (`deploy.tf`)|
|`service`|Reusable Cloud Run v2 service (API, gateway)|
|`worker`|Cloud Run worker pool|
|`job`|Migrate-and-reconcile job|
|`load-balancer`|Global IP, serverless NEG, backend service, URL map, cert, HTTP redirect|

### Inputs with no default

`project_id`, `region`, `environment`, `api_hostname`, `admin_public_url`, `cors_origins`, `ledger_public_url`, `uoa_base_url`, `app_image`, `gateway_image` (`terraform.tfvars.example` → git-ignored `terraform.tfvars`).

### Defaults worth knowing

|Variable|Default|Why|
|---|---|---|
|`db_tier`|`db-custom-2-7680`|`db_max_connections` + pgvector build without swap|
|`db_max_connections`|`200`|API replica = `2*poolMax+1` (21); fits 6 API, 4 workers, job, ops|
|`db_pool_max`/`_min`|`10`/`2`|Lower `poolMax` before adding replicas|
|`api_max_instances`|`6`|Bounded by `db_max_connections`|
|`api_min_instances`|`1`|Never 0 (`LISTEN` + sweeps)|
|`api_request_timeout_seconds`|`3600`|Cloud Run max; LB backend matches|
|`shutdown_timeout_ms`|`9000`|Services SIGKILL 10 s after SIGTERM (app default 25000)|
|`trusted_proxy_hops`|`1`|Fail-safe low|
|`storage_versioning`|`true`|Recoverable deletes|
|`storage_public_endpoint`|`https://storage.googleapis.com`|Signed-URL downloads + CORS for `cors_origins`; empty proxies via API|

### Measuring the trusted proxy hop count

`trusted_proxy_peers` (default loopback) limits which LB IPs/CIDRs count toward `NESSIE_API_TRUSTED_PROXY_HOPS` (rate-limit key + `request.ip`; low = shared bucket, high = spoofable).
1. Call echo endpoint from outside GCP; read `X-Forwarded-For` in Cloud Run log.
2. Count addresses appended after your client IP → set `trusted_proxy_hops`, apply.
3. Verify `/api/ops/health` rate-limiter keys on distinct client IPs.

## The environment each service gets

From `packages/config/src/index.ts` (`ConfigEnvMap` + direct `process.env`); full list [configuration.md](configuration.md). Extra: `extra_env` (plain), `managed_secret_env` + `injected_secret_env` (secret).

### Shared by the API, the worker and the migrate job

|Variable|Src|Note|
|---|---|---|
|`NODE_ENV`|plain|`production`|
|`NESSIE_MODE`|plain|`selfHosted` (`local` rejected)|
|`NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION`|plain|`2026-09`|
|`NESSIE_CONFIG_PATH`|plain|`/app/infrastructure/compose/nessie.config.json` (required for SSO; `auth.providers` has no env map; kept via `.dockerignore`)|
|`NESSIE_API_PUBLIC_URL`|plain|From `api_hostname`; throws outside `local` if unset|
|`NESSIE_ADMIN_PUBLIC_URL`|plain|MCP/comms OAuth redirects|
|`NESSIE_SHUTDOWN_TIMEOUT_MS`|plain|Within SIGKILL grace|
|`NESSIE_DB_POOL_MAX`/`_MIN`|plain|Per-process pool|
|`NESSIE_STORAGE_PROVIDER`/`_FORCE_PATH_STYLE`|plain|`s3`/`true` (path-style XML API)|
|`NESSIE_STORAGE_ENDPOINT`/`_REGION`/`_BUCKET`|plain|GCS interop|
|`NESSIE_STORAGE_PUBLIC_ENDPOINT`|plain|Browser-facing URL; enables signed-URL downloads (differs on private MinIO)|
|`NESSIE_STORAGE_SIGNED_DOWNLOAD_MIN_BYTES`|plain|Def 8 MiB; above → `302` signed URL on `GET /api/attachments/:id`|
|`NESSIE_MAX_UPLOAD_BYTES`|plain|Pins API multipart limit|
|`NESSIE_MODEL_PROVIDER`/`_BASE_URL`/`_SERVICE_ID`/`_NAME`|plain|`_BASE_URL=<ledger_public_url>/v1/openai`|
|`NESSIE_EMBEDDING_PROVIDER`/`_SERVICE_ID`/`_MODEL`|plain|Unset → lexical-only memory/`kb_search`|
|`NESSIE_LEDGER_IMAGE_PURPOSE_API_ID`,`NESSIE_LEDGER_SEARCH_PURPOSE_API_ID`|plain|Optional (empty stripped)|
|`LEDGER_PUBLIC_URL`,`UOA_BASE_URL`|plain|Required|
|`INFISICAL_API_URL`/`_PROJECT_ID`/`_ENVIRONMENT`|plain|Optional|
|`NESSIE_TEAM_HOST_BASE_DOMAIN`|plain|Optional (cert constraint below)|
|`DATABASE_URL`,`NESSIE_DB_URL`|secret|Generated (identical)|
|`NESSIE_AUTH_SECRET`|secret|Generated; hard fail in `hosted`/`selfHosted`; keep stable|
|`NESSIE_ENCRYPTION_KEY_RING`|secret|Generated JSON ring ≠ `NESSIE_AUTH_SECRET`; keep old entries until rotation hits 0 conflicts|
|`NESSIE_STORAGE_ACCESS_KEY_ID`,`_SECRET_ACCESS_KEY`|secret|Generated HMAC|
|`NESSIE_MODEL_API_KEY`,`LEDGER_PROXY_TOKEN`,`DEEPSIGNAL_MCP_APP_KEY`,`UOA_BILLING_APP_KEY_NESSIE`,`UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE`,`UOA_CLIENT_SECRET`,`INFISICAL_SERVICE_TOKEN`,`NESSIE_WEBPUSH_PRIVATE_KEY`,`NESSIE_GITHUB_TOKEN`|secret|Operator-populated|

### API only

`NESSIE_API_HOST` (`0.0.0.0`), `NESSIE_CORS_ORIGINS`, `NESSIE_API_TRUSTED_PROXY_HOPS`, `NESSIE_API_TRUSTED_PROXY_PEERS`, `PORT` (Cloud Run-injected; leave `NESSIE_API_PORT` unset).

### Worker

Shared set only (no CORS/proxy trust); keeps `NESSIE_API_PUBLIC_URL` for PA `connector_authorize` redirects.

### Migrate job

API env + `NESSIE_MIGRATE_RESOLVE_ROLLED_BACK` (empty default) so missing vars fail at gate.

### Gateway

Plain: `NODE_ENV`, `GATEWAY_HOST`, `NESSIE_SHUTDOWN_TIMEOUT_MS`, `PORT` (`GATEWAY_PORT` unset), `gateway_extra_env` (`PUSH_APNS_KEY_ID`/`_TEAM_ID`/`_TOPIC`/`_ENV`, all-or-nothing). Secret: `GATEWAY_API_KEY` (req), optional `PUSH_APNS_P8`, `PUSH_FCM_SERVICE_ACCOUNT`. Gateway SA has no DB URL.

## First apply

Revisions referencing versionless secrets never become Ready:
1. Create private versioned GCS state bucket; run `cd infrastructure/terraform && terraform init -backend-config="bucket=<state-bucket>"`.
2. Fill `terraform.tfvars` (any existing `app_image`/`gateway_image`; workflow owns tags thereafter).
3. `terraform apply` (creates empty secret containers; API wires generated secrets only).
4. `terraform output secrets_needing_versions` → for each used secret: `printf '%s' "$VALUE" | gcloud secrets versions add <secret-id> --data-file=-`.
5. Add var names to `injected_secret_env` / `injected_gateway_secret_env`; re-apply.
6. Point DNS `api_hostname` → `terraform output api_load_balancer_ip`; check cert: `gcloud compute ssl-certificates describe "$(terraform output -raw api_certificate_name)" --global`.
7. Read bootstrap token from API logs → `<admin_public_url>/bootstrap?token=<token>` ([first-deploy.md](first-deploy.md)).
8. Smoke-test multi-GiB upload + browser `fetch()` download > `NESSIE_STORAGE_SIGNED_DOWNLOAD_MIN_BYTES` (`302` + CORS). Clear `storage_public_endpoint` to restore proxying.

Migrations create `vector`, `pg_trgm`, `pgcrypto` (app user has `cloudsqlsuperuser`).

## The migrate job, and escaping a stuck migration

`infrastructure/gcloud/migrate-entrypoint.sh`: repair → `prisma migrate deploy` → App Store seeds → `pnpm --filter @nessie/api reconcile` (mandatory per [horizontal-scaling/overview.md](../standards/horizontal-scaling/overview.md) inv. 5: boot only connects/listens; policies, protected-MCP/PA backfills, credential sweep run here). Deploy gates on `gcloud run jobs execute --wait`.

### When a migration parks the deployment

Failed migration causes **P3009** ([upgrade-paths.md](upgrade-paths.md)). Shares `RESOLVABLE_FAILED_MIGRATIONS` with `redeploy.sh` + one-shot CSV override (verify not half-applied):
```sh
gcloud run jobs execute <prefix>-migrate --region <region> --wait \
  --update-env-vars NESSIE_MIGRATE_RESOLVE_ROLLED_BACK=<migration_name>
```

## The deploy workflow

`.github/workflows/deploy-gcloud.yml`: `workflow_dispatch` only (at cutover add push trigger & retire `deploy.yml`). WIF auth (no SA keys); `preflight` requires `GCLOUD_DEPLOY_ENABLED=true` + vars (last 2 outputs need `github_repository` in tfvars): `GCLOUD_PROJECT_ID`, `GCLOUD_REGION`, `GCLOUD_WORKLOAD_IDENTITY_PROVIDER` (`workload_identity_provider`), `GCLOUD_DEPLOY_SERVICE_ACCOUNT` (`deploy_service_account_email`), `GCLOUD_ARTIFACT_REPOSITORY`, `GCLOUD_SERVICE_PREFIX`, `GCLOUD_API_HOSTNAME`, `GCLOUD_GATEWAY_ENABLED`.

Order: build/push Artifact Registry → migrate job → API `--no-traffic` (waits `/api/health/ready` `SELECT 1`) → worker pool → shift traffic → verify public URLs (`INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER` prevents pre-shift external test) → rollback to pre-run revision on fail. **DB is never rolled back** (forward-only).

## Constraints and known gaps

- Per-org team hostnames ([standards/team-hosts.md](../standards/team-hosts.md)): classic cert lacks wildcards; needs Certificate Manager + DNS auth.
- No managed pooler (breaks PG `LISTEN`); size with `max_connections` + `NESSIE_DB_POOL_MAX`.
- 10 s SIGKILL after SIGTERM → `shutdown_timeout_ms=9000`; worker uses worker pool (60 s checkpoint budget).
- Admin/web unmodelled; Infisical stays external ([why-these-choices.md](why-these-choices.md)).

## Cutover

Per [../standards/horizontal-scaling/overview.md](../standards/horizontal-scaling/overview.md): soak 2 Hetzner replicas → staging GCP → `rclone` MinIO→GCS (stable keys) → continuous DMS PG migration (`CREATE EXTENSION vector` verified first) → switch DNS → keep Hetzner warm for rollback.
