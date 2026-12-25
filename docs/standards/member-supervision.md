# Supervised members: who may read a member's conversations with agents

Sole exception to "the asking person is the gate" ([disclosure boundaries](disclosure-boundaries.md#supervised-members-the-one-exception)); team boundary: [team model](team-model.md#the-team-is-the-data-boundary). Team admins mark an ordinary member **supervised** for read-only verbatim access to their agent conversations; member is notified in every such room. Family labels: supervised=child, admins=parents, conversations=chats with helpers.

## The mark

| Aspect | Contract |
| --- | --- |
| Who/whom | Team admin (`isAdminActor` on admitted roles); never self or team/org owner/admin. Active ordinary member resolved live via `resolveSupervisionStanding` (`@nessie/team-admin`; orig. `api/src/services/member-supervision.ts`): bound org → `listTeamMembers` w/ `subjectIds` (reader's assertion); unbound → `OrganizationMember`+`TeamMember`. Post-mark promotion keeps mark stored; live standing refuses reads. |
| Storage | Person-scope `ScopedSetting` `member.supervision` (`MEMBER_SUPERVISION_SETTING_KEY`): `{"<teamId>":{"ageBand":"8-9"\|null}}`. No new table. Written solely by `writeMemberSupervision` (`@nessie/team-admin`), 1 `INSERT…ON CONFLICT` or `UPDATE` per way (concurrent teams kept). `writeScopedSetting`→`RESERVED_SETTING`; `PUT /api/v1/workflows/settings/scoped/:key`→`400 SETTING_KEY_RESERVED`; `GET /api/v1/workflows/settings/scoped`→`403`. Malformed→not supervised. |
| Age band | Optional `SUPERVISION_AGE_BANDS`: `under 6`, `6–7`, `8–9`, `10–12`, `13–15`, `16–17`. No birth date stored. |
| Protected projects | Same-tx removal via `removeFromProtectedProjectsInTransaction` (from `changeMemberSupervisionInTransaction`, `@nessie/team-admin`, manual+invite) incl. ending trigger machine access; re-add `POST /api/v1/tasks/projects/:projectId/members`→`403 SUPERVISED_MEMBER_PROTECTED_PROJECT`. Other teams untouched; unmark doesn't re-add. |
| Audit | Same-tx `writeAuditEntryInTransaction`: `member.supervision.marked`/`member.supervision.unmarked`, resource `member_supervision`, member id, age band, prior value (+ `removedFromProtectedProjectIds` on mark). Audit fail rolls back. |
| Reads | `readMemberSupervision(db,{organizationId,teamId,userId})`, `readSupervisedMemberIds`. `/api/auth/me`: `context.supervised` (`familyViewer.supervised`), `context.ageBand` (self only, else null)→`familyPresentation`. |
| Routes | `GET`/`PUT /api/v1/identity/people/:userId/supervision` (`{supervised,ageBand?}`); `refusal` (`self`\|`administrator`\|`not_signed_in`) when denied; outside team `404`. Writer: `changeMemberSupervisionInTransaction` (`member-supervision-change.ts`). |

## Inviting a supervised member

- `POST /api/v1/identity/team/invitations` w/ `supervision:{ageBand?}` (`CreateTeamInvitationBodySchema`). Pre-UOA: non-admin `403 ORGANIZATION_ADMIN_REQUIRED`, owner/admin `400 SUPERVISED_ADMIN_INVITATION`. UOA created no invite→`409 SUPERVISED_INVITATION_NOT_CREATED` (add, mark manually).
- Marker: team-scope `ScopedSetting` `member.supervisionInvitations` (`SUPERVISED_INVITATIONS_SETTING_KEY`, ≤30), keyed by UOA invite id (`GET …/member-invitations`): age band, sender admin, time (no email/name/status). Written only by `supervised-invitations.ts` (`@nessie/team-admin`) under row lock; generic settings route refuses both ways. Write fail revokes invite; revoke drops marker. `GET /api/v1/identity/team/invitations` returns `supervision:{ageBand}` to admins.
- Apply: `POST /api/v1/identity/team/invitations/:inviteId/accept` post-UOA. Sign-in/switch (`resolveUoaTeamContext`→`applySupervisedInvitationsOnEntry`) checks markers pre-session via `readTeamInvitation`: applies accepted match, drops declined/revoked/replaced/expired. 0 markers = 1 indexed read; UOA fail w/ markers fails entry. Same-tx `changeMemberSupervisionInTransaction` as inviting admin, audit `member.supervision.marked` w/ `invitationId`, marker removed.
- Doorways: Admin › People › Invite by email (`MemberInvitationDialog`, all admin languages); family Parents › People › Add a child (`AddChildDialog`).

## The supervisors' read

- Arm (`packages/team-admin/src/agent-record.ts`): `buildSupervisedConversationChannelWhere` beside `buildAccessibleChannelWhere` (`channelInTeamWhere` first + member `ChannelMember` + ≥1 `AgentBinding`; no people-only/mail/Clients rooms). `buildSupervisedConversationThreadWhere` excludes mail/customer threads.
- Never OR-ed into `buildAccessibleChannelWhere`, `buildViewerThreadWhere`, `findThreadForUser`, `resolveDisclosureViewer`, recall, search, or lists. Supervision routes only post admin+supervised checks; write/react/edit/card (`findThreadForUser`, `loadReadableCard`) fail; no membership/presence/run created.
- `readableFrom` = earliest current `AgentBinding.createdAt`. Messages via `listThreadMessages` (supervisor viewer).
- Memories: `listSupervisedMemories` (team thoughts in readable rooms since `readableFrom`, all disclosure sources inside them) + `listSupervisedRememberedMemories` (`api/src/services/supervised-remembered-memories.ts`, team-shared records minus rooms w/ withheld conversations; excludes `nessie-thought:<id>` & personal cohort; external sources out). Returns `memoryService`: `read`\|`not_configured`\|`unavailable`.
- Hold (`supervised-hold.ts`): `supervisorHeldFrom` stops at first unjudged member msg while a run works (by it/prior active) or age < `SUPERVISED_HOLD_GRACE_MS` (2 min); later msgs held too; unanswered releases after grace. Structural only.
- Files via supervision routes (`MessageAttachmentSourceContext`); `canAccessAttachment` unchanged. Recall untouched (`resolveMemoryReadableScopeKeys` excludes member rooms).
- Withhold: `supervisorsMayReadThreadWhere` inside `buildSupervisedConversationThreadWhere` drops `SafeguardingCase.withheld=true` threads from lists/counts, messages (`404`), memories (room-level w/o thread dropped if any conversation withheld). Silent; notice unchanged ([safeguarding review](safeguarding-review.md#the-withholding-clause)).
- `unchecked: true` in list when latest check failed → "Not checked" ([when the check fails](safeguarding-review.md#when-the-check-fails)).
- Routes under `/api/v1/identity/people/:userId/supervision`: `GET /conversations` (≤100, newest first, `truncated`), `GET /conversations/:threadId/messages` (`before`,`limit`,`rootMessageId`), `GET /conversations/:threadId/messages/:messageId/attachments`, `GET /conversations/:threadId/attachments/:attachmentId` (+ `/thumbnail`), `GET /memories`. Errors: `403 SUPERVISION_READ_REFUSED`, `403 MEMBER_NOT_SUPERVISED`, `404` (outside team/arm).
- `/admin/people/:userId/conversations`: excluded from page assistant ([page assistant pilot](../testing/site-agent-pilot.md)).

## The notice

`GET /api/v1/identity/channels/:channelId/supervision`→`{readableBySupervisors}` (ordinary room predicate). `SupervisionNotice` (`admin/src/components/features/supervision/`) in `ChannelConversationSurface` below header for all, from start. Work (`settings` ns, all languages): `"Admins of this team can read this conversation."`. Family (`family-shell`, EN/CS): `"Mum and Dad can read this chat"` (`useAdministratorContacts`) or `"Parents can read this chat"`.

## What a supervised member may not do

- HTTP (`registerSupervisedMemberHook`, `api/src/lib/supervised-member-hook.ts`, `SUPERVISED_MEMBER_REFUSED_ROUTES`→`403 SUPERVISED_MEMBER`): `agents`, `apps`, `accounts`, `people`, `approvals`, `secrets` ([showing a secret](../secret-management-spec.md#showing-a-secret)), `supervision`; card prepared tool calls & mail-draft Send also refused. Pinned to declared routes by `test/supervised-member-hook.test.ts`.
- Runs (`runWorksForSupervisedMember`, `worker/src/run/execute/supervised-run-confinement.ts`→`RunContext.supervisedMember`→`runToolConfinement`, catalogue+per-call): drops categories `email-calendar`, `agent-mailbox`, `calls`, `clients`, `social`, `newsletter`, `browser`, `apps` (except `calendarRead`, [member agent rules](member-agent-rules.md#calendar-reading)), drops `identityDelegatedOnly`, builds no connector toolset.

## Built beside it

House rules, agent hours, allowed agents, supervision layer+age band: [member agent rules](member-agent-rules.md) (shares `resolveSupervisionStanding`).

## Not built here

Tell a supervisor/safeguarding: [safeguarding review](safeguarding-review.md). Guidance/hours/agents: [member agent rules](member-agent-rules.md).

## In a family

Parents reuses `components/features/supervision/` reader (`selection`,`onSelectionChange`), Supervision panel, `SupervisorAlertKindsSection` (`family-shell`: `supervision.*`, `supervision.alertKinds.*`).

## Verification

[Family supervision gates](../testing/focused-gates/family-supervision.md), [family Parents gates](../testing/focused-gates/family-parents.md).

## The member's own assistant in the read

Agents in read carry `personalAssistant` (`SupervisedConversationAgentSchema`, `false` on older servers)=true for member's PA. Stored name returned; UI may relabel (family: `Nessie` via `shownAgentName`, [family shell](family-shell.md#shared-parts)).
