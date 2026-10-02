# Testing — Turbo invocation, the shared database, and fakes

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches tests rather than loaded into every session.
`AGENTS.md` → "Workflow" carries the one-line summary and points here; **this
file is the rule.**

## How tests are invoked

- Run package tests through Turbo (`pnpm test`, or `pnpm exec turbo run test --filter=<pkg>`), not `pnpm --filter <pkg> test`. Tests import sibling packages through their `dist` exports, so only the Turbo path guarantees the `^build` that CI's "Build shared packages" step performs. Invoked directly, a package's tests run against whatever `packages/*/dist` happens to be on disk, and a missing build surfaces as `ERR_MODULE_NOT_FOUND` rather than a test failure.
- Team isolation PostgreSQL proofs use `pnpm exec turbo run test:team-isolation --filter=@nessie/db --filter=@nessie/runtime --concurrency=1` with all restricted-control URLs, migration URL and private signing-key reference exported. This uncached task builds dependencies and preserves the strict environment boundary. The focused AUTH broker proof uses `pnpm exec turbo run test:team-isolation-auth --filter=@nessie/api --concurrency=1` with the same private fixture variables; it builds the API's full workspace dependency closure for the fixed AUTH/session source. The runtime task includes real metadata-wire, scoped hydrate/replay, exact expiry effects, original-authorizer workflow handoffs and original worker-tick lease retirement/reclaim. Deployment credential tests use `python3 -m unittest discover -s infrastructure/compose -p 'test_prepare_team_isolation.py'`; real Compose rendering is a configuration check, not RLS or product-flow evidence.
- Positive package unit tests that enter Team-scoped database/runtime operations use `packages/runtime/test/helpers/live-team-admission-fixture.ts` with the exact organization, Team and person represented by their fixture inputs, and run the operation inside its `run` callback. Downstream package tests use the helper's `liveTeamAdmissionFixture`, which shares the built `@nessie/runtime` authority context; runtime source-level tests use `liveTeamAdmissionFixtureForSource`, which shares the source module context under test. Both use the production admission path with declared source/provider fakes. Missing, revoked or mismatched-authority security cases stay outside that callback or assert the rejection; never install a global authority preload or fabricate production claim callbacks.
- Runtime accounting native fixtures use one original confidential UOA issuer per Node file and the selected Team's `TEAM_CAP`, with actual product parents. The five budget cases retain concurrent reservations and a held native advisory lock; the four transfer cases retain durable storage sums, byte round trips and quota/foreign-org refusals. Resource-slot cases use actual host/binding/attempt parents and the native execution fence while preserving uncertain-termination and pause refusals. `test:content-accounting-native` prepares the issuer's API dependency closure and receives only serving roles. Ordinary Runtime files run serially so fixture authentication-mode installation and bounded database pools cannot race between independent file processes.
- Ledger identity unit fixtures use `test:ledger-identity-unit` with the Runtime filter and `DATABASE_URL` exported. Positive exchange/cache cases enter the actual source admission with the original UOA subject, Team and token version; a new epoch obtains a separate original admission. Provider responses are controlled and this does not prove native or external-provider authorization.
- Disclosure fixture units use `test:disclosure-fixture-unit` with the Runtime filter and `DATABASE_URL` exported. Each content entry retains its case-declared original person; local-directory responses are a closed, selected-Team transport simulation behind the actual admission/control framing. Revoked originals refuse before content reads. Viewer and grant-reader cases use separate owning files, and native RLS proof remains separate.
- `@nessie/memory` unit tests that assert SQL through a fake `Pool` replace only the package-owned transaction wrapper using `test/helpers/fake-memory-transaction.ts`; they still enter operations under the original Team admission. Those tests cover memory query composition, not scoped native-pool admission or RLS; the protected PostgreSQL suites cover that boundary.
- The migrated Knowledge and Memory Team fixture unit cohorts run through Turbo with `pnpm exec turbo run test:team-fixture-unit --filter=@nessie/knowledge --filter=@nessie/memory --concurrency=1` and `DATABASE_URL` exported. They cover Knowledge access/provider contracts and Memory fake-transaction query behavior only; native PostgreSQL/RLS tests remain separate protected suites.
- Live Knowledge agent-access tests create valid private homes through an original UOA owner session and retain owner/peer/child read assertions. An attempted private-agent binding into another person's room is asserted as a structural refusal; only migration/upgrade fixtures may represent historical invalid bindings.
- Canonical Team-admin and MCP content proofs use `test:team-isolation` with their package filter and all protected fixture variables. Those focused uncached tasks build database, runtime and schemas; their source tests import only the owning modules so unrelated SDK compilation cannot turn a missing database proof into a pass.
- Original MCP execution and registered notification recipient proofs use `pnpm exec turbo run test:mcp-execution-isolation test:notification-recipient-isolation --filter=@nessie/runtime --concurrency=1` with the same protected fixture variables. Their genuine original-source capture, retained-byte boundary and verification limits are documented in [original content continuations](original-content-continuations.md).
- A serving Prisma delegate for an already protected table also requires an exact entry in both `packages/db/src/tenant-models.ts` and `packages/db/scripts/isolation-catalogue.json`. Keep the Prisma model, table name, class and organization/Team field-to-column mapping aligned. Existing FORCE RLS SQL does not register a missing delegate; correcting only this registry metadata must not regenerate or rewrite published SQL.
- Real API process validation, original inbound counters and drain retirement use `pnpm exec turbo run test:process-control-isolation --filter=@nessie/api --concurrency=1` with the same protected fixture variables and a fresh explicitly local fixture. It prepares and consumes an actual first-owner challenge before creating queue attribution. This focused task builds the API's full workspace dependency closure; it cannot replace full API compilation or protected route-flow tests.
- Complete local Team isolation uses `pnpm exec turbo run test:team-isolation-local-app --filter=@nessie/api --concurrency=1` with a fresh protected fixture, this worktree's running hot-reload admin, and headless Chromium. It starts the actual index and embedded worker in an owned child that receives only serving logins, then uses actual SSO session, Team tool settings, project/channel and private assistant history HTTP, restricted RLS and rendered A-B-A Team picker flows. Only UOA transport responses are controlled; product API, WebSocket and event responses are real. The fixture supplies an unused model key to a reserved invalid inference host, so no external inference success is claimed. Screenshots and private startup diagnostics outlive the worktree. It refuses an occupied fixture and does not establish live-provider or production behavior.
- The rendered evaluation uses the ordinary StrictMode development entry. Effect replay must retain the live Team's query observers; the original content-context abort cancels and clears a retired Team's client. Every directory check requires the caller's own content as well as absence of the other Team's canary, and a rendered flow cannot pass with hidden API server failures.
- The original notification intent cohort uses `test:notification-intents-isolation` with all five protected fixture logins and cache disabled. Its separate `typecheck:notification-intents-isolation` compiles the actual fixture modules after dependency typechecks. `test:app-surface-unit` checks page-presence behavior through projected views; only the complete local app and native cohort establish original-source and FORCE RLS behavior.
- Five local setup profiles each require their own fresh protected lexical database and explicit `--local-identity`: `test:local-bootstrap-owner-isolation`, `test:local-bootstrap-sequence-isolation`, `test:local-bootstrap-origin-isolation`, `test:local-bootstrap-boot-isolation` and `test:local-bootstrap-mode-isolation`, with `--filter=@nessie/api`. Their scoped modules are mandatory dedicated CI invocations outside the occupied general-shard glob. An absent or occupied fixture refuses rather than skips. Native HTTP/source/COMMIT expiry, both observed sequence lock orders, permanently unsupported origins, original BOOT retirement and actual offline installation mode are specified in [original local installation authority](local-bootstrap-authority.md).
- Original fixed replay expiry uses `pnpm exec turbo run test:replay-prune-isolation --filter=@nessie/runtime --concurrency=1` with the same protected fixture variables. It proves exact BIGINT keys, two-Team durable/transient/thread-stream retention, thin fixed-owner grants and rollback after a real DELETE lock wait outlives the original tick. The current schema must pass the normal catalogue guard; a migration syntax rehearsal is not this actual runtime proof.
- Original MCP refresh proof uses `pnpm exec turbo run test:mcp-refresh-isolation --filter=@nessie/mcp-manage --concurrency=1` with those protected variables. Its short original-pointer lease and fresh committed migration replay are specified in [original credential refresh](mcp-original-credential-refresh.md).
- Original selected-credential and bytes-epoch proof uses `pnpm exec turbo run test:mcp-credential-use-isolation --filter=@nessie/runtime --concurrency=1` with those protected variables. It requires DB39 and covers real owner selection, private peer/sibling refusal, copied capsules, held provider/pointer replacement and retained JSON/stream bytes. Permanent mint/use reservations stay in the owned fixture; cleanup never deletes those private ledgers.
- Original temporary-browser source and teardown proofs use `pnpm exec turbo run test:browser-teardown-isolation test:browser-teardown-source --filter=@nessie/db --concurrency=1` with those protected variables. They capture the genuine running claim before parking, activate the actual no-context personal viewer, observe real card and admission delays, and prove same-original renewal plus native-lock expiry rollback at capture, reduction and completion. The database proves fixed outcome persistence; the provider-call continuation requires its separately pinned runtime evaluation. Public card and credential bytes remain private.
- The API provider continuation uses `pnpm exec turbo run test:browser-teardown-provider-isolation --filter=@nessie/api --concurrency=1` with those protected variables. Its explicit test stays outside the ordinary parallel API glob. The CI runner finishes it in the first API shard before ordinary writers, and the local isolated runner finishes it before overlapping groups. It uses the production Browserbase client, genuine original sweep and encrypted private key; only provider and signed UOA HTTP responses are controlled. Held original SID, generation or role retirement cannot publish completion, and an unconfirmed release remains releasing. Its fixture imports the same built DB registry as the actual runtime; no private brand or positive authority is substituted. Connected source validation is `typecheck:browser-teardown-isolation` with the API filter.
- Scalar temporary-card and subscription-retirement ingress uses `pnpm exec turbo run test:maintenance-metadata-isolation --filter=@nessie/db --concurrency=1` with the same protected variables. Card capture must occur in its actual running claim before parking; a later ordinary-human fixture cannot reconstruct that source. This cohort also checks private credential pointers, exact retirement capture and permanent ID reservation.
- Pure historical set/graph invariants use `pnpm exec turbo run test:historical-lineage-unit --filter=@nessie/db --concurrency=1`. Native snapshot source order remains unchanged for staging and receipts; only the detached graph set is normalized. Permutations preserve ownership/privacy decisions, while duplicate, malformed, unregistered or unbounded source metadata refuses. Protected-fixture diagnostics expose only structural error identifiers, exact known static RAISE literals and approved function names, never SQL, details, parameters or private row values; production normalization stays unchanged. This is separate from the protected seeded-upgrade proof.
- Original private-binding activation uses `pnpm exec turbo run test:historical-private-binding --filter=@nessie/db --concurrency=1` with the protected fixture variables. It checks actual active private homes, exact staged quarantine with unchanged native bytes, original PID/xid/preview/row permits and wrong-person/reference/generated-field refusals. Generate the current Prisma client after acquiring schema changes and before starting PostgreSQL cohorts; SQL replay does not generate JavaScript delegates.
- Fixed connector rejection proof uses `pnpm exec turbo run test:mcp-recovery-isolation --filter=@nessie/mcp-manage --concurrency=1` with those protected variables. It uses genuine UOA source capture and configured `run.execute` claims, then checks private failure/card/dependency and ticket teardown before the final DB39 pause. Two routines must retain the first failure's provenance while each proves its own source; held source or byte-epoch retirement must persist no recovery effect. The queued health child does not prove notification delivery.
- Worker MCP consumer proof uses `pnpm exec turbo run test:mcp-continuation-isolation --filter=@nessie/worker --concurrency=1` with those protected variables. It pins a real private selected credential under an actual queued execution, holds plaintext and provider teardown across credential/source retirement, and rejects a caller first-party flag on a private reserved-name catalogue before any secret read. Its prepared-tool fixture proves current grant and usage positives, unrelated-agent/pre-dispatch denial, and zero late output/disclosure/usage after held grant, policy, descriptor or instance retirement. Only provider responses are controlled; execution, claims, encrypted rows and authority are real.
- MCP toolset presentation checks use `pnpm exec turbo run test:mcp-toolset-unit --filter=@nessie/worker --concurrency=1`. They test exposure, schema, fingerprints, routing and disclosure decisions without manufacturing a database admission. Grant, credential, provider and private-owner access assertions belong in the protected continuation task with its genuine original fixture.
- Slow MCP continuation checks deliberately outlive the first 30-second signed admission while retaining and renewing the same genuine job receipt. The runtime task proves fixed-parent rechecks from the expired original wrapper and refusal after held original-human retirement. Worker provider-open cases must prove a private credential positive plus zero `callTool` effects after held grant or instance retirement; increasing a harness deadline never extends authority or replaces the receipt TTL.
- The fixed DeepCRM recipient writer uses `pnpm exec turbo run test:deepcrm-recipient-isolation --filter=@nessie/worker --concurrency=1` with the same protected variables. It holds actual UOA revalidation after the alert INSERT inside the restricted transaction, then retires the original author receipt, recipient SID/generation or role and checks no alert persisted. This proves held-check rollback; commit-serialized dual-source retirement still requires the separate fixed delivery lock.
- The complete original DeepCRM provider proof uses `pnpm exec turbo run test:deepcrm-isolation --filter=@nessie/worker --concurrency=1` with the same protected variables. Its fixed driver finishes the native descriptor suite and all 22 provider cases in separate owned processes, without a caller-selected case or relay reset. CI runs it before ordinary writers in the first worker database shard; the local isolated runner finishes it serially before overlapping groups. Each child has a bounded deadline, forced descendant cleanup and a confirmed close. The actual-child shutdown regression is part of the ordinary worker unit suite and can be run alone with `test:deepcrm-cohort-unit` through Turbo with `DATABASE_URL` exported. Only provider and signed UOA HTTP responses are controlled; this does not prove a live external account.
- The worker's fixed startup action and private checklist workflows use `test:startup-control-isolation` and `test:personal-todos-isolation` with the worker filter and those protected variables. Startup proves the real per-BOOT disabled local action and refuses missing hosted or whitespace credentials; it does not substitute for an installed descriptor manifest. Checklist proof uses an actual original queued run and private assistant home, including owner-only persistence and disclosure refusal.
- Queue drain, concurrent reclaim and successor-fence proofs use `pnpm exec turbo run test:queue-isolation --filter=@nessie/runtime --concurrency=1` with the same private fixture variables. This uncached task preserves genuine original-source, boot and attempt admission and runs the three suites serially; copied successor metadata cannot settle a receipt.
- **A package's test scripts never build another package.** Turbo's `test` task already builds every workspace dependency first (`^build`), and it runs different packages' suites at the same time. A `pretest` that re-ran `tsc` for a shared package rewrote that package's `dist` while other suites were importing it; `tsc` does not write a file atomically, so a concurrent import read a half-written module and failed with `does not provide an export named …` for an export that exists. `@nessie/mcp-manage`, `@nessie/knowledge` and `@nessie/api` each had such a `pretest`; it failed worker suites in CI (`builtin-tools.js`, `budget-admin.js`) whenever the rebuild overlapped them. Declare the dependency in `package.json` so `^build` covers it, and run the package through Turbo.
- **Export `DATABASE_URL` for that Turbo run, or the database suites do nothing.** Turbo runs in strict env mode, so a task only sees variables it declares; the `test` task declares `DATABASE_URL` (and `NESSIE_TEST_PRISTINE_DATABASE`) in `turbo.json` for exactly this reason. Every Postgres-backed suite gates on `process.env.DATABASE_URL ? test : test.skip`, so with the variable unset they report `# SKIP` and the run is green with zero database coverage — 47 skipped in `@nessie/api` alone. The `test` task is also `"cache": false`: its result depends on a database Turbo cannot hash, so replaying a cached pass over a database that has since been reset or re-pointed would be a false green.
- **A test file must live where its package's `test` script globs, and `pnpm lint:test-globs` enforces it.** `node --test` is handed explicit globs, so a `*.test.ts` outside them is not skipped loudly — it is never discovered. It reviews as coverage, and runs neither locally nor in CI. `admin/src/lib/popover-placement.test.ts` lived that way from the commit that introduced it: ten cases, two of which had never been true, and nothing said so for as long as the file sat beside its module while the script globbed `test/`. `packages/memory/src/scope-for-visibility.test.ts` was the same, on code the disclosure-boundaries standard names. Colocating tests with source is fine and several packages do it on purpose — `worker`, `mobile` and `packages/mock-llm` all glob `src/**`; what is not fine is a package globbing one place and writing tests in another. `scripts/lint-test-globs.mjs` (part of root `pnpm lint`) compares the two per package, following intra-package `pnpm run` hops, and reports a package whose runner discovers its own files (vitest) as unchecked rather than passing it silently.
- **`@nessie/api#test` is ordered after `@nessie/worker#test` in `turbo.json`, deliberately.** Plain `test` depends only on `^build`, so Turbo — unlike topological `pnpm -r` — would otherwise run both packages' database suites at once against the one database. `worker/test/db` drives the global queue pollers and refuses to start on a database holding rows they would claim, while api's trigger-dispatch suites legitimately pass through exactly that state; one orphaned `(agent, thread)` pending pair held open fails all four worker DB tests. Keep this ordering for ordinary shared-database invocations. CI uses the explicitly isolated path below.

