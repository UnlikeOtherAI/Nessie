# API architecture and authority audit — 2026-10-16

Audit-only review of the API architecture and identity/access boundaries. The
review rechecked current code against `AGENTS.md`, `docs/architecture.md`,
`docs/standards/team-model.md`,
`docs/standards/organization-administration.md`, and the routed disclosure,
agent ownership, connector, event, and route-boundary standards. The older API
review and UOA debt plan were used as leads only; findings below were traced in
the current tree.

Scope sampled: authentication/session admission; organisation, team and member
management; project, channel, message and run access; knowledge; connected
mail; MCP connectors; organisation administration; audit and realtime
publication; representative API tests. No code, tests, servers, builds or
database state were changed or run.

## Current vocabulary and ownership map

| Concern | Current owner and vocabulary | Observed boundary |
| --- | --- | --- |
| Session principal | `SessionTokenClaims` in `api/src/auth/session.ts:8-26`; `sub` is the local `User.id`, while `uoaIdentity` carries the stable UOA subject, org, team and epoch. | Session claims are verified by request admission; a session is an identity/context carrier, not the sole authorization decision. |
| Request actor | `AuthorizedActionContext` in `executor/packages/protocol/src/access-context.ts:91-121`; `actor` identifies the acting person or agent, `tenant` carries organization/project/team/channel context, and `actionContext` carries request and delegation provenance. | `createActorContextFromClaims` in `api/src/services/auth.ts:75-94` maps session claims into this shared context. `requireActorContext` and capability checks are in `api/src/lib/server-context.ts:190-260`. |
| Organization authorization | `request-admission.ts:99-135` obtains local membership state, then asks the UOA authorization boundary for fresh bound-org role/team-role data; owner/admin parity is `isAdminActor` plus `requireOrgAdmin`. | The live UOA role replaces claim/local role for bound organizations. A local `OrganizationMember` row is still an earlier admission gate; see Finding 1. |
| Selected team | `tenant.teamId` is the selected team; `selectedTeamIdOf` and composable Prisma predicates live in `packages/db/src/team-scope.ts:16-41, 98-120`. | The helper maps missing team to an impossible sentinel so missing scope returns no rows. Request body team IDs are target selectors and must be separately validated; they do not replace the selected-team boundary. |
| UOA references and local extensions | `User.uoaSub`, `Organization.externalOrgId`, `Team.externalTeamId` are stable references. Product-specific user state includes preferences (subject to UOA-owned field rules), notification/read state, local attachments for unbound installs, and Nessie-owned resource records. | The durable profile and membership projections described below exceed the allowed reference/extension boundary. |
| Data and transaction boundary | Domain services take explicit Prisma/config/client dependencies; route modules generally parse, call domain operations and map outcomes. Shared DB predicates own team filtering. | Transactional mutation plus audit is used in sampled service paths such as `message-edit.ts:133` and `announcement-confirmations.ts:215`; some operations deliberately use route-level audit helpers where external calls prevent one DB transaction. |
| Publication | `message-delivery.ts:115` owns the shared message event envelope; route and service call sites publish after message persistence. Realtime scopes are derived through shared channel-scope helpers. | The sampled message path publishes only after the transaction commits; the shared publisher reduces hand-built envelope drift. |
| Test seams | Route/service tests inject `RouteDeps`, Prisma fakes or test DB fixtures; cross-cutting auth and team rules have focused tests. | Existing examples include `auth-display-name.test.ts`, `access-check-authorization.test.ts`, `automatic-membership-team-target.test.ts`, `connected-mail-routes.test.ts`, and `agent-memories-routes.test.ts`. The current fixtures exercise behavior but do not establish the durable-schema invariant in Finding 1. |

