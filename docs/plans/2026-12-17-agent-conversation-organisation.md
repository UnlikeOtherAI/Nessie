# Conversations with an agent, organised by what they are about

Status: design, under adversarial review (2026-12-17). Scope: **an agent's DM with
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

### D1. Opened when the trigger is made, seen when it first speaks

"On first use it creates a conversation" is what the person sees. Underneath, the thread is
created in the transaction that creates the trigger and stored as `target_thread_id`. A
conversation is listed, searchable and counted only once something visible has been said in
it, so it appears with its first report.

Rejected: creating it inside the first fire. `target_thread_id` is part of the launch
revision, the carried-authority digest, the personal-inference grant and the fire lock, so a
late bind would cancel the very run that caused it.

Today's activity read (`loadLastMessageAtByThread`) counts hidden `system` kickoffs, so a
check that found nothing would list an empty conversation, and every silent sweep would lift
it to the top. One **feed-visible** predicate is extracted from `message-unread.ts` (visible
role or ticket-work event, not deleted; no read state in it). Conversation lists apply it
before the candidate limit, for admission and for order, and title search requires it.

The conversation always has a title (the trigger's name, else the first line of its
instructions), so "New conversation" never hands it out as an empty chat. A renamed trigger
renames it while the two still match.

A schedule with `skipWhenEmpty` reads new messages **from its target thread**
(`trigger-empty-skip.ts`). That thread is its input, so it keeps reporting where it reads: it
is never given a conversation of its own and a move refuses it and says why.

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
  project's channel and on the ticket, and is nobody's DM.
- **The card.** The existing live "Started work" card, one per piece of work, moves here from
  General. `ensureTicketWorkCard` finds or writes it, so news can never arrive without one,
  including for work that ended before its acknowledgement ran.
- **The news.** It asked a question, it finished, it failed or was cancelled: a reply under
  that card. The existing "merged" notice goes the same way. The main feed stays one live card
  per piece of work.
- **Answering.** A reply under a card is about that ticket because the exchange names it. The
  run that answers is told the ticket, its work's status and the open question, and passes
  instructions or answers on with `agent_conversation_send`, which writes the person's own
  words into the work thread as their steer, gated by `canPostInTicketWorkThread` and by that
  exact work record still being live. Whether a reply is an answer, an instruction or a
  question about the ticket is the model's judgement; no reply is silently treated as a steer.
- **Tickets tab.** The same conversation list, filtered by the server to this agent's work
  threads in this project, in whichever room they live (a shared agent's are in the project's
  channel), through the ticket read gate before paging.
- **After a move.** Work already under way gets a fresh card in the new conversation with its
  next piece of news; replies never cross threads.

Workspace threads (ticket, document review, internal-event subject) leave conversation lists
by default. Their doorways are the ticket, the document, the card, the Tickets tab and the
agent's Activity page.

**One place counts.** In an agent DM a workspace thread adds nothing to the room's unread
count, recency or push badge (`message-unread.ts`, `channels.ts`, `unread-direct-messages.ts`,
`push-badge.ts`); its news under the card does. A document review or internal event that asks
the person for something still raises its own alert. Channels are unchanged.

**Access.** The project's name is not stored as the title, because a conversation list
carries no disclosure basis (`ticket-work.ts:200`). The record's title is the person's own
rename, else the project's current name if this reader may open the project now, else
"Project work". Search, `source`, tool output and the header use that projection, and
`agent_conversations_list` keeps its "Private conversation" redaction outside the DM itself. Cards and
news carry the project's basis, as the card does today.

### D3. A move waits until nothing is in flight

A trigger's thread is checked against its run's thread at start, at each personal-inference
call, at a CRM read, at an email reply, at a build and at a manual start, and its launch
revision is checked by every check-back and nested run. Those checks stay exactly as they
are. Instead:

- A move writes `agent_triggers.next_thread_id`. `settleTriggerMove` applies it under the
  trigger's row lock when the trigger has **nothing in flight**: no pending or retrying
  delivery, no live run, waiting start, nested run or drained delivery that names it, and no
  pending check-back from its runs.
