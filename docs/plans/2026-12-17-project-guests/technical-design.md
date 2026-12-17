# Project guests: technical design

Read [overview.md](overview.md) first. Code references are to `origin/main` at
`3883efa603`; UOA references are to `UnlikeOtherAuthenticator` `origin/main`
(`ad8e3fbe`).

## 1. Shape

A guest is an ordinary `ProjectMember` whose live UOA team role is `guest`. The
membership row gives them the project; the role takes away the rest of the team.

- UOA owns identity, membership, roles and invitations. Which Nessie projects a person
  is in is Nessie's own fact and already lives in `ProjectMember`.
- `docs/standards/team-model.md` ("Who may change a project or a channel", rule 2)
  gives every project member equal rights, so `canModifyProject` and
  `canModifyChannel` apply to a guest unchanged.
- The same standard ("How it is not enforced") rules out row-level security or a second
  enforcement framework. The limit goes into the team filters that already decide each
  read.
- "Public" means public within the team, and roughly 60 server sites have a
  `visibility: 'public'` arm that relies on it. Inside a guest's reach it means public
  in one of their projects.
- `docs/standards/disclosure-boundaries.md` already limits an agent's lookups to what
  the person asking can open (rule 2). Guests need that rule to see their real reach,
  not a new rule.

### Options rejected

| Option | Why not |
| --- | --- |
| Normal team member plus a "restricted" flag in Nessie | A lost or unread flag means full team access |
| Guest in their own team, project shared through `ResourceShare` | Only board sharing is live; channels, documents and live updates have no cross-team path |
| A separate guest grant table and guest-only permissions | The owner wants full project rights, which `ProjectMember` already carries |

## 2. Refuse `guest` safely first (phase 1)

`mapUoaMemberRole` refuses unknown roles, but several paths map only the
organisation role and then check only that the team is listed. Someone who is a
member of team A and a guest in B would enter B as a member. These must read the
role in the exact target team, before UOA can issue `guest`:

- `authorizeUoaRequest` (`api/src/services/uoa-request-authorization.ts`)
- `admitsUoaSelectedTeam` (`uoa-selected-team-admission.ts`)
- `readDelegatedCredentialAuthority` (`uoa-delegated-credential-authority.ts`),
  which backs MCP and voice credentials
- `resolveUoaLocalSessionContext`, `assertUoaSessionAdmission`, and team switch
- `resolveLiveEntitlements` (`packages/runtime/src/uoa-live-entitlements.ts`):
  guest teams leave `teamIds` and go to `guestTeamIds`. 95 files treat `teamIds` as
  membership, so all of them refuse until one is deliberately changed
- folder sync, Nessie Computer pairing, scheduled and delegated agent work

`createUoaHumanAdmission` (`packages/runtime/src/uoa-human-admission.ts`) already
requires an ordinary team role, so it refuses guests today.

Rolling back must land on a version that still refuses `guest`, so this phase stays
released before phase 2 starts. DeepCRM, DeepSignal, DeepWater, Ledger and every
other UOA-connected product need the same check; none was inspected for this plan.

## 3. UOA changes (phase 2)

Nessie's signed config (`api/src/services/uoa-auth.ts`) declares `guest` in
`org_roles` and `team_roles`, with no `role_grants` entry, so it holds no capability.
Roles are per team. An organisation owner or admin holds every team implicitly, so
they can't be a guest.

**Every way to gain or change a role needs a rule, enforced in UOA:**

| Path | Rule for `guest` |
| --- | --- |
| Named invitation | Allowed. Creates organisation role `guest`, or leaves an existing active organisation role alone. Today acceptance always writes `member` |
| Invitation when a removed membership exists | Must work. Today `team-invite.service.member.ts` and `.management.ts` look up team membership without checking status, so inviting back a removed person sends nothing |
| Suspended (`DEACTIVATED`) membership | Still refused |
| Invite link, bulk invite, multi-team invite | Cannot carry `guest` |
| Role editor: member to guest, guest to admin | Refused. `teamRoleOptions` must not offer `guest`, in UOA or in Nessie's `team-members.ts` and `organization-members.ts` |
| Guest to member | Explicit action; raises the organisation role to `member` in the same transaction |
| Full-role invitation or link accepted by a guest of the same organisation | Grants that team; raises the organisation role |
| Last full membership lost, guest access kept | Organisation role drops to `guest` |
| Self-join, default team, personal team, verified domain, SSO, SCIM | Never applied to a guest automatically. Nessie's `automatic-membership-grant.ts` must skip guests too |

