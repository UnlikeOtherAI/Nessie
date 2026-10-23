# Existing UOA identity authority debt

The personal-inference implementation reads only stable UOA references and live
API-backed authority. It must not depend on the existing durable profile mirrors.

`api/prisma/schema.prisma`'s `User` model still stores `email`, `displayName` and
`avatarUrl` beside `uoaSub`. Its comment calls them a non-authoritative mirror and
defers removal to Phase 3 of
[the UOA gap analysis](2026-08-14-uoa-sso-gap-analysis.md).
`api/src/services/uoa-profile-mirror.ts` still writes that mirror. Calling it
non-authoritative does not satisfy the sole-identity-authority rule: durable UOA
profile duplication remains debt.

The required separate repair is an API-backed profile read through a bounded,
revocation-aware in-memory cache, then an immutable data/schema migration removing
UOA profile/password duplication and all mirror fallbacks. Retain only stable
subject/reference and genuinely product-specific extensions. Local credentials
may remain only for genuinely unbound installs. Read/write authority for UOA
organisation/team hierarchy and membership must likewise use the UOA API rather
than a second durable hierarchy or membership source.

The organisation enterprise sign-in implementation now owns this migration.
The earlier personal-inference change remains scoped to its own live gate; it
does not establish completion of the broader migration below.

## Organisation-wide team authority prerequisite (2026-10-16)

Status: **broader migration planned, not implemented**. The bounded menu repair
removes the selected-team exception using the existing fresh UOA roster contract;
its own rendered verification and CI gate menu delivery, not completion of this
whole migration. This extends the same authority debt rather than creating
another plan. The user requires UOA to own teams and membership, with one product
team reference per real UOA team. A fresh organisation role alone cannot
authorize a selected product team.

The legacy organisation-wide behavior aimed to give all active organisation
members a separate announcement/content team without exposing sibling teams.
Automatic all-org reach may be retained only through a separately requested and
verified UOA-owned policy. It is not required to enforce existing actual team
membership. Do not preserve Nessie's local roster expansion as authority or add
a compatibility bypass.

### Verified source and capability assessment

Nessie source reviewed at `8009233f5e7c9ed98b0ea9eab8448c453219c6bf`, plus
proposed admission changes `b84129505`/`effa140ec`. UOA was inspected read-only
at `C:\Users\ondre\Projects\UnlikeOtherAuthenticator`, clean commit
`ab432f1d5c75b4ea01cc82e8decb832efb19e360`. No UOA API was called, no production
inventory was read and neither repository's primary checkout was modified.
Local source is evidence of that revision, not proof of the deployed API.

| Boundary | Current source evidence | Consequence |
| --- | --- | --- |
| Bound team creation | `packages/team-admin/src/uoa-org-provisioning.ts:createUoaTeamTeam` POSTs name/slug/`join_creator: true` to UOA. `api/src/routes/team-provisioning.ts:743` then calls `materializeOrganizationWideTeam` with returned external org/team ids. | Current bound creation has a real UOA team. Do not call all such rows synthetic or recreate existing UOA teams. |
| Local expansion | `packages/team-admin/src/organization-wide-teams.ts:writeProjection` writes `TeamMember`/`ProjectMember` from local organisation membership; `team-principal.ts:195` and `uoa-session-context.ts:253` repeat it. | UOA's exact team membership is widened locally. This violates sole authority even when the team itself has a real UOA id. |
| Reconciliation | `api/src/services/uoa-roles.ts:303` treats organisation-wide membership as valid while any team remains in the org, even when UOA omits the target team. | Exact UOA team removal does not retire the local extension. |
| Session selection | `actor-context-switch.ts:152` permits an organisation-wide target different from the credential team; `organization-wide-session.ts` and `auth-session-registry.ts` re-enter the remembered `AuthSession.organizationWideTeamId`. | A selected-team override can outlive exact UOA target authority. A stored selection is not a grant. |
| Audience reads | `api/src/services/announcement-audience.ts:98` chooses the org roster rather than the exact team's roster for the local flag. Runtime `uoa-live-entitlements.ts:localTeamIds` also adds locally flagged teams. | Fix readers and background consumers, not only HTTP admission. |
| UOA public team API | `API/src/routes/org/teams.ts`, `team-route.shared.ts` expose create/get/list/member operations; update permits `INVITE_ONLY`, `APPROVED_DOMAIN`, `REQUEST_TO_JOIN`, `OPEN_TO_ORG`, `HIDDEN`. | Team creation/mutation exists. No automatic-all-org membership policy was found in these contracts. |
| UOA self join | `API/src/services/team.service.members.ts:selfJoinTeam` admits `OPEN_TO_ORG` only through a write creating/reactivating the acting person's membership, under limits and locks. | Open self-join is not automatic membership for every current/future org member. Do not silently substitute it. |
| UOA authority read | `API/src/services/org-context.service.ts` builds teams from ACTIVE `TeamMember` rows; `API/src/middleware/org-role-guard.ts:210` checks the assertion's active team is included. | The inspected service does not confirm a local all-org flag. Normal subject assertions require a currently valid source team. |

