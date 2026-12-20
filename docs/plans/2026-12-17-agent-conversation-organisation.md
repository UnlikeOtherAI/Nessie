# Conversations with an agent, organised by what they are about

Status: design v5, agreed after four rounds of adversarial review (2026-12-17). Scope: **an agent's DM with
one person** — the shared-agent DM, a private agent's home, the Personal Assistant
and the other single-person system-agent DMs. Shared rooms, group DMs and dashboard
chats keep today's behaviour.

## The problem

What an agent does on its own lands wherever somebody happened to be standing:

| Source | Where it lands in a DM today |
|---|---|
| `schedule_task` with no target | the chat it was asked in, for ever (`schedule-target.ts:112`) |
| `schedule_task` with a target | the **oldest** thread of the room, even another conversation (`schedule-target.ts:138`) |
| Trigger editor, API, MCP, mail routing, agent store | the DM's General thread (`trigger-core.ts:268`) |
| CRM watch, newsletter alert, workflow agent step, workflow delivery, "Started work on…" | the DM's General thread |
| Ticket work | one conversation per (trigger, ticket), folded on the client over the rows loaded so far |

Production evidence: the CTO's "Twice-weekly new model & cost review" and an unrelated
"four active tickets follow-up" share thread `059d1d28…`, because both were asked for there.
With a ticket trigger, a hundred tickets are a hundred conversations, and they fill the
30-row pages the folds are computed from.

## The rule

1. **A standing source has one conversation of its own.** Anything that will report more
   than once without being asked again — a recurring schedule, an event, a webhook, a
   mailbox, a workflow, a project's tickets — reports into one conversation bound to it.
2. **A continuation returns to where it was asked.** A one-off schedule, a check-back, a
   research result, a finished delegation and a task set come back to the chat that started
   them. Started outside any chat, a trigger gets its own conversation and anything else goes
   to General, as today.
3. **The person can move it.** "Move this to another conversation" rebinds the source to a
   new or existing conversation. The old one keeps its history and, once work already in
   progress there has finished, receives nothing more.
4. **Tickets are organised by project.** An agent's ticket work in one project is one
   conversation in the DM. The ticket is where one ticket's work is found.

General stays what people write outside any conversation, plus one-off notices that belong
to no standing source (an approval card, a missed call).

## Decisions

### D1. Where a trigger was approved, and where it reports

`target_thread_id` does two jobs today: it is the address that approvals, digests and the launch
revision name, and it is where runs happen. They come apart:

- `target_thread_id` keeps the first job and its meaning: where the trigger was set up.
- **`report_thread_id`** (new, nullable) is the conversation *in the same agent DM* where its
  runs happen. Null means they happen at the target, as today.
- **`agent_trigger_deliveries.run_thread_id`** (new, nullable) is the thread one occurrence was
  given when it was first queued. It never changes.

