# UOA identity authority migration

Status: identity/attribution foundation and hierarchy-label cleanup are
implemented. A01 remains open until every bound reader and writer is cut over,
UOA-derived membership/role rows stop being written and are removed, and bound
hierarchy access has no durable projection. The personal-inference
implementation reads only stable UOA references and live API-backed authority.
It must not depend on durable profile, membership, role, or hierarchy copies.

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

The next API/browser slice also removes durable invitation label snapshots.
Migration `20261016130000_uoa_invitation_attention_references` scrubs existing
`UserAlert` metadata to stable invite/org/team references and prevents those
alerts from regaining UOA labels, inviter identity or expiry. Browser read
snapshots are disabled for UOA sessions; the v1 cache key is retired, and the
remaining local read cache excludes profile and hierarchy-label DTOs.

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
case in `channel-last-message.test.ts`. The gate has been extended but remains
pending a run with the isolated migrated database.

| Reader/writer family | Current owner | Behavioural proof | Remaining limitation |
| --- | --- | --- | --- |
| Current profile and `/api/users` | API auth and user-directory routes; `@nessie/team-admin` live roster | `uoa-identity-users-route.test.ts`, `test:identity-readers-delivery` | A live UOA subject without an existing principal has no product user id and is omitted. |
| Team and project membership/admission | Request admission and project reads/writes; `@nessie/team-admin` exact-team authority | `uoa-session-context.test.ts`, `switch-actor-context-postgres.test.ts`, `project-equal-rights-routes.test.ts` | Final removal of UOA-derived membership and anchor-project projection rows is still pending. |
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
| Invitation labels and browser read snapshots | Invitation display route and admin read-cache policy | `test:uoa-invitation-attention`, `test:identity-consumers` | Final cache and database contraction remains a later tranche. |

The following API profile readers remain under audit and are not accepted as
bound-safe from the inventory alone: `calls.ts` participant/host display names,
`voice.ts` and `voice-call-record.ts` user labels, and owner-label projections
in `board-sources/connections.ts` and `browser-cloud-agent.ts`. Their response
paths need the selected-team live author/profile seam or an explicit proof that
the value is product-owned. The browser-cloud authorization paths are owned by
the resource-reader tranche; no `User` profile fallback is implied by this
list. MCP attribution, local usage, and local-only settings are separately
classified by their consumer contracts before the final projection cleanup.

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

Remaining work removes bound-mode membership and role projections after all
API, worker, job, realtime, display and UI readers move to the canonical UOA
API boundaries. The `organization_members`, `team_members`, and UOA-derived
`project_members` rows and their consumers are still present; the attribution
FK cutover and label cleanup do not remove them. The upstream contract for
bound `organizationWide` teams is now explicit: the flag never grants UOA
membership, and bound access requires the exact live UOA team binding. The
read-only operator preflight and resumable mapping are recorded in
[`bound organization-wide team migration`](2026-10-16-bound-organization-wide-team-migration.md).
Final membership-row contraction must preserve local projections only for
unbound local organization-wide teams.
The attribution anchor must survive membership removal for product and audit
records, but its existence never grants access. Genuine Nessie-owned project
grants remain independent and must be preserved.

The pending contraction migration is `20261016150000_remove_uoa_membership_projections`.
It removes bound organization/team membership projections and only the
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

This migration is intentionally not release-ready while any listed API,
worker, runtime, job, realtime, or display consumer still reads the projections.
Its database test uses the full current Prisma migration history and populated
bound/local organizations, teams, anchors, and a same-team product project;
it proves local and genuine product grants survive while attribution anchors
survive membership deletion. A valid bound executor case with distinct UOA
organization/team ids and current live authority remains required before final
A01 acceptance. No production migration or data cleanup has been run.
