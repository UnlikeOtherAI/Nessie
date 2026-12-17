# Project guests: technical design

Read [overview.md](overview.md) first. Code references are to `origin/main` at
`3883efa603`; UOA references are to `UnlikeOtherAuthenticator` `origin/main`
(`ad8e3fbe`).

## 1. Constraints

- UOA owns identity, membership, roles and invitations. Nessie may hold a stable
  UOA reference plus facts UOA does not own. "Which Nessie projects" is such a
  fact; email, name and team membership are not.
- The selected team is the data boundary, enforced in the predicates that already
  decide each read. `docs/standards/team-model.md` ("How it is not enforced") rules
  out row-level security or a second enforcement framework.
- "Public" means public within the team, and roughly 60 server sites have a
  `visibility: 'public'` arm that relies on it.
- Existing limits on people (supervised members, team sections) are deny-lists: a
  route nobody listed is open. That is the wrong default for an outsider.
- Agents' disclosure rules for team members stay as they are.

### Options rejected

| Option | Why not |
| --- | --- |
| Normal member plus a "restricted" flag in Nessie | A lost or unread flag means full team access, and all ~60 public arms need editing correctly |
| Guest in their own team, project shared through `ResourceShare` | Only board sharing is live; channels, documents and live updates have no cross-team path |
| A `ProjectMember` row with a guest marker | `canModifyProject` gives every `ProjectMember` full rights, including delete, and `canMemberEditProjectBoards` lets them steer agent work. A check that forgot the marker would grant |
| Keep team scopes on agent replies and withhold per reader | A requested share stores no basis (`reply-disclosure.ts`), grants lift it, and keeping it would stop live streaming, search and memory for ordinary members in that project |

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
requires an ordinary team role, so it refuses guests today. Section 5 adds a
separate guest result there.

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

Seats follow UOA's existing rules. Nessie shows the price UOA quotes, and the project
choice survives a payment hold or retry.

## 4. Nessie's own facts

```prisma
model ProjectGuest {
  id            String   @id @default(uuid()) @db.Uuid
  projectId     String   @map("project_id") @db.Uuid
  teamId        String   @map("team_id") @db.Uuid
  userId        String   @map("user_id") @db.Uuid
  standingId    String   @map("standing_id")
  addedByUserId String?  @map("added_by_user_id") @db.Uuid
  createdAt     DateTime @default(now()) @map("created_at")
  project       Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  user          User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([projectId, userId])
  @@index([userId, teamId])
  @@map("project_guests")
}

model ProjectGuestInvitation {
  reference       String   @id @db.Uuid
  teamId          String   @map("team_id") @db.Uuid
  invitedByUserId String   @map("invited_by_user_id") @db.Uuid
  projectIds      String[] @map("project_ids") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")

  @@index([teamId])
  @@map("project_guest_invitations")
}
```

**A grant counts only when** the live UOA role in that team is `guest`, the row's
`standingId` equals the live one, and the project is still in the team. Rows from an
earlier stay never come back to life, even if cleanup was missed.

**Inviting**

1. Nessie checks that the inviter manages this team *and* can fully read each chosen
   project. A team admin does not automatically read a protected project
   (`resolveProjectAccess`).
2. It stores `ProjectGuestInvitation` under a new reference, then calls UOA with that
   reference. No email address is stored in Nessie.
3. At sign-in or team switch, only for a person whose live role is `guest`, Nessie
   reads the reference from the same UOA answer, rechecks the projects and the
   inviter's authority, replaces that person's rows for the team, and then issues the
   session. Ordinary members do no extra work.

Adding a project to someone with a pending invitation edits the stored list and sends
nothing. Adding one to an existing guest adds a row. A full member is refused with
"Alex is already in this team. Add them to the project instead."

The supervised-invitation store is not reused: it holds at most 30 markers, asks UOA
about each on every member's sign-in, and drops markers when an invitation is
replaced.

**Projects that can't have guests:** the hidden `channelRoot` project, which holds
`#general` and `#random`; archived projects; family teams. The team's first project
(`Team.projectId`) can have guests, because it is the only project many teams have.
`space-viewer.ts` treats live team membership as membership of that project, so it
must read ordinary teams only.

**Supervised and guest** can't be combined. Each refuses the other.

## 5. The guest session (phase 3)

### Admission

The existing human-authority decision gains a distinct guest result that keeps the
original subject, exact team, credential epoch, assurance and expiry:

```ts
type GuestContext = {
  uoaIdentity: UoaSessionIdentity
  organizationId: string
  userId: string
  reach: { kind: 'projects'; teamId: string; projectIds: readonly string[] }
}
```

- `request.actorContext` stays empty, so `requireActorContext` refuses. The ~350
  route files using it don't change.
- `GuestContext` is not assignable to `AuthorizedActionContext`, so handing it to a
  service not written for guests is a type error.
- `projectIds` is read on every request, never from a held decision.
- Sign-in for a guest skips Personal Assistant and global agent provisioning and
  default policies.