A guest must also be refused by UOA's organisation and team member lists and team
list, and by member invitations (`memberInvitePermission` admits any active team
member today).

**Two additions to the API:**

1. Create, resend and read-invitation carry an opaque `client_reference` chosen by
   the caller. It is unique per request, makes a retry safe, and is copied to a
   resent invitation. Today create returns only `ok`, resend makes a new id, and
   Nessie finds an invitation by searching for the email.
2. `/org/me` returns, per team, a `standing_id` that changes whenever a membership is
   created, reactivated or changes role, plus the `client_reference` it came from.
   UOA reuses the membership row on reactivation, so the row id can't serve.

A guest takes a normal paid seat under UOA's existing rules. Nessie shows the price UOA
quotes, and the project choice survives a payment hold or retry.

## 4. Nessie's own facts

```prisma
model ProjectGuestInvitation {
  reference       String   @id @db.Uuid
  teamId          String   @map("team_id") @db.Uuid
  invitedByUserId String   @map("invited_by_user_id") @db.Uuid
  projectIds      String[] @map("project_ids") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")

  @@index([teamId])
  @@map("project_guest_invitations")
}

model GuestSetup {
  teamId     String @map("team_id") @db.Uuid
  userId     String @map("user_id") @db.Uuid
  standingId String @map("standing_id")

  @@id([teamId, userId])
  @@map("guest_setups")
}
```

`GuestSetup` records which UOA standing the person's memberships were set up for. It
never grants anything: admission needs the live UOA role to be `guest` **and** this id to
equal the live one. Neither table holds an email address, a name or a role.

**Inviting**

1. Nessie checks that the inviter manages this team *and* can fully read each chosen
   project. A team admin does not automatically read a protected project
   (`resolveProjectAccess`).
2. It stores `ProjectGuestInvitation` under a new reference, then calls UOA with that
   reference.
3. At sign-in or team switch, when the live role is `guest` and the standing is new,
   one transaction rechecks the projects and the inviter's authority, deletes this
   person's old project, channel and document-space memberships in the team, adds a
   `ProjectMember` row for each chosen project, and writes `GuestSetup`. Only then is the
   session issued.

Step 3 is what stops old access coming back. A former full member invited back as a guest
starts from the chosen projects only, and every existing membership query stays correct
without knowing about standings. Ordinary members do no extra work.

Adding a project to a pending invitation edits the stored list and sends nothing. Adding
one to an existing guest adds a `ProjectMember` row. A full member is refused with "Alex
is already in this team. Add them to the project instead."

The supervised-invitation store is not reused: it holds at most 30 markers, asks UOA
about each on every member's sign-in, and drops markers when an invitation is
replaced.

**Projects that can't have guests:** the hidden `channelRoot` project, which holds
`#general` and `#random`; archived projects; family teams. The team's first project
(`Team.projectId`) can have guests, because it is the only project many teams have. Its
member routes refuse edits (`isTeamProjectedProject`), because its members are the team's;
the guest flow writes its own rows and leaves that rule in place. `space-viewer.ts` treats
live team membership as membership of that project, so it must read ordinary teams only.

**Supervised and guest** can't be combined. Each refuses the other.

## 5. The guest session (phase 3)

### Reach

```ts
type TeamReach =
  | { kind: 'team'; teamId: string }
  | { kind: 'projects'; teamId: string; projectIds: readonly string[] }
```

A guest gets an ordinary `AuthorizedActionContext`, so project services and agent runs
work without a second version. Two things differ:

- `tenant.reach` holds `{ kind: 'projects', … }`, read from `ProjectMember` on every
  request.
- `tenant.teamId` and `actionContext.teamId` hold `NO_SELECTED_TEAM_ID`. It already exists
  for callers with no team, and every fragment in `packages/db/src/team-scope.ts` matches
  nothing for it. Code that has not been changed for guests therefore finds nothing.

Roughly 800 places mention `tenant.teamId` and 460 call `selectedTeamIdOf`. Only those
behind an opened route are changed to `reachOf(tenant)`. Writes from unchanged code fail, because
no team has that id.

The role in `actor.roles` is `guest`, so `isAdminActor` is false. Sign-in for a guest skips
Personal Assistant and global agent set-up and default policies.