Historical ownership activation has a dedicated pre100-seeded upgrade fixture and
mandatory `test:historical-upgrade` Turbo target. It cannot run against an
ordinary runtime fixture; provisioning and protected evidence are documented
in [historical activation](../plans/2026-09-30-team-isolation/historical-activation.md).
The seeded archive proof retains original Board/Task bytes. Only its actual
reviewed offline row permit may change ownership/state metadata; archived
content, native references and person ownership remain frozen. Missing or
copied permits and caller-written generated state must refuse before the full
upgrade application is accepted.

## CI with isolated databases

CI runs the package suites as seven legs of the `test-legs` job, each on its
own runner with its own protected Postgres fixture, and the required `Test`
check passes only when every leg did. `CI_TEST_GROUP` selects a leg and
`CI_TEST_SHARD` (`i/n`) splits it: the API suite in three shards, the worker's
unit suite, its database suite in two shards, and every other package. A leg
reads the scoped Turbo test graph (including affected-package scope), stops at
once when the scope left it nothing, builds only the closure its own tests
need, then runs them: the API and worker suites through their own package
scripts with Node's `--test-shard` inserted after `node --test` (a script of
any other shape fails the leg rather than running unsplit), everything else
through Turbo `--only`. The split replaced one runner that held every suite
and took 25-31 minutes. Tests stay uncached. No build runs while tests import
its output.

