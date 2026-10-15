# Steering a working run: what it reads, where a person types, what they see

A person watching an agent work can change what it is doing by writing to it,
in two places: in the chat, under the thinking bubble, or inside the bubble's
own thought process. Three things have to be true for that to feel right: the
agent knows what is going on in the whole conversation, including every reply
thread in it, and keeps knowing while it works — a run's context is
**extended** with what arrives, never replaced and never restarted as a new
run; the person can tell, before and after sending, which working
agent a message reaches and when; and what they wrote is kept — in the chat
when it was said there, and always in the agent's thought process, at the
point it was read or with the reason it was not.

> **Amended 2026-10-15** by
> [the UI simplification](2026-10-15-clients-ui-simplification.md) §6c. The
> bubble's reply control is gone (the bubble carries Pause and Stop only); the
> main chat's composer shows a slim "Fin is answering in a thread · Open
> thread" row over the plain "Message" placeholder; the thought composer is
> "Message Fin" with one line, "Fin reads this at its next step · kept in its
> thought process", and no audience note or files refusal; a steer the run
> never read says "Fin didn't read this" with no reason and no "Send to the
> chat". The standards — [working-run messages](../standards/working-run-messages.md)
> and the design system's "Steering a working run" — state what is built.

This plan sits beside two pieces of work and does not repeat them:

