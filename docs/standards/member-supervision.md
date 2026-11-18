# Supervised members: who may read a member's conversations with agents

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md). Read it
before changing the mark, the supervisors' read, the notice, or what a
supervised member and the agents working for them may do. It is the one
exception to "the asking person is the gate" in
[disclosure boundaries](disclosure-boundaries.md#supervised-members-the-one-exception);
the team boundary around it is [the team model](team-model.md#the-team-is-the-data-boundary).

A team's admins may mark an ordinary member of the team as **supervised**.
The team's admins can then read, word for word and read-only, that member's
conversations with agents. The member is told, in every one of those
conversations. It is a capability of every team; a family calls a supervised
member a child, the admins its parents, and the conversations chats with
helpers ([Nessie Family](../plans/2026-11-17-family-teams/parents-and-children.md)).

## The mark

- **Who may mark.** One of the selected team's admins: the existing rule,
  `isAdminActor` on the request's admitted roles. Not the admin themselves,
  and never an owner or admin of the team or organisation.
- **Whom.** An active, ordinary member of the selected team, decided from live
  authority every time it is asked (`resolveSupervisionStanding`,
  `api/src/services/member-supervision.ts`): on an organisation bound to the
  sign-in provider, the provider's answer for that one person in that one
  team (`listTeamMembers` with `subjectIds`, the reader's subject assertion);
  on an unbound install, the install's `OrganizationMember` and `TeamMember`
  rows. A member promoted to admin after being marked is read by nobody: the
  mark stays stored and the live standing refuses.
- **Storage.** Nessie's own extension data beside UOA's member, in the
  settings table: one person-scope `ScopedSetting` row per person under
  `member.supervision` (`MEMBER_SUPERVISION_SETTING_KEY`), whose value maps
  each team that supervises the person to its entry,
  `{ "<teamId>": { "ageBand": "8-9" | null } }`. Supervision is a fact of one
  team and a person-scope row names no team, so the team is the key inside
  the value; no table was added. The row is written only by
  `writeMemberSupervision` (`@nessie/team-admin`), one `INSERT … ON CONFLICT`
  or `UPDATE` statement each way, so two teams' admins writing the same person
  at once keep both entries. `writeScopedSetting` refuses the key
  (`RESERVED_SETTING`), the generic `PUT /api/settings/scoped/:key` answers
  `400 SETTING_KEY_RESERVED`, and `GET /api/settings/scoped` answers `403` for
  it, because the value names every team that supervises the person. A
  malformed value or entry reads as not supervised.
- **The age band** (`SUPERVISION_AGE_BANDS`: under 6, 6–7, 8–9, 10–12, 13–15,
  16–17) is optional and is what the supervision layer for agents
  ([helper instructions](../plans/2026-11-17-family-teams/helper-instructions.md#the-supervision-layer))
  reads as the person's age. No birth date is stored.
- **Out of the admin-only projects.** Marking a member supervised takes them
  out of every protected project of that team they belong to — the parents'
  project behind a family's Safe is one — in the same transaction as the mark
  (`removeFromProtectedProjectsInTransaction`, `@nessie/team-admin`), and ends
  any machine access they gave those projects' triggers, as a removal does.
  Adding them back is refused (`POST /api/projects/:projectId/members`,
  `403 SUPERVISED_MEMBER_PROTECTED_PROJECT`), so a supervised member is in no
  protected project whichever came first. Another team's projects are that
  team's business, and unmarking adds nobody back.
- **Audit.** `member.supervision.marked` and `member.supervision.unmarked`,
  resource `member_supervision`, the member's id, written by
  `writeAuditEntryInTransaction` in the same transaction as the change, with
  the age band and what it replaced; a mark also names the protected projects
  it took them out of (`removedFromProtectedProjectIds`). A failed audit rolls
  the change back.
- **The one read.** `readMemberSupervision(db, { organizationId, teamId,
  userId })` answers "is this person supervised in this team" for every
  server path; `readSupervisedMemberIds` asks it of several people at once.
  `/api/auth/me` carries `context.supervised` for the session's own team,
  which the family shell reads as `familyViewer.supervised`.

Routes: `GET` and `PUT /api/people/:userId/supervision` (body
`{ supervised, ageBand? }`). The answer carries `refusal` (`self`,
`administrator`, `not_signed_in`) when the reader may not change it; a person
not in the team is `404`.

## The supervisors' read

The arm is `buildSupervisedConversationChannelWhere` beside
`buildAccessibleChannelWhere` in `packages/team-admin/src/agent-record.ts`:
the rooms of the selected team (`channelInTeamWhere`, first) that hold the
member as a `ChannelMember` and at least one `AgentBinding` — the member's own
conversation with an agent, or a group with an agent in it. A room of people
only never matches, and neither does a mail or Clients activity room.
`buildSupervisedConversationThreadWhere` is its threads, never a mail or
customer conversation thread.

- **Never mixed in.** The arm is not OR-ed into `buildAccessibleChannelWhere`,
  `buildViewerThreadWhere`, `findThreadForUser`, `resolveDisclosureViewer` or
  any recall, search or list. Only the supervision routes ask it, after the
  reader is found to be an admin of the team and the member an ordinary
  member supervised in it. So posting, reacting, editing and answering a card
  (each opens the thread through `findThreadForUser` or `loadReadableCard`
  first) still find nothing for the supervisor, no membership row is written,
  the supervisor never appears in the conversation, and no run is caused.
- **Readable from when the room held an agent.** A room is readable from the
  earliest `createdAt` of the bindings it holds now (`readableFrom`). Nothing
  said before that is listed or returned: a conversation of people only that
  later gains an agent keeps its earlier part private.
- **What a message says is still judged as the supervisor.** The messages
  route reads through `listThreadMessages` with the supervisor as viewer, so a
  message whose disclosure basis the supervisor cannot read is withheld from
  them as from any reader.
- **What agents remembered** is the team's own memories (thoughts) learned in
  one of the member's readable rooms since it became readable, whose every
  disclosure source is one of those rooms (`listSupervisedMemories`). A memory
  with a source elsewhere is left out. Remember-learned records are the
  thoughts' copies and are not read separately.
- **Recall is untouched.** Because the arm is in no viewer predicate, an agent
  working in a supervisor's own conversation never recalls a supervised
  member's memories: `resolveMemoryReadableScopeKeys` for the supervisor holds
  none of the member's rooms.
- **Withheld by a safeguarding case.** `buildSupervisedConversationThreadWhere`
  holds one more clause, `supervisorsMayReadThreadWhere`: no
  `SafeguardingCase` with `withheld = true` for the thread. A case withholds
  its conversation from the moment the run's judgement opens it until a
  safeguarding reviewer releases it, and every supervisors' read is built on
  the clause: the list and its counts, a conversation's messages (`404`, as for
  any thread outside the arm), and the memories, which are filtered by the
  thread they were learned in — and, for a memory of the room that names no
  thread, by whether any of the room's conversations is withheld. Nothing says
  why a conversation is not there. The notice in the member's own room does not
  change. Rules: [safeguarding review](safeguarding-review.md#the-withholding-clause).
- **Not checked.** A conversation whose latest replies could not be checked for
  something a supervisor should know carries `unchecked: true` in the list, and
  the reader marks it Not checked until a later check succeeds
  ([when the check fails](safeguarding-review.md#when-the-check-fails)).

Routes: `GET /api/people/:userId/supervision/conversations` (at most 100, newest
first, `truncated` when there are more), `GET …/conversations/:threadId/messages`
(`before`, `limit`, `rootMessageId`), `GET …/memories`. A reader who is not an
admin is `403 SUPERVISION_READ_REFUSED`, a member not supervised in this team
`403 MEMBER_NOT_SUPERVISED`, a member outside the team and a thread outside
the arm `404`.

## The notice

`GET /api/channels/:channelId/supervision` answers `{ readableBySupervisors }`
for a room the caller can open with the ordinary predicate: true when one of
its members is supervised in the team and the room matches the arm for them.
`SupervisionNotice` (`admin/src/components/features/supervision/`) draws it in
the shared conversation surface (`ChannelConversationSurface`), below the
header, for everyone in the room, from its start. The work interface says
"Admins of this team can read this conversation." in every admin language
(`settings` namespace); the family interface says "Mum and Dad can read this
chat", naming the admins by the names the team's directory shows for them
(`useAdministratorContacts`), and "Parents can read this chat" when it has
none, in English and Czech (`family-shell` namespace).

## What a supervised member may not do

Refused on the server as structural facts — which route, by whom, in which
team — by `registerSupervisedMemberHook` (`api/src/lib/supervised-member-hook.ts`),
from one registry of route templates grouped by capability:
`SUPERVISED_MEMBER_REFUSED_ROUTES` — hire, remove or edit agents (`agents`),
connect an app (`apps`) or an account (`accounts`), invite or remove people
(`people`), answer an approval (`approvals`), see a saved secret's value or
prove presence to see one (`secrets`,
[showing a secret](../secret-management-spec.md#showing-a-secret)), change
supervision (`supervision`). An agent card is answered by pressing it, and most presses
are a choice; a press that runs a prepared tool call, and Send on a mail
draft, are approvals in all but name and are refused too. Every other member
setting is an admin's already. The answer is `403 SUPERVISED_MEMBER`.
`test/supervised-member-hook.test.ts` holds every registry entry to a route
the API declares, so a rename cannot silently reopen one.

**Agents working for a supervised member** — a run whose effective person is
supervised in the run's team (`runWorksForSupervisedMember`,
`worker/src/run/execute/supervised-run-confinement.ts`) — hold no builtin of
the categories `email-calendar`, `agent-mailbox`, `calls`, `clients`,
`social`, `newsletter`, `browser` and `apps` — except the tools that declare
`calendarRead`, which keep the person's own calendar and the team's week
readable ([member agent rules](member-agent-rules.md#calendar-reading)) — and
none flagged `identityDelegatedOnly` (designing an agent). Run setup decides it once and
keeps it as `RunContext.supervisedMember`; the tools are withheld from the
run's catalogue and refused per call from that answer (`runToolConfinement`). The run builds
no connector toolset: a connector's tools declare no category, so they are
not offered rather than guessed at. Decided by declaration, never by name, so
a new email or browser tool is withheld the day it is added.

## Built beside it

Member guidance (house rules), agent hours, the agents a supervised member may
use and the supervision layer in a run's instructions, with the member's age
band, are [member agent rules](member-agent-rules.md). They share this file's
standing check (`resolveSupervisionStanding`, now in `@nessie/team-admin`).

## Not built here

Tell a supervisor and the safeguarding review are
[their own standard](safeguarding-review.md); guidance, hours and the agents
a member may use are [member agent rules](member-agent-rules.md).
Attachments in a read conversation are listed by the feed but their bytes are
served only to people who can open the room; the supervisors' read does not
serve them.

## Verification

[Family supervision gates](../testing/focused-gates/family-supervision.md).
