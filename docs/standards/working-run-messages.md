# A message reaches a working run

How a person changes what an agent is already doing, and how a working run
keeps reading its conversation: the steers it takes, the boundaries it takes
them at, everything else it reads as context, and the record each leaves.
Part of the run lifecycle in
[tech-and-run-budgets.md](tech-and-run-budgets.md), which keeps a signpost
to this file under the same name.

The code is `worker/src/run/execute/run-arrivals.ts` (the boundary's
delivery), `run-steering.ts` (the steers), `conversation-arrivals.ts` and
`conversation-watermark.ts` (the conversation read while the run works) and
`packages/db/src/thread-steering.ts` (the waiting rows and their claims).

A run whose person is live takes two
kinds of steer from that person while it is `running`, at its next boundary,
as user turns its one final message answers; no second run starts for them,
and every run, steered or not, reads everything else that arrives in its
conversation as context (below). A **chat steer** is an ordinary message in the run's own
exchange: a reply in the thread the run answers in (its
`replyRootMessageId`), in any room, or a top-level message when it answers
in the main chat — and then only in a one-on-one room, the orchestrator's
own predicate `isOneOnOneAgentRoom`: a DM whose only member is the person
talking, with exactly one agent. A **thought steer** is a
`RunSteeringInput` typed into the run's own thought process: addressed to
that run alone, it has no exchange and needs no room. The run must be
interactive with that person as its live requester, and not delegated work,
a row that drains alone or a DeepWater hand-off. A chat steer's waiting row
must be provably an ordinary message: interactive, written by the requester
with the composer's authorship mark (`isPersonAuthoredMessageMetadata`), in
the run's exchange, not a card's answer, and not a row that drains alone,
carries pinned instructions or its own credit cap, a trigger fire or a
scheduled to-do. Every condition is structural; the orchestrator decided the
message was this agent's when it pended it, and nothing reads it again.
Everything else is read as context and waits and drains exactly as before —
another sender's row, a reply in another thread, a top-level message for a
run answering in a thread, the main chat of a room with another person or
another agent. The run takes nothing on a pass re-entering a crashed or
prepared batch, while it owes its no-tools finalisation, or when a drain,
stop, cancel, settled-work or pause check has just ended it; an advisory
effort reminder never withholds anything. A chat message it does not take
drains into a run of its own, with a budget of its own.

In a one-to-one conversation, the send transaction records an ordinary message
for a matching working agent under the thread lock. It uses the same admission
receipt and pending row as the decision worker. The queued decision sees the
receipt on replay. A message for a different reply root keeps its own exchange.

- **Four boundaries.** *The iteration top* — after a settled batch, after
  the completion review's `continuing` hop, and before the first inference,
  once the drain, cancel, settled-work and pause probes have passed — is
  where everything joins the transcript, so the next inference, and the
  compaction before it, holds it. *Between a batch's queued in-order calls*
  `executeToolBatch` asks `steeringWaiting` after the Stop probe: when a steer
  this run would take is waiting (the candidate read with the same admission
  the boundary applies, so a call is never deferred for a message that will
  not follow), that call and every queued call behind it answer "Not run: the
  person wrote while this call was queued. Their message follows; decide
  whether this call is still wanted and call it again if so." and give back
  the loop-detection count each took (`releaseToolCall`), so calling it again
  is its first attempt; a call already sent runs to its end and calls beside
  the queue are untouched. *The coding-session wait* ends when the person
  writes: for a steer this run takes, the same probe, it says "The person sent
  a message; it follows this result. Read it before continuing." and the wait
  may be called again; any other message, and every message for a run that
  takes no steers, keeps "end your turn now with one line of status; you will
  read it next." *Before publishing a final answer*, the loop checks again for
  steers that arrived during inference or review. If delivery commits a steer,
  the draft stays in the working transcript and the same run continues.

- **Older messages.** When a reply refers to a root outside the current window,
  the initial read and subsequent reads fetch missing roots together. The same
  room, ticket, deletion and disclosure checks apply to both. The watermark
  remembers recently included roots so further replies can refer to them.
