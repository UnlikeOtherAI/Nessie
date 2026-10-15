# Ticket workflows

Interactive task assignee/owner and source-connection-owner presentation uses
the record's original organization, stable principal references and current
original viewer proof through the shared UOA historical-person reader. Canonical
null/former/target-404 names remain nullable at the existing ticket and source
surfaces. All admitted ordinary and delegated task names are projected; private
agents remain concealed and product-owned agent names remain product data.
The projector validates task/source provenance before human display reads and
deduplicates owner/ordinary references within the admitted projection. Managed
source visibility and counts are resolved before human display I/O.

REST and MCP mutation acknowledgements explicitly use committed presentation:
bound names are neutral without UOA profile calls, genuine local no-IdP names
remain local, and optional display failure cannot erase the committed result.
MCP viewer refusal keeps `UOA_SESSION_REQUIRED`; a display outage returns
`UOA_PEOPLE_UNAVAILABLE` with a sanitized retry instruction. HTTP uses the
existing shared 403/refusal and retryable 503 person-read mapping. No profile is
persisted. The default worker presenter remains unchanged; its authority and
raw mapper/profile joins are separate open N03 work, not covered by this cutover.

The existing `test:ticket-display` Turbo gate on API and team-admin now includes
ordinary/delegated canonical/null names, default-worker stability, original-org
checks, committed no-external-I/O/local cases, MCP refusal/outage and a real
PostgreSQL stale-row/history fixture. Export the exclusive migrated database,
`TZ=UTC` and hosted test encryption ring. The combined focused gate passed 30
API and 3 team-admin cases with zero skips on 2a3295cff (exact tree of reviewed
parent 8f80070d7); API typecheck passed 36/36 tasks. Exact results are retained in
[the identity ledger](../testing/identity-boundaries-evidence-20261014.md).
The PostgreSQL fixture only cleans up on success,
retains stable IDs on failure and always disconnects. Admin owns the existing
assignee picker/caption and persistence regressions; no new surface is added.
The bounded ticket DTO search found no separate reviewer-name field; it does
not establish reviewer coverage elsewhere.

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

## Configuration

A `ticket_changed` rule has one board, a destination public project channel the
agent is bound to, and these settings:

- `onAssignment`: a board editor assigning a ticket to this agent starts work.
- `pickup.columns`: a board editor creating or moving a ticket into these columns
  starts work. To Do is allowed. `assignOnPickup` assigns an unassigned ticket
  to the configured agent in the ticket mutation.
- `typeIds`: optional ticket-type ids from that board; empty means every type,
  including epics. Disjoint type rules may share a column. Overlapping column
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
or offline wait-hour settings. Ordinary run budgets still apply.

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

Moving into `endOn`, archiving, disabling the trigger or losing access ends work
through the existing transactional teardown. Merely entering Review does not
silently park work: the workflow describes what the agent should do there.
Ended work cannot mutate the ticket or bind a computer. Shared work threads are
readable to ticket readers and steerable by current board editors. Private work
threads remain owner-only.

## Computers and waiting

[Computers](ticket-work-machine-access.md) is the authority for machine access.
Every available computer already assigned to the agent is offered on each run.
A disconnected machine does not hold a ticket in a separate queue. The agent may
choose another authorized computer, or use `check_back_in` with a note and delay
(for example thirty minutes) according to its workflow. A session still working
on an unreachable machine is not assumed finished; the workflow must account for
uncertain outcomes before repeating its changes elsewhere.

A coding session ending a turn, failing, being interrupted or closing wakes its
ticket. Reports without session information do not imply that sessions closed.
Reminders remain one per work record and can be cancelled by a board editor.
Ordinary thread serialization, access revocation and execution budgets remain.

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

Ticket-work runs have no automatic cumulative token/call/tool/time/cost ceiling
by default. Explicit agent, deployment and Goal limits remain enforced on the
same captured root. Finite individual tool/helper deadlines and all ticket-work
standing authority, lifecycle and cancellation checks are unchanged.