The no-team id must not skip or misdirect a check. The Projects section rule
(`team-section-hook.ts`) reads the real team from the reach, and a test proves the billing
hold (`billing-access-hook.ts`) still stops a guest of an unpaid organisation.

### Route gate

A route opens with `config: { guest: true }`, beside `public` and
`sessionAuthority`. The auth hook refuses a guest on every other authenticated route,
including `sessionAuthority: 'organization'` and `'billing'`. This is what covers queries
that filter by organisation only.

Routes marked `public` that authenticate themselves (`auth/me`, refresh, accounts,
`/mcp`) are outside that hook. They are listed by admission mechanism and each gets a
decision. MCP consent, voice and agent credentials refuse guests, including ones
created while the person was a full member.

Besides the three tabs, the open set covers: `auth/me`, session refresh, sign-out, own
sessions, own avatar and preferences, team switch, tenant hand-off and host lookup,
themes, presence heartbeat, alerts and push registration, billing hold state without a
financial reason, invitation responses, and leaving.

A test compares every `guest: true` route to a committed list. Another calls the rest
with valid input and expects a refusal, so a validation error can't pass for one.

### Starting the apps

Verified: with the agent and people lists refused, Android's `readDirectory` and iOS's
`ChannelsHome.read` fail, and the web shell asks for teams, agents, favourites and
people on load. `MeContextSchema` also requires a `projectId`.

- `auth/me` returns `standing: 'guest'`, sections limited to Projects, no role ids, and
  a null project when none is shared.
- For a guest, the agent and people lists answer with the agents and people of their
  projects, so pickers and mentions work with the existing code.
- An older app gets a clear "Update Nessie to continue" answer at sign-in.
- Saved startup data is keyed by standing and a fingerprint of the project list, so
  losing one project clears it before first paint.

## 6. The three tabs (phase 4)

### Reading

The fragments in `team-scope.ts` take a `TeamReach` where an opened route uses them. An
empty project list matches nothing. Three traps:

- **Shape.** Callers write `{ id, ...projectInTeamWhere(teamId) }`, for example
  `knowledge-space-creation.ts`. A top-level `id` would silently replace theirs, or be
  replaced. The project list goes inside each existing `OR` arm, so the fragment still
  returns only `OR`.
- **Paths that don't go through a project.** `taskInTeamWhere` has two arms for
  projectless tickets, and `projectTaskVisibilityWhere` adds owner and assignee arms.
  Team-owned rooms, approvals, mailboxes, Clients and agent-owned spaces have their own.
  All match nothing for a guest.
- **Readers that rebuild the decision.** `space-viewer.ts`, `canReadSpace`,
  `native-search-access.ts` (SQL), `channel-directory.ts`, project counts, board
  listings and thread previews each need an explicit reach branch.

| Item | What a guest gets |
| --- | --- |
| Project | Full access in reach. Limited (name-only) views of others are refused |
| Board | Boards of the project, including ones fed by an outside tracker. Boards shared in from another team, and boards with `managedSourceId`, which gather tickets across projects, are excluded |
| Ticket, comment, checklist, label, history | Project in reach |
| Channel | Public channels in reach, and private ones with their own `ChannelMember` row. System and dashboard rooms, `/channels/locked` and the limited channel view are refused |
| Document space | Spaces filed under a project in reach, with the ordinary visibility rules. Team-wide spaces filed elsewhere and agents' own spaces don't match |
| Attachment | Through a parent the guest can read |
| Agent | Agents bound to a channel in reach: name, picture, description. Not their settings, instructions, memories or activity elsewhere |
| People | Project members and authors of content in reach. Name and picture only |
| Counts, previews, search, history, export | Computed after the reach, never before |

**Links to things outside reach** (ticket relations, document links, mentions, previews)
return "Not available" without the title. Text someone typed by hand is shown as written.
A missing item and a forbidden one give the same answer.

**Files** are served to guests with `private, no-cache`. The current one-year immutable
cache would outlive their access.

### Writing

Project rights are the existing ones. A guest can also create channels, boards and
document spaces in their project, and gets a `ChannelMember` row like anyone who joins.

An action is missing only when it picks from something that belongs to the team:

- adding a project or channel member who isn't in the project, binding an agent that isn't
  already in one of its channels, or calling on one with a mention
  (`resolveAgentMentionsForSend` offers any team agent today);
- connecting a tracker, account, computer or repository, or choosing a secret;
- moving or sharing something to another project or team.

The server refuses these, and the control isn't shown. Uploads count towards team storage.
Guest writes are audited like everyone's.

