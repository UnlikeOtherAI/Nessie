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
your CLI uses before opening or merging a pull request.

```sh
fj -H build1.unlikeotherai.com pr create -r UnlikeOtherAI/Nessie \
  --base main --head <branch> --body-file <file> "<title>"
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n>
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n> comments
fj -H build1.unlikeotherai.com pr merge UnlikeOtherAI/Nessie#<n> -M merge -d
```

The `gh pr` commands and T3's GitHub pull request tools do not apply to these
pull requests. Put the Forgejo link in your handoff instead.

A merge on Forgejo exists only on Forgejo until someone pushes it. After you
merge, copy `main` to GitHub:

```sh
git fetch origin refs/heads/main
git push git@github.com:UnlikeOtherAI/Nessie.git FETCH_HEAD:refs/heads/main
```

Forgejo selects **Delete branch after merge** by default. Maxis checks GitHub every five minutes for copies of branches removed after a Forgejo PR merges into `main`. Cleanup starts with merges after the setting was enabled on 7 December 2026. It waits for the merge commit to reach GitHub `main` and deletes with a lease on the PR head. Protected branches, default branches and branches used by open PRs are retained. A branch that advanced on GitHub is kept. The Maxis scheduled task is `Nessie merged branch mirror cleanup`. Its script is [prune-merged-mirror-branches.py](../../infrastructure/forgejo/prune-merged-mirror-branches.py). It uses the signed-in user's existing Forgejo, GitHub and Git SSH access.

## Handoff and ownership

- **Hand off the PR at ready for review.** Open the Forgejo PR ready for review after self-review. Record scoped verification on the PR as results arrive, leave it linked, and stop any active PR watch before handoff. In T3 Code, stop the watch with `unwatch_pull_request`. The assigned integration owner handles hosted checks, review, and merge. Monitor after handoff only when the user explicitly asks for monitoring or assigns integration. A ready PR is available to any reviewer or integration owner, subject to the `orchestrator` ownership rule below. Required CI checks must pass and review findings must be resolved before merge.
- **The `orchestrator` label transfers ownership.** Adding this label hands the PR from its author to the orchestrator taking it over. The claiming orchestrator leaves a PR comment identifying itself and the head it is taking over. The original author and every other agent must leave the PR, its branch and its verification runs alone while that ownership is active; do not push, edit, merge or start duplicate checks on it.
- **Reclaim only after three hours without activity.** Another orchestrator may take over a labelled PR only after at least three hours without PR changes or verification activity, counted from the label/ownership claim or the latest activity, whichever is later. Commits, PR updates, comments, reviews, check results and verification progress reset that clock. A queued or running CI or verification job is active work even when no new commit has appeared. Check for that work and announce the new ownership in a PR comment before making changes; do not interrupt an active owner or discard unfinished work.

## Checks

Build-1 runs up to three Linux checks at once. The main slot first takes a
check that can qualify a merge for production. When that queue is empty it
helps the other two slots. Those slots take `ubuntu-latest` jobs from
`ci.yml` and `desktop-ci.yml`. For every four assignments, two prefer open PR
heads, one prefers the latest push on another branch with unmerged commits,
and one prefers the oldest historical check. A branch can receive CI before a
PR opens, including when another branch incorporates its commit. The scheduler
prefers a current revision with no check in progress and gives older requests
a turn as branches are served. An empty queue lends its turn to another queue.
Release and deployment have separate owners. Windows jobs need a Windows runner.

For an operator-requested production build after a batch of merges, write
`main <full-commit-sha>` to `/run/nessie-ci-priority` on build-1. As each slot
becomes free it can take an eligible job from that revision's trusted main push.
If CI uncovers a release blocker, `pr <number> <full-head-sha>` prioritizes
checks for that open, same-repository repair PR. A new head requires a new
request. The regular rotation resumes when the selected revision has no eligible
work. Remove the file after qualification. The publisher still requires successful
CI and the verified image artifacts.

