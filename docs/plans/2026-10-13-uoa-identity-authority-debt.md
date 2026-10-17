# UOA identity authority migration

Status as of 2026-10-17 against root integration
`2f9cf9cbc424d7ac8807cf31978366a8dcfe6f52`: identity/attribution foundations,
reader and writer changes, and membership-projection migration source are
integrated. A01 and release remain held. The current migration has a newly
identified defect: its preflights and guard reject legitimate hidden
`systemManaged` teams with null `externalTeamId` in bound organizations. The
old 2/2 pristine proof and isolated deploys did not include this valid case and
are not acceptance of current SQL. Authority candidate `14b72d9c49` still needs
fresh pristine full-history proof and a normal deploy on its owned database.
No production migration or cleanup has run. The bound-executor proof passed;
API, worker, call and browser acceptance remains open. Personal-inference code
reads stable UOA references and live API-backed authority, never durable
profile, membership, role or hierarchy copies.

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
`017a96889af287b0da91db1838fa96a2267eb72a`; the merged headless read-cache
journey also passed desktop and phone at
`e2b35418700df2cb8ee7ada798fe617b129cf7fd`.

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
| Team and project membership/admission | Request admission and project reads/writes; `@nessie/team-admin` exact-team authority | `uoa-session-context.test.ts`, `switch-actor-context-postgres.test.ts`, `project-equal-rights-routes.test.ts`; historical migration evidence below | Migration acceptance is blocked by valid hidden system-managed teams with null external IDs; fresh full-history proof/deploy and final API/worker reader and writer acceptance gate release. |
| Private-agent owner visibility | `private-agent-conversations.ts` proves current exact-team entitlement before omitting the legacy owner-membership relation; local installs use the local membership branch | `private-agent-conversation-db.test.ts` in `test:identity-readers-delivery` | Existing DB proof covers local mode; a provider-backed bound-owner home-open regression remains part of final acceptance. |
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
| Invitation labels and browser read snapshots | Invitation display route and admin read-cache policy | `test:uoa-invitation-attention`, `test:identity-consumers`; Admin cache suite 64/64 with 0 skips and read-cache browser journey passed at `017a96889af287b0da91db1838fa96a2267eb72a` | Final DB contraction is integrated but release acceptance remains open with the other A01 readers and writers. |

The 2026-10-16 inventory flagged `calls.ts` participant/host names, `voice.ts`
and `voice-call-record.ts` labels, and owner-label projections in
`board-sources/connections.ts` and `browser-cloud-agent.ts`. Source changes for
these readers now appear in the integrated tree; their acceptance is tracked
here rather than inferred from source. The call owner reports persisted-call DB
proof 3/3, live/pending proof 12/12, and normal Turbo proof 36/36; root also
passed fresh API typecheck and the call DB/live gates at `1d60`. The selector fix
is integrated at `4c243`, but the incoming-call browser journey and screenshots
remain pending. The executor gate passed 185/185 with 0 skips, but does not
replace API reader acceptance. Authority's voice gate passed 34/34 with 0 skips
on a fresh DB at `aca01c33992a556839f63a519af5a2b690b27d5d`; root's same retained
failed-DB rerun is pending after a 74/75 whole-Turbo run at `1d60` hit six
externalTeamId collisions. Final channel/project/task reader gates and the full
post-migration reader audit remain pending. MCP attribution, local usage, and
local-only settings keep their separate product contracts.

The transport owner reports recipient/PA/trigger/DeepWater behavior 110/110
with 0 skips and normal worker build/typecheck 66/66 at `0fc614980e` on Maxis,
after old migration 1500. Scoped lint was clean. The prepared scope checks
subject/status/epoch and ignores ambient active-org/team metadata; UOA I/O occurs
before transactions. Its true-bound-from-birth fixtures use distinct local and
external IDs and no copied memberships. Runtime prepared-scope unit and final
changed-worker lifecycle 20-test acceptance remain pending. The earlier full
lifecycle result was runtime 4 + worker 20 + API 33 = 57 with 0 skips; it does
not cover these later worker changes.

The worker/runtime reader sweep distinguishes current authority from genuine
product joins. The named paths below were rechecked as part of the same sweep;
the listed focused gates still need to run at the final integrated source SHA.