Representative scoped reads follow the shared team boundary: projects pass
`organizationId` and selected team (`api/src/routes/projects.ts:200-210`), runs
pass organization and selected team into their service (`api/src/routes/runs.ts:81-82,
134-137`), knowledge carries organization scope into its route services
(`api/src/routes/knowledge-base.ts:97, 218, 260`), and connected mail uses
`selectedTeamIdOf(context.tenant)` (`api/src/routes/connected-mail.ts:114`).
Channel membership and message reads compose channel audience with team scope;
disclosure reads additionally follow `docs/standards/disclosure-boundaries.md`.
Mail account ownership, source ACL and exact selected-team gates are covered by
`api/test/connected-mail-routes.test.ts` and
`api/test/attachment-unlinked-access.test.ts`. MCP actor admission uses the
agent credential path in `api/src/lib/global-auth-hook.ts:138-165`; paired
credential and tool authorization remain separate from a human session.

## Finding 1 — UOA-owned profile and membership remain durable local data

**Priority: High architectural invariant; stale local membership can also cause
false denial.** This is a verified authority-boundary inconsistency, not a
claim that the sampled path permits privilege escalation. The live UOA role is
rechecked and replaces the local role, so this audit found no basis to claim a
stale local role grants an elevated role.

**Evidence and call path.** `api/prisma/schema.prisma:1334-1357` stores
`User.email`, `displayName`, `passwordHash`, and `avatarUrl` beside the stable
`uoaSub`. `api/src/services/uoa-profile-mirror.ts:3-20, 30-60` explicitly
describes and writes a durable profile mirror from verified provider claims.
`api/src/services/auth.ts:336-343, 388-398` then builds `/api/auth/me` from
the same local email/name/avatar fields. This is a database copy, not the
bounded process-memory read cache allowed by the UOA invariant.

The membership half is also live. On each human session request,
`api/src/services/request-admission.ts:99-124` loads
`OrganizationMember.role` and `deactivatedAt`, refuses a deactivated row, and
refuses an absent row in a bound organisation before the live UOA request at
lines 125-135. The role is then replaced by the live UOA result, but row
presence and deactivation still decide whether that check is reached.
`api/src/services/uoa-roles.ts:253-335, 338-360` reconciles durable
`TeamMember`, `ProjectMember`, and `OrganizationMember` projections on session
rotation. `docs/standards/team-model.md:800-824, 868-879` and
`docs/plans/2026-10-13-uoa-identity-authority-debt.md` already state that these
projections and profile fields are a migration gap, not the target architecture.

**Consequence.** Nessie durably holds UOA profile data and membership state.
The request gate can deny a person whose live UOA standing has been restored
while the local `deactivatedAt` projection is stale, or deny before consulting
UOA when a bound-org projection is absent. Rotation reconciliation narrows the
window but leaves a second durable source and makes correctness depend on
projection repair. Profile changes and revocations also require mirror refresh
and projection reconciliation to reach every reader. The local data may also
continue to be mistaken for authoritative by future consumers.

**Canonical pattern.** In a bound tenant, resolve profile, organisation/team
membership and hierarchy through the UOA API boundary. Map the stable UOA
subject/org/team references to local IDs only for a specific Nessie-owned
decision or extension. A bounded in-memory cache may reduce calls, scoped to
the relevant actor, tenant, credential epoch and freshness policy; it is never
an authority and must honor revocation. Unbound no-IdP installations retain
their local identity and membership model. Do not add or retain a durable
compatibility copy for UOA-owned fields.

**Benefit.** Removes the stale projection as an admission prerequisite and
removes durable UOA profile duplication, so UOA's live decision and data remain
authoritative through role changes, restoration, rename and revocation.

**Required remediation direction.** Plan an API-backed refactor and a data
migration as one sequenced change set: inventory all reads/writes of UOA-owned
profile, org/team names, roles and membership status; move bound-tenant reads
and writes to the API boundary; retain only stable references and genuinely
Nessie-owned extensions; migrate unbound local-account data into its
local-only representation; and remove UOA-owned durable values/projections with
schema constraints that prevent reintroduction. Do not add a compatibility
table, shadow membership, fallback to a local profile, or parallel authorization
path. Fail closed and retry when required live authority is unavailable.