CI runner children use a bounded process deadline (30 minutes by default,
`CI_TEST_TIMEOUT_MS` for an explicit local diagnostic bound). Expiry terminates
the owned POSIX process group or Windows process tree and fails the group;
it never forces a successful exit or discards a failed suite. Direct Node
script legs use TAP so original assertion diagnostics remain visible even if
a failed fixture leaves an open server. Harness startup must close resources
created before a rejection, including mock/proxy servers before the real
pipeline could return its teardown handle.

The complete worker unit leg uses `CI_TEST_GROUP=worker-unit node scripts/ci-tests.mjs`
with independent protected `worker` and `uoa` fixtures selected by
`NESSIE_TEST_FIXTURE_FILE` and `NESSIE_TEST_UOA_FIXTURE_FILE`. The runner builds
with the serving projection first, then runs the unchanged full
`test/*.test.ts` and `src/**/*.test.ts` discovery serially. The offline Node
test parent may receive its own migrator for included database setup; application,
provider and tool children must use the serving projection.
Some files in this unit glob create real rows (for example, the to-do tool
tests), so an unset URL silently skips them. The suite's row-backed checks do
not prove native RLS, closed-catalogue, or original-source isolation; those
claims require the protected `worker-db` leg and its dedicated native cohorts.
The worker `test:original-authority-unit` cohort includes the workflow-failure
and budget-alert dispatch fixtures: a real scoped user job admission and worker
claim are paired with a fixed queue-source payload and declared local-recipient
control responses. Budget-alert tests resolve the directory and preferences
through the original local authority relay. Their Prisma/control transport is
simulated, so the cohort does not prove native queue lineage, recipient capture
or RLS.

