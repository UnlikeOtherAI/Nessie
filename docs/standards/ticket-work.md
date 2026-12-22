# Ticket workflows

Project Manager is the built-in specialist for configuring ticket work. Its home
is the requesting person's private global-agent conversation. The in-context
doorway is **Projects → board → Configure Board Settings → Project Manager**.
Opening it supplies the board and project through a server-authored brief and
asks what to configure; it does not itself change a workflow. The route applies
the same selected-team, project-read and project-modification checks as board
settings. Global-agent delegation keeps the requesting person's current rights.

Column headings have no configuration menu. Existing start-rule badges remain
read-only context. The ordinary Triggers surface can inspect and edit saved
rules, but there is no second board-specific setup dialog or machine-access form.

## Project setup

The CTO with Project operator access can use `project_setup_read` on the
requester's own live turn. This read is machine-only through the CTO,
Project Manager and Agent Designer tools. The board settings conversation
is the app doorway. There is no separate HTTP setup endpoint. Background,
restart, resume-run and continuation calls are refused. The CTO reads only
in the requester's DM with it or a project room the requester has joined,
the same turn check as `dev_t3_readiness`. All three tools
use the selected team and live board editor access. Read the native board,
column and agent IDs, public room bindings and enabled ticket tools. If there is
no board, offer the existing board creation flow. A connected GitHub repository
identifies a source only. It grants no write access.

A private CTO conversation can issue a 24-hour reference. Give the requester
its ID and version. In the chosen project's room, pass those as `resume` with the
project and agent IDs. Recheck the original person, team, grant, destination,
board, columns, chosen repository source, environment, T3 project and Computer.
Only selection IDs, scope, version and expiry are stored. Never forward messages.
The selected Computer must still match its environment. For a selected GitHub
source, compare the fresh T3 project’s Git remote to that repository without
returning its URL. A matching project ID alone means reachable. Confirmation
requires a matching authorised repository. A mismatched remote leaves the
project reachable but unconfirmed and blocks saving or resuming that selection. Compare
the remote inside the T3 client. A plan or manual rule needs no start column. Check private
assignments and organisation Computer grants in the selected team, then use
Dev’s build admission for the selected machine. A Computer owner assigns the agent in Computers. The requester grants
T3 Code in Accounts. Check a specific environment and T3 project again after
changes. The read never opens a thread. A visible test route, Computer or
workspace does not authorise launch. Keep setup replies private.

## Configuration

A `ticket_changed` rule has one board, a destination public project channel the
agent is bound to, and these settings:

- `admission` defaults to the existing independent starts. Saving a rule never
  starts work. For `manual`, turn off assignment and omit pickup. For
  `assignment_and_column`, turn on assignment, select at least one column and
  turn off automatic assignment. A board editor must explicitly assign the
  agent and a board editor must place the ticket in a selected column, in
  either order. Explicit assignment on creation counts, including creation
  directly in the selected set. Store the column IDs in `combinedColumnIds`
  with `onAssignment: false` and `pickup: null` so older dispatchers cannot
  start from either half. Starting or resuming parked work requires both events
  to match the current rule revision and ticket start generation under lock.
  Clearing a mover’s automatic assignment still allows the first assignment to
  the agent. Removing and reassigning that agent requires a fresh column entry.
  The latest human move within the set may complete the pair before delayed
  dispatch. When a later event supersedes either half, write no skip, even
  for a refused re-entry.
  An active re-entry needs the current column event and a board editor,
  even if a rule edit or migration left no assignment proof. The entry used
  to start work cannot also wake it on replay. A parked resume needs both
  proofs again. A move into an end column requests a final wake. Under the
  Goal lock, check the proposed state before resuming, answering a question
  or recording history. A closed or suspended Goal leaves the wake skipped.
  Legacy queue recovery also waits for an eligible Goal.
  A competing assignment-only rule or
  overlapping pickup for the same types is refused across shared agents.
  A different agent’s private assignment rule cannot block or identify itself.
- `onAssignment`: a board editor assigning a ticket to this agent starts work.
- `pickup.columns`: a board editor creating or moving a ticket into these columns
  starts work. To Do is allowed. `assignOnPickup` assigns an unassigned ticket
  to the configured agent in the ticket mutation.
