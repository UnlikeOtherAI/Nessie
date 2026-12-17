# Project guests: invite an external person to chosen projects

Status: plan, not started. Design detail is in
[technical-design.md](technical-design.md).

## What was asked for

Invite people from outside to a team, limited to specific projects. They see
three tabs, **Projects**, **Documents** and **Channels**, and each one holds
only what belongs to the projects they were given.

## The answer in short

An external person joins the team with a new UnlikeOtherAI (UOA) role,
`guest`. Nessie keeps one fact of its own: which projects that guest may open.

Everything in Nessie starts closed to a guest. A route opens to guests only
when its code says so, and the project list narrows the same team filters every
page already uses. If the project list is missing or the code forgets about
guests, the guest sees nothing. They never fall back to being a normal member.

## What a guest sees

| Tab | Shows | Never shows |
| --- | --- | --- |
| Projects | Only their projects: boards, backlog, tickets, comments, files | Other projects, project settings, dashboards, insights, the Overview page (first release) |
| Documents | The document spaces of those projects | Team documents, private documents, agents' own documents, shared-with-me from elsewhere |
| Channels | The projects' open channels, plus private channels of those projects they were added to | `#general`, other projects' channels, the channel directory, direct messages (first release) |

Also available: their own name and picture, language, notification settings,
signed-in devices, alerts about their projects, and sign-out.

Closed: Search across the team, Clients, Finance, Dev, Admin, agents, the
Personal Assistant, people directory, calendar, mail, connected apps, Nessie
Computers, secrets, approvals, goals, billing, team switch into anything they
were not invited to, and creating teams or projects.

## What a guest can do

- Create, edit, move and comment on tickets.
- Read, write and upload documents.
- Read and post in channels, reply, react and attach files.
- Mention and assign people in the project.

They cannot invite people, change settings, rename or delete the project, its
boards, channels or document spaces, publish a public link, or connect anything.

## Where the owner finds it

- **Project › Settings › People**: "Invite a guest". The project is already
  filled in. This is the main doorway, because this is where the question comes up.
- **Admin › People › Invite**: a third choice beside the existing two, "Guest",
  with a project picker. At least one project is required.
- **Admin › People**: guests are listed in their own group with their projects.
  An owner or admin can change the projects, remove the guest, or make them a
  full member.

Only team owners and admins can invite or change guests in the first release.

Before sending, the dialog says what opens up: "Alex will be able to read 3
channels, 24 documents and 112 tickets in Website relaunch." The numbers link to
the lists so the owner can move or protect something first.

Everyone in a project with guests sees that. The project header, channel header
and message composer carry a "Guests can read this" mark, and every guest has a
**Guest** label beside their name.

## Agents

This is the part most likely to leak, so the rules are strict.

1. **A guest cannot start an agent in the first release.** Their messages,
   ticket moves, comments and document edits never start, wake or steer one.
   Agents in these projects can hold computer access and connected accounts. The
   composer says "Agents don't answer guests yet" when a guest mentions one.
2. **Agents must stop assuming the whole team is in the room.** Today an agent's
   answer in a project channel may use team-wide material without recording it,
   because every reader was a team member. In a project with guests that
   material is recorded with the answer, and a guest sees "This answer uses
   something you can't open" in its place. Team members see it as before.
3. **Agent answers written before the first guest arrived** carry no such
   record, so they can't be checked. Guests see a "From before guests joined"
   placeholder instead. Messages from people stay visible.
4. **Guest text is outside text.** When an agent later reads it for a team
   member, it is marked as written by an external person and cannot give
   instructions.

## Decisions

These are the recommended choices. Each can be changed before building starts.

| Question | Recommended | Why |
| --- | --- | --- |
| Does a guest use a paid seat? | Yes, as today's billing does for every active person | Free guests need a UOA pricing change, and nothing in Nessie should decide seats |
| Old channel messages | Show messages from people, hide older agent answers | Matches "see what is in the project" while closing the one part that can't be checked |
| Agents answering guests | Not in the first release | Needs its own confined tool set |
| Guest direct messages | Not in the first release | A direct message belongs to no project |
| Who can invite | Owners and admins | It opens company data and uses a seat |
| Family teams, installs without UOA | Not offered | Family has supervised members; installs without UOA have no identity provider to hold the role |

## Order of work

Nothing is visible to users until phase 5, and each phase can ship by itself.

1. **UOA and sister products.** UOA accepts `guest` as both organisation and
   team role, keeps guests out of self-join, default teams and member lists, and
   each connected product refuses the role until it has its own rules.
2. **Closed by default.** Role mapping, the guest session, the `ProjectGuest`
   table and the route gate. A guest can sign in and sees an empty Nessie.
   The leak test suite starts here.
3. **Agents and provenance.** The four rules above, before a guest can read any
   channel.
4. **The three tabs.** Reading first, then writing, live updates, alerts and
   files.
5. **Inviting.** Both doorways, managing guests, labels, phone and desktop,
   documentation, translations and release note. Turned on for UnlikeOtherAI's
   own team first, then everyone.
6. **Later.** Confined agent answers, dashboards chosen by the owner, direct
   messages inside a project, and connecting an AI assistant as a guest.

## Done means

- A person with no other Nessie access accepts an invitation, sees exactly their
  projects in the three tabs, and works in them on web, iPhone, Android and
  desktop.
- Every one of Nessie's ~1,840 API routes is either on the guest list with a
  leak test or refuses a guest. A test fails when a new route opens by accident.
- Removing a project, or the guest, cuts access on the next request and closes
  live updates at once.
- With no guests in a team, nothing changes for anyone.
