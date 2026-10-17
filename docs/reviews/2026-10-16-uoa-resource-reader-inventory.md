# UOA resource-reader cutover inventory

This review records the identity-authority reader changes across browser-cloud,
dashboard, MCP, model subscriptions, knowledge and agent visibility. Bound
organizations resolve current human membership and role through the canonical
runtime/UOA authority. Persisted references remain product attribution and
actual Nessie grants; unbound installs retain their documented local identity
path. A null live display name is unavailable, not a cue to reuse a local
profile copy.

Status reconciled on 2026-10-17 against root integration
`4feae7e4fcd5a13b58b2d6f4ec802becc4f3cc2e`. The bound-executor proof passed
185/185 with 0 skips at
`a164903f0f81ffcfe85955bb6264da27e83be29a`. Migration `20261016150000` is
accepted at SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad`: authority and
root each passed pristine full-history 2/2 with 0 skips, and root also applied
all 625 migrations with normal deploy and 0 skips. Production has not been
migrated. A01 and release remain held for API, worker, call, reader and browser
acceptance; the earlier valid hidden-system-team rejection is superseded.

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
`20261016150000_remove_uoa_membership_projections` is accepted at SQL blob
`97b1342e8fbf44b03fc20f81aa964e240f76efad`. Its preflights and final
transaction allow only a hidden same-organization `systemManaged` team with
null `externalTeamId` beneath a `channelRoot` project owned by a valid
non-system bound UOA team; malformed and system-owned cases remain refused.
Authority's pristine upgrade passed 2/2 with 0 skips; root independently passed
pristine 2/2 and a normal deployment of all 625 migrations, also with 0 skips.
The old rejection is superseded by this tested SQL. No production migration or
data cleanup has run; release remains held for the remaining consumer cutover.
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
| Membership migration | SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad` admits only the same-org hidden-system-team exception with a real non-system bound owner; all other malformed/system-owned rows remain refused. | Authority and root each passed pristine full-history 2/2 with 0 skips. Root independently applied all 625 migrations through normal deploy with 0 skips. No production migration has run; release remains held for consumer acceptance. |
| Calls | Persisted-call DB proof 3/3, live/pending proof 12/12 and normal Turbo proof 36/36 passed on the call owner's source; root independently passed 3/3 and 12/12 at `1d60`. | Incoming-call headless journey passed at exact root SHA `6129189d4ce5606846b5bc317366e4118913adbb`; API, worker, browser-cloud and read-model acceptance remain separately tracked. |
| API identity readers and writers | Live UOA readers and selected-team identity handoffs are integrated. API clients identity passed 30/30 with 0 skips at `6129189d4ce5606846b5bc317366e4118913adbb`, closing contact/CRM acceptance. | Open: agent-store/outcome `createAgentRecord` callers and HTTP owner proof, channel-create/`canPlaceChannelInTeam`, channel-agent authority fallback, project-directory profiles, project-task-update org-admin and final reader gates. |
| Worker transport | Integrated transport `0fc614980e` prepares live scope before transactions, checks subject/status/epoch rather than ambient org/team metadata, and uses true-bound-from-birth fixtures with distinct IDs and no copied memberships. | Recipient/PA/trigger/DeepWater behavior passed 110/110, worker build/typecheck 66/66 and lint passed. Later mail/client gate passed 207/207 with 0 skips and uncached normal Turbo 34/34 at root `bfc3d06bb4baed3fdc735235bb66ddcef674cdef`. Runtime prepared-scope unit and final changed-worker lifecycle 20-test proof remain pending. |
| Browser journeys | Six earlier journeys passed at their reported source SHAs. Changed-source `test:e2e:read-cache` passed desktop/phone at `7f5dfb7bc9981480186fbed9a68240b887ddee07`. Root's scrolled attachment screenshots are `task-comment-attachments-desktop-a848.png` and `task-comment-attachments-390-a848.png` from SHA `a848b3963f284c591395234b1fc1ab8deaf9e7c6`; CRM screenshots `crm-active-1280-5b633.png` and `crm-active-390-5b633.png` are under `C:\Users\ondre\.codex\artifacts\nessie-api-architecture-20261017\`. | `test:e2e:task-dialog` still fails on unmodified merged source at `4feae7e4fcd5a13b58b2d6f4ec802becc4f3cc2e`, waiting for Comment actions → Edit before attachment assertions. Log: `C:\Users\ondre\.codex\artifacts\nessie-api-architecture-20261017\browser-closure-4fe-task-dialog-e2e-retry.log`. `test:e2e:agent-conversations` has not been retried after its preserved owner-FK fixture failure; the pipeline fixture fix is now integrated, but DB-backed acceptance lacks an approved `DATABASE_URL` in the owned Maxis session. |
| Current compile and CI checks | Fresh API typecheck passed at `1d60`; earlier normal worker build/typecheck passed 66/66 at `0fc614980e`. Schema suite passed 663/663 and normal Turbo typecheck 40/40 at `c4353083242513352abb982b6b756b2cb5ad08d8`; admin unit passed 2737/2737 at `7f5dfb7bc9981480186fbed9a68240b887ddee07`. | These component proofs do not replace current combined CI. CI `6129189` reported worker DB 333/447 passed, 113 failed, 1 skipped; later fixture/source changes do not yet have a new complete CI result. |
