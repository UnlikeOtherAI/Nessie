# UOA identity retirement: remaining migration

Status: incomplete. The live-admission and selected-team fixes in the October
audit do not retire the existing durable UOA copies. These copies violate the
identity-authority standard even when described as non-authoritative mirrors.
Do not add another mirror, operator fallback, synthetic identity or parallel
local-password account to complete this work.

`packages/team-admin/src/uoa-profile-authority.ts` is an internal backend
typed adapter for the draft self and historical display contracts. It uses the
original asserted subject/team/epoch and exact original-org scope, validates
response subjects, and discards unsupported fields. It has no database writes,
durable cache or local display fallback. Current-self, signed-in account and
human avatar GET consumers use canonical authority; their 42 focused tests and
36-task API typecheck passed at source `9dd8a6a84`. Historical/background readers,
remaining writers, invalidation/provisioning acceptance and the data migration
remain required before the full retirement can finish.

## Required upstream contracts

The UOA API audit branch's `Docs/Auth/profile-authority.md`,
`API/src/routes/root/schema.profile.ts` and `schema.directory.ts` define the
following source contracts. Scoped upstream HTTP/PostgreSQL proof was provided
for the profile-consumer work; exhaustive writer/invalidation, provisioning and
combined release acceptance remain open. Source presence alone is insufficient.

`GET/PATCH /profile/me` uses the active domain pairing and exactly one current
person access token or original-subject assertion. PATCH currently supports
name and pronouns; email is read-only. Self and exact-org display image URLs
are authenticated byte endpoints; existing Nessie avatar BFF GET routes use
the current authorized assertion. A browser image URL cannot carry the
product secret. Avatar PUT/DELETE still require the exact original-self mutation
contract from the existing UOA API owner; GET has no domain-only fallback.

Background `GET /directory/v1/organisations/:orgId/subjects/:userId/standing`
requires a separate purpose-bound directory credential and exact-org
`MEMBERSHIP_READ` grant. Its active result carries the canonical credential
epoch, org role and team roles; inactive standing is explicit. `DISPLAY_READ`
is a separate grant for minimal display/avatar. A deployment cannot substitute
an operator's personal authority or reuse this credential for self mutations.
Credential issuance and canonical organization-owner grant provisioning must
be reachable and verified before background consumers can migrate.

- Self profile: product-paired, original-subject/epoch asserted read of name,
  email, avatar and pronouns, with a supported upstream mutation for editable
  fields. Email changes require UOA's verified-email workflow; an unverified
  local email write cannot stand in for it.
- Historical display: exact original-organization, current-caller admission,
  minimal author name/avatar or a removed-person tombstone. The reader must
  retain the historical record's original org provenance. An author's removed
  membership does not erase messages or transfer authorship to somebody else.
- Background standing: the original author/approver's stable subject, org,
  team and credential epoch, checked live. Legacy stored contexts without that
  proof cannot acquire it from the operator or the newest account link.
- Organization/team headers and paged active rosters: one UOA organization
  binds one tenant, and one UOA team binds one local product team reference.
  An organization-wide audience flag is product data; it does not authorize
  copying UOA names, roles or membership into a second hierarchy.

## Writer inventory

`api/src/services/team-principal.ts` creates email/name/avatar fields for SSO
principals and seeds membership rows. `uoa-profile-mirror.ts` updates profiles
at exchange and refresh. `uoa-roles.ts` persists org/team roles, and
`uoa-refresh-coordinator.ts`, `uoa-session-context.ts`, `team-context.ts` and
`team-target.ts` project those memberships during renewal and team entry.
`integrations.ts` maintains account and directory state.

Organization/team provisioning, rename and refresh paths in the API and
`packages/team-admin` retain UOA hierarchy labels. The directory memory cache
is allowed only while bounded and non-authoritative. The cold local-derived
directory fallback is removed; invitation-alert name/inviter payloads still
persist UOA-owned display fields. PA DM creation currently persists a recipient's
name in the channel label; an API-backed participant display must replace that
label before the corresponding stored copies are cleared.

## Reader inventory

Self/account presentation: auth, signed-in accounts, profile/avatar relays,
session renewal and team switcher/landing DTOs. The team-only directory added
for the audit preserves doorways but does not repair the older profile or
hierarchy writers.