The same runner works on Windows, macOS and Linux. After the Turbo build,
trusted package scripts run in their package directory through the host's
shell, with package and workspace binaries on `PATH`. It does not require
POSIX `sh` on Windows or spawn a `pnpm.cmd` shim as an executable. The launcher
regression check starts a real child in a path containing spaces and verifies
argument quoting and nonzero exit propagation.

On a branch, `scripts/ci-scope.mjs` checks the changed paths before installing
dependencies. API legs run for `api/`, `worker/` (an API dependency), and shared
`packages/`. Worker legs run for `worker/`, `executor/`, `api/prisma/`, and shared
packages. The other-packages leg runs for its own source trees and Prisma schema
changes. Every leg still reports a successful explicit skip when it has no
relevant inputs, so the required `Test` check remains present. Root-level
workflow and build inputs force all legs. Main still runs the full suite for
the production verification gate.

`node scripts/provision-protected-test-fixture.mjs --ci-service --group=<group>`
owns CI database creation. Its service administrator is used only in that
offline step. It creates a random `nessie_team_isolation_db_ci_*` database,
an independent migrator and five separately authenticated restricted serving
logins, a private signer, original audience/key ID and role prefix. It replays
only committed HEAD migration bytes in lexical order, records their exact
checksums, installs the fixed deployment/authentication mode, and validates all
five closed catalogues before publishing a fixture. Pending SQL never enters
this baseline. The private fixture and signer files are mode 0600 outside the
checkout; `GITHUB_ENV` receives only the fixture file path. Provisioning errors
report a fixed stage and sanitized SQL state, never connection strings or SQL
error details.

