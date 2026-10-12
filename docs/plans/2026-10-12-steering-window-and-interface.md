# Steering a working run: what it reads, where a person types, what they see

A person watching an agent work can change what it is doing by writing to it.
Three things have to be true for that to feel right: the agent knows what is
going on in the whole conversation, including every reply thread in it; the
person can tell, before and after sending, which working agent a message
reaches and when; and the message they wrote is visible afterwards, in the
feed and in the agent's thought process, at the point it was read.

This plan sits beside two pieces of work in flight and does not repeat them:

- [PR #1180](https://github.com/UnlikeOtherAI/Nessie/pull/1180),
  `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: a
  working run takes its requester's message in the run's own exchange (its
  reply thread, or the main chat of a one-on-one room), at every structural
  boundary, with a `taking_message` thinking status. **Reach** is decided
  there; this plan assumes it.
- Branch `claude/nessie-thinking-message-input-9fbb7a`: the thought-process
  dialog carries the conversation's composer at its foot while the run
  streams (`ThoughtProcessComposer`), sending the same ordinary message the
  feed's composer sends. **The second doorway** is built there; this plan
  says what both doorways promise and what the sent message looks like.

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

The exchange is the unit of steering; the composer a person types into picks
the exchange. There are already two composers (feed, thread panel) and the
sibling branch adds the third (thought process). All three send one ordinary
message and all three say the same thing about it.

### One predicate, three shapes

`working-agent-composer.ts` becomes `steering-reach.ts`, exporting one
function that every composer and the message sub-line (Part C) call:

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

The thought-process composer uses the same predicate with the run's own root,
so it shows `next_step` exactly when the feed's composer in that exchange
would, and is not drawn when the viewer is not the run's requester.

### The doorway on the bubble

The thinking bubble (`ThinkingBubble.tsx`) gains a reply control beside Pause
and Stop: a small reply icon in the same media-control frame
(`.admin-run-stop-button`). On the compact bubble under a root row it opens
the thread panel on that root with the composer focused; on a phone
(`single`) it pushes the thread route; for a main-chat run it focuses the
feed's composer. It is the one-click path from "I see it working" to "I tell
it something", and the whole answer to "which composer" in a room with
several exchanges going.

### The journeys

1. **Change of mind in a DM.** Fin is working in my DM. The composer says it
   reads this at its next step. I send; 👀 lands on my message within seconds
   and the ticker reads "Reading your new message…"; Fin's one reply covers
   both things I said.
2. **Adding to an agent's work in a shared room.** Under Anna's message a
   compact bubble says Fin is working. I press its reply control; the thread
   opens with the composer focused. If I asked Fin, the placeholder promises
   the next step and the message is taken; if Anna asked, it says Fin will see
   it after it finishes, and my reply drains into Fin's follow-up.
3. **Typing in the room instead of the thread.** Same room. The feed's
   composer says "Message #sales" and nothing more, because a main-chat message
   in a shared room never reaches a run mid-flight. The bubble's reply control
   is one click away.
4. **My agent went back to an earlier message.** In my DM Jev placed Fin's
   reply under an earlier message. The feed's composer says Fin is answering
   in a thread and links it. If I send top-level anyway, the sub-line says Fin
   will see it after it finishes, and it starts Fin's next run.
5. **I sent something and nothing happened yet.** Fin is in a long tool call.
   Under my message a quiet line says Fin reads this at its next step; it
   stays until 👀 appears or the run ends.
6. **Later, what changed the plan?** I open Fin's thought process. Between two
   tool lines is my message, with my name and avatar, where Fin read it.

## Part C — what a steering message looks like

A steering message is an ordinary message the person wrote, in the exchange
they wrote it in. It is never a second kind of message, and after the run it
is history like any other turn: the person said one thing, then another, and
the agent answered both. Three surfaces show its fate while the run lives.

### In the feed and the thread panel

- The row is the ordinary message row, where it was sent — the main chat for
  a DM, the thread for a threaded exchange. A message sent from the
  thought-process composer appears here too, because it is the same message.
- **Sub-line while a run of the agent is live**, under the viewer's own newest
  message in that exchange, drawn from the same `steeringReach` the composer
  used when it was sent, in the message's muted meta style:
  - `next_step`, not yet marked: *"Fin reads this at its next step"*.
  - 👀 on the row: the sub-line goes; the marker is the state. (The marker
    arrives as the ordinary working-marker reaction the feed already paints.)
  - `after_finish`: *"Fin will see this after it finishes"*, until the run
    ends and its follow-up run's bubble appears.
- The sub-line is client-derived and needs no server event, like the
  liveness hint (`useAgentLivenessHint`): own message, live run, exchange,
  marker present or not. It never names a message the viewer did not write.
- No permanent mark. The thought process is the record of *when* it was read;
  the feed is the record of *what* was said.

### On the ticker

The `message` chunk (below) renders on the ticker as *"Reading your new
message…"*, replacing the old plan's latest line on the bubble in the feed,
under the root and in the panel, the moment the claim commits — the line
PR #1180 planned as a `taking_message` status, carried by the chunk instead.

### In the thought process

The thought-process dialog is a timeline — reasoning, tool lines, statuses —
and the person's interjections belong on it, at the point they were read:

- **The message is persisted in the thought log itself.** A fourth
  `RunThinkingChunkKind`, `message`: `content` is the person's text exactly
  as the run took it, and `RunThinkingChunk.messageId` — a nullable
  app-enforced pointer exactly like `toolCallId` — names the feed message it
  was. `deliver` (`run-steering.ts`) writes one `message` chunk per taken
  message, in seq order, in the same claim transaction that deletes the
  waiting rows and writes `run.steered`, so the log and the claim agree even
  when the worker dies between them. One migration: the enum value and the
  column. The chunk replaces PR #1180's `taking_message` status rather than
  sitting beside it — one event, one row — and that plan should adopt it; the
  ticker renders the kind as *"Reading your new message…"* the way it renders
  a status today.
- **Why a copy, not only a pointer.** The thought process is the record of
  what the run read, and a taken message is by construction unrestricted in
  its room (one whose lineage would restrict the reply is never taken), so the
  copy discloses nothing the thread's visibility gate does not already allow.
  The log stays readable on its own — no feed lookup, no fetch for a reply in
  a thread the viewer never opened — and a message later edited or deleted in
  the feed still shows in the log as the run saw it, with the pointer leading
  to the live row or its tombstone. `MessageRefChip`'s no-copy rule is a rule
  for a *reply* carrying another message's text into a new audience; this is
  the run's own transcript.
- **Rendered** as a message row inside the timeline — the person's avatar
  (`IdentityTile`), name and the chunk's text — with the author resolved from
  the pointer (`messageId` → `userId`), and a jump to the message in the feed
  or the thread panel. The bootstrap and full-log routes already return
  chunks; they add the kind and the pointer.
- **While it waits.** A message the viewer just sent from the dialog's
  composer, or from the feed into this exchange, is shown as one client-only
  row pinned at the foot of the timeline — their message with the same
  sub-line as the feed's (*"Fin reads this at its next step"* /
  *"…after it finishes"*). When the durable `message` chunk naming it
  arrives, the pinned row is dropped and the durable row stands where the
  message was read. One row in the end, in the honest place.
- The ticker line and the dialog row are the same chunk seen at two sizes;
  the dialog's row shows the text, the ticker shows that there is one.

## Decisions made

- **A top-level message in a one-on-one room does not steer a thread-anchored
  run.** The main composer points at the thread instead (journey 4). Letting
  it steer would split the exchange: the answer lands in the thread while the
  message sits top-level. Pointing beats guessing.
- **Threads are numbered, not excerpted.** A number is content-free, so a
  label never discloses a root the window withheld, and it is stable for a
  provider's prompt cache across a run's iterations.
- **No "Stop and send".** A hard interrupt stays Stop; a soft one is sending.
  The pieces exist for a combined action later; it adds nothing to routing.
- **No permanent mark on a steered message in the feed.** History reads as a
  conversation; the thought process holds the timing.
- **Other senders' messages still drain**, as PR #1180 decides. Their
  placeholder and sub-line say "after it finishes".

## Delivery

Three slices, each shippable alone with its tests and docs:

1. **The window (Part A).** Worker only. Lands first and independently of
   PR #1180; a threaded run immediately knows its room.
2. **Reach and the shapes (Part B).** After PR #1180's slice 1 (reach) and the
   sibling branch (thought-process composer) land: `steeringReach`, the three
   placeholders, the bubble's reply control, the feed sub-line.
3. **The persisted message (Part C).** The `message` chunk kind and
   `RunThinkingChunk.messageId`, written in the steering claim; the ticker
   line; the dialog's durable and pinned rows.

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
- `admin/test/steering-reach.test.ts`: the three shapes for the feed, the
  thread panel and the dialog; a requester in a shared room's thread gets
  `next_step`; another person gets `after_finish`; the one-on-one main chat
  with a thread-anchored run gets `after_finish` with the run's root.
- `thinking-recorder.test.ts`: a `message` chunk carries the text and the
  message id and renders on the ticker as the reading line; `run-steering`
  tests: the chunk is written inside the claim transaction, one per taken
  message, none when the claim does not commit; the bootstrap and full-log
  routes return the kind and the pointer.
- Browser, headless and local: the sibling branch's `thought-steering` suite
  gains a case — a message sent from the dialog shows the pinned row, then the
  durable row with the person's name once taken, and 👀 in the feed; a second
  case in a shared room's thread, once PR #1180 reach lands.

## Documentation

- `docs/standards/reply-threads.md` → "Reply threads (#233)": replace the
  sentence "Where a run replies and what it reads are separate questions…"
  with the whole-conversation rule and the numbered labels; the reply root
  decides where, never what.
- `docs/standards/tech-and-run-budgets.md` → "A message reaches a working
  run": the three composer shapes, the feed sub-line, the bubble's reply
  control and the persisted `message` chunk, beside PR #1180's additions.
- `docs/standards/design-system.md`: the reply control as the third media
  control on the bubble; the sub-line as message meta.
- `docs/plans/2026-10-09-steering-reach-boundaries-and-visibility.md`: a
  one-line pointer here from §3 (visibility).