The older `docs/standards/team-model.md` assertion that nothing is written to UOA
is incomplete: a team is created upstream, but its all-org audience policy is
local. Inventory of older unbound/mismatched rows is **unknown**. No automatic
all-org policy is claimed absent from every UOA subsystem; confirm the deployed
contract and UOA-owned implementation before selecting the migration design.
`applyExternalTeamSnapshot` was not found by that name in this Nessie revision;
the observed snapshot/rotation path is `uoa-session-context.ts` plus
`reconcileUoaMembershipProjection` and the projection calls listed above.

### Phase 1 — settle the authority contract and inventory

The required immediate boundary is narrow: fresh exact selected-team authority
before the new finite menu/document reads or any admitted human route can see
team data. The wider profile/hierarchy cleanup remains the existing migration
debt; this review does not authorize remediating an unknown whole legacy dataset
for a small performance gain. The inventory establishes the minimum affected
rows and sessions first. The bounded selected-team security correction is authorized by the existing
sole-authority invariant and does not require a new product choice. The
following alternatives describe the broader optional automatic-membership
programme, not prerequisites for stopping unauthorized resource reads:

| Alternative | Code/API/data work | User impact and gate |
| --- | --- | --- |
| Strict current UOA roster | Remove the local `organizationWide` admission/runtime/switch bypass; require exact target in fresh UOA teams for flagged and ordinary teams alike. Use existing UOA membership management APIs for any explicitly approved grants; migrate only affected binding/session references after inventory. Add reachable hosted-auth/account recovery. Do not silently enroll every org member. | Already-entitled users retain access. People admitted solely by the local expansion lose that access until UOA grants it. Local-flag-only access is unauthorized and must stop; bounded recovery proof is required. Full projection removal and any intentional new UOA grants remain separately scoped migration work. |
| UOA-owned automatic policy | Add/confirm a native effective all-org membership policy in UOA first, then use its exact roster/claims/policy verdict from Nessie, migrate affected references and retire local expansion/override. | Preserves automatic present/future org membership through the sole authority, but requires a separate upstream capability/deployment and migration prerequisite. Existing `OPEN_TO_ORG` self-join cannot stand in for this behavior. |

Neither alternative permits a positive local-flag bypass. The prior blanket
performance hold is withdrawn for the bounded security/recovery repair. No
automatic UOA policy or hierarchy migration is authorized by that correction. No automatic policy is claimed implemented or
deployed. Tests and browser proof for both the chosen access semantics and
recovery remain required; the following phases describe the fuller preservation
route and must be narrowed to the chosen scope before execution.

- [ ] Have the UOA owner confirm a deployed, documented model for automatic
  membership of all ACTIVE org members, including future joins, removals,
  deactivation, roles, lifecycle, billing limits and explicit exclusions. If
  unavailable, implement/review that capability in UOA first; do not emulate it
  with product-side membership rows or a Nessie poller.
