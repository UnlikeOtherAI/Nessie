# Nessie Agent Standards

When designing any page or building any UI in the admin or in Nessie, consult
[the UI design skill](skills/ui-design/SKILL.md).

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
   ([team model](docs/standards/team-model.md#the-team-is-the-data-boundary)).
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

## Navigation — one framework

Anything that moves a person between screens, opens an overlay, or handles
Back goes through the navigation framework — read `docs/navigation/overview.md` first.
It is the only way, and adding a second one is the defect Rule zero names.

Screen bars share the `@nessie/screen-bar` descriptor across web and native
renderers; read [the native shell contract](docs/navigation/native-shell.md)
before changing their data, publishers, actions or layout.

## Workflow

- Worktrees are mandatory. The main project checkout always stays on `main`; never edit it directly. Every task — and every parallel agent/CLI — works in its own git worktree under `.worktrees/` (gitignored), on a task-specific branch. Never reset, clean, or discard another worktree's or agent's work.
- **`main` is protected: every change lands through a pull request, and only a green one can merge.** Nothing pushes to `main` directly — the branch rejects it, for admins too. When a task is done, push the branch and open a PR (`gh pr create`). Twelve check names are required — Lint, Type Check, Build, Test, Upgrade Path, Mock-LLM Smoke, Multi-Instance Smoke and the three-leg `Production Image {app,admin,web}` matrix from the CI workflow, and Linux Desktop Bundle and Windows Native from the Desktop CI workflow (`desktop-ci.yml`, split out so a desktop build never holds a server deploy) — and both workflows run on the branch push, so the checks are already reporting by the time the PR exists. They run **in parallel** — the one `needs` is `Test`, the check that stands for its eight test legs (API in three shards, worker unit, worker database in two shards, the executor packages, every other package; `scripts/ci-tests.mjs`) — so a red Lint no longer hides whether the tests passed, and the merge gate is the required-check list rather than job ordering. **`Production Image` builds only changed image inputs on branches and `main`, without pushing them; main reuses verified unchanged images with updated revision metadata; every run that builds an image saves it (main for three days, a branch for one, and the hourly `Purge Artifacts` workflow deletes what Deploy can no longer use well before that), and Deploy publishes the exact images after the gate passes — an identical-tree branch run can promote immediately when it saved all three** (see [redeploying](docs/deployment/redeploying.md)), because every other check compiles the workspace on the runner with the whole repo on disk, while the images build from a partial context each Dockerfile assembles by hand — so anything a context omits used to surface only in Deploy, after merge. An import of `scripts/dev-ports.mjs` added to `admin/vite.config.ts` passed all nine checks, merged, and then broke production promotion. **Browser UI suites do not run in GitHub Actions.** Run relevant headless suites locally through the existing `@nessie/admin` `test:e2e:*` commands when UI verification is needed; see [the testing standard](docs/standards/testing.md). Each job resolves its own scope through `scripts/ci-scope.mjs`: on branches and main, Turbo tasks are narrowed with `--affected` (main compares against a successful ancestor run of the same workflow); test legs, smoke and upgrade suites, desktop bundles, and each production image build skip their expensive steps when their inputs did not change. Required check names still report. Shared workspace build inputs widen workspace checks only; unrelated root scripts and workflow files use their own checks. Native bundles and installers follow their own changed inputs, so a Turbo test configuration change never starts an MSI compiler. Automated nightly audits and an unavailable verified baseline retain the CI full-run policy; they do not require unrelated local builds by an agent. Main does not force a full run merely because it is main. Required checks still report explicit skips, and main saves all three built or reused image artifacts for Deploy; see [the testing standard](docs/standards/testing.md). Turbo's cache is shared per task across jobs and runs, and a test pass on unchanged inputs is replayed in CI only ([testing](docs/standards/testing.md#turbos-cache-in-ci)), which is what keeps the serial `^typecheck` chain cheap — do not remove that chain to parallelise it, as it is also what puts a package's dependencies into its typecheck cache hash. **No human approval is required: merge as soon as the checks are green** (`gh pr merge --merge`), in the same turn — do not leave finished work parked in a PR unless the user says otherwise or verification is blocked. Then in the main checkout run `git switch main && git pull --ff-only`, remove the worktree (`git worktree remove …`), and delete the merged branch. **Removing a worktree deletes everything inside it, so nothing durable may live there** — the local database once did, as a bind mount under `.nessie/docker/postgres`, and a routine removal destroyed the entire local install without one loud failure. The rule and the one-time migration are in [docs/standards/local-state.md](docs/standards/local-state.md); `pnpm lint` enforces it. Branches are not required to be up to date with `main` before merging: merge traffic is heavy and forcing a re-sync per merge would serialise everything. This gate exists because a stale test once kept `main`'s CI red for 25 consecutive merges while the separate Deploy workflow shipped every one of them.
- **Verification follows the current task's changed components only.** Use the task/PR diff, including uncommitted edits, to select focused checks. Do not build, compile, install or visually test an unchanged component because it shares this monorepo or because another session changed it. Native bundles and MSI compilers require a change to that native component's own inputs; adding a Turbo test task does not qualify. Required CI check names still report successful explicit skips outside their scope. See [verification scope](docs/standards/testing.md#verification-scope).
- Commit and push after every turn. No exceptions. If there is nothing to commit, skip.
- **Production promotion is exact-SHA gated.** The serialized Deploy workflow
  Server Codex retirement additionally requires the protected external compatibility floor and non-rolling holder stop proof; follow [credential-authority cutover](docs/deployment/server-codex-retirement.md), including its exception to backup rollback.
  promotes the newest commit on `main` that CI has verified — by its own
  successful trusted main CI run, or by a successful branch run on its identical
  Git tree whose images were saved, when its first parent is verified too — the
  tip when the tip is verified, otherwise the newest verified ancestor, because
  requiring the tip itself stalled production for hours under merge traffic.
  A push to `main`, a green main CI run and a manual dispatch all use the same
  gate; an automatic wake-up never re-ships or rolls back what is live, and a
  run that promotes nothing says so in its title and summary. Read
  [`docs/deployment/redeploying.md`](docs/deployment/redeploying.md) before
  changing deployment automation.
  Bounded GitHub metadata deadline recovery and its diagnostic limits follow
  the same guide; a request timeout never grants promotion eligibility.
- Local dev runs with hot reload via `pnpm dev` (root) — API (nodemon) + admin (Vite HMR) in parallel, on this worktree's ports (5454/5455 by default; see "Ports"). (Defaults moved from 5554/5555 to dodge an Android emulator squatting on those ports; production internal port stays 5554.) Admin and API source edits reload automatically; **do not hand-build the admin to see changes.** The repo sits on a macOS data-volume path where fsevents is dead, so watchers must poll: Vite `server.watch.usePolling` and `nodemon --legacy-watch`. Don't remove these.
- **Build requests:** Install a release on the named device when the user requests that build. An unrelated server or agent change does not require building or installing an unchanged app.
- **Android releases use local Gradle signing, including in GitHub Actions; never use Expo Cloud for Android builds.** Keep the app signing key outside Git and follow [mobile builds](docs/running-the-apps/mobile.md#android) and [release signing](docs/standards/build-and-release.md#android-signing). Tagged release preflight bounds Turbo typecheck concurrency on cold runners; see the same standard. iOS distribution awaits the approved Apple account.
- **Android is already installed on dictator.** SDK: `$HOME/Library/Android/sdk`; Java: `/Applications/Android Studio.app/Contents/jbr/Contents/Home`. Set `JAVA_HOME` before declaring Java missing; follow [toolchain discovery](docs/running-the-apps/mobile.md#existing-android-toolchain-on-dictator).
- Rebuild the worker (`pnpm --filter @nessie/worker build`) after every turn where worker code changed: in local mode the API runs the worker embedded from its built `dist`, so source edits don't take effect until rebuilt. The dev API watches `worker/dist`, so a rebuild auto-restarts the embedded worker.
- `pnpm --filter @nessie/admin build` is for production/CI bundles only, not the dev loop.
- Heavy Prisma compilers and admin bundling use bounded 5 GiB heaps, and no package gets a larger one; see [build and release](docs/standards/build-and-release.md#lint-gates-and-generation-ordering). The API build reads every workspace dependency through its built declarations after Turbo’s normal `^build` prerequisite, and `getPrismaClient` constructs the client at its default type; the same guide explains both and what to do when a compiler nears its heap.
- **Member-management browser fixture builds:** manual fixture builds explicitly enable its preview entry; ordinary bundles omit it. Read [`docs/testing/member-management-e2e.md`](docs/testing/member-management-e2e.md) before changing that evaluation or its build cache inputs.
- **Durable local state — the dev database, uploaded bytes — lives outside the checkout, never inside a worktree, and is shared by all of them:** read [docs/standards/local-state.md](docs/standards/local-state.md) before changing `infrastructure/compose/docker-compose.yml`, the storage paths in `packages/config` or `packages/runtime`, or anything else that writes state a person would mind losing.
- **Desktop bundles, macOS signing (never ad-hoc unless Ondrej explicitly asks), keyless OIDC Windows signing, per-component Windows edge releases, the Developer ID signed and notarized executor menu bar DMG, lint-gated root builds, Prisma generation ordering, and migration immutability:** read [docs/standards/build-and-release.md](docs/standards/build-and-release.md) before building a desktop app or an installer, changing a build pipeline or Dockerfile, or touching `api/prisma/migrations/`.
- **Hosted admin error reporting:** the CI and Deploy admin images take the public `NESSIE_SENTRY_DSN` ingestion value from the repository Actions secret; a manual Compose build uses its host-only `.env`. See [build and release](docs/standards/build-and-release.md#hosted-admin-diagnostics) and [mobile crash reporting](docs/running-the-apps/mobile.md#native-crash-reporting-prerequisite).
- Native mobile connection recovery and its local headless journey follow [mobile connection recovery](docs/running-the-apps/mobile.md#connection-recovery).
- After every server start/restart, verify it is actually running: check the process is up, hit a health endpoint, or confirm the expected log output appears.
- Package manager: **pnpm**.
- Real-provider local CTO verification and temporary subscription credentials: see [docs/testing/local-cto.md](docs/testing/local-cto.md).
- **Private Deep.Agent package access.** CI and Docker use the externally
  managed `DEEP_AGENT_READ_TOKEN` (fine-grained `deep.agent` Contents:Read);
  never commit, log or persist it.
- Agent to-do lifecycle, completion-card association and explicit continuation adoption follow [the focused checklist verification](docs/testing/agent-todo-lifecycle.md); run `test:todo-lifecycle` through Turbo with `DATABASE_URL` exported.
- Run package tests through Turbo (`pnpm test`, or `pnpm exec turbo run test --filter=<pkg>`) **with `DATABASE_URL` exported for that run** — unset, every Postgres-backed suite silently skips and the run is green with zero database coverage. Turbo also builds the executor bridge fixture dependency for worker-only tests.
- Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](docs/plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).
- Generated-document recovery uses `test:document-recovery` through Turbo and the headless `@nessie/admin` `test:e2e:document-recovery` journey; see [document recovery](docs/testing/document-recovery.md).
- **The full testing standard** — why only the Turbo path is valid, the local worker-before-api ordering, the cross-platform isolated test runner and bounded `TURBO_CONCURRENCY` build limit, process/memory limits, the shared-database discipline (no global mutations, counts, or poller assumptions), Prisma-fake obligations, the mock-LLM harness, and the local SMTP/IMAP wire smoke: read [docs/standards/testing.md](docs/standards/testing.md) before writing or debugging any test.

Mail processing, attachments, sender inboxes, Clients composition and Gmail Send recovery
follow the [mail verification checklist](docs/standards/testing.md#mail-verification),
which retains their focused Turbo gates and local headless journeys.

Project-optional billing admission and null-safe root proof use `test:run-billing-origin` on API, runtime and worker through Turbo with `DATABASE_URL` exported; see [run budgets](docs/standards/tech-and-run-budgets.md).

Workflow admission, durable approval effects and exact-version publication use `test:workflow-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see [workflow recovery verification](docs/testing/workflow-admission-recovery.md).
Approval-effect fixture corrections use the narrower `test:approval-effect-recovery` gate with the same database and environment; see the same guide.
Route responsibility refactors use `test:route-size-boundaries` through Turbo with an exclusive migrated database; the enforced cap and focused gate follow [route size boundaries](docs/standards/route-size-boundaries.md).
DB build metadata stays with its cached outputs; see [incremental build cache](docs/standards/build-and-release.md#database-incremental-build-cache).
Document creation receipts, guarded publication and omitted-position moves use the same gate; the isolated `test:knowledge-move-reorder` case and recorded evidence follow [workflow recovery verification](docs/testing/workflow-admission-recovery.md).

Fenced takeover of abandoned root reservations and checkpoint recovery use
`test:run-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see
[run budgets](docs/standards/tech-and-run-budgets.md).

Durable composer sends, transactional agent wakes and same-key retry follow
[message recovery](docs/testing/message-recovery.md); run `test:context-integration`
through Turbo with `DATABASE_URL` exported.

One-off UOA debug login, recipient session ownership, and family logout follow
[debug login](docs/standards/debug-login.md). Run focused server checks through
`DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`.

UOA cold-start renewal, response recovery and refresh-family races use
`DATABASE_URL=… pnpm exec turbo run test:auth-refresh --filter=@nessie/api`;
see [authentication](docs/deployment-modes-and-auth-spec/authentication.md#refresh-tokens-rotating-server-tracked).

Live paired/voice admission, realtime freshness, selected-team directories, presence and import scopes use
`test:identity-boundaries` through Turbo with an exclusive migrated `DATABASE_URL`; see
[identity boundaries](docs/testing/identity-boundaries.md); selected-team MCP credential principal targets use focused `test:mcp-credential-targets` on API with the same database discipline.
Canonical current-self/profile and authenticated avatar reads use the focused
`test:uoa-profile-consumers` Turbo gate; remaining UOA mirror retirement follows
[the identity migration](docs/plans/2026-10-14-uoa-identity-retirement.md).
Historical message authors and committed acknowledgements use `test:message-author-authority`
through Turbo with an exclusive migrated `DATABASE_URL`; `test:message-author-recovery`
reruns the PostgreSQL history and handoff fixtures after setup corrections; see [identity boundaries](docs/testing/identity-boundaries.md).
Agent-card respondent and resolver labels use `test:agent-card-people` through
Turbo with an exclusive migrated `DATABASE_URL`; see [agent cards](docs/standards/agent-cards.md).
Existing Admin standing/session labels use the focused `test:machine-attribution` Turbo gate;
see [Admin audit verification](docs/testing/admin-audit-remediation.md#machine-access-human-attribution).
Admitted DM people and nullable PA presence use Admin `test:dm-people` through Turbo;
see [DM people verification](docs/testing/admin-audit-remediation.md#admitted-dm-people-and-nullable-pa-presence).
Ticket assignee/source-owner presentation uses Admin `test:ticket-people` through Turbo;
see [ticket people verification](docs/testing/admin-audit-remediation.md#ticket-assignee-and-source-owner-presentation). Clients historical assignee presentation uses Admin `test:comms-assignee-people` through Turbo and local headless `test:e2e:comms-assignee-people`; see [Clients assignee verification](docs/testing/admin-audit-remediation.md#clients-historical-assignee-presentation). Nullable Clients message avatars use focused `test:comms-message-people` and opt-in local-only `test:ui:comms-message-people` through Turbo plus local headless `test:e2e:comms-message-people`; see [message-avatar verification](docs/testing/admin-audit-remediation.md#clients-human-message-avatar-presentation).
Machine-access historical attribution and the shared person projector use
`test:machine-access-people` through Turbo with an exclusive migrated `DATABASE_URL`;
see [machine access](docs/standards/ticket-work-machine-access.md).
DM and PA participant presentation uses `test:dm-participant-display` through
Turbo on API and schemas with an exclusive migrated `DATABASE_URL`; see
[identity boundaries](docs/testing/identity-boundaries.md).
Interactive task/source human attribution uses the existing `test:ticket-display`
gate; MCP preserves `UOA_SESSION_REQUIRED` for refusal and returns retryable
`UOA_PEOPLE_UNAVAILABLE` for historical-person outages. Worker/raw-mapper
retirement remains separate; see [ticket-work](docs/standards/ticket-work.md).
Call person presentation uses `test:call-person-display` through Turbo on API
and schemas with the exclusive migrated database; incoming publisher/push copies
remain separate open work. Shared start-result minimization uses `test:call-start-facts` on team-admin; see [calls](docs/standards/calls.md).

Browser team-entry handoffs preserve the selected named-cookie sign-in across origins; the focused `test:tenant-handoff` Turbo gate and local headless `test:e2e:tenant-handoff` journey follow [tenant handoffs](docs/testing/tenant-session-handoff.md).

DeepWater brief origins, actions, visibility and delivery use the focused
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/api`
gate, with the hosted-mode test encryption ring exported as described in
[testing](docs/standards/testing.md); see [DeepWater](docs/standards/deepwater.md).
The same task on `@nessie/runtime` and `@nessie/worker` verifies independent stages and verified early-summary receipts.

## Ports

- **Defaults: API `5454`, admin `5455`.** A checkout that sets nothing binds
  these, and UI verification is then `http://localhost:5455`.
- **A worktree may take its own pair, and should whenever the defaults are
  busy.** Set `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` — in the environment,
  or as `KEY=VALUE` lines in the repo root `.env`, which is the same file the
  API's dev script loads. Both are resolved in exactly one place,
  [`scripts/dev-ports.mjs`](scripts/dev-ports.mjs), which the `predev` guard,
  the Vite dev/preview server, the `/api` proxy, the executor's pairing origin
  and the browser harnesses all read; the API reads the same
  `NESSIE_ADMIN_PORT` for the admin origin local mode trusts and returns
  people to (`api/src/lib/local-admin.ts`). Move the pair there and the whole
  worktree moves with it; never hardcode a port beside that resolver.
- **Within one worktree the pair is fixed.** Do not restart either service on a
  different port than the one it came up on — the admin proxies `/api` to the
  API port resolved at startup, so a mid-session move points the browser at one
  instance and its data at another.
- **Never take a port another worktree is on.** `predev` probes first and
  refuses rather than killing anything: it names the holding process (`lsof`,
  or `netstat`/`tasklist` on Windows) and the variable to set instead. Killing
  the holder destroys a parallel session's dev loop, and adopting its server
  means verifying a change against a checkout that does not contain it.
- Defaults moved from 5554/5555 on 2026-06-11 because an Android emulator
  (`gpteen_api34`) squats on 5554/5555 — see the emulator-port-conflict memory.
- **Production is unchanged:** the API container's internal port stays `5554`, pinned via `NESSIE_API_PORT` in `infrastructure/compose/docker-compose.prod.yml` (behind the shared Caddy proxy). Only local dev moved.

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

- Executor CLI packages, Homebrew app casks and WinGet manifests follow [package distribution](docs/releasing-executor-packages.md), including container checkout trust; build candidates separately from publication.
- Installed SIWC verification uses the separate mock-provider Linux candidate in [package distribution](docs/releasing-executor-packages.md#build-candidates-without-publishing), never a runtime authentication override or a published release.
- macOS personal custody packages use the native helper, immutable release and separate signed Installer payload described in [menu bar builds](docs/running-the-apps/executor-menu-bar-macos.md); unsigned candidates never enable credentials.
- The opt-in `dev:chatgpt-installed-fixture` companion runs the real API/worker and installed CLI through private pipes; its isolated database/account and public controls are in [the installed Linux journey](docs/testing/executor-chatgpt-installed-linux.md).
- Managed native launch creation, immutable releases, persistent Linux/Windows machine custody barriers and final signed Windows launcher manifests follow [runtime custody](docs/executor-protocol/managed-runtime-custody.md); compilation alone does not establish installed personal-login eligibility.


- `pnpm --filter @nessie/admin build` produces the static admin bundle
  (`dist/`); `pnpm --filter @nessie/admin preview` serves it. Prod/CI only —
  use `pnpm dev` for the local loop.
- The Linux desktop workflow generates Prisma, builds `@nessie/executor` with
  its workspace dependencies, and prepares the packaged runtime before Tauri
  builds; keep that ordering aligned with the Windows desktop workflow.
- Everything else — desktop and App Store bundles, signing, lint-gated root
  builds, Prisma generation ordering, migration immutability:
  [docs/standards/build-and-release.md](docs/standards/build-and-release.md).

## Production deployment

- Production is **self-hosted on Hetzner** (`178.105.82.46`) as Docker
  containers behind the host's shared Caddy edge proxy. It is **not** GCP
  Cloud Run — the old GCP workflow/spec are retired
  ([docs/phase2-gcp-deployment-spec.md](docs/phase2-gcp-deployment-spec.md)
  is historical).
- URLs: public web `https://nessie.works`, admin `https://app.nessie.works`,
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

Explicit goal ownership, root technical admission and criterion-linked completion follow [the goals standard](docs/standards/goals.md). Goal tools never grant authority or enable ordinary-chat continuation.

## Verification

Clients assignee/message labels, announcement confirmations and invitation alert display use `test:comms-assignee-display`, `test:comms-message-display`, `test:announcement-confirmation-display` and `test:invitation-alert-display` through Turbo with exported `DATABASE_URL`, `TZ=UTC` and the CI test ring; see [identity retirement](docs/plans/2026-10-14-uoa-identity-retirement.md). Announcement nullable-name consumers use local-only `test:ui:announcement-confirmation-people` through Turbo and headless `test:e2e:announcement-confirmation-people`; see [consumer verification](docs/testing/admin-audit-remediation.md#announcement-confirmation-people). Invitation consumers use `test:invitation-people`, local-only `test:ui:invitation-people` and headless `test:e2e:invitation-people`; announcement refusal-only verification uses `ANNOUNCEMENT_REFUSAL_ONLY=1`; see [invitation/error recovery](docs/testing/admin-audit-remediation.md#invitation-display-and-refetch-error-admission-follow-up).

- Personal ChatGPT source pins, original-reservation receipt settlement and every auxiliary disclosure consumer follow [the control-plane audit](docs/testing/executor-chatgpt-controlplane-audit.md); incomplete rows block activation.

- Executor ChatGPT public SIWC wire and capacity fixtures use `test:chatgpt-backend` through Turbo; see [backend verification](docs/testing/executor-chatgpt-backend.md).

- Private automation permission controls use the local headless `@nessie/admin test:e2e:personal-automation` journey; see [personal inference verification](docs/testing/executor-personal-inference.md).

- UI tests stay local, and every UI change gets targeted headless Playwright visual verification; follow [browser usability evaluations](docs/standards/testing.md#browser-usability-evaluations).

- Maintain the [agent capability evaluation guide](docs/testing/agent-capability-evaluation-guide.md) as functionality changes; execute selected sections or the whole guide only on request, never as a mandatory release checklist.

- SMS Admin mock review and Twilio field/flow evidence follow [the provider contract](docs/testing/clients-sms-provider-contract.md) and [journey evaluation](docs/testing/clients-sms-ui-evaluation.md); `dev:sms-review` uses the worktree's normal port resolver and no live provider calls.
- Production SMS credentials, shared API/worker runtime and unavailable UOA quotation/admission boundaries follow [deployment configuration](docs/deployment/configuration.md#clients-sms-runtime); provider recovery and source evidence follow [the production ledger](docs/testing/clients-sms-production-provider.md).

- Agent Store's focused server gate is `turbo run test:agent-store` with `DATABASE_URL` exported; the [store test guide](docs/testing/agent-store-real.md) also describes its real-stack browser evaluation.
- Public MCP discovery, evidence-backed flags and atomic refresh use `test:owned-catalog` through Turbo with a dedicated `DATABASE_URL`; the local headless Apps journey and public-repository curation workflow follow [public catalog](docs/standards/mcp-public-catalog.md).
- Mail arrival receivers, leased listeners and account recovery intervals use the focused `test:mail-events` Turbo gate and local headless account journey in [mail arrivals](docs/testing/mail-arrival-events.md).
- Private ticket-worker attribution in REST/MCP follows [ticket-work](docs/standards/ticket-work.md#private-workers-on-shared-tickets); its focused gate is `turbo run test:ticket-display` with `DATABASE_URL` exported.
- Managed Linear setup and exact-state move controls use the local `test:e2e:linear-managed` journey and `test:linear-managed` gate in [managed boards UI verification](docs/testing/linear-managed-boards-ui.md).
- Platform-owned skill documents, published agent reads and seed maintenance follow [platform skills](docs/standards/platform-skills.md); run `test:platform-skills` through Turbo with a dedicated `DATABASE_URL`.
- App catalogue edits stay in the app detail's superuser dialog; exact-content checks and registry preservation follow [MCP connectors](docs/standards/mcp-connectors.md) and the focused `test:app-curation` Turbo gate.
- Clients Add contacts (by hand, import, pasted text) and contact-list verification follow [the client import evaluation](docs/testing/client-import-e2e.md), using this worktree's ports and a dedicated migrated database for API tests.
- Executor pairing, independent account/server connections on each platform, live presence on the computers lists, and their browser verification are documented in [docs/executor-pairing.md](docs/executor-pairing.md) and [docs/executor-protocol/management.md](docs/executor-protocol/management.md).
  Executor ChatGPT source contracts and OS-user-wide credential/host admissions follow [personal executor inference](docs/standards/executor-personal-inference.md); account activation requires verified runtime compatibility and interactive-user context.
  The shared macOS/Windows console, optional Windows personal-plan pairing, its local headless doorway proof and machine-only, per-team resource permissions follow [local executor controls](docs/executor-local-controls.md).
  Shared browser requests and product-specific session operations follow [browser control](docs/standards/browser-control.md).
  The focused `test:executor-sessions` Turbo gate on API, worker and team-admin covers computer routes, team boundaries, local-app session flows and ticket policies; export `DATABASE_URL` for an exclusive migrated database.
  Executor code expiry/retry, CLI compatibility and swept-receipt recovery use `test:executor-pairing` through Turbo on executor and executor-manage, with an exclusive migrated `DATABASE_URL` for the server tests; see [executor pairing](docs/executor-pairing.md).
- Direct machine access from private agent chat and its self-reminders follows [executor sharing](docs/standards/executor-sharing.md); named internal links and the `nessie_link` tool follow [agent voice](docs/standards/agent-voice.md).
- Conversation check-back reminders and their in-context controls follow [ticket-work reminders](docs/standards/ticket-work-reminders.md).
- Saved recurring-task amendments use `schedule_task` with the existing task ID; the contract and focused `test:conversation-actions` gate are in [personal-assistant tools](docs/standards/personal-assistant-tools.md#amend-recurring-conversation-work).
- Agent failure replies and versioned run stop/approval/access notices persist typed keys; the client translates conversation rows, previews and copy actions in the viewer's language. See [localization](docs/standards/localization.md) and [conversation verification](docs/testing/conversation-actions.md).

Lifecycle stage dropdowns, the in-context stage editor and collapsed Records
navigation follow [client CRM records](docs/standards/clients-crm-records.md#lifecycle-stages).
Run `test:clients-lifecycle` through Turbo on API, schemas and admin with
`DATABASE_URL` exported, and the local headless `test:e2e:clients-lifecycle` journey.

Newsletter campaigns, sending, tracking and the email builder follow
[newsletter](docs/standards/newsletter.md#verification): `test:newsletter`
through Turbo with `DATABASE_URL` exported, and the local headless
`test:e2e:newsletter` screens and journeys.

## Organisation administration

Organisation owners and admins have identical product management permissions;
real ownership, personal privacy, UOA authority, last-owner continuity and
platform super-admin remain distinct. Read
[organisation administration](docs/standards/organization-administration.md)
before changing role gates or their UI and assistant mirrors.

Connected-mail inspection, exact-UID mark-as-read and quiet unattended mail outcomes follow
[connected mailboxes](docs/standards/connected-mailboxes.md#unattended-mail-outcomes-and-read-disposition).

Owner-scoped private PA automatic replies, their Email received permission review and exact-arrival
`email_trigger_reply` tools follow [email trigger replies](docs/standards/email-trigger-replies.md).

Mail reader formatting, received-file access and the headless `test:e2e:mail-reader`
journey follow [connected mailboxes](docs/standards/connected-mailboxes.md#reading-formatting-and-received-files).

## Architecture

**The codebase.**

- **API** (`api/`, default port 5454) — multi-tenant REST control plane: auth (OIDC/session), channels, tasks, approvals, triggers, MCP connector management, token ledger, audit log
- **Worker** (`worker/`) — async execution service: agentic loop, task scheduling, trigger delivery, mailbox processing
- **Admin** (`admin/`, default port 5455) — full product interface for operators and knowledge workers
- **Desktop** (`desktop/`) — Tauri shell for the hosted admin. Developer ID releases include the local executor; the sandboxed Mac App Store/TestFlight variant deliberately does not. Signing policy and build recipes: [docs/standards/build-and-release.md](docs/standards/build-and-release.md).
- **Web** (`web/`) — public landing page only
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

- All standards, specs, and design decisions live in `docs/`.
- Designer tool-policy overrides and their catalogue defaults follow
  [global agents](docs/standards/global-agents.md); positive entries are not an allowlist.
- Generic task workers, purpose metadata, inherited model lanes and their durable receipt/resume contract follow [generic workers](docs/standards/generic-workers.md).
- Agent Store publication, preparation, review and independent installation follow [the Agent Store standard](docs/standards/agent-store.md).
- When a document is finished, move it to `docs/done/`.
- New code goes into `api/`, `admin/`, `web/`, `worker/`, `packages/`;
  reusable concepts are re-implemented in `packages/`.
- Follow the architecture guardrails and anti-pattern list in `docs/architecture.md` before creating files, reorganizing code, or reusing logic.
- Follow the provider system and frontend architecture in `docs/provider-system-and-frontend-architecture.md`.
- Follow the implementation phases in `docs/implementation-phases.md`.
- **Agent voice, reactions and the working marker.** Agents answer at
  colleague length, react rather than reply when a message needs registering
  but no answer, and paint 👀 on the message a run is working from.
  Read [`docs/standards/agent-voice.md`](docs/standards/agent-voice.md)
  before writing code here.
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
- **Calling the Personal Assistant (Gemini Live voice).** The API is a
  credential broker, not a media path: the client opens the constrained
  Gemini Live socket itself and audio flows device↔Google.
  Read [`docs/standards/voice-calling.md`](docs/standards/voice-calling.md)
  before writing code here.
- Personal Kelpie account connectivity, outbound gateway authentication, canonical
  browser-control requests, exact-tab jobs and durable completion follow [Kelpie connectivity](docs/standards/kelpie-connectivity.md).
- **Stack, agentic-loop run budgets and run lifecycle.** The stack itself, the
  advisory effort targets (metering, prompt suggestions, checkpoints, compaction), budget
  threshold alerts, and the active-run lifecycle controls.
  Read [`docs/standards/tech-and-run-budgets.md`](docs/standards/tech-and-run-budgets.md)
  before writing code here.
  Main response length is guided by the shared prompt, never an application
  token ceiling; verified provider completion capacity is applied before root
  reservation and transport. The focused gate is `test:output-capacity`; provider
  protocol requirements and real budgets are documented there.
- **UOA owns the org structure, not just the people in it.** Where UOA SSO is
  configured, its organisation and team hierarchy maps **1:1** into Nessie: one
  UOA organisation is one Nessie `Organization` (bound by the unique
  `Organization.externalOrgId`), and one UOA **team** is one **team** inside
  it — a team IS the UOA team; a project is Nessie's own and lives inside one.
  Flattening several UOA organisations into one local container, or keeping any
  second local copy of the org hierarchy, is the same violation as duplicating
  identity rows, with the same remedy: an API-backed refactor plus a data
  migration, never a compatibility copy. Creation, renames, the unbound no-IdP
  install, route families, and the standing duplication gaps:
  read [docs/standards/team-model.md](docs/standards/team-model.md) before
  writing code here — the local model is still called `Team` and its
  `projectId` foreign key currently points the wrong way. The rule itself
  lives in `docs/brief.md` → "Current SSO identity invariant".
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
  tenant hostname the tenant is the brand, palette included, which is the one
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
  an owner.
  Read [`docs/standards/paired-agents.md`](docs/standards/paired-agents.md)
  before writing code here.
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
  and durable return contract. Read [specialist teams](docs/standards/specialist-teams.md)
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
- **Dashboard Designer's shared workspaces, live deltas and schedules** follow
  [dashboard authoring](docs/dashboard-designer.md) and its linked capability,
  conversation-lifecycle and browser-evaluation contracts.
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
  [disclosure standard](docs/standards/disclosure-boundaries.md); read it before writing code here.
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
  Read [`docs/standards/ticket-activity.md`](docs/standards/ticket-activity.md)
  before writing code here.
- **Ticket workflows.** Project Manager configures assignment and column rules
  from Configure Board Settings; one written workflow guides every ticket type,
  and existing Computers grants govern machine access. Read
  [`docs/standards/ticket-work.md`](docs/standards/ticket-work.md) before changing these paths.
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
- **Spreadsheets.** One write door under a per-page lock assigns the `seq` that
  is the only order; evaluation is paused around every apply; `toBytes()` is
  not byte-stable, so identity is the canonical projection and never the bytes;
  and an engine bump is a data migration, because two uncatchable Rust aborts
  make imports and large exports worker work. Agent resize sizes are pixels.
  Explicit number-format mutation and export delivery use the same shared
  spreadsheet boundaries; their focused proof is in the spreadsheet standard.
  Read [`docs/standards/spreadsheets.md`](docs/standards/spreadsheets.md)
  before writing code here.
- **Executor-fronted local MCP servers.** `mcp.tools` and `mcp.call` are a
  transport onto servers the reviewed policy names, never a capability of their
  own; only a server's name travels, so its launch spec stays on the host and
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
- **Local Ollama agents are owner-host-only and never fall back to cloud.**
  A user/team setting permits setup but grants no machine access; the
  computer's own owner picking its model and pressing Save pins it, with no
  machine-side approval, and availability is a separate expiring agent lease. Read
  [`docs/standards/local-ollama-agents.md`](docs/standards/local-ollama-agents.md)
  before touching local discovery, bindings, host transport, presence or its
  user/executor surfaces.
- **Sequential task sets** use deterministic import, scheduling and output;
  native agent tools share the UI's authority, and configured Ollama search
  stays on the selected executor. Read
  [docs/standards/task-sets.md](docs/standards/task-sets.md) before changing them.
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
- **An agent's mailbox is its own store.** Read [agent email](docs/standards/agent-email.md)
  before writing code here; its scope and verification section links the product contract and inbox journey.
- **A connected mailbox is somebody else's store.** Read [connected mailboxes](docs/standards/connected-mailboxes.md)
  before writing code here for the separate access/effective-user decisions, pinned send authority and content-free review doorways.
- **A Facebook Page or Instagram account is a Clients channel through Meta's
  official API only.** One sealed token per Page, one owning organisation per
  account (a database index), a webhook verified before it is queued, a send
  marked `dispatching` before Meta is called and never re-sent when its outcome
  is uncertain, and an agent that answers only on a channel it was added to,
  with 24 hours and nothing else.
  Read [`docs/standards/clients-meta-channels.md`](docs/standards/clients-meta-channels.md)
  before writing code here.
- **A contact list is its team's, and a member is a CRM record by reference.**
  Every source an import reads — a file, pasted text, Mailchimp, LinkedIn,
  HubSpot — is staged as one table and takes the importer's one path; another
  service is read a bounded page per request, and a Mailchimp or LinkedIn
  sign-in lasts one import, its token erased when the read ends.
  Read [`docs/standards/comms-contact-lists.md`](docs/standards/comms-contact-lists.md)
  before writing code here.
- **A newsletter is one email sent once to one contact list, through the
  team's own mailbox.** The people are read from the CRM as the person
  sending, and a recipient row is the delivery record, never a contact; one
  function renders the email the builder edits; a recipient is written to at
  most once, and an unknown outcome is never sent again; the links a sent
  email carries work without a session and do not expire; an agent prepares a
  campaign and a person sends it.
  Read [`docs/standards/newsletter.md`](docs/standards/newsletter.md)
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
- **Model availability — the owner decides, and the decision is real.** The
  Models page lists Ledger's live catalogue left-joined to the organisation's
  own rows, an absent row means available, and a row it writes is a container
  that can never redirect a run. A disable is enforced at the picker *and* at
  the one write-time validator; an agent already pinned keeps working, and every
  surface says so.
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
  existing OAuth/instance machinery; all agents can offer private connection and
  explicit routine-recovery cards in their conversations.
  Read [`docs/standards/app-store.md`](docs/standards/app-store.md)
  before writing code here.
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
  before writing code here.
- **DeepCRM — the team's CRM choice is the switch, the tools are DeepCRM's
  own, and every call acts for one person.** Agent tools are projected from
  DeepCRM's `tools/list` with its `_meta` classes, granted per tool or group
  through the one explicit-grant writer, signed as the person the run carries,
  and an `input_required` answer is an approval card whose continuation runs
  as the presser.
  Read [`docs/standards/deepcrm.md`](docs/standards/deepcrm.md)
  before writing code here.
- **Xero is a first-party connector.** Named draft tools keep draft semantics;
  the common sender validates credential targets and tenant scope without a
  blanket financial-effect restriction. Read [Xero](docs/standards/xero.md).
- **HubSpot ↔ DeepCRM sync** lives in Your settings with a Clients CRM
  doorway; reviewed transfers act as the current person and email history
  stays in DeepCRM activities. Read [HubSpot sync](docs/hubspot-sync.md) and
  [its verification guide](docs/testing/hubspot-sync.md) before changing it.
- **Customer billing stays in UOA.** Tariffs, statements, credits, top-ups,
  subscriptions and Stripe lifecycle are authoritative in UOA; Nessie renders
  UOA-authored display models and stores no commercial state.
  Read [`docs/standards/customer-billing.md`](docs/standards/customer-billing.md)
  before writing code here.
- **Builtin `web_search` is Ledger-only, and Ledger picks the engine.** Every
  call posts to Ledger with signed provenance — the multi-provider Purpose API
  route when one is configured, else the single Serper route — so adding
  SerpAPI or Brave is a Ledger route change, not a Nessie deploy; `present`
  posts the page as a search card whose pager is a human search door.
  Read [`docs/standards/web-search.md`](docs/standards/web-search.md)
  before writing code here.
- deep.agent crawl web scanning is an MCP connector template: install a Nessie-reachable SSE endpoint (`/mcp/sse`) with bearer auth, then approve/grant the discovered tools. The crawl library implementation belongs behind the deep.agent service boundary; do not embed Crawl4AI's Python package in the API/worker or expose an unauthenticated crawler to the public internet.
- **Individual Communications Connector.** Per-user OAuth connections normalise
  into a CommsEvent store through @nessie/comms-connect; the connector layer
  carries no reasoning logic.
  Read [`docs/standards/comms-connector.md`](docs/standards/comms-connector.md)
  before writing code here.
- **Google scopes, capabilities and send approvals.** A provider scope is a
  capability in one catalog and every check on it fails closed; an approval
  over provider content binds the content, not its handle.
  Read [`docs/standards/google-workspace.md`](docs/standards/google-workspace.md)
  before writing code here.

## Personal model subscriptions (Your AI plans on Connected accounts)

Personal provider connections stay pinned at admission and never fall back to
organisation Ledger credits. Server-side Codex is retired; ChatGPT credentials
and inference belong on the user's computer under the gated executor contract.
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
attachments through the same chokepoint.
Read [`docs/standards/file-storage.md`](docs/standards/file-storage.md)
before writing code here.

## DeepTest native adapters — local source and scoped execution

Read [DeepTest native adapters](docs/standards/deeptest-native-adapter.md) before changing this boundary.

## Agent documents — required core, one shared home

Every ordinary agent has canonical `AGENTS.md` and `personality.md` versions
in its one `@nessie/knowledge` home; run admission pins and authorizes them,
while the remaining files stay available through the ordinary read tools.
Read [`docs/standards/agent-documents.md`](docs/standards/agent-documents.md)
before writing code here.

## Agent memories — one view, read as the person looking

What an agent learned lives in remember.ninja and is shown, corrected and
forgotten beside its documents (Documents | Memories) as the person looking,
inside the selected team, filtered by the one memory gate; Memory in Apps ›
Integrations holds the connection and Check connection, and Remember's source
callback answers from the same gate, statelessly. Maintenance fences bind the
original external UOA team; explicit local personal preferences remain reviewable
when the service is disconnected and use the focused `test:local-memory` gate.
The service protocol gate is `test:remember-protocol`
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

A setting that exists at more than one level resolves through `ScopedSetting`
(`@nessie/runtime` `scoped-settings.ts`): organisation → team → person, most
specific wins, stopping at the first level marked `locked`. A lock may carry no
value, pinning whatever resolved above it, and the level that locked it comes
back with the answer so the surface greys the control and names it rather than
accepting an edit the server would refuse.
Read [`docs/standards/scoped-settings.md`](docs/standards/scoped-settings.md)
before writing code here.

## Message reply threads (#233)

Slack-style reply threads live one level deep on `Message.rootMessageId`;
where a run's reply lands is decided before the run starts, and **where a run
replies and what it reads are separate questions**. A room whose only person is
the one talking answers in its main chat, and with one agent in it Jev decides
each reply's shape and whether it goes back to an earlier message. Thinking bubbles and the
client-only liveness hint are part of the same standard. A container `Thread`
with an `agent_id` is a **conversation with that agent** — one agent, many
isolated contexts in the same room — and a top-level `user` turn inside one
addresses it structurally, never by a content judgement.
Read [`docs/standards/reply-threads.md`](docs/standards/reply-threads.md)
before writing code here.

## Web Push & user alerts

Browser Web Push is a second push transport alongside native APNs/FCM, with
crypto in-process (`packages/push`, RFC 8291/8292) — authoritative guide:
[docs/web-push.md](docs/web-push.md). Direct @mentions write durable
per-recipient `UserAlert` rows (mute suppresses push, never the row);
read [`docs/standards/user-alerts.md`](docs/standards/user-alerts.md)
before writing code here. Reader/Designer CI admission corrections use `test:identity-ci-correction`; see [focused verification](docs/testing/identity-ci-correction.md).

## Provider-linked calls + ringing

Interactive call-reader admission uses Admin `test:call-readers` through Turbo and the local headless `test:e2e:call-readers` journey; see [calls](docs/standards/calls.md).

Calls are provider links (Meet/Jitsi/Teams), never an embedded media surface;
realtime publishes one message per audience, and push never carries an
external meeting URI. `meeting_link_create` and `call_start` are PA-only
builtins mirroring the routes.
Read [`docs/standards/calls.md`](docs/standards/calls.md)
before writing code here.

## Docs

- [brief.md](docs/brief.md) — Historical architecture brief (see banner)
- [build-ai-coworker.md](docs/done/build-ai-coworker.md) — Historical macOS app build plan (moved to done/)
- [context-window-optimization-audit.md](docs/done/context-window-optimization-audit.md) — Historical audit of LLM context-window usage in the agentic run pipeline
- [known-limitations.md](docs/known-limitations.md) — Code-verified register of current limitations (status taxonomy; two fixes in flight as of 2026-07-23)
- Finished documents belong in `docs/done/`.

- Executor terminal sessions are built in: the agent names the program, the computer's command rules decide whether it starts, and they use tmux on Mac/Linux and ConPTY on Windows; agent writes send exact text or a named key; read [the session guide](docs/executor-protocol/terminal-sessions.md) for the launch rules, sharing, agent tools and native verification.

Executor sharing is direct: people receive use or admin access, projects and the current team receive use access; read [executor sharing](docs/standards/executor-sharing.md) before changing it.

Run Stop/Pause cancel dispatched executor commands through signed control checks;
the protocol, old-daemon TTL behavior and focused `test:executor-cancellation`
Turbo gate are in [command cancellation](docs/executor-protocol/command-cancellation.md).

Existing Codex/Claude session discovery and experimental Queue/Push use the
existing executor authorization and one default-on local disable switch; see
[existing coding sessions](docs/plans/2026-09-26-existing-coding-sessions/overview.md).
Do not create a PR until every user-visible string has an accurate translation in every supported language and `pnpm lint:translations` passes; CI must reject missing translations.

Built-in agents keep requester-private checklist inventories in their exact home
conversations; shared blueprints never own personal working state. Automatic
recall and private checklist writes share the intrinsic owner/home source boundary.
Tool catalog entries distinguish callable operations from instructional references and refresh
on dynamic discovery. See [personal checklist scope and catalog verification](docs/plans/2026-09-30-personal-todos-and-tool-discovery.md).

Board column emoji is optional in the existing column create/update tools and
travels through the shared column-name display; see [boards as built](docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/as-built.md).

The CFO and its selectable drafts or full bookkeeping workflow use the existing global-agent
homes, cards, browser grants and Xero connection. See
[the finance plan](docs/plans/2026-10-05-finance-agent/overview.md) and
[global agents](docs/standards/global-agents.md#cfo).

Admitted working context, strategy settings, exact assignment protection and evidence follow [working context](docs/standards/working-context.md).

Working-run steering records use the focused `test:thought-steering` Turbo gate
with exported `DATABASE_URL` and the CI test encryption ring; see
[working-run messages](docs/standards/working-run-messages.md).


Incoming mailbox actions, cadence, named Clients roles and exact human-answer continuations
follow the [mail setup controls](docs/standards/connected-mailboxes/incoming-mail.md#setup-tools-and-verification)
contract, including live requester authority and focused verification.

Live private PA/Designer project cleanup uses `project_delete` and the canonical
project authority/deletion service; its focused worker identity gate and unchanged
resource blocks follow [personal-assistant tools](docs/standards/personal-assistant-tools.md).

Common Email received setup and its live PA/Designer tools use the existing event engine and canonical writers; see [email triggers](docs/standards/email-triggers.md).

Provider callback bytes, bounded ZIP previews, exact Ledger acknowledgements, transactional connection grants and their focused `test:audit-boundaries`, `test:audit-boundary-recovery` and `test:app-recovery-sweep` gates follow [integration boundary verification](docs/testing/audit-boundaries.md).