**Hooks that return early without an actor must be taught the guest context:** the
billing hold (`billing-access-hook.ts`), or guests keep working while an unpaid
organisation is paused; the Projects section rule (`team-section-hook.ts`); and the
release of UOA reads in `global-auth-hook.ts`.

### Route gate

A route opens with `config: { guest: true }`, beside `public` and
`sessionAuthority`. The auth hook refuses a guest on every other authenticated route,
including `sessionAuthority: 'organization'` and `'billing'`.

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
- Each client branches on `standing` before requesting directories. Lists are not
  widened to keep an old client happy.
- An older app gets a clear "Update Nessie to continue" answer at sign-in.
- Saved startup data is keyed by standing and a fingerprint of the project list, so
  losing one project clears it before first paint.

## 6. Reading

Every team fragment in `packages/db/src/team-scope.ts` composes `projectInTeamWhere`.
The family takes one typed argument:

```ts
type TeamReach =
  | { kind: 'team'; teamId: string }
  | { kind: 'projects'; teamId: string; projectIds: readonly string[] }
```

Inside the guest branch, "public" becomes "public in one of these projects", so the
public arms stay. An empty list matches nothing. Three traps:

- **Shape.** Callers write `{ id, ...projectInTeamWhere(teamId) }`, for example
  `knowledge-space-creation.ts`. A top-level `id` would silently replace theirs, or be
  replaced. The project list goes inside each existing `OR` arm, so the fragment still
  returns only `OR`.
- **Paths that don't go through a project.** `taskInTeamWhere` has two arms for
  projectless tickets, and `projectTaskVisibilityWhere` adds owner and assignee arms.
  Team-owned rooms, approvals, agents, mailboxes, Clients and agent-owned spaces have
  their own. All match nothing for a guest. Every guest ticket, channel and document
  space needs a non-null project in reach.
- **Readers that rebuild the decision.** `space-viewer.ts`, `canReadSpace`,
  `native-search-access.ts` (SQL), `channel-directory.ts`, project counts, board
  listings and thread previews each need an explicit guest branch.

| Item | Guest rule |
| --- | --- |
| Project | in reach. Limited (name-only) views of others are refused |
| Board | project in reach. Boards shared in from another team, and boards with `managedSourceId`, which gather tickets across projects, are excluded |
| Ticket, comment, checklist, label | project in reach. No agent work thread, work status or coding-session links |
| Channel | project in reach, standard, public, not a system, agent or dashboard room. `/channels/locked` and the limited channel view are refused |
| Document space | project in reach, visibility `project`, no owning agent, not restricted. Creator, explicit-member and page-share arms don't apply |
| Document | as its space, plus the existing version disclosure check |
| Attachment | through the exact parent the guest can read: that message, comment or document version. The uploader arm covers only files uploaded under the current standing. Clients, mail, dashboard, executor, tool-image and feedback arms are refused |
| People | project members, its guests, and authors of content in reach. Name and picture only |
| Counts, previews, search, history, export | computed after the guest rule, never before |

**Links to things outside reach** (ticket relations, document links, mentions, ticket
history, previews) return "Not available" without the title. `messaging/related` stays
closed in the first release. Text someone typed by hand is shown as written. A missing
item and a forbidden one give the same answer.

**Files** are served to guests with `private, no-cache`. The current one-year immutable
cache would outlive their access.

## 7. Agents

**Channel messages.** A guest reader withholds any message written by or through an
agent: an agent author, `delegatedByAgentId`, workflow posts and work-thread event rows.
It is hidden from lists, replies, previews, counts, files, alerts and live updates.
"Show to guests" stores who showed it and when, on that message. Only someone who can
read every source behind it may do so. Existing room grants never count for guests. This
needs no change to how agents reply to members, and no cut-off date.

**Tickets and documents.** `resolveWriteRelease` and `teamAudienceBeyondTeamReadable`
treat anything open to the whole team as safe for any project, and release whatever the
person asking can read. For a project with guests:

- the audience is the project alone, so team, organisation, other public projects,
  other channels and the agent's own documents all count as outside;
- reads recorded only through `recordOrganizationWideRead` count too, and are carried
  through checkpoints and hand-offs;
- outside material needs a confirmation card from a person who can read it. Their
  request alone isn't enough. An unattended run is refused.

The same gate covers project tables, files and workflow output. Adding the first guest
locks the project row, and agent writes read it under a share lock in the same
transaction, so a write can't slip past a guest being added.

Content already in the project is released by the inviter, who has to be able to read it
all. Document versions with a stored disclosure basis stay withheld.

**Guest text.** `Message`, `TaskComment` and `KnowledgePageVersion` store that the author
was a guest at the time. `Task` stores when a guest last changed its title or description
and when a member reviewed it. These outlive the guest's access. Then:

| Path | Rule |
| --- | --- |
| Channel engagement, mentions, agent cards | Never starts or answers an agent |
| Ticket comment | Posted, but doesn't answer an agent's open question. `task-comments.ts` treats any non-agent comment as an answer today |
| Ticket with active agent work | Guest may comment only |
| Ticket events | Guest changes don't advance start or assignment revisions, or wake triggers |
| Ticket a guest wrote or changed | Pickup waits until a member reviews the text |
| Watched or instruction documents | Read-only for guests. A trigger reads the newest version at the end of a quiet window, so a guest's edit could ride along with a member's |
| Adding a trigger to a document with unreviewed guest text | Asks for review first |
| Memory capture, reaction learning | Skipped |
| Workflows, internal events, scheduled work | A guest event never qualifies |
| Agent reading it for a member | Labelled as outside text, like inbound email, including in summaries |

## 8. Live updates and alerts

Guests get notices, not content. A new scope `{ kind: 'project', organizationId, teamId,
projectId }` carries only "this ticket, board, channel or document changed". The app then
refetches through the same guest routes. Guests never hold organisation, team, channel,
agent or user scopes, and nothing is replayed to them, so existing events and their
replay don't change. This also covers someone who is a member elsewhere: their own user
scope carries mail, card and research events with no team on them.

- Access is rechecked on delivery. The existing check holds an answer for five seconds,
  which is the stated limit for pages already open.
- Removal made in UOA or another product reaches Nessie through UOA's change signal. If
  it is missed, reads can continue until the held decision expires, at most 30 minutes.
  Removal in Nessie deletes the rows first and doesn't depend on this.
- Document live editing has its own entry and recheck (`knowledge-live.ts`,
  `knowledge-page-entitlement.ts`) and gets a guest branch. It opens in phase 5.
- All replicas must understand the new scope before any publishes it.
- Alerts, push and email cover assignment, mention, reply and comment events in reach,
  rechecked when sent. `push-recipient-authority.ts` needs a guest branch.

## 9. Writing (phase 5)

New `canContributeToProject`: project member, admin, or guest in reach.
`canModifyProject` is unchanged and refuses guests, who have no `ProjectMember` row.
`canModifyChannel` grants management to any `ChannelMember`, so guests never get such a
row; posting is decided by reach. Channel and project responses must not mark a guest as
able to manage.

- Assignees, watchers and mentions are limited to people in the project, checked on the
  server.
- Tickets connected to an outside tracker are read-only, because a change would go out
  under the team's connection.
- Tickets move only within their project, as today.
- Posting follows `adminOnlyPosting`. The message route accepts only text, replies,
  mentions and files from a guest, not its agent, goal, budget or browser fields.
- Uploads are tied to a project and destination when staged and checked again when
  attached. They are rate-limited per guest and count towards team storage.
- Every guest write is audited.
- Moving a document or channel into a project with guests asks the member to confirm.

## 10. Changing and ending access

| Change | What happens |
| --- | --- |
| Project removed from a guest | Row deleted. With none left they sign in to "No projects are shared with you" |
| Guest removed, or leaves | Rows deleted, then UOA membership removed, retried until UOA confirms. Sessions and devices used for other teams keep working. Their work stays under their name |
| Guest made a full member | Explicit admin action in UOA; rows deleted; normal member set-up runs. Earlier text stays marked |
| Full member made a guest | Refused. Remove them and invite them again |
| Removed person invited back as a guest | New standing, so only the new projects count. Old project, channel, document and ticket ownership grants nothing |
| Invitation declined, revoked or expired | Stored selection deleted |
| Project deleted or archived | Guests lose it |
| Account deleted | Rows go with the user |

## 11. Machine access

Nessie's MCP tools and WebMCP on the People pages cover the owner's side: list guests,
invite, change projects, remove, show a message to guests. Same checks as the pages. An
agent may prepare an invitation; a person sends it.

The guest's side is an explicit decision: no MCP, API key or AI assistant connection in
the first release.

## 12. Tests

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
- **Invitations**: two admins inviting one address at once, resend, payment failure and
  retry, acceptance in UOA before Nessie answers, UOA down, a missed cleanup.
- **Agents**: an agent using team search, memory, another project and a connected app, in
  chat and on a ticket; a guest added mid-run and across a checkpoint; a guest comment
  while an agent waits; guest messages in several languages that name an agent.
- **Live**: removal with a board, channel and document open, across two replicas.
- **Members unchanged**: streaming, sharing, search and memory in a project with guests,
  and in one that used to have them.

**By hand:** invite, accept with a new address and with an existing account, work in all
three tabs on web, iPhone, Android and desktop, then remove access with a channel open.

## 13. Open checks before phase 1

1. Which UOA-connected products treat any active team member as entitled.
2. Every direct reader of `tenant.teamId`. In a Prisma filter an undefined team id
   removes the filter.
3. Export, link-preview and email-template paths, which have not been traced.
4. Whether UOA's change signal covers role changes made in its own admin.
5. How the Android tab bar and the desktop shell choose their sections.
