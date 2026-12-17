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

Everything in Nessie starts closed to a guest. A route opens to guests only when
its code says so, and the project list narrows the same team filters every page
already uses. A missing project list, or a page nobody thought about, shows the
guest nothing.

## What a guest sees

| Tab | Shows | Never shows |
| --- | --- | --- |
| Projects | Their projects: boards, backlog, tickets, comments, files. With one project, the tab opens it directly | Other projects, project settings, dashboards, insights, the Overview page, boards fed by an outside tracker |
| Documents | The project document spaces of those projects | Team documents, private documents, agents' own documents, anything shared from elsewhere |
| Channels | The open channels of those projects | `#general`, private channels, other projects' channels, the channel directory, direct messages |

Each tab keeps its own search box, limited to what the guest can open. They also
have their name and picture, language, notification settings, signed-in devices,
alerts about their projects, leaving the team, and sign-out.

Everything else is closed: team search, Clients, Finance, Dev, Admin, agents, the
Personal Assistant, the people directory, calendar, mail, connected apps, Nessie
Computers, secrets, approvals, goals, billing, and creating teams or projects.

**Keeping something internal is simple: make the channel private, or the document
space private.** Guests never see private channels in the first release.

## What a guest can do

- Post, reply, react and attach files in channels.
- Create and comment on tickets, edit and move them, and be assigned work.
- Read, write and upload documents.

They cannot invite people, change settings, rename or delete the project, its
boards, channels or document spaces, publish a public link, or connect anything.

Two limits protect agents' work. While an agent is working on a ticket, a guest
can comment but not edit or move it. Documents that give agents instructions, or
that an agent watches, are read-only for guests.

## Where the owner finds it

- **Project › Settings › People**: "Invite a guest", with the project filled in.
  This is the main doorway, because this is where the question comes up.
- **Admin › People › Invite**: a third choice, "Guest", with a project picker. At
  least one project is required.
- **Admin › People**: guests have their own group, with their projects. An owner
  or admin can change the projects, remove the guest, or make them a full member.

Only team owners and admins can invite guests, and only to projects they can fully
read themselves.

The dialog shows what opens up before anything is sent: "Alex will be able to read
3 channels, 24 documents and 112 tickets in Website relaunch." The numbers link to
the lists, so the owner can make something private first. It also shows UOA's price
for the seat. Inviting anyone during the free trial ends the trial and charges for
the whole team, so the dialog says that too.

Everyone in a project with guests can tell. The project, its channels and the
message box carry a "Guests can read this" mark, and each guest has a **Guest**
label beside their name.

## Agents

1. **Guests don't see agents' channel messages unless a team member shows them.**
   Agents answer from anything the person asking can open, and Nessie treats such
   an answer as shared with the whole room. A guest sees "An agent answered here".
   Each agent message has a "Show to guests" button for team members who can read
   everything behind it. Agents work for the team exactly as they do today.
2. **Agents can't put outside material into a guest's project unnoticed.** When an
   agent writes to a ticket or document in a project with guests and used anything
   from outside that project, a team member confirms it first. An agent working
   alone is refused.
3. **A guest cannot start, steer or answer an agent.** Agents in these projects can
   hold computer access and connected accounts. The message box says "Agents don't
   answer guests yet" when a guest mentions one.
4. **Guest text is marked for good.** It is never saved to agents' memory, and it
   stays marked as outside text even after the guest leaves. An agent with computer
   access does not start on a ticket a guest wrote or changed until a team member
   has reviewed it.

A mark lowers the risk that guest text misleads an agent, but cannot remove it. The
review step is there for that reason.

## Decisions

Recommended choices. Each can be changed before building starts.

| Question | Recommended | Why |
| --- | --- | --- |
| Can guests edit, or only read? | They can work in the project | That is what a contractor or client needs. Reading ships first, so this can still change |
| Does a guest use a paid seat? | Yes, under UOA's normal seat rules | Free guests would be a UOA pricing change |
| Old channel messages | Show people's messages, hide agents' | Matches "see what is in the project" |
| Old tickets and documents | Visible, including those agents wrote | They are the project's content, and the owner sees the list before inviting |
| Who can invite | Owners and admins | It opens company data and uses a seat |
| A colleague's address | Refused when the address already joins the team automatically | They would become a full member anyway |
| Family teams, installs without UOA | Not offered | Family has supervised members; installs without UOA have nowhere to hold the role |

## Order of work

Guests can't be created until phase 4, and each phase ships by itself.

1. **Refuse safely everywhere.** Nessie, then every connected product, checks the
   role in the exact team and refuses `guest`. This has to be live everywhere
   before UOA can hand out the role.
2. **UOA.** The `guest` role, its rules for changing roles, and invitations that can
   be repeated safely.
3. **The guest session.** Project list, route gate, and a web, phone and desktop app
   that starts properly with no projects. The leak test suite starts here.
4. **Reading and inviting.** The three tabs to read, agent messages hidden, live
   updates, both invitation doorways and removal. UnlikeOtherAI's own team only.
5. **Working.** Posting, tickets, documents, files and alerts, with the agent
   protections.
6. **Everyone.** Documentation, translations, release note, then all teams.
7. **Later.** Agents answering guests, private channels, dashboards, direct messages
   inside a project, and connecting an AI assistant as a guest.

## Done means

- Someone with no other Nessie access accepts an invitation, sees exactly their
  projects in the three tabs, and works in them on web, iPhone, Android and desktop.
- Someone who is a full member of one team and a guest in another gets guest access
  in the second, through every way of signing in or connecting.
- Every route is either on the guest list with a leak test, or refuses a guest. A
  test fails when a new route opens by accident.
- Removing a project or a guest in Nessie stops the next request, and stops pages
  already open within five seconds. Files already downloaded can't be recalled.
- A team with no guests, or one that had a guest last year, works as it does today.