The API's first CI shard additionally runs five mandatory pristine bootstrap
profiles through `scripts/ci-pristine-bootstrap.mjs`. Owner, sequence, origin,
BOOT and authentication-mode proofs each receive a new committed lexical
fixture, explicitly provisioned with `--local-identity`, all five restricted
logins and their own signer/audience. No occupied general API fixture can
substitute. The runner verifies the live catalogues and distinct fixture
identities before the corresponding uncached Turbo task; administrator and
alternate fixture material never enters the test child. Any refusal or failed
profile fails `Test`; profiles are neither sharded nor skipped. Their package
scripts and native source checks are prerequisites to running this CI step.
Each bootstrap task builds the API's full workspace dependency closure with
`^build`, including MCP management and team administration imported by the authentication/presenter
modules; an existing local `dist` cannot substitute for that build dependency.

Private files on Windows must pass a native current-SID owner/ACL check. The
provisioner removes inherited directory access and installs only the current
user's inheritable access, then creates each file exclusively and verifies its
current-SID owner and ACL while empty, before writing keys or credentials.
Exposed parents and existing files refuse. Missing native
tooling or any other allowed SID refuses; a POSIX-mode exception cannot attest
Windows privacy. The native ACL tool receives only system paths and its one
file target, with no database, fixture, signer or provider material.

The Upgrade Path group restores the committed compressed baseline and seeds
the historical installation orphan offline, then checks the original applied
checksums, replays the missing committed lexical suffix and proves detachment.
Its runtime proof uses the same five restricted catalogue checks and an
unadmitted content denial; the old global Prisma-count smoke is superseded.
Fresh-client application-query upgrade validation requires a genuine original
admitted source and remains a separate follow-up until that fixture is installed;
schema validation and catalogue checks cannot substitute for that cohort.
Mock-LLM and multi-instance smoke receive their own fresh protected fixtures;
the advisory chaos run receives another independent fixture. Their command
wrapper strips migration/service-administrator/PG credentials before launching
serving processes or tools. Legacy tests that require unscoped writes fail
under these grants and must acquire a genuine fixture/source; superuser serving
and selective exclusion are never remedies.

Without `CI_TEST_GROUP`, `node scripts/ci-tests.mjs` requires four independent
protected fixture files: `NESSIE_TEST_FIXTURE_FILE` and
`NESSIE_TEST_UOA_FIXTURE_FILE` for API/other packages, and
`NESSIE_WORKER_TEST_FIXTURE_FILE` and `NESSIE_WORKER_TEST_UOA_FIXTURE_FILE` for
worker. Every database, role prefix, signer and audience must be distinct and
all five live serving catalogues must pass. Builds finish under the serving
projection before uncached tests start. Worker overlaps API/other on its exclusive
pair; API finishes before other packages use their shared pair. Files and
other-package tasks run serially, so installation-mode setup cannot race.
Every group finishes even if another fails, and any failure fails the run.

Each CI leg likewise provisions a local `api`, `worker` or `other` fixture and
an independent `uoa` fixture. `scripts/test-fixture-profile.mjs` follows only the
file's structural relative-import dependencies to the original confidential
UOA fixture modules. Before loading a test file, its offline Node parent
selects the corresponding complete fixture and installs that fixture's declared
mode. This creates no session, principal, Team claim or ambient authority:
each content operation still requires its genuine original source admission.
Alternate private fixture paths and the offline preload are stripped from
serving/build children. Dedicated native worker transaction proofs run in the
first worker database leg before ordinary writers; their failure fails `Test`.

Locally, use an already owned protected parent's offline migrator and role
prefix to provision `api`, `worker` and two separate `uoa` fixtures without
`--ci-service`. Export the four private paths and run the same script, optionally
with Turbo filters. For one `CI_TEST_GROUP` leg, export only its local and UOA
pair under `NESSIE_TEST_FIXTURE_FILE` and `NESSIE_TEST_UOA_FIXTURE_FILE`.
Do not use a shared administrator or export only a content URL. Ordinary
`pnpm test` retains the worker-before-API graph; `--only` is valid only after
this runner has built the complete dependency closure.

Local hosted-mode suites also need the deterministic test encryption ring and
active version from the `test-legs.env` block in `.github/workflows/ci.yml`.
Export those two fixture values for the run alongside the private fixture paths;
without them the dedicated-key startup check fails before those assertions.

Team-isolation suites use `DATABASE_URL` for the restricted content login and
`MIGRATION_DATABASE_URL` only for offline fixture DDL/seeding. Export the separate
`AUTH_CONTROL_DATABASE_URL`, `POLICY_CONTROL_DATABASE_URL`,
`DISPATCH_CONTROL_DATABASE_URL` and `DESCRIPTOR_CONTROL_DATABASE_URL`, plus
`NESSIE_SCOPE_AUDIENCE`, `NESSIE_SCOPE_SIGNING_KEY_ID` and
`NESSIE_SCOPE_SIGNING_KEY_FILE`, for their fixed broker/proof paths. These names
are declared on the uncached Turbo test tasks; absence must fail the isolation
suite rather than produce skipped database coverage. Signer keys and generated
fixture credentials live in private files outside the checkout and are removed
with the disposable fixture. Never print them or pass migration credentials to
a serving process or tool child. `NESSIE_TEST_DATABASE_ROLE_PREFIX` identifies
dedicated disposable login roles; tests must not rotate/drop another task's
cluster-wide login or migrate the shared development database.

