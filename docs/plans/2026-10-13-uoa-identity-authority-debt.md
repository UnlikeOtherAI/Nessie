# UOA identity authority migration

Final closeout on 2026-10-17 records root's reported integration
`e8ed0343fbb7c2f03b15477e638646a4743b31d4` and browser code
`423514a78d57d24fd0809c6b33772eebfebb1742`. Root was not merged for this
documentation update. Work stopped at the human's instruction; each proof
retains its actual revision, and later source changes are not acceptance.
Identity and attribution source is integrated; A01 and release remain held for
remaining owner, responder, read-model and combined CI acceptance.
Migration `20261016150000` is accepted
at SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad`: pristine full-history
upgrade passed 2/2 with 0 skips on the authority owner's source and again in
root's independent run; root also applied the complete 625-migration history
with normal `prisma migrate deploy`, with 0 skips. Production has not been
migrated and no production cleanup has run. The earlier hidden-system-team
rejection is superseded by this candidate and proof. The bound-executor proof
passed; final API/worker reader and combined CI acceptance remains open.
Bound identity continues to use stable UOA references and live API-backed
authority, never durable profile, membership, role or hierarchy copies.

## Final closeout boundary

- Root 5e passed ordinary worker 2553/2553 and normal worker typecheck 33/33.
  Domains 9e77 passed landing 13, selected admission 114 and AgentStore 6;
  15205 passed system teams 3 and Fedora POSIX 17. Transport 373a passed
  worker identity 33, API identity 26 and Meta 20. These tests had zero skips
  or cancellations; exact normal-task counts, logs and hashes are in the
  [closeout register](../reviews/2026-10-16-api-architecture-review.md#final-closeout-evidence-and-holds).
- WebsiteChat's full admin desktop/390px flow passed at cfd with 35 captures
  and inspected desktop/mobile views; admin 2738, schemas 671 and widget 35 passed at f455.
  The API private-resource gate passed 134/134 and WebsiteChat public 30/30
  at cfd, with zero skips/cancellations. Admin HTTP remained red at 16/19.
  Later receipt and public-responder corrections have no new HTTP acceptance.
- Browser 423's already-running normal API build finished 37/37 and its
  retained database reached 629 through normal deploy. The combined typecheck
  has no terminal pass at closeout; subsequent gates were not started anew.
  Support publication transport forwarding and current nullable hierarchy/
  responder HTTP proof remain open. SMS NumberSetup type and reported EOF
  issues were left untouched.
- Authority 476 finished 78/79 normal tasks with API build/typecheck and
  SMS 3/3 green, but two pairing fixture failures. The c275 fixture correction
  was not rerun. Changed memory/DeepWater/core fixtures and their semantic
  probe remain unverified. Transport's broader 9d context gate remains red.
- Root CI 5e remains red: API 3645 passed/110 failed/9 skipped; worker DB1
  457 passed/12 failed/0 skipped; DB2 455 passed/31 failed/1 skipped.
  A01, remaining A05 caller acceptance, combined CI and release remain held.
  No final PR or production migration has been performed.

**Local verification incident:** an earlier PowerShell URI interpolation
selected an existing local test database literally named `=public`. Only the
three existing WebsiteChat 14xx migrations were applied there (625 to 628).
No production database was affected, and the local database was preserved
without reversal, reset or deletion. No named incident artifact exists.
Authority's independently guarded normal 629 deploy belongs only to
`nessie_api_authority_pairing_83abb_20261017`; it is separate from the browser
database's 629 deploy and does not validate the accidental target. SQL97 and
the protected compatibility floor/non-rolling holder stop proof are unchanged.

The foundation changes `User.email` and `User.displayName` to nullable local-only
fields, removes UOA profile writes and the profile mirror service, and resolves
`/api/auth/me` profile data through the bounded UOA identity directory. Its
immutable migration clears UOA profile values and local credentials from bound
principals. UOA subject, organisation and team identifiers remain stable
references. An unresolved UOA profile is nullable in the response; it never
falls back to a previous local copy.

The foundation also adds `OrganizationPrincipal`, a stable product attribution
anchor containing only the local principal reference and (for bound tenants)
the UOA subject. It carries no membership, role, profile or activation data.
The expand migration backfills it from current membership rows, refuses bound
rows without a stable subject, and keeps it populated through the rolling-deploy
compatibility trigger. Bound tenant and principal subjects are immutable and
must match; a tenant with local principals cannot be silently bound to UOA.
UOA sign-in materializes a separate tenant by stable external organization id.
An existing local tenant with local organization/team memberships or unmapped
teams cannot be rebound in place; this cutover supports binding only a tenant
with no existing teams or membership rows. A populated local-to-UOA conversion
needs a separate explicit mapping flow and is refused here. Empty tenants may
bind while preserving independent Nessie project grants. Matching local email
addresses are not identity proof.

Product-owned foreign keys now target that anchor, preserving owner and actor
attribution when UOA membership changes. The cutover covers agents, model
subscriptions, scoped settings, cloud browser connections, browser cookie
imports, agent browser principals and logins, mailbox connections, and local
inference custodians. These relations preserve attribution only and do not
grant access. The historical browser personal-access-grant table was dropped
before this cutover and is not in the current FK inventory.

Bound organization, team, and team-anchor project names are nullable and contain
no copied or generated fallback label. The hierarchy-name migration clears
previous UOA names while preserving unbound names and genuinely Nessie-owned
project names. Login, token refresh, and rename return UOA's live names or keep
them in the bounded in-memory directory cache; a cold cache never reconstructs
the provider directory from local membership rows. The same migration is
registered as deploy-incompatible because old API replicas require and rewrite
copied labels during the migration window. Bound consumers must return an
explicit unavailable result when no live or fresh cached UOA label exists.
Database checks prevent bound organization/team labels from being written
again; triggers also prevent a bound team's anchor project from reacquiring a
copied label while preserving names on genuine Nessie projects.

The anchor-project cleanup follows the historical materialization contract:
`team-target.ts` created a new project and then a team that referenced that
project, while `createTeamEnvironmentInTransaction` created the project first,
bound its `team_id` back to the newly created team, and was also used by the
UOA organization-wide-team path. No production path was found that binds an
existing user-created project to a UOA team. The migration refuses a bound
team whose referenced project is owned by a different team or is shared by
multiple bound teams; it changes no labels before this preflight succeeds.
The full baseline upgrade test exercises a named product project in the same
bound team as the separate anchor, plus a contradictory cross-team anchor that
must roll the migration back before labels or nullability change.

The API selected-team admission no longer treats `Team.organizationWide` as a
bound membership grant. A bound team requires its exact verified
`externalTeamId` in the current UOA roster, even when the Nessie sharing flag
is set; a missing binding fails closed. UOA has no matching org-wide field.
Operators must preflight each legacy bound org-wide team against a current
UOA directory, confirm a unique one-to-one team id, then manage its members in
UOA. No bulk UOA membership mutation or local identity guess is part of this
cutover.

The API/browser slice also removes durable invitation label snapshots.
Migration `20261016130000_uoa_invitation_attention_references` scrubs existing
`UserAlert` metadata to stable invite/org/team references and prevents those
alerts from regaining UOA labels, inviter identity or expiry. Browser read
snapshots are disabled for UOA sessions; the v1 cache key is retired, and the
remaining local read cache excludes profile and hierarchy-label DTOs. The local
cache grants persistence only to the canonical `local-bootstrap` provenance
pair and retires prior scoped v1/v2 snapshots when authority or team scope
changes. Its focused Admin suite passed 64/64 with 0 skips at
`017a96889af287b0da91db1838fa96a2267eb72a`; the changed-source headless
read-cache journey passed desktop and phone at
`7f5dfb7bc9981480186fbed9a68240b887ddee07`.

The API reader cutover now has an explicit proof inventory. `/api/auth/me` and
the user directory resolve bound profiles from UOA; project member grants use
the exact live team roster, and `/api/teams` uses fresh admitted external team
ids plus live labels. Ticket and alert person names enumerate stable
`OrganizationPrincipal` references before joining them to the live org
directory, while channel member changes use the channel's owning team roster.
Channel-management summaries map roles from UOA external team ids; they do not
consult bound `TeamMember` rows. These API behaviours are covered by
`test:identity-readers-delivery`, including `ticket-person-names.test.ts`,
`channel-member-authority.test.ts`, and the mismatched local/external team-id
case in `channel-last-message.test.ts`. The source is integrated, but final
reader and writer acceptance remains pending on the migrated integration
database; the API identity-reader audit and post-1500 gates remain open.

The bound-executor acceptance is complete: the isolated provider fixture passed
185/185 assertions with 0 skips at
`a164903f0f81ffcfe85955bb6264da27e83be29a`. It exercises the canonical provider
parser and I/O seam, distinct local and external identifiers, no copied
memberships, Team A allow, Team B deny, revocation and outage. It does not close
the remaining API, worker, call or browser reader/writer gates.

| Reader/writer family | Current owner | Behavioural proof | Remaining limitation |
| --- | --- | --- | --- |
| Current profile and `/api/users` | API auth and user-directory routes; `@nessie/team-admin` live roster | `uoa-identity-users-route.test.ts`, `test:identity-readers-delivery` | A live UOA subject without an existing principal has no product user id and is omitted. |
| Team and project membership/admission | Request admission and project reads/writes; `@nessie/team-admin` exact-team authority | `uoa-session-context.test.ts`, `switch-actor-context-postgres.test.ts`, `project-equal-rights-routes.test.ts`; accepted SQL proof below | Migration full-history proof and deploy passed; final API/worker reader and writer acceptance still gates release. |
| Private-agent owner visibility | `private-agent-conversations.ts` proves current exact-team entitlement before omitting the legacy owner-membership relation; local installs use the local membership branch | Local and bound home tests pass within `test:private-resource-authority`, 133/133 at `86809d826c08478a2a337d0a7c9d80e842fe794a`, zero skips | The bound provider fixture proves owner-home access with zero copied memberships and refuses other principals and organization standing. Child-list/read-model and final combined CI acceptance remain separate. |
| Private-agent child visibility and paused count | `agent-read-model.ts` proves current exact-team entitlement before showing owned children; `private-agent-lifecycle.ts` counts the product-owned paused-trigger reason rather than owner membership rows | `agent-read-tenancy.test.ts`, `private-agent-lifecycle.test.ts` | Provider-backed bound child visibility remains pending; UOA revocation-to-trigger pause delivery is not implemented by this reader cutover. |
| Sign-in, refresh, recovery and local membership writers | `ensureTeamMemberships` writes OrganizationMember/ProjectMember/TeamMember only for unbound orgs; bound principals retain only stable OrganizationPrincipal plus product-owned channel joins. Local user creation, local team-member management and role/deactivation routes refuse bound tenants. `projectUoaRoles` returns bound claims without projection; revocation reconciliation retains standing-policy revocation effects. | `team-context-existing-user.test.ts`, `auth-login-team-recovery-fence.test.ts`, `uoa-roles.test.ts`, `uoa-membership-revocation-postgres.test.ts` | Run exact bound login/refresh/recovery writer gates against the final integration; final DB projection contraction and constraints remain with its later owner. |
| Ticket, alert and source person names | `organizationPersonNames` joins live names through `OrganizationPrincipal` | `ticket-person-names.test.ts` | A missing current UOA identity or unavailable provider fails closed; API acceptance is pending. |
| Channel member/manager decisions | `channel-members.ts` and `channels.ts`; local rows are read only for unbound organizations | `channel-member-authority.test.ts`, `channel-last-message.test.ts` | Focused API acceptance remains pending. |
| Channel roster labels | `channel-directory.ts` joins channel member references to `listLiveTeamPeopleWithNames` for bound teams; local user labels are used only for unbound installs | `channel-member-authority.test.ts`, `channel-last-message.test.ts` | API acceptance remains pending; raw channel joins still retain stable user IDs for product conversation membership. |
| Announcement recipients | `announcement-audience.ts` reads exact active UOA team subjects for bound sends and uses local `TeamMember` only for unbound installs; reminder delivery rechecks live team entitlement | `announcement-confirmation-display.test.ts`, `announcement` focused API tests | Bound announcement read/write coverage remains part of final API verification. |
| Private-mailbox transfer recipients | `private-mailbox-transfer.ts` uses the exact live selected-team roster for bound recipients and local `TeamMember` plus local profiles for unbound recipients | `private-mailbox-transfer` API tests | Final bound transfer acceptance remains pending. |
| Knowledge page-share recipients | `knowledge-shares.ts` passes the admitted identity and selected team to `listLiveTeamPeopleWithNames`; error output no longer reads copied bound display names | API route stale-projection regression in `knowledge-shares.test.ts`; live roster behavior in `@nessie/team-admin` `live-team-people.test.ts` | Route regression injects the live reader to prove selected team and identity propagation. Real provider-backed API gate remains pending. |
| Message author display | `hydrateMessageAuthors` in `@nessie/team-admin`, wired into thread history, activity, create/replay, replies, edits, deletes, agent-conversation opens and integration handoffs | `message-author-hydration.test.ts`, API `test:identity-readers-delivery`, schema `test:message-record-contract`, admin `test:identity-consumers` | Realtime announces only the stable author reference; clients refresh the message read model for the current profile. API and browser gates remain pending. |
| DM recipients and titles | `channel-dms.ts` checks the channel's owning team roster; new generic defaults carry `Channel.defaultTitleKind` and localize in the admin, while an explicit rename clears it | `channel-dms.test.ts`, `channel-member-authority.test.ts`, `channel-display-title.test.ts`, headless DM flow | Existing labels stay unclassified and intact because their provenance cannot distinguish generated defaults from titles people chose. No string matching or profile fallback. |
| Invitation labels and browser read snapshots | Invitation display route and admin read-cache policy | `test:uoa-invitation-attention`, `test:identity-consumers`; Admin cache suite 64/64 with 0 skips at `017a96889af287b0da91db1838fa96a2267eb72a`; read-cache journey passed at `7f5dfb7bc9981480186fbed9a68240b887ddee07` | Final DB contraction is accepted; release remains open with the other A01 readers and writers. |

The 2026-10-16 inventory flagged `calls.ts` participant/host names, `voice.ts`
and `voice-call-record.ts` labels, and owner-label projections in
`board-sources/connections.ts` and `browser-cloud-agent.ts`. Source changes for
these readers now appear in the integrated tree; their acceptance is tracked
here rather than inferred from source. The call owner reports persisted-call DB
proof 3/3, live/pending proof 12/12, and normal Turbo proof 36/36; root also
passed fresh API typecheck and the call DB/live gates at `1d60`. The incoming-
call selector fix is integrated, and the headless journey passed at root SHA
`6129189d4ce5606846b5bc317366e4118913adbb`. The executor gate passed 185/185
with 0 skips, but does not replace API reader acceptance. Authority's voice
gate passed 34/34 with 0 skips on a fresh DB; root recovered the retained DB
with 34/34 and normal Turbo 36/36 at
`2f9cf9cbc424d7ac8807cf31978366a8dcfe6f52`. Final channel/project/task reader
gates and the full post-migration reader audit remain pending. MCP attribution,
local usage, and local-only settings keep their separate product contracts.

The transport owner reports recipient/PA/trigger/DeepWater behavior 110/110
with 0 skips and normal worker build/typecheck 66/66 at `0fc614980e` on Maxis,
after old migration 1500. Scoped lint was clean. The prepared scope checks
subject/status/epoch and ignores ambient active-org/team metadata; UOA I/O occurs
before transactions. Its true-bound-from-birth fixtures use distinct local and
external IDs and no copied memberships. A later worker mail/client gate passed
207/207 with 0 skips and uncached normal Turbo 34/34 at root
`bfc3d06bb4baed3fdc735235bb66ddcef674cdef`. Runtime prepared-scope unit proof
passed 10/10. The full lifecycle result is
root API 33 + runtime 4 at `e063`, plus transport worker 20 at `135195`: 57
unique tests with 0 skips. These scoped proofs do not replace the remaining
responder, reader and final CI gates.

The worker/runtime reader sweep distinguishes current authority from genuine
product joins. The named paths below were rechecked as part of the same sweep;
acceptance belongs to the named gate and its tested inputs, not every later merge.
The recipient/PA/trigger/DeepWater tranche passed 110/110 with 0 skips at
`0fc614980e`; its normal worker build/typecheck passed 66/66. Later worker
mail/client closure passed 207/207 with 0 skips at root `bfc3d06`. Remaining
responder/MCP and read-model acceptance is still assigned to its owners.
These counts apply to their tested source. Later publication/model-reader
changes require their owner's focused proof; an earlier recipient gate does
not establish behavior added after that SHA.

| Worker/runtime family | Current boundary | Classification and proof |
| --- | --- | --- |
| PA agent handoff, channel join, and person-to-person message destination | `agent-handoff.ts` and `channels.ts` use `resolveLiveActingMember`; DM creation uses `listLiveTeamPeopleWithNames` for both people and stamps a neutral `direct_message` title marker. | Bound human authority comes from the admitted identity and exact selected team; local member rows remain inside the no-UOA helper branch. `test:uoa-live-recipient-delivery` is included in the accepted 110-test tranche above. |
| App-connection offers | `app-setup.ts` prepares `prepareUoaEntitlementRead` before the transaction and consumes it under the app-offer lock. | Bound roles and selected-team access come from live UOA; `OrganizationMember` is read only after the canonical result is explicitly local. `test:uoa-live-recipient-delivery` is included in the accepted 110-test tranche above. |
| Ticket/project publication audience | `ticket-context.ts::assertProjectWriteDestination` derives the project audience from current exact-team people, public visibility, and Nessie project/task grants. | Public projects include every current member of their exact team when checking private-agent disclosure; protected/private projects retain their product grants. Organization roles never widen across teams. `test:uoa-live-recipient-delivery` is included in the accepted 110-test tranche above. |
| Scheduled trigger origin | `trigger-origin.ts::assertTriggerExecutionOriginTenant` resolves the saved UOA identity live and checks the exact saved team; local `TeamMember` is consulted only for a local entitlement result. | Provider outage becomes a retryable queue error; revoked or moved origin is refused. The scheduled-trigger gate is included in the accepted 110-test tranche above. |
| DeepWater agent wake | `deepwater-wake.ts` prepares the requester entitlement before the surrounding transaction and rechecks it from an opaque receipt before writing the wake; last-seen active-team metadata is not treated as authority. Delivery/watch callers retain the run when UOA is unavailable. | Exact team and local channel membership are both checked; a membership change after preparation blocks the wake. `test:deepwater-research` is included in the accepted 110-test tranche above. |
| Approval pinning and Personal Assistant presence | `liveApproverOrNull` uses the current stored subject and optional exact owning team; `assertPersonalAssistantPresenceRunPlacement` checks current owner entitlement, selected-team membership and product channel placement. | No role/profile snapshot is treated as authority. `test:uoa-live-recipient-delivery` is included in the accepted 110-test tranche above. |
| Message-card profile audience | The only `loadMessageCardNotes` production caller is `prompt-conversation.ts`, supplied by `run-setup.ts` with the selected viewer and admitted identity. | An agent-only run has no human profile audience; no other production callsite omitting the audience was found. Existing card read tests remain unchanged. |
| Workflow failure delivery | `workflow-failure-dispatch.ts` uses the domain-backend organization roster for org-scoped installations and intersects creator/channel owners with the live exact channel room team (including project-free rooms) for channel-scoped installations. | UOA roster outage propagates to queue retry; a bound team-B owner cannot receive a team-A notice. `test:uoa-live-recipient-delivery` is included in the accepted 110-test tranche above. |
| Board-source credentials and people projection | Credential lifecycle remains organization-owned; source assignment/projection and watcher recipients are scoped to the source's current exact team through the canonical domain-backend roster. | A durable provider identity mapping is an association, not permission. The source projection keeps team-B people out without deleting a mapping valid for team B. Root board behavior passed 137/137 with 0 skips at `d088` (69 board + 37 live roster + 31 worker). The original whole Turbo run had type diagnostics; the later corrected worker/dependency build passed 33/33 at `cf8`. |
| Conversation/realtime consumer audit | `clients-conversations.ts` already uses the current live team roster. `message-cards` has only the caller above. Call realtime/profile publishing is owned by the separate call identity tranche. | No second local display-name map was found in these audited paths. Call/realtime verification belongs to that owner. |

Remaining acceptance belongs to the assigned owners: remaining package
owner/responder callers; channel creation and agent authority;
project directory and task administration; comms endpoint,
mail arrival, outcome and standing-policy readers not listed above; and any
remaining lexical `OrganizationMember`/`TeamMember` references not classified
as a local-only branch. The reference count is not a defect count. Each final
projection-removal review must classify the caller and verify its actual owner
and local-mode behavior rather than infer safety from the query name.

Migration `20261016150000_remove_uoa_membership_projections` is accepted at SQL
blob `97b1342e8fbf44b03fc20f81aa964e240f76efad`. Its precise exception permits
only a hidden `systemManaged` team with null `externalTeamId` under a
`channelRoot` project owned by a valid non-system bound UOA team in the same
organization; malformed and system-owned cases remain refused. Authority's
pristine full-history proof passed 2/2 with 0 skips, and root independently
passed pristine 2/2 plus a normal deploy of all 625 migrations with 0 skips.
The earlier rejection of this valid system-team shape is superseded. No
production migration or data cleanup has run. Release remains held for the
remaining API, worker, job, realtime, display and UI reader acceptance. The
upstream contract for
bound `organizationWide` teams is now explicit: the flag never grants UOA
membership, and bound access requires the exact live UOA team binding. The
read-only operator preflight and resumable mapping are recorded in
[`bound organization-wide team migration`](2026-10-16-bound-organization-wide-team-migration.md).
Final membership-row contraction must preserve local projections only for
unbound local organization-wide teams.
The attribution anchor must survive membership removal for product and audit
records, but its existence never grants access. Genuine Nessie-owned project
grants remain independent and must be preserved.

The integrated contraction migration is
`20261016150000_remove_uoa_membership_projections`. It removes bound
organization/team membership projections and only the
historically materialized `Team.project_id` anchor-project grants. It retains
all unbound local memberships and other project grants, even when those
projects share a bound team. Before any replica drain, `redeploy.sh` runs
the baseline-compatible, read-only [`uoa-membership-deploy-preflight.sql`](../../api/scripts/uoa-membership-deploy-preflight.sql).
Any reported ambiguity stops the release without changing the database or
draining services. After it passes, the compatibility drain is followed by
one normal `prisma migrate deploy` for the complete chain. The final migration
repeats authoritative checks inside its transaction and aborts before
deletion if identity, team binding, or anchor ownership is ambiguous or has
changed since preflight. The expanded-schema, repeatable-read
[`uoa-membership-projection-preflight.sql`](../../api/scripts/uoa-membership-projection-preflight.sql)
is an optional detailed report after migration `20261016100000`, not a manual
gate between migration runs. The report lists rows selected for removal
and local/product memberships that remain.
No email, display name, role, activation state, project name, or text matching
is used to classify membership. Database triggers prevent bound membership,
anchor grants, or copied UOA profile fields from being recreated afterward.

This migration has passed its migration-specific acceptance gate. A01 and
release are not ready while any listed API, worker, runtime, job, realtime,
display or UI consumer still depends on the projections. Its database test
uses the full current Prisma migration history and populated
bound/local organizations, teams, anchors, and a same-team product project;
it proves local and genuine product grants survive while attribution anchors
survive membership deletion. The current pristine upgrade passed 2/2 with 0
skips on authority source `955e89f25bb2ec053d5597d0f26808aba21b3bfa`; root
independently passed pristine 2/2 and a normal deploy of all 625 migrations at
`0d78`. Both used SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad`. No
production migration or data cleanup has run. Preserve the existing deploy
order above: baseline read-only preflight before drain, compatibility drain,
one normal `prisma migrate deploy`, then the final transactional guard.