Historical/person presentation: message read/create and cards, thread activity,
DM directory, calls, announcement audiences, agent cards, ticket assignees and
reviewers, board-source identities, store reviews, worker mention alerts,
message cards and Clients conversations. These require current-subject or
historical-display adapters rather than `User.displayName/email/avatarUrl`.

Authorization/background delivery: channel/project access, agent visibility,
notifications and recipient selectors, team administration, refresh/context
resolution, scheduled work and standing policies. Some request boundaries now
read live UOA authority; remaining consumers must stop requiring or trusting
OrganizationMember/TeamMember projections before those rows are deleted.
Project and channel ACLs are product data and need a separate decision from
IdP org/team membership.

Client persistence: read-query caches must not durably serialize UOA profile,
roster or hierarchy DTOs. Keep the UI's offline policy explicit and preserve
product records while invalidating identity-derived cached payloads.

## Ordered implementation and migration

1. Add the shared transient API adapters with bounded in-memory caching,
   definitive refusal versus retryable outage handling, exact-org provenance
   and batch historical reads. Keep local no-IdP identity paths explicit.
2. Convert self/account and historical DTO readers. Rename/deletion/removed
   author tests must prove an old local row cannot affect the displayed person.
   Preserve every profile/team-switcher doorway and existing product history.
3. Replace org/team authority readers and background admission. Test membership
   revocation, role downgrade, selected-team separation and upstream recovery
   with unchanged stale local rows. Missing original provenance fails closed
   without destroying the stuck work or its evidence.
4. Stop every bound profile, org/team role and hierarchy-label writer. Bound
   principals retain the stable local reference plus UOA subject and genuinely
   product-specific extension data. Do not retain placeholder email/name values
   to satisfy old schemas; make bound profile columns nullable and adapt DTOs.
5. Add a migration that clears bound email/name/avatar/pronouns, password and
   duplicate org/team memberships and labels after the adapters have replaced
   their consumers. Preserve stable identifiers, authored product records,
   original provenance and scoped encrypted OAuth relying-party credentials.
   Do not change an applied migration. Audit mixed-deployment compatibility
   before an irreversible contract phase.
6. Verify against populated old-schema data, live rename/revocation/outage
   fixtures, exact org/team 1:1 bindings, local-mode positive cases and the
   existing profile/team entry browser journeys. No identity remains in a
   durable fallback, invitation payload, DM label or client persistence cache.

Completion requires the data migration and reader/writer audit, not merely
successful live admission tests. The October audit's N03 remains open until
that proof exists.

The current-self DTO accepts a nullable canonical `displayName`: a UOA profile
without a name remains null, with neutral presentation at existing consumers.
An absent canonical name never selects a local mirrored name or an email-derived
identity. Local no-IdP profiles keep their existing nonempty name.

The current-self/account directory no longer derives a cold response from local
hierarchy or membership rows. Verified in-memory metadata or a signed live UOA
read supplies the switcher; definitive refusal invalidates the cache, and an
unavailable cold read remains retryable. Legacy hierarchy writers and other
readers still require retirement before the stored copies can be cleared.

The message-author DTO accepts a nullable canonical name and optional
`avatarAvailable`. A human row retains its stable author ID even when its
canonical display cannot be resolved; an explicit null must never become the
viewer's name or a stored roster label. `avatarAvailable: false` suppresses
stale image sources independently of whether a canonical name is present.
Absent author metadata remains distinct from an explicitly unresolved human.
Feed/reply/Threads-inbox historical readers share exact-original-org display
projection with original viewer proof. Shared message queries no longer join
User profile fields; committed UOA acknowledgements retain neutral author
references rather than introducing profile I/O into transaction outcomes.
Local no-IdP presentation remains local. This source's focused runtime/compiler
and Admin consumer verification remain required; the contract alone is not proof.

Agent-card waiting respondents, press resolvers and chat-answer labels now
reuse that original-thread display reader in source. The card query retains
only the resolver's stable ID; waiting/action eligibility remains based on its
unchanged respondent IDs. Missing canonical names use the existing neutral card
states without a mirrored-name or subject fallback. Its focused server gate
passed 28/28 cases with zero skips on 9c5aacd7a, including a real PostgreSQL
legacy-row fixture and existing card flows; API typecheck passed 36/36 tasks.
Scoped rendered-card verification subsequently passed across 14 desktop/phone
states on both existing message surfaces; see the agent-card section of
[Admin evidence](../testing/admin-audit-remediation.md). This controlled HTTP
proof is separate from server authority coverage. Other historical/person readers and all listed
writer/migration/background-authority dependencies remain open.