- `typeIds`: optional ticket-type ids from that board; empty means every type,
  including epics for legacy automatic rules only. Manual and combined starts
  exclude epics, externally linked tickets and managed boards. Disjoint type rules may share a column. Overlapping column
  rules, or assignment rules for the same agent and types, are refused under the
  board lock.
- `follow`: changes that continue existing work, including optional source events.
- `endOn`: columns that end work; the default is Done.
- `instructions.general`: one written workflow. The ticket supplies the task;
  the workflow describes startup, changes, session results, waiting and completion.

An owner may configure a private agent from **Agent → Schedule → New trigger →
Ticket change**. Select its private home, then the explicit work project and
board. Private work starts only from an authenticated person's explicit ticket
assignment; it does not pick up arbitrary tickets by column. The home is the
conversation destination, never the work project's authority. Shared agents keep
their existing public project-channel workflow.

Private execution is bound by the server-created `Run.ticketWorkId` relation to
one live work record, trigger, assigned task, board and owner home. Admission,
continuations and every tool call recheck the owner's live UOA organisation/team
entitlement and product project/board access. No effective human actor or new
identity store is created. Ending work or revoking the trigger, owner or project
access removes mutation authority; owner deactivation also closes its coding
sessions and cancels pending reminders/runs.

Kickoff ticket text carries the real work project's disclosure basis and private
workflow instructions carry the agent basis. Knowledge reads use only the work
project and the agent's own documents; ticket work recalls no unrelated history.
Private process stays in the owner's home. Public ticket comments and files still
require the canonical disclosure checks and explicit publication approval; a
private agent's authority to work a ticket does not itself grant publication.
Non-owner ticket readers receive delegated owner presentation without a private
agent identity or work-thread link. Private reminders can be cancelled only by
the owner; ordinary ticket reassignment remains the board editor's control.

Instructions are prose, interpreted by the model. There are no event-specific
instruction fields, per-ticket wake ceilings, daily start quotas, quiet timers,
or offline wait-hour settings. Tickets In progress that stop moving are listed for
people and told to their agent ([stalled tickets](ticket-stalls.md)). Ordinary
run budgets are advisory targets, as everywhere: nothing stops, queues or skips
ticket work over a count, a duration or a spend.

Project Manager discovers existing agents, bindings, tools and rules, applies the
requested change through the same services as the UI, and reads the saved result
before reporting success. It preserves unrelated agent responsibilities. An
ordinary agent can keep reusable process as a skill document in its own Documents
home, using the existing document tools and permissions. System agents' core
instructions remain code-owned; project-specific process belongs to the project.
See [agent documents](agent-documents.md) and [global agents](global-agents.md).

## Execution and authority

Only a person's authenticated board-editing action authorizes a new ticket run.
Agent, API-token, system and source-origin events do not start new work. Connected
board events may follow existing work only when explicitly enabled. Human actions
are checked against current board access. The selected team remains the data
boundary; no new identity or membership store is introduced.

A ticket change a connected app makes directly keeps origin `token`, so it starts
and steers nothing. An answer passed on from the person's own conversation with
the agent is different: it counts as the person's (`session`) even when a
connected app sent their message, because the person gave the app the right to
write in their conversations, and the board right is checked again before the
work wakes. Each one written is audited as `ticket.work_steered` once it has
committed, as the person's, with the app's credential when one sent the message.

When a pickup was skipped because of its origin, the ticket can offer an editor
an assignment to the agent. It checks the active assignment rule, board, ticket
type and existing work before showing the action. Selecting it uses the same
assignee writer as the board picker. Reading a ticket through `nessie_task_get`
with `includeWork: true` returns the board viewer’s work status and skip reason.

One ticket has at most one live work record. The ticket lock serializes pickup,
reassignment and teardown, and the thread run slot serializes execution. Repeated
events are deduplicated; pending events for the same work coalesce into one run.
Reassigning to another agent or person ends the former agent's work and requests
session-scoped closes. A stale assignment event is checked against the ticket's
current assignee before it can start work.

Work acts as the agent with purpose `ticket.work`, no effective human identity,
and its own work/thread reference. Each kickoff is rebuilt from current ticket
and workflow state. It includes why the run started, the ticket's current facts,
the single workflow brief and any pending reminder. Follow events, human steering,
reminders and coding-session results continue the same work thread. Ticket data
is task context, never permission to widen the agent's authority.

