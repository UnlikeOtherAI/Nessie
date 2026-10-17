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
migrated. A01 and release remain held for remaining owner, responder, read-model
and combined CI acceptance; the earlier valid hidden-system-team rejection is
superseded. The browser branch also contains the domains contracts through
`e34d6836b1dc6bd843dc8a0401112f897aea3a8f`; that source dependency does not
establish the domains worker's outstanding behavioral proof.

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

## Classified admin and schema consumers

| Consumer | Authority and retained data | Acceptance boundary |
| --- | --- | --- |
| `read-cache-policy.ts`, `read-query-cache.ts`, `TeamQueryProvider` | Sensitive read persistence requires both server `providerId: local` and `providerType: local-bootstrap`. UOA, OIDC, SAML, custom, missing and unknown provenance fail closed. Stable scope IDs address storage; the separate in-memory `sessionEntitlementKey` resets queries when live admission changes. | Existing policy, lifecycle and storage tests cover retirement of all prior v1/v2 snapshots, initial local admission, exact current-key retention and authored-draft preservation. Full read-cache desktop/phone journey passed at `7f5dfb7bc9981480186fbed9a68240b887ddee07`; this tranche changes only the explanatory scope comment. |
| Board reads and snapshots | Full `taskKeys.forBoard` results carry current authority/profile fields and are never persisted. `taskKeys.boardCards` is the distinct product projection. | Keep the full DTO query contract and projection tests; a schema change must not make the full query eligible for storage. |
| Messaging and attachment consumers | `message-records.ts` owns `ThreadMessageRecordSchema`; `attachments.ts` owns the sole `AttachmentRecordSchema`. API serialization, client-core and admin infer their public shapes. Email linkage, thumbnail fields and attachment metadata remain explicit. | Shared `MessageAttachments`/`AttachmentViewer` serve task comments and messages. The full task-dialog journey checks physical comment editing, safe external links, PDF download, image viewing, route Back and drafts. |
| Team and project-member consumers | `team-directory.ts` owns `TeamDirectoryRecordSchema`, including nullable member count, external management and call availability. Domains' `ProjectMemberRecordSchema` owns nullable current human labels; the admin project-members facade parses that schema. | `ProjectPeopleSection` retains the product membership and its controls when a current label is absent. `MemberUserRow` uses the existing translated unnamed-member fallback; no local profile lookup is added. |
| Comms contact history and notices | Merge attribution keeps the stable actor ID. A nullable current label uses the existing neutral short-ID presentation in both history and the translated notice. | A missing current profile never deletes a merge record or its Unmerge control. |
| Comms overview queue | Assignment is determined by the assignee record, not by availability of its current label. The existing avatar and label use a neutral short ID for an assigned person without a label. | Only a null assignee means Unassigned. The phone keeps the accessible label with the existing compact layout. |
| Browser-cloud private homes | Personal browser state belongs to a canonical one-person home in its owning team. A supplied selected team must match that team even when the person belongs to both. | Ordinary package DB tests use stable principals plus genuine unbound local memberships. That local fixture proof does not replace bound request/provider or worker-call-site acceptance. |

The admin nullable-label journey is a local headless gate, outside ordinary
unit tests and CI. It renders the real project-member, contact-history/notice
and inbox components through their facades at desktop and 390px widths. It
does not substitute a copied directory for a missing current profile. No new
product strings or alternate overlay framework are introduced.

### API browser caller handoff still open

Source review at `726202d8f81542e00eec55db6fa7148021736b61` found these
caller gaps, left with the API owner rather than patched in parallel:

- `api/src/routes/browser-cloud-access.ts::browserScopeFor` calls
  `chooseBrowserSession` without admitted `uoaIdentity`; its input does not
  carry that identity. A bound personal-home decision cannot succeed, so
  default session choice can fall through to the team choice.
- The two `loadViewableSession` calls to
  `userMayClaimCloudBrowserSessionControl` omit `uoaIdentity`; the agent-session
  call also omits the selected team. The package explicitly refuses bound
  authority without identity, so `canControl` is false.
- The claim route in `browser-cloud-controls.ts` calls `claimSessionControl`
  without identity. The two control-renewal calls in
  `browser-cloud-canvas.ts` omit both identity and selected team. The package
  prepares live authority before its lock only when that identity is supplied.