A standing trigger whose room is an agent DM gets a conversation of its own in the transaction
that creates it, stored as `report_thread_id`. Its target stays the chat it was asked in, or
General. Two exceptions keep reporting at the target: the person asked for that ("post it
here", stored as a report thread equal to the target), or it is a `skipWhenEmpty` schedule,
whose target thread is its input (`trigger-empty-skip.ts`). Standing kinds are an explicit list
in the chokepoint. Left out: platform-managed triggers (check-backs, research wakes, channel policy,
repositories), an agent's own mailbox, untrusted-input routes, events that work in a thread per
subject, one-offs, arrival watches for one arrival (`docs/standards/arrival-watches.md`) and manual
triggers. A pending one-off, a live watch or a manual trigger can still be moved. A repeating watch is
standing; an ended one is no source at all.

**Why this is safe.** The room is the whole audience: an agent DM has one reader, and an ordinary
conversation in it has no ACL of its own. `report_thread_id` can only name such a conversation, so
it widens nothing. Approvals, the launch revision, the fire lock and every queued, parked,
retrying or check-back-holding occurrence are untouched by it.

**One question, one helper.** These ask "is this run where its trigger reports?" by comparing the
run's thread with the trigger's target: `scheduled-trigger-admission.ts`,
`personal-automation-grant.ts`, `clients-carried-reader.ts`,
`email-trigger-reply-dispatch-authority.ts`, `dev-build-tools.ts` (both places) and
`nested-manual-authority.ts` (SQL). They ask the occurrence instead: the run's thread equals its
delivery's `run_thread_id`, or the target when none was recorded. That is as tight as today and
does not change when the trigger moves. A continuation holds no receipt of its own: its delivery is
the one its lineage holds (`resolveRunOccurrenceDelivery`, one recursive read). The answer is typed:
`found`, `none` (no receipt anywhere in a sound ancestry, compared with the target as before) or
`invalid` (a loop, another thread, agent, organisation, trigger or principal, or a missing receipt),
which every caller refuses and never compares with the target. The helper has one TypeScript and one SQL form in the
shared contract. `sentry-triage-scope.ts` and `private-agent-placement.ts` stay as they are: the
first only admits project channels and the second already admits the whole home.

**Outside the database, `targetThreadId` keeps meaning "where it reports".** The trigger record
every client reads returns `report_thread_id ?? target_thread_id`, so the trigger page, the
conversation's Triggers panel, MCP and the installed iOS app stay right without learning a new
field. An edit that names the thread a trigger already reports to is no change of destination;
one that names any other thread is, even the target it was approved at.
`triggerReportThreadId(trigger)` is what everything that starts work or filters by conversation
uses: `queueTriggerRun`, `scheduled-message.ts`, `trigger-dispatch.ts`, `internal-event-hooks.ts`,
`trigger-queries.ts`, `schedule-tools.ts`, `email-trigger-setup.ts`.

An app's reconnect card is offered where the routine reports now. In an agent DM it restarts every
routine of that person and agent in that room that the same failed connection paused, whichever
conversation they report to, so a move cannot strand it. Other rooms keep matching by thread.

Every standing DM trigger takes this path from its first fire, so a missed reader fails in the
ordinary tests, not only after a move.

**The fire.** The route is read once, with the trigger, when the fire starts; the run, its kickoff and
the delivery's `run_thread_id` are written from it in one transaction. Locks and their order do not
change. A fire that began before a move finishes in the old conversation, like anything else already
under way, so there is nothing to compare or restart. A destination edit changes the launch revision
and stops such a fire as it does today. The thread is recorded even when queueing fails, so a retry
continues in the same conversation.

**Editing the destination** in the trigger editor clears `report_thread_id` (enforced by a database
trigger, so no writer can forget) and, when the new room is an agent DM, opens a fresh
conversation. Turning `skipWhenEmpty` on clears it the same way; turning it off opens one. An edit
that makes a one-off recurring opens one too. The revision and approvals behave as they do today.

**Seen when it first speaks.** "On first use it creates a conversation" is what the person sees. A
conversation is listed, searchable and counted only once something visible has been said in it.
Today's activity read (`loadLastMessageAtByThread`) counts hidden `system` kickoffs, so a check
that found nothing would list an empty conversation, and every silent sweep would lift it to the
top. One **feed-visible** predicate is extracted from `message-unread.ts` (visible role or
ticket-work event, not deleted; no read state in it). Conversation lists apply it before the
candidate limit, for admission and for order; both title searches require it; "New conversation"
never reuses a bound thread. Each read asks it in keyset batches of 500, 2,000 and 5,000 rows and then
stops, so it costs at most six statements; a reader with more than 7,500 newer silent threads in one
arm sees none of the older ones, as the 1,000-candidate window did before. A conversation whose trigger was deleted before it ever spoke
simply stays unseen; nothing deletes threads today and this does not start.

**Titles.** The trigger's name if the DM's own person set it up, else a neutral label for its kind
("Scheduled updates") supplied when it is read. Instructions are never used: a title carries no
disclosure basis and they can quote restricted content. Renaming a trigger later does not rename its
conversation; the person can, because every one of these is started in their name
(`startedByUserId`), which is what `renameThreadForUser` asks for.

### D2. Ticket work keeps its own thread and stops being a conversation in the list

Putting a project's tickets in one `Thread` was considered and rejected. The thread is the
run slot, the model's window and the steering address. One shared thread would run a
project's tickets strictly one at a time, show every ticket run every other ticket's replies
and steers, and send a steer to whichever work record is newest
(`ticket-thread-message-dispatch.ts:99`, `prompt-conversation.ts:393`).

The per-ticket thread stays as the ticket's *workspace*. The DM gets one **project
conversation** per (DM, agent, project), created on first use:

- **Whose DM.** A private agent's ticket work already lives in its owner's home: every piece
  of work gets a card there, whoever or whatever started it. A shared agent's ticket work
  lives in the project's channel: the person who started a piece of work gets its card in
  their own DM with the agent, as today. Work a shared agent picked up unprompted is in the
  project's channel and on the ticket, and is nobody's DM. The person must be an active member of
  the organisation and of the work's live project, by the workspace's own rule
  (`ticketWorkAccessFor`), before any DM is resolved.
- **The card.** The existing live "Started work" card, one per piece of work, moves here from
  General. `ensureTicketWorkCard` writes it if it is missing, with an id derived from the work and
  the conversation, so news never arrives without one and two at once cannot write two. News ids
  derive from the work and the event. Picking up work in a private agent's home queues the card
  whoever started it; a shared agent's unprompted work queues nothing. A card written before this
  change, in General with `id = work.id`, stays the card while it is in the same DM. A card the
  person deleted mutes that work's news in the DM. Titles, board and project names are data: one line
  in a code span.
- **The news.** It asked a question (posted only while that question is still open), it is
  stuck where only a person can clear it, it finished or was cancelled: a reply under that card.
  The existing "merged" notice goes the same way. Bulk teardowns (a trigger switched off, machine
  access ended, an owner deactivated, a board source removed) post nothing. The main feed stays one
  live card per piece of work. When the ticket moved to a project the person cannot open, nothing
  new is written and no ticket text is shown: only an end is posted, under a card that exists, as
  "a ticket that moved to another project".
- **Answering.** A reply under a card is about that ticket because the exchange names it. The
  run that answers is told the ticket, its work's status and the open question, and passes
  instructions or answers on with `agent_conversation_send`. For a ticket workspace that tool
  forwards the person's own message, word for word, as their steer: only on their own live turn
  of one typed message — a run whose lineage leads, through Restarts that person pressed, to chat
  ingress's `conversation_message` delivery for that very message and person — never on a run
  somebody else resumed, only after the workspace's own admission, only with board-edit authority
  read live (`canActorEditProjectBoards`), and, in a card's exchange, only to that card's work.
  The exchange is the message's own reply root, which the run's anchor must match or lack; for a
  top-level message it is the anchor Jev chose when that is another message. The anchor is the one
  the run resolved in memory, as its facts read it; a stored anchor that differs is refused. A
  second message in the turn (drained, batched, steered or a taken thought steer, on any run of
  it) gets its own refusal: ask which to pass on, or point to the ticket. One steer per message and
  workspace, read once the turn is found to be the person's own: a repeat by the same person
  answers with the work the first reached, unless the message was edited since; then nothing more
  is sent and the correction belongs on the ticket. A deleted message is no longer the person's
  turn, and an edit or deletion before anything was sent is a change of mind, refused as such. The
  own-turn rule is the one D3's move reads (`personsOwnChatTurn`). The model
  chooses whether and where, never the words. The
  steer names the work record, and its dispatch wakes nothing if that record is no longer the
  live one, checked when it is written and again when it is dispatched, so an answer for
  finished work never wakes a later restart of the ticket. When nothing would wake (the work
  ended, or its trigger does not follow messages) the tool says so and points to the ticket. Whether
  a reply is an answer, an instruction or a question about the ticket is the model's judgement;
  no reply is silently treated as a steer. `send_message` can reach a ticket workspace today with words
  the model wrote; both tools go through one writer that applies these rules. It writes a plain steer
  by the person, as posting in the work thread does, and never through `createAgentMessage`: the DM
  run's private sources on it would hide the answer from the ticket's own run. So it accepts only a
  message the person typed that carries no restricted source itself; otherwise it says why and points
  to the ticket.
- **One reply, one ticket.** Replies under different cards are never folded into one run, neither
  when waiting messages are drained together nor as a message steered into a run in progress.
- **Tickets tab.** The same conversation list, filtered by the server to this agent's work
  threads in this project, in whichever room they live (a shared agent's are in the project's
  channel), through the ticket read gate before paging.
- **After a move.** Work already under way gets a fresh card in the new conversation with its
  next piece of news; replies never cross threads.

Workspace threads (ticket, document review, internal-event subject) leave conversation lists
by default. Their doorways are the ticket, the document, the card, the Tickets tab and the
agent's Activity page.

**One place counts.** In an agent DM a workspace thread adds nothing to the room's unread count,
recency or push badge (`message-unread.ts`, `channels.ts`, `channel-records.ts`,
`unread-direct-messages.ts`, `push-badge.ts`); its news under the card does. A document review or
internal event that asks the person for something still raises its own alert. Channels are
unchanged.

**Access.** The project's name is not stored as the title, because a conversation list carries no
disclosure basis (`ticket-work.ts:200`). The record's title is the person's own rename, else the
project's current name if this reader may open the project now, else "Project work". Search (one
added arm: bound projects this reader may open, by name), `source`, tool output and the header use
that projection, and `agent_conversations_list` keeps its "Private conversation" redaction outside
the DM itself. Cards and news carry the project's basis, as the card does today.

