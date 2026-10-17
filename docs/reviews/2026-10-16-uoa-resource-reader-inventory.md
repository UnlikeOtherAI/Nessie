# UOA resource-reader cutover inventory

This review records the identity-authority reader changes across browser-cloud,
dashboard, MCP, model subscriptions, knowledge and agent visibility. Bound
organizations resolve current human membership and role through the canonical
runtime/UOA authority. Persisted references remain product attribution and
actual Nessie grants; unbound installs retain their documented local identity
path. A null live display name is unavailable, not a cue to reuse a local
profile copy.

Status reconciled on 2026-10-17 against root integration
`2f9cf9cbc424d7ac8807cf31978366a8dcfe6f52`. The bound-executor proof passed
185/185 with 0 skips at
`a164903f0f81ffcfe85955bb6264da27e83be29a`; this closes the executor item that
the earlier inventory still listed as required. A01 remains open because API,
worker, call and browser reader/writer acceptance is incomplete. Migration 1500
is integrated but has a newly identified guard defect for valid hidden
system-managed teams. Its earlier 2/2 upgrade result is narrow historical
evidence, not acceptance of current SQL; production has not been migrated. Keep
release held pending the authority owner's corrected full-history proof and
fresh normal deploy, plus the remaining reader/writer gates.

## Package coverage

| Area | Current behavior | Classification |
| --- | --- | --- |
| Browser cloud | Session, login, cookie and private-home operations verify the exact selected team with current runtime authority; UOA reads are prepared before transactions and rechecked inside them. | Browser account/session rows and user/team/project/channel shares remain Nessie-owned. The local `OrganizationMember` read in `connection-directory.ts` is only reached for a runtime `local` entitlement. |
| Dashboard | Actor standing, dashboard membership and attachment visibility use live UOA authority for bound tenants and the exact project/team boundary. Reused entitlements must match organization, reader and selected team; configured UOA cannot fall back to local rows in an unbound tenant. | Dashboard records, project/channel grants and private-agent custody remain product-owned. |
| MCP manage | User access takes current selected-team identity; bound role/team membership comes from UOA while projects/channels remain actual Nessie grants. App-connect and recovery paths carry admitted or explicitly stored identity. A recovery offer skips only explicit denial; unavailable or unexpected authority errors propagate to retry. Bound DeepCRM notices enumerate current org administrators intersected with the exact team via `listNotificationOrganizationAdmins`. | MCP installations, credentials, tool grants and product scope grants remain local. Unbound local organization/team membership remains supported only when UOA is not configured. A missing bound request identity fails closed. |
| Model subscriptions | Subscription reads and spend/credential admission check current owner standing through runtime; API callers supply request identity and server-owned workers use the explicit stored-identity mode. | Subscription ownership, credential pointers and agent grants are product data, not UOA membership copies. |
| Knowledge | Spreadsheet operation rows persist actor type and stable author reference, not a profile name; `SpreadsheetAppliedBatch` names are nullable live projections, and default comments do not persist human names. Bound space user grants use a frozen exact-team validator prepared before the transaction and consumed/rechecked inside it. | Page/space/project/channel grants and agent names remain product-owned. `space-viewer.ts` obtains `uoaMembershipVerified` only from canonical live entitlements, with a separate local branch. |
| Agent visibility | `buildOwnedAgentWhere` no longer depends on the removed membership relation. Bound callers supply verified-live provenance; local visibility requires an active same-org member in an unbound organization. API list/page/detail and create/update/avatar/bind responses hydrate owner state and name from the current selected-team roster after writes complete. | `api/src/services/private-agent-conversations.ts` derives verification from `resolveLiveEntitlementDecision` and separately verifies the selected team. Private-agent ownership and product access remain intact. |
| API identity projections | `/me`, message list/activity, knowledge anchor labels, user-directory reads, DM recipients, agent owners and selected-team project membership use live UOA data or stable principal references; local profile/membership branches stay separate. Human roster reads pass the admitted actor and identity; background operations must opt into stored identity explicitly. | The prior inventory named calls, voice, board-source, browser-cloud, funding, agent-card, alert, Comms and membership readers. Agent create/update/avatar/clone now prepare exact-team owner authority, recheck it inside writes, and hydrate owner state from current profiles; the bound API and worker acceptance gates remain pending. The API reader/writer audit and post-migration gates remain open; API domain work still owns channel-create, channel-agent authority, project-directory and project-task-update acceptance. |
| Spreadsheet actors | Write actors and version authors retain stable IDs with nullable live display. HTTP actor composition and MCP version readers resolve names through the current selected team's roster; neither reads durable human profile fields. | Worker composition binds the required `resolveHumanAuthorNames` capability for `sheet_versions`; null is expected when an author no longer belongs to the selected team. |
| User alerts | API list, summary and read predicates receive a canonical current authority and server-derived selected-team project/task-set IDs. Bound organization/project budget notices retain their distinct owner audience; project and task-set alerts are narrowed to current owned team scope. | Worker delivery/badge adapters must pass the exported `teamProductScopes` capability for their current background audience. |

