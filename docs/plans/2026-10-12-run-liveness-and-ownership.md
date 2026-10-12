# Run liveness: every active run has an owner, every wait has a bound

Status: plan, 2026-10-12. Contract for the implementation tranches below.
Supersedes two patch attempts (#1241 and the `claude/resume-after-interrupted-call`
branch), both rejected by an adversarial review (Codex Sol and Opus, independently
converging) as patches that leave the cause in place.

## What happened

Two production incidents on 2026-10-12, same class: an agent showed online,
a person wrote, nothing ever answered, and Stop did nothing.

1. **A run stuck `running` forever.** A deploy recreated the worker while a run
   was inside an executor tool call. The call's root-budget reservation stayed
   `reserved`. Every later claim took the run over, `assertPhysicalRunResumeSettled`
   refused to resume while a same-run reservation was unsettled (`GOAL_CAPACITY_HELD`),
   `rethrowRootBudgetAdmission` turned that into `QueueRetryAfterError(1 s)`, and a
   retry-after nack raises the job's own `max_attempts`. 577 attempts in twenty
   minutes, forever, about one claim and several database round trips every two
   seconds. The person pressed Stop: `cancel_requested_at` was written and never
   read, because cancellation is observed only inside the agentic loop and the
   resume never reached it.
2. **A run stuck `pending` forever.** `loadRunContext` threw on all three attempts;
   the job went `dead`; the run stayed `pending`. `pending` is an active thread
   status, so every later message in that (agent, thread) was parked in
   `run_thread_pending_messages` behind a run that would never execute. Ten hours.

## Root causes

- **R1 — No ownership invariant.** Nothing guarantees an active run (`pending`,
  `running`, `waiting_approval`, `waiting_input`) has something that can advance or
  end it. Each exit path has to remember; several do not (context-load failure,
  `loadRunContext → null` acked while the run stays `pending`, a failure path that
  throws before its terminal write, a final-attempt worker death, a lost queue lock,
  a drain that abandons the job). The only check is an advisory smoke assertion
  (`worker/test-harness/smoke-multi.ts`, "every unfinished run still holds a live lease").
- **R2 — Unbounded retry.** `PgQueue.nack` with `retryAfterMs > 0` increments
  `max_attempts` ("does not consume retry budget"). Any persistent condition behind a
  `QueueRetryAfterError` loops forever. Commit 17f65c84f reused the transient
  contention code `GOAL_CAPACITY_HELD` for "wait for the predecessor's receipt", a
  condition that is permanent when the predecessor process is gone.
- **R3 — Reservations have no owner.** A root-budget reservation carries no executor
  token, timestamp or bound, and settles are not fenced. A takeover cannot tell a
  predecessor still finishing in-process (the drain gives an in-flight call 5 s of
  grace, then abandons it, still running) from one whose process died. It either
  waits forever (incident 1) or, if changed to give up, fails a run the design
  promises to resume in place. `unknown` has no exit: one `unknown` reservation
  blocks every later reservation on its root, including a whole delegation tree or
  an Outcome Job, permanently.
- **R4 — Drain consumes failure attempts.** A drain hand-back nacks without delay, so
  each deploy that catches a run spends one of its three attempts; the third kills
  the job and leaves the run `running` with nothing to claim it.
- **R5 — Stop is cooperative only.** The API writes `cancel_requested_at` for a
  `running` run and relies on a live loop to see it.
- **R6 — Terminal writes are scattered.** `updateRunStatus` + `cleanupTerminalRun`
  (fence, crash state, effect claims, to-dos, cloud browsers, the 👀 marker,
  realtime, thread drain) are bypassed by direct status writes: the API cancel of
  `pending`/`waiting_*` runs, `failDelegationSetup`, the `admitDelegationRun` catch,
  card and approval expiry, task sets.