Machine-access presentation contracts accept nullable trigger-author names,
standing-policy author labels and ticket-session policy-author labels. An
unresolved name does not remove or replace the corresponding stable author ID
or change policy/action eligibility. The dependent reader cutover and Admin
neutral states are integrated; their subsequent focused verification is recorded
below. Background notices remain a separate open dependency.

The dependent machine-attribution source now resolves trigger author/ended-by,
executor policy list and ticket-session policy-author names through the shared
`team-admin/historical-people` reader. It preserves stable row/principal IDs,
original organization provenance and current original viewer proof; policy
eligibility, owner keys and ticket visibility remain separate product checks.
The shared message/card wrapper delegates to that same extracted resolver with
its original thread-provenance check retained. Refusal/outage/target-404 and
no-IdP behavior are unchanged by the extraction. Listing policy presentation
lives beside the other team-admin standing-policy views; mutation/lifecycle
authority stays in executor-manage. The focused combined gate passed 22/22
cases with zero skips on 6c4660553 (exact tree of reviewed parent 85032ef02),
including the changed shared message/card fixtures and real PostgreSQL machine
and historical policy/session checks. API typecheck passed all 36 tasks. The
separate Admin ledger records controlled HTTP/headless nullable-name states on
the existing Computers surfaces; these do not replace server authority proof.

The legacy trigger machine-access helper has no confirmed production renderer;
its server fixture is not UI reachability evidence. Existing Computers policy
and coding-session surfaces remain the intended consumers. Wider background
notices, profile/hierarchy writers and migration acceptance remain open.

The next DM/PA contract checkpoint adds transient minimal human participant
display to the existing channel record and permits nullable PA presence names
and mention labels. Stable channel, member, binding, agent and principal IDs
remain the identity; a missing name must not drop a PA participant or select
a stored DM label, directory name or raw subject. Existing local no-IdP
presentation stays explicit. The reader and Admin consumer source are integrated;
their focused server proof and separate Admin verification are recorded below.
Stored channel-label writers and their later migration remain open;
this contract does not clear historical rows or grant background authority.

The dependent reader source now shares one admitted list/single-channel
projection, resolving actual DM members and PA principal references under the
channel's original organization/current original viewer proof. Canonical-null
and target-404 people keep stable references; PA presences are not dropped.
Bound human/group-DM labels are current or neutral; generic mutation ACKs omit
the participant projection and use neutral labels without external profile I/O.
Local no-IdP and product-owned agent presentation remain explicit. The focused
gate passed 27 API and 2 schema cases with zero skips on aac330978, including
the real PostgreSQL fixture and actual list/group-key regression. API typecheck
passed 36/36 tasks on 363d99101 after a type-only Set<string> correction.
Admin consumer/cache-merge/rendered verification remains separately scoped;
stored-label writers/migration and wider N03 authority dependencies remain open.

The subsequent interactive ticket/source slice is staged at the existing
nullable `assigneeName`, `ownerName` and `connectionOwnerDisplayName` fields;
their stable IDs and actions are unchanged. `organizationPersonNames` uses
the shared historical reader with the current original viewer ID/proof and
no local-membership/active-roster filter. Admitted API/MCP task presenters
explicitly opt into ordinary human projection, keeping private-agent concealment;
the default worker mode stays unchanged. Source list/detail admission and managed
visibility/count projection precede canonical owner display. Committed API/MCP
acknowledgements use neutral bound names without external profile I/O and explicit
local no-IdP display. Existing alert/ticket-work callbacks forward their original
viewer ID through that same reader; no new authority or background grant is added.

The shared raw `projectTaskInclude` assignee/owner profile joins and
`board-source-structure` owner profile join remain inventoried violations for
their remaining worker/raw-mapper consumers. This interactive projection does
not claim those joins, writers, copies or migration retired. No separate reviewer
DTO was found in the bounded ticket seams. The combined focused gate passed
30 API and 3 team-admin cases with zero skips on 2a3295cff, whose Git tree equals
reviewed parent 8f80070d7; API typecheck passed 36/36 tasks. The same Admin owner
records the separate picker/null/cache/rendered-flow checks in its evidence
ledger. Neither that UI proof nor this server pass accepts the remaining raw
joins, background/writer paths, duplicate stores or migration.

