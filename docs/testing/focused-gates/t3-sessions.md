# T3 session verification gates

Root's observed compiler, migration and focused test results, with their exact
limits, are recorded in [combined qualification](../t3-integration-qualification.md).

`test:t3-session-claude-sdk` on `@nessie/t3-session-source` builds the source
package, then exercises the pinned original SDK through a real Node echo
subprocess. It covers encoder capture, ACK ordering, token bounds and joined
cancellation; it does not run Claude or prove native/provider authority. See
[the capture boundary](../../../executor/docs/claude-sdk-capture.md).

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
HTTP/RPC registrations and original Effect codecs/framing with synthetic broker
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
