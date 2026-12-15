# Forgejo: pull requests, checks and deploys

Since 6 December 2026, pull requests open, get reviewed and merge on Forgejo at
<https://build1.unlikeotherai.com>, not on GitHub. The `UnlikeOtherAI` GitHub
organisation dropped to the free plan during a payment dispute and GitHub
Actions stopped starting any job, including jobs for self-hosted runners. Every
repository workflow is disabled.

GitHub still receives every push as a second copy. When the new
`UnlikeOtherAIUK` GitHub organisation exists, that copy moves there.

## Remotes

Set `origin` to fetch from build1. Push branches to build1 first and to
the GitHub mirror second. Each developer registers their own public SSH key on
build1 and checks the Forgejo username in the SSH greeting. Use your configured
SSH alias if your computer has keys for multiple Forgejo accounts.

```sh
git remote set-url origin ssh://git@195.242.153.21:2222/UnlikeOtherAI/Nessie.git
git config --local --replace-all remote.origin.pushurl "$(git remote get-url origin)"
git remote set-url --add --push origin git@github.com:UnlikeOtherAI/Nessie.git
git remote -v
```

Use your existing authenticated GitHub URL if the mirror uses HTTPS.

`nessie-computer` uses the same layout with its own repository path. When either
host refuses a push, `git push` exits non-zero even if the other host accepted
it. Read both results before you retry.

## Pull requests with `fj`

Use `fj` with the explicit host and repository. Check which Forgejo account
your CLI uses before opening a pull request.

```sh
fj -H build1.unlikeotherai.com pr create -r UnlikeOtherAI/Nessie \
  --base main --head <branch> --body-file <file> "<title>"
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n>
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n> comments
```

The `gh pr` commands and T3's GitHub pull request tools do not apply to these
pull requests. Put the Forgejo link in your handoff instead.

Do not merge a pull request yourself. `main` accepts pushes and merges from the
merge queue only, so `fj pr merge` is refused. The queue also copies `main` to
GitHub after each merge.

## The merge queue

A pull request that is ready merges by itself. Build-1 checks ready pull
requests together on top of `main`, and `main` moves only to a commit whose
checks passed. That commit is the one production deploys, with the images the
same run built, so nothing is checked a second time after the merge.

- **Ready means open into `main` and not a draft.** No approval is needed. A
  review that requests changes holds the pull request until a new push or a
  dismissal answers it.
