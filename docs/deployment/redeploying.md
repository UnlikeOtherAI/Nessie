# Redeploying, and why it no longer takes the site down

Chapter of [deployment.md](../deployment.md). Forgejo CI builds the production
images. The host pulls them and checks service health and public endpoints
during the blue-green rollout. See [Forgejo production deployment](../standards/forgejo.md#deploying-production)
for the live services, logs and manual recovery commands.

UOA authority cutover requires protected capability floor `2`, the full holder
stop proof and verified capability-two source/images. Supported manual promotion
uses `/var/lib/nessie-deployment/promote-compatible-v2.sh`; older protected
launchers remain installed and refuse floor two. Follow
[credential-authority cutover](server-codex-retirement.md) before reviewed identity
cleanup. The floor never substitutes for the reviewed migration digest.

## Runtime source revision

Changed admin bundles receive an automatic SemVer patch number when the verified
image starts; unchanged bundles retain their number. Allocation lives in the
durable archive and preserves the tested image's application bytes and integrity
hashes. Minor/major declarations, retry recovery and backup requirements follow
[admin release versions](../standards/admin-releases.md).

The admin's native release archive is the explicit Docker volume
`nessie-admin-release-archive`. Each nginx image publishes its verified immutable
objects before its manifests at startup; blue-green replicas share the volume.
It contains public application bytes, outlives retired containers, and must not
be removed during worktree or image cleanup. See
[native admin caching](../standards/native-admin-cache.md) for selection and repair. The desktop app and phones
from before the app core read it.

After verifying the backend image, `redeploy.sh` reads its
`org.opencontainers.image.revision` label and supplies it to the API and worker
as `NESSIE_SOURCE_REVISION`. Evaluation claims record that server-owned value.
The image tag, client request and release checkout cannot supply it. An
identical-tree promotion retains the source image's revision, which may name
the verified branch commit rather than the main commit used for its tag.
An unlabelled local image leaves the value unknown; a failed metadata read
stops deployment. Existing claims are never backfilled with a later revision.

Server error reporting uses `NESSIE_SERVER_SENTRY_DSN` from Actions Secrets.
Deploy sends it over SSH stdin to `set-sentry-dsn.mjs`, which atomically updates
the host-only Compose environment without printing it. An empty secret removes
that setting. See [error reporting](../standards/error-reporting.md).

## Redeploying a new version

On Forgejo, the [merge queue](../standards/forgejo.md#the-merge-queue) runs CI
on a candidate before `main` moves to it, and the build-1 publisher checks for
a qualifying revision every minute. In the archived GitHub workflow, a push to `main` or a
completed `CI` run woke `.github/workflows/deploy.yml`. Both use the same
gate to pick the **newest commit on `main` that CI has verified** — the tip when
the tip is verified, otherwise the newest verified ancestor under it. It then
checks out that SHA, downloads its images from the selected successful CI run,
tags, syncs and promotes them. A failed, cancelled, forked, wrong-branch or
stale CI event cannot promote an image, and a commit that is not on `main`'s
first-parent history is never a candidate however green its CI — including a
branch commit a merge brought in.

A commit on `main` is verified in one of two ways:

- **Its own run:** a successful `push` CI run for that exact SHA from this
  repository. On Forgejo this is the merge queue's run on the candidate: the
  same commit, checked on `queue/main` or `queue/full` before `main` moved to
  it.
- **Its tree:** a successful `push` CI run on a branch of this repository
  whose head commit has the **identical Git tree**, that saved all three
  production images, and whose main commit's first parent is itself verified.
  A tree ID names every byte of the content, so that run checked exactly what
  `main` holds; the parent condition covers what branch CI's `--affected`
  scope left out. A commit whose own main CI run **failed** is never verified
  through a branch.

An identical-tree merge with all three branch image artifacts can ship on its
push, without waiting for main CI. Branch image builds are now scoped to their
inputs, so that fast route is available only when the branch built all three.
Merging `main` into the branch before merging, and letting its CI finish, can
make the tree identical. The images promoted are the branch run's, published
under the `main` SHA; their OCI revision label still names the branch commit
that built them.

An automatic wake-up never ships the commit that is already live, nor anything
older: the gate reads the SHA the newest successful deploy job shipped (its
job name, `Deploy <sha> to Hetzner`) and declines a candidate at or below it on
`main`, so a tree-verified merge is not redeployed when its own CI completes,
and a delayed older event never rolls production back. A manual dispatch
always ships.

The candidate list is one page of `main`'s history against one page of
completed CI runs (100 each), so a verified commit older than either page is
not reached back for; production waits for the next green CI instead.

The `deploy-production` lock stays serialized with `cancel-in-progress: false`.
GitHub retains the newest *event* while a run is pending, which may be a
delayed CI completion for an older commit. Failed, cancelled, untrusted and
non-`main` events use per-run ignored groups, so they cannot evict an eligible
pending deploy. Resolving eligibility after the shared lock is acquired prevents
the remaining queue inversion: an older successful event still promotes the
newest verified commit at the moment the lock is held, not the one its own
payload names.

**Why it walks back from the tip.** Requiring the tip *itself* to be verified
stalls production outright under merge traffic: the tip moves again before its
own CI finishes, so no deploy ever finds a green tip. On 2026-09-18 production
sat on `628068308` from 07:58 while six later Deploy runs reported success
having built and shipped nothing, and merged, CI-green commits waited hours.
Walking back keeps every safety property — the promoted SHA is on `main` and
has its own green trusted CI push run — and gives up only the pretence that
production always runs the very tip. A tip whose CI **failed** does not block
the last good commit from shipping.

**A run that promotes nothing is visible.** The run title says which case it is
before you open it (`Deploy — woken by green CI on <sha>`, `Deploy — manual
dispatch`, or `No deploy — CI failure on main`), the gate writes the decision
and the promoted SHA to the run summary, and the deploy job is named for the
SHA it ships. An ineligible wake-up — a failed CI, another branch, a foreign
repository — is ordinary and ends green. Getting past those checks and still
finding nothing verified anywhere on `main` is a **stall**, and the gate fails
the run on it: that state must never again be reported as a successful deploy.

**The wake-up is evidence too.** A completed `CI` run that woke the gate, once
checked as a trusted, successful `push` run on `main`, counts as that commit's
own run even when GitHub's run listing does not show it. On 2026-09-29 three
wake-ups in an hour failed as stalls (`no commit on main has a successful
trusted CI push run`) — one of them for the tip's own green CI — because the
listing came back with no verified commit at all, while the event that woke the
gate was itself the proof. It proves only its own SHA and never picks what
ships: the candidates stay `main`'s history, newest first, and an older
completion arriving late walks back from the tip to the commit it can prove,
never past what is live. A push or a manual dispatch carries no CI run, so an
empty listing there is still a stall.

**Metadata request deadlines recover within the gate.** Each read-only GitHub
API request keeps its 10-second deadline, including response-body consumption.
A deadline timeout gets at most three attempts with 250 ms and 500 ms pauses
and a fresh deadline per attempt. Exhaustion names the API path and attempt
limit; it never supplies metadata or makes a commit eligible. A response-body
`AbortError` qualifies only when that attempt's own signal is aborted with a
`TimeoutError` reason. HTTP errors, invalid JSON, non-deadline cancellation and
other transport errors are not retried. Existing
optional-read behavior remains unchanged; required branch/history/main-CI reads
still fail the gate on exhaustion. The two-minute gate job limit is unchanged.

On 2026-10-15 Deploy `38773891919` failed during metadata collection after
10.318 seconds, before publication or deployment. Its old error omitted the
endpoint, so it establishes a request deadline failure but cannot identify which
required read timed out. Deploy has no scheduled retry: a subsequent main push
or completed main CI run wakes the same gate again. This request recovery does
not dispatch another workflow or retry any publication or remote command.
Focused policy regressions live in `scripts/deploy-gate.test.mjs`, which also
imports the transport cases in `scripts/deploy-gate-request.test.mjs`.

**Manual:** use **Run workflow** for `Deploy` from `main`. It uses the same CI
gate and does not promote the UI-selected revision or bypass a
failed/cancelled CI run; unlike an automatic wake-up it ships even when the
commit is already live. Routine production promotion must not use direct host
commands.

After the gate, the workflow rsyncs the proven tree to `/srv/nessie` and runs
`infrastructure/compose/redeploy.sh` over SSH. The workflow authenticates with
the `DEPLOY_SSH_KEY` repo secret (a dedicated key in the host's
`~/.ssh/authorized_keys`); host/user come from the `DEPLOY_HOST` / `DEPLOY_USER`
secrets. The dedicated `LEDGER_PROXY_TOKEN` and `DEEPSIGNAL_MCP_APP_KEY`
Actions secrets are sent only over SSH standard input to the matching
`infrastructure/compose/set-*-app-key.sh` validator. Each validator atomically
updates the host-only Compose `.env`; neither secret enters the synced tree,
command arguments, or workflow output. `set-ledger-app-key.sh` writes the same
Nessie-specific caller credential to `LEDGER_PROXY_TOKEN` and
`NESSIE_MODEL_API_KEY`, rejects equality with every other configured
environment value, and never accepts a sibling app's key. The workflow fails
closed when any active dedicated key is missing or malformed. The retired
`LEDGER_BILLING_READ_APP_KEY_NESSIE` value is removed from the host `.env` by
the Ledger installer because raw reporting is now UOA-only. The Ledger caller,
DeepSignal caller, UOA, session, webhook, and sibling-product keys are separate
principals, not fallbacks. The two optional keys, `DEEPWATER_EVENTS_SECRET`
(DeepWater's research events to Nessie) and `NESSIE_COMPANIES_HOUSE_API_KEY`
(the UK company register a number application is prefilled from), go the same
way through `set-deepwater-events-secret.sh` and
`set-companies-house-api-key.sh`: installed when the Actions secret is set,
removed from the host `.env` when it is not, and never a reason to fail the
deploy unless malformed.

`NESSIE_REMEMBER_SECRET`, the secret Nessie shares with its memory service,
is required: `set-remember-secret.sh` installs it the same way and fails the
deploy when it is absent or malformed, because the service's address is pinned
in `docker-compose.prod.yml` and an API or worker that has the address without
the secret does not start. After rollout `redeploy.sh` runs the pairing check
in the worker container ([agent memories](../standards/agent-memories.md#the-pairing-check)).
A broken pairing fails the deploy. A memory service that does not answer is
reported as a warning and the deploy stands: nothing in the deploy caused it,
and it recovers without one.

GitHub board OAuth uses the repository Actions secrets
`NESSIE_BOARD_GITHUB_CLIENT_ID` and `NESSIE_BOARD_GITHUB_CLIENT_SECRET`.
`set-github-board-credentials.mjs` receives the pair through the same SSH stdin
transport before image promotion. Both missing removes the managed pair; a
partial or malformed pair preserves the existing file and fails deployment.
The workflow skips this step when the verified tree predates the installer.
See [project board sources](configuration.md#project-board-sources).

Before images, migrations, or a replacement container start, `redeploy.sh`
runs `ensure-encryption-key-ring.sh` against the host-only Compose `.env`.
For an older host it generates a distinct at-rest root, writes an active opaque
version and retains the old signing root only as `NESSIE_ENCRYPTION_LEGACY_KEY`;
it never prints either value. A partial ring fails the deploy before migrations.
After the new API and worker are serving, follow the operator-only rotation
procedure in [configuration.md](configuration.md#at-rest-encryption-rotation):
run the command, verify/retry to zero conflicts, then remove the legacy root.

In the same place `redeploy.sh` runs `ensure-internal-service-secret.sh`: the
standalone worker presents `NESSIE_INTERNAL_SERVICE_SECRET` to every API
replica on its local-inference channel and refuses to start without it
([configuration.md](configuration.md), "Worker ↔ API internal channel"), so the
script generates the value on the host once when the `.env` lacks it, keeps a
configured one, fails on one shorter than 32 characters, and never prints it.
The worker has no HTTP surface, so after `nessie-worker` is recreated the
script watches the container for thirty seconds and fails the deploy, with the
worker's last log lines, if it is not still running without a restart. The
first deploy that required the secret (2026-10-12) had passed every gate with
the worker in a restart loop, because only the API answered health checks.

The workflow rsyncs with `--delete` so files removed from the repo don't linger
on the host and get compiled into the image (a stale `api/src` copy left by the
mcp-manage extraction broke every build until this was added). rsync never
deletes excluded paths, so `infrastructure/compose/.env` (and any `.env`) is
preserved apart from that explicit single-key update, and the Postgres/MinIO
data live in named Docker volumes outside the synced tree.

### Images are built on GitHub, never on the production host

CI's `Production Image` matrix builds only images whose inputs changed, on
branches and main. Main compares with a trusted successful ancestor run of the
same workflow (`scripts/ci-baseline.mjs`: GitHub's workflow-runs API on GitHub,
and Forgejo's `/api/v1/repos/{owner}/{repo}/actions/runs` API on Build1);
for an unchanged image, `scripts/reuse-ci-image.mjs` retrieves that baseline's
unexpired archive (via `gh run download` on GitHub, or on Build1 from the
publisher-seeded, root-owned read-only mount
`/cache/nessie-ci-verified-images/` after verifying non-symlink/non-writable
ownership, publisher provenance metadata, SHA-256/size, and re-verifying the
baseline run against Forgejo's `/actions/runs/{run_id}` endpoint), verifies its
revision label, and performs a metadata-only Docker build to set the current
revision label and tag. It runs no source compilation or dependency
installation. The resulting archive is saved in the current run, so Deploy and
`production/publish.py` still receive all three exact-SHA artifacts without
changing their gates or needing an older run's artifacts at deploy time. On
Build1, `production/publish.py` stages verified `publish-images.yml`
`refs/heads/main` archives into `/var/cache/nessie-forgejo/verified-production-images/`
(bounded to three unexpired entries per image) nonfatally so PR jobs never have
write access to reusable image metadata or bytes.
Missing, untrusted, corrupted, or expired baseline archives cause that image leg to build
afresh using the shared Turbo and BuildKit caches; untrusted run metadata,
mismatched labels, or failed downloads fail the leg. Root inputs, nightly
audits, and an unavailable verified baseline force fresh builds. On a branch, an
unaffected image reports an explicit skip. Built images are exported with an
exact-SHA tag and OCI revision label and saved as `production-image-{app,admin,web}`
artifacts for 3 days on `main` or 1 day on a branch — a ceiling only;
[the purge](#artifact-storage) deletes them much sooner. A branch run can take the
identical-tree promotion path only when it saved **all three** images; otherwise
Deploy waits for main CI to save all three built or reused artifacts. Nothing from a branch is pushed to a
registry. Only main refreshes the per-image `type=gha` build cache.

The admin image receives `NESSIE_SENTRY_DSN` from the repository Actions secret
as `VITE_SENTRY_DSN` during both CI and the legacy Deploy build. The build
writes the public ingestion DSN and the release onto the entry document
(`index.html`), where the scripts read them; the scripts themselves hold
neither. An absent value leaves error reporting off; it must not be replaced
with a Kilomayo project key.

The admin image measures its first download and prints it, and never fails on
its size: the Dockerfile builds the admin with `build:image`. Size is decided
in CI's Build check, where a branch is compared with `main`, and a `main` run
over its budget reports in a GitHub issue instead of failing. An image that
failed on size held every deploy on 23 November 2026 for 15 kB the commits
being built had not added. The image still fails on a locale chunk that would
deadlock the first render. See
[hosted admin delivery](../standards/build-and-release.md#hosted-admin-delivery-and-the-bundle-budget).

The public web image receives its own optional `NESSIE_WEB_SENTRY_DSN` as
`VITE_WEB_SENTRY_DSN`. The hosted browser builds tag events with the image build's
source revision and production environment.


Deploy's `build` job downloads from the **selected trusted successful CI run
ID**, which can differ from the event that woke Deploy. It loads each image,
checks its revision label against the commit that run built (the gated SHA, or
for a tree-verified promotion the branch commit), and pushes that same image to
`ghcr.io/unlikeotherai/nessie-{app,admin,web}:<sha>` under the gated SHA
without recompiling.
A missing, expired or mismatched artifact fails promotion; rerun CI for that
SHA to regenerate expired artifacts. Full CI reruns replace the same named
artifacts; failed-job reruns reuse the images that already passed in that run.

For verified ancestors predating `scripts/promote-ci-image.mjs`, Deploy retains
the original build path. That file's presence declares the artifact contract:
new revisions never rebuild silently when an artifact is unavailable.

The `deploy` job then logs the host into GHCR with the run's own
short-lived `GITHUB_TOKEN`, and `redeploy.sh` **pulls** those images.
The workflow supplies the app image's build SHA as `SENTRY_RELEASE` and
`production` as `SENTRY_ENVIRONMENT` to Compose. For an identical-tree
promotion, the API and worker report the branch build SHA even though the
registry tag names the gated main commit. Compose gives the worker 50 seconds
to drain, settle, tear down and flush fault reports on shutdown.

### Artifact storage

The three images of one CI run are about 800 MB, every branch push and every
merge saves them, and retention's shortest setting is a day — so retention
alone held three times the plan's Actions storage (175 GB against 50 GB on
2026-10-06, 80 GB of it main's seven days of images). `Purge Artifacts`
(`.github/workflows/purge-artifacts.yml`, hourly, policy in
`scripts/purge-artifacts.mjs`) deletes what nothing can use any more and
reports what it kept, what it deleted and the bytes freed in its run summary.
**Run workflow** defaults to a dry run.

Because a missing artifact fails promotion rather than rebuilding, it never
deletes:

- the production images of the **five newest successful `main` CI runs** — the
  gate promotes the newest verified commit, so the first of them is the one
  Deploy downloads and the rest are margin;
- a branch run's images while `main` holds a commit with that run's tree above
  its newest own-verified commit — the runs the identical-tree route can pick;
- a `main` image younger than 6 hours, whose run may still be going or be
  rerun into a success, and a branch image younger than 2 hours, whose merge
  may be about to land.

Everything else goes: older production images, Docker build records after 3
hours (their upload is switched off with `DOCKER_BUILD_RECORD_UPLOAD: false`),
and desktop, release and every other artifact after 48 hours. A new
`upload-artifact` step must set `retention-days`; `scripts/purge-artifacts.test.mjs`
fails on one that does not.

What this costs: a `main` commit older than those five runs can no longer be
promoted from its artifacts. The gate never chooses one — it ships the newest
verified commit and never rolls back — and rerunning CI for a SHA regenerates
its images. A merge that lands more than two hours after its branch's CI
finished waits for main's own CI instead of shipping on its push.

The purge shares the repository's hourly `GITHUB_TOKEN` request budget with
every other workflow, the deploy gate included, so one run deletes at most 500
artifacts, largest first, and stops while 300 requests remain.

This exists because building on the box was an outage. Each deploy ran a full
monorepo install+compile for three images on a host shared with ~40 other apps:
measured at load average 340 on 8 cores with 0% idle, during which
`api.nessie.works` and `app.nessie.works` timed out through Caddy — the
containers were healthy, the host simply had nothing left to answer with, and
SSH hung too. Pulling a finished image costs a network transfer and nothing
else.

`redeploy.sh` decides by `NESSIE_IMAGE_TAG`: set (always, from the workflow) →
pull; unset → build locally, the manual/first-deploy fallback only. The compose
services keep their `build:` blocks for that path, with
`image: ${NESSIE_APP_IMAGE:-nessie-app:latest}` (and `_ADMIN_`/`_WEB_`) so one
file serves both. Because every deploy pulls a distinct SHA tag and tagged
images are never *dangling*, the post-deploy reclaim explicitly removes Nessie
release images other than the one just deployed — otherwise the shared disk
grows by a full image per deploy.

### The deploy's SSH connections retry, its remote commands never do

Every `ssh` and the `rsync` in the Deploy job go through a retry helper the
job's "Set up SSH" step writes to `$RUNNER_TEMP` — in the workflow file, not
in the checkout, because the job checks out the gate's verified SHA, which
can be older than the commit carrying the workflow. It retries only exit 255 — ssh's own code for a
connection-level failure — with a growing pause, and returns any other code
at once, so a `redeploy.sh` that ran and failed is never run a second time.
A secret piped into a remote command is re-piped on every attempt
(`--stdin-var`), because a piped stdin is consumed by the first one.

The reason is the production host's sshd. On 2026-09-22 a brute-force wave
kept ten to fifteen unauthenticated connections pending against the default
`MaxStartups 10:30:100`, so sshd random-early-dropped new connections —
`kex_exchange_identification: read: Connection reset by peer` — and two
deploys in a row failed on their second connection with the images already
built. The host now runs `/etc/ssh/sshd_config.d/10-nessie-startups.conf`
(`MaxStartups 100:30:300`, `PerSourceMaxStartups 5`, `LoginGraceTime 30`);
the retry is what keeps a deploy alive when the wave outgrows that too. A
deploy that still fails this way is re-run with
`gh workflow run deploy.yml --ref main`, which uses the same exact-SHA gate.
Do not hold interactive SSH sessions to the host while a deploy is running:
they compete for the same startup slots.

### Zero-downtime rollout (health-gated blue-green swap)

Server Codex retirement is the deliberate exception: follow the
[credential-authority cutover](server-codex-retirement.md). Its external
compatibility floor is durable before mutation, all old credential holders
must stop, and cleanup must finish before admission. After the floor is armed,
backup rollback must never restore legacy credential authority; use a verified
compatible build and replay retirement offline before reopening.

`redeploy.sh` does **not** stop-then-start the public-facing services. For
`api`, `admin`, and `web` it scales the Compose service to a second replica
built from the just-built image, polls the new container's Docker healthcheck
(`start_interval: 3s` during startup, so readiness is detected within seconds
of the API actually serving), and only after it reports **healthy** retires the
old replica — sending `docker stop` first so the old container closes its
listening socket, drains in-flight requests cleanly over the `edge` network,
and drops out of Docker DNS on exit before `docker rm` removes it. Caddy targets
the pinned network aliases `nessie-api` / `nessie-admin` /
`nessie-web` (declared in `docker-compose.prod.yml`), which every replica
carries, so the edge proxy config never changes across deploys.

Consequences worth knowing:

- **A broken image cannot take the site down.** If the new replica never goes
  healthy, `rollout()` removes it, the old container keeps serving, and the
  script (and the Deploy workflow) fails red with the new container's logs.
- The script ends with a **public-endpoint gate** — it curls
  `https://api.nessie.works/api/health`, `https://nessie.works/login`, and
  `https://nessie.works/` through Caddy. Each endpoint has up to five attempts
  (with a 15-second response timeout and three seconds between attempts) to
  allow Caddy's upstream discovery to converge after the swap; a persistent
  failure exits non-zero, so a green deploy proves the site is actually up
  (previously a dead API could deploy "green" silently).
- These services have **no fixed `container_name`** (a pinned name cannot scale
  to two replicas); Compose names them `compose-api-1`-style, so read logs with
  `docker compose -f infrastructure/compose/docker-compose.prod.yml logs nessie-api`.
  `nessie-postgres`, `nessie-minio`, and `nessie-worker` keep their fixed names
  — they are never blue-greened (the worker is recreated in place; queued work
  waits out the gap).
- `redeploy.sh` takes a host-wide `flock` on `/var/lock/nessie-redeploy.lock`
  (30-min wait), so an out-of-band manual run cannot interleave with a Deploy
  workflow run. The protected launcher passes its held descriptor to the release
  script, which verifies the descriptor's file identity and lock. This accepts
  `/var/lock` resolving to `/run/lock`, while rejecting a closed descriptor,
  another file, a replaced lock file or a competing lock. The workflow
  additionally serializes its own runs through the
  `deploy-production` GitHub concurrency group; queued runs it shows as
  "cancelled" were subsumed by a newer run that deploys their commits too.
- Migrations normally run **before** the swap, while the old API is serving, so
  a schema change must remain compatible with the previous code for the length of
  the build+swap window. The generated Prisma client selects every scalar
  column, so a migration that drops a column or table, sets `NOT NULL`, or
  retypes a column breaks the previous release's replicas (P2022 on every query
  of the table; old worker jobs dead-letter with a deploy artifact as the
  recorded reason) from the moment it lands until the swap completes. The rule
  is enforced, not aspirational:
  - `scripts/lint-migrations.mjs` fails any migration in the tree containing
    `DROP COLUMN`, `DROP TABLE`, or `SET NOT NULL` that is not listed in
    `api/prisma/deploy-incompatible-migrations.json` (comments and string
    literals are parsed out, so prose never trips it).
  - `redeploy.sh` reads that same manifest and, while **any** listed migration
    is still pending in `_prisma_migrations`, drains every current and
    pre-rename API/worker container before Prisma runs, verifies none remain,
    and only then migrates and boots the compatible generation.

  The chat evidence upgrade uses this drain for both working context and saved
  checkpoint notes. An old worker can finish a card or approval as it shuts
  down. Migrating after that final write preserves the pending answer and the
  source information its continuation needs.

  The document publication cutover uses this same drain once. A previous API
  could publish a version-only approval while a newer API was starting. After
  the last old writer stops, `20261203100000_document_publication_outcome`
  expires pending `knowledge.page.publish` cards and closes undelivered legacy
  effects. Request a fresh review from the document for an expired card.
  Historical cards show a publication recorded by the old delivery or by an
  approval-linked audit for that page and version. A durable retry could find a
  changed or missing page after a previous attempt had already published it.
  Without a successful publication record the card shows that the result is
  unknown. The readout preserves the decision and its original note. A failed
  migration or boot requires a compatible roll-forward.

  The single-active-draft cutover also drains both services. The first draft
  revision migration replaces the unique version number constraint. The new
  replicas can then reuse draft IDs, with saves and publication reviews fenced
  by draft revision.

  When you genuinely need an incompatible migration, you have two options, and
  the lint failure message names both: split the change into
  **expand/backfill/contract across two releases** (see
  `20260911110000_project_team_inversion_expand`) so every intermediate schema
  serves both code generations — strongly preferred, because it keeps deploys
  zero-downtime — or add the migration to
  `api/prisma/deploy-incompatible-migrations.json` with the reason old clients
  break, accepting the deliberate maintenance gap while the deploy drains. If a
  drained deploy or the subsequent compatible boot fails, the script exits with
  the API and worker still stopped: do not roll an old image back onto the new
  schema. Fix and roll forward. A pre-retirement database backup may only be
  restored offline with the external floor retained, then retired and reconciled
  by a compatible build; it never authorizes restarting server Codex.
- **The reconcile job runs between the migrations and the swap**, as a one-shot
  `$COMPOSE run --rm --no-deps nessie-api pnpm --filter @nessie/api reconcile`.
  It seeds each organisation's default policy rules, backfills protected-MCP
  tool grants and Personal Assistant default grants, and sweeps expired refresh
  credentials — work every API replica used to do at boot, before it started
  serving. Boot now connects and listens
  ([standards/horizontal-scaling/overview.md](../standards/horizontal-scaling/overview.md) §5), so
  **skipping this step leaves a new organisation with no policy rules and
  deny-by-default answers.** Every step is idempotent and the job prints the
  rows it created; a redeploy that changes none of them reports zero. It exits
  non-zero on failure, which fails the deploy before the rollout starts.
- In-flight SSE/WebSocket streams to the old API replica break at retirement;
  the admin's stream-retry/refetch paths reconnect to the new one.
- Optional hardening: the nessie site blocks in `/srv/infra/caddy/Caddyfile` can
  carry `lb_try_duration 10s` / `lb_try_interval 250ms` in their `reverse_proxy`
  blocks so Caddy re-dials across the swap instant rather than surfacing a rare
  502 to whoever hits it at exactly that moment.

The admin SPA also runs a production-only freshness check: browser, Tauri
desktop, and older phone sessions fetch `/` with `cache: no-store` on
focus/visibility and every five minutes, and reload themselves when the served
`index.html` references different hashed assets than the loaded document. The
desktop shell injects the same check as a second layer. The current phone apps
load no admin page; they change with an app release.
Already-open sessions need one reload to receive the mechanism.

To rotate the deploy key: generate a new keypair, append the public key to the
host's `~/.ssh/authorized_keys`, and `gh secret set DEPLOY_SSH_KEY` with the
private key.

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

Both edges set baseline security headers:

- **API** (`api/src/index.ts`, `onSend` hook) — every JSON response carries
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, and
  `Cross-Origin-Resource-Policy: cross-origin` (so the admin, on a different
  origin, can read responses). No CSP — the API serves no HTML. The hook does
  not run for hijacked SSE streams, so realtime is unaffected.
- **Admin** (`infrastructure/docker/admin-nginx.conf`) — document responses add
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, HSTS, and a
  `Permissions-Policy` denying `camera`/`microphone`/`display-capture` (calls
  open in the selected provider, not inside the admin).
  The `Content-Security-Policy` is **enforcing** (not report-only): this origin
  holds session tokens and renders attacker-supplied email HTML. Update its
  `connect-src` if the admin gains a new outbound origin. `script-src` is
  `'self' 'wasm-unsafe-eval'` — the narrow token is what lets the IronCalc
  spreadsheet grid compile its WebAssembly, and dropping it back to `'self'`
  alone breaks every workbook on web and in both desktop shells
  ([docs/standards/spreadsheets.md](../standards/spreadsheets.md)). It does not
  permit `eval()` on JavaScript, and `'unsafe-eval'` must never replace it.
- **Public web** (`infrastructure/docker/web-nginx.conf`) — the site uses the
  same baseline document headers and an enforcing CSP. Its newsletter and
  contact forms load only Nessie's API embed script and send their fallback
  forms to that origin. Their generated JSON configuration is queued by the
  site's own bundle, so `script-src` does not allow inline JavaScript.

Verify after deploy: `curl -sI https://api.nessie.works/api/health`,
`curl -sI https://app.nessie.works/`, and `curl -sI https://nessie.works/`
should show the expected headers.

## Service names are nessie-prefixed, the project name is not

Every service in `docker-compose.prod.yml` is `nessie-*`. That is not style:
**Compose always publishes the service name as a network alias and gives no way
to suppress it.** A service called `api` therefore made this project answer to
the bare name `api` on the *shared* `edge` network, alongside five other
products doing the same — and Docker round-robins a duplicated alias, so
anything resolving `api` reached a random product. `worker` had the same
collision with `deepcrm-worker` on the shared `db` network.

Public traffic was never affected, because every Caddy upstream names a
specific alias (`nessie-api:5554`, `nessie-admin:80`). The hazard was
container-to-container calls.

**Do not "finish the job" by setting a top-level `name:` in the compose file.**
Compose namespaces *volumes* by project name too. This project's name is the
directory name, `compose`, so the live database is the volume
`compose_nessie_pgdata`. Renaming the project makes Compose look for
`<newname>_nessie_pgdata`, fail to find it, silently create an empty one, and
bring production up with an empty database. The old volume survives; the site
does not. A project rename needs a deliberate volume migration, not a one-line
edit. Container names are already collision-proof without it, since the service
half is unique (`compose-nessie-api-1`).

### The one-time rename migration

Compose identifies a container by its project+service *label*, not its image or
name, so the first deploy after the rename does not recognise the running
generation. `redeploy.sh` handles both consequences and is idempotent:

- `nessie-worker` and `nessie-infisical` pin `container_name`, and those names
  were still held by the pre-rename containers — Compose would have failed with
  "container name already in use". They are removed *before* anything is
  created.
- `api`/`admin`/`web` pin no name, so Compose would simply start a second
  generation and never retire the first, leaving two generations sharing the
  `nessie-*` aliases indefinitely. They are retired *after* the new replicas
  pass their health checks, so the swap stays zero-downtime.

Both blocks are labelled in `redeploy.sh` and can be deleted once every
environment has deployed past the rename.