- [ ] Prefer one real UOA team with an explicit UOA-owned membership policy.
  Its effective roster, `/org/me` teams/roles, directory, switch/token issuance,
  permission verdicts and revocation must all agree. A local UI label may
  describe a freshly returned policy; a persisted local flag cannot grant it.
- [ ] Assess UOA policy mutation, idempotency and expected-revision support.
  Define a stable operation key and exact outcome reconciliation before any
  create/update with uncertain response. Unknown outcome must recover the same
  operation, never create a second team.
- [ ] Run a read-only dry-run inventory scoped by external organisation:
  local team reference, external pair, UOA existence/policy/lifecycle, product
  content references/counts, projected versus genuine product grants, active
  session selections and refresh bindings. Include every flagged row and every
  unbound row inside a bound org. Report missing/duplicate/cross-org bindings as
  conflicts; never match by display name or infer membership from local rows.
- [ ] Classify already-correct real bindings, real teams requiring upstream
  policy change, and legacy missing bindings. Approve the exact mapping and
  policy before writes. Keep only stable references and migration progress in
  durable receipts, not copied roster/profile/hierarchy payloads.

### Phase 2 — API-backed readers, writers and recovery

- [ ] Replace bound-org local expansion in `organization-wide-teams.ts`,
  `team-principal.ts`, `uoa-session-context.ts`, `uoa-roles.ts`,
  `local-organization-membership.ts` and `users.ts` with UOA API-backed authority.
  Preserve genuine product project grants; remove derived team/anchor grants
  only after provenance is established. Do not delete all `ProjectMember` rows.
- [ ] Update `uoa-selected-team-admission.ts`, `request-admission.ts`, runtime
  `uoa-live-entitlements.ts`, directory/team views, switch/refresh, announcement
  audience/confirmation, voice and worker/disclosure consumers to use the same
  live exact UOA team verdict. An org-only verdict never reaches team content.
  A response failure is unavailable, not empty membership or a local fallback.
- [ ] Keep bounded request/in-memory authority reads with exact subject,
  org/team, epoch and transport binding; retire at request completion. Persist
  only stable UOA refs and product extensions. Retire any duplicate durable
  profile, hierarchy or membership authority through the existing broader plan.
- [ ] Define recovery for a revoked selected team while org membership remains.
  Ordinary data reads fail closed and clear derived display/disk reads; they
  cannot silently select another team. The existing signed-in account/hosted
  chooser must offer only live UOA-entitled destinations, or a fresh sign-in.
  Do not require a revoked team to authorize its own recovery.
- [ ] Inspect/extend the upstream recovery contract if org-only authentication
  is needed: current Nessie human session requires `team`, and inspected UOA
  subject assertion requires active team. A separate typed account/org-only
  recovery capability may list permitted destinations or restart hosted auth;
  it grants no selected-team product content and no local-password account.
  Test last-team removal, no eligible team, unavailable UOA and regrant explicitly.

### Phase 3 — resumable data and session cutover

- [ ] For valid real bindings, change policy only through UOA and verify the
  exact upstream team/org and effective membership before cutting over. For
  legacy missing bindings, create/recover exactly one UOA team via the approved
  operation receipt, then bind the existing local product reference in place.
  Reject collisions and cross-org moves; do not flatten organisations or copy
  content into a second local hierarchy.
- [ ] Keep product IDs/URLs and team boundaries stable where the mapping is
  1:1. Inventory projects, channel roots/system homes, channels/DMs, tasks,
  knowledge/files, board data, triggers/runs, shares and audit links. If an
  unavoidable ID change exists, specify every FK/link rewrite in one reviewed
  migration with before/after counts and boundary proofs. No orphaned content,
  synthetic duplicate environments or re-provisioned histories.
- [ ] Replace `AuthSession.organizationWideTeamId` as an authority override.
  A remembered destination may remain only a stable preference revalidated
  through UOA. Refresh must obtain an exact current target credential/verdict
  or return the recovery outcome; never retain another team's credential as a
  compatibility grant. Retire old claims/refresh bindings via versioned session
  cutover; do not revive revoked families or copy token contents into receipts.
