# Run liveness: every active run has an owner, every wait has a bound

Status: plan, 2026-10-12, revision 2 (after an adversarial review of revision 1 by Opus;
Codex Sol's review is folded in when it lands). Contract for the tranches below.
Supersedes two patch attempts (#1241 and the `claude/resume-after-interrupted-call`
branch), rejected by Codex Sol and Opus independently as patches that leave the cause.

## What happened

Two production incidents on 2026-10-12, same class: an agent showed online, a person
wrote, nothing ever answered, and Stop did nothing.

1. **A run stuck `running` forever.** A deploy recreated the worker while a run was inside
   an executor tool call. The call's root-budget reservation stayed `reserved`. Every later
   claim took the run over, `assertPhysicalRunResumeSettled` refused to resume while a
   same-run reservation was unsettled (`GOAL_CAPACITY_HELD`), `rethrowRootBudgetAdmission`
   turned that into `QueueRetryAfterError(1 s)`, and a retry-after nack raises the job's own
   `max_attempts`. 577 attempts in twenty minutes, forever. Stop wrote
   `cancel_requested_at`, which only a live loop reads; the resume never reached it.
2. **A run stuck `pending` forever.** `loadRunContext` threw on all three attempts; the job
   went `dead`; the run stayed `pending`, an active thread status, so every later message in
   that (agent, thread) was parked behind a run that would never execute. Ten hours.

## Root causes

- **R1 No ownership invariant.** Nothing guarantees an active run (`pending`, `running`,
  `waiting_approval`, `waiting_input`) has something that can advance or end it; each exit
  path must remember, and several do not (context-load failure; `loadRunContext → null` and
  a missing trigger message acked while the run stays `pending`; a failure path that throws
  before its terminal write; final-attempt worker death; lost queue lock; a drain that
  abandons the job). The only check is an advisory smoke assertion.
- **R2 Unbounded retry.** `PgQueue.nack` with `retryAfterMs > 0` increments `max_attempts`.
  Commit 17f65c84f reused the transient contention code `GOAL_CAPACITY_HELD` for "wait for
  the predecessor's receipt", which is permanent when the predecessor process is gone.
- **R3 Reservations have no owner.** No executor token, timestamp, bound or evidence
  reference; settles are not fenced. A takeover cannot tell a predecessor still finishing
  in-process (the drain gives an in-flight call 5 s, then abandons it while it keeps running)
  from a dead one. `unknown` has no exit and blocks its whole root (a delegation tree, an
  Outcome Job) for good; every provider error response settles as `unknown` today.
- **R4 Drain consumes failure attempts.** A drain hand-back nacks with no delay, so each
  deploy that catches a run spends one of its three attempts.
- **R5 Stop is cooperative only.** The API writes a flag for a `running` run and relies on a
  live loop to read it.
- **R6 Terminal writes are scattered.** `updateRunStatus` + `cleanupTerminalRun` are bypassed
  by direct status writes: API cancel of `pending`/`waiting_*`, `failDelegationSetup`, the
  `admitDelegationRun` catch, card and approval expiry, task sets.
- **R7 Pre-loop failures are silent**, and a persistent cause fails every later run silently.
- **R8 The claim is not a compare-and-set.** `claimRunForExecution`
  (`worker/src/run/execute/lifecycle.ts`) decides on `prior.*` from a CTE snapshot; when it
  waits on the row lock, Postgres re-checks only `runs.id = prior.id`, so a run cancelled or
  claimed meanwhile is claimed again. Today a Stop on a queued run can be overwritten by a
  concurrent claim.
- **R9 Liveness is a timer, not progress.** The executor heartbeat runs independently of the
  loop; a run wedged on an await that never settles holds a fresh claim for ever and never
  reads Stop.
- **R10 Pre-claim code writes terminal state unfenced.** `run-job.ts` admission steps run
  before the claim; their failures and quiet cancellations write status without a fence and
  without clearing `executor_token`, so a redelivered job can fail a run a live executor still
  holds, which that executor then completes.

## Invariants

- **I1 Ownership.** Every active run has at least one live owner of a registered kind:
  - an executor claim: heartbeat inside the takeover window, and no cancel request older than
    the Stop bound;
  - a live job of its execution topic linked by `queue_jobs.run_id` (`run.execute`:
    `pending`, `processing`, `budget_held`; a task set's current attempt);
  - for `waiting_*`, the typed wait its suspension recorded (`runs.wait_kind`, `wait_ref`,
    `wait_expires_at`), still open and unexpired.
  Owner kinds are an enumerated registry. A run whose kind the reaper does not know is
  reported, never reaped.
- **I2 One terminal commit.** A run reaches a terminal status only through
  `commitRunTerminal(tx, runId, { outcome, notice, guard })` in `@nessie/db`: one conditional
  statement guarded by the caller's executor token or by the shared no-live-owner predicate.
  It nulls `executor_token`, closes the run's open cards, approvals and waits, and enqueues the
  keyed `run.terminal.followup:<runId>` in the same transaction. Completion's existing commit
  becomes its success arm. A lint ratchet enforces it now; a `runs` trigger rejecting terminal
  transitions outside it lands once every writer has migrated.
- **I3 Every wait is bounded.** No queue requeue or takeover wait repeats without an absolute
  bound recorded durably; past it the job dead-letters with a typed class and I1 ends the run.
- **I4 Infrastructure requeues do not spend failure attempts**; they are bounded by lack of
  progress, not by count.
- **I5 Reservations are owned and reconcilable.** Each reservation records the reserving
  executor token (captured at reserve time), `reservedAt`, and an evidence reference set at
  dispatch. Settling a `reserved` row requires that token; a late settle from any other token is
  recorded as evidence only. Reconciliation touches only this run's own reservations
  (`inference:<runId>:`, `tool:<runId>:`), never a sibling's on a shared root.
- **I6 Stop ends the run within T_stop** (drain grace + 30 s). With a live owner, the heartbeat
  carries the cancel flag to the executor, which aborts in-process; past T_stop, or with no live
  owner, Stop commits the terminal itself and fences any executor.
- **I7 Failures are visible by policy.** Every terminal commit names its notice: a key (posted
  under the run's access-basis restrictions) or `quiet` with a reason (deleted agent, PA
  presence, deactivated private owner, DeepWater handoff). A persistent configuration cause
  raises the owner's capability-health state once per transition, with a named surface and an
  explicit recovery action.

## Design

### D0 The claim becomes a true compare-and-set (R8)

`claimRunForExecution` locks the row (`FOR UPDATE` in the `prior` CTE, or conditions on
`runs.*`). It and `commitRunTerminal`'s no-live-owner guard share one SQL predicate module.
A claim that finds `cancel_requested_at` commits the run `cancelled` instead of executing it.
Proven by a two-session barrier test (`docs/standards/testing.md`).

### D1 Typed run ↔ job link (R1, scale)

- `queue_jobs.run_id uuid NULL`, filled by a `BEFORE INSERT` trigger for
  `topic = 'run.execute'` from `payload->>'runId'` (same pattern as the `run.execute` trigger in
  `20261007220000_context_policy_evolution`), so every writer of every deployed version is
  covered. Order: add column (with `lock_timeout`) → trigger → backfill live rows in the
  migration → batched backfill of history rows outside it.
- Index `(run_id) WHERE run_id IS NOT NULL`, `CREATE INDEX CONCURRENTLY` in its own migration
  (precedent `20260911140000_agent_message_history_keyset_index`).
- Readers (`worker/src/control/run-credit-budget.ts`, `api/src/services/held-run-credit-budgets.ts`,
  `packages/team-admin/src/goal-assignment.ts`) switch to the column after the history backfill.

### D2 One terminal commit with a durable follow-up (R6, R10, I2, I7)

- `commitRunTerminal` (I2) is the only terminal write. The API (Stop, card and approval
  expiry), the reaper, delegation admission, task sets, the worker failure and cancel paths and
  the pre-claim region of `run-job.ts` all call it inside their own transactions. No caller
  enqueues work that must run before the status is terminal. It mirrors the existing completion
  commit (`completion-commit.ts`, `run-completion-followup:<runId>`).
- The worker's `run.terminal.followup` handler, keyed and idempotent: notice (keyed message),
  invocation persistence from the crash state, reservation settlement (D5), every obligation of
  `cleanupTerminalRun`, realtime, then the thread drain. If it dies the run is still terminal;
  leftovers are retried by the reaper's follow-up arm.
- Nothing writes status before the claim except `commitRunTerminal` with the no-live-owner guard.

### D3 Ownership reaper and handler dispositions (R1, I1)

- Reads `runs` through `CREATE INDEX CONCURRENTLY … ON runs (created_at) WHERE status IN
  ('pending','running','waiting_approval','waiting_input')` (there is no `runs.updated_at`).
  Selects runs older than the takeover window with no live owner of any registered kind and
  commits the terminal via `commitRunTerminal`: `cancelled` if Stop was requested, else
  `failed` with the typed failure class persisted at dead-letter time. Once a minute, under
  `withSweepLock`, per-row isolation, separate from the pending-message drain sweep.
- Suspension: `applySuspendedState` (the single suspension chokepoint) persists the typed wait
  (`wait_kind`, `wait_ref`, `wait_expires_at`). Registered kinds: approval, card, Kelpie wait,
  outcome access block, pending input, app connection, generic worker, task-set attempt.
- The run-job handler never acknowledges while its run is active. A claim refused by a
  live-looking holder defers to `executor_heartbeat_at + takeover window` (bounded by no
  progress). Every non-terminal exit after a claim hands the claim back in `finally`.
- Reaper enabled only after the D1 trigger has existed for one full deploy and the backfill is
  complete, so a backlog enqueued by the previous generation is never mistaken for ownerless.

### D4 Bounded requeues and attempt accounting (R2, R4, I3, I4)

- Keep `attempt`/`max_attempts` and today's "add a slot" semantics for non-failure requeues, so
  old and new code agree during a rollout. Add `queue_jobs.requeue_until timestamptz`, set on the
  first non-failure requeue to a per-topic bound covering each topic's existing window
  (DeepWater brief actions 30 min).
- `nack` takes `kind: 'failure' | 'release' | 'defer'`. `release` is used by `RunDrainedError`,
  `abandon()` and lock loss; `defer` by `QueueRetryAfterError`. Past `requeue_until`, or after
  releases with no checkpoint progress, the job dead-letters with a typed class.
- `enqueued_at` remains the availability time.

### D5 Reservation ownership and takeover settlement (R3, I5)

- The draining executor settles the reservations it abandons in the same fenced statement as its
  hand-back. A takeover settles this run's remaining `reserved` rows immediately (the
  predecessor's claim is already proven stale); it never waits.
- Settlement from evidence: local-inference attempt receipt by its recorded reference →
  `confirmed`; an effect-ledger row → the tool answers from it as today. With no evidence → a new
  terminal, non-blocking state `abandoned` carrying the reserved tokens plus elapsed time.
  `confirmed` means a receipt.
- A still-live local-inference attempt of this run is adopted by `(run_id, live state)` and its
  reservation rekeyed; otherwise it is cancelled before re-dispatch, so the person's local slot is
  never held twice.
- Provider error responses settle `unused` or with the reported usage; `unknown` only for a
  transport loss after sending. `reserveRoot*` reconciles `unknown` rows inline under the root
  lock, so no root is blocked without a running reconciliation.
- Expand then contract: release N's `Reservation`/`Budget` schema (`.strict()` today) accepts the
  new optional fields; release N+1 writes them.
- The run then resumes in place, as `work-durability.md` promises.

### D6 Stop (R5, R9, I6)

- The heartbeat `UPDATE` returns `cancel_requested_at`; on a flag the executor aborts the run's
  controller (no new polling). The API cancel tries `commitRunTerminal` with the no-live-owner
  guard and otherwise sets the flag; a cancel older than T_stop is committed by the reaper
  regardless of heartbeat.
- `pending` and `waiting_*` cancels use the same commit, replacing the direct writes.

### D7 Pre-loop failures (R7, I7)

- A context-load failure is classified: transient (database, network) → `defer` within bound;
  permanent (core instruction home unreadable, missing task or message) → `commitRunTerminal`
  with a notice on the first attempt.
- The persistent cause raises the agent owner's capability-health state
  (`docs/standards/capability-health-alerts.md`) on the agent page with a "Check again" recovery
  action; no automatic clearing.

## Tranches

0. **Contract (orchestrator, before any branch starts):** the shared ownership and
   compare-and-set SQL; `commitRunTerminal` and the follow-up payload plus the notice policy; the
   `nack` kinds and handler-visible attempt fields; Reservation v2 and the settle signature; the
   owner-kind registry and wait columns; every migration, in order; the split of `run-job.ts`
   (on the max-lines allowlist at 508) into admission, claim and dispositions modules; the list
   of tests whose contract changes.
1. **Queue** — D1, D4: migrations and trigger, `run_id` readers, `nack` kinds, `requeue_until`,
   typed dead-letter class. Owns `packages/runtime/src/queue*.ts`, `packages/db/src/queue.ts`,
   the migrations, the three readers.
2. **Lifecycle** — D0, D2, D3, D6, D7: compare-and-set claim, `commitRunTerminal`, follow-up
   handler, reaper, dispositions, wait columns at `applySuspendedState`, API Stop, cancel via
   heartbeat, pre-loop classification and health state, lint ratchet, every direct terminal write
   replaced. Starts after tranche 1's API and migrations merge.
3. **Budget** — D5: Reservation v2 (tolerant reader first), owner token at reserve, fenced
   settle, `abandoned`, provider-error settlement, inline `unknown` reconciliation, local attempt
   adoption. Starts in parallel on `goal-budget.ts`, `run-inference.ts`, `root-tool-admission.ts`;
   its takeover and hand-back hooks land after tranche 2.

Deploy order: expand migrations and trigger → tolerant reservation reader → lifecycle →
reservation writers → reaper enabled → `runs` terminal-write trigger.

## Verification

Through the real `PgQueueProvider` and `executeRunJob`, against Postgres:

1. Kill a worker mid tool call and mid local inference with no receipt ever arriving: the run
   resumes in place or ends within N claims and bounded time; queue attempts stay bounded; Stop
   pressed meanwhile ends it.
2. A drain whose predecessor delivers a late receipt: one effect, one provider call, resume in
   place. Contracts that change and must be rewritten deliberately:
   `worker/test/db/run-crash-resume.test.ts` (no `QueueRetryAfterError`; the hand-back settles
   liability; unknown no longer fails the run), `worker/src/run/execute/root-technical-admission.test.ts`,
   `packages/runtime/test/queue-settle-fence.test.ts`, `worker/test/db/worker-drain.test.ts`,
   `api/test/run-lifecycle.test.ts`.
3. Context load failing on every attempt: the run ends with a notice, the owner's health state is
   raised once, the next message starts a run.
4. Three drains of one run: the job is not dead-lettered.
5. An injected failure inside the failure path: the run still ends.
6. A `running` run whose final job dead-letters: the reaper ends it; Stop on it ends it.
7. Two reapers on two Prisma clients racing a fresh enqueue: one terminal commit, the live job
   untouched.
8. A claim and a Stop/terminal commit held at the row lock: exactly one wins.
9. A pre-migration-style insert without `run_id` and a backlog older than the takeover window:
   never reaped.
10. Task-set runs and every wait kind: never reaped while their owner is live.
11. A wedged executor with a live heartbeat: Stop ends the run within T_stop.
12. A redelivered job whose pre-claim admission fails while a live executor holds the run: the run
    is not terminalized.
13. `EXPLAIN (ANALYZE, BUFFERS)` of the reaper and of reconciliation at realistic volume, attached
    to the PR. A deterministic database test of the ownership invariant replaces relying on the
    advisory smoke check.

## Database load

The reaper scans only the active-run partial index once a minute under `withSweepLock`. Cancel
delivery rides the existing heartbeat; nothing polls per run. Reconciliation reads only at
takeover. `queue_jobs` has no retention, so every new index grows for ever: a retention for
`done`/`dead` jobs follows once the readers that treat it as history move off it
(`goal-assignment.ts`, `agent-communications.ts`, `held-run-credit-budgets.ts`).

Docs updated in the same changes: `docs/standards/horizontal-scaling/work-durability.md`,
`docs/standards/tech-and-run-budgets.md`, `docs/standards/agent-voice.md`; this plan moves to
`docs/done/` when shipped.

## Acceptance: recovery on deploy, no manual step

No stuck run is repaired by hand; the deploy itself is the recovery test. Run `cc7bb41b`
(left `running` by a worker killed mid tool call on 2026-10-12, its reservation still
`reserved`, Stop requested at 11:53:46, retrying every ~2 s since) must end `cancelled`
automatically once the tranches are deployed, with its thread released and no further claims
in the worker log. Run `8390d254` (incident 2) was cancelled through the API before this rule
was set, so incident 2's recovery is proven by verification item 3 and by the first
production occurrence after deploy, not by a live leftover.
