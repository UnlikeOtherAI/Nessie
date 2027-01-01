# T3 session verification gates

Observed compiler, migration, and focused test results live in [combined qualification](../t3-integration-qualification.md).

## Shared defaults

- Env: isolated migrated `DATABASE_URL` (unset skips DB suites; skip != pass), `TZ=UTC`, `TURBO_CONCURRENCY=1`.
- Heaps: tests `NODE_OPTIONS=--max-old-space-size=512` (256 MiB for `control-source`); compilers/builds max 5120 MiB (5 GiB, never inherit test heap); >=12 GiB free before Maxis heavy starts.
- Builds: normal `^build` / owning builds in the same checkout (`--only` only after exact prereq builds pass), frozen lifecycle-disabled deps, no sibling outputs, no separate worker installs, serial heavy window.
- Public executor graph: add `--root-turbo-json=scripts/turbo.public.json --concurrency=1` (from `executor/` where noted). On Windows forwarding `--` task args, invoke `executor/node_modules/.bin/turbo.cmd` directly.
- Scope: synthetic/unsigned fixtures grant no production UOA, human, native, or provider authority; browser/UI suites are local-only (never CI). Most gates below were authored unrun in SOURCE/TINY unless explicitly marked passed.

## Core gates

| Gate / command | Package(s) | Key env / prereqs | Coverage & limits |
| --- | --- | --- | --- |
| `test:t3-session-lifecycle` | `@nessie/executor` | `DATABASE_URL`, external `T3_RUNTIME_FIXTURE_ROOT`, public build, additive `11008` | Legacy-shell plans, process-loss tx, recovery failures, shutdown prep, original recovery-input SELECTs over SQLite (unrelated threads preserve digest, raw payload whitespace invalidates prepared write, row order, row/byte limits refuse), native selector fixture, physical slots, source withdrawal/expiry, finite writer. Windows filters: `windows-common` `execution_recovery_inputs`, service `destination::read` (held snapshots, view refusal, SQLite VM expiry; recheck manifests after local request edits). See [lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md). |
| `test:t3-session-claude-sdk` | `@nessie/t3-session-source` | builds source pkg | Pinned original SDK via Node echo subprocess: encoder capture, ACK order, token bounds, joined cancel. No real Claude or native/provider authority. See [capture boundary](../../../executor/docs/claude-sdk-capture.md). Runtime adds Claude queue/controls, SDK descriptor handoff, denied callback/MCP hosts, parent retirement ([runner](../../../executor/docs/claude-original-runner.md)); selected host adds privacy canaries, explicit-image/home, cross-instance refusal, shared assembly, packaged JSON provenance ([selected host](../../../executor/docs/claude-selected-host.md)). |
| `turbo run test:build-declarations --filter=@nessie/api --concurrency=1` | `@nessie/api` | `DATABASE_URL`, complete `^build` | Every exported workspace subpath; source must not replace missing built declaration. |
| `test:t3-session-declarations` | `@nessie/t3-session-source` | pinned deps (no engine build) | Composite consumer boundary; engine gate checks same in full pkg ([portable declarations](../../../executor/docs/session-contract-declarations.md)). |
| `test:site-agents`, local `test:ui:site-agents` | `@nessie/admin` | — | Catalog WebMCP registered-dispatch & original-catalog fixtures ([catalog page tools](../t3-catalog-webmcp.md)). |
| `test:session-catalog`, local `test:ui:execution-issuer`, `test:e2e:execution-issuer` | `@nessie/admin` | — | Execution-key enrollment, serial commands, private fences ([execution-key enrollment](../t3-execution-issuer-ui.md)). |
| `pnpm exec turbo run test --filter=@nessie/client-core --concurrency=1` | `@nessie/client-core` | `DATABASE_URL` | Cancel across authenticated mutation renewal (authored/unrun). |
| `test:session-detail`, local `test:e2e:session-detail` | `@nessie/admin` | Turbo dep builds | Shared session detail, source/mount/scope binding, browser HTTP producer fixtures ([detail](../session-detail.md), [connection](../session-detail-connection.md)). |
| `pnpm exec turbo run test:t3-environment-authority --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1` | `@nessie/executor-manage`, `@nessie/api` | migrated `DATABASE_URL`, `TZ=UTC`, `TURBO_CONCURRENCY=1`, Prisma + `11008` | Environment dir/admission, shutdown crypto, PG graph uniqueness, immutable receipt/payload/selection time, deadline/target policy, `t3-environment-read-projection.test.ts` (history/stream codecs, cross-thread/remote-env refusal, unchanged cursor/count). |
| `test:t3-session-broker` (incl. `t3-tool-gateway.test.ts`) | `@nessie/executor-manage` | — | Multi-target extraction before routing, opaque IDs, descriptor/routing substitution refusal, UTF-8 bounds, production gateway refusal/cancel before service access. |

