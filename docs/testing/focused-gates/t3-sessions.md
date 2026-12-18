# T3 session verification gates

Root's observed compiler, migration and focused test results, with their exact
limits, are recorded in [combined qualification](../t3-integration-qualification.md).

`test:t3-session-lifecycle` on `@nessie/executor` runs the actual original
legacy-shell plans, process-loss transactions, recovery failures and whole
shutdown preparation. Export `DATABASE_URL` and an external
`T3_RUNTIME_FIXTURE_ROOT`; run through Turbo with concurrency one after the
current public build. The complete `test:t3-session-runtime` and engine gates
remain the wider regressions. Synthetic fixture owners supply no production
lifecycle permission; see [the lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md).

Shutdown admission extends those gates with the generated original-codec/native
selector fixture, exact existing physical slots, source withdrawal/expiry and the
finite original writer. The public broker gate checks the actual fetch boundary
and captured child port; the private environment-authority gate includes shutdown
crypto and real-PostgreSQL graph uniqueness, immutable receipt/payload/selection
time, deadline and target policy cases. Generate Prisma and apply additive `11008`
to the isolated database before that batch. These remain component checks;
signed installed lifecycle and production provider flows require their real hosts.

The lifecycle gate includes the actual original recovery-input SELECTs and
shutdown plans over SQLite. Check that unrelated threads do not change the
digest, raw payload whitespace invalidates a prepared write, row ordering is
preserved, and row/byte limits refuse. On Windows, locked `windows-common`
tests filtered to `execution_recovery_inputs` and service tests filtered to
`destination::read` exercise the same generated query/fixture data, actual held
snapshots, view refusal and SQLite VM expiry. Check native/service manifests
after changing the local request. These unsigned facts grant no lifecycle action.

`test:t3-session-claude-sdk` on `@nessie/t3-session-source` builds the source
package, then exercises the pinned original SDK through a real Node echo
subprocess. It covers encoder capture, ACK ordering, token bounds and joined
cancellation; it does not run Claude or prove native/provider authority. See
[the capture boundary](../../../executor/docs/claude-sdk-capture.md).
The runtime gate also checks the shared original Claude queue and controls,
actual SDK descriptor handoff, denied callback/MCP hosts and parent-scope
retirement for both factories; see [runner composition](../../../executor/docs/claude-original-runner.md).
Selected Claude construction adds actual application/derived privacy canaries,
explicit-image/home and cross-instance refusal, shared assembly and packaged
JSON provenance checks; see [the host contract](../../../executor/docs/claude-selected-host.md).

API and worker dependency declaration boundaries use `turbo run
test:build-declarations --filter=@nessie/api --concurrency=1`, with the isolated
`DATABASE_URL` exported. The shared map covers every exported workspace subpath;
implementation source must not replace a missing built declaration.

The independent `test:t3-session-declarations` gate on
`@nessie/t3-session-source` prepares pinned dependencies and checks the ordinary
composite consumer without building the full engine. The engine gate separately
checks that same declaration boundary in the complete package; see
[portable declarations](../../../executor/docs/session-contract-declarations.md).

Catalog WebMCP shares `test:site-agents` and the local-only `test:ui:site-agents`
gate. Its registered-dispatch fixtures, original-catalog coverage and hosted/native
journey follow [catalog page tools](../t3-catalog-webmcp.md).

Human execution-key enrollment uses the existing `test:session-catalog` admin
unit gate and local-only `test:ui:execution-issuer` and `test:e2e:execution-issuer`
journeys. Contracts, serial qualification commands, private automation fences
and pending manual/native evidence are in [execution-key enrollment](../t3-execution-issuer-ui.md).

Cancellation across authenticated mutation renewal is additionally covered by
`pnpm exec turbo run test --filter=@nessie/client-core --concurrency=1` with the
same isolated `DATABASE_URL`; the new cases remain unrun.

The private Turbo registry includes the public catalog, control, workspace,
physical-source, client and interactive focused gates, plus the shared coding
session MCP gate. Browser/UI suites remain local-only and are not added to CI.
Long-capture qualification must cover the hard 60-second authority scope, new
canonical scopes for recovery, five-minute native consent expiry and revoke
races. Physical idle renewal extends neither authority deadline.

Shared session detail: [native recovery, original host composition and remaining qualification](../session-detail.md).
Its [source connection contract](../session-detail-connection.md) adds source/mount/scope binding and canonical browser HTTP producer fixtures to the same gate.
The focused `@nessie/admin#test:session-detail` gate uses Turbo dependency builds;
the headless `@nessie/admin test:e2e:session-detail` journey is local-only. Both
are authored but unrun in the detail worker's SOURCE/TINY checkpoint.
Environment directory/admission has the authored `test:t3-environment-authority`
gate on `@nessie/executor-manage` and `@nessie/api`. Export an isolated migrated
`DATABASE_URL`, `TZ=UTC`, `TURBO_CONCURRENCY=1`, then run `pnpm exec turbo run
test:t3-environment-authority --filter=@nessie/executor-manage --filter=@nessie/api
--concurrency=1`. Test processes cap their heap at 512 MiB; prerequisite builds
remain declared and require the allocated serial resource window. This source
tranche has not run the gate. See [environment admission](../../plans/2026-11-07-t3-coding-sessions/environment-admission.md)
for exact routes, fixtures, credential crypto/storage fixtures, unbound source-grant/broker prerequisites and the
pending UI/WebMCP/internal/external MCP journey.
The same gate now includes `t3-environment-read-projection.test.ts`: original
history/stream codec fixtures, cross-thread and remote-environment refusal, and
unchanged source cursor/count semantics. These tests are authored, not executed.

