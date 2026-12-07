# Nessie Agent Standards

Initialize the public `executor/` submodule with `git submodule update --init --recursive`; edit its own repository and advance the pin here under [the extraction plan](docs/plans/2026-11-05-executor-public-repository.md). T3 architecture, authority, source composition and qualification follow [the integration guide](docs/plans/2026-11-07-t3-coding-sessions/integration.md); bounded source-producer and derived privacy checks follow [the focused gates](docs/testing/focused-gates/t3-sessions.md). Shared T3 source build/typecheck ordering follows [the package contract](executor/docs/session-engine-package.md). Production MCP registration, fenced catalog tools, persisted launch reconciliation and per-call grants follow [coding-session tools](docs/plans/2026-11-07-t3-coding-sessions/mcp-tools.md).

When designing or building UI in the admin or Nessie, consult [the UI design skill](skills/ui-design/SKILL.md); anything a person connects to Nessie (a computer, an AI app, an account) follows [setup flows](docs/standards/setup-flows.md). Native dictation downloads, the desktop loopback API (on by default, port 17861) and the LAN phone keyboard receiver (HTTPS port 17862, `_nessie-dictation._tcp`) follow [local dictation](docs/testing/local-dictation.md). Mac distribution profiles must authorize the shared iCloud container; the bundle hooks and required profile variables follow [Apple bundle preparation](docs/standards/build-and-release.md). Notes, Dictionary, desktop GGUF models and Apple iCloud history follow [dictation library and shared Cloudflare catalogue](docs/testing/dictation-library.md). The reusable C++/SQLite core, native keyboards and account-free build targets follow [native dictation](docs/plans/2026-11-13-native-dictation-extension.md). Phone-to-computer Bluetooth HID transport (Android), the iPhone pinned-HTTPS LAN transport, layout limits and physical acceptance follow [computer keyboard](docs/testing/phone-computer-keyboard.md). The iOS dictation keyboard, five-minute native background audio session, expiring local handoff and simulator checks follow [iOS dictation keyboard](docs/testing/ios-dictation-keyboard.md).

Human execution-key enrollment stays outside page tools and follows [the enrollment UI contract](docs/testing/t3-execution-issuer-ui.md). MCP OAuth issuance, refresh and retry recovery use the API instance's captured-proof authority; follow [paired agents](docs/standards/paired-agents.md#oauth-credential-issuance-and-recovery). Original catalog WebMCP uses the existing directory, shared method table and local-only `test:ui:t3-catalog` gate under [catalog page tools](docs/testing/t3-catalog-webmcp.md).

MCP launch retries use the broker's persisted-attempt guard and [receipt reconciliation](docs/plans/2026-11-07-t3-coding-sessions/broker-intake.md#launch-receipt-reconciliation), never a replacement reader or command. Session-effect fixture setup failures release their resources under [T3 focused checks](docs/testing/focused-gates/t3-sessions.md).

