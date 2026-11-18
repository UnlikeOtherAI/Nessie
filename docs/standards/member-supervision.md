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
  `{ "<teamId>": { "ageBand": "8-9" | null, "since": "<time>" } }`. Supervision is a fact of one
  team and a person-scope row names no team, so the team is the key inside
  the value; no table was added. The row is written only by
  `writeMemberSupervision` (`@nessie/team-admin`), one `INSERT … ON CONFLICT`
  or `UPDATE` statement each way, so two teams' admins writing the same person
  at once keep both entries. `writeScopedSetting` refuses the key
  (`RESERVED_SETTING`), the generic `PUT /api/settings/scoped/:key` answers
  `400 SETTING_KEY_RESERVED`, and `GET /api/settings/scoped` answers `403` for
  it, because the value names every team that supervises the person. A
  malformed value or entry reads as not supervised.
- **When the team marked them** (`since`, `supervisedReadableSince`): written
  with a new mark, from the clock that stamps messages, and kept when only the
  age band changes; unmarking removes the entry, so marking again starts it
  afresh. It is where the supervisors' read begins. Entries written before it
  existed were given the time of that team's latest `member.supervision.marked`
  audit row for the person, or the settings row's last write when there is
  none (migration `20261118190000_member_supervision_since`). An entry without
  a time that parses is still a mark — the run restrictions hold — under which
  nothing is readable.