Long-capture qualification must verify: hard 60-second authority scope, canonical recovery scopes, 5-minute native consent expiry, and revoke races. Physical idle renewal never extends authority deadlines.

## Gateway wire

- `@nessie/admin#test:coding-session-mcp` includes `t3-finite-read-transport.test.ts` (5 authored/unrun fixtures): ApiClient envelope, encoded input, cancel before dispatch, account/team/route retirement, late-response suppression, bounded decoding. Transport: `createT3FiniteReadTransport(api, executorId, context?)` in `admin/src/facades/executors/t3-session/finite-read.ts`; `read(body, { signal })` requires caller route/source lifetime, captures selected team at construction, holds no creds/grants, registers no page tools.
- `@nessie/api#test:t3-session-wire`: `dependsOn: ["^build"]`, `env: ["DATABASE_URL", "TZ"]`, `cache: false`. Covers mounted Fastify HTTP/RPC + compiled `@nessie/t3-session-gateway` (Effect codecs/framing, synthetic broker fixtures, production-ingress rejection before service access, mounted credential/broker composition). **Passed** 23/23 in root Maxis lane (synthetic broker bindings; installed/native/prod separate in [combined qualification](../t3-integration-qualification.md)).
- Command:

```powershell
$env:NODE_OPTIONS = '--max-old-space-size=512'
pnpm exec turbo run test:t3-session-wire --filter=@nessie/api --concurrency=1
```

- No PG queries or native builds. Successful RPC fixtures use real loopback TCP WebSockets with the original Effect client (Fastify `injectWS` lacks production abort/disconnect events); plain HTTP cases keep pre-upgrade rejection checks.

## Session files (T14)

- Authored/unrun; no PG, no UOA/DB access, no native builds. Commands:

```text
pnpm exec turbo run test:t3-session-files --filter=@nessie/executor --concurrency=1
pnpm exec turbo run test:t3-session-files --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1
```

- Public-only: `pnpm exec turbo run test:t3-session-files --root-turbo-json=scripts/turbo.public.json --concurrency=1` from `executor/`.
- Covers original codec validation, opaque handles, production route unbound refusal. Re-run engine source/type/consumer gate after patch family.
- Pending live journey (once signed broker + UI join): upload, queue edit, question attachment, generated file/image, Range, cancel/retry, cross-source denial, expiry/revocation, native export.

## Runtime composition

- `test:t3-session-runtime` (`@nessie/executor`, depends on build): checkout-state refusal.
- `test:t3-session-engine`: real SQLite lock contention/process-loss/reopen fixtures and required-runtime port checks. Both authored/unrun for additions.

## Broker intake

- Command: `pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1` (migrated `DATABASE_URL`, `TZ=UTC`). Public lane/signature leg: same task with `--root-turbo-json=scripts/turbo.public.json --concurrency=1`.
- Covers: paired-machine signatures, offered-attempt correlation, concurrent receipt retries, immutable evidence, vault-persistence gating, bounded expiry, tombstones, capture locks; API leg uses production daemon registrar + real DB rows. Continuation (unrun): ordered catalog replay/gaps/currentness + 5,101 identities, relay credit/erasure, native-list isolation, signed original lane retries, finite grant signature/forgery fixtures.

## Retained capture and other source gates

## Retained original-owner boundary

- `pnpm exec turbo run test:retained-t3-owner --filter=@nessie/executor-manage --concurrency=1` (`^build`, 512 MiB, `DATABASE_URL`, `TZ=UTC`): simulates Prisma + UOA transport against canonical admission factory (does not replace DB concurrency / live UOA).
- Public `test:t3-session-import-source`: also runs `test/t3-session-import/original-owner.test.mjs` (builtin type-erasure prereq, `T3_SESSION_IMPORT_REFERENCE` = verified original source repo).
- Pending manual acceptance: open exact retained T3 thread via Dev/computer Sessions, WebMCP, internal/external MCP, inspect canonical prereq result, then run integrated legitimate positive admission.

