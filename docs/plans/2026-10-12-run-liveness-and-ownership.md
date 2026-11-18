# Run liveness: every active run can always end, every wait has a deadline

Status: plan, 2026-10-12, revision 3. Folds in two independent adversarial reviews of
revision 1 (Codex Sol and Opus), whose findings converged. Contract for the tranches below.
Supersedes two rejected patch attempts (#1241 and the `claude/resume-after-interrupted-call`
branch).

## What happened

Two production incidents on 2026-10-12, same class: an agent showed online, a person wrote,
nothing ever answered, and Stop did nothing.

1. **A run stuck `running` forever.** A deploy recreated the worker while a run was inside an
   executor tool call; the call's root-budget reservation stayed `reserved`. Every later claim
   took the run over, `assertPhysicalRunResumeSettled` refused to resume while a same-run
   reservation was unsettled (`GOAL_CAPACITY_HELD`), `rethrowRootBudgetAdmission` turned that
   into `QueueRetryAfterError(1 s)`, and a retry-after nack raises the job's own `max_attempts`:
   577 attempts in twenty minutes, forever. Stop wrote `cancel_requested_at`, which only a live
   loop reads.
2. **A run stuck `pending` forever.** `loadRunContext` threw on all three attempts; the job went
   `dead`; the run stayed `pending`, an active thread status, so every later message in that
   (agent, thread) was parked behind a run that would never execute.

## Root causes

- **R1 No recovery invariant.** Nothing guarantees an active run has a path to a terminal state;
  each exit path must remember, and several do not (context-load failure; `loadRunContext → null`
  and a missing trigger message acked while the run stays `pending`; a failure path that throws
  before its terminal write; final-attempt worker death; lost queue lock).
- **R2 Unbounded retry.** `PgQueue.nack` with `retryAfterMs > 0` raises `max_attempts`; one
  `QueueRetryAfterError` type stands for contention, uncertain-commit verification and receipt
  waits alike, with no deadline. Commit 17f65c84f reused the contention code `GOAL_CAPACITY_HELD`
  for "wait for the predecessor's receipt", which is permanent once the predecessor is dead.
- **R3 Invocations have no owner or receipt state of their own.** A root-budget reservation lives
  in the strict `goal_budget_state` JSON with no executor epoch, deadline or evidence reference;
  settles are unfenced; `unknown` blocks the whole root (a delegation tree, an Outcome Job) for
  good; every provider error response settles as `unknown`.
- **R4 A planned drain spends a failure attempt.** A drain hand-back nacks with no delay, so each
  deploy that catches a run consumes one of its three attempts. (The other drain finding in
  `work-durability.md` — signalling only at the deadline — is already fixed in
  `queue-subscription.ts`; mark it resolved there.)
- **R5 Stop is cooperative only**, and has no deadline: a call that ignores abort keeps a fresh
  heartbeat for ever.
- **R6 Terminal writes are scattered**, each remembering a different subset of cleanup: API cancel
  of `pending`/`waiting_*`, card and approval expiry, continuation (`run-resume-core.ts`),
  delegation admission and cancellation (`agent-delegation-cancel.ts`), agent deletion
  (`agent-delete.ts`), goal stop (`goal-service.ts`), Outcome Job lifecycle
  (`outcome-job-lifecycle.ts`), task sets. Several are coupled multi-row transactions that must
  stay atomic.
- **R7 Pre-loop failures are silent**, and a persistent cause fails every later run silently.
- **R8 The claim is not a compare-and-set.** `claimRunForExecution` decides on `prior.*` from a
  CTE snapshot; after waiting on the row lock Postgres re-checks only `runs.id = prior.id`, so a
  run cancelled or claimed meanwhile is claimed again.
- **R9 Liveness is a timer, not progress.** The executor heartbeat runs independently of the loop.
- **R10 Pre-claim code writes terminal state unfenced**, so a redelivered job can fail a run a
  live executor still holds, which that executor then completes.

## Invariants

