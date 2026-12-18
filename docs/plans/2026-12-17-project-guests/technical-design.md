# Project guests: technical design

Read [overview.md](overview.md) first. What a guest reaches in Nessie, how an agent
reads for one, and the tests are in
[project-guests.md](../../standards/project-guests.md). This file keeps the design of
the UnlikeOtherAI side and of inviting and removing. UOA references are to
`UnlikeOtherAuthenticator` `origin/main` (`ad8e3fbe`).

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

## 2. The role in the exact team

Someone can be a member of team A and a guest in B, so every way into a team reads the
role in that team, never the organisation role or the fact that the team is listed. This
covers requests, sign-in and team switch, MCP and voice credentials, folder sync, Nessie
Computer pairing, and scheduled and delegated agent work.

DeepCRM, DeepSignal, DeepWater, Ledger and every other UOA-connected product need the
same check; none was inspected for this plan.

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

The projects of a pending invitation cannot be edited; change them once the person has
signed in, which adds or removes `ProjectMember` rows. A full member is refused with "Alex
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

## 5. Changing and ending access

| Change | What happens |
| --- | --- |
| Project removed from a guest | The existing member removal, which also ends any machine access they gave its triggers, plus their channel and document-space rows in that project. With none left they sign in to "No projects are shared with you" |
| Guest removed, or leaves | The same for every project, then the UOA membership. If UOA cannot be reached, their access has already ended here and removing them again finishes it. Sessions and devices used for other teams keep working. Their work stays under their name |
| Guest made a full member | Invite them to the team as a member. Accepting raises their role in UOA; they keep their projects and normal member set-up runs |
| Full member made a guest | Refused. Remove them and invite them again |
| Removed person invited back as a guest | New standing, so only the new projects count (section 4) |
| Invitation declined, revoked or expired | The stored projects are deleted after 90 days |
| Project deleted or archived | Guests lose it like any member |
| Account deleted | Rows go with the user |

Two rules were settled while building. UOA may report a full organisation role for
someone who is a guest in this team and a member elsewhere; only the role in the exact
team counts. Domain and organisation rules never add a guest to a team.