Open **Details** beside a check to see its steps and log. A yellow job can
be waiting for a runner or for a prerequisite. A successful image check lists
the paths it evaluated and skips compilation when the image has no changed
inputs. Continue to run focused development checks through Bella as described
in [testing](testing.md#verification-scope).

### Restoring the Linux runner

The units and job selector live in [infrastructure/forgejo](../../infrastructure/forgejo).
They target Forgejo 15's SQLite schema on build-1. The selector reads the queue
and pull request refs. Forgejo assigns and updates each job through the runner's
`one-job --handle` protocol. Each slot reserves a job during engine startup.
Each attempt has a fresh rootless Docker engine with four CPUs and 16 GiB of RAM.
The runner keeps downloaded action sources and the Actions cache between attempts.
It refreshes action tags and reuses pinned commits. The existing pnpm, installed
workspace, Turbo and image cache keys still control what a check can restore.
The runner stores the cache under `/var/cache/nessie-forgejo`, separately for
each ref and event. Concurrent checks on the same ref use separate cache files.
Scheduled audits start cold. Hourly cleanup expires idle caches after seven
days and evicts the oldest idle caches above 96 GiB.

1. Install the files in a root-owned, mode 0700 directory at
   `/srv/forgejo/nessie-pr-runner`. Keep its existing `runner-token` and `uuid`.
   For a new installation, register all three identities from that directory:

   ```bash
   umask 077
   for entry in '. build1-nessie-pr-linux' 'extra build1-nessie-extra-ci' 'main build1-nessie-main-ci'; do
     read -r dir name <<< "$entry"
     mkdir -p "$dir"
     if [ ! -s "$dir/runner-token" ]; then openssl rand -hex 20 | tr -d '\n' > "$dir/runner-token"; fi
     docker exec -i -u git forgejo forgejo forgejo-cli actions register \
       --scope UnlikeOtherAI/Nessie --name "$name" --labels ubuntu-latest \
       --secret-stdin true < "$dir/runner-token" > "$dir/uuid.new" && mv "$dir/uuid.new" "$dir/uuid"
   done
   ```

2. Build the job image from the pinned base and save it on build-1. It includes
   GNU time for Build and Type Check and the PostgreSQL client for smoke tests.
   Each job loads it into a fresh engine with a private socket.

   ```sh
   docker build -t nessie-ci-job:24.04 - < Dockerfile.ci
   docker save -o job-image.tar.tmp nessie-ci-job:24.04 && mv job-image.tar.tmp job-image.tar
   ```

3. Set `DEEP_AGENT_READ_TOKEN` and `REMEMBER_READ_TOKEN` in the Nessie
   repository's Forgejo Actions secrets. Each needs Contents read access on
   its own private dependency. Install the Linux, extra, main and cache service
   and timer files under `/etc/systemd/system`. Run `systemctl daemon-reload`
   and `systemctl enable --now nessie-{linux-ci,extra-ci,main-ci,ci-cache}.timer`
   in Bash. Each slot's service journal records dispatch errors. The Forgejo
   check shows the result and cache hits. Type Check, Build and Production Image
   allow 150 minutes on build-1 for cold runs of the updated workflow.

GitHub Actions is disabled. Run the [focused checks](testing.md#verification-scope)
through Builderella, or run them locally when it is unavailable. Record results
in the pull request as they arrive. The integration owner checks the evidence
and resolves review findings before merging.


## Deploying production

Merging to `main` queues CI on build-1. A dedicated Linux runner works on one
merge at a time. Once the [deployment gate](../deployment/redeploying.md)
qualifies a commit, build-1 publishes the three images saved by CI and signs
a manifest with their digests, the source archive and the qualifying run ID.
The production host checks the registry every minute, verifies the signature
and rolls out the release under the existing deployment lock. A successful
rollout records the commit after the public endpoints pass.

Find the merge's checks under **Actions → CI**. For a waiting or failed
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

**`main` is protected: every change lands through a pull request, and only a green one can merge.** Nothing pushes to `main` directly — the branch rejects it, for admins too. Push the branch and use a draft PR (`gh pr create --draft`) while work or verification remains; mark it ready for review only when it meets the readiness rule above. Twelve check names are required — Lint, Type Check, Build, Test, Upgrade Path, Mock-LLM Smoke, Multi-Instance Smoke and the three-leg `Production Image {app,admin,web}` matrix from the CI workflow, and Linux Desktop Bundle and Windows Native from the Desktop CI workflow (`desktop-ci.yml`, split out so a desktop build never holds a server deploy) — and both workflows run on the branch push, so the checks are already reporting by the time the PR exists. They run **in parallel** — the API shards share one preparation job and the required `Test` check waits for all test legs (API in twenty shards, worker unit, worker database in two shards, the executor packages, every other package; `scripts/ci-tests.mjs`) — so a red Lint no longer hides whether the tests passed, and the merge gate is the required-check list rather than job ordering. Build decides the admin's size: a branch fails only when it is over a budget and larger than `main`'s saved measurement, while `main` reports an overage in a GitHub issue and the admin image only prints its sizes, so a size never holds a deploy ([hosted admin delivery](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)). **`Production Image` builds only changed image inputs on branches and `main`, without pushing them; main reuses verified unchanged images with updated revision metadata; every run that builds an image saves it (main for three days, a branch for one, and the hourly `Purge Artifacts` workflow checks out only its policy from main with submodules disabled and deletes what Deploy can no longer use well before that), and Deploy publishes the exact images after the gate passes — an identical-tree branch run can promote immediately when it saved all three** (see [redeploying](../deployment/redeploying.md)), because every other check compiles the workspace on the runner with the whole repo on disk, while the images build from a partial context each Dockerfile assembles by hand — so anything a context omits used to surface only in Deploy, after merge. An import of `scripts/dev-ports.mjs` added to `admin/vite.config.ts` passed all nine checks, merged, and then broke production promotion. **Browser UI suites do not run in GitHub Actions.** Explicit admin test selections fail closed when empty. Run relevant headless suites locally through the existing `@nessie/admin` `test:e2e:*` commands when UI verification is needed; see [the testing standard](testing.md). Each job resolves its own scope through `scripts/ci-scope.mjs`: on branches and main, Turbo tasks are narrowed by changed packages (main compares against a successful ancestor run of the same workflow); test legs, smoke and upgrade suites, desktop bundles, and each production image build skip their expensive steps when their inputs did not change. Required check names still report. Shared workspace build inputs widen workspace checks only; unrelated root scripts and workflow files use their own checks. Root and package Turbo configuration files never select CI checks or automatic releases; native bundles and installers follow their own changed inputs. Automated nightly audits and an unavailable verified baseline retain the CI full-run policy; they do not require unrelated local builds by an agent. Main does not force a full run merely because it is main. Required checks still report explicit skips, and main saves all three built or reused image artifacts for Deploy; see [the testing standard](testing.md). Turbo's cache is shared per task across jobs and runs, and a test pass on unchanged inputs is replayed in CI only ([testing](testing.md#turbos-cache-in-ci)), which is what keeps the serial `^typecheck` chain cheap — do not remove that chain to parallelise it, as it is also what puts a package's dependencies into its typecheck cache hash. **Integration owners merge review-ready PRs once required checks pass and review findings are resolved.** Enable `gh pr merge --auto --merge` when permitted, respecting orchestrator ownership and explicit holds. No human approval is required by default. Then in the main checkout run `git switch main && git pull --ff-only`, remove the worktree (`git worktree remove …`), and delete the merged branch. **Removing a worktree deletes everything inside it, so nothing durable may live there** — the local database once did, as a bind mount under `.nessie/docker/postgres`, and a routine removal destroyed the entire local install without one loud failure. The rule and the one-time migration are in [docs/standards/local-state.md](local-state.md); `pnpm lint` enforces it. Branches are not required to be up to date with `main` before merging: merge traffic is heavy and forcing a re-sync per merge would serialise everything. This gate exists because a stale test once kept `main`'s CI red for 25 consecutive merges while the separate Deploy workflow shipped every one of them.