## Caller handoffs and remaining acceptance

The changed contracts are caller-facing: APIs must pass the admitted
`uoaIdentity` to MCP, dashboard, browser-cloud and model-subscription reads;
the live roster readers in `channel-directory.ts`, `channel-mention-audience.ts`,
`channels.ts`, `message-create.ts`, `project-reads.ts`, `projects.ts`,
`users-directory.ts` and `private-mailbox-transfer.ts` also require the current
actor and identity. Workers must pass request identity for user-driven
operations and use stored identity only for server-owned work; readers opt into
stored identity with `allowStoredIdentity: true`, and a local user ID is never
that opt-in. API/admin work owns live profile hydration
for nullable spreadsheet and project labels. Spreadsheet `sheet_versions`
requires a request-scoped `resolveHumanAuthorNames` capability on
`SheetToolContext`; API and worker compositions bind it to the current
actor and exact owning team rather than storing request identity on the shared
spreadsheet service. Without a live reader, history returns a null name and
does not fall back to durable profile fields. Worker run/browser-cloud callers
carry identity and prepared authority through their existing lock boundaries.
The knowledge-spaces API caller must prepare and pass the immutable member
validator for bound create/update operations with nonempty `memberUserIds`; the
worker's current space creation path has no user grants. A validator is per
operation and may not be stored on the shared provider.

API writers still requiring explicit bound/local guards or post-migration proof
include principal
materialization (`team-principal.ts`, `team-context.ts`), role reconciliation
(`uoa-roles.ts`), local membership management (`local-organization-membership.ts`),
user membership creation (`users.ts`), team seeding (`routes/teams.ts`) and
project grants (`routes/projects.ts`, where genuine project grants must remain
separate from anchor projections). `db/seed.ts` is local bootstrap. Migration
`20261016150000_remove_uoa_membership_projections` is integrated and carries the
final projection cleanup and database write guards, but its current preflights
and guard blanket-reject legitimate hidden `systemManaged` teams whose
`externalTeamId` is null in a bound organization. Such a team may sit beneath a
`channelRoot` project owned by a real bound UOA team; shared-root, PA, global
and external homes use this arrangement. Authority owns candidate
`14b72d9c49`, which allows only the exact same-organization system-managed
case with a non-system bound owner and continues to reject malformed or
system-owned cases. Fresh pristine full-history proof and a normal deploy on
the owner's database are pending. The old 2/2 pristine result and isolated
deploys cover narrower fixtures only and do not establish acceptance. No
production migration or cleanup has run; release remains held until corrected
migration proof and API, worker, call and browser consumers have cut over.
Historical user-authored
channel titles are product content and are not identity fallback data. A real
bound executor integration fixture passed 185/185 with 0 skips at
`a164903f0f81ffcfe85955bb6264da27e83be29a`. It proves distinct external
organization/team IDs, live roster membership, ignored stale local projections,
Team A allowance, Team B denial, revocation and outage. It does not complete the
remaining API, worker, call or browser acceptance.

Focused verification uses the existing Turbo tasks: `test:identity-readers-delivery`
on MCP-manage, `test:browser-control` on browser-cloud/runtime/worker, package
`test` on dashboard, knowledge and db, and `test:model-discovery` on
model-subscriptions. PostgreSQL suites require an exported dedicated
`DATABASE_URL`; package tests are not run directly outside Turbo.

