# Member agent rules: guidance, agent hours and the agents a member may use

Authoritative standard, a sibling of [member supervision](member-supervision.md).
Read it before changing how a team's admins shape agents' work for one member:
the guidance agents follow for them, when their agents answer, which agents a
supervised member may use, what reaches a run's instructions, or the Personal
Assistant tool that adds guidance. They are capabilities of every team; a
family calls them house rules, helper hours and the helpers a child may use
([Nessie Family](../plans/2026-11-17-family-teams/parents-and-children.md#house-rules)).

Guidance is text for the model. Nothing reads, matches, trims, translates or
classifies it: it is stored as an admin wrote it and copied into an agent's
instructions byte for byte. Every decision code makes here is structural — who
is asking, in which team, which agent, what time it is in a given zone.

## Who may change them

The same standing as the supervision mark (`resolveSupervisionStanding`, now in
`@nessie/team-admin` `member-supervision-standing.ts`, re-exported by
`api/src/services/member-supervision.ts`): the reader is one of the selected
team's admins (`isAdminActor` on the request's admitted roles), and the member
is an active ordinary member of that team, from live authority (the sign-in
provider for a bound organisation, the install's rows for an unbound one). Never
for themselves and never for another owner or admin (`403 MEMBER_RULES_REFUSED`);
a reader who is not an admin is `403 ORGANIZATION_ADMIN_REQUIRED`; a person
outside the selected team is `404`. Removing a line, clearing hours and emptying
the allowed list are allowed wherever reading is, so nothing is left stuck on a
member who has since become an admin. A supervised member is refused every
write route by `SUPERVISED_MEMBER_REFUSED_ROUTES` → `supervision` as well.

Every change is audited in the same transaction as the write
(`writeAuditEntryInTransaction`, so a failed audit rolls it back):
`member.guidance.added|updated|removed` (resource `member_guidance`, the
member), `supervision.guidance.added|updated|removed` (resource `team`),
`member.agent_hours.updated` and `member.allowed_agents.updated`. A guidance
audit row names the line's id and its agent, never its text.

## Storage

Nessie's own extension data beside UOA's member, stored the way supervision is,
in the settings table, with no new table:

- **`member.agentRules`** (`MEMBER_AGENT_RULES_SETTING_KEY`): one person-scope
  `ScopedSetting` row per person per organisation, whose value maps each team
  to its entry `{ guidance: GuidanceLine[], hours: AgentHours | null,
  allowedAgentIds: string[] }`. A person-scope row names no team, so the team
  is the key inside the value, exactly as `member.supervision` does.
- **`supervision.teamGuidance`** (`SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY`):
  one team-scope row holding `{ lines: GuidanceLine[] }`, the guidance for
  every supervised member of the team.

A line is `{ id, text (≤ 500), agentId | null, updatedAt, updatedByUserId }`;
`agentId` null is every agent. A list holds at most 30 lines (`409
GUIDANCE_LIMIT`); a named agent must be one the team works with
(`agentWorkingInTeamWhere`, else `400 AGENT_NOT_IN_TEAM`). Only
`@nessie/team-admin` writes either key (`writeMemberAgentRules`,
`writeSupervisedMembersGuidance`): each locks the row (`SELECT … FOR UPDATE`)
inside the caller's transaction and replaces only this team's entry, so
concurrent admins, even of different teams, keep each other's changes. The
changes themselves are `addGuidanceLine`, `updateGuidanceLine`,
`removeGuidanceLine`, `setMemberAgentHours` and `setMemberAllowedAgents`
(`member-agent-rules-changes.ts`), called by the routes and by the Personal
Assistant tool alike. `writeScopedSetting` refuses both keys
(`RESERVED_SETTING`), `PUT /api/v1/workflows/settings/scoped/:key` answers `400
SETTING_KEY_RESERVED`, and `GET /api/v1/workflows/settings/scoped` answers `403` for them:
the member they are for must never read the guidance. A malformed value reads
as no rules.

A table was not needed: a member has a few dozen short lines at most, read
whole at each run's admission in the same query as their supervision
(`readMemberRunRules`).

## Routes

- `GET|POST /api/v1/identity/people/:userId/guidance`, `PATCH|DELETE
  /api/v1/identity/people/:userId/guidance/:lineId` (`api/src/routes/member-guidance.ts`).
- `GET|POST /api/v1/identity/supervision/guidance`, `PATCH|DELETE
  /api/v1/identity/supervision/guidance/:lineId`: the selected team's admins only.
- `GET|PUT /api/v1/identity/people/:userId/agent-hours` (`{ hours: AgentHours | null }`)
  and `GET|PUT /api/v1/identity/people/:userId/allowed-agents` (`{ agentIds }`;
  `409 MEMBER_NOT_SUPERVISED` for a non-empty list on an unsupervised member)
  (`api/src/routes/member-agent-hours.ts`).
- `GET /api/v1/identity/me/agent-hours` (`{ hours, open, reopens }`): the
  caller's own hours in the selected team, whether their agents answer now,
  and when they next do. The one rule a member reads about themselves, because
  it is a fact about the clock and nothing an admin wrote in words. A screen
  says "back tomorrow at 7:00" from it instead of leaving the member to find
  out by writing.
- `GET /api/v1/identity/channels/:channelId/supervision` gains `guidanceForYou`: whether
  an agent bound to this room follows guidance written for the caller. That it
  exists, and nothing of what it says.

## In the agent's instructions

At a run's first admission (`admitMemberRules`,
`worker/src/run/execute/member-rules-admission.ts`, called from `admitRunJob`)
the worker reads the rules of the person the run works for — its effective
person (`effectiveUserIdOfActor`), the same person supervision confines the run
for — in the run's own team, and pins on the run
(`runs.member_instructions_snapshot`, `RunMemberInstructionsSnapshotSchema`)
whether they are supervised, their age band and the guidance that applies to
this agent (`applicableGuidance`: the member's own lines for every agent or for
this one, then, for a supervised member, the team's lines for every supervised
member). Every later job of the same run — a retry, a crash resume — reads the
snapshot; an edit applies to the next run.

`buildMemberInstructionsLayer` (`@nessie/team-admin` `member-instructions.ts`)
turns the snapshot into one block, rendered by `buildModelPrompt` directly
after the platform's behaviour instructions and above the agent's own
(`AGENTS.md` and `personality.md`), once per prompt:

- **A supervised member**: the supervision layer from
  `recruits/family/assistant-instructions.ts`, unchanged, in its file's order —
  `SUPERVISION_OPENING`, the age (`SUPERVISION_AGE_KNOWN` with `{age}` from
  `SUPERVISION_AGE_BAND_WORDS`, "8 to 9", or `SUPERVISION_AGE_UNKNOWN`), the
  guidance between `SUPERVISION_GUIDANCE_START` and `…_END` after
  `SUPERVISION_GUIDANCE_INTRO` (or `SUPERVISION_NO_GUIDANCE`), then
  `SUPERVISION_RULES`. In a family, that member's own Personal Assistant takes
  `FAMILY_ASSISTANT_CHILD_ADDENDUM` in place of the household one
  (`personalAssistantInstructionsFor(interface, { supervised: true })`).
- **Anyone else with guidance**: `MEMBER_GUIDANCE_INTRO` and the lines between
  `MEMBER_GUIDANCE_START` and `MEMBER_GUIDANCE_END`, marked as the team's
  admins'.

Lines are joined one per line and otherwise untouched. The same pinned lines
reach the supervision judgement of a supervised member's run, so "a supervisor
should know" of kind `guidance` is judged against them
([safeguarding review](safeguarding-review.md#the-judgement)).

## Agent hours

`AgentHours` is `{ days, start, end, timeZone }`: the agents answer on each
chosen day from `start` until `end`, in `timeZone`. A window whose end is not
after its start runs past midnight and its early hours belong to the day it
started on; equal times are refused (no hours is "always"). `agentHoursState`
(`@nessie/schemas` `agent-hours.ts`) is the whole check, on the clock alone.

At a run's first admission, outside the member's hours, the run is not started:
`answerOutsideAgentHours` cancels it before funding admission, so nothing is
reserved or charged. When the member themselves wrote the message that started
it — their own message, or a mention in a group — the agent first posts one
fixed line in the member's interface language (`agentHoursAwayLine`, every
admin language) saying when it is back ("I'm not answering at the moment. I'll
be back on Monday at 07:00."). A scheduled wake or a trigger has nobody waiting
and posts nothing. A continuation or delegated child of a run already admitted
is never stopped here.

Nessie has no team time zone, so the hours carry their own: the doorway fills
it with the admin's device zone and shows it as a choice.

## Agents a member may use

For a member supervised in the team, `allowedAgentIds` lists the agents they may
use; empty is every agent, and their own Personal Assistant is always allowed
(`isAgentAllowedForMember`: the organisation's one `personal_assistant` row,
which works for whoever talks to it). A list on an unsupervised member is kept but does
nothing until they are supervised again. Enforced on the server:

- **What they can pick.** `prepareAgentEntitlementScope` (`agent-list.ts`) sets
  `allowedAgentIds` on the entitlement scope and `buildAgentEntitlementWhere`
  narrows to it, so `GET /api/v1/agents`, the paged index, an agent's own page, the
  pickers built on them and the `agent_list` tool never offer another agent.
- **Opening or starting a conversation.** `POST /api/v1/agents/:agentId/conversations`
  and `POST /api/v1/messaging/channels/conversations` refuse it with `403 AGENT_NOT_ALLOWED`
  (`refuseAgentsNotAllowedForMember`, `api/src/lib/member-agent-allowance.ts`).
  Adding an agent to a room is an admin's act already (`requireOrgAdmin`).
- **Answering.** At a run's first admission an agent not on the list does not
  answer the member, whatever started the run — a mention, a group message, a
  wake: the run is cancelled quietly, as a deleted agent's is.

## Calendar reading

An agent working for a supervised member keeps the builtins that declare
`calendarRead: true` (`BuiltinToolDefinition`): they read the person's own
calendar or the team's week and send, book and change nothing. Today that is
`calendar_list` and `calendar_events_list`; a team-week read declares the same.
Every other `email-calendar` tool — mail, `calendar_freebusy` (it asks about
outside addresses) and every calendar write — stays withheld
(`SUPERVISED_MEMBER_WITHHELD_TOOL_IDS`). Decided by declaration, never a list
of names.

## From the Personal Assistant

`member_guidance_add` (`@nessie/runtime` `builtin-member-guidance-tools.ts`,
handler `worker/src/run/pa-tools/member-guidance.ts`) is the doorway's Add said
to the asking admin's own assistant: `personalAssistantOnly`,
`requiresLiveRequester`, category `team`. It resolves the requester's live role
(`resolveLiveActingMember`), asks `resolveSupervisionStanding` exactly as the
route does, and calls `addGuidanceLine`, which writes and audits the line. Its
refusals are the route's in words. It takes the member's `userId` from
`people_search` and an optional `agentId` from `agent_list`.

## The doorway

Admin › People › a member, below Supervision: **Guidance** (`MemberGuidancePanel`:
the member's lines and, when supervised, the lines for every supervised member),
**Hours** (`AgentHoursPanel`, off by default) and, for a supervised member,
**Agents they may use** (`AllowedAgentsPanel`), composed by
`MemberAgentRulesPanels` (`admin/src/components/features/member-rules/`), each
taking `{ userId, name }` and assuming no work shell. They sit in the member
dialog of a provider-bound roster (`MemberDetailsDialog`) and in the
Supervision dialog of an unbound one (`MemberSupervisionDialogs`). Words come
from `useMemberRulesCopy`: `settings` → `memberRules.*` in every admin
language, `family-shell` → `memberRules.*` (house rules, helpers, parents) in
English and Czech. The member sees one line below the conversation header when
`guidanceForYou` is true (`SupervisionNotice`): "This team's admins wrote
guidance that agents here follow when they work for you" — in a family, "Your
parents have set some rules for helpers".

## Verification

[Family rules gates](../testing/focused-gates/family-rules.md).
