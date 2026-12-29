# Agent conversations and exchanges

People review an agent's conversations in its existing Conversations list:
from the agent's Activity page or the conversation browser beside its DM.
Tree navigation lists only the conversations in that DM, with New conversation
and Load more controls. The focused history screen remains available through
direct links, with the agent name, search and conversations. One shared list
serves the history surfaces.

Chats and exchanges page independently under one Show more control. A page
with no readable exchanges can still have a cursor. Keep Show more available
until both lists end. On a temporary failure, keep the rows already loaded
and retry the failed page without advancing the other list. Refreshing the
loaded pages leaves Retry in place while the same older cursor is waiting.
A request for older rows takes priority over a refresh already in flight.
Repeated presses during the same page request do not start another one.
An access refusal removes the affected rows until a successful read
restores them. A new search or session supersedes outstanding
reads for the earlier one.

A row identifies the topic and, for an agent exchange, the other participants.
Opening an exchange shows the actual attributed request and reply in the shared
chat transcript. Copy is available; historical projections cannot be edited,
reacted to, or answered as if they were ordinary message rows. Run ids, tool
logs, budgets and queue fields do not belong in this reader.

On the agent page, Advanced → Activity keeps the tool log in its own fold.
Opening it reads recent calls, falling back to the current run's calls when
there are no recent entries. The log and failed tasks each offer Retry when
their own read fails. Only a successful read can show an empty list. Each
call's outcome determines its status, even when its duration is zero or absent.

## Persistence and access

A normal conversation remains a `Thread`. Specialist and temporary assignments
are read from `AgentDelegation`; peer requests are read from
`AgentMailboxMessage`. There is no second conversation store and no synthetic
copy of a hidden system prompt. A specialist brief uses the original `brief`,
not the execution prompt with injected instructions. A result is the persisted
returned text. Queue admission alone does not mean the recipient answered.

The read services live in `@nessie/team-admin`, shared by the API and runtime
tools. Every page and direct read checks the selected team, current visibility
of the participating agents, the source and destination conversations, and
retained source permissions. An administrator does not bypass a private
conversation's audience. A cursor grants nothing. Revocation applies again on
the next read, including a direct link previously opened by the person.

Opening a private agent through `POST /api/v1/messaging/channels/conversations` consumes
the original request actor through `prepareAgentEntitlementScope`, just as
the Agents list does. Its owner resolves the existing home inside the selected
team, including immediately after creation. UOA-bound ownership never depends
on local membership copies. A copied or revoked actor cannot open the home;
an unavailable authority read remains retryable. Opening the home creates no
second conversation and retains the single-recipient restriction.

After **Create agent**, New agent opens the saved agent's conversation and
replaces the creation flow. A failed open stays in that flow with **Open
conversation** to retry the same agent; it never redirects to the agent detail
page or offers another creation. The original Back destination remains intact.

Conversation lists select candidate keys before hydrating the page. Hydration
repeats the selected-team, room, participation and explicit search predicates;
the requested and foreign agents' visibility is checked again before returning
metadata. Candidate keys never preserve access revoked between those reads.

The old `/api/v1/comms/mailbox` read, claim and deliver routes retain their administrative
gate and also apply conversation, selected-team and source access. Unbound or
malformed records fail closed.

Mailbox trigger messages carry `clientMessageId=mailbox:<mailbox id>`; their run
names the trigger in `triggerMessageId`. Direct delivery and a pending drain
also stamp `mailboxReplyRunId` on each consumed mailbox trigger, including every
brief in a retained legacy batch. A normal final reply carries
`clientMessageId=run-reply:<run id>`. These are durable links, not timestamps
used to guess which answer belonged to a request. Historical queue records may
supply an exact link while retained; missing links never justify associating an
unrelated message.

The human channel composer keeps its text and finished upload references in the
entity draft until the message API acknowledges the send. An uncertain result
keeps the same `clientMessageId` and locks that draft for an explicit retry;
the API returns the existing message for that key instead of creating a
duplicate. Composers do not offer a credit cap control or attach a cap to new
sends. An older persisted attempt retains its frozen credit intent across
restoration and retry. A later run failure is separate from message delivery and never automatically resends the
accepted post. A definitive HTTP refusal unlocks the same text and uploaded
files for correction; the corrected send gets a fresh `clientMessageId` and
removes the refused optimistic message. Attachment synchronization cannot
overwrite a restored draft with an older render or alter an unresolved send;
this also covers a long message sent as an uploaded file.

