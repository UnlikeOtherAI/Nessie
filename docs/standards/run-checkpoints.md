# Run checkpoints, crash recovery and completion

Authoritative standard for what a run leaves behind when it stops, pauses,
suspends or crashes, who may pick that up, and how a finished run is
completed exactly once. Advisory effort targets, the active-run controls
(Stop, Pause, Continue, restart) and idle deadlines stay in
[tech-and-run-budgets](tech-and-run-budgets.md); fitting work to the context
window and automatic continuations follow [context capacity](context-capacity.md).

There are three kinds of checkpoint, one row per run. All three live on
`run_checkpoints`, which is unique on `run_id`; they never collide because
they occupy different columns.

## Handover checkpoints

- **Full-context stop** (`token_limit`, plus older budget stops) and **pause** (`run-stop.ts`, a pause's reason is `paused`)
  and **suspension** (`run-suspend.ts`, reason `approval_required` /
  `card_response`, with `wound_down` retained for historical records) all write the
  model-authored `note` + `sources`: an affordance a *person* acts on, resumed
  by a NEW run through `POST /api/v1/agents/runs/:id/continue` or the worker's
  auto-continuation. Untrusted narrative, re-injected under an explicit
  untrusted framing. New effort reminders never write a stopped-work handover
  or Continue affordance, and they keep accepting in-run steering messages.
- **Who resumes one** (`loadRunCheckpointForRun`). A continuation claimed
  for it — the Continue press, an approval or card resume, the worker's
  auto-continuation, each after its own gate — or a person's own reply in
  the conversation it stopped in: the same agent and Personal Assistant
  principal, the same thread and reply root, and a checkpoint that person
  may read, checked before the one-shot claim with the predicate run setup
  admits it by. Every other run leaves it alone — a schedule, an event
  trigger, a channel policy, a wake, another agent, a member who may not
  read it. It used to go to the next run in the thread, whatever that was:
  a schedule answered from a person's working notes and was stamped with
  their sources, and a member who could not read them consumed them and
  dropped them (`worker/test/db/checkpoint-resume-scope.test.ts`).
- **Continue is single-use.** On web, iOS and Android, the open stop notice
  replaces Continue with a confirmation after a successful request or
  `RUN_CHECKPOINT_CONSUMED`. A reply or another client may have claimed
  the checkpoint first. `RUN_BUSY` leaves Continue available for another
  attempt. The original message metadata stays unchanged.
- **An unattended run continues while it makes progress**, with no generation
  count; see [context capacity](context-capacity.md#automatic-continuations).
- **A continuation waits for a busy thread.** An auto-continuation that
  finds its (agent, thread) slot taken queues itself again
  (`startAutoContinuation`, topic `run.auto_continuation`; 15 s doubling to
  5 min, twelve tries, about 45 min) instead of leaving the work to the run
  holding the slot, which no longer takes a checkpoint it was not handed. It
  stops once someone resumes the checkpoint, and after its last try leaves
  it for a Continue press or reply.
- **An automatic continuation retains its original authority.** Before admission
  and again under the existing thread-slot lock, its source must match the
  stopped run's immutable `authorizationOrigin`, agent, principal, thread,
  channel, organisation, selected team and reply placement. The checkpoint
  must belong to that same stopped run, agent, thread and organisation and
  is locked before consumption or claim. Existing private-ticket grants and
  Goal-owner exclusions apply before a busy-slot retry as well. Human authority
  is prepared outside the transaction and original custody is consumed inside
  it before any checkpoint claim, new run, task or busy-slot retry enqueue.
  A source withdrawn or expired between preparation and locking leaves all
  those records untouched. A healthy newer login cannot replace the original;
  an outage preserves the checkpoint for retry with the same source. Configured
  agent work consumes its separate original owner grant without becoming that
  human; pure machine work rechecks its existing product binding only.
- **Completion follow-ups re-admit the same completed run.** The durable queue
  source must match its immutable original, exact completed run, task, agent,
  thread and selected team before context is loaded. Each replay prepares that
  original through its application-owned admission factory; protected follow-up
  phases consume the same absolute receipt, without refreshing it between hops.
  Missing legacy originals, expiry or withdrawal hold the queued follow-up and
  preserve the completed answer. Dependency recovery retries the same source;
  a newer login never substitutes for it.

## Crash checkpoints and resuming in place

- **Crash** (`worker/src/run/execute/crash-checkpoint.ts`, reason `crash`,
  empty note) is machine state that nobody renders: the assembled transcript,
  the loop iteration count, the live inference-invocation accumulator, spend
  and wall-clock consumed, compaction attempts, loop-detection counters, the
  tool calls already executed with their recorded results, and the tool batch
  that was dispatching. It is written at **every agentic-loop iteration
  boundary, immediately before each tool batch, and as each tool in that batch
  settles**, and its point is that the SAME run resumes IN PLACE — no
  continuation run, no new run id.
- **Resume rules.** `claimRunForExecution` reports the status the run carried
  before the claim; a `running` one is a takeover, so `executeRunJob` loads
  the crash state and hands it to the loop instead of the prompt. The loop
  restores the transcript, iteration count, accumulator and budget; a tool
  call whose result is recorded is answered from the record without
  re-authorising or re-dispatching; a batch that was mid-dispatch is
  re-entered rather than re-asked of the provider (its assistant message is
  already the tail of the transcript). With no checkpoint the run starts from
  the prompt exactly as before and says so in a log line. Every crash write
  seals, beside the transcript, a digest of the trigger message's words as
  that transcript holds them (`LoopResumeState.triggerContentDigest`,
  `trigger-words.ts`); a resumed run holds the checkpoint's digest, not the
  words setup reads now, and a run recovered from its durable view holds
  none, so a ticket steer never vouches for words its transcript lacks.
- **Fencing and lifetime.** Every crash write is conditional on
  `runs.executor_token` still equalling the token this execution claimed with,
  so a fenced-out executor's write matches zero rows. `updateRunStatus` sheds
  the crash state on every terminal *and* suspended transition — a row that
  only ever held crash state is deleted, one a stop or suspension has since
  written its note into keeps everything but the crash columns. State up to
  4 MB of UTF-8 bytes uses JSON; larger state uses lossless gzip in the same
  checkpoint row and under the same executor fence. A 64 MB decoded-state
  budget bounds both encoding and archive reads. A write failure returns
  false and must never acknowledge a durable managed edit. A tool's images never count
  toward it: the transcript, and a recorded tool result, hold them as
  attachment refs, and a resumed or re-entered run reads them again from
  `FileService` when it next builds a provider input
  ([file-storage.md](file-storage.md)).
- **Drain.** The queue's per-job `AbortSignal` reaches the loop
  (`worker/src/index.ts` → `executeRunJob` → `runAgenticLoop`). When it fires,
  whatever is in flight gets `NESSIE_RUN_DRAIN_GRACE_MS` (default 5 s) and the
  loop then throws `RunDrainedError`. Settled arrival delivery checks drain
  again before advancing the iteration, writing its checkpoint or starting
  another inference, even when a rolled-back append returns before the grace
  timer expires. The run keeps its `running` status, its
  executor token and heartbeat are cleared through the same fenced hand-back
  used by every intentional queue retry, so the next worker claims it on its
  very next poll, and the job is released with reason `worker_drain`. A
  cooperative hand-back or drain deadline restores one queue attempt, even
  on the final claim. The attempt number still increases so a late worker
  cannot settle its successor's claim. Ordinary errors still spend an attempt
  during shutdown. This does not reopen terminal runs. Nothing is
  announced in the thread: a drain is this worker stopping, not this run
  failing. A re-entered batch re-emits `agent.tool.start`/`end` and writes a
  second `ToolCall` telemetry row for a tool that did not re-run; the tool's
  effect on the world happens once, which is the invariant that matters.
  If a ticket job is redelivered before the previous executor heartbeat
  expires, the queue defers it without spending a retry. The progress sweep
  also checks for deliveries older workers acknowledged after a drain timeout.
  It verifies the original job, active board rule, assignment, grants and
  readable checkpoint. A pending hand-back can finish after the retry does.
  The claim must either match the checkpoint or have both its token and
  heartbeat cleared. A different token blocks recovery.
  It matches dispatched tools to recorded results by call ID,
  and leaves unfinished actions and unconfirmed T3 sends alone. A tool log
  can arrive after its result is saved. Its timestamp cannot tell us whether
  to repeat an action. The sweep queues the same run only when no other
  recovery path exists. Review rules and holds remain in force. The new worker
  still needs the usual executor claim. No new ticket turn or T3 send is
  created by this check.

  A takeover never waits indefinitely for its own predecessor's reservation.
  Under the current executor fence, exact same-run invocation receipts with
  complete confirmed usage settle idempotently. Real inference, finite decision
  and tool admission write an owned invocation receipt atomically with the
  aggregate reservation before dispatch. Its independent database-clock lease
  lasts two minutes and refreshes every thirty seconds while the actual call
  promise remains alive, including after run hand-back. A successor waits on
  that lease without dispatching. Only the captured invocation epoch may renew
  or settle it; an expired lease cannot be revived. Otherwise the takeover
  **adopts** what its predecessor left and the run resumes in place
  (`assertPhysicalRunResumeSettled`): the reservation keeps its full reserved
  amount as `unknown` liability, never zero, and its receipt is closed
  `owner_lease_expired`; a reservation with no receipt (local attempts, legacy
  JSON) is written `closed_unknown` with `execution_abandoned`, an unknown the
  predecessor settled itself is marked `execution_abandoned`, and inconsistent
  evidence is left as it is. None of them stops the run: the successor keeps
  spending, and every unknown stays liability. The interrupted inference is asked again as
  a new, separately reserved request. A tool call the predecessor entered is
  never dispatched again: its reservation replay answers the model with the
  unknown-outcome message (`RootToolOutcomeUnknownError`, the effect ledger's
  wording), and the model checks before calling again under a new id. Stop is
  honoured by the claim and Pause by admission, as for any run. Sibling
  reservations and current-epoch calls stay intact. Late evidence enriches a
  closed-unknown row without reopening it or lowering aggregate liability below
  reserved or observed usage, including overages. The resumed loop gives the
  model `RUN_RESUMED_INSTRUCTION` once, before its first new turn, on interactive
  non-handoff runs, so the model tells the person in their language that the work
  was interrupted and carried on; nobody else is told. Evidence adoption of a
  finished local answer and per-invocation isolation remain planned in
  `run-liveness-and-ownership.md`.
  Run `test:run-recovery --filter=@nessie/worker` through Turbo with an exclusive
  migrated `DATABASE_URL` to verify receipt reconciliation, fencing, bounded
  queue recovery, real drain/crash settlement, steering and checkpoints.
  The focused `test:thought-steering` Turbo gate covers synchronous drain at
  this boundary, resumed loop state and transactional arrival recovery with
  an exclusive migrated `DATABASE_URL`.

## Completion

- **Completion.** The final answer/fold, reply metadata, completed run, done
  task, idle agent and a keyed completion-follow-up job share one database
  transaction. Realtime publication, terminal cleanup and parent
  plan/delegation/workflow transitions run from that durable job with stable
  per-audience event keys. A fault after the answer therefore redelivers the
  remaining work without changing the terminal status or posting the answer
  again; a newer run's active agent state is never reset by the replay. The
  worker verifies the completed run and its keyed follow-up after an ambiguous
  transaction acknowledgement before entering any failure path. Verification
  locks the run row and reads the follow-up in the same transaction, which
  waits for an in-flight COMMIT and cannot combine two snapshots. If that
  readback is unavailable, it hands the claim back and asks the queue for a
  delayed retry without spending retry capacity. The
  parent workflow's non-terminal continuation has its own stable queue key,
  so replay after finishing its step cannot schedule it twice. Mention alerts
  and interactive reply pushes use stable keys and retry transient persistence
  or publication failures without duplicate notifications. Workflow
  terminal event/card announcements retain the workflow subsystem's existing
  best-effort contract and are outside this completion guarantee. Memory-job
  enqueue failures redeliver the completion follow-up; only structurally
  missing user/team attribution is a permanent skip. Pending-message drain
  also has an independent `sweepPendingThreadMessages` recovery owner.