API content and worker smoke harnesses reuse
`api/test/original-session-content-fixture.ts`: a real confidential exchange
creates the fixed original SID, and every operation renews that same session.
These UOA content cohorts require a fresh fixture installed in UOA mode; the
provisioner's `uoa`, `smoke`, `multi` and `chaos` profiles provide it. A local-identity
fixture cannot authorize external sessions at the notification protocol boundary.
Files with several cases use `original-content-suite-fixture.ts` to own one
issuer and one settings relay for the file's lifetime, with teardown after all
cases. It installs no ambient Team authority; every operation still enters its
explicit original session callback.
Its assertion clients never choose an identity or Team from a query selector.
Tests involving several people issue each session through that same fixture
and explicitly select the original issued object for each acting person's
operation; copied or foreign session objects refuse. Role and settings
responses belong to that person's issuer identity, with no local profile or
membership mirrors.
Only issuer transport is controlled; serving content clients retain their
restricted roles. Workflow runs start through the real manual-start producer
under their original starter's issued session, including their source snapshot
and queue handoff. Retry tests use a different issued person to verify that the
stored starter survives. Lifecycle tests pass that original actor into dispatch
and close all owned handles; the isolated parent disposes their product rows
with its database.
Smoke teardown closes its subscriptions, worker, providers and connections.
Its isolated offline parent disposes the database after the serving children
exit; a serving session never erases queue receipts or source lineage during
teardown. Cleanup cannot replace the scenario's failure with a refused queue
delete. The single-instance harness reports code stack frames without SQL or
credential parameters when a scenario fails.
Its agent holds the actual channel binding, and each run records the original
issued person; inference and tools must pass the canonical execution-parent
checks before any provider request.
Model replacement card tests use the same issued sessions for the owner and
colleague. Their credentials are linked and rotated through the real original
mint journal and an in-memory external vault, with the actual pointer and epoch;
direct credential inserts cannot supply that proof. Revocation changes the original issuer's membership response before
the press, and checks that no announcement or card resolution occurs; a local
membership mirror cannot authorize either person. Route injection establishes
controller and database behavior, not a separate authenticated HTTP-server proof.
Drain and thread replay fixtures share a real original subscriber and real
scoped conversation/run records. Drain waits for each hub registration and
hydration to finish before shutting down; a socket-open or SSE preamble alone
does not establish registration. Failure teardown closes owned sockets and
streams before the server and database handles.

The local database claim fixture follows the runtime's two phases: AUTH first
projects the same original source, then DISPATCH freshly confirms that exact
receipt before exposing a bounded content scope. An expired admission window
can renew while its original claim and source remain live; its old scope must
still fail. Capping the pre-confirmation resolver at an earlier admission would
incorrectly stop legitimate long provider continuations.

Confidential UOA sign-in follows the same lifetime distinction: product
bootstrap renews a short admission through the original verified exchange and
rechecks its exact native SID. The initial issued record's 30-second admission
does not bound the still-live exchange. The native code-login suite holds a
settings response beyond that first window, then checks the returned SID and
Team; the existing SID-retirement case must still refuse during that await.

The DeepWater nullable-update regression retains its native SQL updates under
the same original issued person and Team, with actual channel, thread, and
research-run parents. It keeps both running and terminal nullable-parameter
assertions and leaves the disposable fixture's authority journals intact.

## Browser usability evaluations

Browser UI suites run locally on request, outside the GitHub Actions pipeline.
The `Browser Suites` workflow was retired on 2026-09-24. Older plans and
verification records describing that workflow are historical, not instructions
to dispatch it. The main CI workflow retains builds, lint, type checks,
package tests and non-browser integration smoke checks.

Use the existing `pnpm --filter @nessie/admin test:e2e:<suite>` scripts; their
individual guides describe database and fixture flags. For example,
`test:e2e:browser-cloud` uses the managed API, admin, Postgres and Chromium
lifecycle with a deterministic mediated-provider fixture. Screenshots remain
local artifacts. UI changes still receive targeted headless visual verification.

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

API package tests also cap file concurrency at four. Each isolated file can
own content, offline fixture and fixed-control connections; unbounded file
forking exhausts the shared PostgreSQL connection budget before another
section can validate its restricted logins. Separate machine builds may run
in parallel, while agents coordinate database-backed windows on the resource
board.

