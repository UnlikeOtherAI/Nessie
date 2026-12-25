# Redeploying, and why it no longer takes the site down

> Chapter of [deployment.md](../deployment.md). Production images are built in CI, never on the host; host pulls and runs a health-gated blue-green rollout.

- **UOA authority cutover:** requires protected capability floor `2`, full holder stop proof, and verified capability-two source/images. Manual promotion: `/var/lib/nessie-deployment/promote-compatible-v2.sh` (older protected launchers refuse floor `2`). Follow [server-codex-retirement.md](server-codex-retirement.md); floor never substitutes for the reviewed migration digest.

## Runtime source revision

- Changed admin bundles receive an auto SemVer patch at verified-image startup (unchanged keep number); archive preserves tested bytes/hashes ([admin-releases.md](../standards/admin-releases.md)).
- Docker volume `nessie-admin-release-archive`: nginx publishes verified immutable objects before manifests at startup; shared across blue-green replicas, outlives containers, never delete during cleanup ([native-admin-cache.md](../standards/native-admin-cache.md)).
- `redeploy.sh` reads backend image `org.opencontainers.image.revision` → sets `NESSIE_SOURCE_REVISION` for API + worker (server-owned; identical-tree promotion preserves branch commit SHA; unlabelled local = unknown; failed metadata read stops deploy; existing claims never backfilled).
- `NESSIE_SERVER_SENTRY_DSN` (Actions Secret) sent over SSH stdin to `set-sentry-dsn.mjs` (atomic host `.env` update, no echo; empty removes; [error-reporting.md](../standards/error-reporting.md)).

## Redeploying a new version

- **Trigger & gate:** push to `main` or completed `CI` run wakes `.github/workflows/deploy.yml` (`main` first-parent history only, 100 commits × 100 completed CI runs). Picks **newest verified commit on `main`** (walks back past unverified or failed tips).
- **Verified means:** (1) own successful `push` CI run on `main`, OR (2) successful branch `push` CI run with **identical Git tree**, all 3 production images saved, verified `main` first parent, and no failed own `main` CI run. (Identical-tree images ship tagged with `main` SHA; OCI revision label retains branch commit.)
- **Anti-rollback / dedup:** automatic wake-up compares against newest successful `Deploy <sha> to Hetzner` job and skips candidates at or below it. Failed/cancelled/forked/non-`main` runs use ignored concurrency groups so they cannot evict pending eligible deploys. Shared lock `deploy-production` (`cancel-in-progress: false`) resolves eligibility after acquisition.
- **Run visibility:** titles show `Deploy — woken by green CI on <sha>`, `Deploy — manual dispatch`, or `No deploy — CI failure on main`. Ineligible wake-up ends green; zero verified commits on `main` is a **stall** (fails run). A waking trusted successful `push` `main` CI run proves its own SHA even if absent from run listing (push/manual dispatch carry none).
- **Manual:** **Run workflow** for `Deploy` from `main`. Same CI gate (never bypasses failed CI or promotes arbitrary UI ref), but ships even if already live. Routine promotion must not use direct host commands.
- **GitHub API metadata retries:** 10 s deadline per read (incl. body), max 3 attempts, 250 ms / 500 ms backoff, fresh deadline per attempt. Retries only timeout/deadline `AbortError` (`TimeoutError` reason); HTTP/JSON/other errors fail immediately. Exhaustion names path & limit; 2-min gate job cap. Tests: `scripts/deploy-gate.test.mjs`, `scripts/deploy-gate-request.test.mjs`.
- **Tree sync:** `rsync --delete` to `/srv/nessie` (excludes `.env`; Postgres/MinIO live in named Docker volumes), then `infrastructure/compose/redeploy.sh`. Uses `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_USER`. Rotate key: append pubkey to host `~/.ssh/authorized_keys`, update `gh secret set DEPLOY_SSH_KEY`.