- [ ] Use immutable, bounded, idempotent migration stages: discovered, upstream
  operation resolved, exact binding verified, product references settled,
  sessions fenced, derived membership removed, verified. Revalidate UOA and
  local revisions before each commit. Use locks/CAS for competing creation,
  refresh, role changes and removal. Partial failure leaves its committed stage
  retryable; never hand-edit or delete a stuck migration item to hide failure.
- [ ] Dry-run must report proposed operations and mismatches without mutations.
  Execution twice must make no extra teams/grants or content changes. Test
  process death before/after each upstream/local commit and unknown upstream
  response, then resume from the same operation receipt.

### Phase 4 — verification and deployment gate

- [ ] UOA tests prove all-org policy and its exact effective roster/claims,
  role changes, future joins, exclusions, removal/lifecycle and concurrent policy
  edits. Verify capability/seat rules rather than bulk-adding local roster data.
- [ ] Nessie tests use real PostgreSQL isolated fixtures plus the real HTTP
  admission boundary: selected target removed while source team+org remain,
  stale local flag/role/roster, disabled/missing/mismatched target, exact regrant,
  upstream 401/403/404 versus 503, account/org/team switch, late response and
  optimistic rollback. Check root metadata and system-agent home-DM paths as
  well as body disclosure; screenshot success cannot establish authority.
- [ ] Headless desktop/phone journeys cover team creation, all-org discovery
  through UOA, switch, refresh/reload, announcements, last-team revocation and
  reachable recovery. Existing content remains reachable only to its intended
  UOA audience. Verify all supported translations and navigation contracts.
- [ ] Update `team-model.md`, organisation administration, auth/session guides,
  focused gates and affected AGENTS signposts in the implementation change.
  Remove the obsolete local-authority rule, not merely add contradictory prose.
- [ ] Deploy UOA policy/recovery capability and publish/verify its contract
  first. Then deploy compatible Nessie readers and migration tooling, complete
  approved inventory/migration, fence old sessions, remove old writes/overrides,
  and run exact-revision acceptance. Green checks plus reviewed migration and
  recovery evidence gate the final PR/deployment; source availability alone
  does not prove deployed capability.
- [ ] Back up product data outside checkouts and prove restore separately.
  During failure, pause admission for unresolved targets and resume durable
  stages; retain entitled content, never delete it to get unstuck. Rollback may
  restore compatible product/schema code and stable mappings only when it
  cannot re-enable local membership authority or resurrect revoked sessions.
  After authority cutover, old bypass binaries/old session snapshots are not a
  safe rollback; use a forward fix or a fail-closed compatible release.

No migration phase above has run. This planning record does not authorize
production UOA writes, data migration or deployment. The bounded menu repair
uses existing authority and APIs and has its own source, runtime, rendered and
CI acceptance gates. Completing this broader migration is not a prerequisite for
that strict read-admission correction; its existing performance evidence remains
scoped to the revisions and behaviors actually verified.


## Enterprise migration source inventory (2026-10-17)

Source baseline: `8af394ec2d`. This is a read-only code inventory, not a
production-data inventory or permission to infer missing bindings. No production
profile, roster or credential content was fetched or written.

### Durable ownership and conflicts

| Data | UOA authority debt | Product data retained in place |
| --- | --- | --- |
| `User` | Bound email, display name, avatar URL/attachment, pronouns and password must be inapplicable; email uniqueness cannot decide UOA admission. | Stable local id, UOA subject, product preferences/status/presence and all author/history foreign keys. |
| `Organization` | Bound name; ownership/roles from `OrganizationMember`. | Stable local id/external org id and genuinely product settings. |
| Non-system bound `Team` | Name, local roster/roles, `organizationWide` audience expansion and copied org placement as authority. | Stable local id/external team id and product content/enablement bindings. System teams remain product-owned homes. |
| `OrganizationMember`, ordinary `TeamMember` | UOA membership/role projection. | None of these rows may substitute for fresh UOA membership. |
| `ProjectMember`, `ChannelMember` | Some sign-in/automatic rows were derived from UOA membership, but their provenance is not encoded. | Genuine project/channel access grants and product history must survive; no blanket deletion. |
| `ProductAccountLink` | Last-seen subject/epoch/org/team cannot authorize unattended work without captured assurance. | Stable product link references and product-specific connection state. |