The broker gate `@nessie/executor-manage#test:t3-session-broker` also includes
`t3-tool-gateway.test.ts`: original multi-target extraction before routing,
opaque ID preservation, descriptor/routing substitution refusal, UTF-8 result
bounds and production gateway refusal/cancellation before service access. These
negative and codec fixtures prove no positive UOA/native grant. Actor admission,
operation-bound catalog leases, live executor dispatch and internal/external MCP
journeys must be qualified together after parent integration. All remain unrun
under SOURCE/TINY.
## Gateway wire

The admin `test:coding-session-mcp` gate includes
`t3-finite-read-transport.test.ts`. It exercises the authenticated ApiClient
envelope, exact encoded input, cancellation before dispatch, account/team and
route retirement, late response suppression, and bounded shared result decoding.
These five fixtures are authored and unrun. The transport is
`createT3FiniteReadTransport(api, executorId, context?)` in
`admin/src/facades/executors/t3-session/finite-read.ts`; `read(body, { signal })`
requires the caller's route/source lifetime and captures the selected-team
context when constructed. It stores no credentials or grants and does not
register page tools. The canonical human endpoint and current page readiness
must be integrated before a mounted WebMCP journey can be qualified.

`@nessie/api` declares `test:t3-session-wire`, covering the actual mounted Fastify
HTTP/RPC registrations and the compiled `@nessie/t3-session-gateway` package
with original Effect codecs/framing and synthetic broker
fixtures, plus real production-ingress rejection before service access. The application
registration now mounts the actual credential/broker composition. The [gateway record](../../plans/2026-11-07-t3-coding-sessions/gateway.md)
lists its production binding dependencies and unclaimed acceptance.
The root Maxis lane passed all 23 cases after integration; broker bindings remain
synthetic transport fixtures. Installed/native and production acceptance remain
separate in [combined qualification](../t3-integration-qualification.md).

The integrated root registry supplies `@nessie/api#test:t3-session-wire` with
`dependsOn: ["^build"]`, `env: ["DATABASE_URL", "TZ"]` and `cache: false`.
The private lock includes the API protocol/source/Effect dependencies and the
browser client hash dependency from the public lock. These source registrations
passed frozen installation and the combined compiler checks in root's Maxis lane.

After the serial Maxis lane is granted and the owning prerequisites are built,
export the allocated `DATABASE_URL` and run:

```powershell
$env:NODE_OPTIONS = '--max-old-space-size=512'
pnpm exec turbo run test:t3-session-wire --filter=@nessie/api --concurrency=1
```

Use `--only` only after the exact prerequisite builds passed in the same owning
checkout. Compilers retain their separate 5 GiB limit; do not inherit the test
heap for compilation. This gate has no PostgreSQL queries or native builds.

Successful RPC fixtures use real loopback TCP WebSockets, including the original
Effect client. Fastify's `injectWS` request stub lacks the abort/disconnect
events used during production admission. Ordinary injected HTTP cases retain
their pre-upgrade rejection checks; the production route keeps its event fences.

## Session files (T14)

Source-only checkpoint: the gates below are authored, not executed. Their
synthetic admission fixtures do not establish original-human or native resource
authority. The production signed broker remains unbound. See [the file contract](../../plans/2026-11-07-t3-coding-sessions/files.md).

After an explicit serial heavy window, use lifecycle-disabled frozen dependencies
in the owned worktree, export `DATABASE_URL` and `TURBO_CONCURRENCY=1`, and run:

```text
pnpm exec turbo run test:t3-session-files --filter=@nessie/executor --concurrency=1
pnpm exec turbo run test:t3-session-files --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1
```

The public-only equivalent is `pnpm exec turbo run test:t3-session-files
--root-turbo-json=scripts/turbo.public.json --concurrency=1` from `executor/`.
Normal engine and executor build prerequisites must succeed first; no sibling
outputs are accepted. Compiler heaps stay at 5 GiB, test heaps at 512 MiB, with
at least 12 GiB free before a Maxis heavy start. These fixtures use no PostgreSQL
and never access protected UOA/DB services. Private checks cover original codec
validation, opaque handles and the real production route's unbound refusal.

Run the normal engine source/type/consumer gate after the added patch family.
No browser/native journey is claimed until the signed broker and UI are joined;
then exercise upload, queue edit, question attachment, generated file/image,
Range, cancel/retry, cross-source denial, expiry/revocation and native export.

## Runtime composition

Runtime composition and single-writer state: [handoff and open prerequisites](../../plans/2026-11-07-t3-coding-sessions/runtime-composition.md).
`test:t3-session-runtime` on `@nessie/executor` depends on its real build and
checks checkout-state refusal. The normal `test:t3-session-engine` gate includes
real SQLite lock contention/process-loss/reopen fixtures and required-runtime
port checks. These additions are authored, not yet run; positive native/provider
startup and shutdown require their separately integrated production owners.

## Broker intake

The authored `test:t3-session-broker` gate covers paired-machine signatures,
offered-attempt correlation, concurrent receipt retries, immutable evidence,
vault-persistence gating, bounded expiry, retained tombstones and capture locks.
Its API leg uses the production daemon registrar and real database rows. The
continuation adds ordered catalog replay/gaps/currentness and 5,101 identities,
real relay credit/erasure constraints, native-list isolation, signed original
lane retries and finite grant signature/forgery fixtures. All continuation cases
are authored and unrun; T05/T08/runtime prerequisites need parent integration.
It is not yet qualified; the [intake checkpoint and missing publication contracts](../../plans/2026-11-07-t3-coding-sessions/broker-intake.md)
record its limits.

After parent integration and a serial heavy window, build the combined graph
and migrate its isolated target; do not prepare separate worker installs. Export `DATABASE_URL` and
`TZ=UTC`; run `pnpm exec turbo run test:t3-session-broker
--filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`.
The test scripts cap Node at 512 MiB; compiler prerequisites retain the existing
5 GiB ceiling. No browser, native, live-provider or source-import job belongs to
this gate. No database means skipped cases, not passing database coverage.
The public lane/signature leg uses the public root task of the same name with
`--root-turbo-json=scripts/turbo.public.json --concurrency=1`; it depends on the
normal public build and grants no native execution proof.