The first message in a new conversation follows the same rule. Its draft keeps
the selected recipient set, exact masked message, finished upload references,
and `clientMessageId` until the message endpoint acknowledges it. Older attempts
with a frozen credit cap reuse it unchanged on retry; new sends omit that
setting. Conversation creation reuses the existing
recipient-set identity, so retrying an uncertain create finds the same
conversation; retrying an uncertain message reuses the saved thread and message
key. A failed retry stays unresolved even if that retry returns a 4xx, because
the earlier request may already have been accepted.

## What agents can do

Ordinary agents and the Personal Assistant use the same conversation tools,
subject to their registry and policy. Shared-room assistant presences retain
their existing withheld private tools. A run without a requesting person or
saved authorizer cannot acquire somebody's personal access.

- `agent_conversations_list` discovers permitted conversations. Omit `agent`
  for the current agent, or name another. Search and cursor paging let a run
  find earlier work without loading every conversation into its prompt. Private
  rows show only their ids and structural run status: a title, room label,
  project name or preview has no reliable original-author lineage at this
  directory layer. The agent can read an entitled conversation by id to inspect
  its content with the message reader's original-author checks. A title query
  searches public conversations only, with the public filter applied before
  matching and pagination; the person's UI list keeps its own full search.
- `message_history` accepts the returned `threadId` to read that exact
  conversation; without one it pages a room. Both reads, and every message
  search (below), admit the same threads through one rule, the message thread
  rule (`resolveMessageThreadAdmission`,
  `packages/team-admin/src/message-thread-rule.ts`); who a run reads as is
  resolved once beside it (`worker/src/run/pa-tools/message-thread-reader.ts`).
  A page applies the rule inside its query before the limit, so a hidden
  thread never takes a slot or moves `nextBefore`. A page also stays inside the
  run's room reach (`resolveAccessibleChannelIds`), as it always did.
  `nextBefore` is sealed with the run's own key to the reader, the exact room
  or thread and `mine`; one returned to another run, room, thread or read is
  refused rather than moving this read's window.
  A run carries a person when it has an effective user, interactive or not: a
  live requester, the Personal Assistant acting for its owner, or a private
  trigger's fire, which acts as its owner
  ([trigger visibility](trigger-visibility.md)). A person's run reads a
  thread when the API's own conversation reads would show it to
  that person (`buildViewerThreadWhere`: room reach in the run's team, a
  mailbox's reader rule over a mail conversation, no deleted room or dashboard
  chat) and they can read its agent (`canReadCommunicationAgent`, the run's own
  agent for a room's own thread). A private agent's thread stays its owner's
  even in a public room, and reading it stamps `agent:<id>`.
  A run with nobody behind it (a team-wide schedule, an event trigger, ticket
  work) acts as the agent. It reads only in rooms its channel-page reach holds
  (`resolveAccessibleChannelIds`: rooms it is bound to in the run's team, never
  a Clients activity room), and there only the room's own threads (`agentId`
  null) and its own conversations. Nothing in the access model lets one agent
  read another agent's conversation, so that is refused even in a room both
  share. A soft-deleted room, a dashboard chat and a mail conversation are
  refused too: each opens only through person-shaped access.
  A thread or room the reader may not read, another team's included, is
  refused in the words a missing one gets. This holds for the run's own room
  too: a dashboard chat's run reads its history from its own transcript, not
  from this tool. `cardRef` stays refused for a run
  with nobody behind it, because only a person's run re-admits a settled card.
  Reads record their source scopes and original private authors; they do not
  make private material public.
