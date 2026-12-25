# Work durability

**Scope:** Multi-replica sweep locking, `LISTEN`/`NOTIFY` queue claiming, idempotent enqueue + effect claims, fenced crash checkpoints, tool-effect ledger, graceful drain, completion follow-up, and row reapers.
**Gate:** `DATABASE_URL=… pnpm exec turbo run test:queue-notify --filter=@nessie/runtime --concurrency=1`.

## Sweep locking

Every periodic job chooses one primitive (document which in a comment) so N replicas do not run it N times:

| Primitive | When to use | Contract |
| --- | --- | --- |
| Conditional `UPDATE` | Single-row/set state sweep | Compare-and-set on `claimed_at`/`status`; act only on returned rows. |
| `FOR UPDATE SKIP LOCKED` | Independent batched rows | Per-row lease per batch item. |
| Window-bucketed key | Periodic enqueue | Put window (e.g. `…:2026-09-05`) in idempotency key. |
| `withSweepLock` | Indivisible walk | `withSweepLock(pool, name, fn, options?)` in `packages/db/src/sweep-lock.ts` → `{ ran: true, result }` or `{ ran: false }`. |

- **`withSweepLock` invariants:** Uses `pg_try_advisory_lock(hashtextextended(name, 0))` (skip on contention or `options.acquireTimeoutMs` 10s pool wait — never blocking `pg_advisory_lock`). Session-scoped on one dedicated `pg` `Pool` client (never `PrismaClient`, never xact lock — prevents body outliving lock); `fn` runs on caller's ordinary client. `finally` runs `pg_advisory_unlock`; failed unlock calls `client.release(err)` to destroy the connection. Pass existing pools (`api/src/index.ts` realtime hub pool, `worker/src/index.ts` pool) rather than opening new pools.
- **Known un-locked sweeps:** `maybeSyncRegistry` (`worker/src/control/registry-sync-sweep.ts:89-132`), four API maintenance sweeps (`api/src/services/api-maintenance.ts:44-63`), `realtime_events` prune (`packages/runtime/src/realtime.ts:170,380-391`), `sweepStrandedReconciliations` (`worker/src/control/automatic-membership/revalidate.ts:97-110`).

### A queue consumer claims because it was told, never on a clock

- **No empty-claim polling:** Every writer making a job claimable notifies `nessie_queue` in the same statement/tx: `enqueueQueueJob`, `enqueueRunExecution` (`RETURNING pg_notify(...)`), `nack` back to `pending`, and `notifyQueueTopic` (`@nessie/db`) for Prisma writers.
- **`PgQueueProvider` (`packages/runtime/src/queue-subscription.ts`):** Claims at start, on topic notification, on `LISTEN` reconnect (`pg-listener.ts`, `onReconnect`; probes every 30s), on DB-clock timer for earliest delayed job, and immediately after any non-empty claim. Idle otherwise.
- **Recovery sweep:** `PgQueueProvider.reconcile()` via `startQueueReconcileSweep` (`worker/src/lifecycle.ts`, every 60s) wakes local subscribed topics with due `pending` rows or expired `processing` rows (>300s lock TTL) having attempts left. Writers skipping `notifyQueueTopic` pay up to 60s latency.
- **Concurrency:** Subscriptions claim up to `concurrency` slots (each held job keeps own lock renewal, drain signal, single settle). `run.execute` and `orchestrate.decide` use `NESSIE_WORKER_RUN_CONCURRENCY` (default `4`); all other topics use `1`.
- **Regression test contract:** Wait for both live `LISTEN` AND observed empty startup claim before inserting an unannounced row (wrap real pool query; no readiness-only prod API or sleep). Gate: `test:queue-notify`.

## Idempotent enqueue and claims

