# Project guests: invite an external person to chosen projects

Status: built. Inviting works once UnlikeOtherAI #195 is live. How it works now is
in [project-guests.md](../../standards/project-guests.md), which wins over this plan;
the UnlikeOtherAI side is in [technical-design.md](technical-design.md).

The first version (Nessie #136 and #138) gave guests their own kind of session, with
every page and agent closed until it was opened. On 2026-12-18 the owner asked for
something simpler: a guest is a regular user with fewer sections, and agents answer
them. That is what is described below.

## Table of Contents

- [What was asked for](#what-was-asked-for)
- [The rule](#the-rule)
- [What a guest sees](#what-a-guest-sees)
- [What a guest can do](#what-a-guest-can-do)
- [Agents](#agents)
- [Where the owner finds it](#where-the-owner-finds-it)
- [Decisions](#decisions)
- [Done means](#done-means)
- [Technical design](technical-design.md)

## What was asked for

Invite people from outside to a team, limited to specific projects. They see
three tabs, **Projects**, **Documents** and **Channels**, and each one holds
only what belongs to the projects they were given.

## The rule

**Inside their projects, a guest is a full project member. Outside them, there is
nothing.** There are no separate guest rules for boards, tickets, documents,
channels or agents.

An external person joins the team with a new UnlikeOtherAI (UOA) role, `guest`, and
is added to each chosen project as an ordinary project member. The role leaves them
three sections, and what each of those shows is narrowed to their projects.

## What a guest sees

| Tab | Shows | Never shows |
| --- | --- | --- |
| Projects | Their projects with everything in them: boards, backlog, tickets, files, project settings. With one project, the tab opens it directly | Other projects, boards shared in by another team, boards that gather tickets from several projects |
| Documents | The document spaces of those projects, and their own My Docs | Documents filed anywhere else, other people's private documents |
| Channels | The open channels of those projects, private ones they were added to, and direct messages | `#general`, other projects' channels |

They also have search over the same reach, calls, their Personal Assistant, their name
and picture, language, notification settings, signed-in devices, alerts, connecting an AI
assistant to their own account, leaving the team, and sign-out.

Everything else is closed: Clients, Finance, Dev, Admin, calendar, the team's mail,
connected apps, Nessie Computers, secrets, goals, research, billing, and creating
projects.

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

So the owner's control is which agents are in the project.

## Where the owner finds it

- **Project › Settings › People**: "Invite a guest", with the project filled in.
  This is the main doorway, because this is where the question comes up.
- **Admin › People › Invite**: a third choice, "Guest", with a project picker. At
  least one project is required.
- **Admin › People**: guests have their own group, with their projects. An owner
  or admin can change the projects or remove the guest. Inviting the same person to the
  team in the ordinary way makes them a full member.

Only team owners and admins can invite guests, and only to projects they can fully
read themselves.

The dialog says a guest uses a paid seat, and shows UOA's own billing step when the seat
needs one. A summary of what the projects hold (how many channels, documents, tickets and
agents a guest would reach) was planned and is not built.

A guest has a **Guest** label beside their name in messages, mentions, the people list
and the project's People page, so colleagues know who is reading.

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

## Done means

- Someone with no other Nessie access accepts an invitation, sees exactly their
  projects in the three tabs, and works in them on web, iPhone, Android and desktop.
- They get an answer from an agent in the project. Asked about something outside the
  project, the same agent finds nothing.
- Someone who is a full member of one team and a guest in another gets guest access
  in the second, through every way of signing in or connecting.
- A test calls every page a guest can open, with ids from inside and outside their
  projects, and fails if anything from outside comes back.
- Removing a project or a guest in Nessie stops the next request, and stops pages
  already open within five seconds. Files already downloaded can't be recalled.
- A team with no guests works exactly as it does today.