### Live updates and alerts

- Channel events, with streamed agent replies, arrive on the `channel` scopes of channels
  in reach. `getVisibleChannel` already rechecks each delivery and takes the reach.
- Ticket and board events go out on the `team` scope (`packages/team-admin/src/task-realtime.ts`).
  They are also published on a new `{ kind: 'project', organizationId, teamId, projectId }`
  scope, which is what a guest's connection holds.
- A guest never holds the organisation or team scope. Their own user scope carries mail,
  card and research events without a team, so a guest connection takes only alerts from it.
- Access is rechecked on delivery. The existing check holds an answer for five seconds
  (`REALTIME_ENTITLEMENT_TTL_MS`), which is the stated limit for pages already open.
- Removal made in UOA or another product reaches Nessie through UOA's change signal. If
  it is missed, reads can continue until the held decision expires, at most 30 minutes.
  Removal in Nessie deletes the rows first and doesn't depend on this.
- Document live editing has its own entry and recheck (`knowledge-live.ts`,
  `knowledge-page-entitlement.ts`) and gets the reach too.
- All replicas must understand the new scope before any publishes it.
- Alerts, push and email follow the same events as for a member, rechecked when sent.
  `push-recipient-authority.ts` needs the reach.

## 7. Agents (phase 5)

A guest's message wakes an agent exactly as a member's does. What follows makes the
existing rules see the guest's real reach; none of it changes how agents behave for
members.

**Who is asking.** `resolveLiveActingMember`, `liveEntitlementsMatchReader` and
`canMemberEditProjectBoards` require the team in `teamIds`. Each gains a guest arm that
needs the live `guest` role, a matching `GuestSetup`, and the project of the run's room or
ticket in reach. The last one is what lets a guest's assignment or comment start and steer
ticket work.

**What the agent can look up.** The limit is the person's, so these must return the guest's
reach:

| Place | Today | Change |
| --- | --- | --- |
| `userScopes` (`disclosure-viewer.ts`) | Always adds the organisation scope | None for a guest; projects, channels, agents in reach and their own |
| `resolveAccessibleScopes` (`packages/memory/src/scopes.ts`) | `includeOrg: true` for a person asking | False for a guest, and no team scope |
| `resolveRunTeamId` (126 uses in `worker/src`) | Returns the room's team whoever asks | Person-scoped reads use the run's reach instead |
| `buildVisibleChannelWhere`, knowledge space viewer | Public in the team | Public in the reach |

**Agent tools are closed by default too.** A tool that reads or writes as the person asking
refuses in a guest's turn until it is marked and has a leak test. Tools that use the agent's
own grants (web search, its connected accounts, computers, its instructions) are not
limited: they work as they do for any member. A tool that needs the asking person's own
mailbox, account or computer answers as it does for a member who has none.

**Automatic recall** in a guest's turn takes only what both the room and the guest may read,
which is the project. In a member's turn and in unattended runs it is unchanged.

**Replies and writes are unchanged.** `roomShareOf`, `resolveWriteRelease` and
`teamAudienceBeyondTeamReadable` stay as they are, so an agent's answer to a member, and
what it writes on a ticket or document, is the project's content and a guest reads it.

**Approvals and cards.** A guest can press what an ordinary project member could. Anything
that needs a team owner, a mailbox steward or a computer's owner still does.

**Triggers and workflows** a guest sets up run on their saved authority, which is rechecked
live, so they stop when the guest is removed.

### Accepted by the owner (2026-12-17)

Agents get no special treatment around guests. That means:

1. A guest can ask an agent to use its own connections and computer access. Tool approvals
   are the only check, as for members. Which agents are in the project is the owner's
   control, and the invitation lists them with what they are connected to.
2. Team information that an agent or a colleague puts into the project is readable by the
   guest.
3. Text a guest writes reaches agents as any member's text does, and can be remembered.
4. Agent work a guest starts uses the team's allowance.

## 8. Changing and ending access

| Change | What happens |
| --- | --- |
| Project removed from a guest | The existing member removal, which also ends any machine access they gave its triggers, plus their channel and document-space rows in that project. With none left they sign in to "No projects are shared with you" |
| Guest removed, or leaves | The same for every project, then UOA membership removed, retried until UOA confirms. Sessions and devices used for other teams keep working. Their work stays under their name |
| Guest made a full member | Explicit admin action in UOA; they keep their projects and normal member set-up runs |
| Full member made a guest | Refused. Remove them and invite them again |
| Removed person invited back as a guest | New standing, so only the new projects count (section 4) |
| Invitation declined, revoked or expired | Stored selection deleted |
| Project deleted or archived | Guests lose it like any member |
| Account deleted | Rows go with the user |

