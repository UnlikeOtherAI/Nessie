# Executor sharing

The executor detail page (a computer's page, `?tab=`) owns **Overview**,
**Agents**, **People**, **Sessions** and **Activity**. Its doorways are Admin › Computers, Your settings › Your computers and the
project's Settings › Computers. Reuse these surfaces; do not add a review queue.

Ticket workflows use those same assignments and operation grants. Each run can
choose among available computers; no per-ticket machine pool or offline timer
stands between the trigger and the agent. Sessions retain their exact computer
and owner context. See [ticket machine access](ticket-work-machine-access.md).

## Direct access

An executor belongs to the person who paired it. Pairing uses the current team
and starts personal; there is no organisation-wide grant or team selector in
this flow. The pairing owner remains an administrator. A connection belongs to
one team; distinct connections on a computer retain independent access.

In **Add a computer**, code lookup locks the submitted digits and a desktop
connection locks the other setup actions. Sharing uses the same dialog lock
until all writes finish. A refusal restores the controls with the outstanding choices intact.
The last step needs both the resolved computer's sharing view and the team
directory. Retry a failed read before offering changes. A reused connection can
already have team, project or named grants. Offer **Only me for now** only to
the sole owner. Recheck access before saving and after an uncertain write.
Skip existing grants, including administrators, and leave role changes to **People**.

The Computers list's Access column says who can use each connection the
reader administers, in words that are true — "Only you", "You and 2 people"
(named people besides the reader, the owner counted for anyone else; projects
are named the same way, "You, 2 people and 1 project"), "Everyone in Acme" —
as a menu over the existing sharing read and write
(`ComputerAccessControl`). **Just me**, offered to the pairing owner only,
removes the whole-team grant, every named person and every project, one write
each; **Everyone in {team}** lets everyone in the selected team use it and
lets that team's administrators manage it; **Manage people…** opens the
computer's People tab, where the same switch lives. The control stays
disabled while a change is saving, reports refusals without changing what it
says, and never opens the row it sits in.
Readers who cannot administer a connection see how it was shared —
Shared by its owner (the only place the owner's name is disclosed, and only to
a person that owner named), Everyone in the team, or the project it is shared
with (named only to a reader who may open that project) — from the
`viewerAccess` every list read carries. The detail page's status line says
whose a computer is and how the reader reaches it; the People tab names its
exact audience.
When the list reports a different access kind or authorisation revision,
ask for sharing again. A refused read closes the menu, including any open
choices. Restoring administration must leave the menu closed until opened again.

The shared Computers table uses its available content width, including the
space left by the sidebar and help rail. Below 48rem, access and active session
counts read beneath the computer name; at wider widths they have their own
columns. These facts remain visible without colliding with the name or status.

**Agents** assigns or removes an eligible agent immediately. The server changes
its assignment, operation grants and logical tool policy in one transaction.
The acting person must manage the machine and have the existing authority over
the agent; private-agent visibility is unchanged. This action has no approval
continuation, password prompt or fresh-authentication code.

On a person's live private chat turn, run setup binds the agent's available
assigned machines directly. No composer launch, conversation lease or additional
approval is needed. The normal availability and dispatch checks still apply on
each machine. Multiple machines expose the same tools with an `executorId`
selector; session state, catalogs and command records remain separate. An
explicitly launched run retains its selected machine. Shared conversations and
unattended ticket work retain their existing launch and standing-policy paths.
The home is still the executor's Agents tab; ordinary agent chat is the doorway
for using that assignment. This is a machine-only tool contract, with results
delivered through the existing chat and terminal viewer surfaces.

A self-reminder from a completed private-chat run can continue using the same
machines. Setup follows the reminder's stored creating run and consumed machine
candidates, then rechecks the original person's current access and the agent's
assignments. It cannot add machines, inherit failed or cancelled work, or carry
access into a changed audience. The wake still acts as the agent with no
effective user; this continuation authorizes only its executor tools. Explicit
launch leases and unattended ticket policies retain their separate rules.

**People** (formerly Sharing, and before that Permissions):

- A named person gets **Can use** or **Admin**. An administrator manages agents,
  sharing and the executor lifecycle. An ordinary user cannot administer it.
- A project grants its members use for work in that project. Project roles
  confer no executor administration.
- **Everyone in this team** grants use to the current team's members. There is
  one switch, with no list of teams and no selectable team role.
- **Everyone in this team** also lets that team's members talk to a team agent
  whose local weights the owner pinned to this computer. [CLI connections](local-cli-engines.md#funding-and-sharing)
  require separate authorization. A run using local weights rechecks the share
  every time ([shared computers](local-ollama-agents.md#shared-computers)).
  A project share does not.
- Sharing with a project or the whole team also grants the team's administrators
  management access. They cannot see an otherwise personal executor merely
  because they administer the team. Organisation ownership alone grants no
  access to a personal executor.

All membership checks are live. The selected team is the boundary for inventory,
counts, detail and management reads, availability, sessions and realtime presence.
A connection paired to another team is absent even for its pairing owner or an
organisation administrator. Switching teams reveals only that team's connections.
The stored pairing reference matches the selected team's local or UOA team id.
Older connections without that reference follow their explicit sharing team or
project team; an unplaced personal connection fails closed. Ownership and sharing
permissions apply only after this boundary.
The project page explicitly filters that inventory by project and whole-team
shares. Sharing candidates belong to the connection's team. Private projects
are offered only to their members. Removing access fences existing commands and
ends affected use; sharing and its audit event commit together.

## Human assignment authority

The Computers **People** tab and its `GET/PUT /api/v1/executors/:id/sharing`
doorway own human whole-computer grants. Pairing and the assistant's prepared
private-assignment tool use the same product writer. Organisation Owner/Admin
roles grant no private-computer bypass; a computer administrator remains
different from the person who paired it. Session shares remain separate read
grants and confer no whole-computer access, Close or input authority.

In a bound organisation, a grant requires the original local UUID **and**
`ExecutorPrivateAssignment.userUoaSubject`, an exact, nonempty UOA subject.
`invalidatedAt` fences a withdrawn reference. These two fields are product grant
metadata, not a durable UOA roster or authorization verdict. Reads require a
current application-owned human admission and exact selected-team placement;
management rosters also filter recipients through a fresh subject-bound
exact-team UOA roster. Project membership is product data, consulted only after
current selected-team admission. No bound human path reads local organisation
or team membership as authority or persists UOA profiles/memberships.

Writes refresh the same original actor through the generic admission factory
before transaction locks. Target preparation uses the existing subject-bound
UOA roster APIs, validates active organisation/team roles, and only then obtains
the canonical stable-subject-only foreign-key anchor. An opaque roster snapshot
expires thirty seconds from the start of its read and cannot survive JSON or
cross actor, custody or team boundaries. The applying transaction locks the
computer, original actor/target UUIDs, organisation, team and owning project;
it consumes original custody again and checks the exact target UUID/subject.
Administrator continuity checks lock remaining administrator references too.
Prepared human confirmations retain the original actor reference and target
subject in their existing digest-protected continuation. A later login or a
changed subject must prepare a new change. Explicit removal needs current
manager standing, not the recipient's continued membership.

Additive migration `20261108003000_executor_private_assignment_subject_authority`
replaces the obsolete membership-mirror trigger without editing its immutable
`20260812110000_executor_persistence` source. Its upgrade binds an existing grant
only through its original `user_id` and exact `users.uoa_sub`; it joins no
membership/profile table and never rewrites IDs. Unresolvable or malformed bound
references remain retained, invalidated rows. The SQL guard requires a private
machine, exact matching subject for a bound human, and the existing same-org
agent structure. Only a genuinely unbound organisation uses local active
membership. A non-null blank or whitespace binding never selects that branch.
SQL does not call UOA; fresh membership and management entitlement belong to the
application boundary, not to a caller-provided subject column.
The existing deployment incompatibility manifest requires old API/worker replicas
to drain before this migration: old readers ignore invalidation and old writers
omit the subject pin. Do not run both authority generations during the cutover.

Subject changes and bound computer owner, organisation, team or scope changes
invalidate human grants. Bound team-reference or owning-project organisation
changes do so too, including changes to an explicit legacy sharing-team placement.
Restoring an earlier reference does not clear the timestamp.
Local owner/team changes retain the unbound membership semantics. To reactivate
a row, an explicitly authorized current manager must issue a new set operation:
the writer validates the current exact recipient, pins its subject and clears
`invalidatedAt` together. It never clears the fence on a read or a login. A
computer without any surviving management entitlement needs a fresh pairing;
an organisation administrator cannot recover it by bypassing private grants.

Verification uses the [focused assignment gate](../testing/executor-focused-gates.md).
The implementation checkpoint has not yet run database migrations, Turbo tests,
typechecks or a live UOA/browser flow; those require the coordinator's resource
handoff. Synthetic signed UOA transport proves the application contract only
after those gates run. No provider, vault, native build or installation is part
of this backend change.

## Machine capabilities and sessions

Original private-session ownership is separate from computer use/Admin grants;
its immutable evidence, explicit custody renewal, subject-pinned read shares and
unknown-history limits follow [original session custody](executor-original-session-custody.md).

A correctly signed capability report takes effect immediately. There is no
machine-permission review, approval badge or second identity check. Local
configuration still determines which folders, programs and tools the daemon
actually offers. Signatures, monotonic revisions, connection fences and runtime
checks remain enforced. Replacing a report fences the previous runtime; changes
to a separately authorized ticket policy's pinned terms suspend that policy.

**Overview** says its status in a sentence, when it was last heard from, and
what its signed report in force allows — folders, programs and apps — with the
AI models it runs and its local apps' last reported status. **Sessions** lists
running and earlier sessions: everyone sees the ones they own or can view on
this machine. Computer administration adds no coding-session read grant; the
last-report summaries use the same current selected-team session entitlement
as the retained index. Close belongs to the person who paired it. The tab also
shows the conversation leases in use now
(Apps in use). **Activity** keeps Waiting for your approval — the reader's own
reviewed drafts from this computer, applied through the same password-confirmed
promotion and shown to a reader who does not administer the machine too — and,
for administrators, standing ticket access and recent work.
A grant to use or manage an executor does not grant access to someone else's
conversation or terminal contents. Existing session-sharing rules still apply.

Both legacy management reads, `GET /api/v1/executors/:executorId/coding-sessions`
and the `localMcp` report in `GET /api/v1/executors/:executorId/access`, admit
coding metadata through `sessionAccessWhere` in one batch. An exact session id
and owner key must match an admitted canonical index row. Unindexed legacy
summaries and changed owner keys fail closed, including for the pairing owner;
this filtering never deletes retained index history. Entitled offline snapshots
remain last observations; a revoked connection discloses no coding summaries.
Unrelated MCP availability, descriptors and computer-management facts retain
their existing access rules. Counts derived from these arrays describe only
the admitted summaries. A one-session share grants neither sibling metadata,
computer management, Close/input nor private credentials.

Turn off (pause), Turn on, Disconnect and Remove stay in the header's Turn off
or remove menu. Destructive
lifecycle confirmations and separately authorized unattended ticket policies
are distinct from the removed machine-permission review.

## Contracts and migration

`GET /api/v1/executors/:executorId/sharing?teamId=` reads the sharing list and its
eligible people/projects. `PUT` on the same path takes `{teamId, change}`;
`change.kind` is `person`, `project` or `team`. `PUT
/api/v1/executors/:executorId/agents` takes `{agentId, state}` and applies it directly.
`GET /api/v1/executors?projectId=` is the explicit project inventory filter. Every
list read (`?index=1`, the plain list and the project filter) adds
`viewerAccess`: `owner`, `person` (with the owner's id and name), `team`, or
`project` (each shared project, its name null when the reader may not open it).
`PATCH /api/v1/executors/:executorId` takes `{label}` from someone who manages the
machine and audits the rename.

The migration converts old project scopes into project shares and resolves old
organisation sharing through the stored pairing-team reference. An unresolved
organisation scope becomes personal, never a guessed team. Owners and granted
agents retain their assignments. A legacy owner assignment that was downgraded
to use regains administration under the ownership model. Previously disabled machine capabilities
become a paused executor (it reads Turned off), which can be turned on again from the Turn off or remove menu; pending
capability reports become active. The retained protocol scope of these machines
is `private`; it no longer means that a machine has no sharing entries.

No daemon wire change is required: existing Linux, Windows and macOS executors
already understand an active signed report. Database tests cover direct roles,
project-only work, team administration, membership loss and tenant isolation.
The headless executor-detail evaluation covers the direct UI.

### Sessions index paging

`GET /api/v1/executors/executor-sessions` accepts the shared cursor, direction and limit
parameters plus an optional executorId. Its response contains the selected
rows and standard total/next/previous metadata. Count and page queries apply
the same existing session-access predicate and machine filter. Deterministic ordering
uses reported time, executor id and session id; the cursor carries that tuple.
The complete entitled catalogue remains reachable beyond 200 rows.

One Sessions table owns its scroll body and bottom pager on the cross-machine
page. An individual computer's Sessions tab reads the same paged list for that
machine, pages it with the same footer when it has more than one page, and
joins it to the machine's own report of what is open.
