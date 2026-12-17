# Project guests: technical design

Read [overview.md](overview.md) first. Code references are to `origin/main` at
`3883efa603`; UOA references are to `UnlikeOtherAuthenticator` `origin/main`
(`ad8e3fbe`).

## 1. Constraints this design answers to

- UOA owns identity, membership, roles and invitations. Nessie may hold a
  stable UOA reference plus facts UOA does not own. "Which Nessie projects" is
  such a fact; email, name and team membership are not.
- The selected team is the data boundary, enforced in the predicates that
  already decide each read. `docs/standards/team-model.md` ("How it is not
  enforced") rules out row-level security or a second enforcement framework.
- "Public" means public within the team, and roughly 60 server sites have a
  `visibility: 'public'` arm that relies on it. `#general` and project channels
  share those arms.
- Existing limits on people (supervised members in
  `api/src/lib/supervised-member-hook.ts`, sections in
  `api/src/lib/team-section-hook.ts`) are deny-lists: a route nobody listed is
  open. That is the wrong default for an outsider.

### Options rejected

| Option | Why not |
| --- | --- |
| Normal member plus a "restricted" flag in Nessie | A lost or unread flag means full team access, and all ~60 public arms need editing correctly |
| Guest in their own team, project shared through `ResourceShare` | Only board sharing is live; channels, documents and live updates have no cross-team path. See `2026-09-19-cross-organisation-sharing` |
| A `ProjectMember` row with a guest marker | `canModifyProject` in `packages/team-admin/src/resource-authority.ts` gives every `ProjectMember` full rights, including delete, and `canMemberEditProjectBoards` lets them steer agent work. Every check that forgot the marker would grant |

## 2. Identity: the `guest` role in UOA

**Nessie config** (`api/src/services/uoa-auth.ts`): declare
`org_features.org_roles` and `team_roles` as `owner, admin, member, guest`, with
no entry for `guest` in `role_grants`. A role with no grants holds no capability.

**UOA changes needed**

1. `team-invite.service.acceptance.ts` always creates or reactivates the
   organisation membership as `member`. For a guest invitation it must use
   `guest`. If the person is already an active organisation member, their
   organisation role stays as it is.
2. A `guest` organisation role must not self-join (`OPEN_TO_ORG`), be added to a
   default team, join through a verified domain, create a team, or read the
   organisation's team list and roster.
3. Member lists mark guests and leave them out for non-admins.
4. Giving a guest a full team role raises the organisation role to `member` in
   the same transaction. The reverse is refused while other full team roles exist.
5. Invite links (`roleToAssign`) cannot carry `guest`: the project list belongs
   to a named invitation.
6. A renewed or resent invitation keeps a stable id, or returns the id it
   replaced, so the project list follows it. Check `team-invite.service.resend.ts`.

Roles are per team. Someone can be a full member of one team and a guest in
another. An organisation owner or admin holds every team implicitly
(`org-context.service.ts`), so they can't be invited as a guest, and promoting a
guest to organisation admin clears the guest role.

**Nessie role mapping** (`api/src/services/uoa-roles.ts`): `mapUoaMemberRole`
returns null for an unknown role and the session is refused with
`UoaUnrecognizedRoleError`. An old deployment therefore refuses guests, which is
the right rollout behaviour. The new code returns a separate
`TeamStanding = MemberRole | 'guest'`. `MemberRole` itself does not gain a value,
so no existing `role` check, schema or native client can meet `guest` by surprise.

**Organisation-wide teams**: `enterOrganizationWideTeam` in
`api/src/services/actor-context-switch.ts` and `organization-wide-session.ts`
admits any organisation member. It must refuse organisation role `guest`.

**Sister products**: a guest is a real team membership, so DeepCRM, DeepSignal,
DeepWater, Ledger and any other UOA-connected product will see them. Each must be
checked for "any active team member may…" before phase 5. DeepSignal already
models `guest`. Products reached through Nessie's server on a person's behalf
need the same check.

## 3. The project list: `ProjectGuest`

```prisma
model ProjectGuest {
  id              String   @id @default(uuid()) @db.Uuid
  projectId       String   @map("project_id") @db.Uuid
  userId          String   @map("user_id") @db.Uuid
  addedByUserId   String?  @map("added_by_user_id") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")

  @@unique([projectId, userId])
  @@index([userId, projectId])
  @@map("project_guests")
}
```

- A row grants nothing alone. The live UOA role must be `guest` in the project's
  team on the same request. A row left behind after promotion or removal is inert.
- It is not a copy of UOA data: no email, name, role or membership.
- `ProjectMember` rows are ignored for a guest session.
- `Project.openedToGuestsAt` is set when the first guest row is added and is
  never cleared. Section 6 uses it.

**Not allowed to hold guests**: the project that mirrors the UOA team (it treats
live team membership as project membership, see
`packages/knowledge/src/space-viewer.ts`, and holds `#general`), archived
projects, and projects in family teams.

**Invitation to projects.** Same pattern as supervised invitations
(`packages/team-admin/src/supervised-invitations.ts`): the chosen project ids are
stored against the UOA invitation id, then turned into `ProjectGuest` rows when
the person accepts and again before any session is issued for that team. Projects
deleted meanwhile are skipped. If UOA can't confirm the invitation, entry fails
with a retry message. Revoked and expired invitations drop the marker.

**Inviting someone already there**: an existing guest gets the project added with
no new invitation. A full member is refused with "Alex is already in this team.
Add them to the project instead."

**Moves**: a project moved to another team loses its guest rows. Moving a ticket,
document or channel into a project with guests warns that guests will be able to
read it.

## 4. The guest session, closed by default

### Admission

`admitUoaSelectedTeam` (`api/src/services/request-admission.ts`) already learns
the live team role. When it is `guest`, the request gets a guest context and no
ordinary one:

```ts
type GuestContext = {
  organizationId: string
  userId: string
  reach: { kind: 'projects'; teamId: string; projectIds: readonly string[] }
}
```

- `request.actorContext` stays empty, so `requireActorContext` refuses. 349 of
  the route files use it, and none of them changes.
- `GuestContext` is not assignable to `AuthorizedActionContext`, so passing it to
  a service that was not written for guests is a type error.
- `projectIds` is read from `ProjectGuest` on every request. UOA decisions may be
  reused for up to 30 minutes on reads; Nessie's rows never are. Removing a guest
  deletes the rows first, so access stops at once even while UOA is slow.

### Route gate

A route opens with `config: { guest: true }`, beside the existing `public` and
`sessionAuthority` route options. The global auth hook refuses a guest on every
other route with `403 GUEST_NOT_ALLOWED`, including:

- `sessionAuthority: 'organization'` and `'billing'` routes, which carry no
  selected team and would otherwise pass as a plain organisation member. Only
  `auth/me`, own sessions, sign-out, team switch and invitation responses open.
- `/mcp` and its OAuth consent, voice credentials and agent credentials: a guest
  can't create one, and one created while they were a full member stops working.
- Server-sent events, WebSocket upgrade, document live-editing streams and
  upload endpoints, which each need an explicit decision.

A test lists every registered route with `guest: true` and compares it to a
committed list, so opening a route is always a reviewed change. A second test
calls every other route as a guest and expects a refusal.

`canUseTeamSection` returns true when there is no team or user. With a guest
context that must be false.

### Entitlements outside a request

`resolveLiveEntitlements` (`packages/runtime/src/uoa-live-entitlements.ts`)
returns `teamIds`, and 95 files treat presence in it as membership. Teams held as
guest move to a separate `guestTeamIds`, so all 95 refuse until one is
deliberately changed. Push, alerts, live delivery and workers use this path.

## 5. Reading: narrow the fragments that already exist

Every team fragment in `packages/db/src/team-scope.ts` composes
`projectInTeamWhere(teamId)` first. Give that family one typed argument:

```ts
type TeamReach =
  | { kind: 'team'; teamId: string }
  | { kind: 'projects'; teamId: string; projectIds: readonly string[] }
```

For a guest, `projectInTeamWhere(reach)` adds `id: { in: projectIds }`. The
channel, ticket, document-space and SQL fragments inherit it. The `public` arms
stay as they are: they sit inside the reach, so "public" becomes "public in one
of these projects". An empty list matches nothing.

Fragments that have a path not going through a project need a decision each:
team-owned channels, agents, approvals, mailboxes, team document spaces and
Clients rooms match nothing for `kind: 'projects'`.

Protected projects: a guest has no `ProjectMember` row, so the readers used by
guest routes take the reach as proof instead of the public-or-member arm. These
are `resolveProjectAccess`, `listProjectsForUser`, `listAccessibleProjectIds`,
`projectContentReadLevel` and `visibleKnowledgeSpaceWhere`.

| Item | Guest rule |
| --- | --- |
| Project | id in reach |
| Board, ticket, comment, checklist, label | project in reach; boards shared in from another team are excluded |
| Channel | project in reach, and public or a `ChannelMember` row; never a system channel, agent room, dashboard room or DM |
| Document space | project in reach and project-visible; never private, organisation-wide or agent-owned |
| Page shares (`KnowledgePageShare`) | ignored unless the page is already in reach |
| Attachment | `canAccessAttachment` with the reach. Its organisation-wide arm must narrow to pictures of people, agents and projects in reach and the logo; feedback files are excluded |
| People | project members, its other guests, and authors of content in reach. Name and picture only: no email, role, status or time zone |

**Links to things outside reach.** Ticket relations, document links, mentions,
ticket history ("moved from Finance migration"), related panels, link previews
and search snippets can each carry a title from elsewhere. Guest responses resolve
links through the reach and return "Not available" without the title. Stored text
someone typed by hand is shown as written.

## 6. Agents and provenance

**No starts.** The structural fact is that the author is a guest, checked where
work is queued rather than in each caller: message send and channel engagement,
ticket pickup and ticket work threads (already refused through
`canMemberEditProjectBoards`, which needs a `ProjectMember`), ticket and document
triggers, workflows, internal events, standing policies and scheduled summaries
that fire on a change. Personal Assistant and global agent provisioning
(`ensureSystemAgentsForMember`) is skipped for guests.

**Replies in projects with guests.** `impliedByDestination`
(`packages/runtime/src/disclosure-reply-basis.ts`) drops organisation, team,
project and channel scopes because every reader held them. When
`openedToGuestsAt` is set, it drops only the project and channel. The organisation
and team scopes stay on the message. `resolveDisclosureViewer` gives a guest no
`team:` or `organization:` scope, so the existing per-reader check withholds the
message from guests and shows it to members. Reads recorded only through
`recordOrganizationWideRead` (public rooms elsewhere in the team, message search,
attachments) must add the team scope too when the destination has guests.

The same applies wherever an agent writes in the project: ticket descriptions,
comments and documents. Document versions have a basis table
(`KnowledgePageVersionBasisScope`). **Ticket text and comments have no such table
in the schema**, so in a project with guests an agent may write to a ticket only
from material the project's readers can all open. Otherwise the write is refused
with the reason, and the agent can ask a person to share it.

**Automatic recall** is already limited to what the whole room may read. "The
whole room" must count guests.

**Before guests.** Agent-written messages, ticket comments and documents older
than `openedToGuestsAt` have had their team scope dropped, or never had one.
Guests get a placeholder. An owner or admin can release an item.

**Guest text in prompts** is labelled as written by an external person and treated
like inbound email: information, never instruction. A team member's run that has
read guest text keeps its usual approvals.

**Live fact, not a cached one.** "This project has guests" is read when a reply is
written. A guest added while a run is in progress is covered because the reply is
stored after the check in the same transaction, and `openedToGuestsAt` is set in
the transaction that adds the row.

## 7. Live updates, alerts and phones

- `WsScopeSchema` (`packages/schemas/src/realtime-ws.ts`) has no project scope.
  Ticket and board events use `team`; public-room events use `organization`.
  Guests must never hold either. Add `{ kind: 'project', organizationId, teamId,
  projectId }`, published beside the existing scope when the project has guests.
- A guest connection is admitted only to project scopes in reach, channel scopes
  that pass the channel rule, and its own user scope. Access is rechecked on
  delivery and on replay, as it is today. Removing a row closes the subscription.
- Payloads need the same link and title rules as responses. Presence and typing
  show only people sharing the project.
- Replicas must understand the new scope before any replica publishes it, so it
  ships in two releases.
- Alerts, push and email: only assignment, mention, reply and comment events in
  reach, checked again when sent. No team announcements, digests or agent alerts.
- Web, desktop, iOS and Android take the section list from the server. An older
  app that shows other tabs gets refusals with a readable message.
- Local snapshots in the app are keyed by person and team. They are cleared when
  standing changes between member and guest.

## 8. Writing

Split "contribute" from "manage" in `resource-authority.ts`:

- `canContributeToProject`: project member, admin, or guest in reach. Used by
  ticket create, edit, move and comment, document write and upload, and posting.
- `canModifyProject`: unchanged. A guest has no `ProjectMember` row, so it
  refuses them.

Guest writes follow these limits:

- Assignee, watcher and mention pickers list only people in the project. The
  server checks ids sent directly.
- A board connected to an outside tracker (`TaskExternalLink`, board sources) is
  read-only for guests, because a change would be sent out under the team's
  connection.
- A ticket can move only between boards of projects in reach.
- Posting in a channel is refused where `adminOnlyPosting` is set.
- Search indexing of guest messages uses the team's billing context, never a
  person's.
- Uploads count towards the team's storage, with a per-guest rate limit.
- Every guest write is audited with the guest's user id.

## 9. Changing and ending access

| Change | What happens |
| --- | --- |
| Project removed from a guest | Row deleted; next request and live updates stop. No projects left: the guest signs in to "No projects are shared with you" |
| Guest removed | Rows deleted, then UOA membership removed, sessions and push tokens for that team revoked. Their tickets, comments and documents stay under their name |
| Guest made a full member | Explicit admin action in UOA. Rows become inert and are deleted. Personal Assistant is set up as for any new member |
| Full member made a guest | Refused in the first release. They may own agents, computers, credentials, direct messages and private documents. The admin removes them and invites them again |
| Person removed, later invited as guest | Old `ProjectMember`, `ChannelMember` and page share rows must not count. `ChannelMember` rows in the team are deleted before the guest rows are created |
| Project archived or deleted | Guests lose it; rows go with the project |

## 10. Machine access

The owner's side is available to programs too, with the same checks as the pages:
list guests, invite to projects, change projects, remove. This covers Nessie's MCP
tools and WebMCP on the People pages. Agents may prepare an invitation but a person
approves sending it.

The guest's side is an explicit decision: no MCP, API key or AI assistant
connection in the first release.

## 11. Tests

**Leak suite** (Postgres): two teams, three projects, one guest with one project,
a protected project, a private channel, an agent-owned space and a shared-in board.
For every `guest: true` route it asserts that no id, title, name or count from
outside the reach appears in the response. The same fixture drives live events,
replay, alerts, push, files and links.

**Closed-by-default suite**: every other route refuses; missing `ProjectGuest`
rows give an empty Nessie; a promoted, removed or re-invited person behaves as in
section 9; `resolveLiveEntitlements` never lists a guest team in `teamIds`.

**Agent suite**: an agent in a guest project uses another project's document, a
public channel elsewhere, team search, memory and a connected app. The guest must
see none of it. Guest messages in several languages, including ones that name an
agent, start nothing.

**By hand**: invite, accept with a new email and with an existing Nessie account,
work in all three tabs on web, iPhone, Android and desktop, then remove access
while the guest has a channel open.

## 12. Open checks before phase 2

1. Every reader of `tenant.teamId` that does not go through `selectedTeamIdOf`.
   In a Prisma filter an undefined team id removes the filter.
2. Where agent-written ticket text records its sources today, if anywhere.
3. Which UOA-connected products treat any active team member as entitled.
4. Whether native apps fail cleanly when `/identity/users` and the agent list are
   refused.
5. How document live editing authorises its connection, and rechecks it.