## 9. Machine access

Nessie's MCP tools and WebMCP on the People pages cover the owner's side: list guests,
invite, change projects, remove. Same checks as the pages. An agent may prepare an
invitation; a person sends it.

The guest's own side gets WebMCP on the pages they can open. Connecting an AI assistant
(MCP) or an API key as a guest is refused until phase 7.

## 10. Tests

Every denied case is paired with an allowed one, because an app that refuses everything
would pass a leak test.

**People in the fixtures:** a guest only; a member of A who is a guest in B; two guests
with overlapping projects; a guest in two organisations; a former admin with old project,
channel, document, ticket, credential and device records; a supervised member.

- **Leaks** (Postgres): for every guest route, no id, title, name or count from outside.
  Includes a protected project, private channel, agent space, projectless ticket from a
  project channel, managed board, files, search, export and history.
- **Closed by default**: every admission mechanism, not only session routes, including
  delegated credentials and the billing hold.
- **Full rights**: a guest and an ordinary project member run the same project, board,
  ticket, channel and document actions and get the same answers.
- **Invitations**: two admins inviting one address at once, resend, payment failure and
  retry, acceptance in UOA before Nessie answers, UOA down, a failed set-up transaction.
- **Agents**: a guest gets an answer, assigns a ticket and answers an agent's question; the
  same agent asked by a guest, then by a member, about another project, team documents,
  memory, people and a public channel elsewhere. In several languages.
- **Live**: streaming for a guest; removal with a board, channel and document open, across
  two replicas.
- **Members unchanged**: existing suites pass, and a project with guests behaves the same
  for its members.

**By hand:** invite, accept with a new address and with an existing account, work in all
three tabs and talk to an agent on web, iPhone, Android and desktop, then remove access
with a channel open.

## 11. Decided while building (2026-12-17)

- **Route gate.** A route opens to guests with `config: { guest: true }` on the line that
  registers it. `api/test/guest-route-gate.test.ts` compares them with a committed list.
- **Sign-in with no project.** A guest whose projects are all gone is still set up and
  signs in to empty tabs, rather than being refused.
- **Automatic membership.** Domain and organisation rules never add a guest to a team.
- **Roles.** UOA may report a full organisation role for someone who is a guest in this
  team (a member elsewhere). Nessie's guest actor still carries only the `guest` role, and
  every route not opened to guests refuses it before any role is read.
- **Invitation.** Its stored projects are used once, when the guest's standing is set
  up, and then deleted. A declined invitation's row stays until the team cleans up.
- **Names.** A guest reads people's names with `asProduct: true` inside their reach,
  like any reader of the product, never the team directory.
- **Mentions.** A guest's @-mentions bind nobody for now: the team's people directory
  is not theirs to read (`resolveHumanMessageMentions`).
- **Disclosure.** A guest's disclosure viewer is their own scopes
  (`guestDisclosureScopes`): their user, the rooms they are in, their projects, and the
  agents bound to their own rooms. Not the organisation and not the team.
- **Team policy.** `buildScopeChain` includes the guest's team, so team settings apply to
  them as to members.
- **My Docs.** A guest's own space is filed in one of their projects.
- **Agent spaces.** An agent's own document spaces stay hidden from guests.
- **Guest label.** The Guest pill comes from `GuestSetup`, not from a UOA read per row.
- **Agents.** Until phase 5, a guest's post wakes no agent (`enqueueMessageAgentWake`), and
  the message box says agents don't answer guests yet. A run's authority
  (`createWorkerHumanAuthority`, `assertHumanRunScope`, the engagement check in
  `worker/src/run/orchestrate.ts`) admits members only, so phase 5 needs a guest
  admission there, with the reach rebuilt in the worker (a WeakMap does not survive the
  queue).

## 12. Open checks before phase 1

1. Which UOA-connected products treat any active team member as entitled.
2. Which agent tools read as the person asking, and which use the agent's own grants.
   Section 7 depends on that list being complete.
3. Export, link-preview and email-template paths, which have not been traced.
4. Whether UOA's change signal covers role changes made in its own admin.
5. How the Android tab bar and the desktop shell choose their sections.
