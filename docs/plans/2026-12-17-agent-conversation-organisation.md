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
   them. Asked for outside any chat, a one-off gets a conversation of its own.
3. **The person can move it.** "Move this to another conversation" rebinds the source to a
   new or existing conversation. The old one keeps its history and receives nothing more.
4. **Tickets are organised by project.** An agent's ticket work in one project is one
   conversation in the DM. The ticket is where one ticket's work is found.

General stays what people write outside any conversation, plus one-off notices that belong
to no standing source (an approval card, a missed call).

## Decisions

### D1. Opened when the trigger is made, seen when it first speaks

"On first use it creates a conversation" is what the person sees. Underneath, the thread is
created in the transaction that creates the trigger and stored as `target_thread_id`. A
conversation is listed only once something has been said in it, so it appears with its
first report.

Rejected: creating it inside the first fire. `target_thread_id` is part of the trigger's
launch revision, carried-authority digest, personal-inference grant and fire lock, so a
late bind would cancel the very run that caused it.

**"Said" has to mean visible.** Today's activity read (`loadLastMessageAtByThread`) counts
hidden `system` kickoffs, so a check that found nothing would list an empty conversation and
every silent sweep would lift it to the top. Conversation lists use the visible-message
predicate that unread counts already use (`message-unread.ts`), for admission and for order.

### D2. Ticket work keeps its own thread and stops being a conversation in the list

Putting a project's tickets in one `Thread` was considered and rejected. The thread is the
run slot, the model's window and the steering address. One shared thread would run a
project's tickets strictly one at a time, show every ticket run every other ticket's replies
and steers, and send a steer to whichever work record is newest
(`ticket-thread-message-dispatch.ts:99`, `prompt-conversation.ts:393`).

So the per-ticket thread stays as the ticket's *workspace*, and the DM gets one
**project conversation**:

- keyed (DM, agent, project), titled with the project's name, created on first use;
- receives the existing "Started work" card, one per piece of work, instead of General;
- receives that work's later news as replies **under its card**: it needs an answer, it
  finished, it failed or was cancelled. The main feed stays one live card per ticket;
- is an ordinary conversation: the person talks to the agent about the project there. A
  reply under a card is about that ticket, because the exchange names it;
- has a **Tickets** tab: the same conversation list, filtered by the server to this agent's
  work threads in this project that the reader may open.

Work threads (ticket, document review, internal-event subject) leave the ordinary
conversation lists. Their doorways are the ticket, the document, the card, the Tickets tab
and the agent's Activity page.

### D3. A move changes routing, not authority

The room is a conversation's whole audience; a thread has no ACL. Moving a trigger between
two conversations **of the same DM** therefore changes nobody's access, and must not cost
the person an approval or an occurrence:

- `advance_trigger_launch_revision` stops counting a `target_thread_id` change whose
  `target_channel_id` is unchanged, and a change to `config.carriedAuthority` alone. Every
  other comparison stays.
- Approvals that name the thread are carried over in the move's transaction, **each only if
  it held immediately before**: the carried-authority digest, the personal-inference grant's
  definition digest, an email reply consent's scope and hash, a weekly projection grant.
  One that did not hold stays broken.
- Run-start admission compares the **room**, not the thread, for an already admitted
  occurrence (`scheduled-trigger-admission.ts:146`). What had already arrived finishes in the
  conversation it arrived in; everything fired after the move goes to the new one.
- Pending check-backs of that agent in the old conversation move with it (reminder row and
  its managed rule together). Otherwise a run that polls itself would keep the old
  conversation alive for ever.

A move to another room is not this operation. It stays the trigger editor's destination
change, with today's re-approval.

### D4. One chokepoint

`packages/team-admin/src/agent-source-conversation.ts` is the only code that decides where a
standing source reports in an agent DM. Creation paths call it; none picks a thread itself.
`schedule-target.ts`'s oldest-thread lookup is deleted.

## Data

One additive migration.

```sql
ALTER TABLE threads
  ADD COLUMN work_kind    text NULL CHECK (work_kind IN ('ticket','document','event')),
  ADD COLUMN project_id   uuid NULL REFERENCES projects(id) ON DELETE SET NULL,
  ADD COLUMN standing_key text NULL;  -- 'project:<id>' | 'workflow:<id>' | 'crm_watches' | 'newsletter_subscribers'
CREATE UNIQUE INDEX threads_standing_key_one ON threads (channel_id, agent_id, standing_key)
  WHERE standing_key IS NOT NULL;
```

- `work_kind` marks a workspace thread. Set by `ensureTicketWorkThread`,
  `ensureDocumentReviewThread` and `ensureSubjectThread`; backfilled from
  `agent_ticket_work`, the document metadata and `agent_trigger_subject_threads`.
- `project_id` is the project the thread is about: on project conversations and on ticket
  work threads (backfilled from the newest work record). It grants nothing.
- `standing_key` is the binding for sources with no trigger row of their own thread. A
  trigger's binding is `agent_triggers.target_thread_id` and is not duplicated here. A CHECK
  holds the key's closed shape. Watched CRM records and newsletter subscribers are one
  conversation each, for the same reason tickets are: there can be hundreds.
