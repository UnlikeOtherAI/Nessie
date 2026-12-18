# Project guests: invite an external person to chosen projects

Status: phases 1 to 4 and 6 built (Nessie #136 and #138, UnlikeOtherAI #195);
phase 5, agents, not started.

## Table of Contents

- [What a guest sees](#what-a-guest-sees)
- [What a guest can do](#what-a-guest-can-do)
- [Technical design and implementation decisions](technical-design.md)

## What was asked for

Invite people from outside to a team, limited to specific projects. They see
three tabs, **Projects**, **Documents** and **Channels**, and each one holds
only what belongs to the projects they were given.

## The rule

**Inside their projects, a guest is a full project member. Outside them, there is
nothing.** There are no separate guest rules for boards, tickets, documents,
channels or agents.

An external person joins the team with a new UnlikeOtherAI (UOA) role, `guest`, and
is added to each chosen project as an ordinary project member. The role closes the
rest of the team. A page nobody thought about shows a guest nothing.

## What a guest sees

| Tab | Shows | Never shows |
| --- | --- | --- |
| Projects | Their projects with everything in them: boards, backlog, tickets, files, project settings. With one project, the tab opens it directly | Other projects, boards shared in by another team, boards that gather tickets from several projects |
| Documents | The document spaces of those projects | Documents filed anywhere else, other people's private documents, agents' own documents |
| Channels | The open channels of those projects, and private ones they were added to | `#general`, other projects' channels, direct messages |

They also have their name and picture, language, notification settings, signed-in
devices, alerts about their projects, leaving the team, and sign-out.

Everything else is closed: team search, Clients, Finance, Dev, Admin, the agents
list, the Personal Assistant, the people directory, calendar, mail, connected apps,
Nessie Computers, secrets, goals, billing, and creating teams or projects.

**Keeping something internal works as it does today:** make the channel or the
document space private, and don't add the guest to it.

## What a guest can do

Whatever any project member can do in that project today: post, work on and assign
tickets, write documents, add boards and channels, change project settings, and
rename, archive or delete the project. Nessie already gives every project member
equal rights.

Some actions need something that belongs to the team, so a guest isn't offered them:

- adding a person or an agent who is not in the project yet;
- inviting someone new, because that uses a paid seat;
- connecting an outside account, computer or tracker.

## Agents

Agents are members of the team, so they work with a guest as they do with anyone.

- A guest can mention an agent in the project, talk to it in a channel, answer its
  questions, and assign it tickets. Its replies are visible to everyone there.
- **What an agent looks up for a guest is limited to what that guest can open.** This
  is Nessie's existing rule for everybody. Asked about another project, the agent
  finds nothing.
- **An agent's own connections work for guests too.** If an agent in the project can
  use a computer, a connected account or its own instructions, a guest can ask it to.
- **What is said in a project channel is there for the guest to read**, including an
  agent's answer to a colleague who can see more than the guest can.

So the owner's control is which agents are in the project. The invitation shows them.

## Where the owner finds it

- **Project › Settings › People**: "Invite a guest", with the project filled in.
  This is the main doorway, because this is where the question comes up.
- **Admin › People › Invite**: a third choice, "Guest", with a project picker. At
  least one project is required.
- **Admin › People**: guests have their own group, with their projects. An owner
  or admin can change the projects, remove the guest, or make them a full member.

Only team owners and admins can invite guests, and only to projects they can fully
read themselves.

Before anything is sent, the dialog shows what opens up: "Alex will be able to read 3
channels, 24 documents and 112 tickets in Website relaunch, and work with 2 agents."
The numbers link to the lists, and each agent shows what it is connected to, so the
owner can change something first. It also shows UOA's price for the seat. Inviting
anyone during the free trial ends the trial and charges for the whole team, so the
dialog says that too.

A guest has a **Guest** label beside their name, and a project or channel with guests
says so at the top, so colleagues know who is reading.

## Decisions

| Question | Answer | Decided by |
| --- | --- | --- |
| What can a guest do in the project? | Everything a project member can | Owner, 2026-12-17 |
| Does a guest use a paid seat? | Yes, a normal one | Owner, 2026-12-17 |
| Do agents answer guests? | Yes, with no special treatment | Owner, 2026-12-17 |
| What about existing content? | The project's whole history is visible, as for any new project member | Follows from the first answer |
| Who can invite, and add a guest to another project? | Owners and admins | Recommended: it opens company data and uses a seat |
| A colleague's address | Refused when the address already joins the team automatically | Recommended: they would become a full member anyway |
| Family teams, installs without UOA | Not offered | Recommended: family has supervised members; installs without UOA have nowhere to hold the role |

## Order of work

No guest can be created until phase 4, and each phase ships by itself.

1. **Refuse safely everywhere.** Nessie, then every connected product, checks the
   role in the exact team and refuses `guest`. This has to be live everywhere
   before UOA can hand out the role.
2. **UOA.** The `guest` role, its rules for changing roles, and invitations that can
   be repeated safely.
3. **The guest session.** What a guest can reach, the route gate, and a web, phone and
   desktop app that starts properly with nothing but projects. The leak test suite
   starts here.
4. **The three tabs and inviting.** Full project membership, live updates, alerts, both
   invitation doorways and removal. UnlikeOtherAI's own team only.
5. **Agents.** Guests talk to agents and assign them work, with lookups limited to the
   guest's projects. Until this ships, the message box says agents don't answer yet.
6. **Everyone.** Documentation, translations, release note, then all teams.
7. **Later.** Project dashboards, whose widgets can read from anywhere in the team, and
   connecting an AI assistant as a guest.

## Done means

- Someone with no other Nessie access accepts an invitation, sees exactly their
  projects in the three tabs, and works in them on web, iPhone, Android and desktop.
- They get an answer from an agent in the project. Asked about something outside the
  project, the same agent finds nothing.
- Someone who is a full member of one team and a guest in another gets guest access
  in the second, through every way of signing in or connecting.
- Every route and agent tool is either on the guest list with a leak test, or refuses a
  guest. A test fails when a new one opens by accident.
- Removing a project or a guest in Nessie stops the next request, and stops pages
  already open within five seconds. Files already downloaded can't be recalled.
- A team with no guests works exactly as it does today.
