# Dispatched command cancellation

Back to the [protocol overview](overview.md).

Stop and Pause abort the run's in-flight executor tool through the same
run-scoped signal as other tools. The worker persists `cancelRequestedAt` on
that exact `ExecutorCommand`, including an abort that arrives while its creation
transaction commits. It ends its result wait without marking an unknown outcome.
The tool guard releases the run immediately; neither the database write nor a
machine acknowledgement holds Stop or Pause. Cancellation cannot undo a side
effect that already finished.

This is a machine-only extension of the existing command transport. Its human
doorways remain the conversation's Stop and Pause controls. It introduces no
new command tool, access grant, or management screen.

## Signed exchange

A new daemon checks for cancellation before executing a delivered command and
once a second alongside execution. Its ordinary command delivery loop remains
occupied until execution and the terminal receipt finish. The additional check
uses `POST /api/executor-daemon/commands/poll` with an `activeCommand` reference:

```json
{
  "connectionEpoch": "42",
  "executorId": "<executor id>",
  "observedAt": "2026-10-13T12:00:00.000Z",
  "activeCommand": {
    "commandId": "<command id>",
    "bindingId": "<binding id>",
    "bindingFence": "7",
    "capabilityRevision": 3,
    "argumentDigest": "sha256:<hex>",
    "expiresAt": "2026-10-13T12:02:00.000Z",
    "idempotencyKey": "<ToolCall id>"
  },
  "signature": "<base64url Ed25519>"
}
```

The paired machine key signs the canonical JSON of
`{activeCommand, connectionEpoch, executorId, observedAt}` under the distinct
`nessie.executor.daemon.cancel.v1\n` domain. An ordinary `poll`, heartbeat, or
receipt signature cannot stand in for it. The API authenticates freshness and
the current connection epoch under the same executor advisory lock as normal
command delivery, then compares every reference field against the stored
command and its owning executor. It never dispatches new work in this mode.
It does not require the stopped run's binding to remain eligible for new work.
If the worker exited or lost its cancellation write after seeing the run's
durable Stop/Pause flag, this authenticated check recovers and persists the
request for the exact command. Clearing a run's flag for Continue cannot clear
an already recorded command cancellation.

The response is `{command: null, cancellation: null}` until a request is
recorded, then `cancellation` holds the exact reference plus `requestedAt`.
As with command delivery, the server response is authenticated by the existing
HTTPS channel; the machine proof authenticates the request. No new server
signing key or shared machine secret is introduced. The daemon validates the
response schema and all reference fields again before acting. A delayed response
cannot cancel a command that has already completed. Checks never overlap, and a
transient request failure retries on the next interval without extending the TTL.
A definitive connection-epoch fence also cancels the old execution. Its
journaled receipt then replays under the replacement connection; the old
command cannot keep running while polling with an epoch the API has revoked.

## Teardown and receipt

Cancellation stops only the backend owned by the active command. Guest browser,
coding, and command operations stop their exact run's VM, ending its guest
processes, including startup that is still in flight. A local MCP operation
ends that named server's process tree through the existing identity-checked
process control, before closing its transport. Other named MCP servers remain
available. The built-in coding-sessions bridge closes its request/control
process without killing the detached persistent hosts it manages: those are
durable sessions with their own leases, including work launched by an earlier
completed command. Native promotion stops its helper tree. File operations have no
process tree; their late answers are discarded. A cancelled call does not
reverse completed writes or close an independent persistent coding session
created by an earlier command.

The daemon waits for local teardown before journaling this bounded result:

```json
{"code":"EXECUTOR_COMMAND_CANCELLED","status":"cancelled","success":false}
```

It reports the result through the existing digest-bound, signed `receipt`
transition to `result_acknowledged`. There is no new receipt enum or queue
lifecycle. Lost terminal responses replay the journaled cancelled result;
recovery never executes the command again. A natural terminal receipt that
wins the race remains authoritative. Requests survive reconnection and can be
collected under the new epoch. If no terminal receipt arrives by the command's
expiry, the existing unknown-outcome and late-receipt rules still apply.

A command cancelled before delivery is settled with the same result by the API
without delivering it. An older daemon never sends `activeCommand`, so its
request remains signed under `poll` and its response remains exactly
`{command: ...}`. Already-dispatched work on those daemons continues to its TTL
as before; Stop and Pause still release the run immediately.

## Verification

Export a dedicated migrated `DATABASE_URL` and run:

```sh
pnpm exec turbo run test:executor-cancellation --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/executor --filter=@nessie/executor-manage --concurrency=2
```

The focused gate covers Stop/Pause and commit races, authenticated API delivery,
domain and provenance tampering, reconnect and completion, legacy response
compatibility, a real local MCP child/grandchild tree, unrelated server survival,
late-output discard, and lost-receipt recovery. It also runs existing command,
receipt, tool-guard, coding-session, and local MCP regression suites. All tests
are part of their packages' ordinary test discovery.