## Existing capture and contract gates

- **Control adapters (public `scripts/turbo.public.json`)**: `test:t3-session-control-source` (`T3_SESSION_CONTROL_REFERENCE`, no build, 256 MiB); `test:t3-session-control` (public root build, 512 MiB: original intake adapters, exact IDs, internal-command refusal, SQLite receipts/reopen, schedule binding). No PG/native/provider/browser.
- **Native Codex retained**: public `//#test:t3-native-codex` (executor build): index/history paging, exact home IDs, aliases, completeness, privacy (synthetic sources; [verification](../../../executor/docs/native-codex-retained-source.md#verification)).
- **Retained capture**: `test:t3-session-import-source` (`@nessie/executor`, build-free, `T3_SESSION_IMPORT_REFERENCE`, 512 MiB); `test:t3-session-import` (executor build + engine graph; [public commands](../../../executor/docs/retained-t3-capture.md)).
- **Foundation**: `TURBO_FORCE=true TURBO_CONCURRENCY=1 TZ=UTC`, migrated `DATABASE_URL`:
  1. `pnpm exec turbo run test:t3-session-contracts --filter=@nessie/executor-protocol --concurrency=1`
  2. `pnpm exec turbo run test:t3-session-foundation --filter=@nessie/schemas --filter=@nessie/api --concurrency=1`
  (original codecs, source identity, PG constraints; machine-only).
- **Source & engine packages (`@nessie/t3-session-source`)**:
  - `test:t3-session-source`: network-free Git retry cache/resolver (no DB/build).
  - `test:t3-session-engine` (with `build` + frozen `prepare:engine`): ordinary imports, Effect/codec/tag identity, strict Bundler/NodeNext required-port + negative types, SQLite migration/history/replay/prune/reopen ([package contract](../../../executor/docs/session-engine-package.md)).
  - Local-only `test:t3-session-engine-browser`: builds 3 browser contract entries, imports in headless Chromium, rejects engine/Node builtin/platform leakage via shared chunks.
  - `test:t3-session-engine-plugins` (public root): args = verified capsule, full contract-helper revision, SHA-256; runs both esbuild plugin orders.
- **Source mapping**: `test:t3-session-source-mapping --filter=@nessie/api --concurrency=1` (no build; migrate disposable API+worker targets first; `DATABASE_URL`, `TZ=UTC`, optional `T3_SESSION_PSQL`). Refuses unmigrated DB.
- **Request privacy (public root)**: `test:t3-session-request-source` (combined-manifest + pure checks; needs `verify-combined.mjs`, `structural-adversaries.test.mjs`), `test:t3-session-request-prepare` (pinned fixture + frozen Effect 4.1.2 install, scripts/hooks disabled), `test:t3-session-request-fixtures` (source/codec fixtures, depends on prepare), `test:t3-session-requests` (source + fixtures). Export `T3_REQUEST_PRIVACY_SOURCE_REPOSITORY` or `T3_REQUEST_PRIVACY_SOURCE_ARCHIVE`.
- **Engine source (private Turbo)**: `test:session-engine-source` (`@nessie/executor`, 512 MiB): provider-core projection, source ranges, immutable results, rejected paths, replay.
- **Client connection (`@nessie/executor`, no silent skip)**: `test:t3-session-client-connection` (`T3_CLIENT_CONNECTION_SOURCE_REPOSITORY` + `T3_CLIENT_CONNECTION_SOURCE_ARCHIVE`); `test:t3-session-client-http-auth` (also `T3_CLIENT_CONNECTION_DEPENDENCY_DIRECTORY` locked Effect 4.1.2, uses `--experimental-vm-modules`). See [fixture instructions](../../../executor/docs/t3-session-client-connection.md).
- **Retained privacy**: extends `test:t3-session-import-source` (thread/request/question classification) and `test:t3-session-import` (`privacy-destination.test.mjs`, needs engine privacy manifest + executor build + SQLite state/read/importer). Re-run strict consumer gate for `RequestPrivacy` export.
- **Historical unknown questions**: `historical-questions.test.mjs` in `test:t3-session-import` (codec storage, copied message/tool/attachment/context, legacy copies, identity conflicts, textual Claude question IDs, currentness/order); source gate adds duplicate-ID + bounded-correlation. **Passed** in PRIMARY window: normal build/typecheck, 15/15 source, 32/32 original-engine (0 skips).
- **Writer incarnation**: runtime gate fixture requires external `T3_RUNTIME_FIXTURE_ROOT` (missing fails, never skips); checks scoped writer/DB, stable incarnation per acquisition, successor ID, closed-owner refusal; preserves files.

## Prospective import enrollment and lease fences

- `test:retained-t3-owner` includes `retained-import-proof.test.ts` and `retained-import-fences-postgres.test.ts` (PG fence skips if `DATABASE_URL` unset; 5 signature/nonce + DB cases authored/unrun).
- Real journey requires physical producer, `09000` migration, UOA step-up surface, held runtime composition.

## Actor operation admission and lock composition

- The `dev-t3-db` isolation cases share a project, Computer registration and grant. Run them serially through cleanup. A per-case timer can start the next case while PostgreSQL is still changing the grant. The lock-order checks retain their own deadline for observing contention and use `NOWAIT` for the competing lock.

- **Finite-read doorway**: `api/test/t3-finite-reads.test.ts` in `@nessie/api#test:t3-session-broker`; browser boundary fixtures in `@nessie/schemas#test:t3-session-foundation`; executor-manage broker gate has distinct UI/MCP constructor + catalog offer/replay negative PG fixture.
- **Authority & batch locks**: `test:t3-environment-authority` (`@nessie/executor-manage`) covers malformed ref, consumed-socket parent revoke, cross-team ref, forged admission, batch bound, all-target scope, UI producer refusals (unadmitted DTO, agent/machine delegation, non-read methods), MCP separate grant, JSONB key-reorder scope equality. Combined PG run must mix credential/actor batches against grant changes, family renewal/revoke, source capture transitions.
- **Manual qualification**: WebMCP + internal/external MCP: multi-thread titles w/ separate grants, atomic snapshot denial for ungranted lineage, offline recovery, expiry/revoke during pull. (5 finite actor method policies do not advertise working native effect issuer or unbound stream.)
- **Finite fragmentation**: `test:t3-session-broker` on `@nessie/executor-manage` + public `@nessie/executor` (spool ordering w/ DB). Manual: >8 MiB unpaged catalog, mid-transfer source/selection revoke, expiry, lost ACKs.
- **Launch reconciliation**: executor-manage broker gate: unit (observed receipt vs terminal result, actor/input/initiation fingerprint) + PG (erased reply payloads, surviving delivery/receipt fences, changed correlations, 2 concurrent absent snapshots). Live MCP/main/inline: first dispatch, repeated command, source/tool revoke, expired graph, acked/erased result — verify no second execution, no reader reopen, truthful unknown outcome.
- **Native intake (`execution.frame`)**: rejects body-supplied serializer/binding fields, forged opaque frame grants before signing-key access, wrong daemon domains, missing relays. Installed check: exact serializer bytes, expiry, changed receipt/frame ID, replayed nonce.
- **Cold inspection**: broker gate after additive migration `11003`: separate retained/inspection registries, absent catalog completion, descriptor withdrawal, epoch/capture replacement; public pump: late ACK after signature freshness, fixed parent retention, substituted ACK fields, replay without extension, joined cleanup. Cold-only availability must never expose retained reads/execution without admission.
- **Native phase/frame transport**: public executor `test:t3-session-broker` includes `test/t3-native-execution-transport.test.ts` (actual API/fetch boundary: daemon signature, relay selectors, receipt bytes, cross-operation/epoch substitution, parent cancel, expired ACK, response bounds).
- **`execution.secretRead` refusals**: same transport gate (strict prep-only input, relay/signature, observation deadline, no HTTP after expiry/graph mismatch, reply deadline/recipient/digest/issuer substitution). Private `test/t3-native-execution-intake.test.ts`: unsealed signer refusal before key access, wrong machine purpose, missing relay.

## T03C finite session effects

- `@nessie/api#test:executor-session-effects`: signed custody HTTP fixture against public request/secret/host-spawn/answer/Codex driver owners + managed start-handler replay. Req: dedicated migrated `DATABASE_URL`, `TZ=UTC`, test encryption ring, `--concurrency=1`; uses `executor/scripts/run-tests.mjs` (Windows needs native ACL helper + adjacent test Node; missing prereqs fail, never skip). Fixtures under `.artifacts/t03c/`, generated IDs, isolated homes, no personal provider. Codex test registers cleanup before driver construction.
- `test:executor-session-fixture --filter=@nessie/api --concurrency=1`: failed setup cleanup + signed HTTP custody routes without native helper; init refusal restores env and closes HTTP server + DB client before rethrowing (prevents hanging CI shards); 2-min per-file timeout; builds MCP package prereq.
- Release Job / ConPTY also require admitted signed runtime + compatible custody service (dev ACL checks alone do not qualify).

## Coding session MCP adapters

- Command (512 MiB test heap incl. admin child; build/typecheck <=5120 MiB; `dependsOn: ["^build"]`, `cache: false`, `env: ["DATABASE_URL", "TZ"]`):

```text
pnpm exec turbo run test:coding-session-mcp --filter=@nessie/executor-manage --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/schemas --concurrency=1
```

- Rebuild worker (`pnpm --filter @nessie/worker build`) before checking embedded runtime. Apply migration `20261108008000` + Prisma regen before DB fixtures. Public schema fixture joins `@nessie/executor-protocol#test:t3-session-contracts`.
- **API** `test/mcp-endpoint-team-admission.test.ts`: actual `/mcp` registration + gateway over loopback TCP sockets (raw response lifecycle, bounded reqs, full consumption; not Fastify inject), selected-team + scope withdrawal.
- **Worker** `src/run/execute/run-t3-tools.test.ts`: run composition, catalog, executor dispatch, named-op/scope policy withdrawal, registry disablement.
- **Executor-manage** `test/t3-tool-gateway.test.ts`: command codec/targets, read-only UI exclusion, deterministic transport ID, unavailable/unknown outcomes, named launch tool, independent execute scope, policy/registry/team withdrawal, same-command retry across distinct tool call IDs, persisted disposition/reconciliation before runtime selection (recorded attempts return without exec), terminal error preservation, rejection of caller retry/disposition/reader/routing fields before authority. Pair with `test:t3-session-broker` (erased-spool + concurrent first-dispatch fences). Never reopen cancelled reader or substitute command/correlation.
- **Catalog**: `@nessie/schemas#test:coding-session-mcp` adds `t3-catalog-tools.test.ts` (shared table, strict queries, encoded replies/mappings/fences, 131072-byte UTF-8 envelope refusal); executor-manage checks shell grant registration + all 4 table-to-canonical-key mappings.
- **Retained management (8 tools)**: `retained-tools.test.ts` (public protocol), `test/retained-import-tools.test.ts` (executor-manage), `test/mcp-retained-import-tools.test.ts` (API), `src/run/retained-import-tools.test.ts` (worker): safe projections, 8-tool registration, scope withdrawal, same-ID refusal metadata, live protected-policy revocation incl. PA.
- **Actor grants**: `coding-session-actor-grants.test.ts` + `coding-session-actor-grants-postgres.test.ts` (executor-manage): protected registry entries, exact method/command + independent scope policy, unlocked negative snapshots, shared policy-mutation lock (moved to runtime; team-admin re-exports unchanged), reconsumption after revoke. Also run runtime builtin summary/category/PA-set + team-admin protected policy checks.
- **`vcs.listRefs`**: false/omitted `refresh` needs read; only `true` needs execute + durable command ID; advertises `readOnlyHint: false`; withdrawal blocks retry.
- **OAuth / consent**: API covers scope parsing, consent/token exchange/rotation/revoke, device intersection without upgrading old requests. Admin task (render-free) checks all 7 consent translations + independent read/execute summaries.
- **Local E2E**: `pnpm --filter @nessie/admin test:e2e:coding-session-consent` with external `CODING_CONSENT_EVIDENCE_DIR` (desktop/phone, both perms initially off, independent selection, execute-only without read checkbox, 2 changed states). Run `pnpm lint:translations` too.
- Live acceptance: 6 finite reads via external MCP + internal agent run, grant withdrawal, same-input recovery; launch via external/main/inline against signed native runtime; active/older/archive/family reads + cursor staleness + oversized refusal; retained request/status/revoke + post-commit retry; real OAuth/device flow.

## Session page WebMCP

- `@nessie/admin#test:site-agents` includes session registered-dispatch tests, `test/t3-finite-read-site-agent.test.ts` (original-codec consumer via finite-read facade; retained finite runtime has no subscriptions so live-state-gated tools stay off), and `test/retained-import-site-agent.test.ts` (8 issuer/import ops).
- Local-only E2E: `test:ui:site-agents` (same-schema session/team registration retirement), `test:e2e:session-webmcp` (Dev session page, hosted + optional native WebMCP, desktop/phone; [session WebMCP](../session-webmcp.md)), `test:e2e:retained-import-webmcp` ([retained import WebMCP](../retained-import-webmcp.md)). See also [T3 finite-read WebMCP](../t3-finite-read-webmcp.md).

### Retained T3 import operation leases

- `test:session-catalog` (schemas, executor-manage, admin; `DATABASE_URL`): >5000 identities, equal-time rows, family membership, missing Watch mappings, mixed capture/publication/runtime fences.
- `test:t3-environment-authority`: HTTP shell/older-settled admission, family whole-source requirement.
- Local-only: `test:e2e:session-catalog` ([session source catalog](../session-source-catalog.md)).
- `pnpm exec turbo run test:retained-t3-owner --filter=@nessie/executor-manage`: historical-owner refusal, enrolled native proof consumption, op-binding negatives, PG immutable/revocation fences (skips PG without `DATABASE_URL`).
- `pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor`: original-request + keyed-spool correlation.
- Manual journey: Computer Sessions review, UOA step-up, protected native consent, capture, publication, per-caller catalog read, cancel/expiry.

## T3 native execution enrollment

- `@nessie/executor-manage#test:t3-environment-authority` (migrated `DATABASE_URL`, Prisma + `20261108010000_t3_execution_authority`): Ed25519 domain/byte/key fixtures, PG immutability, phase-order, revocation.
- Secret reads (also requires additive `20261108011005_t3_execution_secret_reads` + Prisma regen): receipt sig/binding/recipient/deadline, unsealed-authority refusal, PG graph/env-index race, expiry, substitution, immutability. Backend storage/verification only.

### T3 native execution intake

- `pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1` (migrated `DATABASE_URL`, migration `10000` + protected execution schemas first): opaque phase signer, strict machine envelope, PG daemon-key/purpose/epoch rejection, human enrollment HTTP boundaries.

### T3 native execution destination

- `pnpm exec turbo run test:t3-session-runtime --filter=@nessie/executor --concurrency=1` (external `T3_RUNTIME_FIXTURE_ROOT`, build prereq): destination scope recognition, strict metadata, file-selector refusal, drained cleanup, SQLite preclaim cases, outbox comparison of all 14 physical fields (incl. lease expiry), live schema change refusal after cached reads/candidate prep.
- Windows Maxis (serial): `cargo test --locked --manifest-path executor/<pkg>/Cargo.toml -- --test-threads=1` for `windows-common`, `service-windows`, `native`.
  - Covers destination writer, namespace/file handles, mutable SQLite, sender-close duplication, graph-process retirement/clearance.
  - Service pending-row read-only SQLite tx: VFS main/WAL identity + sidecars, rejects schema/private-table/write/extension/namespace substitution without leaking raw payloads/errors.
  - Original-capture: live parent/message/run/release IDs vs accepted receipts + run events (rejects pruned/dup/ambiguous, wrong correlation/sequence).
  - Runtime: recorder vs metadata-only channel double (retirement, immutable args, cancel joins, uncertain-close invalidation).
- See [execution resources](../../../executor/docs/t3-execution-resources.md#native-execution-destination-ownership) & [integration qualification](../t3-integration-qualification.md#native-destination-ownership-9-november-2026).

### T3 finite original SQL preclaims

- Private: `pnpm exec turbo run test:t3-environment-authority test:t3-session-broker --filter=@nessie/executor-manage --concurrency=1` (migrated `DATABASE_URL`, Prisma + additive `11006`). Crypto/context: enrolled exact bytes, original message/parent, Graph/custody, observation deadline, persisted evidence match, unsealed signer/consumer refusal. PG: immutable Graph/effect/BIGINT-attempt ID, concurrent issuance, replacement/expiry, FK/window constraints, parent-only cleanup.
- Public: `test:t3-session-runtime` + `test:t3-session-broker` (SQLite monotonic deadline after tx waits, unknown trigger refusal, false host/source rejection, cancel joins, command-read wake preservation, finite relay ports, exact HTTP evidence/deadline with no retries). Also run source-engine, request-source, and locked Windows Cargo gates for shared Unicode claim ID. See [preclaim contract](../../../executor/docs/t3-execution-preclaims.md).

### T3 original lifecycle mutations

- Finite complete-shell admission: `@nessie/executor-manage#test:t3-environment-authority` + `@nessie/executor#test:t3-session-broker` (DB migrated through `11007`): immutable graph-unique issuance, concurrent insert, expiry, private owner's complete indexed target set (tombstones maintained, excluded from ordinary reads; unknown/unimported, wrong owner, changed capture, scoped grants deny). Native filters: `windows-common` `execution_legacy_shell`, `service-windows` `execution_resource`.
- `pnpm exec turbo run test:t3-session-engine test:t3-session-runtime --filter=@nessie/t3-session-source --filter=@nessie/executor --concurrency=1` (`DATABASE_URL`, `TZ=UTC`, external `T3_RUNTIME_FIXTURE_ROOT`, build prereqs):
  - Synthetic-owner SQLite/outbox wrappers: refusal leaves all physical fields unchanged; skipped/repeated/escaped actions & promoted errors refuse; detached tx rollback + joined cleanup; startup refusal still invokes provider shutdown while refusing shutdown SQL.
  - Strict NodeNext/Bundler consumers require `SessionLifecycleAuthority` for executing composition (not passive reads); package-interface probe refuses missing owner before SQL/provider init ([lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md)).
  - Delegated-task recovery loop (keyed thread locks, SQLite): SQL selection/completion failures stay failures; failing child interrupts/joins sibling tx + rolls back insert; single-task restart shares typed error boundary. Also in lifecycle gate.
  - Recovery service (SQLite, event sink, outbox): unavailable settings refuse before selection/write; projection/defect/enqueue SQL failures never become successful shutdown prep; disabled/empty selections, project policy, deterministic IDs, enqueue idempotence; failing parallel prep interrupts/joins writer tx, closes providers, skips later reconciliation, retains failure.
  - Global process-loss SQL tx: complete effect/status matrix, 2nd-UPDATE & COMMIT failure, outer/savepoint rollback, interruption, notify after outermost commit; preserves external failed DBs; cleanup failure across acquisitions + uncertain response after COMMIT retain failure (no tx retries; reuse only after cleanup succeeds on same conn). See [qualification](../t3-integration-qualification.md#atomic-process-loss-recovery-9-november-2026).
  - Scoped global row plans & held reader ([process-loss plans](../../../executor/docs/t3-process-loss-plans.md)): complete-set match, schema/size refusal, expiry behind writer lock, preparing-Scope cancel; both prepared recovery + pending claims refuse incoming FKs and writer-local TEMP triggers before writes. Keep shared original/native JSON fixture.
- Windows Maxis Cargo (serial, locked): `windows-common` filtered to `execution_process_loss` and `execution_pending_effect`; `service-windows` filtered to `destination::read`. Check service + native manifests. Use actual CLI `markdownlint-cli2-bin.mjs` (loading library is no check).
- Public `test:session-local-pairing`: real bridge + terminal fixtures sharing unbound-local enrollment helper (re-run after public build on helper/metadata change).

## Dev session organization and groups

- Source/protocol gates: old snapshot parsing, closed action set, T3 Code MCP args, archived reader rows. Local sampler: duplicate delivery, opt-in fence around pending action, compat with strict older server.
- API/worker gates: selected-team + ticket binding, unsupported groups, FIFO delivery of 5 actions, cancel before delivery, writer hold when retirement overlaps send/reconciliation. Project groups (`dev-t3-threads`, `dev-ticket-migration`): start, lost reply, repeat, foreign group, opt-out, groups off, too little access, carried group on move, stale read, fully snoozed group.
- Local Dev fixture: `node admin/e2e/dev-work/organize.mjs` (1440 & 390 px, daylight & midnight; mocks distinguish confirmed write / refusal / missing reply, stale list after unpin, pending changes on 5 rows; folded groups survive a reload and keep waiting rows in list and menu).
- Live checks: paired Nessie Computer + readable ticket in same selected team (signed heartbeat + T3 Connect action); updated computer vs strict pre-organize heartbeat schema (waits for server capability before sending new fields, archived rows, or action receipts); Windows local bridge with `T3_CLI_PATH` unset on isolated T3 Code `0.1.15` and `0.1.16` (full-access test thread; Thread Groups enabled on `0.1.16`).