- **I1 Every active run has its state's recovery path** (not "an owner": a healthy running run has
  both a processing job and an executor epoch):

  | Status | Must have |
  | --- | --- |
  | `pending` | a live or reclaimable linked `run.execute` job (`queue_jobs.run_id`), or a registered non-queue starter (task-set attempt) |
  | `running` | one executor epoch (token + heartbeat), and a linked job that is `processing` with a valid lock or reclaimable within its failure budget |
  | `waiting_approval`, `waiting_input` | the typed open continuation its suspension recorded (`wait_kind`, `wait_ref`, `wait_expires_at`) |

  A "live" job excludes `dead`/`done` and a `processing` row whose lock expired at its last
  failure. `budget_held` counts as live only while its preparation is live; a held budget that
  needs re-authorization has its own deadline and surface. A run whose kind is not registered is
  reported, never repaired.
- **I2 One transactional terminal primitive.** Every terminal transition goes through
  `transitionRunTerminal(tx, input)` in `@nessie/db`, inside the caller's own transaction: one
  conditional status CAS plus the transaction-local coupled writes (approval/card/continuation
  closure, `executor_token = NULL`), and a keyed `run.terminal.followup:<runId>` outbox row for
  everything that may happen after commit (notice, crash-state invocations, invocation settlement,
  `cleanupTerminalRun`'s obligations, realtime, browser cleanup, thread drain). Completion keeps
  its answer transaction and calls the primitive. No executor-token transfer, no asynchronous
  status change. A lint ratchet now; a `runs` trigger once every writer has moved.
- **I3 Outcome precedence is fixed** in that primitive: `completed` beats a late Stop, expiry or
  reaper; an explicit Stop beats failure; among failures the first committed wins.
- **I4 Every wait has a database-clock deadline**: a deferred queue job carries the handler's
  reason and `expires_at`; a cancel carries `cancel_deadline_at`; an ownerless invocation carries
  `reconcile_after`. Past a deadline the state's recovery path fires.
- **I5 Planned drains are free; crashes are failures.** A planned drain release spends no failure
  attempt and has no release counter; a lock that expires because a worker died counts as a
  failure, as today.
- **I6 Invocations are owned, receipted and never replayed.** Each physical invocation is a row
  with its executor epoch, evidence key and state (`reserved`, `confirmed`, `unused`,
  `closed_unknown`). Settling `reserved` requires its epoch; a late settle from a fenced epoch
  enriches evidence only and never resumes, replays or changes a terminal outcome.
  `closed_unknown` keeps conservative liability, forbids replay, and does not block unrelated runs.
- **I7 Stop ends the run by its deadline.** Stop writes `cancel_requested_at` and
  `cancel_deadline_at` (drain grace + 30 s, database clock). A live executor learns it through the
  heartbeat and aborts in-process; at the deadline a watchdog CAS fences the executor epoch and
  terminalizes even with a fresh heartbeat; outstanding invocations become `closed_unknown`.
- **I8 Failures are visible by policy.** Interactive runs owed a reply post a notice in their
  thread; unattended runs record a delivery outcome and do not post repeating apologies
  (`failure.ts`); a persistent, actionable configuration cause raises the owner's capability-health
  state once per transition (`docs/standards/capability-health-alerts.md`). Quiet endings (deleted
  agent, PA presence, deactivated private owner, DeepWater handoff) say so explicitly.

## Design

### D0 Compare-and-set claim and the shared predicates (R8)

One predicate module in `@nessie/db` (`run-recovery.ts`) holds the state table above as SQL, the
claim CAS (conditions evaluated on the locked `runs` row: `FOR UPDATE` in the CTE, or conditions on
`runs.*`), and the terminal primitive's guards. A claim that finds `cancel_requested_at` commits
`cancelled` through the primitive instead of executing. Two-session barrier test.

### D1 Typed run ↔ job link (R1)

- `queue_jobs.run_id uuid NULL`, filled by a `BEFORE INSERT` trigger for `topic = 'run.execute'`
  from `payload->>'runId'` (pattern: `20261007220000_context_policy_evolution`), so the previous
  API generation, still serving while migrations run, is covered.
- Migrations: add column (with `lock_timeout`) → trigger → backfill live rows; history rows in a
  batched backfill outside the migration; `(run_id) WHERE run_id IS NOT NULL` with
  `CREATE INDEX CONCURRENTLY` in its own migration.
- New readers keep a `payload->>'runId'` fallback for one release; the three existing readers
  (`run-credit-budget.ts`, `held-run-credit-budgets.ts`, `goal-assignment.ts`) switch after the
  history backfill.

### D2 The terminal primitive and its follow-up (R6, R10, I2, I3, I8)

- `transitionRunTerminal(tx, { runId, outcome, notice, guard })` with `guard` = the caller's
  executor epoch, or a named recovery predicate from D0, or the expected waiting status for
  continuation/expiry. Returns whether it won; a loser writes nothing.
- Every site in R6, the worker failure/cancel paths and the pre-claim region of `run-job.ts` move
  to it, keeping their coupled writes in the same transaction.
- `run.terminal.followup` handler: keyed, idempotent, everything post-commit. If it dies the run is
  already terminal; the backstop sweep retries outstanding follow-ups.
- Nothing writes status before the claim except this primitive with a recovery guard.

### D3 Event-driven recovery with a bounded backstop (R1, I1)

- Prompt repair from transitions: dead-lettering a `run.execute`, a continuation expiry and a
  passed `cancel_deadline_at` each insert a keyed reconciliation row in the same transaction; a
  worker handler applies the state table and calls the primitive.
- Backstop sweep: bounded batches selected with `FOR UPDATE SKIP LOCKED` (not `withSweepLock`, which
  is for indivisible walks) over state-specific partial indexes (active runs by `created_at`;
  `cancel_deadline_at`; `wait_expires_at`); batch size, time budget, empty-scan backoff and metrics
  specified; no broad `NOT EXISTS` over history (it reads the indexed `run_id` link).
- Suspension: `applySuspendedState` persists the typed wait. Registered kinds: approval, card,
  Kelpie wait, outcome access block, pending input, app connection, generic worker; task-set
  attempts as a pending starter.
- The run-job handler never acknowledges while its run is active and its state's recovery path
  depends on this job; a claim refused by a live-looking holder defers to the holder's
  heartbeat + takeover window. Every non-terminal exit after a claim hands the claim back in
  `finally`.
- Recovery is enabled only after the D1 trigger has existed for one deploy and the backfill is done.

### D4 Queue dispositions (R2, R4, I4, I5)

- `nack(claim, { kind, reason, deferUntil?, expiresAt? })`, `kind` = `failure | release | defer`.
  `attempt` stays the monotonic claim fence; `max_attempts` keeps today's add-a-slot semantics for
  `release` and `defer`, so old and new workers agree during a rollout.
- `release` (planned drain, `abandon()`): free, no counter. A lock that expires because the worker
  died is a `failure` (unchanged).
- `defer`: the handler states the reason and an absolute `expiresAt` (`queue_jobs.defer_expires_at`,
  set on first deferral and never extended by later ones of the same reason). Past it the job
  dead-letters with a typed class. `QueueRetryAfterError` gains `reason` and `expiresAt`; every
  producer (`completion-commit.ts`, `lifecycle.ts`, `root-budget-retry.ts`,
  `deepwater-brief-action.ts`, `agent-store-prepare.ts`) names its own deadline.
- A takeover never waits on a predecessor through `defer` (D5 makes the wait unnecessary).

### D5 Invocation receipts (R3, I6)

Implemented recovery boundary: worker inference, finite decisions and tool admission now
reserve owned rows atomically with aggregate JSON. An independent two-minute invocation
lease refreshes every thirty seconds for the actual call promise, including graceful drain.
Takeover waits while that lease is live; expiry closes unknown without replay. Late
authoritative usage preserves unknown state and the greater reserved/observed liability.
Since 2026-11-17 the takeover adopts every unknown its predecessor left (closed reasons
`owner_lease_expired` and `execution_abandoned`), keeps the liability, gives a replayed tool
the unknown-outcome result and resumes in place; only an unknown the live execution observed
blocks spending. Adopting a finished local answer as the answer, and per-invocation isolation,
remain planned work.

- New table `run_invocations`: `id` (the existing reservation/invocation id), `root_run_id`,
  `run_id`, `executor_token`, `kind` (`inference` | `tool`), `state`, reserved amounts (nullable for
  unbounded work), `evidence_key` (cloud provider invocation id, local deterministic attempt id, or
  tool-effect row), `reconcile_after`, actual usage, timestamps. Partial index on unsettled rows.
  A new table leaves the strict `goal_budget_state` JSON readable by the previous release;
  aggregates stay in the JSON (or move later), per-invocation state moves to the table.
- Reserve writes the row with the current epoch and evidence key; settle requires `reserved` and
  the epoch.
- Drain hand-back: the draining executor marks the invocations it abandons `reconcile_after = now()`
  in the same fenced statement. Takeover (claim with `priorStatus = 'running'`): for this run's own
  unsettled rows (never a sibling's on a shared root), settle from evidence — local attempt receipt
  or provider ledger → `confirmed`; effect-ledger row → the tool answers from it; a still-live local
  attempt of this run is adopted by `(run_id, live state)` or cancelled before re-dispatch — else
  `closed_unknown` and the tool's existing unknown-outcome result is given to the model. Then the run
  resumes in place. No wait, no retry.
- Provider error responses settle `unused` or with reported usage; `closed_unknown` only for a
  transport loss after sending. Unknown liability is reported, not a root-wide block.
- Legacy policy, applied by the code (no command): reservations in the JSON without an epoch
  (written before this ships) are migrated on first touch; an unsettled legacy reservation of a run
  being taken over becomes `closed_unknown`.

### D6 Stop (R5, R9, I7)

- API Stop: `transitionRunTerminal` with the recovery guard when the run has no live executor epoch;
  otherwise set `cancel_requested_at` and `cancel_deadline_at`. The heartbeat `UPDATE` returns the
  flag and the executor aborts its controller. The D3 deadline path terminalizes at
  `cancel_deadline_at` regardless of heartbeat.
- `pending` and `waiting_*` cancels use the same primitive, replacing the direct writes.

### D7 Pre-loop failures (R7, I8)

Context-load failures are classified: transient → `defer` with a deadline; permanent (core
instruction home unreadable, missing task or message) → `transitionRunTerminal` on the first
attempt with the I8 notice policy, and the persistent cause raises the agent owner's
capability-health state on the agent page with a "Check again" recovery action.

## Tranches

1. **Foundation** (first, one agent, merged before the rest start): D0 predicates and claim CAS,
   `transitionRunTerminal` signature with precedence and the follow-up outbox (no call sites moved
   yet), `nack` disposition types and `QueueRetryAfterError` reason/deadline types, the
   `run_invocations` schema and state types, the wait columns and `run_id`/`defer_expires_at`/
   `cancel_deadline_at` columns, every migration in deploy order, and the split of `run-job.ts`
   (allowlisted at 508 lines) into admission, claim and dispositions modules.
2. **Queue** (after 1): D1 readers and fallback, D4 dispositions in `packages/runtime/src/queue*.ts`
   and every `QueueRetryAfterError` producer.
3. **Budget** (after 1, parallel with 2): D5 in `packages/team-admin/src/goal-budget.ts`,
   `run-inference.ts`, `root-tool-admission.ts`, the tool-effect ledger and local-inference dispatch.
4. **Lifecycle integration** (after 2 and 3): D2 call-site migration, D3 recovery, D6, D7, the
   hand-back and takeover hooks, the lint ratchet. Its agent also owns the final cross-tranche race
   audit, followed by an adversarial review of the shipped code.

Deploy order: expand migrations and trigger → foundation code → queue and budget → lifecycle →
recovery enabled (trigger present for one deploy, backfill done) → contract the payload fallback
and add the `runs` terminal-write trigger.

## Foundation as built (tranche 1)

The contracts tranches 2–4 build on. Names here are the code's; where this plan was silent the
choice is marked *decided*.

**Predicates** — `packages/db/src/run-recovery.ts`, exported from `@nessie/db`:

- Constants: `EXECUTOR_TAKEOVER_MS` (2 min; the worker's copy is gone), `RUN_STOP_DEADLINE_MS` /
  `RUN_STOP_DEADLINE_INTERVAL` (35 s: the default run drain grace, 5 s, plus 30 s),
  `ACTIVE_RUN_STATUSES`, `RUN_WAIT_KINDS` (`approval`, `card`, `kelpie`, `outcome_access`,
  `pending_input`, `app_connection`, `generic_worker`), `RUN_CREDIT_BUDGET_PREPARATION_KEY_PREFIX`.
- SQL fragments over a row alias: `executorLiveSql`, `runClaimableSql`, `runCancelRequestedSql`,
  `runCancelDeadlinePassedSql`, `queueJobLiveSql`, `linkedRunJobLiveSql`, `taskSetStarterLiveSql`,
  `runWaitOpenSql`, `runHasRecoveryPathSql` (I1), `runRecoveryRegisteredSql`, `runOrphanedSql`, and
  the named recovery guards `RunRecoveryPredicate` = `no_live_executor` (= `runClaimableSql`) |
  `cancel_deadline_passed` | `orphaned` through `runRecoveryPredicateSql`.
- I1 as encoded (*decided*): a `running` run has its path while its executor is live **or** its
  linked job is live **or** a task-set attempt drives it — either alone still moves it; a healthy
  run has both. A `budget_held` job is live only while its `run-credit-budget:<runId>` preparation
  job is. A task-set attempt is live until `completed`/`failed`/`interrupted`. A suspended run with
  no `wait_kind` is unregistered: `runOrphanedSql` excludes it (reported, never repaired). The
  fragments read only `queue_jobs.run_id`, never the payload.
- Ordering contract: fragments see their statement's snapshot. A writer that makes an existing run
  recoverable (a fresh `run.execute` for it) holds the run row (`FOR KEY SHARE` or stronger) until
  it commits; `transitionRunTerminal` locks the row in a statement of its own before its guard, so
  a guard queued behind such a writer sees its job (tested).

**Claim CAS** — `claimRunExecution(prisma, runId, token, { cancelRequested?: 'refuse' | 'admit' })`
in `packages/db/src/run-claim.ts`; the worker's `claimRunForExecution(prisma, runId, options?)` mints
the token and registers the fence. A refusal is `{ claimed: false, reason: 'cancel_requested' |
'not_claimable', priorStatus }`. Task sets claim with `admit`: their pause and cancel set
`cancel_requested_at` and the attempt settles as paused under the claim. *Interim until tranche 4*:
`cancelRunAtClaim` (`worker/src/run/execute/cancel-stop.ts`), called by `run-job-claim.ts` and
`external-conversation.ts` on `cancel_requested`, claims with `admit` and finalizes through
`handleCancelStop` with nothing executed — today's Stop outcome without the run. Tranche 4 replaces
its body with `transitionRunTerminal` under `no_live_executor`.

**Terminal primitive** — `transitionRunTerminal(tx, { runId, outcome, notice, guard })` in
`packages/db/src/run-terminal.ts`; returns `{ won: true, outcome, priorStatus, notice }` or
`{ won: false, status }`, and refuses a client that is not a transaction.

- `guard`: `{ kind: 'executor', token }` (status `running`, token matches) | `{ kind: 'recovery',
  predicate }` | `{ kind: 'waiting', status, waitRef? }` (`waitRef` optional for runs suspended
  before the column).
- Precedence: CAS from an active status only (first terminal commit wins); a requested `failed`
  commits `cancelled` when `cancel_requested_at` is set, and its `notice` policy becomes
  `{ kind: 'notice', key: 'cancelled' }`; a requested `completed` stays `completed`.
- Writes: `status`, `finished_at = now()`, `executor_token = NULL`, `wait_kind`/`wait_ref`/
  `wait_expires_at = NULL` (*decided*: an ended run has no open continuation); the heartbeat and
  `cancel_deadline_at` are left as history. Then the follow-up through `enqueueQueueJob`.
- Follow-up: topic `RUN_TERMINAL_FOLLOWUP_TOPIC` = `run.terminal.followup`, key
  `runTerminalFollowupKey(runId)` = `run.terminal.followup:<runId>`, 10 attempts, payload
  `RunTerminalFollowupJobPayloadSchema` = `{ runId, outcome, priorStatus, notice }` in
  `packages/schemas/src/run-terminal.ts` (`priorStatus` *decided*, so the handler knows whether the
  run ever started). No subscriber exists yet; tranche 4 registers the handler, and no tranche 1 code
  path inserts one.
- Notice policy (I8) `RunTerminalNoticePolicy`: `{ kind: 'notice', key }` (`key` is an
  `AgentFailureNoticeKey` or `cancelled`) | `{ kind: 'delivery_record' }` | `{ kind: 'quiet', reason }`
  with `reason` one of `answered`, `agent_deleted`, `pa_presence`, `private_owner_deactivated`,
  `deepwater_handoff`, `admission_revoked`.
- Coupled writes (approval, card, continuation closure, delegation cancellation) stay the caller's,
  in the same transaction, after a win.

**Queue types** — `packages/runtime/src/queue-contract.ts`: `QueueNackDisposition` = `{ kind:
'failure', reason }` | `{ kind: 'release', reason }` | `{ kind: 'defer', reason, retryAfterMs,
expiresAt: Date }`; `QueueProvider.nack(claim, disposition?: string | QueueNackDisposition,
options?)`, applied today through `legacyNackArguments` (unchanged behaviour: `defer` adds a slot,
`failure`/`release` spend one, no deadline enforced). `QueueRetryAfterError(message, delayMs,
{ cause?, reason?, expiresAt? })` exposes `.reason` (defaults to the message) and `.expiresAt`
(null). `expiresAt` is absolute; producers derive it from a database-clock reading where they have
one.

**Invocation types** — `packages/db/src/run-invocations.ts`: `RunInvocationRow`,
`RunInvocationState` (`reserved | confirmed | unused | closed_unknown`), `RunInvocationKind`,
`RunInvocationEvidence` (`provider_invocation` | `local_attempt` | `tool_effect`, stored as
`evidence_kind` + `evidence_key`), `RunInvocationUsage`, `runInvocationEvidenceKey`,
`readRunInvocationEvidence`. In `@nessie/db` (*decided*) because `@nessie/team-admin` depends on it
and the recovery predicates and terminal follow-up close a run's rows too; the reverse dependency
is impossible.

**Migrations**, in deploy order, every one compatible with the release still serving:

1. `20261012170000_queue_job_run_link` — `queue_jobs.run_id`, `queue_jobs.defer_expires_at`
   (nullable, no default), the `queue_job_run_link` BEFORE INSERT trigger (links `run.execute`
   whose `payload.runId` is a uuid; never refuses an insert) and the live-row backfill
   (`pending`, `processing`, `budget_held`), with `SET LOCAL lock_timeout = '5s'`.
2. `20261012170100_queue_job_run_id_index` — `queue_jobs_run_id_idx` CONCURRENTLY.
3. `20261012170200_run_liveness_columns` — `runs.cancel_deadline_at`, `wait_kind`, `wait_ref`,
   `wait_expires_at`; `runs_wait_kind_check` and `runs_wait_shape_check` NOT VALID (`wait_kind` is
   checked text, *decided*: a generated client fails on an enum value newer than itself); and the
   `run_cancel_deadline` trigger (*decided*, beyond the brief): BEFORE UPDATE OF
   `cancel_requested_at`, it fills `cancel_deadline_at = now() + 35 s` on the first Stop of an
   active run when the writer left it null, so a Stop written by any release — including the
   previous one during a rollout and task-set pause — carries its deadline. It never extends one.
   Tranche 4's API Stop may still write the column explicitly; tranche 4 decides how the deadline
   path treats task-set runs, whose Stop is a pause.
4. `20261012170300_runs_active_created_at_index`, 5. `20261012170400_runs_cancel_deadline_index`,
   6. `20261012170500_runs_wait_expires_index` — CONCURRENTLY, each alone; partial on the active
   (or suspended) statuses so an ended run leaves them.
7. `20261012170600_run_cancel_deadline_backfill` — `cancel_requested_at AT TIME ZONE 'UTC' + 35 s`
   for active runs with a Stop and no deadline, read through index 4.
8. `20261012170700_run_liveness_checks_validate` — validates the two checks.
9. `20261012170800_run_invocations` — the table (D5 columns, plus `orchestration`, `closed_reason`,
   `settled_at`, `updated_at`), indexes on `run_id`, `root_run_id` and the partial
   `run_invocations_unsettled_idx (reconcile_after, run_id) WHERE state = 'reserved'`.

New columns are `timestamptz`; the existing `runs` timestamps stay `timestamp(3)`.

**History backfill (tranche 2, open)** — `queue_jobs` rows that were `done`/`dead` before migration
1 carry no `run_id`. Backfill them in bounded batches outside a migration (a worker sweep that
repeats until it updates nothing), then switch the three payload readers:

```sql
UPDATE queue_jobs SET run_id = (payload ->> 'runId')::uuid
WHERE id IN (
  SELECT id FROM queue_jobs
  WHERE topic = 'run.execute' AND run_id IS NULL
    AND payload ->> 'runId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  LIMIT 5000 FOR UPDATE SKIP LOCKED)
```

**`run-job.ts` split** — `run-job.ts` (orchestration), `run-job-admission.ts` (`admitRunJob`,
`resolveRunJobPlacement`), `run-job-claim.ts` (`claimAndStartRunJob`), `run-job-dispositions.ts`
(`RunJobState`, `settleRunJobError`, `finishRunJob`); off the max-lines allowlist.

## Verification

Through the real `PgQueueProvider` and `executeRunJob`, against Postgres:

1. Kill a worker mid tool call and mid local inference with no receipt ever arriving: the run
   resumes in place with a `closed_unknown` result or ends; queue attempts stay bounded; Stop
   pressed meanwhile ends it by its deadline.
2. A drain whose predecessor delivers a late receipt: one effect, one provider call, resume in
   place; the late settle after `closed_unknown` enriches evidence only. Contracts that change and
   must be rewritten deliberately: `worker/test/db/run-crash-resume.test.ts`,
   `worker/src/run/execute/root-technical-admission.test.ts`,
   `packages/runtime/test/queue-settle-fence.test.ts`, `worker/test/db/worker-drain.test.ts`,
   `api/test/run-lifecycle.test.ts`, `packages/team-admin/test/goal-budget.test.ts`.
3. Context load failing on every attempt: the run ends, an interactive one with a notice, the
   owner's health state is raised once, the next message starts a run.
4. Repeated healthy drains of one long run: never dead-lettered.
5. An injected failure inside the failure path: the run still ends.
6. A `running` run whose final job dead-letters: recovery ends it; Stop on it ends it.
7. Races held at the row lock with barriers: claim vs Stop; Stop deadline vs heartbeat; completion
   vs reaper; continuation, approval and card expiry vs Stop; two recovery workers vs a fresh enqueue.
8. An old-writer insert without `run_id` and a backlog older than the takeover window: never repaired.
9. Task-set runs and every wait kind: never repaired while their path is live.
10. A wedged executor with a live heartbeat: Stop ends the run at `cancel_deadline_at`.
11. A redelivered job whose pre-claim admission fails while a live executor holds the run: untouched.
12. Follow-up replay: running `run.terminal.followup` twice changes nothing the second time.
13. `EXPLAIN (ANALYZE, BUFFERS)` of the recovery queries at realistic volume, attached to the PR, and
    a deterministic database test of the I1 table.

## Database load

Recovery is event-driven; the backstop reads state-specific partial indexes in bounded
`SKIP LOCKED` batches with backoff when empty. Cancel delivery rides the existing heartbeat; nothing
polls per run. Invocation reconciliation reads only at takeover, through a partial index on unsettled
rows, and stops rewriting the whole budget JSON on every call. `queue_jobs` has no retention, so a
retention for `done`/`dead` rows follows once its history readers move (`goal-assignment.ts`,
`agent-communications.ts`, `held-run-credit-budgets.ts`).

Docs updated in the same changes: `docs/standards/horizontal-scaling/work-durability.md` (including
marking the drain-signalling finding resolved), `docs/standards/tech-and-run-budgets.md`,
`docs/standards/agent-voice.md`; this plan moves to `docs/done/` when shipped.

## Acceptance: recovery on deploy, no manual step

No stuck run is repaired by hand; the deploy itself is the recovery test. Run `cc7bb41b` (left
`running` by a worker killed mid tool call on 2026-10-12, its legacy reservation still `reserved`,
Stop requested at 11:53:46, retrying every ~2 s since) must end `cancelled` automatically once
recovery is enabled: its `cancel_deadline_at` is long past (D6 backfills the deadline for existing
cancel requests), the legacy reservation becomes `closed_unknown`, its thread is released, and the
worker log shows no further claims. Run `8390d254` (incident 2) was cancelled through the API before
this rule was set; incident 2's recovery is proven by verification item 3 and by the first
production occurrence after deploy.