- **R7 — Pre-loop failures are silent.** A run that fails before its loop leaves no
  message; a persistent cause (an agent's core instruction home unreadable) fails
  every later run the same silent way.

## Invariants (what the code must make impossible to violate)

- **I1 Ownership.** Every run in an active status has exactly one of: a live executor
  claim (`executor_heartbeat_at` fresher than the takeover window), a live
  `run.execute` job linked to it by a typed column (`pending`, `processing`,
  `budget_held`), or, for `waiting_*`, a live continuation (open card/approval). A run
  with none is *ownerless* and is terminalized within a bounded time.
- **I2 One terminalizer.** A run reaches a terminal status only through
  `terminalizeRun`. Nothing else writes a terminal run status. A lint ratchet enforces it.
- **I3 Every wait is bounded.** No queue retry and no takeover wait can repeat without
  an absolute bound recorded durably; past the bound the handler takes the terminal
  path with a notice.
- **I4 Infrastructure events do not spend failure attempts.** Drain and takeover
  requeues release the job without consuming an attempt; they are bounded separately.
- **I5 Reservations are owned and reconcilable.** Each reservation names its owner
  (executor token) and its bound. Settlement requires the owner while `reserved`.
  A takeover reconciles reservations of other owners from durable evidence, or at
  the bound, and then resumes in place. `unknown` has a reconcile action.
- **I6 Stop always ends the run.** With a live owner, Stop is cooperative and bounded;
  with none, Stop takes ownership and terminalizes immediately.
- **I7 Failures are visible.** Every terminal failure posts a notice in the thread the
  run belongs to; a persistent configuration cause raises the owner's capability-health
  alert once per transition.

## Design

### D1 Typed run ↔ job link (R1, scale)

- `queue_jobs.run_id uuid NULL`, set by `enqueueRunExecution`
  (`packages/db/src/queue.ts`, the single chokepoint) and every other insert of a
  `run.execute` row (the `budget_held` insert in the same file). Partial index
  `(run_id) WHERE run_id IS NOT NULL AND status IN ('pending','processing','budget_held')`.
- Migration backfills `run_id` from `payload->>'runId'` for live rows only (dead/done
  rows are history).
- All readers that matched `payload.path ['runId']` (`worker/src/control/run-credit-budget.ts`,
  `api/src/services/held-run-credit-budgets.ts`, `packages/team-admin/src/goal-assignment.ts`)
  switch to the column.

### D2 One terminalizer and a durable terminalize job (R6, I2, I7)

- `terminalizeRun(runId, { outcome: 'failed' | 'cancelled' | 'completed', noticeKey?, fence })`
  in the worker, needing only the run id: loads the minimal context itself (agent,
  thread, task, reply root), posts the notice (cancel uses the existing stop notice),
  performs every obligation `updateRunStatus` + `cleanupTerminalRun` performs today,
  persists ledgered invocations it can find (crash checkpoint), releases or settles
  this run's reservations (D5), drains the thread, publishes realtime, idempotent.
- Callers outside a live execution (API Stop, the reaper, expiry, delegation
  admission) never write status: they **take ownership** with the same predicate as
  `claimRunForExecution` (a conditional UPDATE rotating `executor_token` to a
  terminalize token) and enqueue `run.terminalize` in the same transaction. The worker
  handles that topic with `terminalizeRun`. Ownership transfer makes Stop, reaper and
  a racing claim mutually exclusive.
- Lint ratchet (root `pnpm lint` script, like `lint-layers`): a terminal `status`
  write to `runs` outside the lifecycle module fails the build.

### D3 Ownership reaper (R1, I1)

- Driven from the runs side: partial index on `runs(status, updated_at)` for active
  statuses. Selects active runs older than the takeover window with no live claim,
  no live job (D1 column) and, for `waiting_*`, no live continuation; takes ownership
  (D2) and enqueues `run.terminalize`: `cancelled` when Stop was requested, otherwise
  `failed` with the notice for the cause it can infer (dead job → its last error class).
- Every replica may run it: ownership transfer is the conditional UPDATE, so two
  reapers terminalize once. `withSweepLock` bounds concurrent scans; per-row isolation;
  its own interval (60 s), separate from the pending-message drain sweep. `EXPLAIN` it.
- The run-job handler must never acknowledge a job while its run is active and has no
  live claim: every exit returns a typed disposition (terminal, suspended with a live
  continuation, held by a live executor, deferred within bound, retrying within bound).

### D4 Bounded queue waits and attempt accounting (R2, R4, I3, I4)

- Split the queue job's counters: `attempt` stays the claim fence; failure attempts
  are counted separately with a fixed ceiling; a retry-after deferral sets
  `available_at` and keeps a durable `defer_deadline` (first deferral time + topic
  bound) instead of growing `max_attempts`.
- A drain/lock-loss hand-back releases the job (`release`) without spending a failure
  attempt; releases are bounded by their own counter so a run that crash-loops a worker
  still ends.
- Past any bound the job dead-letters; for `run.execute` the run is ownerless and D3
  terminalizes it with a notice. `GOAL_CAPACITY_HELD` is not used for a takeover wait.

### D5 Reservation ownership and takeover reconciliation (R3, I5)

- Reservation gains `ownerToken` (the executor token that reserved it) and
  `reservedAt` + `boundMs` (the call's deadline: local attempt deadline, tool active
  bound, inference timeout). Settlement with a different token while `reserved` is
  refused; a late settle from a fenced predecessor is recorded only as evidence.
- On takeover (claim with `priorStatus = 'running'`), each reservation owned by another
  token is reconciled from durable evidence, else waited on **within its bound**, then
  settled conservatively:
  - inference: token ledger event or local-inference receipt → `confirmed` with actual
    usage; a local attempt still `leased`/`accepted` → the resumed loop re-dispatches the
    same deterministic invocation and attaches to it; neither, past the bound →
    `confirmed` at the reserved amount (bounded liability, not `unknown`).
  - tool: effect ledger `completed` → replay the stored result; dispatched without a
    receipt → the existing unknown-outcome tool result is given to the model and the
    reservation is settled at its bound. The effect is never repeated.
  - the run then **resumes in place**, as the durability standard promises.
- `unknown` reconciliation: the same reconciler runs for `unknown` reservations
  (provider errors, executor unknown outcomes); evidence → `confirmed`, otherwise at the
  bound. A root is blocked only while a reconcile is genuinely pending, never forever.
- Terminal cleanup keeps the tool-effect record while any reservation for it is
  unreconciled, so a restart cannot repeat a dispatched effect.

### D6 Stop (R5, I6)

- API cancel: if the run has a live claim → set `cancel_requested_at` (cooperative);
  the loop already aborts in-flight inference/tool calls on cancel (verify; make it so
  if not) and must finish within the drain grace. If no live claim → take ownership and
  enqueue `run.terminalize(cancelled)` (D2). `pending` and `waiting_*` use the same path,
  replacing the direct status writes.
- `claimRunForExecution` treats `cancel_requested_at` as terminal: the claim converts to
  terminalize instead of executing.

### D7 Pre-loop failures (R7, I7)

- A context-load failure is classified: transient (database/network) → deferred retry
  within bound; permanent (core instruction home unreadable, missing task/message) →
  terminalize with a notice on the first attempt, and raise the agent owner's
  capability-health alert (`docs/standards/capability-health-alerts.md`) for the
  persistent cause, once per transition.

## Tranches (one agent each, own worktree and branch from this plan's branch)

1. **Queue** — D1 and D4: migration, `run_id` column + index + backfill, enqueue
   chokepoint, readers switched, failure/defer/release counters, `release` for drain and
   lock loss, bounded defer. Owns `packages/runtime/src/queue*.ts`,
   `packages/db/src/queue.ts`, the migration, the three readers.
2. **Lifecycle** — D2, D3, D6, D7: `terminalizeRun`, `run.terminalize` topic, ownership
   transfer helper, reaper, run-job typed dispositions, API Stop, claim-converts-cancel,
   pre-loop classification + notice + alert, lint ratchet, replacing every direct
   terminal write. Starts after tranche 1's column lands.
3. **Budget** — D5: reservation owner/bound, fenced settlement, takeover reconciliation
   from evidence, resume in place, `unknown` reconciliation, effect-record retention.
   Owns `packages/team-admin/src/goal-budget.ts` and its worker callers.

## Verification (must be real, not helper-level)

Through the real `PgQueueProvider` and `executeRunJob`, against Postgres:

1. Kill a worker mid tool call and mid local inference with no receipt ever arriving:
   the run resumes in place or ends within N claims and bounded time; queue attempts
   stay bounded; Stop pressed meanwhile ends it.
2. A drain whose predecessor delivers a late receipt: one effect, one provider call,
   resume in place (the existing `run-crash-resume` tests keep passing).
3. Context load failing on every attempt: the run ends with a notice, the owner alert
   fires once, the next message starts a run.
4. Three drains of one run: the job is not dead-lettered.
5. An injected failure inside the failure path: the run still ends (reaper).
6. A `running` run whose final job dead-letters: the reaper ends it; Stop on it ends it.
7. Two reapers on two Prisma clients racing a fresh enqueue: one terminalization, the
   live job untouched.
8. `EXPLAIN (ANALYZE, BUFFERS)` of the reaper and of reconciliation at realistic volume.
9. The smoke-multi ownership assertion becomes blocking.

Docs updated in the same change: `docs/standards/horizontal-scaling/work-durability.md`,
`docs/standards/tech-and-run-budgets.md`, `docs/standards/agent-voice.md` (stop and
failure notices), this plan moved to `docs/done/` when shipped.

## Production repair for the two runs stuck today

Once tranches 1–3 are deployed, the reaper and takeover reconciliation end both runs
without a manual write: the `running` run with Stop requested is cancelled; the
`pending` run behind a dead job is failed with a notice and its thread drains.