### D3. A move is one write

`moveConversationUpdates` sets `report_thread_id` on the triggers and `thread_id` on the bindings
(Data) that report into the old conversation. It takes effect with the next occurrence. What had
already started or been queued, its retries, and any check-back or research it started, finish in the
conversation it was queued in. An event accepted but not yet queued goes to the new one. Nothing is
re-approved, cancelled, replayed or made to wait.

- **Who.** Only the DM's own person, live: in the UI, or through a run they are talking to. They
  need not be an admin, because a move inside their own DM changes only where they read it. "A run
  they are talking to" is one rule shared with D2's steer (`personsOwnChatTurn`): its lineage
  leads to chat ingress's delivery of their message, through Restarts they pressed and Continues;
  a replay names them as the presser; and every message of the turn — its own, batched, drained
  and steered — is their own composer message. A message a connected app (an AI app or other
  program connected over MCP) sends for the person counts as theirs here, as it does everywhere
  else: it carries the person's authorship, the run it starts acts as the person, and the
  person granted the app the right to write in their conversations (`channels_write`). The
  move and the steer then ask what they ask of the person (their own DM; for a steer, the
  right to edit the ticket's board) and nothing more of the app: no further scope, and no
  recheck of the app's grant in a turn already running, which finishes as it does for every
  other conversation tool. The effects are the same as when the person asks themself, and
  nothing names the app; the audit rows of the move and of the steer carry its credential.
  (Ruling of 2026-12-18: what an agent is permitted to do, it does, quietly. An earlier draft
  refused such turns and marked the message `postedBy: 'program'`; both are gone.)
- **A steer is the person's, whatever sent their message.** A ticket change an app makes
  directly keeps origin `token` and starts or steers nothing. An answer passed on from the
  person's own conversation counts as the person's (`session`), and the board right is asked
  again before the work wakes.
- **A shared email is never passed on.** A message made by sharing an email
  (`mailSurfaceDoorway`) can hold an excerpt of a personal mailbox, which the person's own DM
  takes without the confirmation a shared room asks for. The steer refuses it, whoever sent it.
- **What.** By default everything that reports into the conversation, whoever set it up, including
  a pending one-off set to report there; or named sources, from any conversation of that DM, so
  "move that check" works in the chat where it was just scheduled. A source the person may not
  read moves too and is named only by its kind.
- **Where to.** A new conversation, or an ordinary one in the same DM with the same agent. Never
  General, a workspace, an SMS, email or booking thread, or another room. A `skipWhenEmpty`
  schedule is refused, with the reason.
- **What is left behind.** The old conversation keeps its history and stops being bound. The new
  one opens with a code-written reference card that links the old, and a run whose report thread
  is not its target is told which conversation it was set up in, so it can read it when its
  instructions refer to something said there.

Two earlier designs were rejected in review. Rewriting the target with its approvals needs every
in-flight check loosened and every stored approval re-stamped. Holding the move until nothing is
in flight can wait for ever behind an unanswered approval or a repeating check-back.

### D4. One chokepoint

`packages/team-admin/src/agent-source-conversation.ts` is the only code that decides where a
standing source reports in an agent DM. Creation paths call it; none picks a thread itself.
`schedule-target.ts`'s oldest-thread lookup is deleted: a named room that is not an agent DM
uses its General thread, as the trigger editor does.

Today's callers that name General or the current chat themselves are rewired:
`trigger-create.ts`, `schedule-target.ts`, `mail-automation-triggers.ts`, both
`email-trigger-setup.ts`, `trigger-internal-event-config.ts`, `crm-record-watch-delivery.ts`,
`subscriber-alerts.ts`, `workflow-agent.ts`, `workflow-delivery.ts`,
`ticket-work-started-ack.ts` and `ticket-work-merged-pr.ts`.

### D5. Sources without a trigger thread of their own

| Source | Conversation |
|---|---|
| A project's ticket work | one per project |
| Workflow agent steps and workflow deliveries | one per workflow |
| Watched CRM records | one for all of them: there can be hundreds |
| Newsletter subscriber alerts | one |
| Fixed internal-event triggers, mail routing | their trigger's own (D1) |

A task set's result returns to the conversation that started it. Workflow steps find an earlier
receipt or run by its deterministic id before asking where to report, and the CRM watch's run
admission accepts any ordinary conversation of the canonical DM instead of requiring General.

Unchanged, because they already have the right home: SMS and booking threads (one per sender
or request), agent email threads, DeepSignal's single rolling digest, an approval card, a
missed call, an announcement reminder, and a checklist a person runs by hand.

## Data

One additive migration, listed in `deploy-incompatible-migrations.json`: an old worker cancels a run
that is not in its trigger's target thread, so the deploy stops the old API and worker before it
applies. Old and new code never run together.

```sql
ALTER TABLE agent_triggers
  ADD COLUMN report_thread_id uuid NULL;
-- threads gains UNIQUE (id, channel_id). (report_thread_id, target_channel_id) references it, so it is
-- always the same room, ON DELETE SET NULL (report_thread_id).
-- CHECK (report_thread_id IS NULL OR target_channel_id IS NOT NULL): MATCH SIMPLE would skip the key.
ALTER TABLE agent_trigger_deliveries
  ADD COLUMN run_thread_id uuid NULL REFERENCES threads(id) ON DELETE SET NULL;
-- BEFORE INSERT OR UPDATE: a changed target_channel_id or target_thread_id sets report_thread_id to
-- NULL, and so does a config whose skipWhenEmpty is true.

CREATE TABLE agent_conversation_bindings (
  id uuid PRIMARY KEY,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  agent_id   uuid NOT NULL REFERENCES agents(id)   ON DELETE CASCADE,
  thread_id  uuid NOT NULL,  -- (thread_id, channel_id) references threads (id, channel_id) ON DELETE CASCADE
  kind text NOT NULL CHECK (kind IN ('project','workflow','crm_watches','newsletter_subscribers')),
  project_id uuid NULL REFERENCES projects(id) ON DELETE CASCADE,
  workflow_installation_id uuid NULL REFERENCES workflow_installations_v2(id) ON DELETE CASCADE,
  CHECK ((kind = 'project') = (project_id IS NOT NULL)),
  CHECK ((kind = 'workflow') = (workflow_installation_id IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (channel_id, agent_id, kind, project_id, workflow_installation_id)
);

ALTER TABLE threads ADD COLUMN work_kind text GENERATED ALWAYS AS (CASE
  WHEN metadata ? 'internalEvent' THEN 'event'
  WHEN metadata ? 'triggerId' AND metadata ? 'taskId' THEN 'ticket'
  WHEN metadata ? 'triggerId' AND metadata ? 'pageId' THEN 'document' END) STORED;
```

- A trigger's binding is its `report_thread_id`. `advance_trigger_launch_revision` does not name
  the column and is not changed.
- Every other source is a row in `agent_conversation_bindings`: this is where the project id is
  saved. One conversation can hold several. Find-or-create runs under an advisory lock on
  (channel, agent, source), so two first reports open one conversation and leave no orphan.
- `work_kind` is computed from the marker the three writers already store, so it needs no
  backfill and no writer can miss it. Adding it rewrites `threads` once,
  while no old or new code is running.
- **Existing triggers and tickets.** `runReconcile`, the idempotent job every deploy already runs
  between the migrations and the rollout (and local mode before it listens), brings them over:
  - each live standing trigger in an agent DM whose target is **General** and whose report thread
    is null gets a conversation. "Standing" is the chokepoint's list, so one-offs, manual,
    `skipWhenEmpty`, untrusted-input, CRM-watch, booking and platform-managed rows are left out.
    Only `report_thread_id` is written: no approval, no message. A trigger that reports into
    somebody's chat stays there until the person moves it, because its instructions may lean on
    what was said in that chat;
  - each live piece of ticket work in a private agent's home that has no card anywhere in that DM
    gets one, and its open question if it has one, in the project conversation, without a push.
    Work whose card is in General (`id = work.id`) gets nothing written: its next news goes under
    that card.

## Shared contract (built first, alone)

```ts
// @nessie/schemas
AgentConversationRecord.source: {
  kind: 'schedule' | 'event' | 'project' | 'workflow' | 'crm_watches' | 'newsletter_subscribers'
  projectId?: ProjectId          // only when this reader may open the project
} | null                         // on the summary (Tree) and the full record (Classic)

// @nessie/team-admin
resolveAgentDirectRoom(db, { channelId, agentId }): Promise<{ personUserId: string } | null>
triggerReportThreadId(trigger): string | null
isOccurrenceThread({ trigger, delivery, run }): boolean      // and occurrenceThreadSql(...)
resolveRunOccurrenceDelivery(db, { runId, agentId, threadId, organizationId })
  : Promise<{ kind: 'found'; runThreadId: string | null } | { kind: 'none' } | { kind: 'invalid' }>
openTriggerConversation(tx, { agentId, channelId, name, personUserId }): Promise<{ threadId: string }>
ensureBoundConversation(tx, { channelId, agentId, personUserId, kind, projectId?, workflowInstallationId? })
listConversationSources(db, { viewer, threadId | channelId }): Promise<{ id, kind, name, threadId, projectId }[]>
moveConversationUpdates(tx, { actor, from: { threadId } | { sourceIds }, to: 'new' | { threadId }, title? })
```

`source` is non-null when the thread has a binding or is where a live standing trigger reports: a
recurring schedule, interval, event or webhook; not retired, not platform-managed. With several, a
project comes first, because its name and its Tickets tab hang on it, then any other binding, then a
trigger; the newest within each. A pending one-off does not make a chat a standing conversation. One loader
reads every source for the list, the run's note, the move and `listConversationSources`, in that order, with
a `standing` flag; `source` is the first standing one. A project's name and id follow ticket work's rule:
the reader's current membership, no organisation-admin shortcut.

List input gains `bound: 'only' | 'exclude'` and `work: 'ticket' | 'document' | 'event'` with
`projectId`. Absent `work`, workspace threads are excluded. Both are `where` clauses inside
each arm, before the candidate limit, so pages are whole.

## Doors

**Agent tools.**

- `schedule_task` / `schedule_message` gain `conversation: 'own' | 'here'`. Recurring and
  interval default to `own` in an agent DM; once defaults to `here`. The description says a
  run in its own conversation does not see this chat, so the instructions must stand alone.
  The receipt names the conversation. When a live DM request creates a repeating task,
  `schedule_task` serializes creations for that message, including on Restart. An active task
  from the same request with the same name, instructions, timing and setup thread already
  does the work. Asking for a different reporting conversation returns the existing task ID
  and leaves its destination unchanged. Use Move to change where it reports. Another message
  can ask for the same task. Cancelled tasks and one-offs are outside this check.
- `agent_conversation_move` `{ conversation?, to: 'new' | <id>, title?, sources? }`. It runs
  only on the DM person's own live turn in that DM. It posts the existing conversation card for
  the destination and says what moved, what stayed and why. It also says that work already
  started finishes where it started. The new conversation opens with a code-written card that
  links each conversation the sources left, one card per pair. The model decides from the
  person's words whether they asked for a move. The run's note names the tool only when
  movable reports into the chat. A refused destination amendment gives the exact Move
  arguments when the tool is available and the requested placement differs.
  A retry of the same message and arguments finds the first attempt's receipt and writes
  nothing new; the updates named are keyed sorted, so their order does not matter. `sources` and
  `conversation` together are refused with a sentence. Every message of the turn — batched,
  drained or steered — must be the person's own; one a connected app sent for them is (D3 "Who").
- `agent_conversation_send` into a ticket work thread, as D2 says. Without a live requester it
  stays refused.
- `agent_conversations_list` labels each row with its source or its ticket.
- A run in a bound conversation is told what reports there.

**REST.** `POST /api/v1/agents/threads/:threadId/move-updates` `{ to: 'new' | <id>, title?,
clientRequestId? }` moves everything that reports into that conversation. It does not take
`sourceIds`, because the tool alone moves single sources. Refusals are HTTP errors: a missing or
foreign thread is 404 `THREAD_NOT_FOUND`, a missing destination is 404, nothing to move and the
same conversation are 409, and a refused destination is 422 with its reason.
`GET /api/v1/agents/threads/:threadId/sources` lists what reports there. A source the person may
not read is listed by its kind and has no name. Both routes answer the person alone, in their own
session (`isPersonsOwnSession`): their bearer token, a paired agent or MCP client acting for them,
a voice credential or a delegated identity gets 404 `THREAD_NOT_FOUND`. Neither route has an MCP
tool.

**The receipt.** Every keyed move (the REST `clientRequestId`, the tool's message and arguments)
keeps a receipt, `agent_conversation_move_receipts`, keyed by person and key and deleted with its
room: what moved, from where, what stayed and why, and where to. It is written in the move's
transaction under a lock on the key. A repeat with the same input, whichever destination form it
named, answers from the receipt with the original ids, names each source under the person's access
now, and writes nothing. The same key with other input is refused: REST answers 409
`CLIENT_REQUEST_ID_REUSED` on `clientRequestId`. A destination deleted since reads as
`destination_not_found`. The move is checked against the caller's room before any other verdict.

**Audit.** A move is audited as `conversation.updates_moved`, an answer passed on to a ticket as
`ticket.work_steered`: ids only, once the write has committed, and not again for a repeat. Neither
waits for the organisation's audit lock while it holds the triggers' or the work's rows, which
deleting an agent takes the other way round; a row that cannot be written is logged and the move or
answer stands. Both rows name the credential of the connected app whose message asked, if one did,
and still do when the person restarts that run (each message's own receipt keeps it). When an app's
message was drained or steered into the turn, the latest such message's app is the one named.

**Deleting the agent.** A move, an edit that may open a conversation and the reconcile take the
agent's row before its triggers' (`lockLiveAgent`), as deleting the agent does, so neither waits for
the other for ever. Once the agent is deleted a move answers `not_found` and an edit finds no trigger.

**Realtime.** The admin no longer refetches every conversation list on every `message.new`. The
server publishes the content-free `conversation.updated` on the DM's channel scope, once and after
commit, when an agent DM's list changes:

- A move refreshes every conversation it touched. Each reference card also sends
  `message.new` with `silent: true` so it refreshes the transcript without a banner.
  A retry announces the conversation updates again, without another card or alert.
- an agent-DM conversation's first visible message (`announceFirstVisibleMessage`), at the end of
  work nobody waits on: an automation run, and a ticket card when its writer calls it. Whether
  something still reports into it is not asked, so a source moved or retired while its run wrote
  still lists the conversation it wrote in;
- a trigger whose report conversation is in an agent DM created, edited, paused, resumed,
  reauthorised, retired or deleted (`triggerConversationPlace` before and after,
  `announceConversationPlaces`): REST and MCP trigger writes, the pause, resume and reauthorise
  routes, `schedule_task` create, amend and cancel (`here` included), the PA trigger tools, and
  mail routing triggers placed or retargeted by mailbox rule settings (the accounts route, the MCP
  account tool, the PA tool) and by email-trigger setup (`POST
  /api/v1/workflows/agents/:agentId/email-trigger` and its PA tool).

An ordinary chat turn runs no extra query. On `conversation.updated` the admin refetches the
conversation, the agent's conversation lists (each conversation's sources sit under them), and
its trigger reads: live, activity and Done. Trigger creation over REST and
MCP takes `conversation: 'own' | 'here'` for an agent DM: `own` unless the caller names a thread,
and the editor always sends one of them. The record returns where the trigger reports.

**Admin.**

- The DM's list (Classic column and Tree) has a section **Ongoing** above the chats: one row
  per bound conversation, newest first, with an icon for its source. Five, then "Show more".
  Chats page on their own below. The Tickets and Documents folds go from these lists and stay
  on the agent's Activity page, filtered by the server.
- A bound conversation's header menu has **Move updates to a new conversation**, which opens
  the new one. Its Triggers tab shows what reports there. Today only an organisation admin may
  read a shared or private agent's triggers. The DM's person, in their own session, may now also
  read the triggers they set up that post into their own live DM with the agent, in their
  selected team, through one function (`ownDirectRoomTriggerHolder`) for the agent's Triggers
  tab, its Done list and activity, and the trigger's own page. Owning the room is the admission,
  so shared, private and global agents are covered; a ticket trigger also needs its board to be
  editable by them now, and a mailbox rule its mailbox rule. A trigger of theirs in a project
  room is not read this way, and any other source they see by its kind. It never widens what an
  owner, an admin or the Personal Assistant's person reads, and MCP and tokens keep the
  manager-only rule. Editing keeps today's rule.
- The trigger page's Target names and links the conversation. When the destination is a
  DM the editor says updates get their own conversation; opened from a conversation's Triggers tab
  it also offers "Post in this conversation".
- Project conversations have the Tickets tab.
- [Mobile conversation lists, navigation and retries](2026-12-18-agent-conversations-mobile.md)
  use the shared mobile library. The hosted screen keeps a partial move and its explanation together.

**Documentation.** `/docs/agent-conversations` and `/docs/agent-automations` in every website
locale, seven admin locales, a release note, and the standards this changes (`reply-threads`,
`ticket-work`, `trigger-visibility`, `internal-events`, `personal-assistant-tools`).

## Verification

1. **Database:** created with its trigger and unlisted, unsearchable and uncounted until a
   visible message; a silent fire neither lists nor lifts it; two concurrent first tickets in
   one project open one conversation; 120 tickets leave the first page all chats; another
   team's, another person's and a revoked reader's rows and project names stay hidden, in
   lists, search and tool output.
2. **Report thread and move:** for every trigger kind and every reader in D1, a run in the report
   thread is admitted and each approval (carried person, own model, automatic email reply) holds
   when it held and stays broken when it did not; a running, parked, waiting, retrying or
   check-back-holding occurrence finishes in the old conversation exactly once and the next lands in
   the new one exactly once; a webhook accepted before a move and queued after it runs once, in the
   new one; a fire or a manual run racing a move runs once, in one of the two; a reconnect card in
   the old conversation still restarts the moved routine; a destination edit clears the
   route and asks for approval as today; every refused destination, and every source of another
   person's DM, is refused.
3. **Agent behaviour with a real model**, in English, Czech, slang and misspelt input: "check
   this twice a week", "post it here", "move this to another chat", an answer and a question
   under a ticket's card, and near misses that must move or steer nothing.
4. **Browser**, 1280 and 390 px, every state, reviewed by a first-time-user pass.
5. **After merge, in production:** a real schedule, a move, a webhook, and a ticket trigger
   with several tickets in one project.

Each guard is shown to fail without its fix.

## Not in this change

Archiving conversations; moving old messages; shared rooms; per-person sort or pinning; an
MCP tool for moving; moving a pending check-back; moving a chat-bound trigger without being asked.
