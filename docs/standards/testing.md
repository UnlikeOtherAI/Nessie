# Testing — Turbo invocation, the shared database, and fakes

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches tests rather than loaded into every session.
`AGENTS.md` → "Workflow" carries the one-line summary and points here; **this
file is the rule.**

## Verification scope

Verification requirements apply only to components modified by the current
task. Select checks from the task/PR diff against its merge-base, including
uncommitted edits. Work merged by another session is not part of that diff.
Run focused tests and build the dependencies they need; do not compile,
package, install or visually test an unchanged app as a generic completion gate.
An explicit user request for a build, release or broader evaluation supplies
its own scope. The per-feature focused gates and headless journeys are listed
by area in [focused gates](../testing/focused-gates.md); a new gate is added
there, not to `AGENTS.md`.

Native compilation and installer verification require changes to the native
component's source, packaging, build recipe or toolchain dependencies. An agent
token-limit change, a new Turbo test task, a CI scope regression test or prose
change does not by itself require a Windows MSI compiler or another app build.
Root JavaScript checks run with `node --test`; the Turbo requirement below
applies to package tests and their workspace dependencies.

The audited server and browser contracts in
[`scripts/native-build-inputs.mjs`](../../scripts/native-build-inputs.mjs) skip
desktop packaging and Windows edge publication. The Finance REST, ledger,
disclosure, and cash contracts follow this boundary. An audited schema subpath
skips packaging only when it points to the matching source and built module.
The regression gate checks for native imports, schema modules that could expose
Finance transitively, and imports or re-exports of the server-only Finance and
disclosure runtime subpaths. By importing specific schema subpaths, native
clients keep the server contracts outside their module graph. The generated
Finance catalogue is a separate mobile input and follows the mobile checks.

Native CI and automatic Windows releases share `scripts/native-build-inputs.mjs`.
The Turbo comparison accepts its commented JSON syntax and compares only build
and global inputs; adding a focused browser test cannot select native packaging.
For `pnpm-lock.yaml`, it compares the resolved dependency closure of each build,
including workspace links, peer-qualified snapshots and optional transitive
dependencies. Editing or removing an unrelated API/admin package record does
not start native builds. The Linux bundle follows `desktop`; Windows also
follows the executor, its workspace packages, build tools and Prisma generator.
Changes to a reachable record, lockfile settings or an unreadable baseline
retain verification. Server/image checks keep their own lockfile gates.

Root test commands, descriptive package metadata, workspace package-list additions,
Turbo test tasks, shared-package test files, documentation and other platforms'
packaging are excluded. Root install hooks, package manager/engine changes,
native package build commands and actual build configuration remain inputs.
Artwork sources under `assets/` do not enter an installer: the generated icons
committed under the native component are its inputs. The server CI workflow
itself runs orchestration regression checks without selecting product builds.

An admin dependency can still change a native dependency through optional peer
resolution. The Site Agent validator addition resolved `@cfworker/json-schema`
into the executor's MCP SDK snapshot; that is a Windows dependency change,
while the unchanged Linux desktop dependency graph should skip its build.

The required CI check names remain present. Each unchanged component reports a
successful explicit skip before installing its toolchain or compiling its
artifacts. Shared workspace configuration can widen the Turbo graph without
widening native packaging. CI orchestration scripts run their regression checks;
root paths are not a blanket reason to build every component.

Explicit package selection for a mixed Turbo-configuration/source diff includes
mobile's shared dictation manifest and UI catalogues under `native/dictation/`.
Those files affect mobile checks without becoming hosted-image inputs; the
shared wire contract also selects admin and its image. The standalone dictation
typecheck follows its imported mobile screen, capture adapter, native module and
locale files even though they live outside its workspace package.

Automated main CI still carries unverified changes from its trusted ancestor,
and scheduled audits or unavailable history retain full verification. These
automated policies do not expand an agent's local task scope.

## Agent conversation verification

For every PR that changes what an agent does, says, or displays, manually test
the changed behaviour on the PR revision. Open the affected agent through its
normal entry point in Nessie, send a message a person would write, and check that
a running model returns the expected reply, rendered card, or action. Complete
any interaction the response asks for and verify its result in the app.

Record the revision, environment, prompt, and observed result in the PR. Name
any external service replaced by a fixture. Automated checks and fixtures
supplement the live conversation. If the conversation cannot be tested or the
response is wrong, report the blocker or failure and leave the PR in draft.

Admin test selection follows local fixture imports transitively. Moving a component renderer into a helper never turns its callers into CI unit tests. An explicitly selected run with no files fails before invoking Node, so it cannot fall back to broad discovery. The selector regressions run in the admin’s machine-only script tests.

## How tests are invoked

Campaign suites, provider argument capture, structural scoring, skill behavior,
dispatch scope and bounded-worker acceptance use the
[agent reliability focused gates](../testing/agent-reliability-focused-gates.md).
They remain deterministic checks; paid readiness and live acceptance are separate.