- **The conversation keeps arriving — extended, never replaced.** At the
  iteration top every run also reads every message that arrived in its
  container thread since it last read — any thread, any sender, not
  `system`, not its own posts (the message's `metadata.postedByRunId` equals
  this run's id, including a user-role post made as its delegating person) —
  oldest first, and appends them to the transcript it is
  working from, each opening with its thread token; nothing restarts and the
  window it opened with is not rebuilt. Each passes the window's own
  admission (`admitConversationTurns`, `prompt-conversation.ts`): the
  disclosure partition, the room-shared pass, `addedReplyRestriction` for a
  run reading its room as the room does, the sink as *assembled* context
  (`ConsumedSourceSink.assembled()` — never a read the asker chose, so a
  reply built on it is never the person sharing it with the room), per-turn
  receipts and file and card notes; a withheld turn is the placeholder. They
  enter as `conversation_update`, which the completion review never takes
  for the newest request: the run reads them and answers only its exchange,
  and a row waiting for this agent still drains into a run of its own. The
  read starts with one indexed query of the container thread past a **watermark** —
  the newest `createdAt` read and the ids read within thirty seconds of it,
  because message ids are random and a message's transaction can commit
  after a newer one's (`conversation-watermark.ts`) — set by the opening
  window, moved by each delivery and carried by every crash checkpoint
  (`LoopResumeState.conversationWatermark`), so a resumed run appends each
  message once. The conversation is read before the steers, and a steer the
  run takes is read past by the mark, so nothing is read twice.

- **Framed, in arrival order.** A delivery adds one `loop_instruction`
  before the turns, held in the same crash checkpoint as them and pushed only
  when something arrived. Steers alone are framed "The person wrote while you
  worked; their message follows. Take it into account from here — change or
  drop what you planned if it changes the task — and answer everything in one
  final message."; anything else that arrived, "While you worked, new
  messages arrived in this conversation; they follow, each labelled with its
  thread. Those in your own exchange from the person you are working for are
  yours to answer here; the rest are context — take them into account, do
  not answer them in this reply." Steers and context come in one arrival
  order (`createdAt`, then `seq`); a steer is a bare person turn under
  `steering_message`, which the completion review counts as the person's
  newest request; the instruction and the context are not the request.

- **Taken atomically with the crash checkpoint.** One transaction takes the
  rows — the chat rows under the slot's advisory lock (deleted, with the
  run's `run.steered` `TaskEvent` naming the messages), the thought steers by
  one guarded `UPDATE … WHERE taken_at IS NULL AND dropped_at IS NULL` that
  stamps `taken_at` — writes one thought-log chunk per message read, persists
  the run basis and writes the crash checkpoint whose transcript holds the
  new turns and whose watermark is past them
  (`CrashCheckpointWriter.writeWithin`, fenced on `executor_token`). A
  worker that dies before the commit leaves every row waiting — taken at a
  later boundary, or drained or dropped when the run ends — and one that dies
  after resumes with the turns in its transcript, so a steer is answered once
  either way. A state too large to checkpoint takes nothing, and a commit
  whose acknowledgement was lost is decided by what landed: the `run.steered`
  event for a chat steer, `taken_at` for a thought steer, a chunk for a
  message read as context. What arrived but was not taken is read again at
  the next boundary. The drain never
  sees a taken row, and `claimThreadRunOrPend` answers `duplicate` for a
  message the run in flight has taken, so a redelivered decide job cannot
  pend it again.

- **The thought log holds every message the run read mid-run.** Each steer,
  and each message read as context, is one `RunThinkingChunk` of kind
  `message`, written by
  `ThinkingRecorder.appendMessage` inside the claim's transaction: it goes
  through the recorder's per-run queue and flushes buffered reasoning first,
  so the chunk sorts after the thought it interrupted, and a failure fails
  the claim rather than being swallowed. `content` is the text exactly as
  written; `messageId` names the chat message, and is null for a thought
  steer, whose row names the chunk instead (`chunkId`). A turn the run was
  withheld has no chunk: it read only the placeholder. Only after the claim
  commits is `stream.thinking.message` published — chunk id and pointer,
  never the text, withheld like every chunk while the reply is restricted —
  and after a lost acknowledgement only for chunks that exist. A rolled-back
  claim leaves no chunk and publishes nothing.

- **Admitted as a trigger is.** A chat steer's lineage
  (`admitTriggerMessageLineage`) feeds the run's `ConsumedSourceSink` and is
  persisted before the checkpoint that holds it, and its files, card state
  and pictures are rendered as the window renders a person's turn. A message
  whose lineage would restrict the run's reply in its room
  (`roomRestrictionOf`) is not taken; it is read as context like any other
  arrival, through the window's own disclosure, and drains into a run of its
  own. A thought steer is the requester's own
  words to their own run: it admits no lineage and carries only its text,
  redacted at the same boundary. Either kind opens with when it was written,
  on the run's clock (`[Tue 2026-12-08 14:52]`), as a turn in the window does.

- **Passing time reaches the run at the same boundary.** After whatever else
  arrived, a run that last saw the time five minutes or more ago is told it
  again, one clock line appended at the end (`createRoundClock`,
  `run-clock.ts`, passed to `createRunArrivals`), so the prefix the provider
  cached is untouched ([person settings](person-settings.md#how-the-time-reaches-the-model)).

- The 👀 working marker goes on a taken chat message when the claim commits,
  and the run's terminal cleanup takes it off with the trigger's; a thought
  steer has no message to mark. Budgets carry on: a steer is not a new run,
  so tokens, tool calls and wall clock keep counting against the run that
  took it.

- **An unread thought steer is kept with its reason.** When the run's
  execution ends first, every thought steer still waiting is marked
  `dropped_at` with `drop_reason` — `stopped` for a cancelled run, `paused`
  for one that ended by its pause handover (its `run.paused` event),
  `suspended` for one parked `waiting_approval` or `waiting_input`, and
  `finished` otherwise — by the same guarded statement shape, so one taken at
  the last boundary keeps `taken_at` and never gets both (a `CHECK` backs
  it). Terminal transitions mark in `cleanupTerminalRun`; a suspension is not
  one, so `updateRunStatus` marks in its suspended branch. Nothing is
  deleted, drained into a follow-up run or folded into a continuation: the
  steer was addressed to a run that is over.

- **The stored requester.** Whether a run takes anything mid-run, and from
  whom, is decided once (`steeringRequesterOf`) and written by the claim that
  marks it `running` as `Run.steeringRequesterUserId` (null when it takes
  nothing); the loop's steering, `stream.start` and the thinking bootstrap
  carry that one value, and a surface compares it with the viewer rather
  than re-deriving it.

- **A thought steer's route.** What the requester types into the run's
  thought process goes to `POST /api/v1/agents/runs/:runId/steer` `{ id, content }`
  (`api/src/routes/run-steering.ts`, `api/src/services/run-steering-inputs.ts`),
  never to the thread: it is kept as a `RunSteeringInput` addressed to that
  run alone, and `id` — the composer's `clientMessageId` — is its retry key.
  The run is resolved inside the caller's selected team exactly as Cancel
  resolves it, and anyone who is not its `steeringRequesterUserId` gets the
  `RUN_NOT_FOUND` a missing run gets; a repeat of the same `id` by the same
  person for the same run returns that row whatever has happened to the run
  since (200), and the same `id` anywhere else is `STEERING_INPUT_ID_CONFLICT`
  (409). Then a run that is not `running` is `RUN_NOT_STEERABLE` (409) — a
  queued run has no bubble and a suspended run's continuation is a new run —
  an empty or over-length body is a validation error, and a credential gets
  the chat send's own `SECRET_INTERCEPTED` (422) before anything is written.
  The insert holds a share lock on the run row, so the run cannot leave
  `running` before the row commits and the terminal marking that follows
  always sees it. Both thinking reads return each person's own inputs as
  `steeringInputs` with `state` (`waiting`, `taken` with its `chunkId`,
  `dropped` with its `dropReason`) — the full log also for a finished run —
  and every `message` entry names its `authorUserId` and `authorAgentId`: the
  chat message's sender, or the person who wrote the thought input. An
  agent-authored context row uses that agent's name and shared identity tile.
  A run whose thinking
  the viewer is withheld carries none of either.

- **Two doorways, two kinds of message.** A *chat steer* is an ordinary
  message typed into the feed or a reply panel; it stays in the chat and the
  run answering that exchange takes it. A *thought steer* is typed into the
  run's thought-process dialog, goes to that one run
  (`POST /api/v1/agents/runs/:runId/steer`, `{ id, content }`, the composer's retry key
  as `id`) and is kept only in its thought log — never in the feed, in any
  room. Which composer promises what is one client predicate over the stored
  requester, `steeringReach` (`admin/.../channels/steering-reach.ts`): *next
  step* when the viewer's own live run answers the composer's exchange (any
  room for a reply thread, a one-on-one room for the main chat); *after it
  finishes* only in a one-on-one room whose agent is answering another
  exchange — then a slim row above the main chat's composer says "Fin is
  answering in a thread · Open thread" over the plain "Message" placeholder;
  the plain placeholder everywhere else, because a shared room's engagement
  is the model's call. The same predicate
  draws the quiet line under the viewer's own newest message until the run's
  👀 lands on it; "Open thread" opens the run's thread through
  `useReplyThread` with the `focusComposer` arrival. The thinking bubble
  carries Pause and Stop only: the composer on screen is how to write. The
  dialog's composer is the same composer, bare (editor and Send, no toolbar,
  no files), named "Message Fin" with one line, "Fin reads this at its next
  step · kept in its thought process", drawn while the run streams for its
  stored requester alone, in any room (`useFeedSteering`). The dialog shows
  every message the run read as the person's row — picture, name, words, and
  a jump to a chat message — where it was read; the viewer's unread thought
  steers wait at its foot, and one the run ended before reading says "Fin
  didn't read this", whatever the drop reason, and offers nothing. The
  server's chat receipt (`sentToChatAt` / `sentMessageId`, recorded when a
  dropped input of the same author is posted in the run's own exchange under
  its id as the message's key) is still returned by both thinking reads; no
  surface offers that send any more. The record stays readable after the
  run, from what it posted: the reply and any stop, pause or failure notice
  record the run
  (`metadata.postedByRunId`, [reply-threads.md](reply-threads.md)) and reopen
  its thought process, the people's rows and any unread steer included.

Focused verification: export `DATABASE_URL`, `TZ=UTC` and the CI test encryption
ring, then run `pnpm exec turbo run test:thought-steering --filter=@nessie/runtime --filter=@nessie/worker
--concurrency=2`, followed by the same task for `@nessie/api` and `@nessie/admin`.
The worker's global-poller suites require an exclusive migrated database; keep
the API and worker runs sequential. The local headless
`pnpm --filter @nessie/admin test:e2e:thought-steering` journey proves the
unread row after a reload and agent-authored context at 1280 and 390 px.
