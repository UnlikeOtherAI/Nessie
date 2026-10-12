# A message reaches a working run: reach, boundaries, visibility

How a person's message changes what an agent is already doing, when the agent
reads it, and how the thought process shows that it did. Extends "A message
reaches a working run" in
[tech-and-run-budgets.md](../standards/tech-and-run-budgets.md), which stays
the rule once this lands.

> **Superseded in part by
> [2026-10-12-steering-window-and-interface.md](2026-10-12-steering-window-and-interface.md).**
> §3's `taking_message` status is replaced by a persisted `message` chunk in
> the thought log, and `requesterUserId` on `stream.start` by the stored
> `Run.steeringRequesterUserId`. Reach (§1), boundaries (§2) and framing (§4)
> stand, and are implemented with that plan.

## What exists

- **Steering**, in one shape only (`worker/src/run/execute/run-steering.ts`,
  `packages/db/src/thread-steering.ts`): in a one-on-one room — a DM whose only
  member is the person talking, with one agent — a **top-level** composer
  message from the run's requester is taken by the running run as a user turn
  and the run's one final message answers everything. It is taken at exactly
  one boundary: **after a settled tool batch** (`agentic-loop.ts`, the block
  after `pauseRequested()`), atomically with the crash checkpoint, under the
  slot's lock; the 👀 working marker is painted on the taken message; budgets
  carry on.
- The composer placeholder "Message CFO — it reads this at its next step"
  (`working-agent-composer.ts`), shown only in that one-on-one DM and only in
  the main chat.
- A coding-session wait ends when the person writes (`personWrote`,
  `coding-session-wait.ts`) and tells the model to *end its turn* because "you
  will read it next" — text written before steering existed.
- The thought process records `reasoning`, `tool` and `status` entries
  (`thinking-recorder.ts`); the two statuses are `checking_completion` and
  `continuing`.
- Everything else — any shared room, any reply thread, a conversation in a
  shared room, another sender, ticket work — pends as a
  `RunThreadPendingMessage` and drains into one batched follow-up run **after
  the run ends** (`drainPendingThreadMessages`).

## What is missing

1. **Reach.** A message inside the run's own reply thread is never taken.
   `steeringRequesterOf` answers null for any run with a reply root, and
   `findSteeringCandidates` requires `rootMessageId: null`; `deliver` refuses
   every room that is not one-on-one. But a run in a shared room answers *in
   the trigger's reply thread* (`resolveReplyRootMessageId` rule 5), as does a
   conversation in a shared room (`replyPlacement: 'thread'`), and in a
   one-on-one room an exchange that started inside a thread continues there
   (rule 2). So in every shared room, and in every threaded exchange, "I
   message the thread that is doing something" waits for the run to end.
2. **Timeliness.** The message is read only after a *whole batch* settles.
   One that arrives during the completion review, or between the review and
   the next inference, waits one more inference plus one more batch. Five
   queued executor commands all run before it is read, although Stop already
   interrupts the unsent ones (`stoppedBeforeDispatch`, `tool-batch.ts`).
3. **Visibility.** Nothing in the thought process says a message was taken.
   The ticker keeps showing the old plan's tool lines; the only sign is 👀 on
   the message, and the composer promise is absent everywhere but the DM's
   main chat.
4. **Framing.** The model receives the message as a bare `user` turn with no
   note that it arrived mid-work and nothing about adjusting the plan. The
   coding wait's "end your turn now" makes a steering run finish with the
   taken message unanswered, which the completion review then has to catch.

The standing rule from `AGENTS.md` shapes every answer below: **nothing in
code reads what the message says.** The mechanism hands the message to the
model at the earliest structural boundary; whether it changes the plan, and
what to drop, is the model's judgement.

## 1. Reach: the run's own exchange

**Rule.** A working run takes a waiting message from its requester that sits
in the run's own exchange: the reply thread the run answers in
(`message.rootMessageId === run.replyRootMessageId`), or — as today — the
main chat of a one-on-one room when the run answers top-level. In any room.
Other senders, other threads, card answers, drain-alone rows and rows that
would restrict the reply stay exactly as they are.