- `node --test` forks **one child process per test file** (~77 MB each), and Turbo runs up to 10 package tasks at once, so a whole-repo `pnpm test` over 295 test files can hold ~100 concurrent node processes — several GB, enough to push a developer machine into swap. Pure unit suites should therefore set `--experimental-test-isolation=none` (Node 22.8+, so it is safe on CI's Node 22) to run every file in a single process, as `@nessie/admin` does. Only use it where files share no process-level state — suites that touch Postgres or mutate module state need the default `process` isolation; cap those with `--test-concurrency` instead. `@nessie/worker`'s unit suite is the example: its 92 files mutate module state, so `test:unit` runs with `--test-concurrency=4` — unbounded it forks all of them at once (~110 MB of tsx-loaded import graph per child, several GB at peak) and under machine load the OS kills a child, which surfaces as a bare `'test failed'` with no assertion output.
- A test file reported as failed with only `'test failed'` and no assertion output is node's message for a **child process that exited non-zero or was killed by a signal** — commonly the OS reclaiming memory, not a real test failure. Re-run with `--test-reporter=tap`, which prints that child's `exitCode`/`signal`.
- **CI's Turbo compile steps run at `TURBO_CONCURRENCY=4`, like the test job.** Every `tsc` that loads the generated Prisma client holds ~2.2 GB at peak, and a change that invalidates most of the Turbo cache (a schema, lockfile or `@nessie/schemas` change) starts a wave of them together. At Turbo's default of 10 that exceeds the runner's memory: the kernel kills one `tsc` (`Killed` in the log), pnpm prints a bare `Command failed.` for the rest, and the step reports only "The operation was canceled" with no TypeScript error. The same limit applies to the Type Check, Build and smoke-suite build steps. The API compiler itself has the package-specific 5 GiB heap allowance documented in [build and release](build-and-release.md#lint-gates-and-generation-ordering); keep it on both compilation and typechecking.

## The shared database

**Protected test files run serially within an owning database pair.** Worker and
API may overlap only on independent fixtures. API and other packages share a
pair in the local all-groups runner and run sequentially; each CI matrix leg
owns its own pair. Real worker claims and pollers still require case-owned
rows: a suite must never depend on the database being empty or delete another
suite's data. Running worker and API directly against one database is invalid.
Under any of them:

Runtime DeepWater PostgreSQL fixtures use one genuine original UOA content issuer per Node test file. Create case-owned product parents through that issued Team session, run each tested service entry under its fixed authority, and bind assertion SQL to the same session. Native lock tests use `createScopedPgPool` and `withScopedPgTransaction(requireAdmittedTeamScope())`, exposing only the scoped query client; raw serving connections cannot carry the signed transaction scope. The protected disposable fixture parent owns final cleanup; serving teardown must not delete source journals or identity authority rows. Lock tests may hold a connection only inside a scoped fixture callback and must close it before the suite ends.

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

**A cast Prisma fake is unityped, so a query it does not model fails as a runtime `TypeError` — extend the fake in the change that extends the query.** `as unknown as PrismaClient` silences the compiler, so a delegate or a nested relation the fake omits is `undefined` at call time, not a type error. Both shapes have shipped red to `main`: project avatars became a published attachment reference and `prisma.project.count` took five attachment-ACL tests down with `reading 'count'`; and `team.findMany`/`findFirst` returned flat rows while production read `team.project.organization.name` and `…organization.members[0].role`, which login wrapped as a 401 `EXTERNAL_AUTH_FAILED` so the shape mismatch never named itself. The rule follows the disclosure-sink one: the obligation sits on the *query*. Adding a counted reference, a `select`ed relation, or a new delegate means teaching the fake in the same commit — and a fake that honours `select` must honour the `where` beside it, or it widens the result set while it is at it. Prefer asserting the new case too (`api/test/attachment-unlinked-access.test.ts` had no project-avatar case at all).

**A fake that stands in for the database also stands in for its clock, and that clock holds still.** The `rate_limit_buckets` statements floor a request's window from `NOW()` inside the statement, so a fake `$queryRaw` that answers `NOW()` with `Date.now()` lets the requests of one test straddle a window boundary: `api/test/global-rate-limit-hook.test.ts` failed `200 !== 429` in CI at 08:35:00.016Z, when its third request opened a fresh window with a count of one. Pin the fake's clock for the life of the test — a field the fake reads, or `t.mock.timers.enable({ apis: ['Date'], now })` in a suite whose tests also move it — at the worst instant a fixed window has, 1 ms before it rolls, and assert the exact `Retry-After` that instant gives (one second) rather than a bound.

## The two-instance harness

**A defect that only appears when two copies of a service share one database is invisible to every suite above, so there is a stack that runs two of each.** `pnpm dev:multi` brings up [`infrastructure/compose/docker-compose.multi.yml`](../../infrastructure/compose/docker-compose.multi.yml) — an override on the local compose file that adds MinIO, two API replicas, two worker replicas and a Caddy proxy round-robining the API on one published port (`5460` by default; `5454`/`5455` stay reserved for `pnpm dev`). The headless equivalent is `pnpm --filter @nessie/worker test:smoke:multi`, which starts two API processes, two worker processes and an in-process round-robin proxy, then drives the mock-LLM smoke scenario through that proxy so consecutive requests land on different instances and asserts what the single-instance smoke asserts. It needs a **dedicated, freshly migrated database** — the offline parent installs UOA mode, and a genuine confidential exchange establishes the original owner session before replicas start — plus `api/dist` and `worker/dist`. Adding `--chaos` sends `SIGTERM` to the worker executing a run and to the API serving an open thread stream, then checks for duplicate agent messages, runs left unfinished without a live queue lease, a crash checkpoint left behind for the successor, and what a resumed SSE stream receives. The suite checks all four properties. The SSE one read as a permanent failure for a long time because it demanded every `thread_stream_events` row above the client's `Last-Event-ID` come back, which the hub deliberately never does for the five live-only event types ([horizontal-scaling](horizontal-scaling/overview.md) invariant 9); it now asserts the promise that is actually made — every durable row replays, and each live-only row the resume skipped is readable through its own REST route — so a real loss still fails it. They remain a regression net for Phases 1-3 of [the horizontal-scaling plan](../plans/2026-09-05-horizontal-scaling-statelessness/overview.md) rather than a green light. CI's `multi-instance-smoke` job gates on the plain run and reports the chaos run advisory-only, because kill timing on a shared runner is not worth blocking every PR on.

## Mock-LLM harness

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

The focused channel lookup unit proof runs through Turbo with
`pnpm exec turbo run test:channel-tools-unit --filter=@nessie/worker --concurrency=1`
and `DATABASE_URL` exported. It covers duplicate channel names and scoped slug
queries under the original Team admission and worker-claim guards; only the
declared control transport is simulated, and the fixture refuses undeclared
control operations. The task builds workspace dependencies and runs only
`src/run/channel-tools.test.ts` and its in-root test-support fixture.

The focused document-stream disclosure unit proof runs through Turbo with
`pnpm exec turbo run test:document-stream-unit --filter=@nessie/worker --concurrency=1`
and `DATABASE_URL` exported. It covers disclosure monotonicity, restricted
document edits, and the transaction-shaped snapshot persistence fake. It does
not prove database transaction or RLS behavior.

The native TaskSet state-machine cohort runs through Turbo with
`pnpm exec turbo run test:task-sets-native --filter=@nessie/worker --concurrency=1`
inside the protected fixture wrapper with all five serving-role URLs and its
signer exported. Its confidential UOA issuer creates the actual original
session; fixtures retain stable subject references and product content without
seeding a local identity or membership mirror. One issuer/relay serves each
test suite; each case creates separately owned original queue work under that
issuer, so revocation or queued content cannot affect another case.
Entire state-machine entries
keep that original selected-Team authority. Concurrent callback transactions
use the restricted four-connection pool; restart discards that pool and retains
the committed rows and original session. Cross-Team source material remains
refused even when the same person belongs to both Teams. These native service
and persistence checks are separate from worker queue-dispatch smoke proof.
Native helpers live in `worker/test/helpers`, outside the worker production
source root. The worker production compiler omits source test and
test-support files; those support modules are imported only by tests. Normal
typecheck and test tasks still compile and execute them.

Run-completion reply placement and tool-approval persistence use
`pnpm exec turbo run test:run-transactions-native --filter=@nessie/worker --concurrency=1`
with a fresh protected worker fixture and the complete private test environment.
The cases create their queue source under one original UOA issuer, consume the
real worker claim, and execute the actual restricted Prisma callback
transaction. They retain the six reply-placement assertions and both approval
privacy/frozen-resume assertions moved out of transaction fakes. These cases
are native transaction proof; the pure reply-root precedence matrix remains in
the ordinary worker unit task. Build dependencies run with their declared
serving-only task environment; only the native test task receives the private
migrator URL for fixture setup.
The local complete test runner and the first worker database CI shard invoke
this task as a required prerequisite after the serving-only build closure and
before other worker writers. Later database shards do not repeat it.

The focused worker original-authority unit cohort runs through Turbo with
`pnpm exec turbo run test:original-authority-unit --filter=@nessie/worker --concurrency=1`
and the protected wrapper's complete serving environment; do not pass
`MIGRATION_DATABASE_URL` into the Turbo build closure. It covers tool authorization, Personal Assistant
presence with an original current-team roster, inference metering and local
provider refusal under one original claim, team-scoped builtin and executor
registry selection, PA agent-conversation, provisioning and schedule tools,
scheduled trigger-origin queue fixtures, knowledge reads, writes, composition,
message history, ticket project writes and subtask replay,
DeepCRM and executor toolsets, external conversations, push dispatch and
subscription-lane fakes with explicit original-team admissions and worker
claims. Scheduled-origin unit fixtures separately refuse at the actual
issuer-refresh and live UOA Team-membership boundaries before queue admission;
their Prisma transport does not simulate organization membership or claim a
durable health write. The simulated control transport answers only the
operations each test declares and rejects undeclared ones.
Original MCP source reads use fixed queue, run, task, agent, channel and project
records through a test-local Prisma transport; each selector is checked against
the current admitted worker claim. This exercises the runtime parent reader,
but does not prove PostgreSQL RLS, catalogue guards or durable queue lineage;
the protected database suites own those checks.
Push-dispatch tests use the runtime's separately-authorized preference and
recipient reader. Their fixed authority transport records the exact recipient
IDs admitted by the original source, while claimed roster, disclosure,
recipient-selection and channel-visibility checks still run.
Push dispatch delivery and visibility cases are split across two focused
files so each remains under the repository's 500-line source limit. The focused
task also runs the preference, addressed-recipient, preview, retry and Web Push
delivery cases under the same original push source/claim fixture. Run the task with
`pnpm exec turbo run test:push-dispatch-unit --filter=@nessie/worker --concurrency=1`
and `DATABASE_URL` exported. The unit transport keeps the actual notification
recipient producer and content recheck active while declaring only fixed
recipient control responses and unread-count SQL results; it does not prove
native PostgreSQL recipient/RLS behavior.


## Query-log performance measurements

Prisma query results can resolve before their `$on('query')` events arrive.
A test comparing SQL counts must drain those events before snapshotting or
resetting its counter. Issue a fixed marker query and await its matching log
event, excluding only that marker from the count. This retains actual relation
queries and avoids timing sleeps or per-row performance regressions hidden by
counting only client operations. The Clients alert pagination test demonstrates
this measurement boundary.

The focused `test:task-sets-native` registration also retains the actual mock-HTTP processor and both mailbox delivery/drain cases. Their complete service entries use each original issued person, including Bob and Carol in the busy-receiver sequence; issuer transport is controlled and local identity/profile mirrors are absent. Only the controlled issuer and mock inference endpoint may receive processor HTTP. These are registered native tests, not a claim of a completed runtime proof.

Knowledge spreadsheet database cases use one confidential issuer and personal-settings relay per process, with a distinct original person and Team for each case. Explicitly registered spreadsheet service entries renew only that same issued session; assertion clients remain bound to it. Workbook bytes may use the existing in-memory transport, but attachments, page versions, journals, and the agent-run parents remain native rows. The protected parent retains the durable rows until disposal rather than deleting SSO identities or authority journals during serving teardown.