- **The age band** (`SUPERVISION_AGE_BANDS`: under 6, 6–7, 8–9, 10–12, 13–15,
  16–17) is optional and is what the supervision layer for agents
  ([helper instructions](../plans/2026-11-17-family-teams/helper-instructions.md#the-supervision-layer))
  reads as the person's age. No birth date is stored.
- **Out of the admin-only projects.** Marking a member supervised takes them
  out of every protected project of that team they belong to — the parents'
  project behind a family's Safe is one — in the same transaction as the mark
  (`removeFromProtectedProjectsInTransaction`, called by
  `changeMemberSupervisionInTransaction`, `@nessie/team-admin`, so a mark made
  by hand and one that arrives by a supervised invitation both do it), and ends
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
not in the team is `404`. The switch and its audit are one function,
`changeMemberSupervisionInTransaction` (`@nessie/team-admin`
`member-supervision-change.ts`), which the route and a supervised invitation
both call.

## Inviting a supervised member

A team admin's invitation may say the person joins supervised, with an
optional age band: `POST /api/team/invitations` with
`supervision: { ageBand? }` (`CreateTeamInvitationBodySchema`). There is no
moment when that person is an ordinary member of the team.

- **Who and whom.** Only one of the team's admins (`isAdminActor`, else `403
  ORGANIZATION_ADMIN_REQUIRED`), and never for an owner or admin role (`400
  SUPERVISED_ADMIN_INVITATION`), both before anything reaches UnlikeOtherAI.
  When UOA sends no invitation (the address belongs to somebody it lets in
  without one) the answer is `409 SUPERVISED_INVITATION_NOT_CREATED`: add
  them, then mark them by hand.
- **The marker.** UOA owns the invitation; Nessie keeps one marker per
  invitation it sent supervised, keyed by UOA's invitation id (read back from
  `GET …/member-invitations` right after sending), in one team-scope
  `ScopedSetting` row, `member.supervisionInvitations`
  (`SUPERVISED_INVITATIONS_SETTING_KEY`, at most 30): the age band, the admin
  who sent it, when. No email, name or status is kept. Only
  `supervised-invitations.ts` (`@nessie/team-admin`) writes it, under the
  row's lock; the generic settings route refuses the key both ways. If the
  marker cannot be written the invitation is revoked at once. Revoking the
  invitation drops its marker, and `GET /api/team/invitations` gives each one
  sent supervised `supervision: { ageBand }`, for the team's admins.
- **When they join.** `POST /api/team/invitations/:inviteId/accept` applies
  the marker as soon as UOA confirms the acceptance, and every UOA sign-in and
  team switch (`resolveUoaTeamContext` → `applySupervisedInvitationsOnEntry`)
  checks the team's markers before a session is issued there: for each, UOA's
  own record of the invitation (`readTeamInvitation`, the domain's backend
  read) says who accepted it; the one this person accepted is applied, and
  finished ones (declined, revoked, replaced, expired) are dropped. A team with
  no marker costs one indexed read. If UOA cannot answer while markers exist,
  the entry fails rather than admitting a possible child unsupervised.
- **The same writer and audit.** The mark is written by
  `changeMemberSupervisionInTransaction` in the name of the admin who sent the
  invitation, audited `member.supervision.marked` with `invitationId` in its
  metadata, and the marker is removed in the same transaction, so it is
  applied once.
- **Doorways.** Admin › People › Invite by email offers "Invite as a
  supervised member" with the age to the team's admins (`MemberInvitationDialog`,
  every admin language); a family's Parents › People › Add a child sends the
  same request (`AddChildDialog`).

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
- **Readable from when the room held an agent and the member was marked.** A
  room is readable from the later of the earliest `createdAt` of the bindings
  it holds now and the team's mark (`since`), as `readableFrom`
  (`listSupervisedRooms`, `@nessie/team-admin` `supervised-conversations.ts`,
  the one place that computes it). The notice is in a conversation from that
  moment, so nothing said before it is listed, returned or served: a
  conversation of people only that later gains an agent keeps its earlier
  part private, and so does everything a member said, to any agent, before
  the team marked them — above all to their own Personal Assistant, whose
  conversation every person has from their first day.
- **What a message says is still judged as the supervisor.** The messages
  route reads through `listThreadMessages` with the supervisor as viewer, so a
  message whose disclosure basis the supervisor cannot read is withheld from
  them as from any reader.
- **What agents remembered** is the team's own memories (thoughts) learned in
  one of the member's readable rooms since it became readable, whose every
  disclosure source is one of those rooms (`listSupervisedMemories`), and the
  memory service's team-shared records learned only there
  (`listSupervisedRememberedMemories`, `api/src/services/supervised-remembered-memories.ts`):
  the readable rooms, less any with a withheld conversation, are the only
  scope keys sent, so the service's own source filter, the gate every Memories
  read uses, returns nothing learned elsewhere. A record does not say when it
  was learned, so a room is asked about only when it is readable from its
  beginning (`readableSinceItBegan`: it first held an agent after the mark).
  Records admitted from a thought
  (`nessie-thought:<id>`) are that thought's copies and are left out. A record
  kept for the member personally is the member's own cohort, which the service
  authorizes for that person alone, so supervisors never read it. The list
  says whether the service was read (`memoryService`: `read`,
  `not_configured`, `unavailable`). A memory with a source elsewhere is left
  out.
- **Held until judged.** What the member just said is held from the read until
  the judgement on it has run (`supervisorHeldFrom`, `@nessie/team-admin`
  `supervised-hold.ts`): the messages read stops at the member's first message
  no finished run has judged, while a run is still working in the conversation
  (started by it, or before it and still going) or while it is younger than
  two minutes (`SUPERVISED_HOLD_GRACE_MS`, the time a run takes to start). A
  message no run answers is released when the grace ends. Everything after it
  is held with it. Structural facts only: authorship, time and run states.
- **Files.** A readable message's files are listed and served to supervisors
  by the supervision routes themselves, under the same arm and window
  (`…/messages/:messageId/attachments`, `…/attachments/:attachmentId` and its
  `/thumbnail`); `canAccessAttachment` is not widened. The reader's feed reads
  them through `MessageAttachmentSourceContext`.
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
(`before`, `limit`, `rootMessageId`),
`GET …/conversations/:threadId/messages/:messageId/attachments`,
`GET …/conversations/:threadId/attachments/:attachmentId` (and `/thumbnail`),
`GET …/memories`. A reader who is not an
admin is `403 SUPERVISION_READ_REFUSED`, a member not supervised in this team
`403 MEMBER_NOT_SUPERVISED`, a member outside the team and a thread outside
the arm `404`.

The reader's page, `/admin/people/:userId/conversations`, is outside the page
assistant's reach: no Chat doorway or rail is offered there and the assistant
is given none of the page, so no model reads a supervised member's words through
it ([the page assistant pilot](../testing/site-agent-pilot.md)).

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

## In a family

The Parents section places the same components (as built:
`docs/plans/2026-11-17-family-teams/as-built.md` → Parents): the reader with
its choice in the address (`selection`, `onSelectionChange`), the Supervision
panel and the alert kinds (`SupervisorAlertKindsSection`, now in
`components/features/supervision/`), whose words follow the team's interface
(`family-shell` → `supervision.*` and `supervision.alertKinds.*`).

## The member's own assistant

Supervision covers every agent working for the member, their own Personal
Assistant included, exactly as it covers the team's other agents. Nothing
here is limited to a family.

- **Tied to the team it was held in, by what is stored.** A person has one
  assistant conversation per team (`ensurePersonalAssistantHome`,
  `@nessie/team-admin` `personal-assistant-home.ts`): its room is in that
  team's channel root, a project whose `Project.teamId` is the team, and its
  key names the team (`pa:<org>:<user>:<team>`, `personalAssistantHomeKey`).
  The selected team when it was made is therefore the team every predicate
  reads through `channelInTeamWhere`, and the run's team is the same
  (`resolveRunTeamId`). `Channel.teamId` names the hidden Personal Assistant
  System team and is never read for this. Migration
  `20261003090000_channel_root_per_team` put every older home in its team's
  root and gave its key the team; a home whose room is in no team's root
  reaches no team's arm, so it is not readable, and nothing guesses a team
  for it.
- **One team's.** A supervisor of team A reads only the assistant
  conversation the member holds in team A. Where the member is supervised in
  team A and not in team B, team B's conversation with the same assistant is
  private: team B's admins are refused (`403 MEMBER_NOT_SUPERVISED`), team A's
  find no such thread (`404`), and the assistant's runs there are not
  restricted or judged.
- **The read** lists it, flags its agent `personalAssistant`, returns its
  messages and files and what was remembered in it, and is what an alert
  opens and what Parents and Home count — all through the arm above, from the
  later of its first binding and the mark (`readableFrom`). Anything the
  member said to their assistant before the team marked them stays private,
  however long the conversation has existed.
- **The notice** is drawn in it by the shared surface, before the member
  writes, for the same reason as anywhere else: `GET
  /api/channels/:channelId/supervision` asks the same arm.
- **Its runs** for the member are the team's other agents' runs: confined
  tools, the supervision layer with the age band and guidance (a family's
  child takes `FAMILY_ASSISTANT_CHILD_ADDENDUM`), agent hours, and the review
  after each reply with its outcomes, alerts and withholding. Each is decided
  from the run's effective person in the run's team, which for the assistant
  is the team its conversation is in. It is always among the agents the
  member may use.
- **Nothing else widens.** The supervisor gains no membership in it, no
  presence and no way to write; the ordinary conversation list, search and
  recall never see it; other members' assistant conversations are untouched.

The read names agents as stored; a screen may show the assistant in its own
words, and a family calls it Nessie (`shownAgentName`,
[the family shell](family-shell.md#shared-parts)). The work reader (Admin ›
People › Read conversations) and the family Parents reader are the one
`SupervisedConversationsReader`.

## Verification

[Family supervision gates](../testing/focused-gates/family-supervision.md),
[family Parents gates](../testing/focused-gates/family-parents.md) and
[the member's own assistant](../testing/focused-gates/family-assistant-supervision.md).