- The launch-revision function is replaced as D3 says.
- `startedByUserId` of a bound conversation is the DM's person, so they can rename it. The
  platform's last title is kept beside it, so a trigger or project rename follows only while
  nobody has renamed the conversation.

**Existing triggers.** A one-time, idempotent worker task gives each live standing trigger in
an agent DM its own conversation through the same move function, unless its thread was opened
for it. No message is moved.

## Shared contract (built first, alone)

```ts
// @nessie/schemas
AgentConversationRecord.source: {
  kind: 'project' | 'workflow' | 'crm_watches' | 'newsletter_subscribers' | 'triggers'
  projectId?: ProjectId; workflowInstallationId?: string
  triggers: { id: TriggerId; name: string | null; type: AgentTriggerType }[]   // visible to this reader, at most 5
} | null

// @nessie/team-admin
isAgentDirectRoom(db, { channelId, agentId }): Promise<{ personUserId: string } | null>
resolveTriggerConversation(tx, { agentId, channelId, threadId?, standing, name, instructions })
ensureStandingConversation(tx, { channelId, agentId, key, title, projectId? })
moveConversationUpdates(tx, { actor, fromThreadId, to: 'new' | { threadId }, title?, triggerIds? })
```

`source` is non-null when the thread has a `standing_key` or is the target of a live standing
trigger (recurring schedule, interval, event or webhook; not retired, not platform-managed).
A pending one-off does not make a chat a standing conversation.

List input gains `bound: 'only' | 'exclude'` and `work: 'ticket' | 'document' | 'event'` with
`projectId`. Absent `work`, workspace threads are excluded. Both are `where` clauses inside
each arm, before the candidate limit, so pages are whole.

## Doors

**Agent tools.**

- `schedule_task` / `schedule_message` gain `conversation: 'own' | 'here'`. Recurring and
  interval default to `own` in an agent DM; once defaults to `here`. The description says a
  run in its own conversation does not see this chat, so the instructions must stand alone.
  The receipt names the conversation.
- `agent_conversation_move` `{ conversation?, to: 'new' | <id>, title?, triggers? }`: live
  requester only, in their own DM, for sources they may manage. It posts the existing
  conversation card for the destination and says what moved. The model decides from the
  person's words whether they asked for a move; no phrase matching.
- `agent_conversation_send` into one of the agent's ticket work threads, on a live request
  from somebody who may post there, is that person's steer — the rule `send_message` already
  has. Without a live requester it stays refused.
- `agent_conversations_list` labels each row with its source or its ticket.
- A run in a bound conversation is told what reports there. A trigger run is told the
  conversation is its own and that its earlier reports are above.

**REST / MCP.** `POST /api/v1/agents/threads/:threadId/move-updates`, and one Nessie MCP tool
over the same function. Trigger create accepts `conversation: 'own' | 'general'` where no
thread is named; `own` is the default in an agent DM.

**Admin.**

- The DM's list (Classic column and Tree) has a section **Ongoing** above the chats: one row
  per bound conversation, newest first, with an icon for its source (project mark, clock,
  envelope, bolt). Five, then "Show more". Chats page on their own below. The Tickets and
  Documents folds go from these lists and stay on the agent's Activity page, filtered by the
  server.
- A bound conversation's header menu has **Move updates to a new conversation**, which opens
  the new one. Its Triggers tab shows the triggers that report there, to anyone who may see
  them.
- The trigger page's Target names and links the conversation. The editor says updates get
  their own conversation when the destination is a DM.
- Project conversations have the Tickets tab.
- Native apps need no source change: they list rows by recency, hide empty folds, and already
  draw the started card.

**Documentation.** `/docs/agent-conversations` and `/docs/agent-automations` in every website
locale, seven admin locales, a release note, and the standards this changes
(`reply-threads`, `ticket-work`, `trigger-visibility`, `internal-events`, `personal-assistant-tools`).

## Verification

1. **Database:** created with its trigger and unlisted until a visible message; a silent fire
   neither lists nor lifts it; two concurrent first tickets in one project open one
   conversation; 120 tickets leave the first page all chats; another team's, another person's
   and a revoked reader's rows stay hidden.
2. **Move:** each of the four approvals survives when it held and stays broken when it did
   not; a run already claimed, one waiting and a resumed one finish in the old conversation
   exactly once; the next fire lands in the new one exactly once; a check-back moves; a
   cross-room move is refused; a move racing a fire loses nothing.
3. **Agent behaviour with a real model**, in English, Czech, slang and misspelt input: "check
   this twice a week", "post it here", "move this to another chat", and near misses that must
   not move anything.
4. **Browser**, 1280 and 390 px, every state, reviewed by a first-time-user pass.
5. **After merge, in production:** a real schedule, a move, a webhook, and a ticket trigger
   with several tickets in one project.

Each guard is shown to fail without its fix.

## Not in this change

Archiving conversations; moving old messages; shared rooms; per-person sort or pinning.