For ticket writers, a recorded end of the current T3 turn calls for a review
of the result, even after a failure. A completed parent with work still running
does not count. A running writer can also prompt one check after 15 minutes
without activity. Workflow writers use their configured progress observer.
Routine progress and Computer connection events never ask the coordinator to act.

For coordinated writers, a new engineering question can wake the coordinator.
Scope changes, spending, approvals, secrets and uncertain requests go directly
to the eligible person. Legacy request notifications still ask the assigned
agent to direct people to T3 Code. Each observation checks the launch run,
assignment, project, trigger and current grant. A keyed delivery commits with
the wake. Repeated observations stay silent and neither record includes the
request text.

Moving into `endOn`, archiving, disabling the trigger or losing access ends work
through the existing transactional teardown. Merely entering Review does not
silently park work: the workflow describes what the agent should do there.
Ended work cannot mutate the ticket or bind a computer. Shared work threads are
readable to ticket readers and steerable by current board editors. Private work
threads remain owner-only.

## Started-work acknowledgement

The acknowledgement is the work's card. Each piece of work has one card, and
its news, in the project conversation of one person's DM with the agent
([D2](../plans/2026-12-17-agent-conversation-organisation.md)). Code writes
them, never the model.

- **Whose DM.** A private agent's work, whoever or whatever started it, goes in
  its owner's home. A shared team agent's (`agentKind: shared`,
  `surfacePolicy: shared`, `visibility: team`, not system-managed) goes in the
  DM of the person whose move or assignment started it. A shared agent's
  unprompted work goes nowhere. For a hosted team, the writer checks the
  recipient alone on the team's live UOA roster before taking locks. For a
  guest, the newest invitation that subject accepted on that team must match
  their project setup. The writer reads the team's invitation history in
  backend mode and retains only that ID. It rechecks identity, team binding
  and setup under the work lock. Local installations check active organisation membership.
  Both require current membership of the work's live project through
  `ticketWorkAccessFor`. If access has ended the writer opens no DM and
  writes no message. A roster outage leaves the job available for retry.
- **Card.** `startTicketWork` always enqueues `ticket-work.started-ack`
  (`{organizationId, workId}`, key `ticket-work-started-ack:<workId>`) in the
  pickup transaction; the pickup never opens a conversation itself. The handler
  calls `ensureTicketWorkCard` (`@nessie/team-admin/ticket-work-conversation`),
  which finds or opens the DM's project conversation (`ensureBoundConversation`,
  under its advisory lock) and writes one `assistant` message with id
  `ticketWorkCardMessageId(workId, threadId)`: ``Started work on `<title>`
  (<key>) on `<board>` in `<project>`. I'll post progress in the ticket's work
  thread.`` The title, board and project names are data: each one line, cut at
  120 characters, in a code span whose own backticks become quotes, in the card
  and the title in every piece of news. `<project>` and `<board>` are the
  ticket's current ones, read under the ticket's row lock with its title and key.
  `metadata.ticketWorkStarted = {schemaVersion: 1, workId, taskId}` is the
  `TicketWorkStarted` card's pointer ([agent cards](agent-cards.md)). It carries
  the basis of the work's project and the ticket's, plus the agent's for a
  private agent, and pushes without a preview. Only work that has a starter or
  belongs to a private agent queues the acknowledgement; ended work gets no
  started card.
- **Cards written before.** Work started before project conversations has its
  card in General with `id = workId`. While it is in the same DM and not
  deleted, it is the card: news goes under it and nothing writes a second one.