## Current acceptance evidence

| Gate | Result | Still open |
| --- | --- | --- |
| Bound executor | 185/185, 0 skips at `a164903f0f81ffcfe85955bb6264da27e83be29a`; distinct local/external IDs, no copied memberships, Team A allow, Team B deny, revocation and outage. | This proves the executor seam, not all A01 readers. |
| Membership migration | Historical pristine upgrade passed 2/2 with 0 skips in 133 seconds; current SQL blob `68970acc8ba9b8585ed532a5c5059969c787a4c3` rejects legitimate null-external-ID system-managed teams. Isolated normal deploys passed at `027af65aa4` and `e2b35418700df2cb8ee7ada798fe617b129cf7fd`, but their fixtures did not cover this case. | Authority candidate `14b72d9c49` needs fresh pristine full-history proof and a normal deploy on its owned DB. No production migration has run; release is held. |
| Calls | Persisted-call DB proof 3/3, live/pending proof 12/12 and normal Turbo proof 36/36 passed on the call owner's source; root independently passed 3/3 and 12/12 at `1d60`. | Fresh API typecheck passed at `1d60`. Incoming-call selector fix is integrated at `4c243`, but headless journey and screenshots remain pending with the call owner. |
| API identity readers and writers | Changes include the live UOA reader cutover and selected-team identity handoffs. Fresh API typecheck passed on authority `5db` (36/36) and independently at root `1d60`. | Agent-create owner admission/profile response remains queued with authority. Domains still owns channel-create/`canPlaceChannelInTeam`, channel-agent authority fallback, project-directory profiles and project-task-update org-admin acceptance. Domain task-set changes at `2ceb041c15` are not integrated; build/TSC/model-discovery/DB task-set proof remains pending. Earlier `7905` failures are not evidence those cases pass. |
| Worker transport | Integrated transport `0fc614980e` prepares live scope before transactions, checks subject/status/epoch rather than ambient org/team metadata, and uses true-bound-from-birth fixtures with distinct IDs and no copied memberships. | On Maxis after old migration 1500, recipient/PA/trigger/DeepWater behavior passed 110/110 with 0 skips; normal worker build/typecheck passed 66/66 and scoped lint was clean. Runtime prepared-scope unit and final changed-worker lifecycle 20-test gate remain pending. |
| Browser journeys | `test:e2e:read-cache` passed desktop/phone, `test:e2e:team-destinations` passed 1280px/390px, and `test:e2e:computer-access` passed phone/narrow/wide desktop at `e2b35418700df2cb8ee7ada798fe617b129cf7fd`. At `a848b3963f284c591395234b1fc1ab8deaf9e7c6`, `test:e2e:tenant-handoff` passed 6 scenarios, `test:e2e:task-dialog` passed desktop/mobile attachment cases, and `test:e2e:invitation-people` passed 8. Root checked the scrolled task-comment screenshots `task-comment-attachments-desktop-a848.png` and `task-comment-attachments-390-a848.png`; CRM screenshots are `crm-active-1280-5b633.png` and `crm-active-390-5b633.png`, under `C:\Users\ondre\.codex\artifacts\nessie-api-architecture-20261017\`. | `test:e2e:agent-conversations` at `e2b35418700df2cb8ee7ada798fe617b129cf7fd` stopped before browser assertions: `seedScope` failed `agents_organization_id_owner_user_id_fkey` in `worker/test-harness/pipeline.ts:86` because the fixture created `OrganizationMember` while Agent owner references `OrganizationPrincipal`. Preserve this failed result. The domains worker has a stable local `OrganizationPrincipal` seed candidate, but it is not root integrated and proof is pending; browser acceptance stays open until it lands and the journey passes. |
| Current compile checks | At `e2b35418700df2cb8ee7ada798fe617b129cf7fd`, normal API/worker Turbo build passed 36/36 tasks and Admin/client-core typecheck passed 11/11. Root later passed fresh API typecheck at `1d60`; transport normal worker build/typecheck passed 66/66 at `0fc614980e`. | These source-specific checks do not replace the outstanding current all-source build, focused reader/writer, final worker lifecycle, call browser and agent-conversations gates. |