| Worker/runtime family | Current boundary | Classification and proof |
| --- | --- | --- |
| PA agent handoff, channel join, and person-to-person message destination | `agent-handoff.ts` and `channels.ts` use `resolveLiveActingMember`; DM creation uses `listLiveTeamPeopleWithNames` for both people and stamps a neutral `direct_message` title marker. | Bound human authority comes from the admitted identity and exact selected team; local member rows remain inside the no-UOA helper branch. `test:uoa-live-recipient-delivery` is pending. |
| App-connection offers | `app-setup.ts` prepares `prepareUoaEntitlementRead` before the transaction and consumes it under the app-offer lock. | Bound roles and selected-team access come from live UOA; `OrganizationMember` is read only after the canonical result is explicitly local. `test:uoa-live-recipient-delivery` is pending. |
| Ticket/project publication audience | `ticket-context.ts::assertProjectWriteDestination` derives the project audience from current exact-team people, public visibility, and Nessie project/task grants. | Public projects include every current member of their exact team when checking private-agent disclosure; protected/private projects retain their product grants. Organization roles never widen across teams. `test:uoa-live-recipient-delivery` is pending. |
| Scheduled trigger origin | `trigger-origin.ts::assertTriggerExecutionOriginTenant` resolves the saved UOA identity live and checks the exact saved team; local `TeamMember` is consulted only for a local entitlement result. | Provider outage becomes a retryable queue error; revoked or moved origin is refused. Focused scheduled-trigger gate remains pending. |
| DeepWater agent wake | `deepwater-wake.ts` prepares the requester entitlement before the surrounding transaction and rechecks it from an opaque receipt before writing the wake; last-seen active-team metadata is not treated as authority. Delivery/watch callers retain the run when UOA is unavailable. | Exact team and local channel membership are both checked; a membership change after preparation blocks the wake. `test:deepwater-research` is pending. |
| Approval pinning and Personal Assistant presence | `liveApproverOrNull` uses the current stored subject and optional exact owning team; `assertPersonalAssistantPresenceRunPlacement` checks current owner entitlement, selected-team membership and product channel placement. | No role/profile snapshot is treated as authority. `test:uoa-live-recipient-delivery` is pending. |
| Message-card profile audience | The only `loadMessageCardNotes` production caller is `prompt-conversation.ts`, supplied by `run-setup.ts` with the selected viewer and admitted identity. | An agent-only run has no human profile audience; no other production callsite omitting the audience was found. Existing card read tests remain unchanged. |
| Workflow failure delivery | `workflow-failure-dispatch.ts` uses the domain-backend organization roster for org-scoped installations and intersects creator/channel owners with the live exact channel room team (including project-free rooms) for channel-scoped installations. | UOA roster outage propagates to queue retry; a bound team-B owner cannot receive a team-A notice. `test:uoa-live-recipient-delivery` is pending. |
| Board-source credentials and people projection | Credential lifecycle remains organization-owned; source assignment/projection and watcher recipients are scoped to the source's current exact team through the canonical domain-backend roster. | A durable provider identity mapping is an association, not permission. The source projection keeps team-B people out without deleting a mapping valid for team B. Board-focused team-admin and worker proofs were run at earlier scoped SHAs; final integrated rerun is pending. |
| Conversation/realtime consumer audit | `clients-conversations.ts` already uses the current live team roster. `message-cards` has only the caller above. Call realtime/profile publishing is owned by the separate call identity tranche. | No second local display-name map was found in these audited paths. Call/realtime verification belongs to that owner. |

The following worker families remain open for their assigned owners or a later
reader tranche: agent create/update and owner projections; channel creation and
agent authority; project directory and task administration; comms endpoint,
mail arrival, outcome and standing-policy readers not listed above; and any
remaining lexical `OrganizationMember`/`TeamMember` references not classified
as a local-only branch. The reference count is not a defect count. Each final
projection-removal review must classify the caller and verify its actual owner
and local-mode behavior rather than infer safety from the query name.

Migration `20261016150000_remove_uoa_membership_projections` is integrated, but
its current preflights and guard reject legitimate hidden product
`systemManaged` teams with a null `externalTeamId` in bound organizations.
Those teams may sit beneath a `channelRoot` project owned by a real bound UOA
team; the shared-root, Personal Assistant, global and external homes use this
pattern. The old pristine 2/2 proof covered only its narrow fixture set and is
not migration acceptance. The authority owner has a candidate fix that permits
only this exact same-organization, non-system-owner case while continuing to
reject malformed rows; it still needs fresh pristine full-history proof and a
normal deploy on its owned database. No production migration or data cleanup
has run. Keep release held until that proof and deploy pass, then complete the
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

This migration is not release-ready while any listed API, worker, runtime, job,
realtime, or display consumer still reads the projections. Its database test
uses the full current Prisma migration history and populated
bound/local organizations, teams, anchors, and a same-team product project;
it proves local and genuine product grants survive while attribution anchors
survive membership deletion. The historical pristine-upgrade gate passed 2/2
with 0 skips in 133 seconds on Maxis/Fedora. Those fixtures omit a legitimate
hidden product `systemManaged` team with null `externalTeamId` inside a bound
org, under a `channelRoot` project owned by a real bound UOA team. Shared-root,
PA, global and external homes use this shape. The current preflights and
migration blanket-reject it, so the old result is narrow historical evidence
only. Authority candidate `14b72d9c49` allows only the same-org
system-managed team with a non-system bound owner, while continuing to refuse
malformed and system-owned rows; fresh pristine full-history proof and a normal
deploy on its owned DB remain pending. Earlier normal deploys on the domains
DB (`027af65aa4`) and browser-closure DB
(`e2b35418700df2cb8ee7ada798fe617b129cf7fd`) did not cover the defect. No
production migration or data cleanup has run. Preserve the existing deploy
order above: baseline read-only preflight before drain, compatibility drain,
one normal `prisma migrate deploy`, then the final transactional guard.
