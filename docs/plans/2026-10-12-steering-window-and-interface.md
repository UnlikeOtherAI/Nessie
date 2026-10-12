# Steering a working run: what it reads, where a person types, what they see

A person watching an agent work can change what it is doing by writing to it,
in two places: in the chat, under the thinking bubble, or inside the bubble's
own thought process. Three things have to be true for that to feel right: the
agent knows what is going on in the whole conversation, including every reply
thread in it; the person can tell, before and after sending, which working
agent a message reaches and when; and what they wrote is kept — in the chat
when it was said there, and always in the agent's thought process, at the
point it was read.

This plan sits beside two pieces of work in flight and does not repeat them:

- [PR #1180](https://github.com/UnlikeOtherAI/Nessie/pull/1180),
  `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: a
  working run takes its requester's chat message in the run's own exchange
  (its reply thread, or the main chat of a one-on-one room), at every
  structural boundary. **Reach of a chat message** is decided there; this
  plan assumes it, and replaces its `taking_message` status with the
  persisted chunk of Part C.
- Branch `claude/nessie-thinking-message-input-9fbb7a`: the thought-process
  dialog carries a composer at its foot while the run streams
  (`ThoughtProcessComposer`). **That composer is built there, and this plan
  changes its contract:** what it sends is not a chat message but a thought
  steer (Part C), posted to the run itself and kept only in its thought log.

Nothing here reads what a message says. Every rule below is structural: which
container thread, which reply root, which run, whose message.

## Outcome and owning surfaces

- **Home:** the conversation itself — the channel feed, the reply-thread panel
  and the thought-process dialog, which already exist.
- **Doorways:** the composer wherever one is drawn (feed, thread panel, thought
  process), a reply control on the thinking bubble, and the person's own
  message row, which says what will happen to it.
- **Decision each element drives:** the composer's placeholder decides *where
  to type*; the bubble's reply control takes the person there; the message
  sub-line answers *was it read, or will it be*; the thought-process row
  answers *what changed the plan, and when*.

## Part A — the run reads the whole conversation, threads included

### What exists

`loadConversation` (`worker/src/run/execute/prompt-conversation.ts`) builds the
window from one container thread. When the trigger message is itself a reply,
the window is narrowed to that reply thread's root, its replies and the
main-chat answers to its cards (`resolveConversationRootMessageId`,
`run-job.ts`). Otherwise it is every non-system message in the container
thread, replies included, ordered by time — but the query never selects
`rootMessageId`, so the model sees a flat sequence with no sign of which reply
belongs under which message. Either way an agent steered inside one thread has
no idea what was said in another, and an agent answering top-level cannot tell
a thread's discussion from the main chat.

### Rule

**Every run reads the whole conversation it is in: the container thread's
main chat and every reply thread, chronologically, with each turn naming the
thread it belongs to; the run's own exchange is named in the delivery
instruction.** The reply root stays what it is — *where* the answer lands
(`resolveReplyRootMessageId`) — and no longer narrows *what is read*.

- The window `where` is the container-thread predicate for every run:
  `threadId`, not deleted, not `system`, plus the ticket-work conjunct when the
  run is ticket work (`ticketWorkConversationWhere`). The reply-thread `OR`
  and the `agentCardResponses` carve-out go: the main-chat card answer that
  carve-out existed to reach is in the main chat, which is now read.
- `resolveConversationRootMessageId` and `RunContext.conversationRootMessageId`
  are removed. Their last reader, `steeringRequesterOf`
  (`run-steering.ts`), keeps its `replyRootMessageId` clause alone; a reply
  trigger always resolves a reply root (the in-thread rule outranks every
  placement), so the dropped clause refused nothing on its own. PR #1180
  relaxes that clause afterwards.
- The window's size is the existing step rule over the count of the same
  predicate (`conversationWindowSize`): a busy room's replies count, exactly as
  they already do for a top-level run today.

### Rendering the structure

- The query selects `rootMessageId`. `StoredConversationMessage` gains
  `threadLabel?: string`, kept beside `content` like `attachmentNote`, so the
  prompt builder's "is the trigger already the last turn?" comparison of raw
  content is untouched.
- Threads are numbered in order of first appearance in the window —
  `thread 1`, `thread 2` — by distinct `rootMessageId`. A reply renders with
  the prefix `[in thread N]`; a top-level message that is a root of replies
  inside the window renders with `[opens thread N]`; the main chat carries no
  prefix. A root that has scrolled out of the window is not fetched: its
  replies say `[in thread N]` and carry their own context, and nothing of a
  message the window did not admit is shown. Numbers are per window, so they
  are stable across a run's iterations and a resumed checkpoint, and two runs
  over the same window agree on them.
- `toPersonTurn` and `toProviderConversationMessage` (`prompt.ts`) put the
  label on the first line of the turn, before the author prefix of another
  agent's turn; a withheld turn keeps its placeholder and no label.
- `replyDeliveryInstruction` (`reply-delivery.ts`) takes the run's thread
  number when it answers in a thread: *"Your answer is posted inside thread N
  of this conversation."* instead of the current unnumbered sentence; the
  top-level sentence is unchanged. A run that opens a new thread under a
  top-level trigger (the shared-room default) answers in a thread whose root
  is the trigger: the label says so — *"…inside the thread that opens under
  the message you were asked in"* — because the trigger has no replies in the
  window yet and so no number.
- `buildOneOnOnePlanBlock`'s `thread` reference sentence is unchanged; the
  numbered label on the earlier message's replies is what tells the model
  which discussion that is.

### Disclosure

Unchanged in kind. A top-level run already admits every reply in its room
through `partitionByDisclosure`, the room-shared pass and
`addedReplyRestriction`, and unions each admitted turn's lineage into the
run's sink; a threaded run now walks the same path over the same set. Every
turn is in the run's own channel, which its destination already implies, so
widening a threaded run's window adds no source a top-level run's reply does
not already carry. Thread labels carry no content, so a label never discloses
a withheld root.

### Removed

- The reply-thread `OR` and card carve-out in `loadConversation`, and the test
  `loadConversation scopes to the reply thread when rootMessageId is set`
  (`reply-placement.test.ts`), replaced by the tests in §Tests.
- `resolveConversationRootMessageId`, its test, and the context field.

## Part B — where a person types

There are two kinds of steer, and the place a person types decides which:

- **A chat steer** is an ordinary message typed into the feed or the thread
  panel while a run works there. It stays in the chat, where it was said, and
  the run takes it too. Its reach is the exchange: a message in the main chat
  reaches the run answering in the main chat; a reply in a thread reaches the
  run answering in that thread; neither touches a run working in any other
  thread of the same conversation. (PR #1180's rule.)
- **A thought steer** is typed into the thinking bubble's thought process. It
  is not a chat message and never appears in the feed. It is addressed to
  that one run, so it has no reach question at all: whichever room and
  whichever exchange, it goes to the run whose bubble it was typed into.

### One predicate, three shapes — for the chat composers

`working-agent-composer.ts` becomes `steering-reach.ts`, exporting one
function the feed and thread composers and the message sub-line (Part C) call:

```
steeringReach({ channel, users, agents, currentUserId, pending, rootMessageId })
  → { agent, reach: 'next_step' } | { agent, reach: 'after_finish', runRoot } | null
```

- **`next_step`** — a live run of this agent, whose requester is the viewer
  (`requesterUserId` on `stream.start` and the thinking bootstrap, as PR #1180
  specifies), is anchored on the exchange the composer writes to
  (`run.rootMessageId === rootMessageId`), and the room is one the server
  steers in for that exchange: any room for a thread; a one-on-one room for
  the main chat. Placeholder: *"Message Fin — it reads this at its next step."*
- **`after_finish`** — this agent has a live run in the conversation that the
  message will not reach mid-run: another exchange, or another requester.
  Placeholder: *"Message Fin — it will see this after it finishes."* When the
  run's exchange is a thread and the composer is the main chat of a one-on-one
  room, the placeholder names the doorway instead: *"Fin is answering in a
  thread. Reply there to change what it is doing"*, with the thread as a link
  that opens the panel.
- **null** — no live run of a steerable agent here. The idle placeholder.

The thought-process composer needs none of this: it is drawn only for the
run's requester (`steerableRunAgent` in the sibling branch becomes "the viewer
is this run's requester and the run is live", in any room), and its
placeholder is always *"Steer Fin — it reads this at its next step"*.

### The doorway on the bubble

The thinking bubble (`ThinkingBubble.tsx`) gains a reply control beside Pause
and Stop: a small reply icon in the same media-control frame
(`.admin-run-stop-button`). On the compact bubble under a root row it opens
the thread panel on that root with the composer focused; on a phone
(`single`) it pushes the thread route; for a main-chat run it focuses the
feed's composer. It is the one-click path from "I see it working" to "I say
something in its exchange". Opening the bubble itself is the path to the
thought steer.

### The journeys

1. **Change of mind in a DM.** Fin is working in my DM. The composer says it
   reads this at its next step. I send; 👀 lands on my message within seconds,
   the bubble sits under my message and its ticker reads "Reading your new
   message…"; Fin's one reply, after my message, covers both things I said.
2. **A quiet nudge.** Same, but I open the bubble and type into the thought
   process instead. Nothing appears in the chat. The dialog shows my line at
   the foot, then where Fin read it, then Fin's thinking turning. Fin's reply
   in the chat answers my original message, shaped by the nudge.
3. **Adding to an agent's work in a shared room.** Under Anna's message a
   compact bubble says Fin is working. I press its reply control; the thread
   opens with the composer focused. If I asked Fin, the placeholder promises
   the next step and the message is taken; if Anna asked, it says Fin will see
   it after it finishes, and my reply drains into Fin's follow-up. Fin's other
   run, in the thread under Bob's message, is untouched.
4. **Typing in the room instead of the thread.** Same room. The feed's
   composer says "Message #sales" and nothing more, because a main-chat message
   in a shared room never reaches a run mid-flight. The bubble's reply control
   is one click away, and the bubble itself takes a thought steer.
5. **My agent went back to an earlier message.** In my DM Jev placed Fin's
   reply under an earlier message. The feed's composer says Fin is answering
   in a thread and links it. If I send top-level anyway, the sub-line says Fin
   will see it after it finishes, and it starts Fin's next run.
6. **I sent something and nothing happened yet.** Fin is in a long tool call.
   Under my chat message a quiet line says Fin reads this at its next step;
   in the dialog my thought steer waits at the foot. Both stay until Fin
   reads them or the run ends.
7. **Later, what changed the plan?** I open Fin's thought process. Between two
   tool lines is what I wrote — the chat message with a jump to it in the
   feed, or the thought steer with no jump because it lives only here.

## Part C — what a steer looks like, and where it is kept

### The thought log holds every steer the run read

A fourth `RunThinkingChunkKind`, `message`. `content` is the person's text
exactly as the run took it; `RunThinkingChunk.messageId` — a nullable
app-enforced pointer like `toolCallId` — names the chat message it was, and
is null for a thought steer. Its author is the run's requester
(`Run.requestedByUserId`), the only person either kind may come from, so the
row needs no author column. `deliver` (`run-steering.ts`) writes one
`message` chunk per taken steer, in arrival order, inside the same claim
transaction that removes the waiting rows and writes `run.steered`, so the
log and the claim agree even when the worker dies between them. One
migration: the enum value and the column. The chunk replaces PR #1180's
`taking_message` status — one event, one row — and renders on the ticker as
*"Reading your new message…"* the way a status renders today; on the SSE
stream it is `stream.thinking.message`, published with `scopes: []` first
(a new realtime kind must be inert for a blue-green deploy) and scoped in
the following release.

A copy, not only a pointer, because the thought process is the record of
what the run read: a thought steer has no other home, and a chat message
later edited or deleted still shows in the log as the run saw it, with the
pointer leading to the live row or its tombstone. It discloses nothing the
thread's visibility gate does not already allow — a chat steer whose lineage
would restrict the reply is never taken (PR #1180), and a thought steer is
the requester's own words to their own run. `MessageRefChip`'s no-copy rule
governs a *reply* carrying another message's text into a new audience; this
is the run's own transcript, read through the thinking routes' thread gate.

### A chat steer

- **In the feed or the thread panel:** the ordinary message row, where it was
  sent. The thinking bubble stays at the tail of its exchange — the bottom of
  the feed for a main-chat run, the bottom of the panel for a threaded one,
  the compact marker under the root — so it is drawn under the new message,
  and the run's reply lands after it. Nothing moves in any other thread.
- **Sub-line while a run of the agent is live**, under the viewer's own newest
  message in that exchange, from the same `steeringReach` the composer used,
  in the message's muted meta style: `next_step` and not yet marked, *"Fin
  reads this at its next step"*; 👀 on the row, the sub-line goes and the
  marker is the state (it arrives as the working-marker reaction the feed
  already paints); `after_finish`, *"Fin will see this after it finishes"*
  until the run ends and its follow-up's bubble appears. Client-derived like
  the liveness hint (`useAgentLivenessHint`); never on a message the viewer
  did not write. No permanent mark afterwards: the feed records what was
  said, the thought process records when it was read.
- **In the thought process:** the `message` chunk with its pointer, rendered
  as a message row — avatar (`IdentityTile`), name, text — with a jump to the
  message in the feed or the thread panel.

### A thought steer

- **Sent from the dialog's composer** to `POST /api/runs/:runId/steer`
  `{ content }`, beside `cancel` and `pause` in `api/src/routes/runs.ts`:
  allowed only for the run's requester while the run is live (`pending`,
  `running`, `waiting_approval`, `waiting_input`), non-empty, capped at the
  composer's ordinary length. It writes a `RunSteeringInput` row — `seq`,
  `runId`, `userId`, `content`, `createdAt` — the thought-steer twin of
  `RunThreadPendingMessage`, and nothing in any chat table.
- **Taken** at the same boundaries as a chat steer, by the same `deliver`:
  `findSteeringCandidates` returns both kinds in one arrival order, each a
  `steering_message` turn under its own provenance; a chat steer admits its
  lineage, files and card state as today, a thought steer admits nothing (it
  has no lineage) and is rendered as a bare person turn. The one
  `loop_instruction` PR #1180 frames the taken turns with covers both. The
  claim removes the input row as it removes a pending message row, and the
  `message` chunk is written in its place.
- **While it waits:** the dialog draws it at the foot of the timeline as the
  person's row with *"Fin reads this at its next step"*, from the durable
  input row — the bootstrap route (`GET /api/threads/:id/thinking`) returns a
  live run's waiting inputs to its requester, so a second device or a reopened
  dialog shows it too — and drops that row when the `message` chunk naming
  the same `seq` arrives. One row in the end, where the message was read.
- **If the run ends first,** the input is not taken: the run's terminal
  cleanup deletes the row, and the dialog that sent it says *"Fin finished
  before reading this"* under the person's row, with a one-press *"Send to
  the chat"* that posts the text as an ordinary message. A thought steer
  never drains into a follow-up run — it was addressed to a run, and that run
  is over.
- **Visible to whoever may read the thought process.** Internal to the run is
  not private to the person: the thinking routes are gated by thread
  visibility, so in a shared room the room can read what the requester
  steered. The composer's placeholder says *"Steer Fin — it reads this at
  its next step; the room can read it in Fin's thought process"* in a room
  with other people, and the shorter form in a one-on-one room.

### Isolation

A chat steer reaches only the run answering in its exchange; a thought steer
reaches only the run whose bubble it was typed into. Two of Fin's runs in two
threads of one room are steered separately, and a message in the main chat
steers neither unless Fin is answering in the main chat. This is not a new
rule; it is PR #1180's reach rule stated from the person's side, and the
thought steer adds the one case where there is no reach question at all.

## Decisions made

- **A top-level message in a one-on-one room does not steer a thread-anchored
  run.** The main composer points at the thread instead (journey 5). Letting
  it steer would split the exchange: the answer lands in the thread while the
  message sits top-level. Pointing beats guessing — and the bubble takes a
  thought steer when the person does not care where the answer goes.
- **A thought steer is not a chat message.** This reverses the sibling
  branch's "same ordinary message" contract: the dialog's composer posts to
  the run, not to the thread. The person asked for a place to talk to the
  thinking without it becoming part of the conversation.
- **An untaken thought steer is dropped and offered to the chat**, not
  drained: a follow-up run would answer in the chat something nobody said in
  the chat.
- **Threads are numbered, not excerpted.** A number is content-free, so a
  label never discloses a root the window withheld, and it is stable for a
  provider's prompt cache across a run's iterations.
- **No "Stop and send".** A hard interrupt stays Stop; a soft one is sending.
- **No permanent mark on a chat steer in the feed.** History reads as a
  conversation; the thought process holds the timing.
- **Other senders' chat messages still drain**, as PR #1180 decides. Their
  placeholder and sub-line say "after it finishes".

## Delivery

Four slices, each shippable alone with its tests and docs:

1. **The window (Part A).** Worker only. Lands first and independently of
   PR #1180; a threaded run immediately knows its room.
2. **The persisted steer (Part C, log).** The `message` chunk kind,
   `RunThinkingChunk.messageId`, the write inside the claim, the stream
   event, the ticker line, the dialog's durable row. Replaces PR #1180's
   status; lands with or right after its slice 1.
3. **The thought steer (Part C).** `RunSteeringInput`, the route, the
   candidate union in `findSteeringCandidates`, the bootstrap's waiting
   inputs, the dialog's waiting row and the finished-first offer, and the
   sibling branch's composer repointed at the route.
4. **Reach and the shapes (Part B).** After PR #1180's reach lands:
   `steeringReach`, the three placeholders, the bubble's reply control, the
   feed sub-line.

## Tests

- `reply-placement.test.ts`: the window `where` is the container-thread
  predicate whether or not the trigger is a reply; the count and the read share
  it; `take` follows the step rule. The reply-scoped test is removed.
- A new `prompt-conversation-threads.test.ts` (fake Prisma, as the existing
  window tests): replies under two roots inside the window get `[in thread 1]`
  and `[in thread 2]` in order of first appearance; the roots get `[opens
  thread N]`; main-chat turns get no label; a reply whose root is outside the
  window is labelled and the root is not fetched; a withheld reply keeps its
  placeholder and no label; the ticket-work conjunct is kept.
- `reply-delivery.test.ts`: the numbered sentence for a threaded run, the
  opening-thread sentence for a top-level trigger, the top-level sentence
  unchanged.
- `prompt-history.test.ts`: the label precedes the author prefix on another
  agent's turn and precedes the attachment note on a person's turn; the raw
  `content` comparison for the trigger still matches.
- `thinking-recorder.test.ts`: a `message` chunk carries the text and the
  pointer (or none) and renders on the ticker as the reading line; the
  bootstrap and full-log routes return the kind, the pointer and, for the
  requester of a live run, its waiting inputs.
- `run-steering` tests: the chunk is written inside the claim transaction,
  one per taken steer in arrival order across both kinds, none when the claim
  does not commit; a thought steer admits no lineage and gets no marker; a
  chat steer still gets 👀; terminal cleanup deletes untaken inputs.
- `packages/db/test/thread-steering.test.ts` (Postgres): candidates of both
  kinds in one arrival order; an input of another run or another person is
  not a candidate.
- `api` route tests: `steer` refuses a non-requester, a finished run, an
  empty body; writes exactly one row.
- `admin/test/steering-reach.test.ts`: the three shapes for the feed and the
  thread panel; a requester in a shared room's thread gets `next_step`;
  another person gets `after_finish`; the one-on-one main chat with a
  thread-anchored run gets `after_finish` with the run's root.
- Browser, headless and local: the sibling branch's `thought-steering` suite
  gains three cases — a thought steer shows the waiting row, then the durable
  row where it was read, and nothing in the feed; a chat message sent under
  the bubble keeps its row in the feed, the bubble under it, 👀, and the same
  durable row in the dialog with a working jump; a run ending before reading a
  thought steer shows the finished-first offer and the offer posts to the
  chat. A shared-room thread case once PR #1180's reach lands.

## Documentation

- `docs/standards/reply-threads.md` → "Reply threads (#233)": replace the
  sentence "Where a run replies and what it reads are separate questions…"
  with the whole-conversation rule and the numbered labels; the reply root
  decides where, never what.
- `docs/standards/tech-and-run-budgets.md` → "A message reaches a working
  run": the two kinds of steer, the `message` chunk, the route and the input
  row, the three composer shapes, the feed sub-line and the bubble's reply
  control, beside PR #1180's additions; the sibling branch's "Two doorways,
  one message" paragraph becomes "Two doorways, two kinds of message".
- `docs/standards/design-system.md`: the reply control as the third media
  control on the bubble; the sub-line as message meta; the person's row in
  the thought process.
- `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: §3's
  `taking_message` status points here and is superseded by the chunk.
