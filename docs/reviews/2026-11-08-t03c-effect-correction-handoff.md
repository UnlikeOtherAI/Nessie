# T03C effect correction: source checkpoint, not qualification

Historical source-only handoff. The subsequent transport implementation and
executed gate results are recorded in
[transport qualification](2026-11-08-t03c-effect-transport-qualification.md).

F2 now reconciles the exact immutable start before new-launch roots/quota.
F1 propagates the original carrier through request persistence, secret writes,
host launch, host requests and deferred Codex turns. Interrupt and close carry
the same guard. Awaited exclusive open is followed by another consumption.
Partial intents and bound answer claims survive refusal. A different command
never inherits an earlier unconfirmed prompt.

F1 remains blocked at two transport interfaces: the native Windows helper does
not accept a signed, finite effect-consumption handshake at CreateProcessW or
ConPTY input; the agent guard relays raw stdin without a per-operation frame.
Bound launches through those paths now refuse before provider creation. This
is a deliberate fail-closed incomplete implementation, not feature delivery.
The remaining implementation must carry exact operation/selection/deadline
across those transports, consume at the receiver, acknowledge refusal and
retain partial outcomes. It must preserve native containment and personal-host
custody, without handing credentials to the provider. No pin advance is safe.

Authored regression coverage uses the real private enrollment, accepted command,
signed session-authority HTTP route and actual public handlers. It covers delayed
exclusive open, request persistence, host-log open, queued expiry/withdrawal,
secret after-read/before-rename, answer folder delay, deferred Codex launch, and
full-quota/removed-root replay in before/after/conflicting/empty crash phases.
The replay fixtures explicitly seed crash records; no actual successful installed
start is claimed. Missing cases still include signed native queued consumption,
provider-active deferred Codex turns and end-to-end before/after launch crashes.
All runtime tests and lint/type gates are UNRUN for this checkpoint.

## Later execution sequence

Do not run these under the current SOURCE/TINY-only authorization. The parent
must allocate PRIMARY again. Before every job check Maxis load and at least
12 GiB available; run one job with concurrency 1 and NODE_OPTIONS set to
`--max-old-space-size=5120`. Preserve the existing three disposable databases.

1. Finish the transport interfaces above and their receiver regressions.
2. From `executor`, build the own-source helper with
   `cargo build --locked --release --jobs 1 --manifest-path native/Cargo.toml`.
   Record the exact source SHA and helper SHA-256. The supported test runner
   places its matching Node beside that helper. Do not copy sibling binaries.
3. Provision fresh dedicated correction and old-schema upgrade databases using
   the repository's isolated PostgreSQL runner; export each DATABASE_URL only
   for its job. Keep the normal draft-migration workflow; do not freeze 04000.
4. From the private root run
   `pnpm exec turbo run test:executor-session-effects --filter=@nessie/api --concurrency=1`.
5. Run `pnpm exec turbo run test:executor-private-assignments --filter=@nessie/executor --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`
   with the correction target; repeat the API upgrade gate with its fresh
   old-schema target and the documented upgrade environment.
6. Run the changed executor/private scoped lint and type tasks through their
   registered Turbo graphs. Rebuild and run worker custody gates only if its
   consumed interface changes. Record final private/public SHA, Node/pnpm,
   Windows/helper hash, database target and command exit/result counts.
7. Exercise the supported signed Windows bridge/ACL fixture and actual command
   flow. Development ACL evidence is not installed personal custody evidence.
   Installed proof requires a source/hash-pinned package, the existing signing
   identity, verified publisher/EKU/timestamp, and the supported protected
   installation/provenance path before any personal-session claim.

PRIMARY remains released. No build, dependency install, compiler, Turbo,
database, native or provider execution occurred in this continuation.
ChatterBox tools were unavailable; local evidence remains in `.artifacts/t03c`.
Draft 04000 retains SHA-256
`9a091bbed4f0e8b7a128f84415d9a419be56c758b0735fe9c6663b5a63a0976d`.
The incompatible-migration manifest and all recovery artifacts remain uncommitted
and preserved. The parent gitlink remains the historical qualified
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`.
Exact per-machine catalog parity remains independently owned and unresolved.

## Transport implementation continuation

The expanded assignment now implements the native and guard transport interfaces
rather than leaving bound launches refused. The public contract documents the
inherited channel, exact frame digest/nonce/sequence, actual signed host
consumption, finite receiver permit, outcome acknowledgement and provider-channel
separation. This supersedes the source blocker above, not its historical test
claims. Additional private regressions exercise the real signed route, native
before/after-launch crash records, revoked native input and an active Codex turn
with an expired queued command. Source checkpoints precede qualification; only
subsequent logged gates qualify their recorded exact revision and environment.