- It is tried once in the move itself, which is when nearly every move lands, and again at the
  start of each later fire. Until then the trigger keeps reporting to the old conversation,
  and the person is told: "Moves when the work in progress here finishes."
- Applying it changes `target_thread_id`, so the launch revision advances as it does for any
  edit. Nothing is in flight, so nothing is cancelled.
- In the same transaction, each stored approval that names the thread is rewritten for the new
  one **only if it held immediately before**: the carried-authority digest, the
  personal-inference grant (with the revision increment its guard requires) and the email reply
  consent's scope and hash. This compares and rewrites stored facts; it needs no live session
  and grants nothing new. One that did not hold stays broken. Weekly projections cannot target
  a DM and are not involved.
- A fire that read the trigger just before the move returns `scope_changed` from its commit
  lock. Today a webhook is then recorded as skipped and an event is dropped silently. It now
  re-reads the rule once and, if nothing but the thread and its approvals changed, runs the
  same occurrence with the same dedupe key and full admission again.

**Who and where.** Only the DM's own person, live: in the UI, or through a run they are
talking to. They need not be an admin, because a move inside their own DM changes nothing but
where they read it. They may name any standing source of that DM, so "move that check" works
from the chat where it was just scheduled. The destination is a new conversation or an ordinary one in the same DM with the
same agent; never General, a workspace, an SMS, email or booking thread, or another room.
Changing rooms stays the trigger editor's destination change, with today's re-approval.

**What stays.** The old conversation keeps its history and stops being bound. Check-backs and
research already under way finish where they were asked. A code-written reference card opens
the new conversation and links the old one, so the person and the next run can both find the
earlier reports.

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

A task set's result returns to the conversation that started it. Workflow steps find an
earlier receipt or run by its deterministic id before asking where to report, and the CRM
watch's run admission accepts its bound conversation instead of requiring General.

Unchanged, because they already have the right home: SMS and booking threads (one per sender
or request), agent email threads, DeepSignal's single rolling digest, an approval card, a
missed call, an announcement reminder, and a checklist a person runs by hand.

## Data

One additive migration. An old API replica ignores all of it during the swap, and the worker is
replaced in place, so no old worker ever meets a run bound the new way.

```sql
ALTER TABLE agent_triggers
  ADD COLUMN next_thread_id uuid NULL REFERENCES threads(id) ON DELETE SET NULL;

CREATE TABLE agent_conversation_bindings (
  id uuid PRIMARY KEY,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  agent_id   uuid NOT NULL REFERENCES agents(id)   ON DELETE CASCADE,
  thread_id  uuid NOT NULL REFERENCES threads(id)  ON DELETE CASCADE,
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

- A trigger's binding is its own `target_thread_id`. Everything else is a row in
  `agent_conversation_bindings`: this is where the project id is saved. One conversation can
  hold several, and moving one is a one-row update, because these sources carry no thread-bound
  approval.
- `work_kind` is computed from the marker the three writers already store, so it needs no
  backfill and cannot be missed by an old replica.
- A partial index on visible messages, `(thread_id, created_at DESC)`, if the plan shows the
  activity read scanning hidden kickoffs.
- The migration gives existing triggers a conversation **only where two things share one
  today**: a live standing trigger in an agent DM whose thread is General, or is also the
  target of another live trigger. It inserts the conversation and sets `next_thread_id`; the
  ordinary path applies it at the next quiet fire. `skipWhenEmpty` schedules are left alone.
  A trigger alone in a chat stays there until the person moves it.

## Shared contract (built first, alone)

```ts
// @nessie/schemas
AgentConversationRecord.source: {
  kind: 'schedule' | 'event' | 'project' | 'workflow' | 'crm_watches' | 'newsletter_subscribers'
  projectId?: ProjectId          // only when this reader may open the project
  movingTo?: ThreadId            // a move waiting for work in progress
} | null