A cutover inventory must block a UOA-bound local principal lacking a trusted
subject; conflicting product-link subjects; a subject bound to another local
principal; missing/cross-org external team pairs; non-system unbound teams inside
a bound organisation; and mixed local/UOA principal use. These require explicit
possession/binding reconciliation, never email matching, empty-row adoption,
automatic reparenting or history merges. Existing unique external-id constraints
do not establish upstream existence or current membership.

The data migration preserves stable principal/container ids and product FKs.
Readiness must distinguish already-proved bindings from blocked mappings before
removing labels or projected memberships. A repeated dry-run cannot write profile
or roster values into receipts; durable reports contain stable ids, reason codes,
counts and migration stages only.

### Writers and fallback owners

- Principal/profile: `team-principal.ts`, `uoa-profile-mirror.ts`,
  `uoa-refresh-coordinator.ts`; email adoption is removed in the assurance tranche.
- Org/team labels: `external-organization.ts`, `team-target.ts`,
  `integrations.ts`, `uoa-refresh-coordinator.ts`, `uoa-org-profile.ts`.
- Membership/role projection: `team-principal.ts`, `uoa-roles.ts`,
  `uoa-session-context.ts`, `organization-wide-teams.ts`, `users.ts` and
  `local-organization-membership.ts`.
- Durable directory fallback: `uoa-directory-cache.ts:deriveUoaTeamDirectoryFromTeams`
  reads local team/org labels and projected memberships after cache loss.
- Session shaping: `users.ts` session includes, `uoa-session-context.ts`,
  `team-context.ts`, `team-context-recovery.ts` and product-link integration.
- Audience/dispatch expansion: the earlier exact-team inventory above remains
  applicable, especially announcements, `live-team-people.ts` and runtime
  `uoa-live-entitlements.ts:localTeamIds`.

### Direct profile-selector candidates

The following production source files explicitly select `email`, `displayName`
or `avatarUrl`. Each needs classification as UOA human data, local-only data or
genuinely product-owned customer/contact data before the nullable cutover. This
scan is not proof that indirect whole-row/include readers are absent; those are
covered by the compiler and the membership/read-model inventory.