## Retained capture and other source gates
## Retained original-owner boundary

`pnpm exec turbo run test:retained-t3-owner --filter=@nessie/executor-manage
--concurrency=1` retains `^build` prerequisites and a 512 MiB test process.
Export an isolated `DATABASE_URL` and `TZ=UTC`; the new fixtures simulate Prisma
storage and UOA transport while consuming the actual canonical admission
factory. They do not replace database concurrency or live UOA qualification.
The public `test:t3-session-import-source` gate also runs
`test/t3-session-import/original-owner.test.mjs` with its existing builtin
type-erasure prerequisite. Run it through the public Turbo graph with
`T3_SESSION_IMPORT_REFERENCE` set to the verified original source repository.
Both updated gates are authored but unrun pending an explicit serial resource
window. No dependency installation or compiler ran in the source lane.

Manual acceptance remains blocked: an admitted person must open the same exact
retained T3 thread through Dev/computer Sessions, WebMCP and internal/external
MCP, observe the canonical prerequisite result, then exercise only a separately
integrated legitimate positive admission. No positive original-human producer
or reachable broker/tool/UI composition is supplied by this tranche. See the
[evidence and required contract](../../plans/2026-11-07-t3-coding-sessions/retained-owner-admission.md).

## Existing capture and contract gates
Original control adapters: [T12 source boundary and unrun acceptance](../../plans/2026-11-07-t3-coding-sessions/session-control.md).
The public root `test:t3-session-control-source` gate requires
`T3_SESSION_CONTROL_REFERENCE`, no build and a 256 MiB heap. The
`test:t3-session-control` gate depends on the normal public root build, runs at
512 MiB and covers original intake adapters, exact IDs, internal-command refusal,
actual original SQLite receipts/reopen and required schedule binding. Run both
through `scripts/turbo.public.json`, concurrency one, after an explicit serial
resource grant. No PostgreSQL, native build, provider or browser is involved.
These gates are authored and unrun; source registration is not qualification.
Native Codex retained readers have a public `//#test:t3-native-codex` Turbo
gate with the normal executor build prerequisite. It covers native index and
history paging, exact home identities, aliases, completeness and privacy using
synthetic sources; canonical native admission remains unbound. Follow the
[commands and qualification limits](../../../executor/docs/native-codex-retained-source.md#verification).

Retained capture has a build-free `test:t3-session-import-source` gate on
`@nessie/executor` with explicit `T3_SESSION_IMPORT_REFERENCE`, concurrency one
and a 512 MiB process. `test:t3-session-import` depends on the actual executor
build and normal engine dependency graph. It is authored but unrun in T04's
source lane; its compiler prerequisites require an explicit PRIMARY/aux handoff.
See the [T04 boundary and unrun list](../../plans/2026-11-07-t3-coding-sessions/retained-import.md)
and [public commands](../../../executor/docs/retained-t3-capture.md).

T3 session foundation: [original contracts, ledger and storage](../../plans/2026-11-07-t3-coding-sessions/foundation.md).
Export an isolated migrated `DATABASE_URL`, `TZ=UTC`, `TURBO_FORCE=true` and
`TURBO_CONCURRENCY=1`; run `pnpm exec turbo run test:t3-session-contracts
--filter=@nessie/executor-protocol --concurrency=1`, then `pnpm exec turbo run
test:t3-session-foundation --filter=@nessie/schemas --filter=@nessie/api --concurrency=1`.
These machine-only gates exercise original codecs, source identity and PostgreSQL
constraints. They register no UI surface or installed runtime capability.
The source-only cache and resolver gate is `test:t3-session-source` on
`@nessie/t3-session-source`; its network-free Git retry fixtures need no database
or build. The public executor graph is `--root-turbo-json=scripts/turbo.public.json`.
The normal generated package gate is `test:t3-session-engine` on
`@nessie/t3-session-source`, with `build` and its frozen `prepare:engine`
prerequisite. It exercises ordinary package imports, actual consumer Effect/
codec/tag identity, strict Bundler/NodeNext required-port and negative types,
and the original synthetic SQLite migration/history/replay/prune/reopen assertions.
It needs no PostgreSQL or provider. See [the package contract](../../../executor/docs/session-engine-package.md).
The local-only `test:t3-session-engine-browser` task builds the three normal
browser contract entries and imports the self-contained module in headless
Chromium. It rejects engine, Node builtin and Node platform leakage through
shared chunks. It runs no product UI build and stays outside ordinary test/CI.
`test:t3-session-engine-plugins` on the public root accepts the verified capsule,
full committed contract-helper revision and SHA-256 as task arguments; it runs
both actual esbuild plugin orders. On Windows, invoke
`executor/node_modules/.bin/turbo.cmd` directly when forwarding `--` task arguments.

The additive source-root/native-association SQL gate is `test:t3-session-source-mapping`
on `@nessie/api`, with no build prerequisite. First migrate both disposable API
and worker targets from the current revision, export `DATABASE_URL`, `TZ=UTC`
and `T3_SESSION_PSQL` when psql is outside PATH, then run through Turbo with
`--filter=@nessie/api --concurrency=1`. It refuses an unmigrated target. See the
[mapping invariants](../../plans/2026-11-07-t3-coding-sessions/source-mapping.md).
The API's existing `test:build-declarations` gate retains its complete `^build`
prerequisite; the new exact schema/protocol paths do not waive that boundary.

Request privacy has three public executor root tasks: `test:t3-session-request-source`
(combined-manifest verification and pure structural privacy checks),
`test:t3-session-request-prepare` (the owner's pinned fixture preparation and
frozen isolated Effect 4.1.2 install with scripts/workspace hooks disabled), and
`test:t3-session-request-fixtures` (actual-source/codec fixtures, depending on
preparation). `test:t3-session-requests` runs source and fixtures after the same
declared preparation. Export `T3_REQUEST_PRIVACY_SOURCE_REPOSITORY` or a verified
`T3_REQUEST_PRIVACY_SOURCE_ARCHIVE`. The corrected privacy source must include
`verify-combined.mjs` and `structural-adversaries.test.mjs`; registration alone
does not qualify that commit or canonical secret delivery. All are render-free.
`test:session-engine-source` also runs through private Turbo on `@nessie/executor`.
Its 512 MiB producer checks bind the reviewed provider-core projection path,
original source ranges, immutable results, rejected paths and replay. The privacy
fixtures exercise both application and selected adapters after extraction.
The separate committed client URL gate is `test:t3-session-client-connection`
on `@nessie/executor`; export `T3_CLIENT_CONNECTION_SOURCE_REPOSITORY` pointing
at a verified, owned pinned Git object store and `T3_CLIENT_CONNECTION_SOURCE_ARCHIVE`
at its capsule. The separate `test:t3-session-client-http-auth` gate also requires
`T3_CLIENT_CONNECTION_DEPENDENCY_DIRECTORY` pointing at the lifecycle-disabled,
locked Effect 4.1.2 fixture. Its command enables `--experimental-vm-modules`.
Both are machine-only gates with mandatory prerequisites and no silent skip;
see the public [fixture instructions](../../../executor/docs/t3-session-client-connection.md).

Retained privacy correction extends `test:t3-session-import-source` with bounded
thread/request/question classification checks and `test:t3-session-import` with
`privacy-destination.test.mjs`. The latter requires the newly registered engine
privacy manifest, normal executor build and original SQLite state/read/importer
interfaces. Its source-only checkpoint has not run either updated gate. Run the
normal package/strict consumer gate as well; historical package hashes do not
qualify the new `RequestPrivacy` export. See the [handoff](../../plans/2026-11-07-t3-coding-sessions/retained-import.md#privacy-correction-handoff).


Historical unknown-question correction adds `historical-questions.test.mjs` to
`test:t3-session-import`: actual original codec storage, copied message/tool and
attachment/context values, legacy copies, identity conflicts and textual Claude
question IDs. The same gate retains currentness and complete-order regressions.
The source gate adds duplicate-ID and bounded-correlation cases. A later explicit PRIMARY window passed normal build/typecheck, all 15 source
cases and all 32 original-engine cases, zero failures/skips. The initial memory
refusal and launcher error remain preserved; see
[the exact checkpoint and resource evidence](../../reviews/2026-11-08-t04-historical-privacy.md).

The runtime gate's real writer-incarnation fixture requires
`T3_RUNTIME_FIXTURE_ROOT` naming an approved private artifact root outside all
checkouts and durable user state. It checks the actual scoped writer/database,
stable incarnation within one acquisition, successor identity and closed-owner
refusal; it preserves its files. Missing setup fails rather than skips. This
fixture is authored/unrun and joins the coordinator's single integrated engine
qualification, not an independent worker install or native launch.
## Prospective import enrollment and lease fences

The same retained-owner gate includes retained-import-proof.test.ts and
retained-import-fences-postgres.test.ts. Export an isolated DATABASE_URL for the
Turbo run; without it the PostgreSQL fence case skips. The five signature/nonce
fixtures and database case are authored and unrun in the SOURCE/TINY window.
Run the real native issuer/enrollment/import journey after the parent integrates
the physical producer, 09000 migration, UOA step-up surface and held runtime
composition; see [the authority contract](../../plans/2026-11-07-t3-coding-sessions/retained-import-authority.md).
No unrelated native build is authorized by this documentation or test command.

## Actor operation admission and lock composition

The authenticated finite-read doorway adds `api/test/t3-finite-reads.test.ts`
to `@nessie/api test:t3-session-broker`; shared browser boundary fixtures run in
`@nessie/schemas test:t3-session-foundation`. The existing executor-manage broker
gate includes the distinct UI/MCP constructor and catalog offer/replay negative
PostgreSQL fixture. Run the same integrated Turbo graph with migrated isolated
`DATABASE_URL` after serial authorization. These fixtures are authored/unrun;
none supplies positive authority through an injected gateway or grant callback.

The existing `test:t3-environment-authority` gate on `@nessie/executor-manage`
includes authored malformed-reference, consumed-socket parent revocation,
cross-team reference, forged admission, batch bound and all-target scope cases.
UI producer cases reject unadmitted user DTOs, agent/machine delegation and
non-read methods, preserve MCP's separate grant requirement, and check scope
equality after JSONB object-key reordering. These cases are authored and unrun.
Run it through Turbo with isolated migrated `DATABASE_URL`, `TZ=UTC` and
`--concurrency=1` after the parent integrates actor grants, broker prelocks and
operation catalog leases. The combined PostgreSQL qualification must exercise
mixed credential/actor batches against grant changes, family renewal/revocation
and source capture transitions. No fixture or compiler ran in SOURCE/TINY.

Manual qualification uses the real session entry point and WebMCP plus internal
and external MCP: multi-thread titles with separate grants, atomic snapshot
denial for ungranted lineage, offline recovery, expiry and revoke during a pull.
The five finite actor method policies do not advertise a working native effect
issuer or an unbound stream. See [the admission and lock contract](../../plans/2026-11-07-t3-coding-sessions/environment-admission.md).

Finite fragmentation is covered by `test:t3-session-broker` on
`@nessie/executor-manage` and the public `@nessie/executor`, with an isolated
migrated `DATABASE_URL` for spool ordering checks. New fixtures are source-only,
unrun. The parent-integrated manual journey must read a >8 MiB original unpaged
catalog and exercise mid-transfer source/selection revocation, expiry and lost
acknowledgements. See [large finite replies](../../plans/2026-11-07-t3-coding-sessions/broker-intake.md#bounded-large-finite-replies).

Launch reconciliation uses the same executor-manage broker gate. Authored unit
cases distinguish observed receipts from terminal results and pin the shared
actor/input/initiation fingerprint. PostgreSQL storage cases cover erased reply
payloads, surviving delivery/receipt fences, changed correlations and two
concurrent absent snapshots. These fixtures do not fabricate positive admission
or projector authority and are unrun. After Auth3 and Worker21 integration,
exercise actual internal/external MCP first dispatch, repeated original command,
source/tool revocation, expired graph and acknowledged/erased result. Confirm no
second execution or reader reopening and truthful unknown outcomes.

The native intake fixture also covers the distinct `execution.frame` envelope,
rejection of body-supplied serializer/binding fields, forged opaque frame grants
before signing-key access, wrong daemon domains and missing relays. Authored
only: run the broker gate after the frame schema and authority producer land.
The installed verification must inspect exact serializer bytes, expiry, changed
receipt/frame identity and replayed nonce at the native write boundary.

Cold inspection routing uses the same broker gate after additive migration
11003. Storage fixtures cover separate retained/inspection registries, absent
catalog completion, descriptor withdrawal and epoch/capture replacement.
Public pump fixtures cover late ACK after signature freshness, exact fixed
parent retention, substituted ACK fields, replay without extension and joined
cleanup. These are authored/unrun in SOURCE/TINY. Parent qualification must
exercise the actual single writer/SQL graph through inspection, accepted ACK,
original reserve/open and source/custody loss, and verify that cold-only
availability never exposes retained reads or execution without admission.

Native phase/frame transport fixtures are registered in the public executor's
`test:t3-session-broker`: `test/t3-native-execution-transport.test.ts` uses the
actual API/fetch boundary to check daemon signature and original relay selectors,
exact receipt bytes, cross-operation/epoch substitution, parent cancellation,
expired acknowledgements and response bounds. Synthetic envelopes assert only
transport behavior. Run through the existing focused Turbo gate after parent
integration; no native authority or installed execution is established by these
fixtures. The source checkpoint authored these cases without running them.

The same native transport gate includes `execution.secretRead` refusal cases:
strict preparation-only input, original relay/signature, remaining observation
deadline, no HTTP after expiry/graph mismatch, and rejection of reply deadline,
recipient, digest or issuer substitution. The private
`test/t3-native-execution-intake.test.ts` covers unsealed signer refusal before
key access plus wrong machine purpose and missing-relay denial. These fixtures
are authored/unrun at the transport source checkpoint. The protected-child
registration, native no-prompt proof and live producer remain separate required
integration and qualification work; these tests assert no successful read.

## T03C finite session effects

`@nessie/api#test:executor-session-effects` runs the signed custody HTTP fixture
against the public request, secret, host-spawn, answer and Codex driver owners,
plus actual managed start-handler replay. Export a dedicated migrated
`DATABASE_URL`, `TZ=UTC` and the test encryption ring; run through Turbo with
`--concurrency=1`. The task uses `executor/scripts/run-tests.mjs`; Windows
requires this checkout's native ACL helper and its adjacent test Node. Missing
prerequisites must fail, never skip. Fixtures stay under `.artifacts/t03c/` and
use generated identities and isolated homes. No personal provider runs. The Codex transport test registers fixture
cleanup before constructing the driver so a driver or teardown failure still
closes the HTTP server and database connection.

`test:executor-session-fixture --filter=@nessie/api --concurrency=1` checks
failed setup cleanup and the signed HTTP custody routes without launching a
native helper. Use the same dedicated database, timezone and encryption ring.
An initialization refusal must restore the environment and close the fixture's
HTTP server and database client before propagating the error. Otherwise the
test process can retain those resources after reporting a failure and hold a
CI shard until its job deadline. The focused task bounds each test file to two
minutes and includes the route handler's MCP package build prerequisite.

The source-only checkpoint is superseded by the
[transport qualification report](../../reviews/2026-11-08-t03c-effect-transport-qualification.md).
Development ACL checks do not establish protected launch custody: release Job
and ConPTY fixtures also require the admitted signed runtime and compatible
custody service. Retain launch failures when that prerequisite is absent.

## Coding session MCP adapters

Source-only contract and adapter fixtures are described in
[coding-session tools](../../plans/2026-11-07-t3-coding-sessions/mcp-tools.md).
The shared `test:coding-session-mcp` Turbo task declares `dependsOn: ["^build"]`,
`cache: false` and `env: ["DATABASE_URL", "TZ"]` for the five owning-package
scripts. No dependency build may be skipped.

With an allocated serial Maxis lane and `DATABASE_URL` exported, run
`pnpm exec turbo run test:coding-session-mcp --filter=@nessie/executor-manage
--filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/schemas --concurrency=1`.
Use `NODE_OPTIONS=--max-old-space-size=512` for the test phase, including the
admin runner's child process. Build/typecheck prerequisites use
at most 5120 MiB. The public schema fixture joins the existing
`test:t3-session-contracts --filter=@nessie/executor-protocol --concurrency=1`
gate; its build consumes the original source package.

The API focused task includes `test/mcp-endpoint-team-admission.test.ts`, using
the actual `/mcp` registration and gateway over loopback HTTP with selected-team
and scope withdrawal. MCP takes over the raw response lifecycle, so this fixture
uses real TCP sockets, bounded requests and full response consumption rather than
Fastify injection sockets. The worker task includes `src/run/execute/run-t3-tools.test.ts`,
using actual run composition, catalog and executor dispatch with persisted
named-operation/scope policy withdrawal and registry disablement. Neither
substitutes a successful human/source/runtime authority producer. These new
fixtures are authored and unrun. Root's serial lane must also rebuild the worker
(`pnpm --filter @nessie/worker build`) before checking the embedded runtime.
Live acceptance requires the six offered finite reads through external MCP and
an ordinary internal agent run, then grant withdrawal and same-input recovery;
record exact environment/source revisions and actual outputs.

The executor-manage task also includes `test/t3-tool-gateway.test.ts`. Launch
fixtures cover the original command codec/targets, read-only UI exclusion,
deterministic transport identity and unavailable/unknown outcomes without
successful authority mocks. Actual endpoint and worker fixtures add the named
launch tool, independent execute scope, policy/registry/team withdrawal and
same-command retry across distinct tool call IDs. All additions are authored
and unrun. After integration, use the registered external tool and ordinary
main/inline agent path to launch against an enrolled signed native runtime;
inspect the original projected result, IDs and provenance. Exercise loss after
dispatch and closed-reader refusal. The gateway now consumes the integrated
persisted disposition/reconciliation producer before runtime selection; recorded
attempts return without execution. Include the broker's `test:t3-session-broker`
gate for erased-spool and concurrent first-dispatch fences. New serialization
fixtures preserve original terminal errors, unknown observations, exact status
reads and bounded refusal. Actual MCP/main/inline fixtures reject caller retry,
disposition, reader and routing fields and deny attempt access before authority.
These additions are unrun. Positive terminal reconciliation still needs the
live journey; never reopen a cancelled reader or substitute a new command or
correlation to pass it.

Catalog additions in those production endpoint/worker fixtures cover the actual
canonical catalog service, exact method grants, revocation and same-input retry.
`@nessie/schemas#test:coding-session-mcp` adds `t3-catalog-tools.test.ts` for the
shared table, strict queries, original encoded replies/mappings/fences and the
131072-byte UTF-8 envelope refusal. The executor-manage grant fixture checks the
shell grant registration and all four table-to-canonical-key mappings. These
additions are authored and unrun; include positive active/older/archive/family
reads, cursor staleness and oversized-result refusal in the real tool journeys.

The in-memory MCP SDK wire fixture proves registered adapter behavior against
a synthetic gateway. It does not qualify live UOA authority, native custody,
the broker's receipt transaction, retained source continuity or a real provider.
Retained management adds `retained-tools.test.ts` to the public protocol gate,
`test/retained-import-tools.test.ts` to executor-manage,
`test/mcp-retained-import-tools.test.ts` to API, and
`src/run/retained-import-tools.test.ts` to worker. They cover safe projections,
actual eight-tool registration, scope withdrawal, same-ID refusal metadata and
live protected-policy revocation, including the PA. Canonical services are bound
directly; no fixture manufactures positive UOA or native authority. Real
request/status/revoke and post-commit retry through internal/external transports,
plus human review in the existing computer/native surfaces, remain unrun.
`coding-session-actor-grants.test.ts` and
`coding-session-actor-grants-postgres.test.ts` join the executor-manage task.
They cover the protected registry entries, exact method/command and independent
scope policy, unlocked negative snapshots, the shared policy-mutation lock and
reconsumption after revoke. The database fixture uses its own organisation and
agent; it claims no UOA/source authority. Both are authored and unrun. The
combined graph must also run the runtime builtin summary/category/PA-set checks
and team-admin protected policy checks because the lock was moved to runtime
and the existing team-admin export now re-exports it unchanged.
Public policy and both private dispatch fixtures cover `vcs.listRefs`: false/
omitted refresh needs read, only true needs execution and a durable command ID,
the combined method advertises `readOnlyHint: false`, and withdrawal blocks retry.
The API task also covers OAuth scope parsing, each scope's real consent/token
exchange/rotation/revoke, and device intersection without upgrading old requests.
The admin task is render-free and checks all seven consent translations and
independent read/execute summaries. Apply migration `20261108008000` and regenerate
Prisma through the normal prerequisite graph before running the DB fixtures.

The local-only `pnpm --filter @nessie/admin test:e2e:coding-session-consent`
mounts the real existing decision panel and selection hook. Set
`CODING_CONSENT_EVIDENCE_DIR` outside the checkout; it checks desktop/phone,
both permissions initially off, independent selection, and an execute-only
request without a read checkbox. It captures the two changed consent states.
The fixture does not prove an authenticated OAuth/device journey; that manual
flow and matching base/final screenshot evidence remain required. Run
`pnpm lint:translations` in the combined qualification lane too.

All gates and the browser journey are authored and unrun in the MCP worker source
checkpoint. Installed apps are unchanged and require no native build. The new
consent choices need browser verification before this tranche can be qualified.

## Session page WebMCP

The existing admin `test:site-agents` Turbo gate includes the registered-dispatch
session tests. Local-only `test:ui:site-agents` checks same-schema session/team
registration retirement; `test:e2e:session-webmcp` checks the rendered Dev session
page through hosted and optional native WebMCP at desktop/phone sizes. These new
checks are authored, unrun pending the serial qualification lane. Exact commands,
operation coverage, resource bounds and missing prerequisites are recorded in
[session WebMCP](../session-webmcp.md). No native app build is selected.

The render-free `test:site-agents` task also includes
`test/t3-finite-read-site-agent.test.ts`, which exercises the original-codec
consumer through the canonical finite-read facade with controlled HTTP results.
Production source composition now consumes the atomic original-host scope port
and human UI endpoint; the retained finite runtime has no subscriptions and
cannot enable the live-state-gated tools. See
[T3 finite-read WebMCP](../t3-finite-read-webmcp.md) for remaining limits and pending
real browser journey. The tests are authored, unrun in the source-only lane.

The same render-free `test:site-agents` gate includes
`test/retained-import-site-agent.test.ts`. The local-only
`test:e2e:retained-import-webmcp` journey exercises the eight permitted issuer/import
operations through the shared catalog and hosted/native dispatcher. Exact source
composition prerequisites and controlled-versus-live evidence boundaries follow
[retained import WebMCP](../retained-import-webmcp.md). These checks are authored,
unrun; they do not perform UOA approval or a native source-owner ceremony.
### Retained T3 import operation leases

The shared source catalog uses `test:session-catalog` through Turbo for schemas,
executor-manage and admin, with the isolated `DATABASE_URL` exported. Its original
codec/page fixtures include >5000 identities, equal-time rows, family membership,
missing Watch mappings and mixed capture/publication/runtime fences. Run
`test:t3-environment-authority` for HTTP shell/older-settled admission and the
family whole-source requirement. The real local-only
`test:e2e:session-catalog` journey and production limits are documented in
[session source catalog](../session-source-catalog.md). Source-only authoring does
not qualify the UOA/native/source read or these unrun checks.

`pnpm exec turbo run test:retained-t3-owner --filter=@nessie/executor-manage`
covers historical-owner refusal, enrolled native proof consumption, operation
binding negatives and PostgreSQL immutable/revocation fences. Export the isolated
`DATABASE_URL`; absent it, database tests skip and do not qualify the fences.
`pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor` includes
original-request and keyed-spool correlation fixtures. Source-only authoring does
not satisfy either gate. The parent-integrated manual journey must exercise the
existing Computer Sessions review, UOA step-up, protected native consent, capture,
publication and per-caller catalog read, including cancellation and expiry.
## T3 native execution enrollment

The existing `test:t3-environment-authority` Turbo task on
`@nessie/executor-manage` includes exact Ed25519 domain/byte/key fixtures and
Postgres immutability, phase-order and revocation fixtures. Export an isolated
migrated `DATABASE_URL`; migration `20261108010000_t3_execution_authority` and
Prisma generation are prerequisites. Source-only worker checkpoints do not run
this gate. The coordinator qualifies the integrated graph and the protected
owner-dialog/UOA enrollment journey described in
[native execution authority](../../plans/2026-11-07-t3-coding-sessions/native-execution-authority.md).

The same task includes secret-read receipt signature/binding/recipient/deadline
and unsealed-authority fixtures, plus PostgreSQL graph/environment-index race,
expiry, substitution and immutability cases. These require additive migration
`20261108011005_t3_execution_secret_reads` and regenerated Prisma. They exercise
backend verification and storage only; they do not establish a live native
secret-read producer or noninteractive tool execution. The initial worker
checkpoint authored these fixtures without running them.

### T3 native execution intake

`pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`
includes the opaque phase signer, strict machine envelope, actual PostgreSQL
daemon-key/purpose/epoch rejection and human enrollment HTTP boundaries. Export
the isolated migrated `DATABASE_URL`; database skips are not coverage. The new
fixtures are authored and unrun under SOURCE/TINY. Canonical native authority
producers/migration10000 and protected execution schemas must be integrated first.
The [broker contract](../../plans/2026-11-07-t3-coding-sessions/broker-intake.md#native-execution-phase-intake)
records remaining original-graph composition and installed manual qualification.

### T3 native execution destination

`pnpm exec turbo run test:t3-session-runtime --filter=@nessie/executor --concurrency=1`
covers destination scope recognition, strict metadata, file-selector refusal and
drained cleanup alongside the original SQLite preclaim cases. The actual outbox
cases compare all 14 physical fields, including lease expiry, and refuse live
schema changes after cached reads or candidate preparation. Set the dedicated
external `T3_RUNTIME_FIXTURE_ROOT`; retain the normal build prerequisite.

On Windows Maxis, run `cargo test --locked --manifest-path executor/windows-common/Cargo.toml -- --test-threads=1`,
then the same command with `executor/service-windows/Cargo.toml` and
`executor/native/Cargo.toml`, serially. These exercise actual destination writer,
namespace/file handles, mutable SQLite contents, sender-close duplication and
graph-process retirement/clearance. Metadata doubles establish no native grant.
The service's pending-row cases use its own actual read-only SQLite transaction,
verify VFS main/WAL identity and required sidecars, and reject schema/private-table/
write/extension/namespace substitution without releasing raw payloads or errors.
They return unsigned observations and prove no parent-operation edge or grant.
The original-capture cases additionally match live captured parent/message/run/
release IDs against actual accepted receipts and run events, rejecting pruned/
duplicate/ambiguous records, wrong correlation and sequence order. Runtime cases
exercise the actual original recorder against a metadata-only channel double,
including retirement, immutable arguments, cancellation joins and uncertain-close
source invalidation. Neither case family establishes a signature or claim grant.
The direct volume-path probe and signed installed limits are recorded in
[execution resources](../../../executor/docs/t3-execution-resources.md#native-execution-destination-ownership)
and [integration qualification](../t3-integration-qualification.md#native-destination-ownership-9-november-2026).

### T3 finite original SQL preclaims

Run `pnpm exec turbo run test:t3-environment-authority test:t3-session-broker
--filter=@nessie/executor-manage --concurrency=1` with the dedicated migrated
`DATABASE_URL`, regenerated Prisma and additive `11006`. The new crypto/context
cases verify enrolled exact bytes, original message/parent, Graph/custody,
observation deadline, persisted evidence matching and unsealed signer/consumer
refusal. Actual PostgreSQL cases cover immutable Graph/effect/BIGINT-attempt
identity, concurrent issuance, replacement/expiry, FK/window constraints and
parent-only cleanup. They do not simulate a successful enrolled production grant.

The public `test:t3-session-runtime` and `test:t3-session-broker` tasks cover the
actual SQLite monotonic deadline after transaction waits, unknown trigger
refusal, false host/source rejection, cancellation joins, command-read wake
preservation, finite relay ports and exact HTTP evidence/deadline checks with
no retries. Run source-engine and request-source gates for the shared original
function and declaration changes. Use the preceding locked Windows Cargo gates
for the shared Unicode claim identity and native/service consumers. The
[preclaim contract](../../../executor/docs/t3-execution-preclaims.md) records the
remaining signed installed positive journey and reconciliation requirements.

### T3 original lifecycle mutations

The finite complete-shell admission also runs through
`test:t3-environment-authority` on `@nessie/executor-manage` and
`test:t3-session-broker` on `@nessie/executor`, with a dedicated database migrated
through `11007`. Its real PostgreSQL cases cover immutable graph-unique issuance,
concurrent insertion, expiry and the private owner's complete indexed target set.
Indexed tombstones may be maintained but remain excluded from ordinary reads;
unknown/unimported targets, another owner, changed capture and scoped grants deny.
Run the public lifecycle/runtime gate for original writer deadlines and host
refusal. The native common `execution_legacy_shell` and service
`execution_resource` filters cover strict receipts and current resource binding.
These fixtures do not establish positive installed execution.

Run `pnpm exec turbo run test:t3-session-engine test:t3-session-runtime
--filter=@nessie/t3-session-source --filter=@nessie/executor --concurrency=1`.
Export the dedicated `DATABASE_URL`, `TZ=UTC` and external
`T3_RUNTIME_FIXTURE_ROOT`, and retain the actual build prerequisites. The new
cases wrap original SQLite/outbox methods with explicitly synthetic owners:
refusal leaves all physical fields unchanged; skipped/repeated/escaped actions
and promoted errors refuse; detached transactions roll back and join cleanup;
startup refusal still invokes provider shutdown while refusing shutdown SQL.
Strict NodeNext/Bundler consumers require `SessionLifecycleAuthority` for
executing composition and prove passive reads do not require it. An ordinary
package-interface activation probe must refuse that missing owner before SQL or
provider construction. These tests establish no enrolled positive recovery
authority; see the [lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md).

The delegated-task cases use the shared original recovery loop, real keyed
thread locks and real SQLite writes with synthetic selected inputs. SQL selection
and completion failures must remain failures; a failing child must interrupt and
join another child's transaction and leave its inserted row rolled back. Check
ordinary child/delivery selection, rolled-back terminal runs and retained defects
and cancellation. Single-task restart recovery must share the typed error boundary.
These cases are in both the full runtime and focused lifecycle gates.

The runtime gate also calls the actual original recovery service over SQLite,
event sink and outbox with synthetic settings/projection inputs. Unavailable
settings must refuse before any recovery selection or write. Selected projection
failures, defects and real enqueue SQL failures must not become successful
shutdown preparation. Check original disabled/empty selections, project policy,
deterministic IDs and enqueue idempotence. A failed parallel preparation must
interrupt and join its in-flight writer transaction. The lifecycle must still
close providers, skip later reconciliation and retain the failure. These checks
do not establish atomicity across already committed continuations or positive
whole-action authority.

The same runtime gate exercises the actual original global process-loss SQL
transition: the complete effect/status matrix, second-UPDATE and COMMIT failure,
outer/savepoint rollback, interruption and notification after the outermost
commit. It preserves external failed fixture databases and proves transaction
ordering rather than enrolled recovery permission. Run source-engine, composite
declaration and request-source checks after changing the extraction manifest.
Connection-interface fault cases cover cleanup failure across acquisitions and
an uncertain response after actual COMMIT. They must retain failure, avoid
transaction retries and allow reuse only after cleanup succeeds on the same
connection. See [the qualification record](../t3-integration-qualification.md#atomic-process-loss-recovery-9-november-2026).

The original scoped global row plans and independent held reader follow
[process-loss plans](../../../executor/docs/t3-process-loss-plans.md). The same
runtime gate covers complete-set matching, schema/size refusal, expiry behind
the writer lock and preparing-Scope cancellation. Both prepared recovery and
pending claims must refuse incoming foreign keys and writer-local TEMP triggers
before modifying any table. Keep the shared original/native JSON fixture.

On Windows Maxis, run locked Cargo tests on `windows-common/Cargo.toml` filtered
to `execution_process_loss` and `execution_pending_effect`, and on
`service-windows/Cargo.toml` filtered to `destination::read`. Check service and
native manifests too. These qualify the readonly components and transport
consumers; installed graph authentication and positive lifecycle signing remain
separate acceptance. Record the actual Markdown CLI entry
`markdownlint-cli2-bin.mjs` and baseline findings; loading its library is no check.

The `test:session-local-pairing` public executor gate covers all real bridge and
terminal fixtures sharing the explicit unbound-local enrollment helper. Run it
through Turbo after the public build when that helper or reserved metadata
changes; bound authority and missing-source refusals remain separate checks.


## Dev session organization and groups

The Nessie Computer source and protocol gates cover old snapshot parsing,
the closed action set, the T3 Code MCP arguments and archived reader rows.
The local sampler test covers duplicate delivery and an opt-in fence around
a pending action, including compatibility with a strict older server. The
Nessie API and worker gates cover selected-team and ticket binding, unsupported
groups, FIFO delivery of five actions, cancellation before delivery, and the
writer hold when retirement overlaps a send or reconciliation.

Run the local Dev fixture with `node admin/e2e/dev-work/organize.mjs`.
It checks the session actions at 1440 and 390 pixels in daylight and midnight.
The mock answers distinguish a confirmed write, a refusal and a missing reply.
They also cover a stale list arriving after unpin, and pending changes on five rows.
Use a real paired Nessie Computer and a readable ticket in the same selected
team to verify the signed heartbeat action and the linked T3 Connect action.

Check the strict pre-organize heartbeat schema with an updated Nessie Computer.
The computer waits for the server capability before sending new fields,
archived rows or action receipts. On Windows, exercise the local bridge with
`T3_CLI_PATH` unset on isolated T3 Code 0.1.15 and 0.1.16 servers. Use a
full-access test thread and enable Thread Groups on the 0.1.16 server.