These are source-confirmed handoff omissions, not a newly executed bound HTTP
proof. The API owner must propagate the admitted actor identity and exact
selected team through these operations and prove bound/local behavior,
revocation and outage. The passing local package gate below cannot close them.

## Browser branch verification

Runs below used actual Maxis, the owned verifier and the retained private
SQL97 database through tunnel 55461. Every remote process exported
`DATABASE_URL`, `NODE_OPTIONS=--max-old-space-size=5120` and
`TURBO_CONCURRENCY=1`; ordinary tests used `TURBO_FORCE=true`. No database,
migration journal or failed-fixture evidence was reset. Headless fixture
servers used fixed ports 5466/5467 and the worktree's Vite server; these two
journeys replace HTTP in the browser and do not start a second real API.

| Exact source | Command | Result | Durable log basename |
| --- | --- | --- | --- |
| `494982973f34b2c351a93145c6fe75ca8140e6ba` | `pnpm exec turbo run test --filter=@nessie/browser-cloud --filter=@nessie/admin --concurrency=1` | Turbo 11/11, 0 cached. Admin 2737 passed, 0 failed/skipped. Browser-cloud 130 passed, 0 failed, 7 skipped out of 137; all skips are opt-in live Browserbase checks, 0 DB skips. Local Chromium/CDP checks ran with `CHROMIUM_PATH`. | `browser-closure-494-units.log` |
| `726202d8f81542e00eec55db6fa7148021736b61` | `pnpm exec turbo run typecheck --filter=@nessie/admin --filter=@nessie/client-core --filter=@nessie/api --filter=@nessie/browser-cloud --concurrency=1` | 40/40 normal Turbo tasks, 32 cached; 0 failed. Includes the corrected nullable Knowledge access readout. | `browser-closure-726-typecheck.log` |
| `726202d8f81542e00eec55db6fa7148021736b61` | `pnpm exec turbo run test --filter=@nessie/schemas --concurrency=1` | 663 passed, 0 failed/skipped; Turbo 1/1 uncached. | `browser-closure-726-schemas.log` |
| `726202d8f81542e00eec55db6fa7148021736b61` | `pnpm --filter @nessie/admin test:e2e:task-dialog` | Full journey passed, desktop and 390px; 0 skipped scenarios. Physical menu/edit, draft/upload recovery, attachment/viewer/Back and checklist assertions retained. | `browser-closure-726-task-dialog.log` |
| `726202d8f81542e00eec55db6fa7148021736b61` | `pnpm --filter @nessie/admin test:e2e:identity-labels` | Desktop and 390px passed; 0 skipped scenarios. Project people, Knowledge access readout, merge notice/history and assigned queue preserve nullable-label rows. | `browser-closure-726-identity-labels.log` |
| `726202d8f81542e00eec55db6fa7148021736b61` | Scoped `pnpm exec eslint` over the 21 changed TypeScript/TSX/MJS files; `pnpm lint:translations` | Both passed; translations checked en-GB, en-US, cs, de, fr, it, es. No new product strings. | `browser-closure-726-lint.log`, `browser-closure-726-translations.log` |