// @nessie/team-admin
resolveAgentDirectRoom(db, { channelId, agentId }): Promise<{ personUserId: string } | null>
openTriggerConversation(tx, { agentId, channelId, name, instructions }): Promise<{ threadId: string }>
ensureBoundConversation(tx, { channelId, agentId, kind, projectId?, workflowInstallationId? })
moveConversationUpdates(tx, { actor, fromThreadId, to: 'new' | { threadId }, title?, sourceIds? })
settleTriggerMove(tx, triggerId): Promise<'none' | 'applied' | 'waiting'>
```

`source` is non-null when the thread has a binding or is the target (or next target) of a live
standing trigger: a recurring schedule, interval, event or webhook; not retired, not
platform-managed. A pending one-off does not make a chat a standing conversation.

List input gains `bound: 'only' | 'exclude'` and `work: 'ticket' | 'document' | 'event'` with
`projectId`. Absent `work`, workspace threads are excluded. Both are `where` clauses inside
each arm, before the candidate limit, so pages are whole.

## Doors

**Agent tools.**

- `schedule_task` / `schedule_message` gain `conversation: 'own' | 'here'`. Recurring and
  interval default to `own` in an agent DM; once defaults to `here`. The description says a
  run in its own conversation does not see this chat, so the instructions must stand alone.
  The receipt names the conversation.
- `agent_conversation_move` `{ conversation?, to: 'new' | <id>, title?, sources? }`. It posts
  the existing conversation card for the destination and says what moved, what waits and what
  stays. The model decides from the person's words whether they asked for a move.
- `agent_conversation_send` into a ticket work thread, as D2 says. Without a live requester it
  stays refused.
- `agent_conversations_list` labels each row with its source or its ticket.
- A run in a bound conversation is told what reports there.

**REST.** `POST /api/v1/agents/threads/:threadId/move-updates`. Trigger creation over REST and
MCP gives the trigger its own conversation when its destination is an agent DM and names no
thread.

**Admin.**

- The DM's list (Classic column and Tree) has a section **Ongoing** above the chats: one row
  per bound conversation, newest first, with an icon for its source. Five, then "Show more".
  Chats page on their own below. The Tickets and Documents folds go from these lists and stay
  on the agent's Activity page, filtered by the server.
- A bound conversation's header menu has **Move updates to a new conversation**, which opens
  the new one. Its Triggers tab shows what reports there. Today only an organisation admin may
  read a shared or private agent's triggers; the DM's person may now also read the ones they
  set up themselves. Editing keeps today's rule.
- The trigger page's Target names and links the conversation. The editor says updates get
  their own conversation when the destination is a DM.
- Project conversations have the Tickets tab.
- Native apps need no source change: they list rows by recency, hide empty folds and draw the
  started card. They lose the ticket and document rows from the DM list and reach that work
  from the card, the ticket and the document. This is checked on a simulator and an emulator.

**Documentation.** `/docs/agent-conversations` and `/docs/agent-automations` in every website
locale, seven admin locales, a release note, and the standards this changes
(`reply-threads`, `ticket-work`, `trigger-visibility`, `internal-events`, `personal-assistant-tools`).

## Verification

1. **Database:** created with its trigger and unlisted, unsearchable and uncounted until a
   visible message; a silent fire neither lists nor lifts it; two concurrent first tickets in
   one project open one conversation; 120 tickets leave the first page all chats; another
   team's, another person's and a revoked reader's rows and project names stay hidden, in
   lists, search and tool output.
2. **Move:** each of the three approvals survives when it held and stays broken when it did
   not; a running, parked, waiting, retrying or check-back-holding trigger waits and finishes
   in the old conversation exactly once; the next fire lands in the new one exactly once; a
   webhook and an event racing the move both run once; a concurrent prompt edit still skips;
   every refused destination is refused.
3. **Agent behaviour with a real model**, in English, Czech, slang and misspelt input: "check
   this twice a week", "post it here", "move this to another chat", an answer and a question
   under a ticket's card, and near misses that must move or steer nothing.
4. **Browser**, 1280 and 390 px, every state, reviewed by a first-time-user pass.
5. **After merge, in production:** a real schedule, a move, a webhook, and a ticket trigger
   with several tickets in one project.

Each guard is shown to fail without its fix.

## Not in this change

Archiving conversations; moving old messages; shared rooms; per-person sort or pinning; an
MCP tool for moving; moving a pending check-back.