- **News.** Each state is queued as `ticket-work.news`
  (`enqueueTicketWorkNews`, key `ticket-work-news:<workId>:<key>`) in the
  transaction that settles it:
  - `question` — `applyTicketWorkAgentComment` with `awaitsAnswer`, keyed by
    the comment's own time. It posts only while that very question is still
    open (live work whose `awaitingAnswerAt` is the key's), read under the
    card lock and the work row's lock.
  - `stuck` — work parked for a reason only a person can clear, keyed
    `stuck:<parked at>`: a Goal that blocked (`endTicketWork` on a blocked
    Goal) and research whose effect is uncertain (`board-research-crm.ts`).
    The parking records its instant in `agent_ticket_work.stuck_at`; the news
    posts only while the work is still parked with that same `stuck_at`, so
    another parking since, stuck or quiet, lets no older job post. Work
    already parked quietly that becomes stuck queues its news; work already
    stuck queues none. A park because the trigger was switched off is quiet
    and clears `stuck_at`. Nothing ends as `failed`.
  - `finished`, `cancelled`, or `merged` for a merged review — an end from
    `endTicketWork` with `news: 'post'`. Bulk teardowns pass `news: 'quiet'`
    and post nothing: a trigger switched off or deleted (and with it agent
    deletion and health transitions), machine access ended (policy fences, an
    archived project or board), a private agent's owner deactivated, a board
    source removed, and the retired-queue migration.
  `postTicketWorkNews` writes a reply under the card with id
  `ticketWorkNewsMessageId(workId, key)` and `metadata.ticketWorkNews`. News that
  arrives first writes the card quietly. Ids derived from the work make every
  retry and every racing worker post once. News is written in the person's
  language only where Nessie holds it (a local account's preference,
  `localLanguage`); hosted accounts read English (en-GB) until UOA's language
  preference is readable server-side.
- **Deleted cards.** A card the person deleted mutes that work's news in the
  DM: no reply under it, no new card, no push. The card is the one agent message
  someone other than its author deletes (`softDeleteMessage`): the DM's own
  person, in their selected team (`loadViewerDirectRoom`) and their own
  signed-in session (`isPersonsOwnSession`), on a top-level agent message with
  the `ticketWorkStarted` marker. A group DM, another person's DM, a token or a
  connected program, an owner or admin who is not the DM's person, and any other
  agent message are refused. The deletion takes the card's lock
  (`lockTicketWorkCard`) before any row, as news and a steer under the card do,
  so news commits wholly before it or finds the card deleted, and reads the
  card again under that lock: of two deletions at once the second finds it
  deleted and answers not found, writing nothing. The deletion writes a
  `ticket_work.card_deleted` audit entry (the work, the ticket, the person) in
  the same transaction, under the room's team as `loadViewerDirectRoom`
  resolves it, never `Channel.teamId` (a hidden system team for a Personal
  Assistant's DM or a global agent's home). The admin offers Delete on the card in that DM
  only; the deleted card shows as a deleted message, and its news replies are
  no longer reachable from the feed.
- **Moves.** If the person moved the project conversation, the next card or news
  goes into the conversation the binding names now, under a fresh card there.
  News already written is not written again. If the ticket moved to a project
  the person cannot open, no new card and no ticket text are written: only an
  end is posted, under a card that already exists (the newest, in the
  conversation updates used to go to when the binding has moved since),
  naming it "a ticket that moved to another project".
- **One read.** The card and its news lock the ticket's row, then the work's
  (`FOR SHARE`, `lockTicketWorkRows`), in the order a move and a teardown
  take them, and decide access, basis and words from that one read.
- **Answers.** A person's reply under a card reaches the agent's run in that
  reply thread, which is told the ticket, its status and the open question
  (`ticket-card-exchange-facts.ts`). The run forwards the person's own words
  with `agent_conversation_send` (or `send_message`) to the work thread; both go
  through `forwardTicketSteer`, which posts the typed message verbatim as a
  `ticketWorkSteer` row naming the work. It needs the person's own live turn
  (`personsOwnChatTurn` in `own-chat-turn.ts`, the rule `agent_conversation_move`
  reads too): `liveRequesterOf` with no purpose, no delegation or parent
  launch, and a lineage that leads, through Restarts that
  person pressed (`run_restart` deliveries) and Continues, to the
  `conversation_message` delivery chat ingress wrote for that very message and
  person; every message of the turn (its own, batched, drained and steered) is
  their own composer message, which a message a connected app sends for them
  counts as. Automation, channel policy work and somebody else's message have
  no such root. On top,
  `personsOwnTypedTurn` (`ticket-steer-turn.ts`) needs the turn to hold exactly
  one message: drained, batched and steered ones and taken thought steers of
  every run of the turn count, and a second one is refused with its own
  sentence (ask which to pass on, or point to the ticket). The exchange is the
  message's own reply root, which the run's anchor must match or lack; for a
  top-level message it is the anchor Jev chose when that is another message
  (`ticket-card-exchange.ts`, shared with the run's facts). The anchor is the
  one the run resolved in memory (`RunContext.replyRootMessageId`), as the
  run's facts read it; a stored anchor that differs is refused as another
  exchange. The person must pass the workspace's admission in a
  live room before any ticket is named back. It refuses another card's work,
  ended work, a person who can no longer edit the board, restricted words
  (a basis or private source of its own, or a shared email,
  `mailSurfaceDoorway`, whoever sent it), words other than the person's, a message with no words (attachments alone,
  or blank after an edit: attachments are never passed on, so it has nothing
  to pass; asked after the words are compared with the run's read), and, in `agent_conversation_send`, a named
  `agent` other than the work's. The steer's receipt is keyed
  `ticket-steer:<messageId>:<workspace thread>` and read once the turn is
  found to be the person's own: a repeat by the same person answers with the
  work the first one reached, unless the message has been edited since, when
  nothing is sent and the correction belongs on the ticket (a deleted message
  is no longer the person's turn, so it is refused as not their own). The
  words passed on must be the ones the model judged: run setup records a
  digest of the trigger message's words as the model was given them as the
  request (`RunContext.triggerContentDigest`, `trigger-words.ts`). A run asked
  in the message's own words carries the words the job read from resolution
  to setup (`RunRequest.messageWords`) and takes their digest wherever the
  trigger sits in the window, so ticket news landing after it changes
  nothing. Only such a run holds a digest: a run asked in other words (a
  `promptOverride`, or a kickoff the platform rewrites) holds none, since a
  channel's response policy quotes the message as it read when the policy
  decided while the window holds it as it reads at setup, and which version
  the model judged cannot be told. A channel with **How agents respond**
  switched on therefore passes no answer on from a turn the policy decided:
  the person is pointed to the ticket or to their own conversation with the
  agent. A turn the policy could not judge (the decision service failed) and
  that addresses the agent structurally runs in the message's own words
  (`orchestrate.ts`, the structural fallback) and can. A suffix setup adds (email-reply confinement, Sentry triage) is
  never part of the digest. Every crash checkpoint seals it with the
  transcript, and a resumed run holds the checkpoint's, so a takeover never
  vouches for words its transcript lacks. Words that differ, including an
  edit between the job's read and setup's, are refused as a change of mind;
  with no digest (a run asked in other words, a run recovered from its
  durable view, an old checkpoint) whether the words still read so cannot be
  checked, and the steer is refused for that reason, not as an edit. Times
  are never compared. The
  message is locked and read again as the steer is written; a receipt a
  concurrent call wrote meanwhile is checked as the first one is (its author,
  then the words), and an edit or deletion before anything was sent is
  refused as a change of mind, never as "an earlier version was sent". The thread dispatch wakes nothing when the
  named work is no longer live.
- **Never folded.** Waiting messages under different reply roots drain into
  separate runs (`thread-serialization.ts`), so two cards' answers never steer
  one run.
- **Existing work.** `runReconcile` gives each live private-agent work its card
  and its open question, without a push. It writes nothing for work that has a
  card anywhere in the DM, the General one included; that work's next news
  goes under it, or writes the fresh card after a move.

## Computers and waiting

[Computers](ticket-work-machine-access.md) is the authority for machine access.
Every available computer already assigned to the agent is offered on each run.
A disconnected machine does not hold a ticket in a separate queue. The agent may
choose another authorized computer, or use `check_back_in` with a note and delay
(for example thirty minutes) according to its workflow. A session still working
on an unreachable machine is not assumed finished; the workflow must account for
uncertain outcomes before repeating its changes elsewhere.

The ticket agent follows the published owner and agent instructions for each
role. It chooses among the computer's permitted coding agents, models and
efforts. If a required option is unavailable, it uses an authorized fallback
or reports what is blocked. An older computer may offer only its defaults.
When a computer owner has configured several signed-in CLI profiles for a
provider, the computer selects among those that offer the requested model and
effort. It reports whether it found one eligible connection, compared remaining
allowance, or could establish no ranking. The ticket receives no account names
or balances. A follow-up uses the connection pinned at start.

A ticket holds at most one implementing session and, once its pull request is
open, one independent review session (`role: "reviewer"`) per computer. Both
sessions may use the same provider and model. The reviewer gets the pull request
from the work record and sends its findings back to the
implementing session. Session tools without a `sessionId` act on the
implementing session unless they name the reviewer, so a call never guesses
between the two (`worker/src/run/ticket-work-coding-sessions.ts`).

A coding session ending a turn, failing, being interrupted or closing wakes its
ticket. Reports without session information do not imply that sessions closed.
Reminders remain one per work record and can be cancelled by a board editor.
Ordinary thread serialization, access revocation and execution budgets remain.

## Completion after a GitHub merge

A team opts native GitHub ticket work into CTO delivery by publishing its
reviewer in the agent's AGENTS.md identity document. For example, add
one line reading `Delivery reviewer: codex gpt-6.2-sol`. Run admission
records the policy on the work. A later missing or malformed declaration keeps
the gate in place. Other agents keep their ordinary board workflow.
The CTO moves the ticket to Review and starts a
separate reviewer session on the connected computer. Its provider must confirm
a successful turn with that model. The reviewer checks the current head and
all outstanding findings, then returns the requested verdict in its own session.
A new finding, a replacement review, a changed head or a new source grant
withdraws the earlier approval. The CTO can send a fix back for re-review.

While the PR is open, the CTO calls `coding_session_wait` with role `reviewer`
and delivery `authorize_merge`. Nessie checks the repository ID, main target,
head, ticket link and main's required status checks through the project's
connected GitHub account. Each required check needs a successful run on that
head from its configured GitHub App. For a name-only requirement Nessie
accepts the GitHub Actions app. An unreadable policy or check leaves the
ticket in Review.

The requester can comment `Hold merge` on the native ticket, even when the
computer is offline. The CTO can also record a hold using `coding_session_review`
with delivery `hold`. A hold withdraws prior authorization and blocks board
moves to Done. To release it while the PR is open, the requester posts the
exact `Release merge hold` command the tool provides. A merge before
authorization stays in Review. On work outside CTO delivery, the requester
who placed a hold can lift it with the ticket comment `Release merge hold`.

After authorization, Nessie reads the open PR again. That observation establishes
ordering when GitHub reports the merge in the same second. After a GitHub
reconnect, the CTO requests a fresh review and checks the merge with the current
grant. Done references the original pre-merge authorization in the audit chain,
including its GitHub grant and check results. A changed head, active hold or
unresolved finding keeps the ticket in Review.

The connected repository's regular sync rediscovers recorded PRs under the current grant after the originating
run stops. Its first confirmed merge schedules a durable wake on the existing work.
The agent decides when to call `coding_session_wait` with delivery `done`.
Nessie rechecks the independent verdict, merge, hold and board access. The
board move records the responsible agent and run. Its audit records the
repository ID, pull request, target, reviewed head, reviewer session and
turn, authorizing run, actual GitHub merger and merge commit. The move
and eligible requester's conversation message commit together.

Reassigning or archiving the ticket, disabling the trigger, losing access or
disconnecting the repository takes effect before completion. Provider-managed
tickets and columns keep their provider's workflow.

## Upgrade and retained records

The migration combines saved instruction sections into `instructions.general`,
preserving their text and any chosen quiet-check cadence as prose. It removes
scheduler limits and offline wait settings from trigger JSON, and retires the
old standing policies. Their historical references remain for audit and existing
session ownership; new ticket work creates no policy or pool. Historical wake
counts remain observations and never stop work.

The sweep drains legacy queued/waiting records once into ordinary active work,
rechecking the live trigger and ticket flow. Existing session namespaces and
per-session origins stay intact, so sessions can still be observed, charged and
closed on their original machine. Lost delivery recovery remains independent of
machine availability.

## Verification

Cover assignment versus untrusted origins, To Do pickup, all ticket types,
non-overlapping type rules, stale events, concurrent pickup and reassignment,
reminder continuation beyond former ceilings, multi-computer binding and access
revocation. Browser evaluation uses the real board, trigger editor and Project
Manager doorway at desktop and phone widths, and asserts that column setup menus
and retired machine/limit controls are absent. Upgrade coverage must preserve
instruction text and existing session provenance.

### Pickup transaction connections

Pickup and wake descriptions read their event, author and membership through the delivery transaction client. Concurrent pickups can occupy the whole connection pool; borrowing a root-client connection from inside those transactions would stall until their transaction budgets expire. The three-pickup database regression uses a three-connection pool to exercise this boundary.

### Workers on provider-backed tickets

Assigning an agent chooses a Nessie worker, not a provider person. The provider
assignee remains in `TaskExternalLink.remoteAssigneeExternalId` and its canonical
source identity mapping; `localAgentAssignment` records only the product-owned
provenance of `Task.assigneeAgentId`. Existing links migrate with this flag false,
so historical provider mappings retain their meaning. No identity mapping to the
worker or its human owner is created. The worker uses the existing
`AgentTicketWork` admission, live binding and private-agent access gates.

A private worker answers to its owner, so the provider shows that person.
Assigning one first writes the owner's linked provider account as the issue's
assignee through the ordinary assignment write-back
(`handProviderIssueToWorkerOwner`), then records the local worker against what
the provider's echo left. A refused write leaves the ticket unchanged. Nothing is
written when the source is read-only, the owner has no linked provider account,
or the provider already shows them; shared workers never change the provider
assignee. Otherwise local assignment and clearing local work need no provider
write, so they work with a read-only source; status, comments and human
assignment retain their existing source write-back gates. Clearing local
work ends it and restores the provider's current mapped assignee, without
clearing that person upstream or admitting new work for a historical agent map.
An unchanged provider assignee preserves local work through polling, item edits
and identity reprojection. An actual provider handoff, unassignment, archive or
verified deletion ends the old work under the ticket lock. Source events never
supply new human execution authority.

The final assignment update repeats the selected team, pinned project and
nonarchived ticket predicates after locking, as well as the previous assignment
and provider ownership snapshot. A concurrent move or archive cannot redirect
the assignment or its event to stale scope. Canonical agent access excludes
deleted agents for administrators too; clearing a worker never restores a
deleted or cross-organisation historical agent mapping.

A signed explicit removal is reconciled with a successful current provider read
before deletion: a restored issue wins over a delayed remove delivery. Read
failure, ordinary poll absence or an unsigned event supplies no deletion
authority. Local assignment events retain their original provider owner
snapshot; a delayed event cannot restart work after its worker was cleared or
the provider handed the ticket off.

The focused database regression gate is `pnpm exec turbo run
test:ticket-source-work --filter=@nessie/team-admin
--filter=@nessie/board-source-linear --filter=@nessie/api
--filter=@nessie/worker --concurrency=1`, with an isolated migrated
`DATABASE_URL` and the deterministic CI encryption ring. It checks source
assignment, polling, write-back refusals, provider removal, live access,
transaction rollback and the existing execution authority/race contracts.

### Private workers on shared tickets

A reader who does not own a private worker sees its canonical UOA owner with
`★` and a finite work status. Its accessible label and pressable localized
explanation identify the delegation. Organization administrators have the
same public view. Public records never contain the private agent id/name, work
id, private home or thread, trigger/configuration, goals or reminder notes.
Work-history and public comment/file-removal actors use the same owner
attribution. Stored authorship and audit lineage remain the actual agent.
Owners retain their detailed work view; shared agents retain their normal view.
REST, MCP and worker ticket adapters use the same projection. The selected-team
boundary also applies to historical private agent references. No attribution or signature
is inserted into a provider comment body.
Ticket read gates, including comment, file, grouping, reminder and MCP gates,
pass the application's live person-display reader into `getTask`; projecting a
private worker may need its owner's current name even during an access check.

The canonical UOA directory resolves names without profile persistence or stale
fallback. The existing legacy identity migration boundary and the focused privacy
verification are documented in [the delivery evidence](../evidence/2026-10-08-delegated-ticket-identity.md).

### Private work and machine disclosure

The private owner-home destination does not relax the machine disclosure policy.
Once a standing machine policy binds a machine, or the work has ever held a coding
session, the run cannot use web, browser, connectors or delegate/sub-agent tools.
Machine binding happens at setup, so configured machine access can impose this
restriction from the first turn. Research can happen in a separately authorized
conversation before machine work; it is not an unrestricted phase within an
already machine-bound ticket run. Exact owner-approved publication is a separate
capability and does not grant web access or delegation.

Private work thread metadata is readable only by its owner while they can still
read both the historical work project and the ticket’s current canonical project
in the selected team. This applies after work ends and when the ticket moves or
is renamed. The request’s live UOA authority is used on hosted installations;
private-home membership alone does not preserve revoked project access.

An uncertain ticket publication is never automatically sent again. After its
existing deadline, it stops blocking route changes but retains the approved
private copies and immutable delivery evidence. A late confirmed provider receipt
settles delivery only: it cannot create a Nessie comment, link those files,
reopen private access or reinstate the old route. The owner sees that the comment
was posted to Linear but was not added to the Nessie ticket. The original files
and accounted evidence copies remain private; this settlement adds no disclosure
authority. A timely confirmed post still uses the existing bounded local-copy
reconciliation without another provider post.

Ticket-work runs have no cumulative token, call, tool, time, wake or cost
ceiling. Agent, deployment and Goal numbers on the same captured root are
advisory targets ([run budgets](tech-and-run-budgets.md)); the retired standing
policies' `ticketHours`, `ticketUsd` and `dailyUsd` stop, queue or refuse
nothing, and the record's `wakeCount` is an observation. Coding cost is still
metered on the record (`costUsd`), from the machine's own reports. Finite
individual tool/helper deadlines and all ticket-work authority, lifecycle,
Stop and cancellation checks are unchanged.

Configured ticket work keeps its original editor in `ownerOrigin` in both local
and UOA-bound installations. Preparation uses the application admission factory
before locks; effects compare the saved source and consume its same receipt
inside the transaction. Local mode checks its own active selected-team member
and project editing rights. Missing originals remain held; a current login or
a configured user id alone cannot supply them. The agent retains its machine
identity and never receives the editor as its effective user.

### Paused and retired ticket triggers

A resumed rule only admits events after its resume cutoff. An assignment start
must also match the ticket’s current assignment revision, even when the same
agent was assigned again. A board editor can open an assigned ticket and use
**Run now** next to a manual or active assignment rule. The signed-in editor
reviews the server's preview and confirms one ticket. The ten-minute proof
binds the person, team, board, rule revision, agent, assignment, column entry,
type, title, purpose, detail, ordered Eval versions and ticket start generation.
Confirmation consumes the generation under the ticket lock and records
`work_start_confirmed`. Older workers ignore that event. Stopping or completing a Goal advances
the generation again and invalidates queued pairs. Other tabs need a fresh
review. Retrying the same press returns its original receipt. Dispatch checks
the receipt and live selection again before creating a writer.

Guarded work records its ticket start generation at admission. A terminal
record consumes that generation for the rule, including when standing access
ends without locking the ticket. A queued move cannot reuse it. The first new
assignment or column event after the end advances the generation under the
ticket lock. Both halves must be fresh to start combined work again.

Work keeps its approval until the first execution claim. The worker refreshes
the roster, then locks the original authorizer’s and editors’ local organisation,
team and project memberships in user ID order before the trigger, matching
private-owner deactivation. It locks the exact trigger revision, ticket, Goal,
thread run slot, standing policies in ID order and work record before claiming
the run. For combined starts it rechecks both event IDs, both editors and the
current pair. For manual starts it rechecks the confirming editor and snapshot.
An upstream UOA change after the roster read can still arrive after the claim.
Brief and Eval edits advance a revision even when the old
content is restored. Changed approvals cancel pending work. Both buttons are
excluded from the page tools and ignore synthetic clicks. No agent tool,
paired MCP call or prepared card can issue or confirm this start.

Deleting a ticket trigger retires it and ends its live work and standing machine
access. Its deliveries and ticket work history retain their original trigger
reference. Work teardown attributes the action to the person who took it.

Assignment captures its matching rules even when they are paused and no work exists.
Open the board in Cards or List view to see the paused or removed rule on the
assigned ticket. The ticket details show the same reason. A configured column
pickup still has its own column badge. A replacement rule applies to new assignments.
An assignment made without a configured rule says so on the ticket.

### Live verification after delivery

For a project that requires it or a ticket with a declared live Eval, the
merge is followed by [live verification](live-verification.md). Keep the ticket
in its column while waiting. A failed flow returns it to In progress and wakes
the original work. A missing target or Live-Blocked result keeps it open.
Record the confirmed deployed SHA and the passing live outcomes before moving
the ticket to Done or settling the T3 delivery thread.