- `steeringRequesterOf` stops refusing runs with a reply root. The slot the
  candidates are read for carries `exchangeRootMessageId =
  context.replyRootMessageId ?? null`.
- `findSteeringCandidates` filters `message.rootMessageId` by that value
  instead of `null`.
- `deliver` asks `isOneOnOneRoom` only when the exchange is the main chat
  (root null). A threaded exchange needs no room predicate: the thread *is*
  the exchange, the engagement decision already pended the row for this agent,
  and other senders' rows are excluded by the candidate predicate.
- A `channel` placement in a shared room leaves the run answering top-level in
  a room with other people; its exchange is the main chat of a room that is
  not one-on-one, so it still takes nothing. Jev's `thread` placement under an
  earlier message in a one-on-one room makes that earlier message's thread the
  exchange; a top-level follow-up then drains, as it does today.
- `claimThreadRunOrPend`'s redelivery guard (`runTookMessage`, by message id
  on the `run.steered` event) and terminal cleanup (`steeredMessageIdsOfRun`)
  need no change.
- Ticket work threads are out of scope: a steer there is its own transactional
  wake (`ticketWorkSteer` → `dispatchTicketThreadMessage`) that folds into the
  pending kickoff, and `purposeDrainsAlone` keeps those rows out of steering.

## 2. Timeliness: every structural boundary