- **Pushing a branch starts nothing.** Run focused checks through Bella while
  you work ([testing](testing.md#verification-scope)). The queue runs the full
  CI once, when the pull request is ready.
- **Keep a pull request out** with a draft title (`WIP:`) or the `hold` label.
  A hold on the pull request being checked stops its merge but not its run.
  Remove the hold and the queue picks that run up where it is, as long as
  the pull request, `main` and the queue branch have not changed since.
- **Check without merging** with the `check-only` label. The queue checks the
  pull request alone, on every new commit, after everything that can merge,
  and never merges it. Remove the label and it merges with the run it already
  has.
- **Send a fix ahead** with the `priority` label. It gets the primary lane
  to itself. A second candidate can keep checking on top of it while the
  priority fix runs.
- **A new commit ends the run of the old one.** That holds for a pull request
  in the batch being checked, for a `check-only` one, and for a held one whose
  run was still going. Another pull request's run is not touched.
- **A run that checks `main` itself always finishes.** A later push to `main`
  and a `priority` pull request both wait for it.
- **`main` moves only after production has finished deploying the `main`
  before it**, so every merge reaches production. A green candidate waits for
  that, and a hold in the meantime does not get it past.

The `merge-queue` status on the pull request says where it stands and links the
run.

| Status | Meaning |
| --- | --- |
| Queued | Another batch is being checked. Yours is in the next one. |
| Checks running | Your pull request is in the batch being checked, with the others it names. |
| Checks passed. Remove the `check-only` label to merge | The run passed and nothing was merged. |
| Checks passed. Waits for production to finish deploying `<sha>` | The run passed. `main` moves when production reports that commit deployed. |
| Merged as `<sha>` | `main` moved to the checked commit. The branch is deleted, unless it moved after the merge or another open pull request uses it. |
| Failed | The checks failed with your pull request alone on `main`. |
| Conflicts with main | The branch does not merge cleanly. |

A failed pull request gets the `queue-failed` label and a comment that names
the failed checks. Push a fix and it queues again. Remove the label to retry
the same commit, for example after a flaky check. A run on `queue/main` is
reported at its first failed job. A run on `queue/full` finishes first, so the
comment names every failing check.

When a batch of several pull requests fails, nobody is blamed yet. The queue
checks half of the batch again, and keeps halving until the failing pull
request is alone. The others merge on the way.

A batch holds at most eight pull requests, oldest first. A pull request that
becomes ready during a run waits for the next batch.

### What a candidate runs

The queue merges the batch onto `main` in its own clone and pushes the result
as the candidate. Three queue branches start PR CI:

- `queue/main` checks the primary batch on top of `main`'s verified tip.
- `queue/lane-2` runs a second candidate side by side on build-1 — either a
  waiting `check-only` pull request on `main`, or the next ready mergeable
  pull requests speculatively composed on top of `queue/main`'s tip. When
  `queue/main` merges, a speculative `queue/lane-2` promotes straight into
  the primary slot without restarting its CI run.
- `queue/full` runs every check. The queue uses it when `main`'s tip has no
  passed run: for `main` itself after installation or a direct push, and for
  pull requests on top of a `main` that failed its own checks.

PR CI candidates (`queue/*`) run only PR-relevant verification: scoped builds,
delta typecheck, lint, upgrade path, mock-LLM smoke, DB-free unit tests,
packed API DB shards, and affected package tests. Docker production images
and multi-instance smoke do not run on PR candidates; after `main` advances,
`publish-images.yml` builds only changed production images (reusing unchanged
images from the previous verified main run) with the shared Turbo cache and
uploads their artifacts for `production/publish.py`. Nightly `schedule` runs
on `main` still execute the full suite including all three Docker images and
multi-instance smoke.

On Build1, an image job that refreshes its BuildKit cache exports it to a fresh
directory. It uploads the image before rotating the cache inside the host mount.
A cache export or rotation failure can leave the next build with a colder cache.
The publisher requires the complete set of image artifacts.

Only an owner can push to `main` directly. After such a push the queue checks
`main` by itself on `queue/full` before it takes any pull request, so the push
reaches production without one and a failure is `main`'s alone. A `main` that
fails its own checks stays undeployed until it changes. Pull requests are then
checked in full on top of it, and one that fails there is checked again once
`main` passes. Being checked is not merging: `main` moves only after
production has deployed the `main` under it, and a failed `main` is never
deployed. So a repair of a failed `main` goes in by an owner's push, which
gives a new `main` that the queue checks by itself. An owner who pushes `main`
to the commit the queue is still checking makes that run `main`'s own: the
queue waits for it, records `main` as passed or failed when it ends, and starts
nothing over it in the meantime.

Each pull request in a candidate needs its own
[release note](release-notes.md). The check reads every merge commit the queue
made, so one note does not cover a batch.

Desktop and Windows-native checks are not part of a candidate. Build-1 has no
Windows runner. Check a desktop or Windows-native change through Bella before
you mark its pull request ready, or start `desktop-ci.yml` by hand where a
Windows runner exists.

Forgejo selects **Delete branch after merge** by default. Maxis checks GitHub every five minutes for copies of branches removed after a Forgejo PR merges into `main`. Cleanup starts with merges after the setting was enabled on 7 December 2026. It waits for the merge commit to reach GitHub `main` and deletes with a lease on the PR head. Protected branches, default branches and branches used by open PRs are retained. A branch that advanced on GitHub is kept. The Maxis scheduled task is `Nessie merged branch mirror cleanup`. Its script is [prune-merged-mirror-branches.py](../../infrastructure/forgejo/prune-merged-mirror-branches.py). It uses the signed-in user's existing Forgejo, GitHub and Git SSH access.

## Handoff and ownership

- **Hand off the PR at ready for review.** Open the Forgejo PR ready for review after self-review, and it enters the merge queue. Record scoped verification on the PR as results arrive, leave it linked, and stop any active PR watch before handoff. In T3 Code, stop the watch with `unwatch_pull_request`. Open a draft or add the `hold` label when the pull request must not merge yet. The assigned integration owner handles a failed queue check and review findings. Monitor after handoff only when the user explicitly asks for monitoring or assigns integration.
- **The `orchestrator` label transfers ownership.** Adding this label hands the PR from its author to the orchestrator taking it over. The claiming orchestrator leaves a PR comment identifying itself and the head it is taking over. The original author and every other agent must leave the PR, its branch and its verification runs alone while that ownership is active; do not push, edit or start duplicate checks on it.
- **Reclaim only after three hours without activity.** Another orchestrator may take over a labelled PR only after at least three hours without PR changes or verification activity, counted from the label/ownership claim or the latest activity, whichever is later. Commits, PR updates, comments, reviews, check results and verification progress reset that clock. A queued or running CI or verification job is active work even when no new commit has appeared. Check for that work and announce the new ownership in a PR comment before making changes; do not interrupt an active owner or discard unfinished work.

## Checks

Build-1 runs six Linux jobs at once, one in each slot, across up to two active
PR queue lanes (`queue/main` and `queue/lane-2`) plus post-merge
`publish-images.yml` runs on `main`. When the queue is idle, every slot after
the first two also takes the nightly run on `main`, which runs every check with
nothing replayed from a cache. Nothing else is run: a job queued for any other
branch waits until Forgejo cancels it as abandoned, after a day. A job that is
running when the queue replaces its candidate is stopped within 20 seconds, so
the new candidate gets the slot.

`next-ci-job.py` balances slots across active queue lanes (picking the lane
with fewer running slots first, and capping any single lane to 4 slots while a
sibling lane is still in `scope`/`build` so the sibling fans out immediately)
and prioritizes critical-path jobs (`scope`, `build`, `prepare-api-tests`,
`api-shards`, `team-admin-db`, `executor-tests`, `typecheck`, `unit-tests`,
`api-unit-tests`, `images`). Heavy compilers (`build`, `typecheck`, `images`)
can each peak near 9–11 GiB of build-1's 60 GiB, so at most two run at once
(`MAX_COMPILING = 2` in `next-ci-job.py`, capped to at most one per active lane
when two PRs run side by side). The remaining slots run lighter lint, schema
preparation, and test jobs in parallel. Run
`python3 infrastructure/forgejo/simulate_build1.py` to model build-1's
12-CPU / 60-GiB / 6-slot behavior for single PRs and two PRs side by side.
The 30-minute target covers PR verification. The model estimates queue
time and execution for the example changes. Check both runs' timestamps
on build-1 before reporting a measured result. Image publishing and
production rollout follow the merge.

A slot's engine uses a soft 6-CPU CFS cap (`--cpus=6`, `16 GiB` RAM) instead of
a hard 4-CPU cpuset pin so when only 1 or 2 PRs are active they burst across
all 12 host CPUs with zero stranded cores, while explicit `--test-concurrency`
and `TURBO_CONCURRENCY` prevent oversubscription when all six slots are busy.
Each slot engine bind-mounts `/var/cache/nessie-forgejo/local` at
`/cache/nessie-ci` (`turbo`, `compile-cache`, `tsbuildinfo`), giving jobs
local-NVMe Turbo task outputs, shared V8 compile caches, and incremental
TypeScript `.tsbuildinfo` persistence without localhost HTTP round-trips.
`Dockerfile.ci` bakes Node 24 and pnpm 10.22.0 into `nessie-ci-job:24.04` so
`.github/actions/setup-toolchain` skips per-job tool downloads on build-1.

Every slot shares one Actions cache. Installed dependencies, Turbo's task
outputs, image layers and recorded test passes that one job saves are restored
by the next job, whichever slot runs it. Each slot also keeps its own Docker
engine between jobs, so the job image and the database image are loaded once.

Open **Details** beside a check to see its steps and log. A yellow job can
be waiting for a slot or for a prerequisite. Optional jobs are skipped at the
job `if:` level so unaffected checks consume zero runner slots.

Type Check runs two compilers at once (`COMPILERS` in `ci.yml`) and restores
incremental `.tsbuildinfo` caches from `/cache/nessie-ci/tsbuildinfo` (or
Actions cache fallback); PR Build runs three concurrent tasks
(`BUILD_COMPILERS` in `ci.yml`) and warms the Turbo cache once before
downstream `typecheck` and test jobs fan out so no downstream job cold-compiles
the workspace. `prepare-api-tests` runs in parallel with `build`, migrates
PostgreSQL once without compiling workspace code, and uploads only the
pre-migrated `.turbo/nessie-migrated-schema.sql` snapshot (~300 KB).
Disposable CI Postgres containers are tuned via `scripts/tune-ci-postgres.sh`
(`fsync=off`, `full_page_writes=off`, `synchronous_commit=off`, `jit=off`).

### What build-1 keeps

Build-1 deletes what a finished run leaves behind. Its disk holds one current
copy of each thing a later run can reuse, and nothing of a build that was
discarded.

| Store | Kept | Deleted |
| --- | --- | --- |
| A slot's engine | The job image, the database image and BuildKit | A job's containers, volumes, networks and build cache, when the job ends |
| The shared Actions cache | Everything the last passed candidate's run used, and whatever was saved or used since | The rest, after each merge |
| Verified reusable main images | The three newest unexpired `publish-images.yml` `refs/heads/main` archives per image staged by `production/publish.py` under root-owned `/var/cache/nessie-forgejo/verified-production-images/` (`0755`/`0644`, mounted `:ro` at `/cache/nessie-ci-verified-images`) | Older, expired, invalid, orphan, symlink, and stale `.tmp-*` entries (pruned by `publish.py`) |
| Artifacts | A candidate's images and prepared API tests, for one day | Expired artifacts, every 30 minutes |
| The registry | The five newest published commits of each image | Older versions, and then the layers only they used |
| The host's Docker | The images of running services | Build cache, untagged images and copies of production images |
| Branches | A branch another open pull request uses | A merged pull request's branch |

Forgejo keeps an artifact one day less than its `retention-days`. A step that
asks for 1 gets an artifact that has already expired, and the next clean-up
deletes it while the run still needs it. Ask for at least 2.

Installed dependencies are in the shared cache, one entry for each lockfile.
An entry stays while candidates restore it, so a pull request that changes the
lockfile adds a second one, and the old one goes after the first merge that no
longer used it. Turbo outputs and image layers follow the same rule. Each
image also keeps its newest layer index and every layer that index names,
whatever their age.

For post-merge `publish-images.yml` builds on build-1,
`scripts/buildkit-local-cache.mjs` fingerprints each image's reusable base and
dependency inputs (`Dockerfile.<name>`, workspace manifests/lockfile/patches,
`api/prisma/`, and nginx assets) into `.nessie-base-key` inside the host NVMe
`buildx-<name>` cache. When the active cache already matches that fingerprint,
the build keeps `cache-from` and skips `cache-to` export and rotation. When a
base refresh is needed, multi-stage `admin`/`web` caches store uncompressed
builder layers while exporting standard `tar+gzip` (`compression-level=1`)
final image tarballs. The single-stage `app` image exports `gzip` level 1.
`actions/upload-artifact@v4` uses `compression-level: 0` so already-compressed
`image.tar` archives skip redundant deflate and inflate on upload and in
`production/publish.py`.

`clean-ci.py` applies the cache, registry and host rules. The queue starts it
after every merge, and `nessie-ci-clean.timer` every ten minutes. It deletes
cache entries only while no job runs, so it mostly does that part right after
a merge. `python3 clean-ci.py --dry-run` prints what it would delete, and
`journalctl -u nessie-ci-clean.service` what it did.

### Restoring the CI runner

The units, the job selector and the merge queue live in
[infrastructure/forgejo](../../infrastructure/forgejo). They target Forgejo 15's
SQLite schema on build-1. Forgejo assigns and updates each job through the
runner's `one-job --handle` protocol. A slot's engine is rootless, runs on four
CPUs and 16 GiB of RAM, and is rebuilt by its slot when it stops answering.

1. Install the files in a root-owned, mode 0700 directory at
   `/srv/forgejo/nessie-pr-runner`. Register one runner identity for each slot
   and create the cache secret:

   ```bash
   umask 077
   for slot in 1 2 3 4 5 6; do
     mkdir -p "slots/$slot"
     [ -s "slots/$slot/runner-token" ] || openssl rand -hex 20 | tr -d '\n' > "slots/$slot/runner-token"
     docker exec -i -u git forgejo forgejo forgejo-cli actions register \
       --scope UnlikeOtherAI/Nessie --name "build1-nessie-ci-$slot" --labels ubuntu-latest \
       --secret-stdin true < "slots/$slot/runner-token" > "slots/$slot/uuid.new" \
       && mv "slots/$slot/uuid.new" "slots/$slot/uuid"
   done
   [ -s cache-secret ] || openssl rand -hex 32 | tr -d '\n' > cache-secret
   ```

2. Build the job image from the pinned base and save it on build-1. It includes
   GNU time for Build and Type Check, the PostgreSQL client for smoke tests,
   and bsdtar for API document extraction.
   A slot loads it into its engine when the file changes.

   ```sh
   docker build -t nessie-ci-job:24.04 - < Dockerfile.ci
   docker save -o job-image.tar.tmp nessie-ci-job:24.04 && mv job-image.tar.tmp job-image.tar
   ```

3. Set `DEEP_AGENT_READ_TOKEN` and `REMEMBER_READ_TOKEN` in the Nessie
   repository's Forgejo Actions secrets. Each needs Contents read access on
   its own private dependency.

4. Install the unit files under `/etc/systemd/system`, then start the cache
   server and the slots:

   ```bash
   systemctl daemon-reload
   systemctl enable --now nessie-ci-cache.service nessie-ci-cache-limit.timer nessie-ci-clean.timer
   systemctl enable --now nessie-ci@{1,2,3,4,5,6}.timer
   ```

   Each slot's journal (`journalctl -u nessie-ci@3.service`) records dispatch
   errors. The cache lives in `/var/cache/nessie-forgejo/shared`.
   [`clean-ci.py`](#what-build-1-keeps) keeps it small. If that ever stops
   working, the daily limit check empties the cache at 200 GiB and the next
   jobs refill it.

5. Let Forgejo delete expired artifacts and unused registry layers during the
   day instead of once at midnight. Add this to
   `/srv/forgejo/data/gitea/conf/app.ini` and run `docker restart forgejo`
   while no candidate is running:

   ```ini
   [cron.cleanup_actions]
   SCHEDULE = @every 30m

   [cron.cleanup_packages]
   SCHEDULE = @every 6h
   OLDER_THAN = 1h
   ```

### Restoring the merge queue

The queue acts as the Forgejo user `merge-queue`, a member of the `agents`
team. Its state is in `/var/lib/nessie-merge-queue`, mode 0700.

1. Create the user and its token, and store the token in `token`:

   ```bash
   install -d -m 0700 /var/lib/nessie-merge-queue && cd /var/lib/nessie-merge-queue && umask 077
   docker exec -u git forgejo forgejo admin user create --username merge-queue \
     --email merge-queue@build1.unlikeotherai.com --random-password --must-change-password=false
   docker exec -u git forgejo forgejo admin user generate-access-token --username merge-queue \
     --token-name merge-queue --scopes write:repository,write:issue --raw > token
   ```

2. In the repository settings, add `merge-queue` to the `agents` team, allow
   pull requests to be marked as manually merged, and protect `main`: pushes
   and merges are limited to `merge-queue`. Owners keep their override for an
   emergency.

3. Give the queue a way to copy `main` to GitHub. Create a fine-grained GitHub
   token limited to this repository with **Contents: Read and write**, and
   store it in `github-mirror-token`, mode 0600. The organisation disables
   deploy keys, so a key cannot be used. Without the token the queue still
   merges, and `main` on GitHub falls behind until someone pushes it.

4. Install `nessie-merge-queue.{service,timer}` and run
   `systemctl enable --now nessie-merge-queue.timer`. The journal
   (`journalctl -u nessie-merge-queue.service`) names each candidate, each
   merge and each refused push. `python3 merge-queue.py --dry-run` prints what
   the next check would do and changes nothing.

`state.json` remembers the candidate, the last commit a run verified and which
pull requests failed at which commit. Deleting it is safe: the queue then
checks `main` in full once and starts again.

### Scaling out with additional build-only VPS workers (`build2`..`buildN`)

You can add build-only Linux VPS machines (`build2`, `build3`, …) on a private
WireGuard or provider VLAN alongside `build1` without moving Forgejo, the
registry, or the merge queue:

1. **Enable the fleet dispatcher on `build1`** (`nessie-ci-dispatch.service`
   running [dispatch-server.py](../../infrastructure/forgejo/dispatch-server.py)).
   Create `/srv/forgejo/nessie-pr-runner/dispatch-token` (mode `0600`) and
   `/srv/forgejo/nessie-pr-runner/dispatch.env` with
   `NESSIE_DISPATCH_BIND=<build1-wg-ip>:8089`. Point `build1`'s own `worker.env`
   and `merge-queue.py` (`NESSIE_DISPATCH_URL=http://<build1-wg-ip>:8089`) at
   the dispatcher so all hosts share one reservation lock and `merge-queue.py`
   auto-scales parallel lanes (`queue/lane-2`..`queue/lane-N`, 2 lanes per
   online host, or override via `NESSIE_QUEUE_LANES` and
   `NESSIE_QUEUE_SPECULATIVE_LANES`).
2. **Bootstrap each new worker VPS (`build2`, `build3`, …):**
   - Install Docker and copy `run-ci-job.sh`, `run-cache-server.sh`,
     `clean-ci.py`, `config.yml`, `runner.gitconfig`, `Dockerfile.ci`, and the
     `nessie-ci*` systemd units to `/srv/forgejo/nessie-pr-runner`.
   - Register 6 runner identities on `build1` (`build2-nessie-ci-{1..6}`) and
     copy `slots/{1..6}/{uuid,runner-token}` plus `dispatch-token` to the
     worker; generate a local `cache-secret` on the worker.
   - Create `/srv/forgejo/nessie-pr-runner/worker.env` on the worker:

     ```sh
     NESSIE_CI_HOST=build2
     NESSIE_CI_DISPATCH_URL=http://<build1-wg-ip>:8089
     NESSIE_CI_FORGEJO_URL=https://build1.unlikeotherai.com
     NESSIE_CI_WORKER_ONLY=1
     ```

   - Build `job-image.tar` locally and enable `nessie-ci-cache.service`,
     `nessie-ci-clean.timer` (uses `--worker-only` via `NESSIE_CI_WORKER_ONLY=1`),
     and `nessie-ci@{1..6}.timer`.

Every PR run stays pinned to one worker host (`run_host` affinity) so `build`,
`typecheck`, and test jobs always hit that host's local NVMe
`/cache/nessie-ci/{turbo,compile-cache,tsbuildinfo}`, while `MAX_COMPILING = 2`
scales independently per host and offline workers fail over automatically after
60 seconds. Simulate fleet capacity before commissioning nodes with
`python3 infrastructure/forgejo/simulate_build1.py --hosts 3 --prs 10`.

GitHub Actions is disabled. Run the [focused checks](testing.md#verification-scope)
through Builderella, or run them locally when it is unavailable. Record results
in the pull request as they arrive.


## Deploying production

When a candidate's run passes, the queue asks
`production/main-rollout-complete.py` whether production has finished deploying
the current `main`. Only a clear yes lets it go on: a missing script, an error
or a timeout keeps `main` where it is, and the queue asks again 15 seconds
later. Then the queue moves `main` to the candidate's commit. Because PR candidates
skip Docker builds, `publish-images.yml` runs on `main` after the merge. Its
`Image Scope` job discovers the newest trusted successful `publish-images.yml`
`push` ancestor run on `refs/heads/main` through Forgejo's
`/api/v1/repos/UnlikeOtherAI/Nessie/actions/runs` endpoint
(`scripts/ci-baseline.mjs`), rather than GitHub's `gh` workflow-runs route. For
each image whose inputs did not change since that ancestor,
`scripts/reuse-ci-image.mjs` reads the baseline archive from the publisher-owned
read-only mount `/cache/nessie-ci-verified-images/<name>/` (rejecting writable,
symlinked, or unowned paths and requiring publisher provenance metadata),
re-verifies the baseline run against Forgejo's `/actions/runs/{run_id}` endpoint
within the 48-hour unexpired artifact window, verifies size, SHA-256, and the
`org.opencontainers.image.revision` label, performs a metadata-only Docker build
to stamp the exact new `main` SHA, and uploads the
`production-image-{app,admin,web}` artifact for `production/publish.py`. Runner
jobs never write to the verified reuse cache: only root-owned
`production/publish.py` stages verified archives from Forgejo's authoritative
`publish-images.yml` `refs/heads/main` artifacts into
`/var/cache/nessie-forgejo/verified-production-images` (reusing the archive it
already extracted and inspected while publishing, or backfilling the live commit
idempotently, and never letting cache errors block publication). Forgejo 15 does
not expose cross-run artifact downloads (`validateRunIDV4` restricts downloads
to the current run) and does not grant Actions task tokens package access to a
private organisation, so this root-owned read-only store bridges unchanged
images across consecutive `main` runs without exposing metadata or bytes to PR
workers. When an image's inputs changed or no verified unexpired baseline
archive is available (including before host rollout or on build-only worker
nodes), the leg rebuilds using the shared Turbo and BuildKit caches. The
[deployment gate](../deployment/redeploying.md) counts the queue's `ci.yml` run
as `main`'s own verification of the commit, and `production/publish.py` pairs
that verified run with the matching `publish-images.yml` image artifacts (or
with `ci.yml`'s own artifacts on a full/nightly run) before publishing and
signing the manifest with their digests, the source archive and the run ID. The production host checks the registry every minute, verifies the
signature and rolls out the release under the existing deployment lock. A
successful rollout records the commit after the public endpoints pass. The queue can check another candidate during rollout. Before advancing `main` again it reads that receipt and requires the exact current main SHA. If the rollout fails or the receipt is unreachable, the candidate waits.

Find a candidate's checks under **Actions → CI**, on `queue/main` or
`queue/full`. For a waiting or failed
promotion, inspect `journalctl -u nessie-publish-main.service` on build-1
and `journalctl -u nessie-deploy-main.service` on production. The last
successful automatic deployment is in
`/var/lib/nessie-deployment/forgejo-deployed.json` on production.
[Restoring the services](../../infrastructure/forgejo/production/README.md)
covers the registry and signing credentials. Historical release and Deploy
workflow runs stay outside the CI runners' queue.

### Manual recovery

1. On build-1, update `/srv/build/nessie` to the verified `main` commit and run
   `/srv/build/build-images.sh`. It pushes
   `build1.unlikeotherai.com/unlikeotherai/nessie-{app,admin,web}:<sha>`. The
   private Git dependencies read through a GitHub token staged in
   `/run/nessie-build`, which a reboot clears.
2. Sync a clean checkout of the same commit to `/srv/nessie` on the production
   host, with the excludes in `.github/workflows/deploy.yml`.
3. On the host, sign Docker in to `build1.unlikeotherai.com` with the read-only
   registry token, then run
   `NESSIE_IMAGE_REPO=build1.unlikeotherai.com/unlikeotherai/nessie NESSIE_IMAGE_TAG=<sha> bash /var/lib/nessie-deployment/promote-compatible-v2.sh /srv/nessie`.
   Sign Docker out afterwards.

The host keeps its secrets in its own `.env`. The promotion is still the
health-gated rollout in [redeploying](../deployment/redeploying.md), including
its migration drain and public endpoint gate.

## Historical GitHub checks and merge workflow

The following describes the workflow before 6 December 2026. The command
`gh workflow enable <name>` restores an individual workflow.

**`main` is protected: every change lands through a pull request, and only a green one can merge.** Nothing pushes to `main` directly — the branch rejects it, for admins too. Push the branch and use a draft PR (`gh pr create --draft`) while work or verification remains; mark it ready for review only when it meets the readiness rule above. Twelve check names are required — Lint, Type Check, Build, Test, Upgrade Path, Mock-LLM Smoke, Multi-Instance Smoke and the three-leg `Production Image {app,admin,web}` matrix from the CI workflow, and Linux Desktop Bundle and Windows Native from the Desktop CI workflow (`desktop-ci.yml`, split out so a desktop build never holds a server deploy) — and both workflows run on the branch push, so the checks are already reporting by the time the PR exists. They run **in parallel** — the API shards share one preparation job and the required `Test` check waits for all test legs (API in twenty shards, worker unit, worker database in five shards, the executor packages, every other package; `scripts/ci-tests.mjs`) — so a red Lint no longer hides whether the tests passed, and the merge gate is the required-check list rather than job ordering. Build decides the admin's size: a branch fails only when it is over a budget and larger than `main`'s saved measurement, while `main` reports an overage in a GitHub issue and the admin image only prints its sizes, so a size never holds a deploy ([hosted admin delivery](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)). **`Production Image` builds only changed image inputs on branches and `main`, without pushing them; main reuses verified unchanged images with updated revision metadata; every run that builds an image saves it (main for three days, a branch for one, and the hourly `Purge Artifacts` workflow checks out only its policy from main with submodules disabled and deletes what Deploy can no longer use well before that), and Deploy publishes the exact images after the gate passes — an identical-tree branch run can promote immediately when it saved all three** (see [redeploying](../deployment/redeploying.md)), because every other check compiles the workspace on the runner with the whole repo on disk, while the images build from a partial context each Dockerfile assembles by hand — so anything a context omits used to surface only in Deploy, after merge. An import of `scripts/dev-ports.mjs` added to `admin/vite.config.ts` passed all nine checks, merged, and then broke production promotion. **Browser UI suites do not run in GitHub Actions.** Explicit admin test selections fail closed when empty. Run relevant headless suites locally through the existing `@nessie/admin` `test:e2e:*` commands when UI verification is needed; see [the testing standard](testing.md). Each job resolves its own scope through `scripts/ci-scope.mjs`: on branches and main, Turbo tasks are narrowed by changed packages (main compares against a successful ancestor run of the same workflow); test legs, smoke and upgrade suites, desktop bundles, and each production image build skip their expensive steps when their inputs did not change. Required check names still report. Shared workspace build inputs widen workspace checks only; unrelated root scripts and workflow files use their own checks. Root and package Turbo configuration files never select CI checks or automatic releases; native bundles and installers follow their own changed inputs. Automated nightly audits and an unavailable verified baseline retain the CI full-run policy; they do not require unrelated local builds by an agent. Main does not force a full run merely because it is main. Required checks still report explicit skips, and main saves all three built or reused image artifacts for Deploy; see [the testing standard](testing.md). Turbo's cache is shared per task across jobs and runs, and a test pass on unchanged inputs is replayed in CI only ([testing](testing.md#turbos-cache-in-ci)), which is what keeps the serial `^typecheck` chain cheap — do not remove that chain to parallelise it, as it is also what puts a package's dependencies into its typecheck cache hash. **Integration owners merge review-ready PRs once required checks pass and review findings are resolved.** Enable `gh pr merge --auto --merge` when permitted, respecting orchestrator ownership and explicit holds. No human approval is required by default. Then in the main checkout run `git switch main && git pull --ff-only`, remove the worktree (`git worktree remove …`), and delete the merged branch. **Removing a worktree deletes everything inside it, so nothing durable may live there** — the local database once did, as a bind mount under `.nessie/docker/postgres`, and a routine removal destroyed the entire local install without one loud failure. The rule and the one-time migration are in [docs/standards/local-state.md](local-state.md); `pnpm lint` enforces it. Branches are not required to be up to date with `main` before merging: merge traffic is heavy and forcing a re-sync per merge would serialise everything. This gate exists because a stale test once kept `main`'s CI red for 25 consecutive merges while the separate Deploy workflow shipped every one of them.