Logs and screenshots live outside worktrees under
`C:\Users\ondre\.codex\artifacts\nessie-api-architecture-20261017\` on Maxis,
with reviewed copies under `browser-closure-astra\` on Minis.
`browser-closure-726-task-dialog\` contains the physical comment-menu captures
`64-comment-menu-1280.png` and `64-comment-menu-390.png`, plus the scrolled
attachment rows. `browser-closure-726-identity-labels\` contains
`identity-labels-{1280,390}.png` and `identity-access-readout-{1280,390}.png`.
Desktop/phone renders were visually inspected, not inferred from exit status.
The external-link text was not legible in the first full-run phone still,
despite passing bounds checks. The same unmodified `726202d8f8` source was
recaptured using the canonical fixture and viewer/Back helpers:
`browser-closure-726-attachment-visibility\attachment-phone-before.png`
shows image, PDF and external rows together. The accompanying
`browser-closure-726-attachment-visibility.log` records the link's visible
style, opacity 1 and unobscured hit target. This supplemental capture is not
counted as another full journey pass; the original still is preserved.

The preserved `browser-closure-ceeaa-task-trace.log` explains the old physical
click failure: session retirement removed comment rows between pointer-down
and pointer-up because the fixture advertised readiness during restoration.
The fixture now waits for the real provider and serves the signed-out refresh
401. A held-refresh regression proves that no comment rows mount until that
retirement completes, then uses the unchanged physical menu/edit interaction.
The initial `494` typecheck failure was the nullable Knowledge label, fixed in
`726202d8f8`; the earlier failed browser-cloud and task-dialog logs remain
preserved alongside their successful replacements. No production overlay
change, forced click or weaker assertion was needed.

## Current acceptance evidence

| Gate | Result | Still open |
| --- | --- | --- |
| Bound executor | 185/185, 0 skips at `a164903f0f81ffcfe85955bb6264da27e83be29a`; distinct local/external IDs, no copied memberships, Team A allow, Team B deny, revocation and outage. | This proves the executor seam, not all A01 readers. |
| Membership migration | SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad` admits only the same-org hidden-system-team exception with a real non-system bound owner; all other malformed/system-owned rows remain refused. | Authority and root each passed pristine full-history 2/2 with 0 skips. Root independently applied all 625 migrations through normal deploy with 0 skips. No production migration has run; release remains held for consumer acceptance. |
| Calls | Persisted-call DB proof 3/3, live/pending proof 12/12 and normal Turbo proof 36/36 passed on the call owner's source; root independently passed 3/3 and 12/12 at `1d60`. | Incoming-call headless journey passed at exact root SHA `6129189d4ce5606846b5bc317366e4118913adbb`; API, worker, browser-cloud and read-model acceptance remain separately tracked. |
| API identity readers and writers | Live UOA readers and selected-team identity handoffs are integrated. API clients identity passed 30/30 with 0 skips at `6129189d4ce5606846b5bc317366e4118913adbb`, closing contact/CRM acceptance. | Open: agent-store/outcome `createAgentRecord` callers and HTTP owner proof, channel-create/`canPlaceChannelInTeam`, channel-agent authority fallback, project-directory profiles, project-task-update org-admin and final reader gates. |
| Worker transport | Integrated transport `0fc614980e` prepares live scope before transactions, checks subject/status/epoch rather than ambient org/team metadata, and uses true-bound-from-birth fixtures with distinct IDs and no copied memberships. | Recipient/PA/trigger/DeepWater behavior passed 110/110, worker build/typecheck 66/66 and lint passed. Later mail/client gate passed 207/207 with 0 skips and uncached normal Turbo 34/34 at root `bfc3d06bb4baed3fdc735235bb66ddcef674cdef`. Prepared-scope unit 10/10 and lifecycle 57 unique tests (API 33 + runtime 4 at `e063`, worker 20 at `135195`) passed; responder/MCP and combined CI closure remain separate. |
| Browser journeys | Real API/worker `test:e2e:agent-conversations` passed at `39a906f2b31fa6ff94bb3e94cd4feda40e2be032`. Changed-source `test:e2e:read-cache` passed desktop/phone at `7f5dfb7bc9981480186fbed9a68240b887ddee07`. Other historical journeys retain their reported revisions; they have not been rerun to reproduce unchanged evidence. | The full task-dialog journey and nullable-label journey passed at `726202d8f81542e00eec55db6fa7148021736b61`, including the session-retirement regression. The prior physical-click failure and its event/query trace remain preserved. Focused attachment screenshots at `39a906f2` and `a848b396` are historical visual evidence, not substitutes for the full journey. |
| Current compile and CI checks | Root independently passed normal API/team-admin build/typecheck 72/72 and API transport 74/74 with 0 skips at `4feae7e4fcd5a13b58b2d6f4ec802becc4f3cc2e`. Current browser-branch schemas passed 663/663 and normal Turbo typecheck 40/40 at `726202d8f81542e00eec55db6fa7148021736b61`; admin unit passed 2737/2737 at `494982973f34b2c351a93145c6fe75ca8140e6ba`. All unit tests had 0 skips. | These component proofs do not replace current combined CI. CI `6129189` reported worker DB 333/447 passed, 113 failed, 1 skipped; later fixture/source changes do not yet have a new complete CI result. |
