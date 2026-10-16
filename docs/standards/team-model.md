# The team model: organisation, team, project

Authoritative standard for what an organisation, a team, a project and a
channel are, and which of them the SSO owns. `AGENTS.md` carries the one-line
invariant and points here; **this file is the rule**. It exists because four
documents each restated the hierarchy in their own words and all four ended up
with it backwards, as `Organisation → Project → Team → Channel`.

**The schema currently contradicts this document** (§"What the schema does
today"). Write code and copy for the model below, not for the foreign key.

The inversion is now in its **expand phase**: `Project.teamId` is written for
new person-created projects, for a new team's anchor project
(`createTeamEnvironment`) and for the bootstrap project (`db/seed.ts`), while
`Team.projectId` remains only to read anchor-only rows, which test fixtures
still create. The backfill
(`20261002090000_project_team_backfill`) gives a project that anchors a team
a session can select (a UOA-bound team in a bound organisation, any non-system
team in an unbound one) that team — the oldest of them when it anchors several
— and every other unowned project the organisation's oldest non-system team,
UOA-bound first; `20261003090000_channel_root_per_team` gave the existing
channel root that same home team. `20261002110000_task_team` puts an existing
projectless ticket no run places in that same home team.

An operation that places something in a project takes both the selected
`projectId` and `teamId` and resolves them through `Project.teamId`; it never
defaults to a team's old anchor project. Team-only homes and system surfaces
have no caller-selected project, so they retain that anchor as their temporary
default until the audited backfill removes it. Do not use the latter exception
to weaken an explicit placement check.

## The model

UnlikeOtherAI (UOA), the SSO, owns two levels, and people are members of the
lower one:

```text
UOA Organisation
  └── UOA Team        (people are members; one person is in many teams)
```

Nessie mirrors both, one for one, and adds its own constructs inside them:

```text
Organisation      = UOA organisation     the tenant
  Team       = UOA team             a person is in many
    Project       (no UOA counterpart)   a body of work, in exactly one team
      Channel     (no UOA counterpart)   a room in a project
      boards, knowledge, tasks, approvals — project-scoped
    agents — team-scoped
```

Read the right column as *is the same thing as*, not *is derived from*: a
team does not mirror a UOA team, it **is** one.

Three facts, each load-bearing:

1. **A team IS a UOA team.** Not a copy of one, not a container for one —
   the same thing, named differently. The product says *team*; the SSO says
   *team*.
2. **A project is a construct within Nessie.** UOA has never heard of it. It is
   a body of work — boards, tasks, plans, approvals, knowledge — living inside
   one team.
3. **A project belongs to exactly one team.** "Which team does this
   project belong to?" must always have exactly one answer.

For a UOA-bound team, the local `organizationWide` flag and `TeamMember` rows
are not an alternate hierarchy or audience. Directory rows come from the
caller's current UOA team directory; if that directory is unavailable, the
bound teams are omitted rather than revived from local rows. Nessie does not
infer a member count or membership badge from a stale projection, so those
fields are unknown until a current UOA roster read exists. The local
`organizationWide` shortcut and local membership projection apply only when
both the organization and team are genuinely unbound.

Machine-generated notices may read the current UOA organization roster through
the explicitly enabled domain-backend read mode, then intersect it with the
exact bound team when the notice belongs to a team. That read has no human
actor and is restricted to recipient resolution; it never authorizes a human
management action or replaces an assertion carried by an actor-attributed job.
An outage fails the delivery attempt so the worker can retry rather than
silently sending to a partial or copied audience.

### Reading guide: the names are crossed

This is the part that trips everyone, so read it once and it will stop biting:

- In **Nessie's** schema and routes, `Team`, `teamId`, `TeamMember` all mean
  **team**. The local Prisma model still wears the SSO's word.
- On the **UOA wire**, `teamId`, `teamRole` and `/org/organisations/:orgId/teams`
  are the same object under UOA's own word.
- `Team.externalTeamId` is where the two words meet — the local column
  wears *our* word and holds *their* id, which is the exact reverse of the model
  name it sits on.
- Older docs and comments say "UOA team". That means UOA team. Same thing.

**The exceptions**, which are Team and Project rows that are not user
teams or user projects, and which fact 3's absolute does not cover: each
team's `channelRoot` Project (`Project.teamId` set to that team), which holds
the team's shared channels, and the `systemManaged` Teams under it (the root's
own, the Personal Assistant's, the global agents', and the external-agent
surfaces'). **Every system team hangs from its team's channel-root project**
(`ensureSystemTeam`,
[packages/team-admin/src/system-teams.ts](../../packages/team-admin/src/system-teams.ts)),
which no person can delete and whose team keeps every home inside it. They
used to hang from the project of whichever user team happened to seed them
first, and deleting that project soft-deleted every member's Personal
Assistant and Agent Designer DM with it — and nothing healed them. The root's
own team is resolved **by name** (`STANDALONE_CHANNEL_TEAM_NAME`) for exactly
this reason: "any system team under the root" would hand standalone channels
to the Personal Assistant's team. A home's `Channel.teamId` is therefore a
hidden system team; the team a home *is in* is always its project's
(`Project.teamId`). Migration `20261003090000_channel_root_per_team` gave each
organisation's existing root its home team (`api/test/system-teams-db.test.ts`,
`api/test/team-boundary-homes-db.test.ts`), and
`20261003090100_channel_root_team_homes` moved what in it belonged to another
team into that team's own root, creating it: an agent mailbox's operations
room (`agent_email`) to its agent's team, an external-agent DM to the team
whose UOA id its key names (`api/test/team-boundary-placement-db.test.ts`).