- Every enqueue carries an external-fact `idempotency_key` (`packages/db/src/queue.ts:24-49`, e.g. delivery id, `run:<id>`, `mailbox:<messageId>`), or the handler is idempotent via unique constraint (documented in comment). Known gap: `board-source-apply.ts:148-231` + `api/src/routes/board-sources/webhooks.ts:43-53`.
- **Ack fast, preserve synchronous validation:** HTTP receivers (`board-sources/webhooks.ts`, `comms-webhooks.ts`, `POST /api/v1/workflows/events`, `POST /api/triggers/webhook`, DeepSignal insight receiver) validate/route synchronously, enqueue fan-out, and return handle (`dedupeKey` / `insightId` + `existing`). `trigger-intake.ts` runs `resolveTriggerFireReadiness` before enqueue (409 preserved).
- **Resolvable handles:** Handlers recheck permission at claim time. Claim-time trigger refusal writes terminal `skipped` delivery under promised `dedupeKey` with `TriggerFireSkipReason` (`trigger_paused`, `agent_not_bound`, `workflow_installation_not_ready` in `@nessie/schemas`; deleted trigger cascades to 404). DeepSignal rechecks `resolveEnabledExternalTeam` (`enabled: true`) before writes.
- **Stateful side-effect claim (separate from log):** Redelivered job rows require claiming before effect. Example: `push_send_claims` (separate from outcome log `push_deliveries`; `worker/src/control/push-send-claim.ts`, unique `(organization_id, notification_key, endpoint_key)`, `notification_key` mirrors enqueue key e.g. `push:message:<id>`, states `sending`/`sent`, full spec [docs/web-push.md](../../web-push.md)). Loser skips and succeeds. Confirm → permanent `sent`; definite failure/throw → delete to retry; stale `sending` taken over via atomic `INSERT … ON CONFLICT DO UPDATE … WHERE` with horizon between longest legitimate attempt and 300s queue lock TTL. Reap permanent rows (`worker/src/control/push-claim-sweep.ts`).

## Resumability, fencing, and crash recovery

- **Fenced claim:** `claimRunExecution` (`@nessie/db`, `run-claim.ts`) locks run row `FOR UPDATE` in a CTE, checks `runs.*` post-wait, sets `runs.executor_token` (`EXECUTOR_TAKEOVER_MS` + predicates in `run-recovery.ts`). Stop already requested → `cancel_requested` via `cancelRunAtClaim` (except task sets, which settle paused).
- **Crash checkpoint (`worker/src/run/execute/crash-checkpoint.ts`):** Persists on `run_checkpoints` (separate columns from model-written note, unique `run_id`) at every loop boundary, before each tool batch, and as each tool settles: transcript, iteration, accumulator, spend/wall-clock, compaction/loop/circuit-breaker/retry counters, settled tool results, dispatching batch. Writes lock `runs` `FOR NO KEY UPDATE` in a CTE and fence on `runs.executor_token` (clearing fenced identically unless status set outside execution). Persists are serialized so concurrent tool settlements keep all N results.
- **Tool-effect ledger (`worker/src/run/execute/tool-effect-ledger.ts`):** `run_tool_effects` unique `(run_id, tool_call_id)` commits `dispatched` **alone before** call runs. Fast path: crash checkpoint wraps ledger (in-memory hit skips query). Durable lookup:

| State | Meaning & action |
| --- | --- |
| No row | Never started; commit `dispatched` and run. |
| `completed` / `failed` | Tool returned; replay recorded result without re-authorizing or re-running. |
| `dispatched` / `interrupted` / unknown | Unsettled or threw (even pre-transport); **never retry**. Return unknown-outcome result to model. |