The next calls contract checkpoint makes caller, participant and invitee names
nullable in the existing API/client-core call DTO. The incoming-event caller
name type is nullable solely because existing presentation reconstructs that
event shape from the admitted call DTO. Call/channel/person IDs, revision,
status, times, room/provider and actions are unchanged. No new avatar field is
added. The event publisher and persisted realtime/push profile copies remain
untouched and unaccepted background-writer work. The admitted GET projection and
dependent Admin source are integrated; their focused server proof and separate
Admin verification follow below. No new authority or stored identity is added.

The dependent call source separates pure call facts from person presentation.
API call queries no longer join stored User profiles. The existing admitted GET
projects all caller/participant/invite references with original channel-org and
current original viewer proof; null/former/404 people keep stable IDs. Bound
human/group DM captions are structurally neutral. Authenticated ACKs resolve
local no-IdP display or neutral bound references only after commit and without
UOA profile calls; optional display failure preserves the accepted call facts.
The signed invite-action path, call-start shared producer, realtime publisher,
push payloads and their stored profile copies are unchanged and remain outside
this interactive acceptance. The focused gate passed 11 API and 1 schema case
with zero skips on 269da1aa9, whose Git tree equals reviewed parent d5ea98ea5,
including real PostgreSQL admitted GET/cancel in UOA and no-IdP modes. API
typecheck passed 36/36 tasks. Admin incoming attempt/scope/revision/ring/null-state
and rendered checks remain separately scoped in its evidence ledger. This does
not retire shared producers, realtime/push copies or background authority.

Cross-org Agent Store moderation attribution is product-approved: authorized
staff must see publisher and organization names in queue/detail/nested preview.
The prior product-decision hold is resolved. Read-only UOA contract/source
inspection found exact-org person/directory display and separate operator Admin
authority, but no matching product moderation purpose, reviewer entitlement or
minimal organization display operation in those contracts. The bounded
[moderation-display proposal](2026-10-15-agent-store-moderation-display-contract.md)
records the smallest missing contract and dependent Nessie plan. It is explicitly
unimplemented; no UOA write/validation, Nessie adapter, nullable-schema cutover,
Admin work, copied-name fallback or storage neutralization is authorized by
source presence. Review IDs/history/actions and genuine local no-IdP behavior
remain required; publisher/org mirror reads remain open until real authority
and the consuming integration are accepted. Blocked UOA execution stays blocked.

Clients conversation list/detail assignee presentation now shares
`api/src/services/comms/assignee-display.ts` after existing selected-team and
all-stream conversation admission. The reader uses the original human actor's
subject/org/team/epoch through `organizationPersonNames`; it selects stable
assignee references rather than local profile names or active membership joins.
The existing `CommsConversationSummary.assignedUserLabel` contract is nullable.
Canonical null and unresolved targets retain `assignedUserId`, rows, history,
ordering and actions. Refused viewer authority is explicit 403; dependency
outage is retryable 503. Genuine no-IdP people retain locally owned names.

The bounded assignee regressions in `api/test/comms-assignee-display.test.ts`
are authored but not executed: this source-only slice has no compiler/server
allocation. Existing Admin queue/picker consumers still need their own null-state
and rendered verification before delivery; a null label must not be treated as
an unassigned conversation or replaced from an older cached label. Assignment
eligibility/roster reads, Clients message authors, latest-message snapshots,
announcement audiences and background producers are outside this cutover and
remain open. No UOA action, stored-copy cleanup or schema migration is included.

The focused producer regression in
`api/test/comms-assignee-display-postgres.test.ts` registers the actual Clients
list/detail routes and shared API error handler over an exclusive PostgreSQL
fixture. Only the historical-display transport is stubbed: canonical null must
retain the assigned ID, row, revision, topic and manager action; provider refusal
and outage must produce sanitized 403/503 envelopes. A second read after failure
proves no assignment was lost; the same fixture then verifies genuine local
no-IdP names without another external read. Failed fixtures retain all allocated
IDs/rows; successful fixtures clean up and every run disconnects.