A home needs a real team of the organisation. Asked for one in no team, or in
an id that names no team, the root ensure throws `TeamHomeUnavailableError`
(`409 TEAM_REQUIRED` through the API's error backstop), never a 500; sign-in
(`ensureSystemAgentsForMember`) skips the homes and still lands, and a local
session with no team membership stands in its organisation's home team
(`loadLocalSessionScope`).

## The team is the data boundary

**Teams in one organisation are wholly independent.** Selecting a team selects
one body of product data. Nothing that belongs to another team is listed,
opened, searched, counted, suggested, recalled by an agent or written to from
it — not for a person who is in both teams, and not for an organisation owner
or admin. Seeing another team's content takes a team switch, and after the
switch the first team's content is gone from view in turn.

Exactly three things live above a team, at the organisation:

1. **People.** Identity and membership are UOA's; a person is one person in
   every team they are in.
2. **The organisation owner and admin.** The role itself, managing people and
   creating teams. Their management reach over projects and channels (rule 3
   below) applies **inside the selected team**; it is not a view across teams.
3. **Settings.** An organisation setting, and what an admin enforces on teams
   through it — scoped settings, model availability, budgets, policy. A
   setting flows down to a team. Content never flows up to the organisation or
   sideways to another team.

Everything else is team content: projects, channels, direct messages, every
agent conversation (the Personal Assistant's and a global agent's included),
agents and what they remember, knowledge, files, boards and tickets, runs,
approvals, connected accounts, Clients, alerts and search results. Published Apps and [Agent Store](agent-store.md) catalogue entries distribute prepared copies at their declared audience; they grant no access to source content. Store drafts, management and installs remain team-scoped.

**"Public" means public within the team.** A public project or channel is
open to every member of its team and absent for everybody else. Wherever a
section below, or another standard, says "organisation-wide" or "any
organisation member" about content, read "within the selected team"; this
section wins, and the sentence that disagrees is the one to correct.

**An organisation-wide team is the one sanctioned way to share content with
the whole organisation in an unbound local install** (decided 2026-10-02). It
is a team like any other — its own boundary, nothing of it appears inside
another team, and its projects, rooms and conversations use the same
predicates as every team's. Only a local organisation owner or admin can make
one, with a single switch ("Just make it org-wide") when the team is created;
`Team.organizationWide` is set then and never changed. It is for announcements
and whatever else the whole local organisation should see. A UOA-bound
organisation gets its hierarchy and membership from UOA; a local flag cannot
add people or teams. See the live authority rule below.

Channels inside an organisation-wide team work exactly as channels in any
team do: a regular channel is one a person who is not in it joins themselves;
a **locked** channel shows a lock and only the people invited or added to it
see its contents; a **mandatory** one reaches everyone. An organisation-wide
team adds no channel rule of its own.

The organisation-wide toggle is Nessie's own; UOA has no matching field or
organisation-wide membership grant. It is available only in an unbound local
install, where Nessie may project its local organisation members into the team.
A UOA-bound team is listed and admitted only through the exact UOA team named
by `Team.externalTeamId`; local `organizationWide` metadata cannot grant access,
roles or a display claim. The UOA team-creation relay refuses an
`organizationWide` request before creating anything upstream. Existing bound
teams carrying that legacy flag are not listed or admitted through it. A
missing or unverified team binding fails closed. Before enabling UOA membership
for a bound local team, an operator must enumerate every bound local team,
compare its external organisation and team references against a fresh UOA
directory, and refuse duplicate or missing mappings. Operators then attach
only verified existing UOA team ids and manage membership/roles in UOA; this
migration does not bulk-edit provider memberships or infer identity from local
rows.

For an unbound local organisation, the organisation-wide toggle is Nessie's
own and its members are projected into `TeamMember`/`ProjectMember` rows using
the local organisation membership. That local mode remains supported.

For a UOA-bound organisation, `Team.organizationWide` is not an authority
override. A bound team is admitted only when it has a trustworthy
`externalTeamId` and UOA's current response names that exact team; roster,
roles, announcements and recipients come from that team's live UOA data. A
missing binding or a team absent from the live response fails closed. A local
flag, local `OrganizationMember` row, or projected `TeamMember` row cannot
grant every UOA organisation member access. If an existing bound team is meant
to be organisation-wide, its upstream UOA team and membership must be checked
and corrected by an authorised operator, then the existing local row must be
bound to that exact UOA team. The resumable preflight and operator steps are in
[`bound organization-wide team migration`](../plans/2026-10-16-bound-organization-wide-team-migration.md).
Nothing in this procedure bulk-mutates UOA membership or invents membership
from local rows. The UOA team-creation relay refuses `organizationWide` before
creating anything upstream, and stale local flags are omitted from the UOA
team picker and directory response.

Machine-generated notification delivery has a separate, read-only UOA roster
path: the signed Nessie config already opts into `backend_org_management`, so
the worker may read the current organisation roster as the domain backend and,
for a team-owned alert, intersect it with that exact team's current roster.
This path returns only existing local principal references after every page
and ACTIVE status is checked. It never acts as a human management caller,
accepts no subject-assertion fallback, and never reads local bound membership
or profile rows after an upstream refusal or incomplete response; those errors
remain retryable rather than producing a partial alert audience.

This is a correction, not a refinement. Until 2026-10-02 this file said a
public project was readable by every organisation member, kept one shared
`#general` for the whole organisation, and Rule zero told agents never to
narrow by the session's team — so a second team opened onto the first team's
projects and assistant conversations, by design.

### How it is enforced

The selected team is the session's `team` claim (`tenant.teamId` on a request;
the owning team of the run's channel for an agent). It is a **required** field
of every viewer the shared access predicates take, and it is checked **before**
visibility, membership, ownership or an admin role, so no arm can widen past
it. A project is in a team through `Project.teamId` (or, until the backfill, by
being that team's anchor); everything inside a project follows its project. A
team id named in a request body or query never replaces the selected team.

A refused sibling-team id answers exactly as a missing one does.

Where it lives: `ProjectViewer`, `ChannelModifier`, `ChannelReachScope` and the
ticket visibility carry the team (`packages/team-admin`), and every channel and
project read composes `projectInTeamWhere` / `channelInTeamWhere` /
`taskInTeamWhere` (`packages/db/src/team-scope.ts`). An organisation admin's
"every project" is the team's list (`listAccessibleProjectIds`), never an
`'all'` sentinel. A projectless ticket is in the team its creator had selected
(`Task.teamId`, written by `createProjectTask` from the request's
`tenant.teamId`, or the run's team for an agent), or the team of the run that
made it. A context with no team at all (an agent
credential paired without one) matches no team: `selectedTeamIdOf` fails
closed. In the worker an agent's team is its run's channel's project's team
(`resolveRunTeamId`) — a home or direct message is in its team's channel root,
so a run woken there (a reminder, a schedule, mail, ticket work, delegated
work in a built-in agent's home) acts in that team, never in the hidden system
team its `Channel.teamId` names. Every home and direct message key names its
team (`personalAssistantHomeKey`, `globalAgentHomeKey`, `personDmKey`,
`groupDmKey`, `sharedAgentDmKey` in `@nessie/schemas` → `system-home-keys.ts`,
the one place they are spelled), so a person in two teams has a separate
assistant conversation, global-agent home and DM in each, and switching teams
back returns to the first team's conversations intact. A team named in a request
is never a way out of the selected one: `createProjectForUser` and
`createChannelForUser` answer any other team as missing, and `?teamId=` on
`GET /api/channels` only narrows inside the selected team.

Realtime follows the same line. A channel event is published on
`[organisation, channel]` and every connection carries the team its session
selected, so the per-delivery channel check (`getVisibleChannel`) drops another
team's room. Team content with no channel to gate it — `task.updated`,
`task.activity`, `board.updated` — is published on a `team` scope instead of
the organisation's; a connection subscribing to its organisation is given its
own team's scope and no other.

Agents, knowledge, disclosure and memory compose the same fragments:

- **Agents.** An ordinary agent is in the team it records (`agentInTeamWhere`,
  `Agent.teamId`). Every creation path writes the selected team — the route's
  `tenant.teamId`, a chat tool's run team, a spawned worker its parent's — and
  `createAgentRecord` falls back to the organisation's home team (its oldest
  SSO-bound team, else its oldest) only for a seed with nobody standing
  anywhere. Migration `20261002100000_agent_team_backfill` gave every older
  agent its own team, else its parent's or its project's, else the home team.
  `buildVisibleAgentWhere`, the agent list's owner/admin arm and
  `isAgentAccessibleToActor` all check it first, and so does every narrower
  read built on `buildAgentVisibilityWhere` — tool policy and grants (their
  writers take the actor's team with the actor), triggers, run lists,
  execution environments, the agents a mention summons, the model "In use"
  counts — through `agentInTeamWhere` or, where a system agent may appear,
  `agentWorkingInTeamWhere`. Deletion, avatar and mailbox mutations check that predicate atomically. The Personal Assistant and global agents are
  organisation rows (code-owned blueprints); their homes, the conversations in
  them and what is learned there are per team (below).
- **Knowledge.** A space is in its project's team, and an agent's documents
  home in its agent's (`knowledgeSpaceInTeamWhere`); a team's channel root
  holds no documents (`teamContentProjectWhere`). `organization`
  visibility therefore means the whole team. `SpaceViewer.team` carries the
  team's projects and agents so `canReadSpace`, `canWriteSpace`, the SQL search
  filter, page shares, My Docs (one per team) and the Finder root decide alike.
- **Disclosure and memory.** `resolveDisclosureViewer` takes a required
  `teamId` and returns one team's channels, projects and agents, never the
  union of every team a person is in. Every memory write stamps the team it
  was made in — a person's message, an explicit capture, a run's
  consolidation (the team of the room's project, a home's included) — and a
  thought is the team it was stamped with, exactly
  (`thoughtInTeamSql`): recall, search, single-thought reads and the
  experience stats all apply it, so a memory made in one team is never
  another's, whatever its audience or room. A thought stamped with a home's
  hidden system team (a run woken there with no team) is no real team's. The
  same words captured in two teams are two memories. Every reply and run is
  in a room of one team, so the read helpers (`canUserReadDisclosureBasis`,
  `canUserReadRunBasis`, `canUserReadRunDerivedRecord`) judge the reader in
  the team of that room (`resolveChannelOwningTeamId`) — a push included.

**The code does not fully obey this yet.** The rule landed first so that no
new code is written against the old one; the predicates are being moved onto
it area by area. Projects, channels, tickets and boards, message search and
their realtime events have moved, and so have agents, knowledge, disclosure
and memory (below), and each team's own channel root for its shared rooms,
direct messages and Personal Assistant and global-agent homes; so have Clients, connected accounts, mail, browser accounts, secrets, approvals and their bell items,
a person's provider account (`CommsConnection.teamId`) and agent to-dos (`AgentTodo.teamId`), each the team's it was made in; so have agent, to-do, DeepCRM, approval and mail realtime events (`agentRealtimeScopes`), event triggers, workflow installations, plans, resource locks (`ResourceLock.teamId`: conflicts are per team; no lock path is shared infrastructure), execution reads, audit reads (an organisation control-plane row with no team stays readable) and the token, outcome and connector ledger reads (the monthly estimate stays an organisation budget input). Still pending: executors and standing policies, the agent and executor catalogues, local usage by team/agent/person, run timings and file usage, overview counts, presence and statuses, favourites, the remaining alerts, uploads and avatars, and the roster's product hints. Until an area has moved, its
reads are still organisation-wide — treat that as the defect being fixed, never
as licence. The fragments every predicate composes are in
[`packages/db/src/team-scope.ts`](../../packages/db/src/team-scope.ts).

### How it is not enforced

The first attempt at this (PR 1062, never merged) grew to 250,000 lines and
never passed its own suites. Do not repeat its shape:

- **No second enforcement layer.** No row-level security, no extra database
  roles, no signed or expiring scope carried into each transaction. The
  boundary lives in the access predicates that already decide every read.
- **No copies of dynamic data.** A history row references a person or an agent
  by id and the name is resolved when it is read. Do not snapshot a name into
  a history table to avoid a lookup; a rename showing in old history is
  correct.
- **Fix the leak that was reported.** A fixture that needs an identity lookup
  is not evidence of a leak. If closing a leak seems to need a new framework,
  stop and say so before building it.

## Vocabulary

| Concept | UOA calls it | We call it, everywhere |
|---|---|---|
| The tenant | Organisation | **organisation** |
| The group of people you work in | Team | **team** |
| A body of work inside a team | — | **project** |
| A room inside a project | — | **channel** |

Do not say "team" to a person for the thing UOA calls a team. The reason is not
tidiness: two words for one group of people is how two rows came to carry one
name. `CreateProjectDialog` used to ask for a project name and silently create
a `"{Name} Team"` beside it, and the team switcher labels rows
`team.teamName ?? project.projectName` — so whichever row was written first is
what a person sees, and renaming the other one changes nothing. The dialog now
creates the project in the session's active team (`me.context.teamId`) and
offers no team picker: placing a project in another team is a team switch
first.

**The admin does not fully obey this yet.** Roughly two dozen strings still say
"team" where the model says otherwise — `CreateSpaceDialog` says "Everyone on
your team". Those are the copy equivalent of `Team.projectId`: known, wrong, and
scheduled with the vocabulary pass in the plan below. Do not add more; do not
take an existing one as licence. Budgets no longer are one: the budget form
offers Organisation · A team · A project as the hierarchy, and the resolver
applies a project's budget before its team's, then the organisation's
([tech-and-run-budgets.md](tech-and-run-budgets.md)).

## What the schema does today, and why it is wrong

**Write for the model above, not for the foreign key.** Concretely, that means:
name new identifiers and all copy *team* and *project*; add no new
dependency on `Team.projectId`; add no feature or constraint that assumes a
project can hold several teams; and treat "which team is this project
in" as a question with one answer even where the join could currently return
several. Existing queries still have to traverse the FK as it is — that is
expected, and does not make the current direction the model.

**The foreign key is inverted.** `Team.projectId` makes a Project the *parent*
of a Team, so the schema reads Organisation → Project → Team — the opposite
of the model above.

**What the inversion actually causes**, kept separate from what merely travels
with it — the tidy version of this list said one foreign key explained all four,
and two of them have their own causes:

- **Caused by the FK.** `createTeamEnvironment` must fabricate a Project
  for every UOA team, because `Team.projectId` is non-nullable and a Team
  cannot commit without a Project to hang from. The phantom project is forced,
  not chosen. (`Channel.projectId` is non-nullable too, so a channel compels one
  independently.)
- **Half caused by the FK.** That fabricated project exists because of the FK
  and used to share UOA's label because materialization created the project/team
  pair together. The migration preflights that pairing before clearing the
  anchor label; separate named projects in the same team remain product-owned.

Two more defects are commonly filed with these and do **not** follow from the
direction, though inverting it happens to resolve both:

- `CreateProjectDialog` once asked for a project name and silently created a
  `"{Name} Team"`, because there was **no way to create a project inside an
  existing team** — `createTeamForUser` required a `projectId`, so the
  dialog manufactured a team to hold the project. The shape of the creation
  API was the bug. `POST /api/projects` now takes the existing `teamId` and
  writes `Project.teamId`; the dialog sends the session's active team.
- Several teams hanging off one project is a **missing `@unique` on
  `Team.projectId`**, not a direction problem. Adding that constraint would fix
  it while leaving the direction wrong — which is precisely why the fix below is
  the inversion and not the constraint.

**The fix is to invert the relationship**, not to constrain it: a project
carries the team it belongs to (`Project.teamId`), rather than a team
carrying its project. Adding a unique constraint to the current direction would
freeze the wrong shape permanently. The migration touches `Channel` (which
carries `organizationId`, `projectId` and `teamId` today, with nothing
forbidding an inconsistent triple), `ProjectMember`, and everything
project-scoped; it is scoped — not yet fully specified — in
[docs/plans/2026-09-02-uoa-as-a-service-unification.md](../plans/2026-09-02-uoa-as-a-service-unification.md),
and `scripts/inspect-team-shape.sql` sizes it against real data.

## Who may change a project or a channel

Three rules, and one predicate each for projects and channels that every route,
service and assistant tool asks —
[`packages/team-admin/src/resource-authority.ts`](../../packages/team-admin/src/resource-authority.ts):

1. **Any organisation member may create a project or a channel.** What has to
   be earned is the placement, not the act: `createProjectForUser` requires
   the team named in the request to be the session's selected team and one the
   person is in, and `canPlaceChannelInTeam` (below) does the same for a
   channel. A channel placed inside an existing project changes that project,
   so `createChannelForUser` also requires `canModifyProject` for it, inside
   the selected team (`ChannelProjectAccessError`); a shared (standalone)
   channel lands in the selected team's channel root. An
   organisation owner or admin may place either in any project of the selected
   team; another team is a team switch first.
2. **Inside a project or a channel, every member of it has equal rights** —
   rename it and edit its settings, add and remove its members, archive or
   delete it, and change a project's shape (boards, columns, custom fields,
   sources, iterations, watchers). The creator is simply the first member.
   `ProjectMember.role` and `ChannelMember.role` still exist and are still
   written (`owner` for the creator) but **grant nothing**; do not gate a new
   decision on them. Dropping the columns is a separate migration.
3. **Management is not participation.** An organisation owner or admin manages
   any **standard, non-system, non-group-DM** channel and any project of the
   selected team — protected ones they never joined included — and **may add
   themselves to one**. Another team's project or channel answers them exactly
   as a missing one. `canModifyChannel` admits them; so do the member
   routes, `canManageChannelAgents` and the agent-binding routes, none of which
   ask for membership any more.

   This **reverses the Slack/Teams rule** this document carried until
   2026-09-16, under which an administrator outside a closed channel could
   neither read it, change it, nor let themselves in. The reversal is a settled
   product decision, not a drift: an admin is expected to have owner-level
   management reach over anything they can see, and the previous rule made the
   one control they most needed — placing an agent in a room — unreachable
   without first joining, which management must never silently do.

   What the reversal does **not** widen is participation. An admin who is not a
   member gets **no composer** (`ChannelRoomControls.canPost` is membership and
   nothing else), and their channel record omits `lastMessageAt` and
   `unreadCount`, which are derived from message history they have not read.
   They administer the room without being able to speak in it, and no
   management action writes them a `ChannelMember` row as a side effect.

   Two things stay closed to every role. A **direct message**, group or not, is
   reachable only by its participants. A **system channel** is
   lifecycle-protected and refused for everybody. A **team** role does not
   grant ordinary channel management. The announcement controls below are a
   narrow exception.

   A plain member of the selected team outside a project or channel reads
   what its visibility allows — a **public** one in full, a **protected** one
   as name, description and members only — and changes nothing. See "What a person
   outside a project may see" below.

**A message belongs to its author.** Only the author deletes a message (a soft
delete, `softDeleteMessage`); a fellow channel member, an organisation owner or
admin, or a team role may not delete somebody else's message. The function takes
no role, so no caller can hand one in.

**Read-only posting and mandatory announcements have a separate admin gate.**
An organisation owner/admin or the exact UOA team's owner/admin may configure
these flags on a standard, non-system channel; a channel-member role alone
never grants the gate. For a UOA-bound organisation, request admission carries
the live subject-asserted organisation and team roles. Local installs use their
local org/team roles. A read-only channel accepts a human message only from
one of these administrators, who must also participate in the channel to use
its composer. Agent and system writes cannot use the human admin path.
Mandatory announcements require a public channel and notify the active scope
even when a recipient has not joined the room. Confirmation-required posts
also require a public read-only channel; the sender and current administrators
may view its receipt roster. See [user alerts](user-alerts.md#mandatory-announcements-and-confirmations)
for the notification and reminder behavior.

**The role that decides is the verified request role.** REST callers pass
`isAdminActor(actorContext)` into `canModifyChannel`, `updateChannel`,
`setChannelArchived`, `createChannelForUser`, `mapChannelRecord` and
`listChannelsForUser`. `request-admission.ts` sets those roles from UOA's live
authorization in a bound organisation, so a demotion or promotion upstream
takes effect on the next request. Only callers with no request role — the
worker's assistant tools, `resolveActingMember` — still read the
`OrganizationMember` row, which remains the migration gap described below.

**Reading a project is now wider than changing it, and the two predicates are
deliberately separate.** `canModifyProject` keeps its definition — a project
member, or an organisation owner or admin — and still answers `404
PROJECT_NOT_FOUND` on refusal (`requireProjectModifier`), because somebody who
cannot change a project must not learn from the status code whether they could
have. Every write route keeps taking it unchanged: boards, columns, custom
fields, sources, iterations and watchers.

Reading is `resolveProjectAccess` (`@nessie/team-admin`), which answers, for
a project of the selected team, `'full'` for a member, an org owner/admin, **or
anyone looking at a `public` project**; `'limited'` for somebody opening a
`protected` project they are not in; and `'none'` otherwise — another team's
project included. The two must not be collapsed back together: widening the
read to public projects would, through a shared predicate, hand every member of
the team write access to every board and field in it. They were identical until 2026-09-16 precisely
because read and modify coincided, and they no longer do. `canModifyChannel` returns the channel row with the
answer; a refusal is a 404 to somebody who cannot see the channel and a 403 to
somebody who can. The same predicate drives `ChannelRecord.viewerCanManage`,
renaming another person's agent conversation in the room, and removing another
person's assistant from it.

**Out of scope, deliberately.** A **system channel** (the Personal Assistant's
home, a global agent's home DM) is lifecycle-protected and refused for
everybody. A **direct message** is reachable only by its participants:
participation is checked first, so nobody outside a DM — an organisation owner or
admin, a team owner or admin — renames, archives or learns anything about it (a
member-route refusal to an outsider is `channel_not_found`, never
`dm_members_fixed`). Its members are a fixed pair the member routes refuse to
change, and among its participants only a channel or team owner/admin role or an
organisation owner/admin may rename or archive it. **[Binding an agent](agent-channel-binding.md)** into a
channel, triggers and workflows are agent and organisation capabilities with
their own gates, not project or channel settings.

**Project membership is Nessie's own.** UOA owns organisation and team
membership; it has never heard of a project. So `POST`/`DELETE
/api/projects/:projectId/members` manage a project's members in a UOA-bound
organisation exactly as in an unbound one, and
`requireUnboundMembershipManagement` does not gate them. The one exception is
the anchor project a UOA-bound team carries (`Team.projectId` with
`externalTeamId` set): sign-in writes its `ProjectMember` rows from the verified
team membership (`ensureTeamMemberships`), re-projects their role and removes them
when UOA withdraws the team, so a local write there would fight the projection.
Those routes refuse it with `409 TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO`; change
the team's membership instead. A member added to a project must be an active
member of the organisation. The admin manages it in the project's Settings ›
People, which the header's Members and the Overview's People tile open; that
refusal is said there in the page's own words.

### Deleting a project or a channel

**Every member may delete** — deleting is inside rule 2, like archiving and
renaming — and every delete is a **soft delete**. Nothing guards the last member
of a project either: any member may remove any member, themselves included.

- `DELETE /api/projects/:projectId` (`deleteProject`) stamps
  `Project.deletedAt`, and `deletedAt` with `archivedAt` on every channel still
  in it, in one transaction. No row is removed: boards, tasks, fields, sources,
  iterations, members, channels and their history stay intact for a restore.
  Knowledge, executors and a UOA-bound team anchor still refuse the delete
  (`PROJECT_HAS_KNOWLEDGE`, `PROJECT_HAS_EXECUTORS`,
  `PROJECT_HAS_EXTERNAL_TEAMS`), because their data is reachable from surfaces
  that do not pass through the project's own entitlement. Channels no longer
  block. A system DM is never among the channels stamped: the system teams
  hang from the channel-root project, which this route refuses outright.
- `DELETE /api/channels/:channelId` (`deleteChannel`, gated by
  `canModifyChannel`) stamps `Channel.deletedAt` together with `archivedAt`, so
  every archived-channel filter already hides it and its name is released.
- **Readers filter `deletedAt: null`.** Projects: `isProjectAccessibleToUser`,
  `listAccessibleProjectIds`, `listProjectsForUser`, `listProjectDirectory`,
  `listTeamsForOrganization`'s project ids, `loadUserMemberships`, the project
  routes' own reads, context switching, budget/secret/status/knowledge scope
  checks, and the worker's ticket search. Channels: `canModifyChannel` (so a
  deleted channel cannot be renamed, unarchived, re-membered or deleted again),
  `getVisibleChannel` (which the realtime scope check asks),
  `getChannelIfMember`, `buildAccessibleChannelWhere` (thread and agent
  conversation reads), `listChannelsForUser` even with `includeArchived`,
  `joinPublicChannel`, and the member-change routes.
- Message search (`api/src/services/message-search.ts`) filters both channel and
  message tombstones before either the full-text or semantic ranking arm sees a
  candidate, and its candidate rooms are the selected team's alone.
- **There is no restore yet.** Nothing unsets `deletedAt`; a restore surface is
  planned and has all the data it needs.
- **Where the admin deletes.** A project is deleted from its Settings ›
  General, behind a confirm; a refused delete lists every block at once, each
  in the page's words with the doorway that clears it (Docs for knowledge, the
  organisation's Computers for machines). A room is archived or deleted from
  its Details › General — Delete calls `DELETE /api/channels/:channelId`, not
  an archive under another name. A project has no archive.

### What a person outside a project may see

A project carries a `visibility` a person chooses when creating it —
`public` or `protected`. `private` is not among them: it exists in
`ChannelVisibility` for direct messages and system surfaces, and is never
user-selectable, never offered in a create form, and never returned by a read
that shapes a room for a non-member.

Any active organisation member may read `GET /api/projects/directory`
(`listProjectDirectory`), reachable from the Projects sidebar as "Browse all
projects". It lists the selected team's live projects — never another team's —
shaped by role:

- A **protected** project the viewer is not in is **absent** for them. It is
  discoverable by direct URL and by an explicit `/api/projects/search` query
  rather than listed — "not in the browse listing" is the rule, not
  "invisible".
- For a project they are not in, **only its name, description, visibility and
  members** (id, display name, avatar sources) — `access: 'limited'`. No
  counts, avatar, boards, tasks, fields, sources, iterations, channels,
  settings or watchers. The row is built field by field and parsed through a
  `.strict()` schema, so a field added to the project read cannot reach an
  outsider by default.
- A member of the project, or an organisation owner or admin, gets
  `access: 'full'` with the ordinary project record.

`GET /api/projects/:projectId` is the doorway a protected project is opened
through, and answers the same discriminated union for a project of the
selected team: `full` for a member, an org owner/admin, or anyone looking at a
public project; `limited` for somebody opening a protected project they are not
in; `404` for everybody else, and for every project of another team.

**The lock is derived, never transmitted.** There is no `locked` field on the
wire. A client draws a lock exactly when `visibility === 'protected'`, through
one shared marker (`RoomVisibilityGlyph`), so the five surfaces that show it
cannot disagree.

**Every existing project was backfilled to `public`** by
`20260916130000_project_and_channel_visibility`, and every existing *standard*
channel stored `private` was moved to `protected` by the same migration. DM and
system channels keep `private`, which six migrations' CHECK constraints and two
PL/pgSQL triggers require. The project backfill is a deliberate disclosure
expansion: on deploy day every organisation member gained the full record of
every existing project.

The directory is read-only: it carries no modify controls, and the project write
routes still answer an outsider `404 PROJECT_NOT_FOUND`. `Project.description`
is written by the project's members through `PATCH /api/projects/:projectId`,
which also accepts `visibility`; the project's Settings › General offers both,
and says what making a project protected or public does before it is saved.

**Team roles reach no channel.** A team owner or admin outside a channel has no
arm into it; the only place a team role still counts is among the participants
of a direct message (the legacy DM rule above), which requires participation
first.

## Channel names, and what an archived channel keeps

A channel's name is its slug and its label at once — one name, and it is the
addressable one (`validateChannelLabel` is the single chokepoint every write
goes through). The name is unique **within the container the person is looking
at**, which under the model above is one team's body of work:

- A channel inside a project is unique across that project. A project holds one
  team, so per-project and per-team are the same rule stated at the row that
  exists today; do not add a second constraint that assumes otherwise.
- A shared (standalone) channel is unique across its team's `channelRoot`
  project — the one container a team's shared channels live in.
- The two namespaces are independent. `#general` may exist as a shared channel
  *and* in every project; twice inside one of them, never.

**Channel names are lowercase, seeds included.** A seed that writes a channel
row directly (`createTeamEnvironment`, the bootstrap plan) bypasses
`validateChannelLabel`, so it must write the slug form itself — `general`,
never `General`. Project and team names are display names and keep their case.

**Every team starts with shared `#general` and `#random`.**
`ensureSharedChannelRootInTransaction`
([packages/team-admin/src/channel-create.ts](../../packages/team-admin/src/channel-create.ts))
creates both, public and memberless, when it creates a team's `channelRoot`
project or finds one that has **never held a shared room** (a standard channel
with no `systemChannelType`; a mailbox's operations room is not one) —
archived rows count. It runs when a team is first entered: in the bootstrap seed, in
every sign-in and team-switch transaction (`resolveUoaTeamContext`, recovery)
*after* the account-link claim and the team target, so a refused claim still
writes nothing, and under every system-agent bootstrap (`ensureSystemTeam`).
A root an older release created empty is healed at the next entry. The predicate is "ever held", never "currently has" — a person who
deletes (archives) one keeps it deleted. Do not add a "re-create if missing"
check anywhere; it would resurrect deleted channels. Migration
`20260914120000_default_shared_channels` backfilled existing organisations with
the same predicate.

**Every project starts with its own `#general`, and nothing else.**
`createProjectForUser`
([packages/team-admin/src/project-structure.ts](../../packages/team-admin/src/project-structure.ts))
writes it, public and memberless, in the project's own team — the same function
behind `POST /api/projects` and the `project_create` tool. Creating a project
never creates a shared channel and never a channel named after the project; the
`project_create` tool result tells the model the project already has `#general`
and to create another channel only when the person asked for one.

**An archived channel does not hold its name.** `DELETE /api/channels/:id`
archives rather than hard-deletes, and every list a person can see hides
archived channels — so before this, deleting `#random` left no trace except the
refusal to create a new one, naming a channel nobody could see, open, or
rename. Both halves of the rule carry the condition: the partial unique index
`channels_project_slug_standard_key` is `WHERE type = 'standard' AND archived_at
IS NULL`, and `ensureChannelSlugAvailable` filters `archivedAt: null`. Never
change one without the other — a check looser than the index is a 500, and a
check tighter than the index is an invisible conflict again.

The cost is paid at the other end: unarchiving can now collide, so
`setChannelArchived` re-checks the name on the way back and refuses in a
sentence that says which channel to rename (409 `CHANNEL_SLUG_CONFLICT`), rather
than failing on the constraint.

### Placing a channel in a team requires standing in it

A team id arrives in the request body, so it is the one fact that has to be
earned before a channel lands there — an organisation membership names no
team. `canPlaceChannelInTeam`
([packages/team-admin/src/channel-create.ts](../../packages/team-admin/src/channel-create.ts))
allows exactly: a `TeamMember` row on the team; a `ProjectMember` row on the
team's project, which is how someone working a project reaches its rooms; an
organisation owner or admin; or a `systemManaged` team, one of the two
exceptions named above (the standalone-channel root, the Personal Assistant's
team), which has no members by construction. Placing a channel in an existing (non
channel-root) project additionally takes `canModifyProject`, so a team member who
is not in the project is refused. A missing team context is a 400
`CHANNEL_TEAM_CONTEXT_REQUIRED` — never a default team id filled in on the
caller's behalf.

The same shape governs minting a call link for a named team: a link for a
*named team* (`POST /api/meetings/links`, the PA's `meeting_link_create`)
requires `TeamMember` (`entitlement: 'team_member'`), because the caller named
the team directly, while a call started from a channel
(`call_start`/`startCallForUser`) is entitled by channel membership
(`entitlement: 'channel_member'`) instead — a public channel's members are not
necessarily in its team, so requiring `TeamMember` there would refuse calls the
channel route allows. `createCallLinkForTeamUser` takes the caller's own
`organizationId` and refuses a team outside it the same way a missing team
does: see [docs/standards/calls.md](calls.md).

## Changing what UOA owns, from inside Nessie

"UOA is the authority" is a rule about **where the value is stored**, not about
where a person is allowed to stand when they change it. A team's name and
organisation name are relayed from their in-context admin pages to UOA. The
accepted response updates only the bounded in-memory directory cache. Bound
`Organization.name`, `Team.name`, and the team-anchor `Project.name` remain
null; genuine Nessie project names and local-install hierarchy names remain
durable. The directory cache expires, is refreshed from UOA, and is never
reconstructed from local rows. When no verified cached label exists, the API
returns null and the surface must show its explicit unavailable state rather
than a fabricated or stale database label.

### Creation, renames, and the unbound install

**Creating** an organisation or team happens in-app against UOA's org API
rather than by redirecting a person into its chooser for a second interactive
login; bound local rows are born only in `materializeUoaTeam`, from what
the silent switch grant proved (§"Which door creates a team")
([docs/plans/2026-09-02-in-app-organisation-creation.md](../plans/2026-09-02-in-app-organisation-creation.md)).
The same materialization provisions Nessie's own agents for the person who
entered — the Personal Assistant and every global agent, one row per
organisation and a home DM each — so a team or organisation somebody just
created is never without them until their next login
([global agents](global-agents.md) → the bootstrap paragraph).
The org name is UOA-owned, so a **rename is a relayed
`PUT /org/organisations/:orgId` write**. An install with no IdP keeps one
unbound organisation (`externalOrgId` null). Budgets, policies, audit, the
member directory, and org settings all scope per UOA organisation
([docs/plans/2026-08-15-uoa-org-tenancy.md](../plans/2026-08-15-uoa-org-tenancy.md)).
The standing gap between this and "no duplicated data at all" — three local
membership tables against UOA's two, a Project level UOA has no concept of,
and the delta/revocation machinery UOA still lacks — is mapped in
[docs/plans/2026-09-02-uoa-as-a-service-unification.md](../plans/2026-09-02-uoa-as-a-service-unification.md).

### Which UOA route family, and why it is not a detail

UOA exposes two, and picking the wrong one fails for exactly the tenants who
matter most:

- **`/domain/*`** — domain-hash bearer alone, no acting person. It is scoped to
  organisations that were **created on** the calling product's domain, so an
  organisation founded on another UOA-integrated domain answers the generic
  `404` for every method. This is why the team avatar rendered as initials
  in settings while the sidebar showed the team's real SSO icon (the
  sidebar falls back to UOA's public, unscoped team image), and why an upload
  could not override that icon at all.
- **`/org/*`** — the same domain hash plus a short-lived product-signed
  assertion of the signed-in person (`withUoaRosterSubjectAssertion`). UOA
  re-resolves that person's live membership and capability, and the
  organisation's origin domain is deliberately not a predicate. This is the path
  for anything about the team the session is standing in.

An assertion is pinned to the **organisation** it names, not the team.
`withUoaRosterSubjectAssertion`
([packages/team-admin/src/uoa-org-roster.ts](../../packages/team-admin/src/uoa-org-roster.ts))
compares `active.orgId` to the route's `:orgId`, and
separately requires `active.teamId` to be one of the caller's *live* teams in
that organisation; the route's own `:teamId` is deliberately not compared, and
UOA's contract says why — "the active team is caller provenance, not authority
for a requested team". So `/org/*` **can** reach another team in the same
organisation, and a service handling one must resolve the actor's capability
for that exact target rather than trusting the provenance field.

*(This paragraph previously said the opposite — that an assertion was pinned to
the team it names and `/org/*` could only ever reach the current team. That was
never true of the code, and reading it as true is what would push a
same-organisation read onto `/domain/*` unnecessarily.)*

Reads of a team in *another organisation* still stay on `/domain/*`, backstopped
by UOA's public team image. `/domain/*` keeps its local owner/admin backstop
because it has no acting-person assertion. The
**Organization** section is different: Nessie declares
`nessie.organisation.manage` in its signed UOA config, gives that capability to
the configured organisation-admin role, and reads the caller's fresh
`GET /org/me` role before showing or serving that section. UOA's `owner` role
holds every declared capability structurally. A local `OrganizationMember` row
is intended to retain only Nessie-owned linkage or extension data. The current
authentication path still reads its role and activation fields, so those fields
remain a migration gap and a second authority until the live boundary below
replaces them. A failed live role read answers retryably and fails closed.

### Who may ask, and who authorizes it

The relay admits an authenticated caller with a current UOA subject assertion;
**UOA authorizes the exact target**. It re-resolves the person's live
membership and capability for every write, so a demoted or removed
administrator stops being able to change membership upstream even if a local
row still says otherwise. A team administrator need not have an
organisation-admin role, so `requireOrgAdmin` must not gate team membership
routes. Roster reads remain available to people entitled by UOA to see that
team.

The organisation-wide Members section is distinct: its declared
`nessie.organisation.manage` capability is checked from fresh `GET /org/me`
standing before its roster or mutations run. Neither path may relay with only a
domain-hash bearer, because that would replace UOA's live authorization with a
local membership decision.

### Existing durable projections are migration data, not authority

Older `OrganizationMember`, `TeamMember` and UOA-derived `ProjectMember` rows
may still exist in bound tenants. New UOA login, recovery and refresh paths do
not create, update or delete those rows. `projectUoaRoles` returns verified
claims for the session without persisting them, and `ensureTeamMemberships`
maintains only Nessie-owned channel membership for a bound team. The
`reconcileUoaAuthority` pass in
[`api/src/services/uoa-roles.ts`](../../api/src/services/uoa-roles.ts) compares
the verified snapshot and ends Nessie standing policies where their author lost
the required UOA scope; it does not edit membership projections. A later
contraction migration owns deleting those remaining copies after all readers
have moved to live UOA checks.

Bound authentication and admission must use a fresh exact UOA result, not the
presence, role or deactivation state of a legacy row. Unbound organizations
continue to use their local organization, team and project membership rows.
Rows without a verified UOA binding are not reconciled against an upstream
directory.

The target state removes these UOA-owned roles and memberships from durable
authorization. Bound-tenant consumers call one UOA API-backed boundary and may
reuse a result only in bounded process memory with a short freshness deadline,
credential-epoch scoping and prompt invalidation. No webhook, snapshot or delta
materialises a durable member or hierarchy projection. Stable UOA references
and Nessie-owned extension data may remain; the no-IdP organisation keeps its
local membership model.

### Live entitlement readers

Disclosure, memory recall and agent-edit checks resolve one fresh `GET /org/me`
response through `@nessie/runtime` at their boundary. The response's exact
`org_id`, active `teams` and role are translated to existing local IDs only for
that decision; `team_directory`, retained membership rows and session context
are not authority. A UOA-bound read without a current request identity fails
closed, except for an intentional background recheck of the same user's linked
subject and epoch. The result is bound to that local user and organisation and
is never a reusable authorization token or a roster/profile write.

### Which door creates a team, and who may write membership locally

"Is UOA the authority here?" is answered by **the acting tenant's binding** —
`Organization.externalOrgId`, and `Team.externalTeamId` for a team write — never
by the deployment's `config.mode`. A `mode: 'local'` install with an enabled
`uoa` provider is a full UOA deployment, and a `selfHosted` install with no
providers is the unbound org-tenant that keeps local control; the mode says
neither. `requireUnboundMembershipManagement`
([api/src/routes/membership-mode-gate.ts](../../api/src/routes/membership-mode-gate.ts))
is that predicate, and local role changes, deactivation, local account creation
and local team-member writes all sit behind it. Project membership does not
(§"Who may change a project or a channel").

The same rule decides who may create a team. `POST /api/teams` and the
`team_create` agent tool write a purely local `Team`, so inside a UOA-bound
organisation they refuse with `403 TEAM_CREATION_OWNED_BY_IDP` and name the door
that relays, `POST /api/teams/teams`. A team is a UOA team; a locally created
one there would be a level of the hierarchy UOA has never heard of, holding
`TeamMember` rows nothing upstream authorized.

The local `POST /api/teams` door and `team_create` tool accept
`organizationWide` for an owner or admin only. The UOA team-creation relay has
no equivalent provider grant and refuses this option without creating a team.

## What Nessie must not store

UOA owns identity and the organisation/team hierarchy, so Nessie keeps no second
copy of it: no local authority over an organisation's or team's name and
no second authority over who is in which team. That is the target, not a
description of today — `OrganizationMember`, `TeamMember` and UOA-derived
`ProjectMember` rows still exist and their consumers have not all moved to live
authority. Bound profile fields and copied organisation/team/anchor-project
names are now cleared; those name columns are nullable, and their local values
must not become a fallback for UOA-owned labels. The bounded directory cache
may supply a recently verified label; a cold or unavailable directory must be
surfaced as unavailable. Database guards prevent bound organization, team, and
team-anchor labels returning while preserving product project names. The binding keys (`Organization.externalOrgId`,
`Team.externalTeamId`, `User.uoaSub`) are not duplication — they are what makes
asking UOA possible. The remaining consumer cutover and membership cleanup are
in the plan above; [Clients/SMS authority](../testing/clients-sms-production-provider.md)
uses live exact-team proof.

The first identity-read migration slice is deliberately narrower than that
target. In a UOA-bound organisation, legacy `GET /api/users` now reads the live
ACTIVE UOA organisation roster through the current actor's subject assertion,
paginates it to completion, and joins only product-owned fields by
`User.uoaSub`. Its 30-second in-memory display cache is scoped by organisation,
actor, active team and credential epoch; it has entry and total-member bounds,
coalesces same-key misses under a bounded in-flight set, prevents invalidated
loads from refilling it, never serves expired data after an upstream failure,
and is never an authorization input. A missing legacy subject binding is a migration error,
never an email/name join. The unbound organisation retains the local route.

`GET /api/users` is the people directory every addressing doorway is built on
(DM picker, sidebar, search, mentions, project and watcher pickers), so any
authenticated member of the organisation may read it; the response, not the
door, is shaped by role. An owner receives the management record. Everyone
else receives `toMemberDirectoryView` (`api/src/services/users.ts`): id,
display name, email, organisation role, avatar sources, active status and
timestamps, with deactivated people omitted, `deactivatedAt` never sent, and
`channelIds` narrowed to channels the viewer shares. That view is rebuilt
field by field so a new owner-record field never reaches members by default,
and it adds no local profile copy — in a bound organisation it is the same
live UOA roster read.
Other renderers and authorization checks still read the mirrors/projections
named above, so this slice does not complete the authority migration; the
audited sequence and upstream blockers are recorded in the unification plan.

### The people read model: `GET /api/people`

Admin › People reads one route at both of its scopes:
`GET /api/people` (the organisation's roster, each person with their teams and
their role in each) and `GET /api/people?team=<id>` (one team's roster, each
person with their role in it) (`api/src/routes/people.ts`). Which source
answers is the organisation's binding, as everywhere else in this document:

- **Bound:** the provider's roster, relayed with the caller's own subject
  assertion — the organisation's behind the live administration standing
  (`requireOrganizationAdministrator`, shared with the member routes in
  `organization-roster-access.ts`), a team's with no local gate in front, so
  the provider decides whether this person may read that exact team. The
  provider's organisation roster carries no teams, so each person's teams are
  the organisation's team rosters read with the same assertion
  (`uoa-team-memberships.ts`); a team the caller may not read adds nothing
  rather than failing the rest, and an outage fails the read rather than
  answering with fewer teams. That map is held in process memory only, in the
  one live cache every relayed identity read uses (`uoa-live-cache.ts`, which
  the `GET /api/users` directory above now shares): keyed by organisation,
  subject, active team, credential epoch and the team list, 30 seconds,
  bounded, never an authorization input, and dropped by every roster write on
  the member routes. A second API instance holds its own and forgets it within
  the same 30 seconds — the trade-off the identity directory already makes.
- **Unbound:** the install's own `OrganizationMember` and `TeamMember` rows,
  its teams being the organisation's non-system ones (`organizationTeamsWhere`,
  the definition `GET /api/teams` also reads). The organisation's roster
  answers a local owner or admin; a team's, the team's own members and the
  organisation's owners and admins. Every local management write uses `requireOrgAdmin`,
  matching the page’s `permissions`. Owners and admins have the same product
  authority; self-role changes remain refused and every Owner is protected from ordinary
  role changes and deactivation. Only an Owner's explicit handover changes ownership.
  Adding somebody to a
  team they are already in (`POST /api/teams/:teamId/members`) is
  `409 USER_ALREADY_IN_TEAM`, never the unique index surfacing as a 500, and
  Add to team reads its lists again when it gets one.

A team named by `?team=` must be one of the organisation's own, never a
system team: anything else is `404 TEAM_NOT_FOUND` before a request leaves for
the provider, never a fall-back to the team the session is working in. The
team member routes (`/api/team/members*`, `/api/team/invitations*`) take the
same `?team=<id>`, so a change made from a team's roster reaches that team; the
provider authorises each target as before, and the audit entry names it
(`metadata.targetTeamId`), since the entry's own team column is the actor's
working team. A team's automatic access rules (`/api/team/automatic-membership*`)
take it too, so People offers a team's Automatic team access tab on every team
the viewer administers: the provider is asked whether the caller may add
members to that exact team, a rule is only reached through the team it
belongs to, and the rule's own audit entries already name its team. With no
team named they all act on the working team, as they always have
(`api/src/routes/team-target-query.ts`).

### Nessie policy may decide placement; UOA still authorizes it

There is exactly one place where a Nessie-side rule causes someone to join a
team: **automatic team access by DNS-verified email domain**
([docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md](../plans/2026-09-04-automatic-team-membership-by-verified-domain.md)).
It does not contradict the rule above, and the distinction is the whole reason
it is allowed to exist:

- Nessie holds the **policy** — which domain, proven how, placing people into
  which teams, audited here.
- UOA holds the **membership and its authorization**. Every grant is a relay to
  `addTeamMember` carrying a fresh, 60-second org-scoped subject assertion for
  the administrator who authorized the rule, so UOA re-resolves that person's
  live organisation membership and role before every write. A demoted or removed
  administrator's rule stops granting upstream, without Nessie noticing first.

Two consequences bind any future change here. **Backend mode is not an option**:
the subject assertion is the *entire* authorization of `POST /api/team/members`
— the local owner/admin gate in front of it (§"Who may ask, and who authorizes
it") is a consistency check on who may ask, not a substitute — so relaying with
the domain-hash bearer alone would remove the real check and rebuild a weaker
one on the durable `TeamMember` copy this document requires the migration to
remove.
The automatic-membership grants do not pass through that route at all: they call
`addTeamMember` directly with the authorizing administrator's own assertion.
And **no automatic path may name a role or remove a membership**: membership is
read first and the add is skipped when the person is already there, so a team
owner is never demoted, and narrowing or disabling a rule stops future grants
and nothing else.


### Organisation ownership handover

Admin and Owner share management powers. Owner rows cannot be removed,
deactivated or changed through ordinary membership routes, and generic role
pickers exclude Owner. Admin → People offers **Hand over ownership** to the
current owner for another active member. `POST /api/organization/ownership-transfer`
takes `{ memberId }`: the provider subject in a bound organisation or the local
user id in an unbound install. UOA-bound handover uses the caller's fresh subject
assertion and UOA's canonical ownership transaction, with `previousOwnerRole: admin`;
Nessie never writes bound membership rows. Unbound handover atomically promotes
the recipient and demotes the caller to Admin, rechecking live standing under
ordered locks. The UI refreshes the outgoing owner's session after success.