- [PR #1180](https://github.com/UnlikeOtherAI/Nessie/pull/1180),
  `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: a
  working run takes its requester's chat message in the run's own exchange
  (its reply thread, or the main chat of a one-on-one room), at every
  structural boundary. **Reach of a chat message** is decided there; this
  plan assumes it, replaces its `taking_message` status with the persisted
  chunk of Part C, and replaces its `requesterUserId` on `stream.start` with
  the stored `Run.steeringRequesterUserId` of Part B.
- [PR #1242](https://github.com/UnlikeOtherAI/Nessie/pull/1242), merged
  2026-10-12: the thought-process dialog carries a composer at its foot while
  the run streams (`ThoughtProcessComposer`, drawn by `steerableRunAgent`
  only for the one-person, one-agent DM's main-chat run). Today it is one
  `useChannelComposer` instance (draft key `draft:steer:<runId>`, secret
  capture, oversize paste, idempotent `clientMessageId` retry) whose
  `sendText` posts an ordinary top-level message — a *chat steer* in this
  plan's words, which the worker's existing steering takes. **This plan
  changes that contract in slice 4:** the composer keeps `useChannelComposer`
  for everything but the send, which goes to the run's own route as a
  *thought steer* (Part C), kept only in the thought log; its
  `clientMessageId` becomes the input's `id`. Until slice 4 lands the merged
  behaviour is correct and simply narrower.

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
  answers *what changed the plan, and when* — or *why it never reached it*.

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

**Every run reads the whole conversation it is in — the container thread's
main chat and every reply thread, chronologically, each turn labelled with
the thread it belongs to — a run answering inside a reply thread always
reads that whole exchange as well, however old it is, and a run keeps
reading the conversation while it works (next section).** The reply root stays
what it is — *where* the answer lands (`resolveReplyRootMessageId`) — and no
longer narrows *what is read*.

- **Two windows, one transcript.** The *room window* is the existing step rule
  (`conversationWindowSize`) over the container-thread predicate: `threadId`,
  not deleted, not `system`, plus the ticket-work conjunct when the run is
  ticket work (`ticketWorkConversationWhere`). For a run whose
  `replyRootMessageId` is set, the *exchange window* is the same step rule
  over that root and its replies. The transcript is their union, deduplicated
  by id, in `createdAt` order. The room window alone would silently drop a
  threaded run's own exchange in any busy room — the newest 20–39 messages of
  a room rarely include a thread that is being returned to — and the exchange
  window alone is today's blindness. Each window advances by its own count, so
  each keeps its own prompt-cache prefix; the union's bytes change only when
  one of them does.
- The `agentCardResponses` carve-out goes: the main-chat answer to a thread's
  card is in the main chat, which is now read.
- `resolveConversationRootMessageId` and `RunContext.conversationRootMessageId`
  are removed, with every reader: `run-setup.ts:104` (the window call, which
  now takes `exchangeRootMessageId: context.replyRootMessageId`),
  `run-steering.ts:59` (`steeringRequesterOf` keeps its `replyRootMessageId`
  clause alone — a reply trigger always resolves a reply root unless the run
  is a DeepWater hand-off, which `isHandoffTurn` already excludes — and PR
  #1180 relaxes that clause afterwards), `run-job.ts:45,233`, `types.ts:319`,
  `reply-placement.ts:44–46`, its unit tests in `reply-placement.test.ts`,
  the database test `worker/test/db/agent-card-chat-answer-window.test.ts`
  (its card-answer assertions are kept under the widened window), and the
  references in `docs/standards/reply-threads.md` and
  `docs/plans/2026-08-07-images-in-agent-context.md`.

### Rendering the structure

- The query selects `rootMessageId`. `StoredConversationMessage` gains
  `threadLabel?: string`, kept beside `content` like `attachmentNote`, so the
  prompt builder's "is the trigger already the last turn?" comparison of raw
  content is untouched.
- **A thread is named by a stable, content-free token: `#` and the first six
  hex characters of its root message's id.** Every top-level turn carries
  `[#a3f9c1]` as its own token, and every reply carries `[in #a3f9c1]`. There
  is no numbering pass: the label is a function of the message alone, so it is
  identical in every run, every window, a resumed checkpoint, a compacted
  transcript and a continuation, and it is valid when the root has scrolled
  out of the room window or was never in it (Jev's earlier root, a reply
  trigger under an old root). The cost is one short token on every top-level
  turn; the alternative — a per-window number, with `[opens thread N]` on the
  root — renumbers after every window advance and rewrites a cached root turn
  the moment its first reply lands. A withheld turn keeps its placeholder and
  carries no label; a visible reply under a withheld root still says `[in
  #a3f9c1]`, which names a thread the reply already proves exists and nothing
  of what the root said.
- `toPersonTurn` and `toProviderConversationMessage` (`prompt.ts`) put the
  label on the first line of the turn, before the author prefix of another
  agent's turn.
- `replyDeliveryInstruction` (`reply-delivery.ts`) names the token: *"Your
  answer is posted inside thread #a3f9c1 of this conversation."* for a run
  with a reply root; the top-level sentence is unchanged. A run that opens a
  new thread under its top-level trigger (the shared-room default) is told
  *"…inside the thread #a3f9c1 that opens under the message you were asked
  in"*, the trigger's own token.
- `buildOneOnOnePlanBlock`'s `thread` reference sentence is unchanged; the
  token on the earlier message and its replies is what tells the model which
  discussion that is.

### While the run works, the conversation keeps arriving

A run's transcript is not a snapshot taken at its first inference. **At every
boundary where a run can take a steer (PR #1180's three: the iteration top,
after a settled tool batch, between queued in-order calls), it also appends
every message that arrived in its container thread since it last read — any
thread, any sender — labelled with its thread token, in arrival order.** A
reply posted into a thread four messages back while the agent is thinking is
in the agent's next inference. Reading and answering stay separate questions:

- **Extended, never replaced.** The new turns are appended to the live
  transcript, under the clock already running; nothing restarts, no second
  run is created for them, and the window the run opened with is not rebuilt.
  The run holds a watermark — the newest message id it has admitted,
  starting at the window's last turn — in its crash checkpoint
  (`CrashCheckpointWriter`), so a resumed run appends once and a read is one
  indexed query per boundary: `threadId`, `id` beyond the watermark, not
  `system`, not this run's own posts.
- **Admitted as the window admits.** Each new turn passes
  `partitionByDisclosure`, the room-shared pass and `addedReplyRestriction`
  exactly as the opening window does, joins the run's sink, and is rendered
  by the same `toPersonTurn` / `toProviderConversationMessage` with its
  label; a withheld turn is appended as the placeholder, for the same reason
  the window does not leave a silent gap.
- **Read is not answer.** A new turn that is the run's own steer — its
  requester, its exchange, the candidate predicate of PR #1180 — is taken as
  today: 👀, `steering_message` provenance, the pending row removed, answered
  by this run's one final message. Every other new turn enters under a
  `conversation_update` provenance that the completion review
  (`follow-up-review.ts`, `isPersonTurn`) does not count as the person's
  newest request, and its own fate is unchanged: the engagement decision
  already made for it stands, its pending row still drains into a follow-up
  run when this one ends, and this run does not answer it. One
  `loop_instruction`, pushed only when something arrived: *"While you worked,
  new messages arrived in this conversation; they follow, each labelled with
  its thread. Those in your own exchange from the person you are working for
  are yours to answer here; the rest are context — take them into account,
  do not answer them in this reply."*
- **Visible in the thought process.** Every chat message the run read
  mid-run — steer or context — is a `message` chunk with its `messageId`
  (Part C), so the dialog shows, where the plan turned, *what* the run read;
  the feed tells steer from context by 👀, which only a steer gets. The
  ticker's fixed line is *"Reading new messages…"*.

### Disclosure

Unchanged in kind, and the effect is stated rather than assumed. Every
admitted turn's lineage joins the run's sink (`conversationTurnLineage`,
`prompt-conversation.ts`), so a run answering in thread B that admits a
restricted turn from thread A writes an answer that carries A's restriction —
and a top-level run already does exactly this over every reply in the room.
That is the disclosure standard working as intended, not a leak: a reply
derived from a restricted turn is restricted
([disclosure-boundaries.md](../standards/disclosure-boundaries.md)). The
room-reading guard (`addedReplyRestriction`, applied only when
`readsRoomHistoryAsRoom`) withholds such turns from an unattended run so its
room post stays the room's; a live requester's run reads what the requester
may read and inherits it. The thought log keeps both of its gates: the thread
visibility check and `canUserReadRunBasis` (`api/src/routes/threads.ts`,
`api/src/services/run-thinking.ts`), so a viewer who would be withheld the
answer is withheld the thinking that produced it. Thread tokens carry no
content and are assigned from the message, not from the window, so there is
no numbering gap for a withheld thread to leave.

## Part B — where a person types

A run reads everything that arrives in its conversation (Part A); what it
*answers* mid-run is the question here. There are two kinds of steer, and the
place a person types decides which:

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

### The server says who may steer a run

The worker decides at claim time whether a run takes anything mid-run and for
whom (`steeringRequesterOf`, `run-steering.ts`: interactive, a person as the
actor, not a drain-alone purpose, not delegated work, not a DeepWater
hand-off). Today that answer lives only in the job payload. It becomes a
column: **`Run.steeringRequesterUserId`**, nullable, written in the claim
where it is decided and null for every run that takes nothing. It is the one
fact the route (Part C), the thinking bootstrap and `stream.start` read —
replacing PR #1180's `requesterUserId`, which was the trigger's author and
drifts (`triggerMessageId` is `SetNull`, and a continuation acts as the
continuing person). No surface re-derives eligibility from room shape or
authorship; it compares the column with the viewer.

### One predicate, three shapes — for the chat composers

`working-agent-composer.ts` becomes `steering-reach.ts`, exporting one
function the feed and thread composers and the message sub-line (Part C) call:

```
steeringReach({ channel, users, agents, currentUserId, pending, rootMessageId })
  → { agent, reach: 'next_step' }
  | { agent, reach: 'after_finish', runRoot: string | null }
  | null
```

- **`next_step`** — a live run of this agent whose `steeringRequesterUserId`
  is the viewer is anchored on the exchange the composer writes to
  (`run.rootMessageId === rootMessageId`), and the room is one the server
  steers in for that exchange: any room for a thread; a one-on-one room for
  the main chat. Placeholder: *"Message Fin — it reads this at its next step."*
- **`after_finish`** — only in a one-on-one agent room (`isOneOnOneAgentRoom`:
  one person, one agent), where every message is structurally the agent's and
  the engagement model is never asked: this agent has a live run in the
  conversation on another exchange. Placeholder: *"Message Fin — it will see
  this after it finishes."* `runRoot` is the run's reply root when it has one,
  and the main-chat composer then says *"Fin is answering in a thread. Reply
  there to change what it is doing"* with the thread as a link; the caller
  renders the link from the field and never re-derives the room rule.
- **null** — everywhere else: no live run of a steerable agent on this
  exchange, or a shared room where whether a message reaches the agent at all
  is the engagement model's decision. The idle placeholder. A client never
  predicts engagement (`useAgentLivenessHint` refuses to for the same reason).

The thought-process composer uses none of this: it is drawn iff the run's
`steeringRequesterUserId` is the viewer and the run is `running`, in any
room, and its placeholder is *"Steer Fin — it reads this at its next step"*.

### The doorway on the bubble

The thinking bubble (`ThinkingBubble.tsx`) gains a reply control beside Pause
and Stop: a small reply icon in the same media-control frame
(`.admin-run-stop-button`). On the compact bubble under a root row it opens
the thread panel on that root with the composer focused, through the
navigation framework as `useReplyThread` opens threads today; on a phone
(`single`) that is the pushed thread route, with Back returning to the feed;
for a main-chat run it focuses the feed's composer. It is a web control in the
web bubble; no native screen-bar control is added
([native shell](../navigation/native-shell.md)). It is the one-click path
from "I see it working" to "I say something in its exchange". Opening the
bubble itself is the path to the thought steer.

### The journeys

1. **Change of mind in a DM.** Fin is working in my DM. The composer says it
   reads this at its next step. I send; at Fin's next step 👀 lands on my
   message, the bubble sits under it and its ticker reads "Reading your new
   message…"; Fin's one reply, after my message, covers both things I said.
2. **A quiet nudge.** Same, but I open the bubble and type into the thought
   process instead. Nothing appears in the chat. The dialog shows my line at
   the foot, then where Fin read it, then Fin's thinking turning. Fin's reply
   in the chat answers my original message, shaped by the nudge.
3. **Adding to an agent's work in a shared room.** Under Anna's message a
   compact bubble says Fin is working. I press its reply control; the thread
   opens with the composer focused. If I asked Fin, the placeholder promises
   the next step and the message is taken. If Anna asked, the placeholder is
   the plain one: whether Fin answers my reply is for the room's engagement
   decision when Fin's run ends. Max's run in the thread under Bob's message
   is untouched either way.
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
7. **I steered, then the run stopped before reading it.** I pressed Pause, or
   Fin reached an approval, or it finished. My thought steer's row in the
   dialog now says *"Fin was paused before reading this"* (or stopped, or
   finished) with one button, *"Send to the chat"*; it is still there when I
   reopen the dialog tomorrow. A chat steer needs nothing: it is in the chat,
   and the run that continues reads it at its first step.
8. **Later, what changed the plan?** I open Fin's thought process. Between two
   tool lines is what I wrote — the chat message with a jump to it in the
   feed, or the thought steer with no jump because it lives only here.
9. **Someone replies in an old thread while Fin thinks.** Fin is answering my
   question in #sales. Bob replies, four messages up, in the thread under
   Anna's message, with the figure Fin was about to go and look for. At Fin's
   next step Bob's reply is in its context, labelled with that thread; Fin's
   answer to me uses it, and Fin does not answer Bob — whether anything
   answers Bob is the engagement decision already made for his reply. The
   thought process shows Bob's message where Fin read it, without 👀.

## Part C — what a steer looks like, and where it is kept

### The thought log holds every steer the run read

A fourth `RunThinkingChunkKind`, `message`: one row for every message the
run read mid-run. `content` is the text exactly as the run took it;
`RunThinkingChunk.messageId` — a nullable app-enforced pointer like
`toolCallId` — names the chat message it was (a steer or a context turn from
Part A's live extension), and is null for a thought steer, whose own row
(below) points at the chunk instead. A chat row's author is the message's;
a thought steer's is the run's `steeringRequesterUserId`, the only person it
can come from.

- **Written in the claim, in order, or not at all.** `ThinkingRecorder` today
  writes through the root Prisma client, publishes each chunk on its own
  pooled connection and swallows failures; it also keeps a per-run queue so
  chunk ids are emission order, with reasoning buffered up to 250 ms. The
  recorder gains `appendMessage(tx, content, ref)`: it goes through the same
  queue, flushes buffered reasoning first (as `appendStatus` does), inserts
  with the caller's transaction and lets a failure propagate. `deliver`
  (`run-steering.ts`) calls it inside the claim transaction that removes the
  waiting rows and writes `run.steered` and the checkpoint, so a chunk never
  outlives a rolled-back claim and never sorts before the thought it
  interrupted; the SSE publish (`stream.thinking.message`, chunk id and the
  fixed line, never the text) happens after the claim commits, through the
  recorder's publisher, like every other chunk. One chunk per taken steer,
  in arrival order across both kinds.
- **Readers before writers.** The old API's `RunThinkingEntrySchema`
  (`api/src/contracts/messaging.ts`) and `run-thinking.ts` accept only
  `reasoning`, `tool` and `status`; a `message` row in the shared table would
  fail their parse during a blue-green overlap whatever the SSE scopes say.
  So the enum value, the column, the reader schemas (API, admin types,
  `RunThinkingLogSchema`) and the inert `stream.thinking.message` kind
  (`scopes: []`) ship in one release, and the first write in the next; the
  stream kind is scoped in the release after it writes.
- **Never in the feed.** A `message` chunk is a ticker boundary like a
  `status` and renders as the fixed line *"Reading new messages…"*
  everywhere but the dialog — under the root row, in the panel, in the
  compact marker (`thinking.ts` boundary rule, `ThinkingBubble.tsx`). Only
  the dialog shows the text.

A copy, not only a pointer, because the thought process is the record of
what the run read: a thought steer has no other home, and a chat message
later edited or deleted still shows in the log as the run saw it, with the
pointer leading to the live row or its tombstone. It discloses nothing the
log's two gates do not already allow — a chat steer whose lineage would
restrict the reply is never taken (PR #1180), and a thought steer is the
requester's own words to their own run. `MessageRefChip`'s no-copy rule
governs a *reply* carrying another message's text into a new audience; this
is the run's own transcript.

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
  the liveness hint; never on a message the viewer did not write. No
  permanent mark afterwards: the feed records what was said, the thought
  process records when it was read.
- **In the thought process:** the `message` chunk with its pointer, rendered
  as a message row — avatar (`IdentityTile`), name, text — with a jump to the
  message in the feed or the thread panel.

### A thought steer

- **Durable from the first byte.** `RunSteeringInput`: `id` (a client-made
  UUID, the retry key, unique), `runId`, `userId`, `content`, `createdAt`,
  and its outcome — `takenAt` with `chunkId`, or `droppedAt` with
  `dropReason` (`finished`, `stopped`, `paused`, `suspended`). Rows are never
  deleted: the outcome is the record, and "consumed" is never confused with
  "discarded" because both leave the row. The thought-steer twin of
  `RunThreadPendingMessage`, which pends a `Message` and so cannot hold one.
- **Sent from the dialog's composer** to `POST /api/runs/:runId/steer`
  `{ id, content }` in a new `api/src/routes/run-steering.ts` (`runs.ts` and
  `threads.ts` are at the 500-line cap): allowed iff the run is `running` and
  its `steeringRequesterUserId` is the caller, inside the caller's selected
  team; non-empty, capped at the composer's ordinary length; refused with the
  same answer the message route gives when `detectSecrets` finds a credential
  in it; a repeat of the same `id` returns the existing row. `running` only:
  a `pending` run has no bubble, and a suspended run is terminal — its
  continuation is a new run — so there is nothing to address.
- **Taken** at the same boundaries as a chat steer, by the same `deliver`:
  `findSteeringCandidates` returns both kinds in one arrival order, each a
  `steering_message` turn under its own provenance; a chat steer admits its
  lineage, files and card state as today, a thought steer admits nothing (it
  has no lineage) and is rendered as a bare person turn. The one
  `loop_instruction` PR #1180 frames the taken turns with covers both. A
  thought steer skips the one-on-one room gate that a main-chat message
  needs: the gate exists because a main-chat message in a shared room is not
  structurally the agent's, and a thought steer is addressed to the run. The
  claim sets `takenAt` and `chunkId` as it deletes a pending message row.
- **While it waits:** the dialog draws it at the foot of the timeline as the
  person's row with *"Fin reads this at its next step"*. The thinking
  bootstrap and full-log routes return the run's inputs to their author with
  their state, so a reopened dialog or a second device shows the same row;
  when the `message` chunk with its `chunkId` arrives, the waiting row is
  dropped and the durable row stands where the message was read. One row in
  the end, in the honest place. A run that takes the steer at its last
  boundary and then ends leaves `takenAt`, never both outcomes.
- **If the run ends first,** terminal cleanup (`terminal-cleanup.ts`) marks
  every waiting input `droppedAt` with the reason; nothing is deleted. The
  dialog — open now or reopened later, by the author — shows the row with
  *"Fin was paused before reading this"* (or stopped, finished, or waiting
  for an approval) and one button, *"Send to the chat"*, which posts the
  text as an ordinary message with the composer's own retry key. A thought
  steer never drains into a follow-up run and is not folded into a paused
  run's continuation: it was addressed to a run, and that run is over; the
  row says so, and the chat is one press away.
- **Visible to whoever may read the thought process.** Internal to the run is
  not private to the person: the thinking routes are gated by thread
  visibility and run basis, so in a shared room the room can read what the
  requester steered. The dialog's footer status row carries a persistent
  helper line in a room with other people — *"Everyone who can open Fin's
  thought process can read this"* — beside the composer, not in a placeholder
  that vanishes on the first keystroke and truncates at phone width.

### Isolation

A chat steer reaches only the run answering in its exchange; a thought steer
reaches only the run whose bubble it was typed into. Runs serialize per
agent, person and container thread (`thread-run-claim.ts`), so two different
agents' runs in two threads of one room are steered separately, and a message
in the main chat steers neither unless its agent is answering in the main
chat. This is PR #1180's reach rule stated from the person's side; the
thought steer adds the one case where there is no reach question at all.

## Part D — Stop and Pause reach the work in flight; slow work is never cut short

### What exists

Found on a live run on 2026-10-12: Maxis started a connected-app call at
12:36, the call never answered, and the run stayed `running` for over an hour
with Stop and then Pause pressed; a refresh changed nothing. Three facts in the
code make that possible:

- Stop and Pause are read only at loop boundaries — between iterations and
  after a tool batch settles (`checkCancelled` / `checkPaused`,
  `run-loop-lifecycle.ts`).
- A tool call's `AbortController` is aborted only by its own timeout
  (`runPrepared`, `tool-batch.ts`), and an ordinary run's tool timeout is
  `undefined` (`TOOL_TIMEOUT_MS`, `run-budget.ts`): a call that never answers
  holds the run, Stop and Pause forever.
- Streamed cloud inference runs without the one-second cancellation poll
  unless a document is being written (`run-inference.ts`, the `controller`
  condition), and a local model's attempt has a hard five-minute *total*
  deadline covering pickup and generation (`FIVE_MINUTES`,
  `local-inference-dispatch.ts`) — a slow first token on a large local model
  fails the run while the model is working.

### Rule

**Stop and Pause take effect on the work in flight within about a second, and
nothing that is still producing data is ever cut off by a clock.**

- **One control watch per executing run.** While a run executes, one poll
  (the existing one-second `startCancellationPoll`, extended to read
  `cancelRequestedAt` and `pauseRequestedAt` in one query, always on) feeds one
  run-scoped `AbortSignal`. Every tool call's controller and every inference
  call — cloud streamed or not, local — listens to it. It is the same flag the
  loop already reads at its boundaries, so the boundary checks stay as they
  are and simply find the run already stopping.
- **An interrupted tool call says so.** Its result is *"Stopped by the person
  before it finished."* (Stop) or *"Paused by the person before it finished;
  it did not complete — call it again if it is still wanted."* (Pause), never
  a timeout or an error, and it does not count toward the circuit breaker. A
  Pause checkpoint records the call as not completed, so Continue re-decides
  instead of assuming a result. Aborting reaches the far side where a
  cancellation exists: an executor command is told to stop (the executor
  protocol's own cancel, if it has one — otherwise the command runs to its
  executor deadline on the machine while the run is already free), an MCP call
  sends the protocol's cancellation notification and closes its request, a
  local-inference attempt is withdrawn so the host stops generating. Stop is
  never blocked on the far side acknowledging.
- **No total timeouts on work that is moving — one idle limit instead.** A
  call is cut off only after **thirty minutes with no sign of life**, and the
  thirty minutes start again at every sign: any streamed inference data (text,
  reasoning, tool-call arguments, a local host's frames — including the time
  to the first token, which a large local model may need minutes for), any
  streamed tool output or progress (executor command output, an MCP progress
  notification, a watching tool's own update line). The limit is one constant,
  `WORK_IDLE_LIMIT_MS`, overridable by `NESSIE_WORK_IDLE_LIMIT_MS` for a
  deployment that needs more; there is no lower default anywhere. The tool
  timeout of an ordinary run becomes this idle limit instead of `undefined`.
- **What keeps its own clock.** A deadline that is a tool's own published
  contract stays (the coding-session wait's 10.5 minutes, an executor command's
  TTL, the run's wall-clock backstop and budgets). A local attempt keeps a
  bounded **pickup** deadline — five minutes for a host to accept it, because
  that is "nobody is there", not slowness — and loses its total generation
  deadline: once a host has accepted, the attempt lives while frames arrive
  and ends only at the idle limit. If the host enforces the attempt's
  `deadlineAt` itself, the worker extends it through the protocol's renewal
  (or the agent reports that none exists and what adding one costs) rather
  than letting a working model be cut off.
- **What the person sees.** The bubble's Stop and Pause end as soon as the run
  ends — the pressed state already clears when the bubble goes — so "Stopping…"
  lasts about a second, not until a call happens to return. An idle limit
  reached is a failure notice that names it: *"{{agent}} stopped waiting:
  {{tool}} showed no sign of life for 30 minutes."*, a typed key like the other
  run failure notices.

## Decisions made

- **A top-level message in a one-on-one room does not steer a thread-anchored
  run.** The main composer points at the thread instead (journey 5). Letting
  it steer would split the exchange: the answer lands in the thread while the
  message sits top-level. Pointing beats guessing — and the bubble takes a
  thought steer when the person does not care where the answer goes.
- **A thought steer is not a chat message.** This reverses PR #1242's "same
  ordinary message" contract: the dialog's composer posts to the run, not to
  the thread. The person asked for a place to talk to the
  thinking without it becoming part of the conversation.
- **A threaded run reads its exchange in full and the room besides.** Two
  windows, not one: the room alone loses the thread; the thread alone is
  today's blindness.
- **A working run's context is extended, never replaced.** Everything that
  arrives in the conversation while it works is appended at its next
  boundary, in any thread, from anyone; no new run is started to carry it,
  and the answer rule is untouched: the run answers its own exchange, and
  reads the rest.
- **Threads are named by a token of their root id, not numbered and not
  excerpted.** Content-free, computed from the message, identical in every
  window and continuation, and valid for a root the window never held.
- **Steerability is a stored fact, not a client inference.**
  `Run.steeringRequesterUserId` is written where the worker decides it; every
  surface compares it with the viewer. The chat composers add only the
  exchange test; the thought composer adds nothing.
- **No promise outside a one-on-one room.** `after_finish` is honest only
  where a message is structurally the agent's; elsewhere engagement is the
  model's decision and the placeholder stays plain.
- **An untaken thought steer is kept with its reason and offered to the
  chat**, never drained and never folded into a continuation: a follow-up run
  would answer in the chat something nobody said in the chat.
- **No "Stop and send".** A hard interrupt stays Stop; a soft one is sending.
- **Stop means now.** Stop and Pause abort the call or inference in flight
  through one run-scoped signal; the loop boundaries stay as the second line.
- **Idle, never total.** Work that is producing data is never cut off; the one
  limit is thirty minutes without any sign of life, reset by every streamed
  byte, and a local model's first token is waited for under the same rule.
- **No permanent mark on a chat steer in the feed.** History reads as a
  conversation; the thought process holds the timing.
- **Other senders' chat messages still drain**, as PR #1180 decides, when the
  engagement decision gives them to the agent at all.

## Delivery

Seven slices, each shippable alone with its tests and docs; 2 must be live
before 3 writes:

1. **The window (Part A).** Worker only. Lands first and independently of
   PR #1180; a threaded run immediately knows its room and keeps its thread.
2. **Readers and the stored requester.** Migrations (immutable, new folders:
   `RunThinkingChunkKind.message`, `RunThinkingChunk.messageId`,
   `Run.steeringRequesterUserId`, `RunSteeringInput`), the claim writing the
   requester, the reader schemas on the API and the admin, `stream.start` and
   the bootstrap carrying the requester, the inert `stream.thinking.message`
   kind. No writer of the new chunk yet.
3. **The persisted steer.** `appendMessage`, the write inside the claim, the
   publish after commit, the ticker boundary rule, the dialog's durable row.
   Supersedes PR #1180's status.
4. **The thought steer.** The route, the candidate union, the gate bypass,
   cleanup marking, the bootstrap's and full log's inputs, the dialog's
   waiting and dropped rows with "Send to the chat", the footer helper line,
   and PR #1242's `ThoughtProcessComposer` send repointed at the route
   (`useChannelComposer` kept; `steerableRunAgent` replaced by the stored
   requester test of Part B).
5. **Reach and the shapes (Part B).** After PR #1180's reach lands:
   `steeringReach`, the three placeholders, the bubble's reply control, the
   feed sub-line.
6. **Live extension (Part A, "While the run works").** After PR #1180's
   boundaries and slice 3: the watermark in the checkpoint, the per-boundary
   read, the `conversation_update` provenance and the review's blindness to
   it, the gated `loop_instruction`, and the `message` chunk for a context
   turn.
7. **Stop now, idle never total (Part D).** Independent of every other slice;
   ships first if it is ready first. The control watch and run-scoped signal,
   the interrupted-call results, far-side cancellation, `WORK_IDLE_LIMIT_MS`
   with reset-on-data for tools and inference, the local pickup/generation
   split, the failure notice. It lands before slice 6 touches `tool-batch.ts`.

Every user-visible string above lands in all seven locales under
`pnpm lint:translations`.

## Tests

- `reply-placement.test.ts`: the room window `where` is the container-thread
  predicate whether or not the trigger is a reply; a run with a reply root
  also reads the exchange window over that root and its replies; both counts
  drive their own `take`; the union is deduplicated and chronological. The
  reply-scoped test and `resolveConversationRootMessageId`'s tests are
  removed; `worker/test/db/agent-card-chat-answer-window.test.ts` keeps its
  card-answer assertions under the two windows. A new case: a reply under a
  root sixty messages back reads the root and its replies.
- A new `prompt-conversation-threads.test.ts` (fake Prisma, as the existing
  window tests): a top-level turn carries its own token, a reply carries `[in
  #…]` of its root, a withheld turn has no label, a visible reply under a
  withheld root keeps its token, the ticket-work conjunct is kept, and the
  label is a pure function of the message id.
- `reply-delivery-prompt.test.ts`: the token sentence for a run with a reply
  root, the opening-thread sentence for a top-level trigger, the top-level
  sentence unchanged.
- `prompt-history.test.ts`: the label precedes the author prefix on another
  agent's turn and the attachment note on a person's turn; the raw `content`
  comparison for the trigger still matches.
- `thinking-recorder.test.ts`: `appendMessage` flushes buffered reasoning
  first so the chunk's id follows it; inserts with the caller's transaction
  and propagates a failure; publishes only after the caller commits; a
  rolled-back claim publishes nothing. `thinking.test.ts` (admin): a
  `message` entry is a boundary and renders the fixed line, never its text,
  outside the dialog.
- `run-steering` tests: one chunk per taken steer in arrival order across
  both kinds, inside the claim, none when the claim does not commit; a
  thought steer admits no lineage, gets no marker and skips the room gate; a
  chat steer still gets 👀; a steer taken at the last boundary of a run that
  then ends has `takenAt` and no `droppedAt`; terminal cleanup marks waiting
  inputs with the right reason for finished, stopped, paused and suspended.
- `agentic-loop-steering.test.ts` (beside PR #1180's cases): a reply posted
  into another thread of the conversation mid-run is in the next inference
  with its thread label, appended after the existing turns, and the run's
  reply root is unchanged; it is not counted by the completion review as the
  newest request; it carries no 👀; a resumed run does not append it twice;
  the run's own mid-run post is not appended; a withheld arrival is the
  placeholder; the `loop_instruction` is pushed only when something arrived.
- Part D, worker: a tool call that never resolves is aborted within about a
  second of Stop and of Pause and answers with its interruption text; it does
  not count toward the breaker; a Pause checkpoint marks it not completed;
  streamed cloud inference and a local attempt are aborted by Stop; a tool
  that streams output every 29 minutes for two hours is never cut off; a call
  silent for the idle limit is cut off with the named failure notice; a local
  attempt with no host acceptance still ends at pickup; one whose host is
  streaming frames is not ended at five minutes; time to the first token counts
  under the idle rule. Run with fake timers; prove the abort test red by
  removing the run-scoped signal from the tool controller.
- `packages/db/test/thread-steering.test.ts` (Postgres): candidates of both
  kinds in one arrival order; an input of another run or another person is
  not a candidate; `steeringRequesterUserId` written at claim and null for
  delegated, drain-alone and hand-off runs.
- `api` route tests: `steer` refuses a caller who is not the stored
  requester, a run that is not `running`, another team, an empty body and a
  credential; a repeated `id` returns the same row; the bootstrap and full log
  return inputs with their state to their author only; the old reader schema
  rejects a `message` row (the reason slice 2 ships first).
- `admin/test/steering-reach.test.ts`: `next_step` for the requester on the
  run's exchange in any room; `after_finish` only in a one-on-one agent room,
  with `runRoot` when the run answers in a thread; null for a non-requester in
  a shared room's thread, for a shared room's main chat, and for a DM with two
  agents.
- Browser, headless and local: PR #1242's `test:e2e:thought-steering` suite
  gains four cases — a thought steer shows the waiting row, then the durable
  row where it was read, and nothing in the feed; a chat message sent under
  the bubble keeps its row in the feed, the bubble under it, 👀, and the same
  durable row in the dialog with a working jump; Pause after a steer shows
  the paused row and "Send to the chat" posts it, and the row is still there
  after a reload; the footer helper line appears in a shared room and not in
  a DM. A shared-room thread case once PR #1180's reach lands. The suite
  mocks `/api/**`, so it proves presentation; the worker and route tests
  above prove consumption.

## Documentation

- `docs/standards/reply-threads.md` → "Reply threads (#233)": replace the
  sentence "Where a run replies and what it reads are separate questions…"
  with the two-window rule and the thread tokens; the reply root decides
  where, and the exchange it names is always read.
- `docs/standards/tech-and-run-budgets.md` → "A message reaches a working
  run": the live extension — read everything, answer the exchange, extended
  never replaced — the two kinds of steer, the stored requester, the `message` chunk and
  its ordering, the route and the input row with its outcomes, the three
  composer shapes, the feed sub-line and the bubble's reply control, beside
  PR #1180's additions; PR #1242's "Two doorways, one message" paragraph
  (`tech-and-run-budgets.md` → steering) becomes "Two doorways, two kinds of
  message".
- `docs/standards/tech-and-run-budgets.md` → "the active-run lifecycle
  controls": Stop and Pause reach the work in flight; the idle limit, its
  signs of life and its override; what keeps its own clock.
- `docs/standards/design-system.md`: the reply control as the third media
  control on the bubble; the sub-line as message meta; the person's row and
  the dropped row in the thought process; the footer helper line.
- `docs/standards/horizontal-scaling/overview.md`: the reader-before-writer
  rule for a new chunk kind, beside the inert realtime kind rule.
- `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: §3's
  `taking_message` status and `requesterUserId` point here and are superseded.