| Secret / script (SSH stdin → host `.env`, never in tree/args/logs) | Contract |
| --- | --- |
| `LEDGER_PROXY_TOKEN` → `set-ledger-app-key.sh` | Required (fail-closed). Writes `LEDGER_PROXY_TOKEN` + `NESSIE_MODEL_API_KEY`; rejects equality w/ any other env value or sibling app key; removes retired `LEDGER_BILLING_READ_APP_KEY_NESSIE` |
| `DEEPSIGNAL_MCP_APP_KEY` → `set-*-app-key.sh` | Required (fail-closed); distinct principal |
| `DEEPWATER_EVENTS_SECRET` → `set-deepwater-events-secret.sh` | Optional; absent removes, malformed fails |
| `NESSIE_COMPANIES_HOUSE_API_KEY` → `set-companies-house-api-key.sh` | Optional; absent removes, malformed fails |
| `NESSIE_REMEMBER_SECRET` → `set-remember-secret.sh` | Required (API/worker refuse boot without it). Post-rollout pairing check in worker ([agent-memories.md](../standards/agent-memories.md#the-pairing-check)): broken pairing fails deploy; unreachable service warns only |
| `NESSIE_BOARD_GITHUB_CLIENT_ID` + `_SECRET` → `set-github-board-credentials.mjs` | Both missing removes pair; partial/malformed preserves file & fails. Skipped if tree predates installer ([configuration.md](configuration.md#project-board-sources)) |
| `NESSIE_SERVER_SENTRY_DSN` → `set-sentry-dsn.mjs` | Optional; empty removes |
| `ensure-encryption-key-ring.sh` (in `redeploy.sh`, pre-migration) | Generates distinct at-rest root + active opaque version for older hosts; keeps old signing root as `NESSIE_ENCRYPTION_LEGACY_KEY`. Partial ring fails before migrations; no echo. Post-deploy rotation: [configuration.md](configuration.md#at-rest-encryption-rotation) |
| `ensure-internal-service-secret.sh` (in `redeploy.sh`, pre-migration) | Generates `NESSIE_INTERNAL_SERVICE_SECRET` once if absent; fails if <32 chars; no echo. Watches `nessie-worker` 30 s post-recreate and fails w/ last log lines if restarting |

### Images are built on GitHub, never on the production host

- **CI `Production Image` matrix:** builds only input-changed images. On `main`, unchanged images reuse a trusted successful ancestor run (`scripts/ci-baseline.mjs` + `scripts/reuse-ci-image.mjs`): retrieves unexpired archive, verifies revision label, runs metadata-only Docker build to stamp current revision/tag (no compile/install), saves archive in current run.
  - On Build1, verified `refs/heads/main` archives stage into `/var/cache/nessie-forgejo/verified-production-images/` (max 3/image) and mount ro at `/cache/nessie-ci-verified-images/` (non-symlink/owner/provenance/SHA-256/size + `/actions/runs/{run_id}` re-verified).
  - Missing/untrusted/corrupt/expired baseline rebuilds afresh; root inputs & nightly audits force fresh builds; untrusted metadata/mismatched labels/failed downloads fail leg; unaffected branch legs skip explicitly.
- **Artifacts:** `production-image-{app,admin,web}` (retention 3 d `main`, 1 d branch; purged sooner). Branches never push to registry; only `main` refreshes `type=gha` build cache. Identical-tree branch promotion requires all 3 images saved.
- **Admin build:** `NESSIE_SENTRY_DSN` → `VITE_SENTRY_DSN` written into `index.html` (absent = off; never Kilomayo key). Dockerfile runs `build:image` (prints first-download size, never fails on budget; fails on deadlocking locale chunk; [build-and-release.md](../standards/build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)).
- **Web build:** `NESSIE_WEB_SENTRY_DSN` → `VITE_WEB_SENTRY_DSN`.
- **Promotion:** Deploy `build` downloads from selected trusted CI run ID, checks revision label (gated SHA or branch commit on tree promo), pushes `ghcr.io/unlikeotherai/nessie-{app,admin,web}:<sha>` without recompiling. Missing/expired/mismatched artifact fails (rerun CI; `scripts/promote-ci-image.mjs` declares contract; older ancestors use legacy build path).
- **Pull:** Deploy `deploy` authenticates host to GHCR via short-lived `GITHUB_TOKEN`, sets `NESSIE_IMAGE_TAG` (unset = manual/first-deploy local build fallback; compose uses `${NESSIE_APP_IMAGE:-nessie-app:latest}`, `_ADMIN_`, `_WEB_`), passes `SENTRY_RELEASE` (app build SHA) and `SENTRY_ENVIRONMENT=production`. Worker gets 50 s drain grace. Post-deploy reclaim removes tagged Nessie release images other than current.

### Artifact storage

- `.github/workflows/purge-artifacts.yml` (hourly, `scripts/purge-artifacts.mjs`; manual default = dry run).
- **Keep:** (1) prod images of 5 newest successful `main` CI runs; (2) branch run images matching a `main` commit tree above newest own-verified commit; (3) `main` images <6 h old; (4) branch images <2 h old.
- **Delete:** older prod images; Docker build records >3 h (`DOCKER_BUILD_RECORD_UPLOAD: false`); desktop/release/other artifacts >48 h. Every `upload-artifact` step must set `retention-days` (`scripts/purge-artifacts.test.mjs`).
- **Rate-limit cap:** max 500 deletions/run (largest first); stops when 300 `GITHUB_TOKEN` requests remain.

### The deploy's SSH connections retry, its remote commands never do

- Deploy's `Set up SSH` step writes retry helper to `$RUNNER_TEMP` (from workflow file, not checked-out SHA). Retries exit `255` only with growing backoff; returns all other codes immediately so `redeploy.sh` never re-runs after failing. `--stdin-var` re-pipes stdin secrets per attempt.
- Host sshd: `/etc/ssh/sshd_config.d/10-nessie-startups.conf` (`MaxStartups 100:30:300`, `PerSourceMaxStartups 5`, `LoginGraceTime 30`). Avoid interactive SSH during deploys. Re-run: `gh workflow run deploy.yml --ref main`.

### Zero-downtime rollout (health-gated blue-green swap)

- **Codex retirement exception:** [server-codex-retirement.md](server-codex-retirement.md) — durable floor before mutation, stop all old holders, finish cleanup before admission; backups never authorize restoring legacy server Codex authority.
- **Swap:** `api`/`admin`/`web` scale to 2nd replica, poll healthcheck (`start_interval: 3s`), then `docker stop` (clean drain on `edge`) + `docker rm` old replica. Caddy targets pinned aliases `nessie-api`, `nessie-admin`, `nessie-web`. Unhealthy new replica is removed, old keeps serving, deploy exits red with logs.
- **Public-endpoint gate:** curls `https://api.nessie.works/api/health`, `https://nessie.works/login`, `https://nessie.works/` (5 attempts, 15 s timeout, 3 s wait); persistent failure exits non-zero.
- **Fixed names:** `nessie-postgres`, `nessie-minio`, `nessie-worker` keep `container_name` (never blue-greened; worker recreated in place). Public services have no `container_name` (`docker compose -f infrastructure/compose/docker-compose.prod.yml logs nessie-api`).
- **Locking:** `flock` on `/var/lock/nessie-redeploy.lock` (30-min wait). Protected launcher passes held fd; script verifies file identity & lock (accepts `/var/lock` → `/run/lock`; rejects closed, wrong, replaced, or competing fd).
- **Migrations:** run pre-swap; must remain backward-compatible with previous Prisma client (selects all scalars → `P2022`).
  - `scripts/lint-migrations.mjs` rejects `DROP COLUMN`, `DROP TABLE`, `SET NOT NULL` (parsed, ignoring comments/strings) unless listed in `api/prisma/deploy-incompatible-migrations.json`.
  - `redeploy.sh` checks pending listed migrations in `_prisma_migrations`; if any, drains all current + pre-rename API/worker containers before migrating (e.g. chat evidence, `20261203100000_document_publication_outcome` expiring pending `knowledge.page.publish` cards, single-active-draft cutover).
  - Prefer expand/backfill/contract across 2 releases (`20260911110000_project_team_inversion_expand`). Failed drained deploy leaves API/worker stopped — fix & roll forward (never roll old image onto new schema).
- **Reconcile (between migrations & swap):** `$COMPOSE run --rm --no-deps nessie-api pnpm --filter @nessie/api reconcile` (idempotent: seeds org default policy rules, protected-MCP & PA grants, sweeps expired refresh creds; non-zero fails deploy; [horizontal-scaling/overview.md](../standards/horizontal-scaling/overview.md) §5).
- **Streams & Caddy:** SSE/WS break on old replica exit (clients reconnect). Optional `/srv/infra/caddy/Caddyfile`: `lb_try_duration 10s` / `lb_try_interval 250ms`.
- **Admin SPA freshness (prod only):** browser, Tauri desktop (with second injected check), and older phones fetch `/` with `cache: no-store` on focus/visibility & every 5 min; reload on changed hashed assets. Current phone apps update via app release.

## Verifying

```sh
curl https://api.nessie.works/api/health                 # {"data":{"service":"api","status":"ok"}}
curl https://api.nessie.works/api/auth/providers
curl https://app.nessie.works/healthz                    # ok
curl https://nessie.works/healthz                        # ok
docker ps --filter name=nessie                           # all five healthy
docker logs nessie-worker 2>&1 | tail                    # "status":"ready"
```

### Security response headers

| Edge | Source | Headers |
| --- | --- | --- |
| API | `api/src/index.ts` (`onSend`) | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, `Cross-Origin-Resource-Policy: cross-origin` (no CSP; skips hijacked SSE) |
| Admin | `infrastructure/docker/admin-nginx.conf` | Baseline + `Permissions-Policy` denying `camera`/`microphone`/`display-capture` + enforcing CSP (`connect-src` for new origins; `script-src 'self' 'wasm-unsafe-eval'` for IronCalc WASM — never `'unsafe-eval'`, [spreadsheets.md](../standards/spreadsheets.md)) |
| Public web | `infrastructure/docker/web-nginx.conf` | Baseline + enforcing CSP; forms load only Nessie API embed script, no inline JS |

Check post-deploy with `curl -sI` on `https://api.nessie.works/api/health`, `https://app.nessie.works/`, and `https://nessie.works/`.

## Service names are nessie-prefixed, the project name is not

- All services in `docker-compose.prod.yml` use `nessie-*` (Compose publishes service names as network aliases; bare `api`/`worker` collide on shared `edge`/`db` networks).
- **Never set top-level `name:`** in `docker-compose.prod.yml`: project name is directory `compose`, so live DB volume is `compose_nessie_pgdata`. Renaming silently creates an empty volume.

### The one-time rename migration

- Idempotent `redeploy.sh` blocks (removable once all environments migrate): removes pre-rename `nessie-worker`/`nessie-infisical` before create; retires pre-rename `api`/`admin`/`web` after new replicas pass health checks.