The three boundaries, each with the same guards as today's one (`never on a
re-entry pass`, not once `woundDown`, not while `outputFinalization.pending`,
and after the cancel, pause and work-settled probes so a run about to end takes
nothing it would not answer):

- **(a) The iteration top**, right after `markDispatchBoundary(null)` and
  before the loop's own boundary checkpoint. A message that landed during the
  completion review or the `continuing` hop is then in the next inference,
  not the one after. The steering claim writes its own checkpoint
  (`writeWithin`); the loop's checkpoint that follows re-writes the same
  state, which is idempotent and stays.
- **(b) Between queued in-order calls.** `executeToolBatch` gains
  `steeringWaiting?: () => Promise<boolean>`, probed where `stopRequested` is
  probed, before each in-order dispatch. When a candidate is waiting, every
  not-yet-sent in-order call answers as `stoppedBeforeDispatch` does, with its
  own text: *"Not run: the person wrote while this call was queued. Their
  message follows; decide whether this call is still wanted and call it again
  if so."* Calls already sent run to their end; parallel calls are all in
  flight already and are untouched. The probe is the candidate predicate as an
  existence query on the slot, one indexed read per queued call.
  `countToolCall` counts a call when the batch is prepared
  (`tool-loop-detection.ts`), so a deferred call's signature count is
  released; a re-issue is that call's first real attempt and the loop breaker
  does not fire on it. One extra inference per interruption is the cost, and
  the person's message outranks queued work exactly as Stop does.
- **(c) The coding-session wait** already ends on `personWrote`. The probe
  answers which kind of row it saw: a steering candidate, or a row the run
  will not take. For a candidate the outcome text becomes *"The person sent a
  message; it follows this result. Read it before continuing."*; for anything
  else, and for a run that steers nothing (ticket work, delegated), the
  existing "end your turn" text stands.

Deliberately not done: **aborting an in-flight inference.** A generation lasts
seconds, an abort discards paid tokens and the `stream.delta` text already on
screen has nothing to replace it; the 1 s cancellation poll stays Stop's. A
single long executor call runs to its TTL, as it does for Stop. Revisit only
if measured waits show inference as the long pole.

## 3. Visibility: the thought process says so

- A third `ThinkingStatus`, `taking_message`
  (`packages/schemas/src/realtime-sse.ts`), written by `appendStatus` from
  `deliver` right after the claim commits and the marker is painted. A status
  replaces older live reasoning in the bubble, so the ticker's line reads
  "Reading your new message…" at once, in the feed, under the root row and in
  the reply panel (`ThinkingBubble` renders every status through
  `thinking.status.*`); the thought-process dialog keeps it as a durable
  `status` row. No migration: the kind exists, the content is the enum value.
  Seven locales, uncounted (`pnpm lint:translations`).
- Deferred queued calls get no tool line — they never started, and the ticker
  must not show work that will not happen. The lines for calls that ran stay.
- **The composer promise** follows the reach rule. `stream.start` and the
  thinking bootstrap's `ThreadThinkingRun` carry `requesterUserId` — the
  trigger's author, whom the thread already shows — and `workingComposerAgent`
  names the agent when a pending run of that agent anchors at the composer's
  root *and the viewer is its requester*. The main-chat case keeps the
  one-on-one shape, because that is the server's rule; the reply panel passes
  its open root as it does now.

## 4. Framing: what the model is told

- A delivery pushes, before the person's turns, one `loop_instruction`
  component: *"The person wrote while you worked; their message follows. Take
  it into account from here — change or drop what you planned if it changes
  the task — and answer everything in one final message."* Gated on the event,
  so a run nobody writes to pays nothing. The person's turn stays a bare
  `steering_message`, which is what the completion review finds as the newest
  request (`isPersonTurn`, `follow-up-review.ts`); a loop instruction is not
  the request.
- The interrupted-call result text and the coding-wait text in §2 are the
  other two places the model learns why its plan moved.

## 5. Tests

- `worker/src/run/agentic-loop-steering.test.ts`: taken at the iteration top
  before inference; a queued in-order call deferred when a message waits, its
  result text, and the breaker not counting the re-issue; parallel calls
  untouched; the existing re-entry and wind-down cases unchanged.
- `worker/src/run/tool-batch-order.test.ts`: the `steeringWaiting` probe
  between in-order calls, beside the existing Stop case.
- `packages/db/test/thread-steering.test.ts` (Postgres, `DATABASE_URL`): a
  reply in the run's thread is a candidate; a top-level row is not for a
  threaded run; another sender's reply and a reply in a different thread are
  not; the same in a shared room.
- A unit for `steeringRequesterOf` with reply roots, and for `deliver`
  skipping the room predicate on a threaded exchange.
- `thinking-recorder.test.ts`: the new status is written and published.
- `admin/test/working-agent-composer.test.ts`: named in the run's reply thread
  for its requester, in a shared room too; null for anyone else and for the
  main chat of a shared room.
- Browser proof, headless and local: a case in `test:e2e:run-stop` (it already
  drives a live bubble) with a scripted model and a slow tool — a reply sent
  into the run's thread mid-run shows "Reading your new message…" on the
  ticker, 👀 on the reply, and one final answer that covers both messages.

## 6. Documentation

- `docs/standards/tech-and-run-budgets.md` → "A message reaches a working
  run": the exchange rule, the three boundaries, the status line, the composer
  promise and the coding-wait text.
- `docs/standards/reply-threads.md` → "Reply placement + thinking bubbles":
  the status entry.
- `docs/plans/2026-10-05-finance-agent/answer-cards-and-steering.md` §4 gets
  a one-line pointer here; the standard stays the rule.

## 7. Delivery

Three slices, each shippable on its own with its tests:

1. **Reach and framing** — §1, §4 and the status line of §3 (worker, db,
   schemas, locales). The change a person notices.
2. **Boundaries** — §2 (loop, tool batch, coding wait).
3. **The composer promise** — the rest of §3 (`stream.start`, the bootstrap,
   the admin predicate).

## Out of scope, and why

- Another person's message steering a run that is not theirs: the run's one
  final message would then answer two people, and the two rows' lineage and
  reply restriction differ. They drain into a run of their own, as today.
- Ticket work threads (§1), inference aborts and long single calls (§2).
- A message whose lineage would restrict the reply (`roomRestrictionOf`):
  still not taken.