## Admin acceptance and current nullable contracts

The real API/worker `test:e2e:agent-conversations` journey passed at
`39a906f2b31fa6ff94bb3e94cd4feda40e2be032`. The earlier pipeline owner-FK
failure is preserved as historical evidence and is no longer a blocker.
Root independently passed normal API/team-admin build/typecheck 72/72 and
API transport 74/74 with 0 skips at `4feae7e4`.

The browser worker merged domains source `e34d6836b1`, including the shared
`ProjectMemberRecordSchema` owner from `539775e184`. Project people retains
product grant rows with nullable current name/email, including the Knowledge
access readout; Clients merge history and assigned queues retain stable people
references when a live label is
unavailable. The classified [consumer inventory](../reviews/2026-10-16-uoa-resource-reader-inventory.md)
records their source and verification boundaries. These UI consumers do not
materialize profile or membership copies. A01 remains held for the outstanding
owner, responder, read-model and combined CI acceptance.

At browser source `726202d8f81542e00eec55db6fa7148021736b61`, the full
task-dialog and nullable-label journeys passed desktop/390px, schemas passed
663/663 with 0 skips, and normal combined admin/client-core/API/browser-cloud
typecheck passed 40/40. At `494982973f34b2c351a93145c6fe75ca8140e6ba`,
ordinary admin tests passed 2737/2737 with 0 skips and browser-cloud passed
130/137 with 7 opt-in live Browserbase skips, 0 failures and 0 database skips.
The API browser/session adapters now carry the admitted actor and exact selected
team through the canonical predicates. Canvas input and signed cookie imports
prepare live authority before their locks and consume it inside the transaction;
the daemon uses the import offer's recorded authorizer, never ambient active-team
metadata. This introduces no profile store or bound membership projection.
The API family's exact-source proof and its separate worker fixture prerequisite
are recorded in the [consumer inventory](../reviews/2026-10-16-uoa-resource-reader-inventory.md#browser-branch-verification).
At `84e333ae18dec45b82aafe31cf701f490d4e4781`, the API family passed 55/55
with 0 skips/cancellations. That historical normal Turbo run was red for ten
worker owner-principal fixture failures, superseded by the finance-browser
pass below. No bound copies, relaxed guard or database skip were used. A01
and release remain held.

### Non-mail worker/runtime acceptance

The fourth-worker fixture tranche keeps attribution separate from authority:
browser login/secure-entry local owners receive stable principals before their
agents; Kelpie fixtures are bound from birth with null profile/hierarchy
fields and zero copied memberships; private-ticket local grants remain actual
local grants. Tool, disclosure, workflow, executor and push contexts carry the
real actor and selected team into current authority checks. The
[classified inventory](../reviews/2026-10-16-uoa-resource-reader-inventory.md#non-mail-worker-and-runtime-classification)
records each reader/writer boundary and its exact verification limit.

Normal finance-browser passed worker 32/32 plus API 55/55 with zero skips or
cancellations at `110222ca477f188ac49db5cfdb8988dc9498f289`, Turbo 37/37.
This closes the previous ten local owner-principal FK failures. The ordinary
runtime suite separately passed 819/819 with zero skips/cancellations at
`6fdc328ea03d93322cad0b81610511fffc27ee73`, forced normal Turbo 3/3 on Maxis;
raw log: `browser-closure-6fd-runtime.log`. The ordinary worker run at
`4daa2f1c53e0e47e91c491bef85eec4b35fe753c` passed 2547/2549, zero skips or
cancellations; every owned non-mail case passed. The two failures were
transport-owned email-account fixtures missing the current organisation
lookup, so that historical whole gate was red (Turbo 33/34). Normal worker/runtime
build and typecheck passed 66/66 at the same source. Exact commands and logs
are in the classified inventory. Other worker DB legs and combined CI remain
separate; these results do not close A01 or release acceptance.

### Earlier acceptance boundary

Root b107 includes the signed-in-account correction: current labels come from
the same cookie’s validated roster; transient outages do not clear the stored
session. Owner 113 passed 114/114, zero skips, with normal prerequisites 36/36;
root independently passed b107 114/114 with zero skips and normal Turbo 73/73. Root independently
accepted identity readers 107/107 at eb2 and refresh 67/67 at 0e, both with zero
skips. Exact source and raw-log references are in the
[architecture register](../reviews/2026-10-16-api-architecture-review.md#accepted-integration-evidence-and-remaining-review).

The two reviewed browser/agent fixtures now pass their focused compiler with
actual package options and ambient declarations, without broad dependency casts.
At `fd27b2dd9fd3cfc8c3cb7cac351fe9d43ac09fae`, normal source typecheck
passed 40/40 and worker build 33/33; finance-browser passed worker 32 + API 55,
runtime 819/819, admin units 2737/2737 and tool authorization 42/42, all with
zero skips. That historical worker run was 2547/2549, with two
email-account fixture failures. Combined root 71 source
`8b08b6b28897374f9d1f56c3fd54994aa3b85422` subsequently passed all
2549 ordinary worker tests with zero failures/skips/cancellations and normal
Turbo 34/34 (7 cached, 15m33.467s). The retained raw log is
`browser-closure-8b08-worker-unit.log` on both hosts. Exact commands and raw logs are in the
[typed-fixture inventory](../reviews/2026-10-16-uoa-resource-reader-inventory.md#typed-fixture-and-split-verification).

The full task-dialog desktop/390px journey passed at
`9254ed3b491d05b0c6d924b05c92584b16c750be`; scrolled attachments and
physical Edit-menu screenshots were inspected. At `f8b158d0a17c44d854cd19b50a38002193c5a7cc`,
the identity-label/Finder/HubSpot journey also passed both widths. Physical Get
Info/delete cancellation uses the existing menu/dialog framework. Stable product
rows and team selection survive absent current labels. All ten current captures
were inspected, with no clipping or overflow. Normal typecheck passed 40/40,
Finder units 21/21 with zero skips, and ten provider fixtures compiled with zero
diagnostics. All 300 changed owned code files meet the 500-line cap.

Bound customer-import/HubSpot fixtures now use stable principals and product
grants with canonical current UOA transport. HubSpot settings read the current
team label, propagate its nullable shared contract and distinguish 403/503 from
unknown 500 errors. The provider gate at `f8b158d0a17c44d854cd19b50a38002193c5a7cc`
passed 164/166 with zero skips (normal Turbo 35/36); its two historical DeepCRM read/notification failures are classified in the
[classified inventory](../reviews/2026-10-16-uoa-resource-reader-inventory.md#customer-import-and-hubspot-authority-closure).
These focused proofs do not close all A01/A05 callers or combined CI.
The final1500 migration purges legacy bound projections and prevents recreation.
Historical pre-migration fixture rows are migration input, never a compatibility
store retained by the product. Remaining A01/A05 caller and combined CI gates
continue to hold release.


Root 71 also includes request-contract source 2e1, independently verified at
58/58 with zero skips and normal Turbo 73/73. This supersedes the old root93
53/56 failure. Root accepted current label readers 2/2, voice 41/41 and
knowledge 238/238 at their separately recorded revisions. Root subsequently
accepted selected-team admission 113/113 at d04, superseding c7f's six failures;
newsletter/contact callers 166/166 at 476; and the PA owner fixture's semantic
probe with zero diagnostics at d966. Their exact scopes and hashes are in the
[architecture register](../reviews/2026-10-16-api-architecture-review.md#root-deed-acceptance-boundary), which
records exact source/log/hash boundaries. These results do not change the
accepted SQL97 cutover order or authorize a production migration.

DeepCRM's af0 source, integrated in deed, now passes canonical recipient
transport into announcement delivery and reads current team names for both
agent-tools and tool-groups. Their shared names are nullable. The previous f8
164/166 run remains historical evidence; it is not a current failure claim.
The admin uses its existing unavailable-name translation while retaining stable
team sections and controls. The current provider gate passes 166/166 at `bf331ab3c3f58fb561eee219ea4b0fb6dda7b023`,
with zero skips and normal Turbo 36/36; schemas pass 663/663 and API/admin/client-core
typecheck passes 40/40. The current selected-team browser journey passes desktop/390px at
`a4a59480dc5710ac5098eb4e805a16802b1b3986`. The separate private-resource gate
passes 133/133 at `86809d826c08478a2a337d0a7c9d80e842fe794a`, zero failures,
cancellations or skips, with normal Turbo 36/36. It covers the actual bound
private-home and pairing readers as well as local owner/privacy and lifecycle
fixtures. Normal API build/typecheck passes 72/72; sixteen changed API fixture
roots have zero compiler diagnostics with actual ambient declarations. The
local-only tool-picker rendering suite passes 17/17 without its earlier
document-lifetime exception. Historical red logs remain preserved and classified
in the register; neither their assertions nor timing thresholds were relaxed.
The API pairing adapter prepares a fresh canonical executor receipt from the
admitted actor and local selected team. Authority owns the matching package
claim contract and consumption after both locks, including epoch-revocation,
missing-receipt and selected/requested-team binding proofs. Intermediate package
source is not acceptance of that writer criterion. Exact commands, logs and hashes are in the
[acceptance register](../reviews/2026-10-16-api-architecture-review.md#executor-and-private-resource-acceptance).

WebsiteChat is a new current-main identity consumer. Authenticated widget reads
project live team/CRM labels without storing them; a missing CRM label retains
its stable principal ID. PATCH prepares UOA I/O before the endpoint transaction
and checks the receipt, exact scope, current epoch and product grant under the
lock before revision CAS. Anonymous config uses only the configured team's
hierarchy read, with active-key/origin rechecks after I/O. Public human replies
keep null names without opening a private roster or hiding historical messages.
Root c28 includes the shared hierarchy parser's nullable-label contract;
its current WebsiteChat HTTP acceptance remains unverified. The API publication adapter must also forward the injected
UOA transport to its canonical audience preparation. Schema/admin/widget units
pass 671/671, 2738/2738 and 35/35 respectively at f455, with zero skips or
cancellations; current HTTP and rendered-flow proof is tracked separately in the
architecture register. Support recovery retains its product agent and provisions
missing canonical instructions before enabling replies. Public responder status
checks current exact-team standing for the recorded grantor, rather than copied
organization membership.
Current history is 629 migrations: WebsiteChat added three after 625, then root
c28 added the executor tenant guard. Both increments deployed normally on the
retained browser verification DB. SQL97 and production stop-proof policy are unchanged.

Root's historical 54f compiler/schema/Remember/platform-skills proofs predate these
WebsiteChat consumers. The goal gate was 127/128, and the full API 5b diagnostic
was 3,538/3,717 with 170 failures, 9 skips and 0 cancellations. Their exact
counts and durable hashes are in the current architecture register. A01,
remaining A05 caller review, combined API/worker DB/CI and release stay open.