- **Key & scope rules:** Empty `tool_call_id` runs unclaimed; reused id with mismatched `tool_name` reports collision and refuses to run. Claimed: non-`safe` builtins in `EFFECTFUL_TOOL_CATEGORY_IDS` (`@nessie/schemas`), approval-gated tools, and all MCP/HTTP-connector/executor dispatches. Read-only, tool-spec meta tool, and agent workspace tools excluded.
- **Live dispatch identity:** Check `externalDispatchPredicate` against live `mcpView.handledNames` + `executorToolset.handledNames` (`worker/src/run/execute/agent-loop.ts`; never setup snapshot; `ToolCatalog` activation separate from external identity). Strip provider namespace prefix (`default.`, `functions.`) with `normalizeToolName` before lookup (`EFFECTFUL_BUILTIN_TOOL_IDS`; e.g. `default.executor_mcp_call`, `default.send_message`); store raw name in row.
- **`delegate` and `spawn_subtask`:** Both are non-`safe` under `agents` category so parent call is claimed. `delegate` stores digest (`DELEGATE_BUDGET`, truncated at `MAX_TOOL_RESULT_CHARS` on replay; cap `NESSIE_MAX_DELEGATES_PER_RUN` = 16 via `createDelegateGate`; sub-agent calls inside `runDelegate` pass `'sub-agent'` to `authorizeSubAgentTool` and aren't individually ledgered). `spawn_subtask` (`runSpawnSubtaskTool`, `worker/src/run/subtask-tools.ts`, queue key `subtask:<parent run>:<child agent id>`, `ON CONFLICT DO NOTHING` ineffective on fresh UUID) has no per-run cap; recursion bounded by `SUBTASK_CHILD_DENIED_TOOL_IDS` (`worker/src/run/tool-policy.ts`, checks `parentAgentId`) plus `maxToolCalls`/`maxIterations`.
- **Retention & guarantees:** `updateRunStatus` deletes `run_tool_effects` + crash state on terminal/suspended transitions (`ON DELETE CASCADE` backstop). Makes ambiguity durable/visible (not exactly-once); re-entered batch may emit duplicate `agent.tool.start`/`end` (`ToolCall`) telemetry.
- **In-place resume & drain:** Pre-claim `running` status triggers `executeRunJob` crash-state load. On `handler(job, { signal })` abort in `runAgenticLoop`, in-flight step gets `NESSIE_RUN_DRAIN_GRACE_MS` (default `5s`), then throws `RunDrainedError`, keeps `running`, clears token/heartbeat, nacks `worker_drain` (announces topic). Lapsed invocation lease closed unknown w/ full liability; inference re-asked, tool never re-dispatched ([run budgets](../tech-and-run-budgets.md)).
- **Intentional retry:** Non-final `FatalToolExecutionError` keeps `running` + checkpoint/effects, stops heartbeat, clears token via fenced `handBackRunExecution` before rethrow. If hand-back UPDATE fails, `QueueRetryAfterError` delays pending past 2-minute takeover window (does not burn attempt).
- **Completion commit + follow-up:** Answer (or rolling-watch fold), reply bookkeeping, `completed` run, done task, idle agent, and keyed `run.completion.followup` commit together. Follow-up replays plan/delegation/workflow completion, cleanup, realtime (keys include org/channel/thread/run; advisory lock checks payload+audience match; old follow-up never idles newer run). Ambiguous `COMMIT` reads back completed run + follow-up before failing (unavailable readback → delayed retry). Parent workflow continuation, mention alerts, and reply pushes use stable keys and retry transient errors (memory enqueue retries infra failures only). `sweepPendingThreadMessages` stays independent.
- **Out-of-process reaper + own claim:** Example `run_document_sessions` (`worker/src/control/document-session-reaper.ts`, `run/execute/document-session-claim.ts`). Reap by liveness (`claimRunForExecution` takeover window), never age; skip `pending`, `waiting_approval`, `waiting_input`, and `running` with NULL heartbeat. Mark `failed` / `errorReason: 'executor_lost'`; ordered bounded batch with per-row `try`/`catch`. Fence writes on `claim_token` matching live `runs.executor_token` (never status `'saving'`); keep completed side-effect pages/attachments.
- **Known open debt:** `drainQueueSubscriptions` (`worker/src/lifecycle.ts`) fires per-job `AbortSignal` at drain deadline (via `subscription.abandon`) and closes pool without awaiting `subscription.done`. Fix requires aborting a handler `AbortController` at drain start and awaiting `subscription.done`.
