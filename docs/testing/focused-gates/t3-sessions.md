# T3 session verification gates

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