Run only `pnpm exec turbo run test:comms-assignee-display --filter=@nessie/api
--concurrency=1` with the exclusive migrated `DATABASE_URL`, `TZ=UTC` and the
hosted CI test encryption ring exported. This named gate includes the seven
helper cases and one producer case, uses normal `^build` prerequisites, and
disables test-result caching. It does not select ordinary package suites or UI.
The gate is authored and unexecuted pending resource allocation; neither source
inspection nor an absent-database skip is accepted as PostgreSQL evidence.

Subsequent allocated verification on frozen `428383ab3` (tree identical to
parent `27e013883`) passed the named gate 8/8 with zero skips, including the
registered list/detail PostgreSQL producer. Turbo reported 36/36 tasks, 35
cached, 13.167 seconds. The serial API production-source typecheck passed 36/36
tasks, 35 cached, 41.092 seconds; test files are outside its `src` include and
are not claimed typechecked. Raw logs and exact scope are recorded in
[the evidence ledger](../testing/identity-boundaries-evidence-20261014.md#clients-historical-assignee-get-verification--2026-10-15).
The slot was explicitly released with no owned compiler/test/server children;
the exclusive database and SSH helper remain. No other suites or UOA actions
were run. Broader N03 dependencies above remain open.

## Clients human message authors — source prerequisite

`CommsMessage.authorLabel` was already nullable, with independent stable
`authorUserId`; contract comments and the Inbox specification now explicitly
forbid a copied snapshot fallback for a human. The shared
`serializeCommsMessageRows` reader receives the original current human actor
from admitted conversation detail, cursor history and sender feeds. Before
profile I/O it checks each retained source conversation's original organization
and rejects mixed/missing provenance. Person references are deduplicated through
the accepted exact-org historical reader. Canonical null/target-404 keeps the
message ID, human reference, body, timestamp, order, cursor and delivery facts;
refusal/outage remains explicit sanitized 403/503. Genuine no-IdP names remain
local. Customer/provider labels and product-agent names keep their own authority.
No mutation acknowledgement or transaction gains external profile I/O.

The actual latest-message producer, `services/comms/message-preview.ts`, and
`CommsLatestMessageSchema` contain kind/content/time/attachment only: no author
identity field, local person join or human-name snapshot exists there. This
tranche adds no preview author field or UI. Other stored message-label writers
and background publishers remain open; no copies are cleared.

Actual doorways are GET `/api/comms/conversations/:id`, `/:id/messages` and
`/:id/sender`. Admin's existing `CommsMessageGroup` unknown-author presentation
and `timeline-groups.ts` stable-human-ID grouping are the dependent review
surfaces; parent owns their release and rendered verification. No separate
Admin instruction or new UI is included in this source prerequisite.

Five helper regressions plus an actual PostgreSQL producer regression are
authored in `comms-message-display*.test.ts`. The producer registers all three
GET routes/shared error handler, retains 201 messages over cursor boundaries,
checks deduplication/canonical null/refusal/outage/recovery/local authority and
leaves stored snapshots unchanged. Failed fixtures retain their allocated IDs
and rows; only a fully successful fixture cleans up, with unconditional client
disconnect. Run `pnpm exec turbo run test:comms-message-display
--filter=@nessie/api --concurrency=1` with an exclusive migrated `DATABASE_URL`,
`TZ=UTC` and the CI test encryption ring exported; normal `^build` prerequisites
and disabled test caching apply. This gate and production source typecheck are
**unexecuted**: no compiler/test/server allocation exists for this tranche.

Subsequent allocation on frozen `b2ecbb58f` (exact tree of reviewed parent
`7228ba4c5`) passed all six message-display tests with zero skips, including
the actual 201-message PostgreSQL detail/history/sender regression. Turbo
reported 36/36 successful tasks, four cached, 4m46.507s. The serial production
API typecheck passed 36/36 tasks, four cached, 5m33.141s; it does not typecheck
test files. Exact logs/hashes, source and scope are in
[the evidence ledger](../testing/identity-boundaries-evidence-20261014.md#clients-human-message-author-get-verification--2026-10-15).
The sole slot was explicitly released after an ownership-scoped child-process
check; no server, previous suite or UOA action was started. Admin consumer
verification remains separate, and wider identity retirement remains incomplete.

## Announcement confirmation nullable display — source prerequisite

Bound `listAnnouncementRecipients` already reads names live through the accepted
original-viewer org/team roster; it does not select bound `User.displayName` or
persist returned labels. Org/team roster parsers leave an absent/null name
absent, with no invented `Member` label. `getConfirmationStatus` now normalizes
that absent canonical display to null instead of fabricating an English name.
Its explicit `AnnouncementConfirmationPerson` DTO has `displayName: string | null`
and retains the stable subject/local-user `id`, seen/acknowledged timestamps and
all reminder facts. No extra historical/profile request or grant is introduced.

Existing selected-team/thread and author/admin admission, current eligible roster
intersected with frozen receipts, optional local alert references, audience
eligibility and receipt/reminder actions are unchanged. Genuine local no-IdP
recipient names retain their own local authority. The existing **View
confirmations** doorway in `AnnouncementConfirmationControl` is the single
consumer of GET `/api/messages/:messageId/confirmation-status`; its inline
`Person.displayName: string` must become nullable with existing localized neutral
presentation under the parent's coordinated Admin change. No Admin files or
instructions were changed in this prerequisite.

Three focused tests are authored in
`api/test/announcement-confirmation-display.test.ts`: the actual roster parser
missing/null case, bound status producer with injected accepted live audience
and retained nonmaterialized subject keys, and the genuine local status plus
recipient producer using a scoped Prisma fake. They exercise the existing
producer and receipt intersection, not a real UOA network or PostgreSQL session;
no database coverage is claimed. They do not replace current-human admission
with another actor or introduce profile I/O into mutations/transactions.
Run only `pnpm exec turbo run test:announcement-confirmation-display
--filter=@nessie/api --concurrency=1` with normal `^build`, exported
`DATABASE_URL`, `TZ=UTC` and CI test ring. The gate and production-source
typecheck are authored but **unexecuted**, with no compiler/test/server
allocation. Parent review/integration and consumer verification remain pending.

Subsequent parent review accepted the nullable-only prerequisite, followed by an
allocated run on frozen `68dd914c3` (exact reviewed parent `9698b4fef` tree).
The three parser/producer cases passed with zero skips; Turbo reported 36/36
successful tasks, 35 cached, 5.168s. Serial API production-source typecheck passed
36/36 tasks, 35 cached, 45.726s. Tests use scoped fakes: no PostgreSQL or live UOA
proof is claimed, and API typecheck excludes test files. Exact scope, raw log
hashes and release evidence are in
[the ledger](../testing/identity-boundaries-evidence-20261014.md#announcement-confirmation-display-verification--2026-10-15).
The compiler slot was explicitly released with no owned descendants. Consumer
rendered verification remains separately owned; no broader announcement suite,
prior Clients gate, server or UOA action was started.

## Invitation alert metadata — bounded dependency report

Source-only inspection after the announcement work found a separate durable
profile/hierarchy bypass. `syncTeamInviteAlerts` in `team-invite-alerts.ts`
serializes `teamName`, optional `orgName` and optional `invitedBy` alongside
`inviteId`, the inviting UOA `organizationId`/`teamId` and optional expiry into
`UserAlert.metadata`. Login/session directory refresh and integration refresh
call this writer. These rows deliberately have null `actorUserId` and
`actorAgentId`, so ordinary alert-actor canonicalization cannot replace the
metadata labels. The old self-reconciling-copy exception in that writer's
comment is not a new identity-authority exemption; these copies remain open.

The row's own organization is the recipient's current local bell organization,
not the inviting organization: cross-org invitations must remain reachable before
membership in their target. GET `/api/alerts` admits the current recipient in
their current org/selected team, then `listUserAlerts` maps `alertMetadata`
through `TeamInvitationAlertMetadataSchema` directly. It does not re-read
invitation display. That schema requires a nonempty `teamName` and exposes
optional `orgName`/`invitedBy`; stable inviter subject is not retained or present
in `UoaPendingTeamInvite`. Existing `organizationPersonNames` for actor IDs uses
the recipient's own org authority and cannot supply a cross-org inviter/org/team
display or infer an inviter by name/email.

`AlertRow` renders these labels through `teamInvitationLabel` and the localized
invited-by/invited-to captions; the shared row appears in `AlertsBell` and
`AlertsPage` (`/alerts`). The same metadata carries stable invite/org/team IDs
into the existing Accept action. Losing metadata on a name-parse failure would
also remove that action. No new surface is needed. Preserve the alert ID,
recipient ownership, event key, timestamps/read state, paging and invitation
target IDs independently of presentation. Genuine local no-IdP behavior must
not be replaced by a bound-identity fallback.

An existing recipient-purpose read does exist: `/org/me` returns
`org.pending_invites`. `uoa-directory-refresh.ts` uses the original session
subject, own org/team and epoch in its short-lived signed assertion;
`parseUoaTeamDirectoryPayload` parses invite/org/team IDs and current labels
without requiring target-org membership. This is the available seam for current
pending-invite display, not the historical exact-target-org person reader and
not a new grant. Its existing refresh also reconciles/writes durable alerts;
an interactive display cutover must not simply call that writer as its reader.

There are concrete limits to resolve before a cutover: the current adapter
requires `teamName` to parse an invite, has no canonical nullable label/result
contract, no stable inviter subject, and no historical individual-invitation
display operation in the checked source. Missing/non-array or wholly malformed
pending lists mean unknown, not empty; a mixed valid/invalid list currently
keeps parsed entries and is not proof that every retained alert was resolved.
Definitive session refusal, retryable outage, unresolved/nonpending invitation
and verified empty pending list must remain distinct. Do not silently filter
alert rows, expose copied names, substitute target-org/operator credentials or
erase payloads to bridge those states. Existing acceptance still uses UOA's
invite operation and stable target IDs; this report authorizes no action or
acceptance change. Parent review must choose a bounded recipient-read adapter
and nullable metadata contract with explicit unresolved semantics before source
or consumer work. No UOA contract, grant or historical authority is invented.

This report adds documentation only: no runtime/compiler/test/server request,
upstream execution, writer refactor, payload neutralization, UI or schema change
was performed. Source availability is not new upstream acceptance evidence.

## Invitation alert read projection — source prerequisite

The nullable metadata checkpoint retains invite/org/team/expiry action references
independently of `teamName`, `orgName` and `invitedBy`. Bounded read-only inspection
of existing UOA source `eda87af37bdc30f76f7fdb93e767a593da478de6` confirmed the
published `/org/me` recipient contract: exactly one original person credential,
live active subject/epoch/domain validation and a complete unpaginated
`pending_invites` list built from that authenticated caller. The handler's own
org context and `ok: true` envelope are explicit; it echoes no subject. Recipient
authority therefore comes from authenticated `/me` semantics and the original
signed proof, not a new payload claim, target-org membership or operator grant.
No UOA write, runtime validation or new contract is involved.

The admitted GET `/api/alerts` now projects bound invitation display through
`invitation-alert-display.ts` after the existing recipient/org/selected-team page
query. It verifies the current human's stable subject against original session
org/team/epoch and makes one bounded, pinned `requestUoaOrganization('/org/me')`
read per page containing invitations. It has no cache, writer, reconciliation,
membership mutation or external I/O in a transaction. A page without invitations
does no new identity I/O. Genuine unbound/no-IdP recipients keep local display;
a bound principal or proof cannot use that path as a fallback.

The reader validates `ok`, the exact original own-org context and every pending
entry before projecting anything. Missing/nonarray/partially malformed lists,
duplicate invite IDs, conflicting invite/org/team provenance or more than 10,000
entries produce sanitized retryable 503; the size bound refuses rather than
truncates. HTTP 401/403 maps to explicit 403; outage or other unusable responses
map to 503. Exact target IDs match a retained alert; canonical nullable current
labels replace stored names. A valid complete list without that invitation keeps
the same alert and metadata/action references with null labels. No row is silently
removed and no copied name is returned on refusal/outage/unresolved display.
Alerts GET successes and errors are private/no-store.

Metadata decoding preserves valid stable action references even if old stored
labels are absent or malformed, instead of dropping the whole metadata/Accept
doorway. Malformed stable references on a bound invitation page fail explicitly.
Paging totals/cursors, read state, creation time, Accept and mark-read operations
are unchanged. The producer still stores old label fields and its existing
reconciliation/deletion behavior is not changed; writer retirement, comment
correction and eventual storage neutralization remain separately open.

Eight focused tests in `api/test/invitation-alert-display.test.ts` are authored
for signed original-recipient transport, deduplicated page read, nullable/current/
empty-list display, incomplete/partial/duplicate/conflicting payloads, missing or
substituted proof, sanitized refusal/outage, genuine local mode and the actual
registered GET pipeline. The route case checks retained IDs/action metadata and
page total, private/no-store errors, refusal/outage/partial response and recovery.
Fixtures use scoped Prisma fakes and a pinned fake HTTP transport; no PostgreSQL
or live UOA evidence is claimed. Run only `pnpm exec turbo run
test:invitation-alert-display --filter=@nessie/api --concurrency=1` with normal
`^build`, exported `DATABASE_URL`, `TZ=UTC` and CI ring. Tests and production-source
typecheck are **unexecuted**, pending allocation. Parent owns consumer release to
the existing shared `AlertRow`/`teamInvitationLabel` in bell and `/alerts`; no Admin
edits, new UI, background work or runtime jobs are included here.

Subsequent reviewed allocation on frozen `359316f54` (exact tree of parent
`f817f2ffb`) passed the eight invitation-display cases with zero skips. Turbo
reported 36/36 successful tasks, four cached, 4m26.965s. Serial API production
typecheck passed 36/36 tasks, four cached, 5m0.908s. This is scoped-fake and
pinned-fake-HTTP proof, not PostgreSQL/live UOA or test-file static typing.
Exact source, scope, logs/hashes and ownership-scoped release evidence are in
[the ledger](../testing/identity-boundaries-evidence-20261014.md#invitation-alert-read-projection-verification--2026-10-15).
The sole compiler slot was released with no owned descendants; DB606/SSH55456
remain. Consumer verification and writer/storage retirement remain separate;
no prior suite, server, reconciliation or UOA action was run.

## Shared call-start result minimization — source checkpoint

Bounded consumer inspection found only REST `routes/calls.ts` and the PA
`worker/src/run/pa-tools/calls.ts` consuming `startCallForUser` in production.
REST passes its result through pure `mapCallRecord` plus the existing optional
post-commit local/neutral display projection. PA reads call ID, meeting URI,
provider and status. Neither uses `startedBy.displayName` or nested invitee/
participant user profiles. The shared transactional create now includes scalar
`invites` and `participants` only, retaining the existing channel-label read.
No order, scalar field, membership guard, provider/room/state/ID, queued timeout
or invite-ring behavior changes. Genuine local no-IdP display remains in the
existing committed presentation path.

One focused regression in `packages/team-admin/test/call-start-facts.test.ts`
exercises the actual provider/start/transaction/queue producer with a scoped
Prisma fake. It rejects any joined starter or nested invitee/participant profile,
retains scalar invitation order and verifies live transaction membership checks,
provider/state/time/room/revision and timeout/ring job payloads. It creates no
database fixture and makes no network/provider/UOA call. Run only
`pnpm exec turbo run test:call-start-facts --filter=@nessie/team-admin
--concurrency=1` with normal `^build`, exported `DATABASE_URL`, `TZ=UTC` and CI
ring. Relevant production-source typecheck must cover the shared package and
its REST/worker consumers; API-filtered Turbo typecheck includes that dependency
closure. Subsequent allocated checks passed on frozen `651d47d43` (exact reviewed
parent `8c4eed5af` tree): 1/1 focused case with zero skips, Turbo 17/17 tasks,
16 cached, 10.424s; API production typecheck 36/36 tasks, 31 cached, 1m35.398s.
The shared package, worker and API compiler tasks actually executed. Test files
are outside production typecheck. This is scoped-fake proof, not PostgreSQL or
live provider/UOA verification. No prior call gate, browser or server ran; the
compiler slot was released with an empty owned process inventory. Exact scope
and external logs/hashes are in
[the ledger](../testing/identity-boundaries-evidence-20261014.md#shared-call-start-result-minimization-verification--2026-10-15).

This removes unused query data, not background identity authority. Realtime
publisher and call-ring-dispatch copied caller/channel presentation, shared
start membership decisions, other background readers/writers and stored-copy
retirement remain explicitly open. No native/UI, persisted record, migration,
neutralization, new grant, fallback or UOA action is included.