- `message_search`, `team_search` and `authored_message_search` admit the
  threads `message_history` admits, each inside its own reach, and so do a
  person's `GET /api/v1/messaging/search` and the in-channel search. The rule's answer (the
  rooms, whether a room's own threads count, the readable agents'
  conversations and the readable mailboxes' mail) goes into every candidate
  query of the shared message search (`createMessageSearchGenerator`): the
  words arm, the meaning arm, exact ids and the card read, before ordering and
  the limit, so a hidden thread never takes a slot. `team_search` lists only
  the rooms and thread titles the rule admits. A message or thread title it
  returns from a private agent's conversation stamps `agent:<id>`, as
  `message_history` does. A dashboard's chat is searched only from inside
  it, by the in-channel search under its dashboard's live access
  (`integratedChatAdmission`); every other search leaves it out. A message
  with a disclosure basis is a person's hit only when the thread read would
  show it to them in full; a run's searches find only messages with no basis.
- `agent_communications_list` and `agent_communication_read` expose the same
  permitted specialist and peer exchanges as the UI. Tool cursors belong to
  the current run. Lists and details both record consumed provenance.
- `agent_conversation_send` writes an ordinary assistant message under the
  sending agent's identity into an existing conversation. This includes a
  different conversation with the same agent. An update does not start a run.
  `requestReply: true` explicitly queues the recipient to act; the tool reports
  that a reply was requested, never that the task completed.
- `agent_conversation_move` moves where an agent DM's updates report: to a new
  conversation, or to another one in the same DM. Only the DM's person can do
  this, on their own live turn. Work already started finishes in the old
  conversation. The new conversation opens with a card linking the old one.
- `agent_conversation_start` opens a new conversation when existing work does
  not already have a suitable one. Configured specialists continue using
  `agent_specialist_delegate` when their result must automatically resume the
  coordinator.

Updates recheck current recipient and conversation access and refuse archived,
read-only announcement and ticket-work destinations. Sending into the current
conversation is a normal reply, not a cross-conversation tool call. A tool-call
key makes updates and conversation starts idempotent, including a saved receipt
for the new conversation. Message persistence and an optional recipient
wake commit together; a failed live notification cannot turn a stored post
into a failed send.

A recipient runs with its own tools and the original authorizer, with
`interactive: false` and a fresh action context. One-time approvals and machine
leases are not forwarded. Persisted message provenance bounds consecutive
conversation handoffs to four, including intervening peer and specialist work.
An informational update does not wake another agent and cannot create an
automatic reply loop.

## Prior work and memory

The shared prompt directs agents to inspect earlier conversations before
repeating work or claiming it finished. This is retrieval from durable history,
not a new memory store. Automatic recall and Remember integration keep their
existing authorization and destination boundaries. The separate
[agent-memories.md](agent-memories.md) owns future
changes to recall, ranking and learning.

In an agent's direct chat, **Ongoing** can page independently even when its
first page has no visible rows. A temporary failure while loading older
updates keeps admitted rows and retries the failed page. A refusal clears
that part of the list until it can be read again. Exchanges stay separate.
The Channels tree follows the same rule for both Ongoing and Chats. A
retry for an older page continues from the same cursor in that section.

See [browser verification](../testing/agent-communications-e2e.md) and
`worker/test/db/agent-conversation-updates.test.ts` for the rendered reader and
scripted-provider checks of discovery, exact history, attributed updates,
recipient execution, retry deduplication and denied writes. Scripted inference
proves the runtime contracts; it does not prove a live model will always choose
the right colleague or remember to inspect previous work.

## Creation verification

Run `test:agent-owner-source` through Turbo with `DATABASE_URL` exported and
filters for `@nessie/api` and `@nessie/team-admin`. The API cases create a
private agent with original UOA authority, open its existing conversation twice,
read its store details and publisher picker, and reject sibling-team,
other-person, copied and revoked authority without creating another channel or
local membership records.

The local headless `@nessie/admin test:e2e:agent-setup -- --conversation-only`
journey covers describing an agent to the Designer, creating it, opening its
chat, and retrying a refused open without entering details or creating twice,
at 1280 and 390 px. Set `AGENT_SETUP_SCREENSHOTS` outside the checkout.

For retained navigation, run the existing `e2e/agent-setup/account-navigation.mjs`
runner with `MODEL_NAV_CASES=new-agent-levels,new-agent-fallback` and
`MODEL_NAV_EVIDENCE_DIR` outside the checkout. Both cases offer model levels so
creation is possible after returning from account settings. They cover recovery,
the explicit agent-details doorway, Back to chat and a fresh empty creation form
at desktop and phone widths.
