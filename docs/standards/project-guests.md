# Project guests

A guest is someone from outside who was invited to chosen projects of a team.
**A guest is an ordinary member with fewer sections and fewer projects.** They
have Projects, Documents and Channels, and in each of them they see what belongs
to their projects. Inside a project they have every right a member has. Agents
answer them like anybody else. They use a normal paid seat.

Do not add guest-only permissions, guest-only copies of a screen, or a rule that
stops an agent from working with a guest. If something is wrong for a guest, the
fix belongs in one of the three places below.

## Who is a guest

UnlikeOtherAI holds the fact: the person's live role in that exact team is `guest`
(`isUoaGuestRole`, `isGuestActor`). Someone can be a member of one team and a guest
in another.

UnlikeOtherAI answers a guest's `/org/me` and almost nothing under
`/org/organisations/:orgId`: no team, whole roster or management read made as a guest
succeeds. So a read for a guest of the session's team takes the standing from
`/org/me` (`readUoaOrganizationRoleContext(...).guest`) and treats them as a member
who manages nothing (`resolveSelectedTeamManagement`, `organizationLiveSummary`).
The exception is people Nessie names: UOA answers a guest with the
name and picture of anybody in the team Nessie asks for by subject, and never with a
list. So every name a guest is shown is read as the guest, like anyone's
(`withUoaRosterSubjectAssertion`), for people Nessie has already decided they may see
(`guestColleagues`). Never read them as Nessie itself: UOA answers a product without a
person only in organisations that product created, and a team can belong to another one's.

Nessie keeps two small records, neither with a name, an email address or a role:

- `ProjectGuestInvitation`: the projects an invitation carries. Used once, at the
  first sign-in, then deleted. One nobody can use any more is deleted 90 days on,
  when the team next invites a guest.
- `GuestSetup`: which UOA standing the person's projects were set up for. A request
  is admitted only when it equals the live one, so a removed guest who is invited
  again starts from the new projects only. Removal ends local access immediately
  and records the ended invitation reference so a concurrent sign-in cannot
  restore it.

The projects themselves are ordinary `ProjectMember` rows.

## Where the limit lives

1. **Sections.** `team-section-access.ts` gives a guest `guestTeamSections` and
   nothing else. The team's rules and a rule for that person can close one of those, never
   open another. Routes outside the
   configurable sections are listed in `api/src/lib/guest-api-access.ts`. A new
   resource is closed to guests until it is added there.
2. **What a read returns.** Every fragment in `packages/db/src/team-scope.ts` takes
   the person the read is for (`TeamViewer`, from `teamViewerOf`) and narrows itself
   to their projects. Pass the person whenever there is one. Pass `null` only for the
   team's own work, which has nobody whose reach could be narrower.
3. **What an agent reads for them.** An agent working for a guest reads as that
   guest: `userScopes` and `resolveAccessibleScopes` leave out the team and the
   organisation ([disclosure-boundaries.md](disclosure-boundaries.md)).

A direct chat's row sits in the team's home project, which its guest may not be in. Every
read that says which project a room is in answers "Direct messages" for it, for everybody
(`roomProjectName`, `channelOwningProject`).

"Public" means public in the team, and for a guest public in one of their projects.
A read that decides access without one of these fragments needs its own check with
`isTeamGuest`.

## What a guest has

| Area | What they have |
| --- | --- |
| Projects | Their projects with everything in them |
| Documents | The spaces filed in those projects, and their own My Docs |
| Channels | The projects' open rooms, private rooms they were added to, and direct messages |
| People | The people in their projects, and whoever they talk to directly |
| Agents | The agents in their projects' rooms, the ones they talk to directly, and their Personal Assistant |
| Tables | Tables in their projects. Whole-team tables are closed to them |
| Search, files, alerts, push, calls, live documents, MCP and WebMCP | The same as a member, over the same reach |

They do not have: Clients, Finance, Dev, Admin, the team's mail, connected
apps, Nessie Computers, research, billing, or projects they were not given. People
with team-level access create projects. Guests create channels inside the projects
they can access.

## What to expect

- **What is said in a project is said to everyone there**, the guest included. An
  agent that answers a colleague in a project's room answers the guest too. A private
  room or document space without the guest keeps something internal.
- **What is connected for everybody is not a guest's to ask for.** An app connected for
  the whole team or organisation, and a Nessie Computer shared with everyone, stay out
  of the runs a guest starts, whichever agent they ask and whatever that agent was
  allowed (`loadMcpRunScopeContext`, `resolveExecutorSharedAccess`). Connect the app to
  the project, or share the computer with it, and agents use it for the guest too.
- **Team-level sources stay with the team.** Board shares between teams, team-wide
  dashboard sources, and mail stay out of guest access. Dashboard sources from
  the guest's projects still follow their own source permissions. A dashboard or
  chart discussed in a shared room also respects the room's audience.
- **Live events on the team scope** carry ids only and say "read again". The read that
  follows is the one that is limited, so these events are not filtered for guests. An
  event that carries a title or text must go to the channel, project or user it
  belongs to.

## Inviting and removing

Team owners and admins invite guests from **Project › Settings › People** and from
**Admin › People**, to projects they can read themselves. Family teams and installs
without UOA have no guests. The hidden channel-root project can never be shared.

The invitation sends only checked projects on the most recent successful list.
If the list fails to load, keep the draft address and name for Retry and block
submission. A successful refresh can drop a project, including the one that
opened the form. When editing an existing guest, keep their current projects
in the picker even if the caller could no longer add them. Close project and
removal dialogs if the guest changes or leaves, or the guest list fails to
refresh. Retry should return to the list without reopening an old confirmation.

Removing a guest deletes their project, room and document-space rows first and then
ends the UOA membership, so it does not wait for UOA. A full member is never turned
into a guest; remove them and invite them again.

UOA answers whether someone may remove a guest or change their projects, live and
for that team. The organisation role in the session does not decide it: a team's
admin is often an ordinary member of the organisation.

People see a **Guest** label wherever the person is named: messages, mentions, the
people list, and a project's People page.

## Tests

`api/test/guest-reach-crawl-db.test.ts` starts the real API with one team in two
halves. It calls every GET route a guest can open, with ids from both halves, and fails
if anything from the half they were not given comes back. A colleague makes the same
calls, so a route that answers nobody cannot pass. New routes are covered without being
listed. `guest-reach-db`, `guest-channels-db`, `guest-documents-db` and
`guest-setup-db` cover the individual rules.