- `api/src/db/recategorize-apps-cli.ts`
- `api/src/mcp/tools/spreadsheet-access.ts`
- `api/src/routes/board-sources/connections.ts`
- `api/src/routes/browser-cloud-agent.ts`
- `api/src/routes/customer-comms-conversations.ts`
- `api/src/routes/customer-comms-endpoints.ts`
- `api/src/routes/knowledge-shares.ts`
- `api/src/routes/knowledge-spreadsheets-context.ts`
- `api/src/routes/mcp-agent-auth.ts`
- `api/src/routes/project-reads.ts`
- `api/src/routes/projects.ts`
- `api/src/routes/voice-call-record.ts`
- `api/src/routes/voice.ts`
- `api/src/services/accounts/account-sources.ts`
- `api/src/services/agent-cards.ts`
- `api/src/services/agent-funding-presentation.ts`
- `api/src/services/alerts.ts`
- `api/src/services/announcement-audience.ts`
- `api/src/services/calls.ts`
- `api/src/services/channel-directory.ts`
- `api/src/services/channel-dms.ts`
- `api/src/services/channels.ts`
- `api/src/services/comms/access.ts`
- `api/src/services/comms/contacts/detail.ts`
- `api/src/services/comms/contacts/read.ts`
- `api/src/services/comms/contacts/record-links.ts`
- `api/src/services/comms/conversation-list.ts`
- `api/src/services/comms/message-page.ts`
- `api/src/services/comms/newsletter/test-send.ts`
- `api/src/services/comms/overview.ts`
- `api/src/services/comms/website-chat-public/conversation.ts`
- `api/src/services/comms/website-chat/widget-record.ts`
- `api/src/services/executor-coding-session-tickets.ts`
- `api/src/services/local-usage.ts`
- `api/src/services/message-create.ts`
- `api/src/services/organization-person-names.ts`
- `api/src/services/people-roster.ts`
- `api/src/services/signed-in-accounts.ts`
- `api/src/services/thread-activity.ts`
- `api/src/services/uoa-profile-mirror.ts`
- `packages/executor-manage/src/executor-session-shares.ts`
- `packages/executor-manage/src/executor-sharing.ts`
- `packages/executor-manage/src/executor-standing-policy-views.ts`
- `packages/executor-manage/src/executor-viewer-access.ts`
- `packages/knowledge/src/spreadsheet/agent-reads.ts`
- `packages/knowledge/src/spreadsheet/agent-versions.ts`
- `packages/knowledge/src/spreadsheet/reads.ts`
- `packages/mcp-manage/src/apps/app-icon-resolve.ts`
- `packages/mcp-manage/src/apps/app-presenter.ts`
- `packages/mcp-manage/src/registry/registry-import.ts`
- `packages/runtime/src/user-alerts.ts`
- `packages/schemas/src/signed-in-accounts.ts`
- `packages/team-admin/src/agent-mailbox.ts`
- `packages/team-admin/src/agent-record.ts`
- `packages/team-admin/src/agent-reminders.ts`
- `packages/team-admin/src/agent-store/checks/identifiers.ts`
- `packages/team-admin/src/agent-store/publish/agent-facts.ts`
- `packages/team-admin/src/agent-store/review/queue.ts`
- `packages/team-admin/src/board-source-identity.ts`
- `packages/team-admin/src/board-source-structure.ts`
- `packages/team-admin/src/board-watchers.ts`
- `packages/team-admin/src/call-realtime.ts`
- `packages/team-admin/src/call-start.ts`
- `packages/team-admin/src/comms-web-intake.ts`
- `packages/team-admin/src/message-include.ts`
- `packages/team-admin/src/newsletter-audience.ts`
- `packages/team-admin/src/newsletter-report.ts`
- `packages/team-admin/src/newsletter-suppression.ts`
- `packages/team-admin/src/project-directory.ts`
- `packages/team-admin/src/project-task-assignment.ts`
- `packages/team-admin/src/project-task-records.ts`
- `packages/team-admin/src/standing-policy-trigger-edit.ts`
- `packages/team-admin/src/standing-policy-trigger.ts`
- `packages/team-admin/src/standing-policy-views.ts`
- `worker/src/control/attention-dispatch.ts`
- `worker/src/control/call-lifecycle.ts`
- `worker/src/control/call-ring-dispatch.ts`
- `worker/src/control/contact/marketing-confirmation.ts`
- `worker/src/control/contact/submission-record.ts`
- `worker/src/control/newsletter/consent-write.ts`
- `worker/src/control/newsletter/follow-up.ts`
- `worker/src/control/newsletter/signup-confirmation.ts`
- `worker/src/control/newsletter/subscriber-alerts.ts`
- `worker/src/control/push-dispatch.ts`
- `worker/src/control/spreadsheet-import.ts`
- `worker/src/control/ticket-work-events.ts`
- `worker/src/control/ticket-work-kickoff.ts`
- `worker/src/run/deepcrm-continuation.ts`
- `worker/src/run/deepcrm-toolset.ts`
- `worker/src/run/execute/email-conversation-context.ts`
- `worker/src/run/mention-alerts.ts`
- `worker/src/run/message-cards.ts`
- `worker/src/run/pa-tools/agent-email-context.ts`
- `worker/src/run/pa-tools/card-secrets.ts`
- `worker/src/run/pa-tools/clients-conversations.ts`
- `worker/src/run/pa-tools/conversation-search.ts`
- `worker/src/run/pa-tools/message-destination.ts`
- `worker/src/run/pa-tools/people.ts`


### Remaining verification

The source candidates above are not marked migrated. Production conflict counts,
API profile/tombstone coverage, preservation of genuine project/channel grants,
nullable schema checks and repeatable cutover execution remain gates. Customer
SSO activation stays blocked while any of them is unresolved.