Use the internal [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md) for all copy and composition. App Release Agent, its skills and publication prerequisites follow [app releases](docs/standards/app-release-agent.md). Advertising Agent campaign content, draft geography, requester approvals and asset handoffs follow the [AdGoes MCP contract and conversation checks](docs/testing/advertising-agent.md).
The local app is **Nessie Computer** ("Computers" in navigation): user-visible copy never says executor, while identifiers, routes and tables keep it ([vocabulary](executor/docs/plans/2026-11-08-nessie-computer.md#2-vocabulary-user-visible-cli-help-uses-the-same-words)). Installation copy distinguishes Nessie Computer on a person's machine from enterprise hosting of the Nessie platform.

## Rule zero — a capability is not done until a person can reach it

This is the standard every other one serves. Nessie's recurring failure is not
missing features; it is finished features nobody can get to, and screens padded
with data that answers no question. A project's documents existed for months but
were not *in* the project. Run timing, scheduled triggers, the audit-chain
verifier, the whole execution-runner subsystem — all shipped, none reachable
from anywhere in the UI. That work counts as unfinished.

Four checks, applied to every change that adds or alters a capability:

1. **Name the home and the doorways.** Every capability has one owning surface
   *and* at least one in-context entry point on the screen where a person is
   standing when the question arises — a link, a badge, an inline row, a tab. If
   you cannot name both in the same turn, the feature is not finished. One page
   that nobody has a reason to open is not a surface.
2. **Scope by entitlement inside the selected team, never by ambient context.**
   The selected team is the data boundary: teams in one organisation are
   wholly independent, and nothing of another team's is shown — to an
   organisation owner or admin either
   ([team model](docs/standards/team-model.md#the-team-is-the-data-boundary); UOA-owned [organisation billing](docs/standards/customer-billing.md) is the financial exception).
   Inside that team, show what the caller is allowed to see, decided by the
   access rules. Do not narrow a list further by whatever else the session
   claim happens to say — a session's project is an accident of how the
   account was created, not a statement about what the person may read.
   Narrowing within the team is an explicit filter the caller asks for, never
   a silent default. (Narrowing by the session's project hid people's own
   documents and made the admin seed duplicate spaces beside the real ones;
   not narrowing by the team showed a new team every other team's projects.)
3. **Every element names the decision it drives.** If you cannot say which
   decision or action a number, row, or chip enables, cut it. Prefer a short
   screen that is all signal. Administrative operational telemetry never appears on
   a member-facing surface, and customer billing never renders beside local
   ops telemetry (see the `/admin/billing` vs `/admin/usage` split).
4. **Reuse the surface; never fork it.** When the same thing must appear in two
   places, it is one component parameterised by scope — as the project Docs tab
   reuses the knowledge team. A second implementation of the same view is a
   defect, not a feature. The same holds one level down, for controls: the
   admin's single-select strip is `components/primitives/TabBar.tsx` and every
   avatar is drawn by `components/primitives/IdentityTile.tsx` — each replaced
   a crowd of drifted look-alikes (nine tab bars; seventeen identity tiles
   across twelve radii, which is also what had the Personal Assistant rendering
   as a portrait in the sidebar and a lightning bolt in the thread panel). The
   collapse histories live in
   [docs/standards/design-system.md](docs/standards/design-system.md).

A new server capability ships with its surface in the same change, or with a
deliberate, written decision that it is machine-only. "The API exists" is not a
delivery.

## User documentation — every change, for people

- A change a person can see or do ships its nessie.works/docs section in the same PR, written per [the product docs skill](skills/product-docs/SKILL.md): structured, how to get there in the app, never a dump. Keep docs and Solutions text current in all supported languages; images need no translation. The PR says what the docs changed.
- Catch up where you touch: an undocumented area you change gets its section, and so does a neighbouring section the change reaches — nothing beyond what you touched.
- A major feature: ask whether it gets a rich website article (the biggest get one by default). Articles link to the docs.
- Screenshots and videos show nothing private; UnlikeOtherAI's own team and demo data are fine.

## Navigation — one framework

Navigation, overlays and Back use one framework, including Admin's Agents tabs and Workflows entry — read `docs/navigation/overview.md` first.
It is the only way, and adding a second one is the defect Rule zero names.
Finance and Dev section visibility and its focused checks follow [navigation](docs/navigation/overview.md#work-team-section-visibility).
Route composition/action and browser-prerequisite gates run with `pnpm lint:navigation-surfaces`; person actions use `useOpenRoute` and automatic
redirects use `useRedirect`, as defined in the navigation guide.

Screen bars share the `@nessie/screen-bar` descriptor across web and native
renderers; read [the native shell contract](docs/navigation/native-shell.md) and, for the iPhone's and iPad's system stack with web pages as pushed screens, [the native stack](docs/navigation/native-stack.md)
before changing their data, publishers, actions or layout.
Tablet native chrome, the compatible Android Gradle pin and local-only simulator/HTTP fixture follow [tablet navigation verification](docs/testing/tablet-sidebar-navigation.md).
Appearance must resolve before screen data and first content paint; focused recovery and native avatar checks follow [startup appearance](docs/testing/startup-appearance.md).
Appearance tabs, personal team navigation and native tab publication follow [Appearance navigation](docs/testing/appearance-navigation.md); the General switch and project pictures follow [project shortcuts](docs/testing/project-shortcuts.md).

Agent deletion, its optional document ZIP and retained Retired Agent references follow [agent deletion](docs/testing/agent-deletion.md). Portrait styles, free shop stock and billed redraws follow [agent portraits](docs/standards/agent-portraits.md).

Bulk document selection, ZIP downloads, move/delete and their focused checks follow [bulk document actions](docs/testing/documents-bulk-actions.md). Document right-click menus, the Move to picker and two-question Delete follow [documents context menu](docs/testing/documents-context-menu.md). Wireframe package files, `.wf.zip` import/export and private editing conversations follow [wireframe packages](docs/plans/2026-11-04-wireframe-packages.md). Signed-in links and phone uploads follow [mobile document actions](docs/testing/mobile-document-actions.md). Signed-out sharing, live eligibility and revocation follow [document public links](docs/standards/document-public-links.md). Received file pills use the [shared attachment viewer](docs/testing/attachment-viewer.md); authenticated native file export follows [native shell file export](docs/navigation/native-shell.md#file-export). WebMCP and MCP editing follow [document agent editing](docs/standards/document-agent-editing.md).

## Workflow

**Forgejo on [build1](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie) is the primary server for Nessie pull requests.** Open, review and merge every PR there with `fj`. GitHub is a Git mirror. Push branches to both hosts and mirror the merged Forgejo `main` commit to GitHub. Follow the [Forgejo workflow](docs/standards/forgejo.md).

- Search the current worktree with `rg` or `rg --files`, then read the lines around a match.
- Worktrees are mandatory. The main project checkout always stays on `main`; never edit it directly. Every task — and every parallel agent/CLI — works in its own git worktree under `.worktrees/` (gitignored), on a task-specific branch. Never reset, clean, or discard another worktree's or agent's work.
- **Drafts are work in progress.** Every agent, including a sub-agent, may create a draft PR while implementation or testing is unfinished. Keep it draft until the required local verification, translations, documentation and screenshot evidence are complete. Earlier instructions that prohibit an agent from opening any PR do not prohibit a draft PR in Nessie.
- **Hand off the PR at ready for review.** Open the Forgejo PR ready for review after self-review. Record scoped verification on the PR as results arrive, leave it linked, and stop any active PR watch before handoff. In T3 Code, stop the watch with `unwatch_pull_request`. The assigned integration owner handles hosted checks, review, and merge. Monitor after handoff only when the user explicitly asks for monitoring or assigns integration. A ready PR is available to any reviewer or integration owner, subject to the `orchestrator` ownership rule below. Required CI checks must pass and review findings must be resolved before merge.
- **The `orchestrator` label transfers ownership.** Adding this label hands the PR from its author to the orchestrator taking it over. The claiming orchestrator leaves a PR comment identifying itself and the head it is taking over. The original author and every other agent must leave the PR, its branch and its verification runs alone while that ownership is active; do not push, edit, merge or start duplicate checks on it.
- **Reclaim only after three hours without activity.** Another orchestrator may take over a labelled PR only after at least three hours without PR changes or verification activity, counted from the label/ownership claim or the latest activity, whichever is later. Commits, PR updates, comments, reviews, check results and verification progress reset that clock. A queued or running CI or verification job is active work even when no new commit has appeared. Check for that work and announce the new ownership in a PR comment before making changes; do not interrupt an active owner or discard unfinished work.
- **GitHub Actions is switched off (6 December 2026), and pull requests open and merge on Forgejo at build1.unlikeotherai.com with `fj`, not on GitHub.** Every push still goes to GitHub as a second copy. No GitHub check, image or production deploy runs: verify through Bella and say so in the PR. Follow [Forgejo](docs/standards/forgejo.md) for remotes, PR commands and production deploys. `gh workflow enable <name>` restores a workflow; the archived pipeline details below describe the previous GitHub workflow.

  <details><summary>Historical GitHub checks and merge workflow</summary>

  **`main` is protected: every change lands through a pull request, and only a green one can merge.** Nothing pushes to `main` directly — the branch rejects it, for admins too. Push the branch and use a draft PR (`gh pr create --draft`) while work or verification remains; mark it ready for review only when it meets the readiness rule above. Twelve check names are required — Lint, Type Check, Build, Test, Upgrade Path, Mock-LLM Smoke, Multi-Instance Smoke and the three-leg `Production Image {app,admin,web}` matrix from the CI workflow, and Linux Desktop Bundle and Windows Native from the Desktop CI workflow (`desktop-ci.yml`, split out so a desktop build never holds a server deploy) — and both workflows run on the branch push, so the checks are already reporting by the time the PR exists. They run **in parallel** — the API shards share one preparation job and the required `Test` check waits for all test legs (API in twenty shards, worker unit, worker database in two shards, the executor packages, every other package; `scripts/ci-tests.mjs`) — so a red Lint no longer hides whether the tests passed, and the merge gate is the required-check list rather than job ordering. Build decides the admin's size: a branch fails only when it is over a budget and larger than `main`'s saved measurement, while `main` reports an overage in a GitHub issue and the admin image only prints its sizes, so a size never holds a deploy ([hosted admin delivery](docs/standards/build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)). **`Production Image` builds only changed image inputs on branches and `main`, without pushing them; main reuses verified unchanged images with updated revision metadata; every run that builds an image saves it (main for three days, a branch for one, and the hourly `Purge Artifacts` workflow checks out only its policy from main with submodules disabled and deletes what Deploy can no longer use well before that), and Deploy publishes the exact images after the gate passes — an identical-tree branch run can promote immediately when it saved all three** (see [redeploying](docs/deployment/redeploying.md)), because every other check compiles the workspace on the runner with the whole repo on disk, while the images build from a partial context each Dockerfile assembles by hand — so anything a context omits used to surface only in Deploy, after merge. An import of `scripts/dev-ports.mjs` added to `admin/vite.config.ts` passed all nine checks, merged, and then broke production promotion. **Browser UI suites do not run in GitHub Actions.** Explicit admin test selections fail closed when empty. Run relevant headless suites locally through the existing `@nessie/admin` `test:e2e:*` commands when UI verification is needed; see [the testing standard](docs/standards/testing.md). Each job resolves its own scope through `scripts/ci-scope.mjs`: on branches and main, Turbo tasks are narrowed by changed packages (main compares against a successful ancestor run of the same workflow); test legs, smoke and upgrade suites, desktop bundles, and each production image build skip their expensive steps when their inputs did not change. Required check names still report. Shared workspace build inputs widen workspace checks only; unrelated root scripts and workflow files use their own checks. Root and package Turbo configuration files never select CI checks or automatic releases; native bundles and installers follow their own changed inputs. Automated nightly audits and an unavailable verified baseline retain the CI full-run policy; they do not require unrelated local builds by an agent. Main does not force a full run merely because it is main. Required checks still report explicit skips, and main saves all three built or reused image artifacts for Deploy; see [the testing standard](docs/standards/testing.md). Turbo's cache is shared per task across jobs and runs, and a test pass on unchanged inputs is replayed in CI only ([testing](docs/standards/testing.md#turbos-cache-in-ci)), which is what keeps the serial `^typecheck` chain cheap — do not remove that chain to parallelise it, as it is also what puts a package's dependencies into its typecheck cache hash. **Integration owners merge review-ready PRs once required checks pass and review findings are resolved.** Enable `gh pr merge --auto --merge` when permitted, respecting orchestrator ownership and explicit holds. No human approval is required by default. Then in the main checkout run `git switch main && git pull --ff-only`, remove the worktree (`git worktree remove …`), and delete the merged branch. **Removing a worktree deletes everything inside it, so nothing durable may live there** — the local database once did, as a bind mount under `.nessie/docker/postgres`, and a routine removal destroyed the entire local install without one loud failure. The rule and the one-time migration are in [docs/standards/local-state.md](docs/standards/local-state.md); `pnpm lint` enforces it. Branches are not required to be up to date with `main` before merging: merge traffic is heavy and forcing a re-sync per merge would serialise everything. This gate exists because a stale test once kept `main`'s CI red for 25 consecutive merges while the separate Deploy workflow shipped every one of them.

  </details>

- **Verification follows the current task's changed components only.** Use the task/PR diff, including uncommitted edits, to select focused checks. Do not build, compile, install or visually test an unchanged component because it shares this monorepo or because another session changed it. Native bundles and MSI compilers require a change to that native component's own inputs; adding a Turbo test task or changing a browser-only shared schema does not qualify. Required CI check names still report successful explicit skips outside their scope. See [verification scope](docs/standards/testing.md#verification-scope).
- **Verify agent changes in a real conversation before claiming success or marking a PR ready.** For any change to what an agent does, says, or displays, message the affected agent in Nessie and verify its actual reply, card, or action. Record the result in the PR as described in [agent conversation verification](docs/standards/testing.md#agent-conversation-verification).
- Native CI and automatic releases share the resolved dependency and build-input filter, including audited browser-only schema exports; unrelated lockfile records, test commands, docs, artwork generators and other platforms' packaging do not rebuild native apps. See [verification scope](docs/standards/testing.md#verification-scope). Run the Windows executor service tests serially as described in [build and release](docs/standards/build-and-release.md).
- Linux CI dependency installation uses bounded retries; see [CI dependencies](docs/standards/testing.md#ci-with-isolated-databases).
- Commit and push after every turn. No exceptions. If there is nothing to commit, skip.
- Do not mark a PR ready for review until every user-visible string has an accurate translation in every supported language and `pnpm lint:translations` passes; CI must reject missing translations. The raw UI copy CLI gate and its cross-platform regression follow [focused gates](docs/testing/focused-gates.md#ui-copy). Website docs and Solutions follow [website localisation](docs/standards/website-localisation.md).
- **No screenshots in the repository; each PR embeds only its most significant visible changes, at most 20 final images unless approved** in the Forgejo PR description, and `pnpm lint` rejects any tracked image outside the product asset folders: follow [pull request screenshots](docs/standards/pull-request-screenshots.md).
- **Production promotion is exact-SHA gated.** The serialized Deploy workflow
  Server Codex retirement and UOA identity cutover require the protected external compatibility floor (UOA capability `2`) and non-rolling holder stop proof; follow [credential-authority cutover](docs/deployment/server-codex-retirement.md), including its exception to backup rollback.
  promotes the newest commit on `main` that CI has verified — by its own
  successful trusted main CI run, or by a successful branch run on its identical
  Git tree whose images were saved, when its first parent is verified too — the
  tip when the tip is verified, otherwise the newest verified ancestor, because
  requiring the tip itself stalled production for hours under merge traffic.
  A push to `main`, a green main CI run and a manual dispatch all use the same
  gate; an automatic wake-up never re-ships or rolls back what is live, and a
  run that promotes nothing says so in its title and summary. Read
  [`docs/deployment/redeploying.md`](docs/deployment/redeploying.md) before
  changing deployment automation or runtime source-revision metadata.
  Bounded GitHub metadata deadline recovery and its diagnostic limits follow
  the same guide; a request timeout never grants promotion eligibility.
  GitHub board OAuth credentials deploy from Actions secrets through SSH stdin;
  follow [project board sources](docs/deployment/configuration.md#project-board-sources).
- Local dev runs with hot reload via `pnpm dev` (root) — API (nodemon) + admin (Vite HMR) in parallel, on this worktree's ports (5454/5455 by default; see "Ports"). (Defaults moved from 5554/5555 to dodge an Android emulator squatting on those ports; production internal port stays 5554.) Admin and API source edits reload automatically; **do not hand-build the admin to see changes.** The repo sits on a macOS data-volume path where fsevents is dead, so watchers must poll: Vite `server.watch.usePolling` and `nodemon --legacy-watch`. Don't remove these.
- **Build requests:** Install a release on the named device when the user requests that build. An unrelated server or agent change does not require building or installing an unchanged app.
- Direct iOS installs use the [identity-checked installer](docs/testing/ios-device-updates.md); never silently replace a legacy Nessie sign-in with a separate app container.
- **Android releases use local Gradle signing, including in GitHub Actions; never use Expo Cloud for Android builds.** Keep the app signing key outside Git and follow [mobile builds](docs/running-the-apps/mobile.md#android) and [release signing](docs/standards/build-and-release.md#android-signing). Tagged release preflight bounds Turbo typecheck concurrency on cold runners; see the same standard. iOS and Mac TestFlight releases use the UnlikeOtherAI Apple team and [the Apple publishing guide](docs/publishing-apple-testflight.md).
- **Android is already installed on dictator.** SDK: `$HOME/Library/Android/sdk`; Java: `/Applications/Android Studio.app/Contents/jbr/Contents/Home`. Set `JAVA_HOME` before declaring Java missing; follow [toolchain discovery](docs/running-the-apps/mobile.md#existing-android-toolchain-on-dictator).
- Rebuild the worker (`pnpm --filter @nessie/worker build`) after every turn where worker code changed: in local mode the API runs the worker embedded from its built `dist`, so source edits don't take effect until rebuilt. The dev API watches `worker/dist`, so a rebuild auto-restarts the embedded worker.
- `pnpm --filter @nessie/admin build` is for production/CI bundles only, not the dev loop.
- Heavy Prisma compilers and admin bundling use bounded 5 GiB heaps, and no package gets a larger one; see [build and release](docs/standards/build-and-release.md#lint-gates-and-generation-ordering). API and worker builds, typechecks and the focused tool-group harness share the workspace declaration boundary after Turbo’s `^build` prerequisite, including the separately compiled T3 transport; typecheck also retains `^typecheck`, and `getPrismaClient` constructs the client at its default type; the same guide explains both and what to do when a compiler nears its heap.
- **Member-management browser fixture builds:** manual fixture builds explicitly enable its preview entry; ordinary bundles omit it. Read [`docs/testing/member-management-e2e.md`](docs/testing/member-management-e2e.md) before changing that evaluation or its build cache inputs.
- **Durable local state — the dev database, uploaded bytes — lives outside the checkout, never inside a worktree, and is shared by all of them:** read [docs/standards/local-state.md](docs/standards/local-state.md) before changing `infrastructure/compose/docker-compose.yml`, the storage paths in `packages/config` or `packages/runtime`, or anything else that writes state a person would mind losing.
- **Desktop bundles, macOS signing (never ad-hoc unless Ondrej explicitly asks), keyless OIDC Windows signing, per-component Windows edge releases, the Developer ID signed and notarized executor menu bar DMG, lint-gated root builds, Prisma generation ordering, and migration immutability:** read [docs/standards/build-and-release.md](docs/standards/build-and-release.md) before building a desktop app or an installer, changing a build pipeline or Dockerfile, or touching `api/prisma/migrations/`.
- Server reporting configuration and symbol uploads follow [error reporting](docs/standards/error-reporting.md); grouped bug tickets, receipt-scoped investigation tools and project-shared evidence follow [Sentry issue triage](docs/standards/sentry-issue-triage.md).
- **Hosted admin error reporting:** the CI and Deploy admin images take the public `NESSIE_SENTRY_DSN` ingestion value from the repository Actions secret; a manual Compose build uses its host-only `.env`. See [build and release](docs/standards/build-and-release.md#hosted-admin-diagnostics) and [mobile crash reporting](docs/running-the-apps/mobile.md#native-crash-reporting-prerequisite).
- Native mobile connection recovery and its local headless journey follow [mobile connection recovery](docs/running-the-apps/mobile.md#connection-recovery).
- After every server start/restart, verify it is actually running: check the process is up, hit a health endpoint, or confirm the expected log output appears.
- Package manager: **pnpm**. Dependency patch/build steps stay serialized through `childConcurrency: 1`; see [installation races](docs/standards/build-and-release.md#private-git-dependencies).
- Real-provider local CTO verification and temporary subscription credentials: see [docs/testing/local-cto.md](docs/testing/local-cto.md).
- Private Git dependency credentials and isolated preparation follow [private Git dependencies](docs/standards/build-and-release.md#private-git-dependencies); never widen, commit or log credentials. Lifecycle-disabled local installs use [scoped pinned-source preparation](docs/testing/private-git-preparation.md).
- Run package tests through Turbo (`pnpm test`, or `pnpm exec turbo run test --filter=<pkg>`) **with `DATABASE_URL` exported for that run** — unset, every Postgres-backed suite silently skips and the run is green with zero database coverage. Turbo also builds the executor bridge fixture dependency for worker-only tests.
- Keep every individual test at or below five seconds on the supported CI runner. A longer test is permitted only in extremely exceptional circumstances with explicit user approval. Record the test name, measured duration, reason and approval alongside the test. Preserve the assertions when optimizing and measure the whole file as well as the individual cases. **The full testing standard** — why only the Turbo path is valid, the local worker-before-api ordering, the cross-platform isolated test runner and bounded `TURBO_CONCURRENCY` build limit, process/memory limits, the shared-database discipline (no global mutations, counts, or poller assumptions), Prisma-fake obligations, the mock-LLM harness, and the local SMTP/IMAP wire smoke: read [docs/standards/testing.md](docs/standards/testing.md) before writing or debugging any test.

Finance mock source checks follow [Finance mocks](docs/testing/finance-mock.md); live reference, capability, money, schedule and local UI tasks follow the [Clients–Finance focused catalog](docs/testing/focused-gates/clients-finance.md).

Board creation, settings and `ticket_board_create` have no style option; board storage, atomic column moves and removal follow [boards](docs/standards/board-lifecycle.md). Connected GitHub issue triage and direct-chat trigger setup follow [internal events](docs/standards/internal-events.md#connected-github-issue-triage) and [their focused gate](docs/testing/focused-gates.md#conversational-github-issue-triage). A trigger is private (its owner's alone, and its runs act as them) or team-wide (its runs act as the agent), derived from the identity it carries: read [trigger visibility](docs/standards/trigger-visibility.md) before changing who reads a trigger or who its run acts as.

## Ports

Local API/admin defaults, worktree overrides and server ownership follow
[local dev ports](docs/standards/dev-ports.md); read it before changing a port, resolver or dev script.

## Dev mode (hot reload)

- `pnpm dev` (repo root) = `turbo run dev --parallel`: API (nodemon) + admin
  (Vite HMR), on this worktree's resolved ports — 5454/5455 unless
  `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` say otherwise. Polling watchers are
  mandatory and must stay — see `AGENTS.md` → "Workflow" for why (fsevents is
  dead on this volume).
- After starting/restarting a dev server, verify it: hit `GET /health` on the
  API port and `GET /` on the admin port, and confirm `@vite/client` is present in the served
  admin HTML.

## Build (production / CI)

- Admin releases use [SemVer](docs/standards/admin-releases.md); every PR adds an immutable English entry under the [release notes standard](docs/standards/release-notes.md), which covers the required CI gate, archive and future grouped releases.

- Executor CLI packages, Homebrew app casks and WinGet manifests follow [package distribution](docs/releasing-executor-packages.md), including container checkout trust; build candidates separately from publication. The nessie.works download page, the `downloads.nessie.works` bucket and manifest it reads, and the Publish Downloads workflow follow [public downloads](docs/releasing.md#public-downloads).
- Installed SIWC verification uses the separate mock-provider Linux candidate in [package distribution](docs/releasing-executor-packages.md#build-candidates-without-publishing), never a runtime authentication override or a published release.
- macOS personal custody uses the native helper, immutable release and Developer ID signed app-bundled helper described in [menu bar builds](docs/running-the-apps/executor-menu-bar-macos.md); unsigned candidates never enable credentials.
- The opt-in `dev:chatgpt-installed-fixture` companion runs the real API/worker and installed CLI through private pipes; its isolated database/account and public controls are in [the installed Linux journey](docs/testing/executor-chatgpt-installed-linux.md).
- Managed native launch creation, immutable releases, persistent Linux/Windows machine custody barriers and final signed Windows launcher manifests follow [runtime custody](docs/executor-protocol/managed-runtime-custody.md); compilation alone does not establish installed personal-login eligibility. Executor build/test jobs use Node 24; staging probes actual SQLite authorization under [runtime requirements](executor/docs/automatic-updates.md#runtime-requirements).

- `pnpm --filter @nessie/admin build` produces the static admin bundle
  (`dist/`) with Brotli/gzip copies and fails over its size budget on your machine; CI fails a branch only for weight it adds
  ([hosted admin delivery](docs/standards/build-and-release.md#hosted-admin-delivery-and-the-bundle-budget));
  `pnpm --filter @nessie/admin preview` serves it. Prod/CI only —
  use `pnpm dev` for the local loop.
- The backend image installs `libarchive-tools` for Documents archive browsing and extraction; see [knowledge-base requirements](docs/knowledge-base-requirements.md).
- The Linux desktop workflow generates Prisma, builds `@nessie/executor` with
  its workspace dependencies, and prepares the packaged runtime before Tauri
  builds; keep that ordering aligned with the Windows desktop workflow.
- Everything else — workspace patches in filtered Docker contexts, backend document-reader ABI and smoke checks, desktop and App Store bundles, signing, lint-gated root
  builds, Prisma generation ordering, migration immutability:
  [docs/standards/build-and-release.md](docs/standards/build-and-release.md). Native wrappers retain accepted admin releases with explicit Update/Cancel; follow [native admin caching](docs/standards/native-admin-cache.md). Its shared cache controller, packaged iOS HTTPS document transport and probe follow the same guide.

## Production deployment

- Production is **self-hosted on Hetzner** (`178.105.82.46`) as Docker
  containers behind the host's shared Caddy edge proxy. It is **not** GCP
  Cloud Run — the old GCP workflow/spec are retired
  ([docs/phase2-gcp-deployment-spec.md](docs/phase2-gcp-deployment-spec.md)
  is historical).
- URLs: public web `https://nessie.works`, browser sign-in `https://nessie.works/login`,
  admin `https://<organisation>.nessie.works/<team>/…`,
  API `https://api.nessie.works`.
- **Authoritative guide: [docs/deployment.md](docs/deployment.md)** — first
  deploy, redeploy, the container stack and compose files, proxy trust,
  config reference, MCP secret store, and SSO status.
- `infrastructure/terraform/` and `.github/workflows/deploy-gcloud.yml` are the
  **planned** Cloud Run topology from Phase 4 of the horizontal-scaling plan,
  not the retired 2024 attempt and not production. Nothing has been applied and
  the workflow has no push trigger. Runbook:
  [docs/deployment/gcloud.md](docs/deployment/gcloud.md).

## Linting

- **TypeScript**: strict mode (`strict: true` in tsconfig), ESLint with `max-len`, `noImplicitAny`, `noUnusedLocals`
- **React hooks**: `react-hooks/rules-of-hooks` and `react-hooks/exhaustive-deps` run as errors over `admin/src`, `admin/test` and `packages/sign-in-surface/src`; a deliberate omission needs an `eslint-disable-next-line` with the reason beside it, never a silent one.
- **Swift**: SwiftLint with strict mode, warnings treated as errors; the executor macOS build checks it before packaging (see [macOS menu bar builds](docs/running-the-apps/executor-menu-bar-macos.md)).

## Natural-language intent is model-judged — never string-matched

- Never detect user intent, addressing, relevance, sentiment, or meaning by
  string comparison, keyword lists, regexes, or phrase heuristics against
  message content. Understanding what a message means is always the model's
  job, so behaviour is natural and works in any language, with slang,
  misspellings, and informal phrasing.
- Deterministic code may act only on **structural facts** that require no
  interpretation of content: explicit @mention entities (structured
  references), channel membership/bindings/roles, message authorship (human
  vs agent) and type, budgets/cooldowns/rate limits, and run invariants.
- No "looks like a question" checks, no trigger-word lists, no language
  detection branches. Agent-facing replies and notices follow the user's
  language because the model infers it, not because code detects it.
- Test fixtures for engagement/intent paths must include non-English, slang,
  and misspelled inputs.

## Code Quality

- Strict linting. Builds must not pass without all lints passing.
- No patches on patches. No fallbacks unless required by functionality. Diagnose and fix root causes.
- Before reusing code that hasn't been reused before: pause, plan a refactor, execute it maintaining best architectural practices, then reuse.
- Code files: 500 lines max. Exceeding the cap is an architectural signal — split along cohesive responsibility seams via a real refactor, never by dumping into `-extras`/`-helpers` files.
- No over-engineering. Build the simplest thing that satisfies the current goal. No premature abstractions, no speculative generality, no backwards-compat shims unless functionality requires them.

## Documentation & Goals — update with every change

Every change must keep documentation and stated goals in sync with the code. This is part of the definition of done, not a follow-up.

- When behaviour, architecture, or a public contract changes, update the affected `docs/` document(s) in the same turn.
- When a change alters a project goal or scope, update the goal where it is stated (`docs/brief.md`, the relevant spec, and this file if the standard itself changes).
- When a feature is removed or superseded, delete or move its doc to `docs/done/` — do not leave stale specs describing code that no longer exists.
- A change that touches the MCP surface, ports, build steps, or workflow must update `AGENTS.md` accordingly.
- If a change has no documentation impact, that is fine — but the decision to skip must be deliberate, not forgotten.
- **This file carries only what every session needs.** A rule
  that belongs to one subsystem or one activity lives in its own file —
  `docs/standards/` for standards, `docs/` for guides and specs — and appears
  here as a one-sentence signpost plus a link. Growing an inline section
  instead of routing it is the defect this structure exists to prevent.
- `pnpm lint` caps this file at 950 lines on a branch and 1000 on `main`; the
  gap absorbs concurrent merges. A branch over the cap routes a section out,
  never raises the limit.

Explicit goal ownership, root technical admission and criterion-linked completion follow [the goals standard](docs/standards/goals.md). Goal tools never grant authority or enable ordinary-chat continuation.

## Verification

Failing CI uses the selected team’s GitHub app, with device-local repository choices and limits; routes and focused checks follow [GitHub CI](docs/testing/github-ci.md). Computers never collect GitHub checks.

The per-feature focused Turbo gates and headless journeys are catalogued in
[docs/testing/focused-gates.md](docs/testing/focused-gates.md) (including [popover dismissal](docs/testing/popover-dismiss.md) and the opt-in [UI catalog](docs/design-system/catalog.md)); find every
component the diff touches there before verifying, and add a new gate there,
never here. Team rename verification is listed there under General settings; private-agent creation, conversation opening and store reads share its original-owner authority gate.

Project archive permissions and retained datasets follow [project archives](docs/testing/project-archives.md); shared UOA team archive, held deletion, billing and signed-out recovery follow [team archives](docs/testing/team-archives.md).

- **UI tests must never run in CI.** This includes React component-rendering
  tests (`@nessie/admin test:ui`), Playwright/browser suites (`test:e2e:*`),
  and native UI automation. Keep them out of GitHub Actions and any scripts
  CI invokes. The admin's ordinary `test` command must remain unit-only;
  run relevant UI suites locally and headless when verifying UI changes.
  See [the testing standard](docs/standards/testing.md).

- Maintain the [agent capability evaluation guide](docs/testing/agent-capability-evaluation-guide.md); evaluations are request-only, never a mandatory release checklist. [Multilingual tool-group evaluation](docs/testing/tool-group-language-evaluation.md) covers the opt-in probe; its machine-only Models-page WebMCP/API doorway uses finite campaign preparation, creator-owned reconciliation and immutable legacy readback under the [authenticated transport](docs/testing/tool-group-evaluation-transport.md), with the scoped Turbo checks in [reliability focused gates](docs/testing/agent-reliability-focused-gates.md).

- Every UI change must be visually verified using Playwright before considering the work complete.
- Page-assistant resizing, greeting, composer rules and loading use the local-only [layout journey](docs/testing/site-agent-gates.md); shared page specialists use [Page Help](docs/testing/focused-gates/page-help.md).
- Use Playwright (`mcp__plugin_playwright`, or a local Playwright script) to load `http://localhost:<admin port>/<path>` — 5455 unless this worktree set `NESSIE_ADMIN_PORT` — screenshot the affected page, and confirm the feature renders correctly.
- Always run Playwright headless unless the user explicitly requests otherwise.
- This applies to all frontend work: new components, layout changes, styling fixes, and interaction flows.

## Organisation administration

Organisation owners and admins have identical product management permissions;
real ownership, personal privacy, UOA authority, last-owner continuity and
platform super-admin remain distinct. Read
[organisation administration](docs/standards/organization-administration.md)
before changing role gates, UI or assistant mirrors; [Super users verification](docs/testing/admin-homes-navigation.md) covers app-wide access; Super users › Safeguarding also needs the safeguarding-reviewer flag ([safeguarding review](docs/standards/safeguarding-review.md#the-reviewers-page)).

Connected-mail inspection, exact-UID mark-as-read and quiet unattended mail outcomes follow
[connected mailboxes](docs/standards/connected-mailboxes.md#unattended-mail-outcomes-and-read-disposition).

Owner-scoped private PA automatic replies, their Email received permission review, project-only document
lookup and locked current-source dispatch through `email_trigger_reply` follow [email trigger replies](docs/standards/email-trigger-replies.md).

Mail reader formatting, received-file access and the headless `test:e2e:mail-reader`
journey follow [connected mailboxes](docs/standards/connected-mailboxes.md#reading-formatting-and-received-files).
Ordinary Reply all and MCP compose-card reply continuity use the same reader/composer;
focused gates and restricted-reply boundaries follow [Reply all](docs/testing/mail-reply-all.md).

## Architecture

The Site agent script and Help/Chat pilot, selected-team inference billing, current-page WebMCP index, single-event field fill and explicit focused-field blur, ephemeral page screenshots and versioned reviewed procedures follow [Site Agent Toolbox](docs/site-agent-toolbox.md); shared control adapters and local function checks follow [capability verification](docs/testing/site-agent-capabilities.md), and the manual-only [live driver](docs/testing/site-agent-live.md) proves real sign-in and teaching; commercial subscription activation remains separate. The reusable host-session handoff, frame-only session storage, cookie-free renewal/disposal and typed funding recovery follow [the embed SDK contract](docs/testing/site-agent-embed-sdk.md#inheriting-the-hosts-selected-team). The helper doorway remains available on every admitted screen; deployment-origin recovery and the desktop/phone retry journey follow [the helper pilot guide](docs/testing/site-agent-pilot.md).

**The codebase.**

- **API** (`api/`, default port 5454) — multi-tenant REST control plane: auth (OIDC/session), channels, tasks, approvals, triggers, MCP connector management, token ledger, audit log
- **Worker** (`worker/`) — async execution service: agentic loop, task scheduling, trigger delivery, mailbox processing
- **Admin** (`admin/`, default port 5455) — full product interface for operators and knowledge workers
- **Desktop** (`desktop/`) — Tauri shell for the hosted admin. Developer ID releases include the local executor; the sandboxed Mac App Store/TestFlight variant deliberately does not. Signing policy and build recipes: [docs/standards/build-and-release.md](docs/standards/build-and-release.md).
- **Web** (`web/`) — public landing page only, prerendered in 41 languages, docs and Solutions included; read [website localisation](docs/standards/website-localisation.md) before changing its copy, addresses or build; the same package builds family.nessie.works as a second site ([Nessie Family](docs/plans/2026-11-17-family-teams/overview.md))
- **Packages** (`packages/`) — shared runtime, scheduling, policy, and type libraries
- **Guardrails** ([docs/architecture.md](docs/architecture.md)) — things to avoid when creating files, organizing code, sharing logic, and preserving security/testability boundaries

Rules that apply wherever you are working are stated here in full. Rules that
belong to one subsystem are **routed**: this section names the invariant in a
sentence and links the file that states it completely.

**A routing entry is a signpost, not a summary you may implement against.** The
one-liner exists so you can tell whether the rule is in play; it deliberately
omits the identifiers, the failure it was written after, and the corollaries
that make it followable. When your change touches a routed area, open the linked
file first. Standards files live in `docs/standards/` and are authoritative;
when one changes, the same turn updates it, not this section.

- All standards, specs, and design decisions live in `docs/`; bounded skill discovery, exact-release search and empty-page recovery follow [platform skills](docs/standards/platform-skills.md).
- AI model customer prices are advisory UOA-rated credits; the backend-only Ledger card path and disclosure contract follow [model availability](docs/standards/inference-model-availability.md#customer-price-disclosure).
- Designer tool-policy overrides and their catalogue defaults follow
  [global agents](docs/standards/global-agents.md); positive entries are not an allowlist.
- Generic task workers, purpose metadata, inherited model lanes and their durable receipt/resume contract follow [generic workers](docs/standards/generic-workers.md).
- Agent Store publication, preparation, review and independent installation follow [the Agent Store standard](docs/standards/agent-store.md).
- Agents Nessie provides for a team to hire (the Sales Director), their hire (a person's act in the admin, with no MCP tool), recruit key and setup list follow [Nessie recruits](docs/standards/nessie-recruits.md); a platform superuser edits, safety-checks and publishes them and the ready-made sub-agents as packages, with no release, and an agent downloads as a package (settings, documents, checklists, skills, picture; never what it gathered) from its page, under [agent templates](docs/standards/agent-templates.md).
- When a document is finished, move it to `docs/done/`.
- New code goes into `api/`, `admin/`, `web/`, `worker/`, `packages/`;
  reusable concepts are re-implemented in `packages/`.
- Follow the architecture guardrails and anti-pattern list in `docs/architecture.md` before creating files, reorganizing code, or reusing logic.
- For API work, follow [API architecture](docs/standards/api/architecture.md); the [architecture review](docs/reviews/2026-10-16-api-architecture-review.md) tracks deviations and refactoring acceptance criteria.
- For admin UI work, follow [admin architecture](docs/standards/admin/architecture.md) and load feature code on demand, never from the shell ([admin first load](docs/standards/admin/first-load.md), gated by `pnpm lint:admin-first-load`); the [admin review](docs/reviews/2026-10-16-admin-architecture-review.md) tracks verified gaps and refactoring acceptance criteria.
- Follow the provider system and frontend architecture in `docs/provider-system-and-frontend-architecture.md`.
- Follow the implementation phases in `docs/implementation-phases.md`.
- **Agent voice, reactions and the working marker.** Agents answer at
  colleague length, react rather than reply when a message needs registering
  but no answer, and paint 👀 on the message a run is working from.
  Read [`docs/standards/agent-voice.md`](docs/standards/agent-voice.md)
  before writing code here.
  Official Odoo and Google Analytics forms, provider calls and focused verification follow [official data connectors](docs/standards/official-data-connectors.md).
  Compact product concepts and per-conversation access, including the versioned
  external-agent host-context contract, use the same standard;
  the focused Turbo gate is `test:product-awareness` on `@nessie/worker`, `@nessie/runtime` and `@nessie/api`.
- **Jev channel decisions.** A room's Details (How agents respond) and the
  Personal Assistant share the enum policy; configured work carries its authorizer through queued runs.
  A room without a policy asks Jev first and the generative orchestrator only
  on Jev's doubt; a run's completion review and watch disposition do the same.
  Read [`docs/standards/channel-decision-policy.md`](docs/standards/channel-decision-policy.md)
  before changing classification, policy editing or its execution.
- **Workflow classifier.** A `classify` step asks a decision model one typed
  question and each outcome is a path; one contract file names the outcomes for
  the designer, the validator and the worker, a workflow with one is a tree
  written depth-first whose paths never join, and nothing names the model.
  Read [`docs/standards/workflow-classifier.md`](docs/standards/workflow-classifier.md)
  before changing the step, its branches or its card.
- **A recurring watch keeps one rolling status message.** A sweep that finds
  nothing edits the watch's own status line in place instead of adding a
  message, so ninety-six quiet sweeps a day stay one line.
  Read [`docs/standards/rolling-watch-status.md`](docs/standards/rolling-watch-status.md)
  before writing code here.
- **Theming and the design system.** All colour lives in
  `admin/src/styles.css` as tokens; one tab bar, one identity tile, one
  composer, one dialog shell, no nesting, a switch saves when it is pressed,
  and a page a person passes *through* is painted in the menus' colour rather
  than the work surface's.
  Read [`docs/standards/design-system.md`](docs/standards/design-system.md)
  before writing code here.
- **Agent voice and telephone call foundations.** Browser voice uses the API
  as a credential broker; telephone media needs a separately admitted server
  bridge. The focused `test:product-awareness` gate covers Twilio wire and
  call-status ordering alongside agent voice settings; `test:voice-provider`
  covers regional Twilio Call operations and team-visible telephone data;
  `test:telephone` covers signed webhooks and UOA service assertions; passive SMS delivery and automatic recovery follow [SMS inbox delivery](docs/testing/sms-inbox-delivery.md);
  `test:voice-intent` covers the
  prepaid outbound intent against an exclusive migrated database.
  Read [`docs/standards/voice-calling.md`](docs/standards/voice-calling.md)
  before writing code here.
- Personal Kelpie account connectivity, outbound gateway authentication, canonical
  browser-control requests, same-device Browser presentation, exact-tab jobs and durable completion follow [Kelpie connectivity](docs/standards/kelpie-connectivity.md); native SDK ownership, separate local profile references and UOA host grants, iOS source Pods/scenes, Android resource merges platform build inputs, short Windows build paths and bounded failure logs follow [embedded Kelpie](docs/plans/2026-11-08-embedded-kelpie.md) and [SDK packaging](docs/standards/build-and-release.md#embedded-kelpie-sdk-inputs).
- **Stack, agentic-loop run budgets and run lifecycle.** The stack itself, the
  advisory effort targets (metering, prompt suggestions, checkpoints, compaction), budget
  threshold alerts, and the active-run lifecycle controls.
  Read [`docs/standards/tech-and-run-budgets.md`](docs/standards/tech-and-run-budgets.md)
  before writing code here.
  Main response length is guided by the shared prompt, never an application
  token ceiling; verified provider completion capacity is applied before root
  reservation and transport. The focused gate is `test:output-capacity`; provider
  protocol requirements and real budgets are documented there.
- Enterprise SSO original-proof admission, revocation consumer readiness and its machine command follow
  [UOA session assurance](docs/standards/uoa-session-assurance.md).
- **UOA owns the org structure, not just the people in it.** Where UOA SSO is
  configured, its organisation and team hierarchy maps **1:1** into Nessie: one
  UOA organisation is one Nessie `Organization` (bound by the unique
  `Organization.externalOrgId`), and one UOA **team** is one **team** inside
  it — a team IS the UOA team; a project is Nessie's own and lives inside one.
  Flattening several UOA organisations into one local container, or keeping any
  second server-side copy of the org hierarchy, is the same violation as duplicating
  identity rows, with the same remedy: an API-backed refactor plus a data
  migration, never a compatibility copy. Creation, renames, the unbound no-IdP
  install, route families, and the standing duplication gaps:
  read [docs/standards/team-model.md](docs/standards/team-model.md) before
  writing code here — the local model is still called `Team` and its
  `projectId` foreign key currently points the wrong way. The rule itself
  lives in `docs/brief.md` → "Current SSO identity invariant"; non-authoritative
  client-side caches, including localStorage snapshots, are allowed.
- **Teams are wholly independent; the organisation shares only people, its
  owner/admin and settings.** No project, channel, conversation, agent,
  document, ticket, connection or search result crosses from one team to
  another, for an organisation owner or admin either; "public" means public
  within the team. The selected team is required by the existing access
  predicates and checked before every other arm — never a second enforcement
  layer (no row-level security, database roles or signed scopes) and never a
  snapshot of data that can be resolved by id. Read
  [the team model](docs/standards/team-model.md#the-team-is-the-data-boundary)
  before writing a read, a list or a search.
- **A team is reachable at `<team>.<org>.<base domain>`, and Nessie stores
  neither label.** The organisation slug is the tenant DNS key and the team slug
  is unique only inside it, so a flat `<team>.<base>` is forbidden rather than
  merely discouraged. Resolving a hostname is a lookup that grants nothing — the
  team switch that follows is the authorization — and matching one is a
  label comparison, never a suffix test, or `evil-nessie.works` passes. On a
  tenant hostname the tenant is the brand, palette included (waits stay [neutral](docs/standards/team-hosts.md#one-waiting-surface)), which is the one
  carve-out from "the sign-in screen is instance state". An organisation's own
  address opens the team of somebody with exactly one there — counted from
  their own directory, never the organisation's — and is the directory of their
  teams otherwise. Certificates for both kinds of address are issued on
  demand, gated by `/api/hosts/tls-check`, which verifies the **team** and not
  just its organisation because a certificate for a guessed label would burn
  the whole zone's weekly allowance; the `*.nessie.works` block that serves
  organisations takes `api`, `app` and `www` down unless each carries
  `tls force_automate` *and* a policy of its own, which cost an outage to
  learn: read [docs/standards/team-hosts.md](docs/standards/team-hosts.md)
  before touching host routing, CORS, tenant branding, or the edge.
- **Multiple signed-in accounts on one device.** Every sign-in keeps its
  refresh family in a cookie slot of its own (`nessie_refresh_<slot>`), named
  per request by `x-nessie-account-slot` through the one helper in
  `api/src/lib/refresh-cookie.ts`; a slot may be cleared, logout never clears
  the original `nessie_refresh`, and switching accounts is a slot refresh
  queued through the one session coordinator. Adding an account asks the
  provider for its account chooser (`prompt=select_account`, forwarded by UOA
  to Google). Read
  [docs/deployment-modes-and-auth-spec/multiple-accounts.md](docs/deployment-modes-and-auth-spec/multiple-accounts.md)
  before touching refresh cookies, sign-in, sign-out or the account menu.
- **Automatic team access by verified email domain — Nessie holds the policy,
  UOA still authorizes every grant.** Every grant is a relay to `addTeamMember`
  carrying a fresh org-scoped subject assertion for the administrator who
  authorized the rule — never backend mode, never a local membership write; no
  call names a role and no path removes a membership.
  Read
  [docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md](docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md)
  before writing code here.
- **Paired agents (Nessie as an MCP server).** A paired credential names a
  human and can never reach more than they can; publishing is an approval, never
  a scope; and pairing itself is governed by the settings cascade and visible to
  an owner. ChatGPT, Claude and Claude Code connect through the OAuth 2.1
  authorization server at `/mcp/oauth/*`. CLI agents use the device grant.
  Both reach one consent decision. Per-tool team admission uses the instance-owned UOA authorizer. Tools declare `effect`, `title` and external reach. [Tool sections](docs/standards/paired-agents.md#tool-sections) are Projects and tickets, Documents, Tables when enabled, Agents, Calendar, Coding sessions, [Finance](docs/testing/finance-mcp.md) (a program prepares, the person posts), Website, Clients · Inbox, Clients · Outbox and email, Clients · People and CRM, Clients · Campaigns, Clients · Channels, Clients · Phone, and [Team](docs/standards/paired-agents.md#replace-the-selected-teams-avatar) (avatar consent, one-use proof and deployment).
  Every Clients action mirrors the UI except the person-only steps listed there; messaging customers, calls, purchases and batch or newsletter Send/Resume require `clients_send`. CRM adapters follow [paired agents](docs/standards/paired-agents.md#crm-records-and-fields); internal discovery/preparation and exact private requests follow [outreach](docs/standards/outreach.md#internal-management-tools).
  `website_tools` separately gates hosted page tools; `agents_read`/`agents_write` reach agents and their sub-agents, and `calendar_read`/`calendar_write` the [team calendar](docs/standards/team-calendar.md) and [calendars kept in Nessie](docs/standards/nessie-calendars.md), through the functions their screens call. `https://nessie.works/mcp` is a
  proxied alias named back as the resource (`NESSIE_MCP_ALIAS_ORIGINS`), never a redirect.
  Read [`docs/standards/paired-agents.md`](docs/standards/paired-agents.md)
  before writing code here; connecting a client is
  [connecting MCP clients](docs/connecting-mcp-clients.md), including selected-team ticket assignment; board-card page MCP and WebMCP checks, including truncated-page scope boundaries, follow [card tool coverage](docs/testing/card-tools.md). The directory
  listings are [MCP directory submissions](docs/mcp-directory-submissions.md).
  The local headless pairing fixture and its opt-in source aliases follow [the pairing dialog contract](docs/standards/paired-agents.md#personal-security-navigation).
- **Agent communications and prior work.** Conversation history, attributed updates and readable specialist exchanges share existing surfaces and access gates; read [agent communications](docs/standards/agent-communications.md).
- **Personal-assistant tools and route mirroring.** A PA tool that does what a
  person does by clicking calls the same function that person's button calls,
  and mirrors that route's authorization exactly. Discovery and exact schemas
  enter every agent through one execution-scoped `tool_catalog`. The PA holds every builtin
  whatever its policy says, except what a tool declares belongs to another
  kind of agent. An ordinary agent reaches
  the setup verbs only through the explicit `project_operator` grant, on the
  live requester's own turn in a project channel it is in; the narrower
  `project_creator` grant only creates a project, also in that person's direct
  conversation with it.
  Read [`docs/standards/personal-assistant-tools.md`](docs/standards/personal-assistant-tools.md)
  before writing code here.
- **Designed specialist teams and temporary workers.** Ordinary agents form
  reusable teams; the Designer and Sub-agents tab share the graph, authority
  and durable return contract. A ready-made sub-agent (the Researcher, on the cheapest level its hirer may choose) is one function behind the tab, the Designer, the agent's own live-turn tool and MCP. Read [specialist teams](docs/standards/specialist-teams.md)
  before changing delegation, its tools or diagrams.
- **Outcome-led cooperation.** Job setup approval, model profile pins, bounded
  Manager–Designer assignments, access resume and team lifecycle follow
  [outcome cooperation](docs/standards/outcome-cooperation.md).
- **Agent design starts with system discovery and a reviewable operating plan.**
  The Designer's `agent_design_discover` read and diagram proposal cards follow
  [operating proposals](docs/standards/agent-design-proposals.md).
- **Global agents, specialist delegation and `agent_handoff`.** App-provided
  agents are blueprints in code, one `systemManaged` row per organisation,
  reachable through a per-user single-agent DM.
  Read [`docs/standards/global-agents.md`](docs/standards/global-agents.md)
  before writing code here.
- **Dashboard Designer's shared workspaces, table source links, live deltas and schedules** follow
  [dashboard authoring](docs/dashboard-designer.md), [source authority](docs/dashboard-source-authority.md), and linked capability,
  conversation-lifecycle and browser-evaluation contracts; widgets are drawn per [dashboard widgets](docs/standards/dashboard-widgets.md).
- **Project peer collaboration and task-owned Checklist.** Explicit project tool
  grants preserve the requesting person's access and the research disclosure
  basis; see [global agents](docs/standards/global-agents.md) and the
  [task-owned Checklist](docs/standards/ticket-activity.md#task-owned-checklist) and
  [sales workflow verification](docs/testing/sales-agent-collaboration.md).
- **An approval is answered in the conversation it came from, and there is no
  list of them.** Every path that opens a request writes a card into a thread;
  an isolated specialist assignment uses its own thread, and an approver who
  cannot see that conversation gets the
  card in their own Personal Assistant one. Read
  [`docs/approval-gating-spec.md`](docs/approval-gating-spec.md) → "Core rules"
  before adding an approval kind or a surface that lists them.
- **Financial work follows editable guidance.** CFO asks drafts or full,
  researches local rules and independently checks calculations. Authentication
  is a human handoff; payments need human consent. Read
  [financial guidance](docs/standards/financial-guidance.md).
- **Disclosure boundaries — what an agent read decides who may read its answer.**
  Every read that enters a run's context feeds the `ConsumedSourceSink` in the
  same change; an empty basis means unrestricted, so a forgotten read fails
  open. Context the platform assembles itself — recall, and the room history of
  a run no person is live in — never restricts a reply in its own room.
  Memory follows the person asking: automatic recall takes only what the whole
  room may read, anything more is fetched on request as that person, and what
  they ask to be shared becomes the room's own content.
  Authorized executor access has no additional private-conversation write veto.
  Private conversation directory output and search follow the same
  [disclosure standard](docs/standards/disclosure-boundaries.md); read it before writing code here. Its one exception, a team's admins reading a supervised member's conversations with agents (the member is told), follows [member supervision](docs/standards/member-supervision.md); what such a conversation's run concludes — tell a supervisor, or withhold it for a safeguarding reviewer and tell nobody in the team — follows [the safeguarding review](docs/standards/safeguarding-review.md); admin-written guidance, agent hours and the agents a member may use follow [member agent rules](docs/standards/member-agent-rules.md).
- **Agent ownership, visibility and edit authority.** An agent belongs to a
  person, the org tree is a read-time JOIN, and ownership — not the org-owner
  role — decides who may edit which field.
  Read [`docs/standards/agent-ownership.md`](docs/standards/agent-ownership.md)
  before writing code here.
- **Agent chat cards.** One card system with a closed block vocabulary; the
  press is claimed once by a conditional UPDATE and writes a real user message.
  A button may carry a prepared tool call that its answer runs, once, before any
  model turn.
  Read [`docs/standards/agent-cards.md`](docs/standards/agent-cards.md)
  before writing code here.
- **A board owns its tickets and its columns.** A project has many `Board`s,
  and `Task.boardId` says which one a ticket is on — `null` meaning the
  project's default board, which is where every writer that knows nothing about
  boards (agent runs, triggers, inbound mail) lands. External sources pin one
  owning board. Removal requires an explicit delete, archive, or move choice;
  read [board lifecycle](docs/standards/board-lifecycle.md). One board's
  work never appears on another; `boardTaskPoolWhere` is the only place that
  decides. `Task.status` stays the single lifecycle truth and a board placement
  is a `TaskBoardPlacement` pin over it that is ignored once its column's
  category no longer matches. Placement is resolved server-side by
  `resolveBoardPlacement` (`@nessie/team-admin`) — never in the client — and
  board/column/field/source administration, plus iteration
  create/update/delete, is gated by `canModifyProject`
  (`requireProjectModifier` at the route): any member of the project, or an
  organisation owner or admin — the equal-rights rule in
  [docs/standards/team-model.md](docs/standards/team-model.md).
  Read [docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/overview.md](docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/overview.md)
  before writing code here.
- **A ticket type is its board's, an epic is a ticket whose type holds
  tickets on the same board, and one writer keeps the tree true.** Each board
  keeps its own types, as it keeps its labels; a ticket's type must be one of
  its home board's — the writer's rule, since a default-board ticket has no
  board id for a foreign key — and follows a moved ticket by name and role. An
  epic's tickets are one level deep, on its board; `task-hierarchy.ts` alone
  writes `parentTaskId`, under the ticket's and the epic's row locks and then
  the project's, and every read names an epic only to a reader who may read it.
  Read [`docs/standards/ticket-types-and-epics.md`](docs/standards/ticket-types-and-epics.md)
  before writing code here.
- **Ticket comments, files and labels are one `@nessie/team-admin` function
  each, called alike by the route, the MCP tool and the worker builtin.**
  Bytes enter only through `POST /api/uploads` and are linked to a ticket,
  readable through the `taskId` arm of `canAccessAttachment`; removing a file
  is a mark (who, when, why), not a delete — it stays downloadable, has no
  restore, and a comment delete marks its files; a comment is its author's;
  labels belong to the ticket's home board (`Task.boardId ??` the project
  default) and follow a moved ticket by name; sync replaces only source-owned
  labels and never imports a narrower-audience comment.
  Ticket reads never create folders; the [folder audit](docs/testing/automatic-document-folders.md) records other producers. For ticket activity, internal document/folder links and explicit copies, read [`docs/standards/ticket-activity.md`](docs/standards/ticket-activity.md)
  before writing code here.
- **Ticket workflows.** Project Manager configures assignment and column rules
  from Configure Board Settings; one written workflow guides every ticket type,
  and existing Computers grants govern machine access. Read
  [`docs/standards/ticket-work.md`](docs/standards/ticket-work.md) and [sponsored serial research](docs/plans/2026-11-10-serial-board-research.md) before changing these paths.
- **The workflow designer.** Steps keep world coordinates and one bounded
  viewport (40%–200%) moves the canvas — wheel pans, Ctrl + wheel and a pinch
  zoom around the pointer, a background drag pans, fit never enlarges — with a
  step's settings beside the canvas or in a sheet, one grouped step menu
  reached from the left palette, a right-click or a step's "+", and a Remove
  that asks first. Read
  [`docs/standards/workflow-designer.md`](docs/standards/workflow-designer.md)
  before changing the canvas, a step or its settings.
- **Document triggers.** Every canonical version write announces itself inside
  the save (`onVersionCreated`); a watched save opens one quiet window per
  (trigger, page), whose review carries metadata only — the agent reads the
  change through `kb_page_diff`'s gates — never wakes on the agent's own
  edits, reaches a ticket's live work only for the same agent, and pauses the
  trigger with a health reason when access to its space is lost.
  Read [`docs/standards/document-triggers.md`](docs/standards/document-triggers.md)
  before writing code here.
- **Internal events.** A catalogue event is fired inside the transaction that
  made its fact durable and wakes the agent holding an enabled `event` trigger
  on it, in its scope, in a thread of its own, as itself: one indexed read,
  one delivery per dedupe key, each subject's wakes bounded by its event's wake
  limit, and untrusted wakes confined to their event's tool categories. A new
  event is one catalogue entry and one fire call.
  Read [`docs/standards/internal-events.md`](docs/standards/internal-events.md)
  before writing code here.
- **Provider reasoning ("thinking").** Every OpenAI-shaped stream is read
  for both reasoning spellings, the thinking switch is a per-dialect decision
  made at the transport boundary (DeepSeek `thinking`, DashScope
  `enable_thinking`, everyone else `reasoning_effort`), thinking is asked for
  only on a streamed non-JSON turn, and a turn's reasoning rides on its
  assistant message so DeepSeek's tool rounds get it back.
  Read [`docs/standards/inference-reasoning.md`](docs/standards/inference-reasoning.md)
  before writing code here.
- **Live document streaming.** Streaming taps the model's own tool-call
  arguments; the live lane never touches durable storage, and editing is deltas
  rather than a rewrite.
  Read [`docs/standards/live-document-streaming.md`](docs/standards/live-document-streaming.md)
  before writing code here.
- **Spreadsheets.** Per-page locking, canonical identity, engine migrations,
  worker import/export, agent resize/format/export, live publication and the
  `test:spreadsheet-publication` gate follow [the spreadsheet standard](docs/standards/spreadsheets.md).
  Read it before writing code here; read [team tables](docs/standards/team-tables.md) before changing Tables, team databases or the `table_*` tools.
- Who is in a document or spreadsheet — people and agents, the `collab.*` lane events, `kb_page_presence` — is one stateless layer; read [collaboration presence](docs/standards/collaboration-presence.md) before changing it.
- **Executor-fronted local MCP servers.** `mcp.tools` and `mcp.call` are a
  transport onto servers the reviewed policy names (by default every installed
  local app, minus those its owner switched off), never a capability of their own; only a server's name travels, so its launch spec stays on the host and
  out of every message; availability rides the heartbeat rather than the signed
  descriptor, because installing the software must cost no revision; and absent
  never means empty, at any layer — a policy that names nothing permits nothing,
  and a Kelpie that could not look has not found nothing. The pair is the one
  bundle that carries across runs, and only into the launching person's own
  follow-ups under a conversation lease, each bound afresh. The built-in
  coding-sessions bridge acts as the machine's own user, so only a private
  executor's pairing owner may drive it.
  Local program discovery offers compact metadata search; selected schemas retain their load budget and calls retain their executor deadline.
  Read [`docs/standards/executor-local-mcp.md`](docs/standards/executor-local-mcp.md)
  before writing code here.
- **Local Ollama agents are bound owner-host-only and never fall back to cloud.**
  A user/team setting permits setup but grants no machine access; the
  computer's own owner picking its model and pressing Save pins it, with no
  machine-side approval; sharing that computer with the team lets teammates
  run a team agent on it; availability is a separate expiring agent lease. Read
  [`docs/standards/local-ollama-agents.md`](docs/standards/local-ollama-agents.md)
  before touching local discovery, bindings, host transport, presence or its
  user/executor surfaces; automatic reconnects use [the focused gate](docs/testing/focused-gates.md).
  A saved choice mirrors whatever model its computer runs: its reported (or owner-entered) context and vision; follow [the endpoint contract](docs/plans/2026-10-09-executor-openai-endpoints.md#images).
  Claude Code and Codex signed in on a paired computer are `local_cli` hosts under the same rules, paid by their owner's own plan; read [local CLI engines](docs/standards/local-cli-engines.md).
- **Sequential task sets** use deterministic import, scheduling and output;
  native agent tools share the UI's authority, and configured Ollama search
  stays on the selected executor. Read
  [docs/standards/task-sets.md](docs/standards/task-sets.md) before changing them. Original workbook previews, agent `kb_workbook_read` (`test:workbook-read`), linked progress ledgers, `appendToSource` outputs and opt-in `test:workbook-file` checks follow [task-set artifacts](docs/standards/task-set-artifacts.md).
- **A capability that can stop working owns the way a person finds out.**
  Classify the failure into a state that names its remedy, persist the reason,
  and alert exactly once per transition; recovery is explicit, never
  auto-healed at login.
  Read [`docs/standards/capability-health-alerts.md`](docs/standards/capability-health-alerts.md)
  before writing code here.
- **A tool declares where it belongs; no surface guesses.**
  `BuiltinToolDefinition.category` is required and its vocabulary is
  `TOOL_CATEGORIES`; no surface infers a category from an id prefix.
  Read [`docs/standards/tool-categories.md`](docs/standards/tool-categories.md)
  before writing code here.
- **An agent's mailbox is its own store.** Emails to the team members who switched an agent's emails on follow [agent email subscribers](docs/standards/agent-email-subscribers.md); flight search and web pictures follow [travel search](docs/standards/travel-search.md). Read [agent email](docs/standards/agent-email.md)
  before writing code here; its scope and verification section links the product contract and inbox journey.
- **A connected mailbox is somebody else's store.** Read [connected mailboxes](docs/standards/connected-mailboxes.md)
  before writing code here for the separate access/effective-user decisions, pinned send authority and content-free review doorways.
- Outbound email uses one [company signature](docs/standards/email-signatures.md), appended when the body is fixed, and one [email composer](docs/standards/email-composer.md).
  Body pictures, video stills, document links and send admission follow [email media](docs/standards/email-media.md).
- **A Facebook Page, Instagram account or WhatsApp number is a Clients channel
  through Meta's official API only.** One sealed token per Page, one owning organisation per
  account (a database index), a webhook verified before it is queued, a send
  marked `dispatching` before Meta is called and never re-sent when its outcome
  is uncertain, and an agent that answers only on a channel it was added to,
  with 24 hours and nothing else.
  Read [`docs/standards/clients-meta-channels.md`](docs/standards/clients-meta-channels.md)
  before writing code here.
- **A website chat is a Clients channel, and the channel decides what a
  public run may touch.** The bubble a team puts on its own site is one more
  `web` endpoint designed on a page of its own; a visitor's wake holds only
  the Clients reply tools and reads only the folders the page names, whatever
  the agent's own access says; the key is public, Allowed websites locks
  browsers only, and the limits bound every other caller. Text ownership and host adapters follow [translation checks](docs/testing/website-chat-translations.md). Read [`docs/plans/2026-10-16-website-chat/overview.md`](docs/plans/2026-10-16-website-chat/overview.md)
  before writing code here.
- **A customer's message drives real work only as a typed request a separate, confined run carries out**; read [customer services](docs/standards/clients-services.md) before writing code here. A customer's run records outcomes, notes, returns and alerts only through the closed `clients_record` form that code applies, and a stage or next step only on a person's Approve; read [customer-run records](docs/standards/clients-records.md).
- **Clients sender identities use one typed assignment flow per address or number.**
  Read [contact identities](docs/standards/comms-contacts.md),
  [message CRM suggestions](docs/standards/clients-crm-message-suggestions.md) and
  [CRM records](docs/standards/clients-crm-records.md) and [client next steps](docs/standards/client-next-steps.md) before changing related routes or tools.
- **A contact list is its team's, and a member is a CRM record by reference.**
  Every source an import reads — a file, pasted text, Mailchimp, LinkedIn,
  Mailchimp — is staged as one table and takes the importer's one path; another
  service is read a bounded page per request, and a Mailchimp or LinkedIn
  sign-in lasts one import, its token erased when the read ends.
  Read [`docs/standards/comms-contact-lists.md`](docs/standards/comms-contact-lists.md)
  before writing code here.
- **A newsletter is one email sent once to one contact list, through the team's own mailbox.**
  Read [the newsletter standard](docs/standards/newsletter.md) before changing its audience, rendering, sending, links or approval.
- **An outreach batch is one message on one Clients channel, approved once and sent as one conversation message
  per recipient; an unknown outcome is never resent.** Read [`docs/standards/outreach.md`](docs/standards/outreach.md) first; its local headless journey is `test:e2e:outreach`.
- **The Outbox holds one agent-prepared message per person; preparing sends nothing, and only a person's Send or schedule sends.** Read [`docs/standards/clients-outbox.md`](docs/standards/clients-outbox.md) before writing code here.
- Outbox tracking tools require `clients_read` to read the team setting and `clients_write` to change it or a draft. Changing the team setting also requires team management access. Changing a draft requires edit access and its current revision. Turning tracking off for the team retires its issued pixels and deletes recorded opens. See [Outbox email tracking](docs/standards/clients-outbox.md#tracking-outbox-email).
- **A contact form is a signup form's machinery with its own submissions, and its list requires consent.**
  Read [`docs/standards/contact-forms.md`](docs/standards/contact-forms.md)
  before writing code here.
- **Accounts are one list, one grant and one explanation.** `GET /api/accounts`
  projects the stores that hold logins into one row with one status mapper;
  the one grant write fans out to the table that already decides, through its
  own writer and guard, and never writes a mailbox's second decision; Check
  access composes the runtime's own evaluators and never restates them.
  Read [`docs/standards/accounts.md`](docs/standards/accounts.md)
  before writing code here.
- User-authored MCP connectors may use HTTP/SSE remote endpoints only. Cloud-side stdio process execution is disabled at catalog, instance, dispatch, and worker boundaries; HTTP/SSE/OAuth URLs must pass the SSRF guard. Use remote MCP runners for private networks or local machines.
- Custom-app transport correction keeps the saved endpoint and credentials fixed; its owner/admin rule and shared SSRF check are in [MCP connector management](docs/standards/mcp-connectors.md) and [the App Store](docs/standards/app-store.md).
- **Model levels and where models run.** Super users map six tiers to a
  model, a Standard and a Deep effort per place; an organisation chooses its
  place and who may choose each level, as defaults or required for every
  team; an agent on the organisation's models stores a tier and its Thinking,
  never a model. One resolver answers every picker and every run and fails
  closed, and a person's own model (their plan, their computer) is outside
  all of it.
  Read [`docs/standards/inference-model-availability.md`](docs/standards/inference-model-availability.md)
  before writing code here.
- Production chat defaults to DeepSeek's own inference (`deepseek/deepseek-flash`) through Ledger in both API and worker; route configuration follows [inference and embeddings](docs/deployment/inference-and-embeddings.md).
- **Outbound egress is IP-pinned, not just validated.** Anything reaching a
  caller-, operator- or model-supplied address goes through `@nessie/runtime`
  `safeFetch`/`pinnedFetch` (raw sockets through `resolveVettedAddresses`);
  the root `eslint.config.js` egress block bans global `fetch` as the ratchet.
  Read [`docs/standards/egress.md`](docs/standards/egress.md)
  before writing code that dials out.
- **Nothing a second instance cannot see.** The API and the worker run as N
  replicas: no module-scope mutable state, every periodic job claims its work
  or takes `withSweepLock`, every run is fenced and resumable, `SIGTERM` drains
  inside sixty seconds, and realtime publishes under a per-scope advisory lock
  held across insert and commit, so id order is commit order;
  the horizontal-scaling block in the root `eslint.config.js` is the ratchet.
  Read [`docs/standards/horizontal-scaling/overview.md`](docs/standards/horizontal-scaling/overview.md)
  before writing code here.
- **The App Store (`/admin/apps`).** One row is one app on `McpCatalogEntry`; the store
  reads a decision rather than re-deriving one, and connect orchestrates the
  existing OAuth/instance machinery; Nessie's own apps are one JSON file each in `packages/nessie-apps`, written to rows only by the deploy-time `sync:apps`;
  all agents can offer private connection and explicit routine-recovery cards in their conversations.
  Read [`docs/standards/app-store.md`](docs/standards/app-store.md)
  before writing code here; API apps (REST services run in-process from reviewed manifest definitions whose `write` operations always ask the person) follow [API apps](docs/standards/api-apps.md).
- **MCP connector management and external-agent products.** Catalog, instances,
  probe, projection, credentials, secret store, library, discovery and OAuth
  live in `@nessie/mcp-manage` and are never forked; the same `tool_catalog`
  loads guides and selected schemas, while connector access follows install
  metadata and credentials enter through secure forms.
  Read [`docs/standards/mcp-connectors.md`](docs/standards/mcp-connectors.md)
  before writing code here.
  The separately installed DeepCRM endpoint is an instance-level setting documented there.
  Personal MCP destination/source-author checks use the focused `test:app-recovery` Turbo gate documented there.
- **DeepWater — default OFF, explicit per-agent grant, always via Ledger.**
  Enabling DeepWater provisions a team-scoped tool-projecting instance routed
  through Ledger; every research is agreed as a brief with DeepWater's planner
  first and comes back to the conversation it came from, and the brief, grant
  bundle and legacy handoff rules are exacting. Ledger relays nothing back:
  DeepWater pushes progress, settled turns and outcomes straight to a signed
  receiver, and each turn or outcome only triggers the read the worker's
  `deep-water-watch` backstop makes as the requester, which delivers a finished
  research exactly once, under its research card with an explicit-recipient
  alert to the person who asked, or as one run that wakes the agent that
  asked; progress streams to the card and never wakes anyone. Its `report.md`
  and `sources.csv` are served only
  behind the run's viewer predicate, and a person's brief is theirs alone until
  it is launched.
  Read [`docs/standards/deepwater.md`](docs/standards/deepwater.md)
  before writing code here, including Dissertation settings and schema upgrades. Contract, delivery, accounting and browser
  checks are listed in [focused gates](docs/testing/focused-gates.md).
- **DeepCRM is the only CRM store, linked automatically to the selected UOA
  team; every call acts for one person.** Agent tools are projected from
  DeepCRM's `tools/list` with its `_meta` classes, granted per tool or group
  through the one explicit-grant writer, signed as the person the run carries,
  and an `input_required` answer is an approval card whose continuation runs
  as the presser.
  Read [`docs/standards/deepcrm.md`](docs/standards/deepcrm.md)
  before writing code here; typed MCP, bulk upsert, exact-create recovery and sealed family-specific human CRM decisions follow [Clients CRM](docs/standards/clients-crm-records.md); model/MCP revision references follow [photo acceptance](docs/testing/clients-mcp-photo.md).
- **Xero is a first-party connector.** Named draft tools keep draft semantics;
  the common sender validates credential targets and tenant scope without a
  blanket financial-effect restriction. Read [Xero](docs/standards/xero.md).
- **HubSpot is an agent connector only**, never CRM storage or a dedicated sync
  surface. Agents orchestrate authorized transfers; legacy history stays intact.
  Read [HubSpot](docs/hubspot-sync.md) and [verification](docs/testing/hubspot-sync.md).
- **Customer billing stays in UOA.** Tariffs, statements, credits, top-ups, subscriptions and Stripe lifecycle are authoritative in UOA.
  Nessie renders UOA-authored display models and stores no commercial state.
  Read [`docs/standards/customer-billing.md`](docs/standards/customer-billing.md)
  before writing code here. **Paid work requires funding first.** The default is the regular paid plan; free seats and free usage require separate explicit UOA assignments. Platform-funded consumables have no credit grace and must reserve funded coverage before dispatch. Invitations collect before activation; adding a person during the free trial (one week by default, a UOA billing setting like every other period) requires payment for all seats. Billing recovery never opens a dialog: one reminder below the screen bar while access continues, one page with the way to billing once it is held, generic employee notices and actionable authorized-admin notices. A failed access check pauses nothing; only UOA's answer holds access, and only paid consumables stop the moment credits run out. Retain the existing renewal grace rules. See [payment admission](docs/standards/payment-admission.md) and its [manual checks](docs/testing/paid-operation-manual.md).
  Shared browser setup and funding follow [central browser billing](docs/standards/central-browser-billing.md); its [focused gate](docs/testing/focused-gates/central-browser-billing.md) covers the real UOA adapter boundary and opt-in provider proof.
- **Builtin `web_search` is Ledger-only, and Ledger picks the engine.** Every
  call posts to Ledger with signed provenance — the multi-provider Purpose API
  route when one is configured, else the single Serper route — so adding
  SerpAPI or Brave is a Ledger route change, not a Nessie deploy; `present`
  posts the page as a search card whose pager is a human search door.
  Read [`docs/standards/web-search.md`](docs/standards/web-search.md)
  before writing code here.
- **Individual Communications Connector.** Per-user OAuth connections normalise
  into a CommsEvent store through @nessie/comms-connect; the connector layer
  carries no reasoning logic.
  Read [`docs/standards/comms-connector.md`](docs/standards/comms-connector.md)
  before writing code here.
- **Google and Microsoft scopes, capabilities and approvals.** A provider scope
  is a capability in one catalog and every check on it fails closed; an approval
  over provider content binds the content, not its handle. Read
  [Google](docs/standards/google-workspace.md) or [Microsoft 365](docs/standards/microsoft-365.md)
  before writing code here; the Microsoft calendar follows [Microsoft calendar](docs/standards/microsoft-calendar.md), and what teammates see of a person's calendar, working hours and time off, the Calendar page and a meeting for a group follow [the team calendar](docs/standards/team-calendar.md).
- Executor terminal sessions are built in: the agent names the program, the computer's command rules decide whether it starts, and they use tmux on Mac/Linux and ConPTY on Windows; agent writes send exact text or a named key; read [the session guide](docs/executor-protocol/terminal-sessions.md) for the launch rules, sharing, agent tools and native verification.
- Live coding sessions — the daemon doorbell socket and its wake triggers, `executor.session.changed` to a session's watchers, the owner's `executor_session` alerts and sealed request answers — follow [live sessions](docs/executor-protocol/live-sessions.md).
- **Dev** is the section below Projects: every piece of coding work running on the computers a reader can reach, updated the moment a session changes. A session's owner can send it input and answer what it asks — approvals, questions and secrets — from cards on its page; people it is shared with only read. `/dev/:computer/:task` and `/admin/computers/:id/sessions/:sid` render one component. Read [the Dev section](docs/standards/dev-section.md) before changing it.
- Executor sharing is direct: people receive use or admin access, projects and the current team receive use access; read [executor sharing](docs/standards/executor-sharing.md) and [original session custody](docs/standards/executor-original-session-custody.md) before changing it. The computer's owner's pause there is presence **Paused on the computer** and availability `owner_paused` ([owner pause](docs/executor-protocol/owner-pause.md)); it reads its teams' names person-free through the signed `POST /api/executor-daemon/teams` ([team names](docs/executor-protocol/team-names.md)).
- Folder sync mirrors every document a private computer's owner can read in its team, sensitive and restricted included, to a local folder two ways, with the server as arbiter and every write revision-checked and receipted; read [folder sync](docs/standards/folder-sync.md) and its [focused verification gates](docs/testing/folder-sync-verification.md#focused-gates) before changing the journal, routes or engine.
- Existing Codex/Claude session discovery and experimental Queue/Push use the
  existing executor authorization and one default-on local disable switch; see
  [existing coding sessions](docs/plans/2026-09-26-existing-coding-sessions/overview.md).
- Built-in agents keep requester-private checklist inventories in their exact home
  conversations; shared blueprints never own personal working state. Automatic
  recall and private checklist writes share the intrinsic owner/home/agent source boundary.
  Tool catalog operation/reference separation, dynamic discovery and authorized recovery follow [operation discovery](docs/standards/personal-assistant-tools.md#discover-operations).
  See [personal checklist scope and catalog verification](docs/plans/2026-09-30-personal-todos-and-tool-discovery.md).
- Board column emoji is optional in the existing column create/update tools and
  travels through the shared column-name display; see [boards as built](docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/as-built.md).
- The CFO and its selectable drafts or full bookkeeping workflow use the existing global-agent
  homes, cards, browser grants and Xero connection. See
  [the finance plan](docs/plans/2026-10-05-finance-agent/overview.md) and
  [global agents](docs/standards/global-agents.md#cfo).
- Admitted working context, strategy settings, exact assignment protection and evidence follow [working context](docs/standards/working-context.md).
- Incoming mailbox actions, cadence, named Clients roles and exact human-answer continuations
  follow the [mail setup controls](docs/standards/connected-mailboxes/incoming-mail.md#setup-tools-and-verification)
  contract; Google email onboarding unit and browser gates follow [browser suites](docs/testing/browser-suites.md).
- Live private PA/Designer project cleanup uses `project_delete` and the canonical
  project authority/deletion service; its focused worker identity gate and unchanged
  resource blocks follow [personal-assistant tools](docs/standards/personal-assistant-tools.md).
- Common Email received setup, live private PA self discovery and explicit bound shared Review/Designer destinations with captured human membership and queued admission use the existing event engine and canonical writers; see [email triggers](docs/standards/email-triggers.md).

## Personal model subscriptions (Your AI plans on Connected accounts)

Personal provider connections stay pinned at admission and never fall back to Ledger credits.
Server-side Codex is retired. New ChatGPT connections use personal OAuth on Nessie Computer;
credentials and inference remain on that computer in every server deployment mode.
The remaining provider grants, vault custody, discovery and accounting follow
[personal model subscriptions](docs/standards/personal-model-subscriptions.md);
read that standard before changing this area.

## Embeddings — routed separately, one pinned width

Intrinsic procedure-only agent feedback, trusted source IDs, durable semantic indexing and the super-admin review surface follow [system tool feedback](docs/standards/system-tool-feedback.md).

Embeddings are configured independently of chat (`NESSIE_EMBEDDING_*`,
resolved once in `createModelClient`), and
`EMBEDDING_DIMENSIONS` is the single source of truth for the vector width —
never write the number anywhere else.
Read [`docs/standards/embeddings.md`](docs/standards/embeddings.md)
before writing code here.

## File storage & accounting — single chokepoint

All blob file operations go through the one `@nessie/runtime` `FileService`,
and storage accounting is part of the file op, never optional; uploads stream,
previewable uploads own a thumbnail, and a run's context carries its messages'
attachments through the same chokepoint; non-image content is read on demand
through bounded `attachment_read` text ranges or PDF extraction. A chat file's
viewer saves an accounted copy to Docs without moving its message attachment.
Read [file storage](docs/standards/file-storage.md) and [document extraction](docs/standards/document-extraction.md)
before writing code here.

## DeepTest native adapters — local source and scoped execution

Read [DeepTest native adapters](docs/standards/deeptest-native-adapter.md) before changing this boundary.

## Agent documents — required core, one shared home

Every ordinary agent has canonical `AGENTS.md` and `personality.md` versions
in its one `@nessie/knowledge` home; run admission pins and authorizes them,
while the remaining files and idempotent `kb_folder_create` use the ordinary tools.
Read [agent documents](docs/standards/agent-documents.md) before changing this boundary;
[repair verification](docs/testing/agent-core-restore.md) covers explicit restore and recovery.

## Agent memories — one view, read as the person looking

What an agent learned lives in remember.ninja and is shown, corrected and
forgotten on its page under Advanced › Memories (Admin → Agents) as the person looking,
inside the selected team, filtered by the one memory gate; Memory in Apps ›
Integrations holds the connection and Check connection, and Remember's source
callback answers from the same gate, statelessly. Pairing is one shared secret, set by
environment and verified on deploy. Maintenance fences bind the original external UOA team;
explicit local personal preferences remain reviewable when the service is disconnected and use
the focused `test:local-memory` gate. The service protocol gate is `test:remember-protocol`
with exported `DATABASE_URL` and the hosted test ring. Runs recall from it through
the one recall entry point under the room's gate, and admit to it after the
run as the person who asked. Read
[`docs/standards/agent-memories.md`](docs/standards/agent-memories.md) before
writing code here.

## Cloud browsers — a second transport, not a second browser surface

Read [shared browser control](docs/standards/browser-control.md#cloud-and-private-browser-transport-invariants) before changing cloud transport, private browser grants, login stores or saved tabs.

## Conversational Agent Designer access

The Designer acts only with the live requesting member's authority. Generic
agent updates must continue to reject protected keys; protected builtins and
MCP tools use their specialist grant service, and DeepWater remains an atomic
bundle whose revocation waits for that agent's unlaunched briefs and any open
launcher run. Read
[docs/plans/2026-09-20-agent-designer-capabilities-and-output-recovery.md](docs/plans/2026-09-20-agent-designer-capabilities-and-output-recovery.md)
before changing these contracts.

## Settings — one cascade, and a lock a person can see

Use the single `ScopedSetting` organisation → team → person cascade, including
value-free locks and visible lock ownership; read [scoped settings](docs/standards/scoped-settings.md)
before changing this boundary.

## Message reply threads (#233)

Reply threads, where a run replies versus what it reads, one-on-one rooms, conversations with an agent and liveness follow [reply threads](docs/standards/reply-threads.md); read it before writing code here. A room's incoming webhooks (Details › Webhooks) follow [channel webhooks](docs/standards/channel-webhooks.md).

## Web Push & user alerts

Browser Web Push is a second push transport alongside native APNs/FCM, with
crypto in-process (`packages/push`, RFC 8291/8292) — authoritative guide:
[docs/web-push.md](docs/web-push.md). Direct @mentions write durable
per-recipient `UserAlert` rows (mute suppresses push, never the row);
read [`docs/standards/user-alerts.md`](docs/standards/user-alerts.md)
before writing code here; nullable display contracts and the focused gate are in [identity readers](docs/testing/identity-readers-delivery.md). Invitation/announcement consumers use `test:identity-consumers`, local-only `test:ui:identity-consumers`, and headless `test:e2e:invitation-people`/`test:e2e:announcement-confirmation-people`; see [consumer verification](docs/testing/identity-consumers-delivery.md). Reader/Designer CI admission corrections use `test:identity-ci-correction`; see [focused verification](docs/testing/identity-ci-correction.md).

## Provider-linked calls + ringing

Read [provider-linked calls and ringing](docs/standards/calls.md) before changing meeting links, call tools, audience-scoped realtime or push.

## Docs

- [brief.md](docs/brief.md) — Historical architecture brief (see banner)
- [build-ai-coworker.md](docs/done/build-ai-coworker.md) — Historical macOS app build plan (moved to done/)
- [context-window-optimization-audit.md](docs/done/context-window-optimization-audit.md) — Historical audit of LLM context-window usage in the agentic run pipeline
- [known-limitations.md](docs/known-limitations.md) — Code-verified register of current limitations (status taxonomy; re-verified 2026-10-15)

Exact agent-authored message scheduling and its always-available agent tools
follow [personal-assistant tools](docs/standards/personal-assistant-tools.md#exact-scheduled-messages-for-every-agent);
verify with the focused `test:scheduled-messages` Turbo gate.

Telephone protocol-2 media admission, prepaid grant references, signed stream
recovery and current acceptance gaps follow
[agent telephone voice](docs/plans/2026-10-20-agent-telephone-voice.md#protocol-2-telephone-runtime-implementation-not-live-acceptance).

Telephone transfer, participant-scoped output history and the focused database concurrency gate follow [telephone lifecycle](docs/testing/telephone-lifecycle.md).
Saved DeepCRM event watches and their checks follow [record watches](docs/standards/crm-record-watches.md) and [watch verification](docs/testing/crm-record-watches.md).

Live computer readings, account pooling, the three layouts and the separate Failing CI page follow [the dashboard guide](docs/testing/computer-dashboard.md); native history and input follow [the computer data contract](executor/docs/computer-data.md) and [focused checks](docs/testing/focused-gates.md#live-computers-and-conversations).
