# UOA identity authority migration

Status as of 2026-10-17: identity/attribution foundations, reader and writer
changes, and the final membership-projection migration are integrated in source.
A01 remains open until the current API, worker, call and browser acceptance
gates close. The bound-executor proof has passed; no production migration or
data cleanup has run. Personal-inference code reads stable UOA references and
live API-backed authority, never durable profile, membership, role or hierarchy
copies.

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
| Team and project membership/admission | Request admission and project reads/writes; `@nessie/team-admin` exact-team authority | `uoa-session-context.test.ts`, `switch-actor-context-postgres.test.ts`, `project-equal-rights-routes.test.ts`; migration 1500 proof below | The contraction is integrated and applied on isolated databases; final API/worker reader and writer acceptance still gates release. |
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
proof 3/3, live/pending proof 12/12, and normal Turbo proof 36/36, while final
API typecheck and the incoming-call browser journey remain open. The browser
executor gate passed 185/185 with 0 skips, but does not replace API reader
acceptance. Voice authority (32 cases), final channel/project/task reader
gates, and the full post-migration reader audit remain pending. MCP attribution,
local usage, and local-only settings keep their separate product contracts.

Migration `20261016150000_remove_uoa_membership_projections` now removes bound
membership and role projections after its runtime guard confirms the required
readers and writers have moved to canonical UOA boundaries. It deletes bound
`organization_members`, `team_members`, and UOA-derived `project_members`, but
preserves unbound local memberships and genuine project grants. Its source is
integrated; production remains unchanged while API, worker, job, realtime,
display and UI acceptance is open. The upstream contract for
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
survive membership deletion. The pristine-upgrade gate passed 2/2 with 0 skips
in 133 seconds on Maxis/Fedora. Its tested SQL differs from current migration
blob `68970acc8ba9b8585ed532a5c5059969c787a4c3` only by trailing blank-line
cleanup, and the current migration refuses ambiguous shared anchors. A normal
deploy with the current blob passed on the domains scratch database at
`027af65aa4`. The browser-closure scratch database reached migration 1500
through normal `prisma migrate deploy` at source
`e2b35418700df2cb8ee7ada798fe617b129cf7fd`. The bound-executor proof above
closes the previously listed executor criterion. No production migration or
data cleanup has been run.