## Current patterns and boundaries confirmed in the sample

- **Actor vocabulary is mostly centralized.** The common API and worker
  contract is `AuthorizedActionContext`, with `AccessContext` for actor/tenant/
  action provenance and optional approval or verification proof. Session
  claims are separate and are transformed at admission; queue jobs validate
  serialized actor contexts at process boundaries. No second generic request
  actor shape was needed for the sampled routes.
- **Selected-team isolation is centralized.** `team-scope.ts` supplies shared
  predicates for projects, channels, approvals, tasks, agents and knowledge
  spaces. Read paths reviewed use the selected tenant team, while specific
  cross-team administrative targeting goes through explicit target-team
  validation and UOA authorization (`team-model.md` and the team-target route
  tests). The sample did not establish a current cross-team read defect.
- **Resource access stays layered.** Organization access is not treated as
  permission to read every channel, message, run, document or mailbox. Channel
  audience, agent visibility, knowledge source access and mail source ACLs
  remain separate resource checks inside the selected team. This matches
  `organization-administration.md`, `disclosure-boundaries.md` and
  `agent-ownership.md`.
- **Mutation ownership has a shared direction.** DB-local audit records can be
  written through `writeAuditEntryInTransaction`; the reviewed message-edit
  and announcement-confirmation mutations pair domain writes and audit in the
  same transaction. External connector operations cannot be made atomic with
  local DB state, so their audit is an explicit second effect. This sample did
  not find evidence of a new audit/publication defect; it was not an exhaustive
  call-site inventory.
- **Message publication has a shared envelope owner.** `message-delivery.ts`
  centralizes `publishMessageNew`; the sampled voice-call and executor paths
  call it after persistence. The disclosure standard remains a separate
  obligation on any read that contributes content to an agent response.
- **Tests cross useful boundaries.** API tests include route-level auth,
  selected-team and source-ACL cases, with DB-backed cases for higher-risk
  persistence paths. This audit did not run tests and makes no claim that all
  listed suites pass at this revision.

## Acceptance checklist for the UOA authority migration

- [ ] Bound-org `/api/auth/me` reads profile values from UOA; a local profile
  mutation or stale mirror cannot affect the response.
- [ ] Bound-org admission does not require a local membership row or local
  deactivation flag before asking UOA; revoked or demoted standing fails
  closed from the exact live UOA response.
- [ ] A removed member regaining UOA membership can use the newly authorized
  session without a local projection repair step.
- [ ] Cache entries are in process memory only, bounded, actor/tenant/epoch
  scoped, freshness limited, invalidated on writes, and never used as a write
  authorization decision.
- [ ] No UOA-owned email, display name, avatar, organisation/team name, role or
  membership projection is copied into durable Nessie records or durable job
  payloads. Only stable UOA references and Nessie-owned extension data remain.
- [ ] Unbound local installations preserve their local sign-in, profile and
  membership behavior without adding a UOA-shaped fallback for bound tenants.
- [ ] Migration handles existing bound users and memberships, documents
  ambiguous/unlinked references, and can be safely resumed without preserving
  a second authority. Remove UOA-derived `ProjectMember` projections while
  retaining genuinely Nessie-owned project membership and grants.
- [ ] Team isolation, privacy, audits, notifications, message scopes and
  selected-team behavior remain covered after removing the projections.

## Future focused verification

After the remediation is implemented, add/run focused API tests for live
profile update and outage behavior; local deactivation conflicting with live
UOA standing; absent projection with valid standing; UOA removal and
reinstatement; cross-organisation and cross-team references; cache expiry,
epoch change and invalidation; and the no-IdP local path. Add migration checks
that prove no bound user or team membership retains UOA-owned durable fields,
while local-only rows remain valid. Run the applicable auth/organization/team
focused Turbo gates and the relevant selected-team, identity and member
management headless flows listed by `docs/testing/focused-gates.md` and
`docs/standards/team-model.md`. This audit did not run those checks because it
changed no product code.