Server-Codex retirement uses `test:server-codex-retirement` through Turbo with
filters for API, runtime and model-subscriptions. Export a dedicated migrated
`DATABASE_URL` whose database name includes `chatgpt_retirement`, `TZ=UTC` and
the hosted test encryption ring. This covers the retired transport/account
boundary and immutable credential-retirement migration; deployment process and
compatibility-floor checks run separately through the root script tests.
Public catalog publication trust, atomic reconciliation and connection admission
use the `test:owned-catalog` Turbo gate on runtime, mcp-manage, worker and API,
with a dedicated migrated `DATABASE_URL`. The local headless
`@nessie/admin test:e2e:owned-catalog` journey verifies the shared Apps cards and
detail surface; see [public catalog](mcp-public-catalog.md#verification).

Recurring conversation amendments, accurate local-inference expiry, and existing
project creation grants have a focused gate: export `DATABASE_URL`, `TZ=UTC`
and the hosted test encryption ring, then run `pnpm exec turbo run
test:conversation-actions --filter=@nessie/worker --filter=@nessie/runtime --filter=@nessie/api
--concurrency=2`. It includes PostgreSQL coverage and no native or browser builds.
The opt-in `eval:conversation-actions --filter=@nessie/worker` Turbo task uses
the same database and an existing OpenAI-compatible provider at loopback port
8080 (`CONVERSATION_ACTIONS_MODEL_URL` overrides its `/v1` URL). It runs the
real agent loop and completion review, with real schedule writes and synthetic
disk results, against English, Czech and misspelled amendments. It requires a
dedicated database whose name includes `conversation_actions` and never runs in CI.
The [conversation action guide](../testing/conversation-actions.md) records the
live replay and the separate local browser check for key-only failure notices.

- **Local scoped testing (`pnpm test:changed`) and the API (10), Worker (8), and Admin (6) component partitions.** Outside full-repo `pnpm test`, use `pnpm test:changed` (`scripts/local-scope.mjs` + `scripts/run-local-tests.mjs`):
  - **Scope:** diffs committed branch changes from `origin/main`/`main` merge-base plus staged, unstaged, and untracked files (or `--base=<ref>` / `--files=a,b` / `--all`), maps changed files via pnpm workspace dependencies, `resolveAffectedWorkerComponents` (`scripts/worker-components.mjs`), `resolveAffectedAdminComponents` (`scripts/admin-components.mjs`), and `resolveAffectedApiComponents` (`scripts/api-components.mjs`), and isolates `admin/e2e/**` so E2E edits never trigger Admin unit, Worker, or API runs. Fixture-bearing `docs/**` files matched by component triggers remain in scope.
  - **Phase 1 (cached):** builds required upstream `^build` dependencies through `scripts/with-turbo-cache.mjs` using `~/.nessie/turbo-cache` (never `TURBO_FORCE`).
  - **Phase 2 (live, uncached):** fails fast before running DB suites (`@nessie/worker` `db-*` components or any `@nessie/api` component) when `DATABASE_URL` is unset unless `--allow-no-db` is passed, while letting `@nessie/admin` and DB-free `@nessie/worker` `unit-*` components run without `DATABASE_URL`. Runs non-DB package tests first; `@nessie/admin` unit tests via `node scripts/run-tests.mjs unit --changed-files=<csv>` (falling back to `--component=<ids>` via `pnpm test:admin:component <id>` when the file list exceeds CLI limits, or full unit globs on `--all`); `@nessie/worker` `unit-*` then `db-*` components via `pnpm test:worker:component <id>` (`worker/scripts/run-worker-component.mjs <id>`) strictly before `@nessie/api`; and affected `@nessie/api` components via `pnpm test:api:component <id>` (`api/scripts/run-api-component.mjs <id>`). Root `pnpm lint` verifies all three partitions (`lint:component-partitions`: `api-components.mjs --check`, `worker-components.mjs --check`, `admin-components.mjs --check`) cover 100% of their test trees.
- Run package tests through Turbo (`pnpm test`, or `pnpm exec turbo run test --filter=<pkg>`), not `pnpm --filter <pkg> test`. Tests import sibling packages through their `dist` exports, so only the Turbo path guarantees the `^build` that CI's "Build shared packages" step performs. Invoked directly, a package's tests run against whatever `packages/*/dist` happens to be on disk, and a missing build surfaces as `ERR_MODULE_NOT_FOUND` rather than a test failure.
- **A package's test scripts never build another package.** Turbo's `test` task already builds every workspace dependency first (`^build`), and it runs different packages' suites at the same time. A `pretest` that re-ran `tsc` for a shared package rewrote that package's `dist` while other suites were importing it; `tsc` does not write a file atomically, so a concurrent import read a half-written module and failed with `does not provide an export named …` for an export that exists. `@nessie/mcp-manage`, `@nessie/knowledge` and `@nessie/api` each had such a `pretest`; it failed worker suites in CI (`builtin-tools.js`, `budget-admin.js`) whenever the rebuild overlapped them. Declare the dependency in `package.json` so `^build` covers it, and run the package through Turbo.
- **Export `DATABASE_URL` for that Turbo run, or the database suites do nothing.** Turbo runs in strict env mode, so a task only sees variables it declares; the `test` task declares `DATABASE_URL` (and `NESSIE_TEST_PRISTINE_DATABASE`) in `turbo.json` for exactly this reason. Every Postgres-backed suite gates on `process.env.DATABASE_URL ? test : test.skip`, so with the variable unset they report `# SKIP` and the run is green with zero database coverage — 47 skipped in `@nessie/api` alone. The `test` task is also `"cache": false`: its result depends on a database Turbo cannot hash, so replaying a cached pass over a database that has since been reset or re-pointed would be a false green.
- **A test file must live where its package's `test` script globs, and `pnpm lint:test-globs` enforces it.** `node --test` is handed explicit globs, so a `*.test.ts` outside them is not skipped loudly — it is never discovered. It reviews as coverage, and runs neither locally nor in CI. `admin/src/lib/popover-placement.test.ts` lived that way from the commit that introduced it: ten cases, two of which had never been true, and nothing said so for as long as the file sat beside its module while the script globbed `test/`. `packages/memory/src/scope-for-visibility.test.ts` was the same, on code the disclosure-boundaries standard names. Colocating tests with source is fine and several packages do it on purpose — `worker`, `mobile` and `packages/mock-llm` all glob `src/**`; what is not fine is a package globbing one place and writing tests in another. `scripts/lint-test-globs.mjs` (part of root `pnpm lint`) compares the two per package, following intra-package `pnpm run` hops, and reports a package whose runner discovers its own files (vitest) as unchecked rather than passing it silently.
- **`@nessie/api#test` is ordered after `@nessie/worker#test` in `turbo.json`, deliberately.** Plain `test` depends only on `^build`, so Turbo — unlike topological `pnpm -r` — would otherwise run both packages' database suites at once against the one database. `worker/test/db` drives the global queue pollers and refuses to start on a database holding rows they would claim, while api's trigger-dispatch suites legitimately pass through exactly that state; one orphaned `(agent, thread)` pending pair held open fails the worker DB tests. Keep this ordering for ordinary shared-database invocations. CI uses the explicitly isolated path below.
- **`@nessie/admin#test` runs only the admin's unit tests; its UI tests run on demand.** `admin/scripts/run-tests.mjs` splits the files its globs match. A file that renders React — importing `jsdom`, `react-dom/server` or `react-dom/client`, or loading `test/support/phone-navigation-viewport-harness.ts` or the DeepWater render fixture — is a UI test, run by `pnpm --filter @nessie/admin test:ui` and left out of `test`, and so out of CI. Measured on 2026-10-06: the 328 unit files (2,279 tests) take about 10 seconds, while the full suite took 31 of the "Test other packages" leg's 61 minutes on CI. Run `test:ui` locally when a change touches components it renders. A new rendering test is picked up by `test:ui` automatically; keep render-free logic in a separate file so CI keeps covering it.
- **`@nessie/web#test` is render-free too.** Its `*.test.ts` files cover cookie
  behavior, link data, embed parsing and landing API responses. React rendering
  belongs in `*.test.tsx`, run locally with `pnpm --filter @nessie/web test:ui`.
  Split mixed files so ordinary CI retains their unit coverage.
- **An admin UI test must stand on its own, because every file shares one process.** The runner loads `admin/test/support/ui-setup.ts` before the first file: it gives every UI test the app's words in en-GB and the `React` global, so no file inherits them from whichever ran before it. Run one file the same way — `node scripts/run-tests.mjs ui test/<file>` from `admin/`, never bare `node --test`, which skips that setup. An explicit selection with no matching files fails before Node starts; it must never expand into the default full suite. A file installs DOM globals only for its own tests and puts them back, since a JSDOM `Event` left on the global breaks a later file that dispatches one on Node's own `EventTarget`. Its `QueryClient` takes `gcTime: Infinity` for queries and mutations, and a test that mounts `ThemeProvider` ends with `retireAppQueryClient()` (`admin/test/support/app-query-client.ts`), because the theme reads go through the app's own query client; otherwise a five- or thirty-minute cache timer holds the run open after the last test. Run a new file alone as well as inside `test:ui`: nothing in CI will say that it passes only in one of the two.

The translation source check accepts i18next plural base keys when the English
catalog has both `_one` and `_other` forms. Locale completeness and interpolation
checks still apply to those forms; a single missing form does not satisfy the key.
The same command checks the shared dictation UI arrays and the iOS/Android
keyboard resources for every supported native language, including missing files,
missing or empty strings, and untranslated English prose in advanced mode.

The worker `test:tool-authorization` Turbo gate covers the shared authorization
fixture across main/delegated tools, policy review and executor/MCP dispatch.
Its Prisma fake models owned invocation epochs, conditional lease/settlement
writes and transaction rollback; returning a generic row for new SQL is not
evidence of successful admission. The ordinary worker unit script remains the
full family regression gate.
Direct loop fixtures prepare the same actual local admission carrier as run startup;
`local-human-authority.fixture.ts` owns that test-only factory per isolated client.
MCP local fixtures explicitly provide an unbound stable user and current membership;
a missing Prisma delegate is not a revoked user scenario.

## CI with isolated databases

CI runs a single-pass `build` job first (`BUILD_COMPILERS = 3` on build-1) so
its compiled `dist/` outputs warm the host-mounted Turbo cache before
downstream jobs start. On PR CI (`queue/*` and `pull_request` runs), `build`
skips duplicate `pnpm lint` (the parallel `lint` job already runs it) and skips
untouched peripheral targets (`@nessie/web`, `@nessie/cli`, `@nessie/gateway`,
`@nessie/executor`, mobile targets, and `@nessie/admin` Vite unless `admin/` or
the dictation wire contract changed). `typecheck` runs after `build`, restores
incremental `.tsbuildinfo` caches from `/cache/nessie-ci/tsbuildinfo` (or
Actions cache fallback), and on PR CI checks only affected targets whose
`build` does not already run `tsc` (`@nessie/api`, `@nessie/admin`, plus
web/mobile only when directly changed — all `packages/*` and `@nessie/worker`
already run `tsc -p tsconfig.build.json` inside `build`).

Test jobs fan out after `build` with warm Turbo and V8 compile cache hits
(`.github/actions/setup-toolchain` and `.github/actions/setup-turbo-cache`),
and ephemeral CI Postgres containers are tuned via `scripts/tune-ci-postgres.sh`
(`fsync=off`, `full_page_writes=off`, `synchronous_commit=off`, `jit=off`):

- `unit-tests` (DB-free, no Postgres service container) runs affected
  `admin-unit`, `worker-unit`, and on PR CI small (`<= 4` components) DB-free
  API unit tests (`api/scripts/run-api-component.mjs --mode=unit`).
- `api-unit-tests` (DB-free) splits off in parallel when `>= 5` API components
  are uncached on PR CI (`split_api_unit == 'true'`) so heavy PRs never stall
  behind a single serial unit-test job.
- `api-shards` (Postgres) counts selected database test files on a verified
  base. Up to 40 files share one job. Larger batches use the component packer
  with a budget of five to twelve jobs, targeting 30 files per job. The test
  gate checks the matching receipts, including both halves of split Comms and
  T3 runs. Full runs keep the twelve-shard budget.
- `team-admin-unit` (DB-free) and `team-admin-db` (2 Postgres shards) isolate
  `@nessie/team-admin` from `other-tests`; on PR CI `team-admin-db` runs only
  when `packages/team-admin/` or `api/prisma/` changed (nightly runs full
  cross-package DB coverage).
- `executor-tests` runs `@nessie/executor`, `@nessie/executor-manage`,
  `@nessie/mcp-manage`, and `@nessie/t3-session-source` when their real
  workspace dependency closure changed.
- `other-tests` runs the remaining affected packages.

For a PR with a known base, `scripts/ci-pr-tests.mjs` selects changed tests,
tests named for changed modules, and tests importing those modules directly
by relative path within the package. Each affected API component, worker
unit component and team administration suite also runs named regression
checks. Inspect the file list in each job log. Shared inputs and indirect
imports can affect more tests than this selection covers. The nightly audit,
manual runs and unverified bases keep full coverage. A focused API job must
produce receipts for this commit and can neither read nor save cached passes.

Worker DB integration suites (`worker/test/db/**`) continue to run locally via
`pnpm test:changed` or `pnpm test:worker:component <id>`. The required `Test`
check fails closed unless every affected API component and split test leg
passed (or hit a matching cache key). No build runs while tests import its
output. What a leg skips because it already passed is in
[Turbo's cache in CI](#turbos-cache-in-ci).

The CI install action shares installed workspace packages through GitHub Actions storage. An exact hit skips the frozen install and its private-package preparation. The key covers the runner platform, Node version, dependency declarations, lockfiles, patches and install configuration. Editing test scripts keeps the cache warm. Workspace install hooks force a fresh install because they can read source or generate files outside the cached directories. On a miss, pnpm can reuse its package store and pinned tool download. Once main saves an install, branches with the same inputs can restore it. A new lockfile used only on one branch warms that branch until it lands on main.

The lightweight `prepare-api-tests` job runs in parallel with `build` with no
workspace compilation: it checks out `api/prisma`, runs
`pnpm --filter @nessie/api prisma:migrate:deploy` once against Postgres, dumps
`.turbo/nessie-migrated-schema.sql` (~300 KB), and uploads only that SQL file
as an Actions artifact (no multi-gigabyte `node_modules` tarball). Every
`api-shards` runner restores dependencies from the Actions install cache and
built outputs from the Turbo cache warmed by `build`, disables PostgreSQL JIT,
restores the pre-migrated schema snapshot (falling back to
`prisma:migrate:deploy` if restore fails), and runs `VACUUM ANALYZE` before
running its packed API DB test files. `unit-tests` and `team-admin-unit` run
with `DATABASE_URL` unset and no Postgres container. The T3 source tests
prepare pinned source and provider inputs before they run, including when Turbo
restored the compiled package from cache.

Builderella component submissions compare the captured `builderella.toml` with
the file used to select recipes. Keep it out of `capture.exclude`. The CI
recipe test also reads that file inside the worker's snapshot. Recipes that
capture `executor/packages` must include `executor/scripts/compile.mjs` and
`executor/tsconfig.base.json`.
The protocol, support and local inference packages all invoke that compiler
during dependency builds.

The executor leg also runs `prepare:engine` before its tests. The co-build identity
test reads the pinned `source.tar` outside `dist`, even on a Turbo cache hit.

Linux test legs install tmux before running the executor's interactive tests,
from the package lists the runner image already has. The lists are refreshed
only when that install fails, and a refresh that fails or runs out of time does
not end the attempt: the install is tried again on whatever was refreshed. A
refresh reads every source the image lists, so one unreachable third-party
source used to fail every leg (Launchpad's PPA host, 11 November 2026). APT
update and install each have a 180-second process deadline, followed by a
10-second kill grace, bounded network retries and a 30-second package-lock wait.
An attempt is retried up to three times with five seconds between attempts. A
stalled mirror therefore retries or fails the gate; it cannot hold a test shard
forever. The tests start only after tmux is present.

The same runner works on Windows, macOS and Linux. After the Turbo build,
trusted package scripts run in their package directory through the host's
shell, with package and workspace binaries on `PATH`. It does not require
POSIX `sh` on Windows or spawn a `pnpm.cmd` shim as an executable. The launcher
regression check starts a real child in a path containing spaces and verifies
argument quoting and nonzero exit propagation.

On branches and main, `scripts/ci-scope.mjs` computes real workspace dependency
closures from `package.json` manifests instead of treating every `packages/*`
change as global. API legs run for `api/`, `worker/`, and packages in
`@nessie/api`'s dependency closure; `admin`, `web`, `executors`, `team-admin`,
and `smoke` each follow their own transitive workspace closures. Worker CI runs
`worker-unit` (the DB-free `unit-runtime` and `unit-tools` components) inside
`unit-tests`; local `pnpm test:changed` and Builderella retain all eight worker
components including `db-*`. Optional CI jobs skip at the job `if:` level when
their inputs did not change so skipped checks consume zero runner slots, while
the required `Test` gate verifies every affected split leg fail-closed.
build inputs widen the Turbo test graph. Unrelated root scripts, workflow files
and infrastructure paths do not widen every component's gates. Native bundles
and Windows installers follow their own source and build inputs, independently
of the Turbo graph. Root and package `turbo.json` / `turbo.jsonc` files are
excluded from all CI and automatic release change detection, including additions
and deletions. A configuration-only diff selects no component checks. Mixed diffs
use explicit changed-package-and-dependent Turbo filters so configuration files
cannot broaden `--affected`; actual source and build inputs retain their checks.
Prisma schema and migration changes still select all packages: every ordinary
test task declares `api/prisma/**` as a shared input, independently of imports.
Turbo still applies configuration and cache hashes when a selected task runs.
CI orchestration changes run root regression tests without product compilation.
Each production image follows its own Dockerfile and build-script inputs.
The admin's first-download size is decided in the Build check, in its
`Check the admin's size` step, and nowhere else in CI: a branch fails only when
it is over a budget and larger than `main`'s saved measurement by more than the
tolerance, `main` reports an overage in a GitHub issue without failing, and the
admin image only prints its sizes. A merge queue candidate is judged like a
branch, against the measurement its base's run saved in the Actions cache, and
only reports when its base has none. The rule, the three sizes and the tolerance
are in [hosted admin delivery](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget);
`admin/scripts/check-bundle-budget.test.mjs` (in the admin's `test`) and
`scripts/admin-size.test.mjs` (in the other-packages leg) cover its decisions
and the workflow wiring that keeps a size from holding a deploy.
A merge queue candidate on `queue/main` compares against `main`'s tip, which an
earlier candidate's run covered; on `queue/full` it runs everything, because
that tip has no verified run ([Forgejo](forgejo.md#what-a-candidate-runs)).
On GitHub, main compares against a trusted,
successful push run on an ancestor of the current commit, using the same
workflow (`ci.yml` for server checks, `desktop-ci.yml` for native checks).
It selects from the latest 100 successful main push runs. This keeps failed
and pending changes in the diff, rather than trusting the immediate parent.
The resolver sets `TURBO_SCM_BASE` to that verified SHA for downstream tasks.
No verified baseline, unavailable history/API, and nightly audits force a full
run. Ordinary main pushes skip unaffected suites and native builds, retaining
all required check names. Unchanged production images are reused as described
in [redeploying](../deployment/redeploying.md).

Without `CI_TEST_GROUP`, `node scripts/ci-tests.mjs` is the one-runner path:
it requires both `DATABASE_URL` and `WORKER_TEST_DATABASE_URL`, with distinct
database names, finishes the graph's prerequisite builds, then runs worker, API
and remaining tests concurrently through Turbo `--only`. Worker receives its
exclusive database; API and other suites share the first. At most four package
test tasks overlap (one worker, one API, two others). All groups finish even if
one fails, and any failure fails the run.

For local verification, create and migrate two dedicated disposable databases,
export both URLs and run the same script, optionally with Turbo `--filter`
arguments. Use `TZ=UTC`, matching CI: node-postgres interprets Prisma
`timestamp without time zone` values in the process timezone, so a local
non-UTC zone shifts memory-consolidation cutoff times. Verify before pushing. Ordinary `pnpm test` still builds through
Turbo and orders worker before API against one database; never use `--only`
by itself to imitate the isolated runner.

`TURBO_CONCURRENCY` sets the prerequisite build limit for both the one-runner
path and individual CI legs. It defaults to two; lower it to one or two on a
host with less memory. Only integers from one to two are admitted. This does
not change test-group concurrency, database isolation or build-before-test
ordering. The runner passes the resolved limit explicitly to Turbo; an
environment value must not be overridden by a hardcoded four-way build.

Local hosted-mode suites also need the deterministic test encryption ring and
active version from the `test-legs.env` block in `.github/workflows/ci.yml`.
Export those two fixture values for the run alongside the database URLs;
without them the dedicated-key startup check fails before those assertions.

Each API shard keeps PostgreSQL data on a disposable memory-backed volume and
shares Node's compile cache among its test processes in the runner's temporary directory.

The 990-thread conversation history test checks both readers and cursor continuity
on every run. Set `NESSIE_BENCHMARK_CONVERSATION_HISTORY=1` for five timing samples
per reader on the same database.

## Browser usability evaluations

**UI tests must never run in CI**, whether they render React components,
drive a browser, or automate native UI. Do not add them to GitHub Actions
or to scripts that CI invokes. The admin's `test` command stays unit-only;
`pnpm test:ui`, `pnpm lint:e2e`, `pnpm typecheck:e2e`, `pnpm test:changed`
with `--ui` / `--e2e`, and `test:e2e:*` are local verification commands.
`turbo.json` excludes `!e2e/**` from `@nessie/admin`'s `build`, `typecheck`,
`lint`, and `test` inputs so E2E edits keep cached results warm. The obsolete
Finance mock/wireframe demo and `lint:finance-mock-source` gate are retired;
Finance checks run against the live routes and focused gates.

Browser UI suites run locally on request, outside the GitHub Actions pipeline.
The `Browser Suites` workflow was retired on 2026-09-24. Older plans and
verification records describing that workflow are historical, not instructions
to dispatch it. The main CI workflow retains builds, lint, type checks,
package tests and non-browser integration smoke checks.

Use the existing `pnpm --filter @nessie/admin test:e2e:<suite>` scripts; their
individual guides describe database and fixture flags, and
[the browser suite catalogue](../testing/browser-suites.md) says which suite
covers what. For example,
`test:e2e:browser-cloud` uses the managed API, admin, Postgres and Chromium
lifecycle with a deterministic mediated-provider fixture. Screenshots remain
local artifacts. In a disposable worktree, set
`NESSIE_BROWSER_CLOUD_ARTIFACTS_DIR` to an absolute evidence directory to
keep screenshots outside the checkout. Each run creates a unique subdirectory
and reports its path; existing evidence in the parent is preserved. UI changes
still receive targeted headless visual verification.

**A suite's servers are never `detached` on Windows.** There `detached` means
no console at all, so every console program the server starts without
`windowsHide` gets a new, visible one: Vite's `net use` probe at startup opened
a Windows Terminal window on the developer's desktop for each suite run, every
minute or two while agents ran suites. Start them attached with
`windowsHide: true` (which gives them a console with no window, inherited by
their children) and stop them with `taskkill /t`, as
[`admin/e2e/navigation/lib/servers.mjs`](../../admin/e2e/navigation/lib/servers.mjs)
does; keep `detached` for the POSIX process-group kill.

## Process count and memory

The executor test runner also caps file concurrency at four, including its
Windows native-helper pass. Unbounded terminal/bridge tests exhausted local
resources and timed out while unrelated suites were starting.

- `node --test` forks **one child process per test file** (~77 MB each), and Turbo runs up to 10 package tasks at once, so a whole-repo `pnpm test` over 295 test files can hold ~100 concurrent node processes — several GB, enough to push a developer machine into swap. Pure unit suites should therefore set `--experimental-test-isolation=none` (Node 22.8+, so it is safe on CI's Node 22) to run every file in a single process, as `@nessie/admin` does. Only use it where files share no process-level state — suites that touch Postgres or mutate module state need the default `process` isolation; cap those with `--test-concurrency` instead. The runtime suite uses four file processes so its database notification latency checks have CPU time while the rest of the suite runs. `@nessie/worker`'s unit suite is the example: its 92 files mutate module state, so `test:unit` runs with `--test-concurrency=4` — unbounded it forks all of them at once (~110 MB of tsx-loaded import graph per child, several GB at peak) and under machine load the OS kills a child, which surfaces as a bare `'test failed'` with no assertion output.
- A test file reported as failed with only `'test failed'` and no assertion output is node's message for a **child process that exited non-zero or was killed by a signal** — commonly the OS reclaiming memory, not a real test failure. Re-run with `--test-reporter=tap`, which prints that child's `exitCode`/`signal`.
- **Every CI job that compiles the workspace runs Turbo builds at concurrency 1.**
  That covers Build, Type Check, the `app` production image, the API test preparation,
  the test legs and both smoke suites. The full graphs keep their largest compiler and Vite tasks separate while
  retaining the lint-gated root command and full affected package scope. Build and Type Check log
  available memory and GNU time's peak resident usage. A runner shutdown alone
  does not establish memory exhaustion; retain the resource evidence when
  diagnosing an interruption.
  Every compiler keeps the bounded 5 GiB allowance in
  [build and release](build-and-release.md#lint-gates-and-generation-ordering).
  On 3 December 2026 a cold Type Check and Build each peaked at 5.3 GB
  resident on a runner with 7.9 GB of memory and 3 GB of swap, so two such
  compilers cannot run side by side. Test prerequisites and smoke builds capped
  at two were killed by the kernel ("Killed", exit 143, "The runner has received a
  shutdown signal") on every cold run from 2 to 4 December 2026, on `main` and
  on branches alike. A warm cache hides this, so never
  raise the cap because a cached run passed. The API build
  reads dependency declarations, while its source-based typecheck is the
  repository's largest compiler.

## Turbo's cache in CI

**What passed on the same inputs is not built or tested again.** Three
mechanisms, all in `.github/workflows/ci.yml`:

- **One cache per task, shared by every job.** The "Share Turbo's cache" step
  (`rharkor/caching-for-turbo`, pinned to a commit) runs a local remote-cache
  server backed by GitHub's Actions cache. Each job requests an available TCP
  port so concurrent jobs on the same host can start their own cache servers.
  Image builds use the cache URL exported by their job. A package one job has built, linted
  or typechecked is restored in every other job and every later run the moment
  that task finishes. Each job used to save one archive when it ended, keyed by
  commit: under merge traffic the newest archive a 35-minute job could restore
  was two merges old, so one `@nessie/schemas` change had every job compile the
  workspace again — 17 of the "other packages" leg's 32 minutes on 2026-10-06.
- **`test` is a cached task in CI.** Its hash is the package's files, the
  packages it depends on, its declared environment and `api/prisma/**`
  (`turbo.json`). CI migrates a new database on every run, so that is
  everything a suite reads, and an unchanged package's pass is replayed. This
  also avoids re-testing unchanged inputs when root changes require full scope.
- **The worker legs** run a package script Turbo does not, so they are
  skipped by the same hash with the script and shard added
  (`scripts/ci-tests.mjs`: `legPassKey`), recorded as a `test-pass-<key>` cache
  entry when the leg passes. The API records one pass for the complete suite after all twenty shards succeed. The nightly run bypasses both pass lookups.

- **The app image's build** (`infrastructure/docker/Dockerfile.app`) reads the
  same cache through the runner's network: its 36 lint and build tasks hash to
  the same values inside Docker as on the runner, so they are restored rather
  than compiled a second time (20 of that job's 26 minutes). A package whose
  files differ in the Docker context misses and is built there. A root-level
  file the context omits and no package hash covers would go unnoticed on a
  hit; the nightly run builds the image without the cache.

Two guards keep a replayed pass honest:

- **Never on a developer machine.** A local database outlives the run and may
  have been reset, re-migrated or pointed elsewhere. The root `pnpm test` and
  `scripts/ci-tests.mjs` set `TURBO_FORCE` outside CI; a bare
  `turbo run test` does not, so do not use one to verify a database suite.
- **A nightly run on `main` replays nothing** (`schedule`, `TURBO_FORCE`, no
  pass lookup). A suite that reads a file outside its package — and outside
  `api/prisma` — is not covered by its hash, and would otherwise stay green
  until its own package changed. When a suite needs such a file, add it to the
  task's `inputs`. Deploy ignores the nightly run: its gate takes `push` runs
  only.

A branch's cache entries are readable by that branch and written by it alone;
`main`'s are readable by every branch. A merge therefore runs once more on
`main` when its packages changed, and not after that.

## The shared database

**Postgres-backed suites share one database and run concurrently.** `node --test` runs files within a package in parallel, so a DB-backed test is never alone — several api suites create and delete organizations at the same time. Cross-package overlap depends on the invocation. Ordinary `pnpm test` keeps
worker before API through `turbo.json`. CI's isolated runner overlaps them only
on separate databases. Other package suites (including runtime and memory)
share API's database and must not create rows the global worker pollers claim.
Running worker and API directly in parallel against one database is invalid.
Under any of them:

- **Never write a global mutation.** `DELETE FROM queue_jobs WHERE idempotency_key LIKE 'run:batch:%'` matches every suite's jobs, not the caller's — it deletes a row another suite is about to count. Scope cleanup to the seed (every `run.execute` payload carries a top-level `threadId`: `DELETE FROM queue_jobs WHERE payload->>'threadId' = $1`).
- **Never assert a global count.** `sweepPendingThreadMessages` drains every orphaned `(agent, thread)` pair in the database and `dispatchNextMailboxMessage` claims the globally oldest queued mailbox row; neither takes a tenant filter. Assert the seed's own outcome instead of the poller's return value.
- **Never *depend* on a globally-scoped production lookup either.** Asserting on the global scope is only half of it: a test also breaks when the code under test reads it. `resolveUoaTeamContext` used to resolve "the shared organization" as the globally oldest `Organization` row (right in production — one org, never deleted; unstable in a test database where a dozen suites create and delete organizations): a suite that seeded its own organization still got a *foreign* one back, and died on a foreign-key violation the moment that suite's cleanup deleted it. The UOA path now resolves 1:1 by `Organization.externalOrgId` — deterministic per suite by construction (`api/test/team-context-postgres-race.test.ts` no longer anchors an epoch-dated org) — but the oldest-org lookup survives for the legacy no-team/generic-OIDC path, so the rule stands: make such a lookup resolve the seed deterministically and assert that it did, so the precondition is stated rather than assumed.
- **A suite that drives a global poller needs an exclusive database.** Unique per-suite ids are not enough — a foreign `queued` mailbox row is claimed ahead of the suite's own. Those suites live in `worker/test/db/`, run via `pnpm --filter @nessie/worker test:db` with `--test-concurrency=1` (one file at a time), and call `assertGlobalQueuesQuiet` first, which fails fast with an actionable message rather than dispatching a real database's mail. `test:unit` globs `test/*.test.ts`, so the directory itself is the split.
- **A concurrency test must prove its calls overlap.** Hold both calls at the
  provider boundary before releasing them to race the database claim, and
  assert both reached that boundary. Starting two promises does not guarantee
  overlap: the second may read the first call's completed state and correctly
  return an idempotent replay. Personal browser-grant activation tests use this
  barrier to distinguish a losing new session from a valid repeat activation.
- **Timestamps are `timestamp(3)` and Postgres *rounds* into them.** Back-to-back inserts tie on `created_at` (5 rapid inserts typically record ~3 distinct values), so a test that asserts an exact arrival order must set the order explicitly rather than race the clock. Rounding also puts a just-inserted `visible_at` up to ~0.5 ms in the *future* versus full-precision `now()`, so a row can be briefly invisible to a `visible_at <= now()` poller — real pollers loop, single-shot tests must seed an explicitly past `visibleAt`.

## Prisma fakes

A shared scope fragment may move filters behind nested `AND`/`OR` or a nullable
relation. Scope fakes must evaluate those clauses together rather than ignoring
an unfamiliar wrapper or comparing only the previous flat field. Match SQL
NULL behavior: `not: 'client_channel'` alone does not include a NULL system type.
Keep positive selected-team/private-member cases beside sibling-team, foreign
organization, private-nonmember and internal Clients directory negatives. The
focused worker gate is `DATABASE_URL=… pnpm exec turbo run test:channel-scope
--filter=@nessie/worker --concurrency=1`; it tests the fake and captured actual
trigger/schedule directory predicates without running the entire worker suite.
It also reads duplicate General rooms in PostgreSQL with a shared structural
team but different owning projects, checking exact scoped lookup and binding
links. Unit fixtures keep a conflicting legacy team project to catch accidental
reuse of that carrier in labels or schedule targets.
The same task with `--filter=@nessie/api` covers approvals and ordinary channel
visibility. Its fixtures encode actual project ownership, legacy anchors,
project-free Clients teams and membership relations, with an explicit selected
team on each actor. The API gate also validates the complete canonical binding
predicate and proves in PostgreSQL that an ordinary room follows its owning
project, despite a hidden or matching structural team pointer. A project-free
ordinary room cannot borrow the Clients-only team arm. A pinned Clients proposal
can remain readable by its own
approver even though ordinary channel discovery excludes its internal room;
sibling-team and non-approver reads must remain denied. Fixture factories must
also preserve supplied private context rather than silently replacing it with
an empty value, or a disclosure test never exercises the payload it claims.


**A cast Prisma fake is unityped, so a query it does not model fails as a runtime `TypeError` — extend the fake in the change that extends the query.** `as unknown as PrismaClient` silences the compiler, so a delegate or a nested relation the fake omits is `undefined` at call time, not a type error. Both shapes have shipped red to `main`: project avatars became a published attachment reference and `prisma.project.count` took five attachment-ACL tests down with `reading 'count'`; and `team.findMany`/`findFirst` returned flat rows while production read `team.project.organization.name` and `…organization.members[0].role`, which login wrapped as a 401 `EXTERNAL_AUTH_FAILED` so the shape mismatch never named itself. The rule follows the disclosure-sink one: the obligation sits on the *query*. Adding a counted reference, a `select`ed relation, or a new delegate means teaching the fake in the same commit — and a fake that honours `select` must honour the `where` beside it, or it widens the result set while it is at it. Prefer asserting the new case too (`api/test/attachment-unlinked-access.test.ts` had no project-avatar case at all).

**A fake that stands in for the database also stands in for its clock, and that clock holds still.** The `rate_limit_buckets` statements floor a request's window from `NOW()` inside the statement, so a fake `$queryRaw` that answers `NOW()` with `Date.now()` lets the requests of one test straddle a window boundary: `api/test/global-rate-limit-hook.test.ts` failed `200 !== 429` in CI at 08:35:00.016Z, when its third request opened a fresh window with a count of one. Pin the fake's clock for the life of the test — a field the fake reads, or `t.mock.timers.enable({ apis: ['Date'], now })` in a suite whose tests also move it — at the worst instant a fixed window has, 1 ms before it rolls, and assert the exact `Retry-After` that instant gives (one second) rather than a bound.

The shared DeepCRM worker fixture models project/channel ownership and filters
membership queries by the canonical selected-team predicates. Its focused scope
regression covers both-team membership and unattended sibling/foreign ownership;
these are fixture checks, not substitutes for the MCP PostgreSQL boundary tests.

Worker prompt tests separate system/capability guidance (`prompt.test.ts`) from
conversation history and stable-cache ordering (`prompt-history.test.ts`), using
one named context fixture. Both remain in ordinary worker unit-test discovery.

## The two-instance harness

**A defect that only appears when two copies of a service share one database is invisible to every suite above, so there is a stack that runs two of each.** `pnpm dev:multi` brings up [`infrastructure/compose/docker-compose.multi.yml`](../../infrastructure/compose/docker-compose.multi.yml) — an override on the local compose file that adds MinIO, two API replicas, two worker replicas and a Caddy proxy round-robining the API on one published port (`5460` by default; `5454`/`5455` stay reserved for `pnpm dev`). The headless equivalent is `pnpm --filter @nessie/worker test:smoke:multi`, which starts two API processes, two worker processes and an in-process round-robin proxy, then drives the mock-LLM smoke scenario through that proxy so consecutive requests land on different instances and asserts what the single-instance smoke asserts. It needs a **dedicated, freshly migrated database** — it bootstraps the owner account over HTTP, which only works while no user exists — plus `api/dist` and `worker/dist`. Adding `--chaos` sends `SIGTERM` to the worker executing a run and to the API serving an open thread stream, then checks for duplicate agent messages, runs left unfinished without a live queue lease, a crash checkpoint left behind for the successor, and what a resumed SSE stream receives. All four pass. The SSE one read as a permanent failure for a long time because it demanded every `thread_stream_events` row above the client's `Last-Event-ID` come back, which the hub deliberately never does for the five live-only event types ([horizontal-scaling](horizontal-scaling/overview.md) invariant 9); it now asserts the promise that is actually made — every durable row replays, and each live-only row the resume skipped is readable through its own REST route — so a real loss still fails it. They remain a regression net for Phases 1-3 of [the horizontal-scaling plan](../plans/2026-09-05-horizontal-scaling-statelessness/overview.md) rather than a green light. CI's `multi-instance-smoke` job gates on the plain run and reports the chaos run advisory-only, because kill timing on a shared runner is not worth blocking every PR on.

The chaos worker stops during the scripted answer, after three successful tool
results have reached the checkpoint. The surviving process must finish the same
run, deliver the answer once and leave exactly three tool audit rows. Allow the
outstanding inference receipt lease and any remaining queue lease to expire,
plus the normal completion window. A run can legitimately remain pending for a
receipt after the original worker has handed back its queue claim.

## Mock-LLM harness

The multi-instance tool-success assertion reports each receipt's tool, catalog
action and success flag. Failed receipts include only recognized protocol refusal
reasons and whether their preview was a JSON object. Arguments, tool output,
messages, IDs and unknown reason values never enter this diagnostic; at most ten
receipts are printed, with the total and omitted count. An unclassified error
still needs inspection in the retained isolated database. Failed scenario rows
remain intact. A successful scripted final answer does not override a failed tool
receipt. A passing local run cannot establish the cause of an earlier CI failure
whose individual receipts were not logged and whose database no longer exists.

Deterministic scripted inference for tests lives in `@nessie/mock-llm` (`packages/mock-llm`, scenario JSON + in-process `runInference` adapter + OpenAI-compatible HTTP server). `pnpm --filter @nessie/worker test:smoke` runs the full-pipeline CI smoke (seeded Postgres → enqueue → loop → tool call → completion); `pnpm --filter @nessie/worker test:load --runs N --workers W` runs the load mode. See [docs/mock-llm-harness.md](../mock-llm-harness.md).

[`private-conversation-disclosure.md`](../testing/private-conversation-disclosure.md)
uses that HTTP transport with the production local-mode API, its embedded
worker, and headless admin UI. Its Postgres harness owns the isolated fixture
and terminal observation. Run it locally with migrated Postgres, built
artifacts, fixed ports, and Chromium; do not overlap another lifecycle on those ports.
It proves the worker and UI
enforce scripted model decisions; it does not claim live-model language
understanding.

The opt-in connected-mail workflow is documented in [local-mail-agent-e2e.md](../local-mail-agent-e2e.md). It uses scripted inference with real worker, approval, TLS SMTP and TLS IMAP boundaries; it requires a dedicated migrated database and Docker.

## Local SMTP/IMAP wire smoke

[`docs/testing/local-mail-e2e.md`](../testing/local-mail-e2e.md) documents the
loopback-only GreenMail daemon and its `node scripts/local-mail-e2e.mjs` smoke.
The smoke proves one newly generated Message-ID and body through SMTP delivery,
IMAP search, and IMAP fetch; an inbox count is not enough because old mail can
make it pass. It intentionally exercises plaintext local wire transport only.
Nessie's production connected-mail dialer must continue to reject loopback and
requires a trusted TLS certificate, so this daemon is never a production-client
or egress-guard test.

Worker test prerequisites include `@nessie/local-inference-host#build` explicitly:
the real executor bridge fixture imports that package through executor source.
A worker-only test selection must build it even when the executor is unaffected.


## Query-log performance measurements

Prisma query results can resolve before their `$on('query')` events arrive.
A test comparing SQL counts must drain those events before snapshotting or
resetting its counter. Issue a fixed marker query and await its matching log
event, excluding only that marker from the count. This retains actual relation
queries and avoids timing sleeps or per-row performance regressions hidden by
counting only client operations. The Clients alert pagination test demonstrates
this measurement boundary.

### Transaction race barriers

A database test that holds several transaction callbacks at a barrier must configure enough connections for every participant and any root preflight reads. The five-way epic-placement race uses six connections explicitly; a CPU-derived pool smaller than the barrier cannot release and exhausts transaction budgets before the actual row-lock contention begins. Keep the concurrent participants and transaction timeout assertions intact.

The cloud-browser request-fence CDP test runs only when `CHROMIUM_PATH` points
at a test Chrome binary; `OPENSSL_PATH` optionally names OpenSSL for its
throwaway HTTPS fixture. Both are declared in Turbo's test environment, so the
prescribed Turbo path can run the real browser proof. A skipped CDP test is
reported as unverified, regardless of the package's other passing tests.

`test:finance-browser` is the bounded finance browser handoff, secure-entry and
request-fence gate. Run it through Turbo with the database and browser variables
above exported. It builds the dependency closure and orders the API leg after
the worker leg on the same database; it does not replace the full CI test gate.

The real-stack secure-entry canary starts the hot-reload admin. On a clean
checkout, first build its frontend dependencies and the embedded worker with
`pnpm exec turbo run build --filter=@nessie/worker "--filter=@nessie/admin^..."
--concurrency=1`; the dependency selector excludes the production admin bundle.
Then run `pnpm --filter @nessie/admin test:e2e:secure-entry` with a dedicated
migrated database, this worktree's API/admin ports and `CHROMIUM_PATH`. Initial
page errors and failed scripts stop the runner with bounded, redacted diagnostics
before any credential entry. `SECURE_ENTRY_E2E_SCREENSHOT_DIRECTORY` optionally
preserves the initial-render failure image outside the checkout.

Provider output-capacity regressions use `DATABASE_URL=… pnpm exec turbo run
test:output-capacity --filter=@nessie/worker --concurrency=2`. The synthetic
wire fixture exercises main and resumed pinned worker calls, signed catalogue
propagation, root reservations and streamed/nonstreamed DeepSeek transport;
no production payload or provider request is replayed.

## Mail verification

Use these focused checks when their mail components change, under the verification
scope and Turbo/database requirements above. Browser journeys run locally and
headless, never in CI.

Hosted agent-mail Spam, chunked embeddings, Jev admission and seven-day retention follow
[mail processing](../standards/agent-email-processing.md); run `test:agent-email-processing` through Turbo
with an exclusive migrated `DATABASE_URL`.
Attachment sending across Gmail, SMTP/IMAP and hosted agent mail uses `test:email-attachments` through Turbo with `DATABASE_URL` exported; see [attachment sending](../testing/email-attachments.md).

Sender-grouped inbox history, selected-email instructions and reviewed exact replies follow
[the sender inbox contract](../testing/sender-inbox.md); run the focused
`test:clients-email` Turbo gate and local headless `test:e2e:comms-senders` journey.

Clients' AI Email draft form and verbatim human reply actions follow [email reply verification](../testing/clients-ai-email.md).
Clients' first SMS/email messages and sender-scoped compose action follow [first messages](../testing/clients-first-messages.md); run the focused `test:comms-start` Turbo gate with `DATABASE_URL` exported.

Gmail frozen human Send and held-send recovery use `test:gmail-send-authorization`
through Turbo with an exclusive `DATABASE_URL`; see [Google authorization](../standards/google-workspace.md#held-gmail-sends-and-verification).

Shared email Clients responder intake, SMTP admission and loop protection use
`test:clients-email` through Turbo with `DATABASE_URL` exported; see
[connected mailboxes](../standards/connected-mailboxes.md#shared-mailbox-enrollment-in-clients).
The same gate covers Clients activity-room reach and live team-access revocation;
its local headless doorway journey is `test:e2e:clients-activity` on `@nessie/admin`.
