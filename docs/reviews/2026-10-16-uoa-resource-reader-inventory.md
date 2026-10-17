# UOA resource-reader cutover inventory

This review records the identity-authority reader changes across browser-cloud,
dashboard, MCP, model subscriptions, knowledge and agent visibility. Bound
organizations resolve current human membership and role through the canonical
runtime/UOA authority. Persisted references remain product attribution and
actual Nessie grants; unbound installs retain their documented local identity
path. A null live display name is unavailable, not a cue to reuse a local
profile copy.

Final closeout on 2026-10-17 records root's reported integration
`e8ed0343fbb7c2f03b15477e638646a4743b31d4` and browser code
`423514a78d57d24fd0809c6b33772eebfebb1742`, without merging root for metadata.
Work stopped at the human's instruction. WebsiteChat consumers are classified
below alongside the reviewed provider/private-resource changes.
Acceptance uses exact test revisions rather than the integration timestamp. The bound-executor proof passed
185/185 with 0 skips at
`a164903f0f81ffcfe85955bb6264da27e83be29a`. Migration `20261016150000` is
accepted at SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad`: authority and
root each passed pristine full-history 2/2 with 0 skips, and root also applied
all 625 migrations with normal deploy and 0 skips. Production has not been
migrated. A01 and release remain held for remaining owner, responder, read-model
and combined CI acceptance; the earlier valid hidden-system-team rejection is
superseded. The merged domains source includes `916ccdb186`. Domains separately passed
ordinary knowledge 238/238 with 0 skips and normal Turbo 7/7 at `af356`; raw
proof is `api-domains-knowledge-af356-test.log`. That does not establish other
reader families' outstanding behavioral proof.

## Package coverage

| Area | Current behavior | Classification |
| --- | --- | --- |
| Browser cloud | Session, login, cookie and private-home operations verify the exact selected team with current runtime authority; UOA reads are prepared before transactions and rechecked inside them. | Browser account/session rows and user/team/project/channel shares remain Nessie-owned. The local `OrganizationMember` read in `connection-directory.ts` is only reached for a runtime `local` entitlement. |
| Dashboard | Actor standing, dashboard membership and attachment visibility use live UOA authority for bound tenants and the exact project/team boundary. Reused entitlements must match organization, reader and selected team; configured UOA cannot fall back to local rows in an unbound tenant. | Dashboard records, project/channel grants and private-agent custody remain product-owned. |
| MCP manage | User access takes current selected-team identity; bound role/team membership comes from UOA while projects/channels remain actual Nessie grants. App-connect and recovery paths carry admitted or explicitly stored identity. A recovery offer skips only explicit denial; unavailable or unexpected authority errors propagate to retry. Bound DeepCRM notices enumerate current org administrators intersected with the exact team via `listNotificationOrganizationAdmins`. | MCP installations, credentials, tool grants and product scope grants remain local. Unbound local organization/team membership remains supported only when UOA is not configured. A missing bound request identity fails closed. |
| Model subscriptions | Subscription reads and spend/credential admission check current owner standing through runtime; API callers supply request identity and server-owned workers use the explicit stored-identity mode. | Subscription ownership, credential pointers and agent grants are product data, not UOA membership copies. |
| Knowledge | Spreadsheet operation rows persist actor type and stable author reference, not a profile name; `SpreadsheetAppliedBatch` names are nullable live projections, and default comments do not persist human names. Bound space user grants use a frozen exact-team validator prepared before the transaction and consumed/rechecked inside it. | Page/space/project/channel grants and agent names remain product-owned. `space-viewer.ts` obtains `uoaMembershipVerified` only from canonical live entitlements, with a separate local branch. |
| Agent visibility | `buildOwnedAgentWhere` no longer depends on the removed membership relation. Bound callers supply verified-live provenance; local visibility requires an active same-org member in an unbound organization. API list/page/detail and create/update/avatar/bind responses hydrate owner state and name from the current selected-team roster after writes complete. | `api/src/services/private-agent-conversations.ts` derives verification from `resolveLiveEntitlementDecision` and separately verifies the selected team. Private-agent ownership and product access remain intact. |
| API identity projections | `/me`, message list/activity, knowledge anchor labels, user-directory reads, DM recipients, agent owners and selected-team project membership use live UOA data or stable principal references; local profile/membership branches stay separate. Human roster reads pass the admitted actor and identity; background operations must opt into stored identity explicitly. | The prior inventory named calls, voice, board-source, browser-cloud, funding, agent-card, alert, Comms and membership readers. Agent create/update/avatar/clone now prepare exact-team owner authority, recheck it inside writes, and hydrate owner state from current profiles; root’s owner API and PA-owner worker checks have passed, while remaining package callers and combined acceptance stay open. The API reader/writer audit and post-migration gates remain open; API domain work still owns channel-create, channel-agent authority, project-directory and project-task-update acceptance. |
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
| `read-cache-policy.ts`, `read-query-cache.ts`, `TeamQueryProvider` | Sensitive read persistence requires both server `providerId: local` and `providerType: local-bootstrap`. UOA, OIDC, SAML, custom, missing and unknown provenance fail closed. Stable scope IDs address storage; the separate in-memory `sessionEntitlementKey` resets queries when live admission changes. | Existing policy, lifecycle and storage tests cover retirement of all prior v1/v2 snapshots, initial local admission, exact current-key retention and authored-draft preservation. Full read-cache desktop/phone journey passed at `7f5dfb7bc9981480186fbed9a68240b887ddee07`; the later policy-comment correction changes no scope or persistence behavior. |
| Board reads and snapshots | Full `taskKeys.forBoard` results carry current authority/profile fields and are never persisted. `taskKeys.boardCards` is the distinct product projection. | Keep the full DTO query contract and projection tests; a schema change must not make the full query eligible for storage. |
| Messaging and attachment consumers | `message-records.ts` owns `ThreadMessageRecordSchema`; `attachments.ts` owns the sole `AttachmentRecordSchema`. API serialization, client-core and admin infer their public shapes. Email linkage, thumbnail fields and attachment metadata remain explicit. | Shared `MessageAttachments`/`AttachmentViewer` serve task comments and messages. The full task-dialog journey checks physical comment editing, safe external links, PDF download, image viewing, route Back and drafts. |
| Team and project-member consumers | `team-directory.ts` owns `TeamDirectoryRecordSchema`, including nullable member count, external management and call availability. Domains' `ProjectMemberRecordSchema` owns nullable current human labels; the admin project-members facade parses that schema. | `ProjectPeopleSection` retains the product membership and its controls when a current label is absent. `MemberUserRow` uses the existing translated unnamed-member fallback; no local profile lookup is added. |
| Comms contact history and notices | Merge attribution keeps the stable actor ID. A nullable current label uses the existing neutral short-ID presentation in both history and the translated notice. | A missing current profile never deletes a merge record or its Unmerge control. |
| Comms overview queue | Assignment is determined by the assignee record, not by availability of its current label. The existing avatar and label use a neutral short ID for an assigned person without a label. | Only a null assignee means Unassigned. The phone keeps the accessible label with the existing compact layout. |
| Browser-cloud private homes | Personal browser state belongs to a canonical one-person home in its owning team. A supplied selected team must match that team even when the person belongs to both. | Ordinary package DB tests use stable principals plus genuine unbound local memberships. That local fixture proof does not replace bound request/provider or worker-call-site acceptance. |
| WebsiteChat admin widget and lifecycle | The admitted actor and exact selected team prepare current team/CRM labels outside locks. Stable CRM IDs survive a missing label. PATCH consumes canonical authority after the endpoint lock, rechecks epoch/admin/manager standing and retains revision CAS. Create/rekey/remove carry the same authority. Support passes a prepared owner roster to the existing writer and retries incomplete canonical documents before enabling replies. | Bound-from-birth HTTP fixtures include real lock-wait revocation, strict refusal/outage/500 mapping and no identity copies. Final gate scope and remaining shared handoffs are recorded in the WebsiteChat acceptance section. |
| WebsiteChat public config and replies | An active configured widget grants only its exact team's hierarchy label through `readUoaOrganizationTeam`; origin/key/activity are rechecked after provider I/O. Anonymous conversations never open a private roster. Bound human replies retain their message and author references with null public names; agent names and visitor input stay separate. Automatic responder status uses its recorded grantor's current exact-team standing and product manager grant, without opening a private roster. | Root c28 includes the shared nullable-label parser. Full admin desktop/390px and widget rendering proof is recorded below; current HTTP checks remain distinct from the earlier provider proofs. |

### WebsiteChat final acceptance and outstanding consumers

Artifacts are preserved on Maxis and Minis under
`C:/Users/ondre/.codex/artifacts/nessie-api-architecture-20261017/browser-closure-astra/`.
These are completed historical commands, not commands started during closeout.
All Turbo runs used the normal prerequisite graph, exported migrated database,
UTC and synthetic string-valued encryption ring, concurrency 1 and a 5 GiB heap.

| Exact source and command | Result and artifact |
| --- | --- |
| `423514a78d57d24fd0809c6b33772eebfebb1742`: `pnpm exec turbo run build --filter=@nessie/api --concurrency=1` | Existing build finished 37/37, 4 cached, 5m0.024s; `browser-423514a78d-api-build.log`. Its normal retained browser DB deploy reached 629; `browser-423514a78d-migrate.log`. Scoped lint passed. |
| Same source: `pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/client-core --filter=@nessie/website-chat --concurrency=1` | Partial log only, no terminal summary or pass: `browser-423514a78d-types.log`. The existing queued launcher was stopped to prevent further gates. Later fixture/HTTP/schema verification is not claimed. |
| `cfd37f86792f51f3359acd61f19318835ec90852`: the normal API build and combined typecheck commands above | 37/37 and 41/41 respectively; `browser-cfd37f8679-api-build.log` and `browser-cfd37f8679-types.log`. The focused compiler reported 0 diagnostics for seven selected roots. Its actual options, ambient declarations and roots are retained in `browser-cfd37f8679-fixture-manifest.json` with `check-website-fixtures-v3.cjs`. |
| Same cfd source: `pnpm exec turbo run test:private-resource-authority --filter=@nessie/api --concurrency=1` | 134/134, zero failures/skips/cancellations; normal Turbo 37/37. `browser-cfd37f8679-private-resource.log`. This includes the fresh API pairing receipt adapter, not the package writer's final lock proof. |
| Same cfd source: `pnpm exec turbo run test:website-chat-public --filter=@nessie/api --concurrency=1` | 30/30, zero failures/skips/cancellations; normal Turbo 37/37. `browser-cfd37f8679-website-public.log`. Later delegated-responder/null-hierarchy changes remain unverified. |
| Same cfd source: `pnpm exec turbo run test:website-chat-admin --filter=@nessie/api --concurrency=1` | Red: 16 passed, 3 failed, zero skips/cancellations; normal Turbo 36/37. `browser-cfd37f8679-website-admin.log`. Two PATCH status failures and bound Support failure remain the last executed HTTP evidence. The lock-wait epoch refusal and retained-agent recovery cases passed. |
| Same cfd source: `pnpm --filter @nessie/admin test:e2e:website-chat` | Full desktop/390px journey passed, 35 screenshots; `browser-cfd37f8679-admin-e2e.log`. Existing physical creation, settings, preview and nullable-label controls were exercised. This HTTP-mocked flow does not substitute for the red real HTTP gate. |
| `f455bdd5b2666e4fa2b0c324e4fae4307d8897ae`: ordinary admin/schema/widget units and `pnpm --filter @nessie/website-chat shots` | Units 2738/2738, 671/671 and 35/35, zero skips/cancellations, normal Turbo 13/13; `browser-f455-units.log`. Widget rendering passed with 29 captures; `browser-f455-widget-e2e.log`. |

Inspected screenshots retain their source directories:

- `website-admin-cfd37f8679/desktop-page-unavailable-labels.png` (1280px).
- `website-admin-cfd37f8679/phone-page-unavailable-labels.png` (390px).
- `website-admin-cfd37f8679/phone-page-unavailable-preview.png` (390px).
- `website-widget-f455/unavailable-labels-light-desktop.png` and
  `website-widget-f455/unavailable-labels-light-phone.png`.

The final classified gaps are current WebsiteChat receipt/public-responder HTTP
acceptance, Support publication's injected UOA transport handoff, and the
package pairing writer's rerun after c275. The changed memory/DeepWater/core
fixture rerun and semantic probe remain open with Domains; broader context
failures remain with Transport. Root's 5e worker 2553/2553 and Transport's
373a identity/Meta 33+26+20 passes are accepted only for their scopes. Root CI
5e still has 110 API failures, 12 worker DB1 failures and 31 worker DB2 failures.
The [final closeout register](2026-10-16-api-architecture-review.md#final-closeout-evidence-and-holds)
records exact counts, raw hashes, the preserved local migration incident and
the unverified corrections. No further verification or code repair was started
at closeout; A01, remaining A05 review, combined CI and release remain held.

The admin nullable-label journey is a local headless gate, outside ordinary
unit tests and CI. It renders the real project-member, contact-history/notice
and inbox components through their facades at desktop and 390px widths. It
does not substitute a copied directory for a missing current profile. No new
product strings or alternate overlay framework are introduced.

### API browser/session consumer inventory

| Consumer | Authority and ownership | Acceptance boundary |
| --- | --- | --- |
| Conversation browser choice and agent browser page | Admitted UOA identity and exact selected team reach the canonical browser predicates. Missing bound identity cannot fall through to a team-store default. | Bound HTTP/DB coverage includes a real private-agent home, another-team refusal, removed binding and current labels remaining absent from durable identity rows. |
| Direct browser reads, session details and control claim | The canonical live exact-team predicate replaces the unconditional local `TeamMember` prerequisite. A claim receives the actor identity and selected team. | Native membership fixtures retain their local path; bound fixtures have distinct external/local IDs and no organization/team membership copies. |
| Canvas frames and human input | Frames retain the before/after audience check. Input authenticates and prepares a canonical receipt before the browser lock, then consumes it against current binding, private home, tool grant and lease. | Existing physical transport race tests remain; database checks cover binding epoch change and receipt expiry without I/O under locks. Unknown errors remain 500 at HTTP boundaries; known outages remain 503. |
| Control hand-back and viewport writes | Hand-back first resolves the session in the selected team. Live viewport writes use the session lock and prepared receipt; durable viewport writes recheck team authority in their transaction. | A prior lease or stable principal is not a durable authorization. |
| Cookie-import create/status/cancel | Human requests use the selected team; the canonical private home, agent grant and personal connection remain mandatory. | An offer is product intent, not a membership copy. |
| Cookie-import daemon poll/upload | A valid signed executor call selects its pending offer. Outside the executor lock, the recorded actor/team resolve current stable subject/binding and a canonical receipt. A second signed admission compares the same delegation before consuming it. | No ambient active-team predicate, fake receipt, renewed receipt TTL or provider I/O under the lock. Signed replay remains fenced by the pending/importing transition. |
| Browser sign-in cards and outcome waits | API fixtures seed genuine local principals before owned product references. Shared responder implementation remains transport-owned. | The normal finance-browser gate passed API 55 + worker 32 with zero skips at source F below. The earlier worker owner-principal fixture failures are superseded by that execution proof. |
| Browser connection management | Existing organization/personal ownership and selected-team connection gates remain; the connection directory reads live runtime authority. | No provider-account acceptance is inferred from API fixtures or optional skipped live-provider tests. |

All `api/test/*browser*.test.ts` files run in the existing
`test:finance-browser` task. Its normal worker prerequisite remains in the
Turbo graph. `--continue=always` preserves a red prerequisite result while
allowing the API family to report its own result; it is not a bypass.

## Non-mail worker and runtime classification

This fourth-worker tranche owns non-mail worker unit/context fixtures, runtime
ordinary failures, and the browser login-card/secret-entry DB fixtures. Mail,
Clients/Gmail question/send/recovery, PA owner provisioning production and
other worker DB legs remain assigned elsewhere. CI `7c` recorded 77 worker
unit failures among 2548 tests, with zero skips; CI `4fe` recorded the prior
13 runtime failures. These are diagnostic baselines, not current pass counts.

| Reader/writer family | Authority and persisted data | Fixture and acceptance boundary |
| --- | --- | --- |
| Browser login cards and secure entry | Browser ownership points to a stable organisation principal; selected-team access and the real private home remain separate checks. | Genuine local fixtures now seed `OrganizationPrincipal` before the owned agent and explicit local membership. Normal finance-browser passed worker 32 + API 55, zero skips, at `110222ca477f188ac49db5cfdb8988dc9498f289`. |
| Kelpie job creation, receipt, image and resume | Job rows retain stable owner subject, agent, team, run and device references. The low-level job writer consumes an already admitted scope; the worker separately reads current UOA authority. | The shared fixture is bound from birth with distinct local/external IDs, null profile/hierarchy labels, zero copied organisation/team memberships and a canonical private home under its real team's root. Worker image/resume uses the canonical UOA parser/I/O seam; it does not convert a populated local tenant. Runtime and worker image/resume coverage passed in the ordinary runs recorded below. |
| Private ticket work | Current owner/team standing, private-home custody and durable task/trigger/run lineage all constrain access. A principal reference alone grants nothing. | The real local fixture seeds a separate attribution principal and retains real local team/project membership. Existing grant removal, deactivation, trigger disablement, mismatched task and configured-UOA refusal assertions remain. |
| Billing origin | A captured immutable run origin carries stable external subject/org/team references; child/replay checks compare the admitted root. | Bound anchor labels are null. The fixture preserves wrong-owner, sibling-team, replay and direct SQL immutability assertions. No billing production rule changed. |
| DeepCRM and tool disclosure | Only an admitted person's exact-team current roster supplies names; a refused run has no profile fallback. Disclosure still requires the original human author and the model's exact proposed-share judgement. | Local catalogue fakes implement the current team roster query. Refusal cases assert absence of stale names/subjects; disclosure contexts carry the actual actor and selected team. These catalogue units are not a new bound-provider acceptance claim. |
| Agent tools, workflows and dashboards | Tool contexts carry the real actor and selected team into the shared live authority boundary. Only explicit unbound fixtures use local membership/role reads. | Local fixture models include current organisation provenance and active membership. Demotion, deactivation, private destination and policy refusal assertions remain. Production provisioning and agent-placement ownership remains with transport. |
| Executor cancellation | Canonical request authority is prepared before command creation; durable stop/pause flags and command receipts determine cancellation. | The local dispatch fixture supplies its actual human authorization and team membership. It never fabricates a receipt or treats stable attribution as entitlement. |
| Push recipients and sender display | Current team entitlement narrows structurally addressed recipients; names come from the current roster while preferences and endpoint claims remain product data. | Shared local fixture observes exact team/user queries, separates team membership from channel membership, and returns current roster labels. Retry cases use that same fixture; their retry counts and outcome assertions remain intact. |

The Agent Designer's `agent_update` adapter now passes its admitted
`member.teamId` into `updateAgentRecord`; omitting it made the canonical writer
find no agent after an authorized read. The genuine-local DB regression also refuses a
sibling-team edit by an organisation owner and checks the row is unchanged.
The runtime replay/retention split preserves its existing production rules. A source fix or successful build does
not close an ordinary suite. Excluded mail failures remain visible in the full
unit run.

At `6fdc328ea03d93322cad0b81610511fffc27ee73`, the ordinary runtime suite
passed 819/819 with zero failures, skips or cancellations on Maxis:
`pnpm exec turbo run test --filter=@nessie/runtime --concurrency=1 --force`.
All three Turbo tasks executed, in 32.816 seconds. The raw log is
`browser-closure-6fd-runtime.log` on both hosts. This closes the runtime
fixture failures, including bound Kelpie roots, private-ticket attribution and
immutable billing origins. The separate ordinary worker run at
`4daa2f1c53e0e47e91c491bef85eec4b35fe753c` passed 2547/2549 tests with
zero skips or cancellations. Every owned non-mail case passed, including the
new cross-team Agent Designer regression and exact-team push recipients.
The two historical failures were both in transport-owned `worker/test/email-account-tools.test.ts`:
account listing at line 116 and the Slack-account refusal at line 134. Their
Prisma fake lacks `organization.findUnique`, so live authority lookup fails
before those assertions. That whole unit gate was red: Turbo 33/34,
33 cached, 7m5.285s, exit 1. Command: `pnpm exec turbo run test:unit
--filter=@nessie/worker --concurrency=1`; raw log:
`browser-closure-4daa-worker-unit.log`.

At that same `4daa` source, normal `pnpm exec turbo run build typecheck
--filter=@nessie/worker --filter=@nessie/runtime --concurrency=1` passed
66/66 tasks, 64 cached, 38.668s; both worker build and typecheck executed.
Scoped ESLint passed all 36 changed TypeScript files with zero warnings.
Logs: `browser-closure-4daa-build-typecheck.log` and
`browser-closure-4daa-lint.log`. Seven-language translation lint passed at
`e631e0ab85f45c7dddb83bde4e392288d159ee89`; the later change only corrects
unit-query observations. The earlier `e5a`, `6fd` and `e631` red logs remain
preserved. This is not a green whole worker suite or combined CI result.

## Browser branch verification

Runs below used actual Maxis, the owned verifier and the retained private
SQL97 database through tunnel 55461. Every remote process exported
`DATABASE_URL`, `NODE_OPTIONS=--max-old-space-size=5120` and
`TURBO_CONCURRENCY=1`. The `494` ordinary package run and initial `87d`
API run used `TURBO_FORCE=true`; later API runs reused unchanged prerequisite
builds through normal Turbo. No database,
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
| `486540d212b8467c799edd13c6675b0882079b35` | `pnpm --filter @nessie/admin test:e2e:task-dialog` | Full desktop/390px journey passed after bounding the held-refresh deadline and adding unconditional route/release cleanup. Physical Comment actions / Edit assertions remain. No numeric test count is emitted; no scenarios were skipped. Scoped harness ESLint passed. | `browser-closure-486-task-dialog.log`, `browser-closure-486-lint.log` |
| `aade2f8d6c2bd76864b89b29d995ceced5315a1b` | `pnpm exec turbo run typecheck --filter=@nessie/api --concurrency=1`; `pnpm lint:api-architecture`; `pnpm lint:translations` | Typecheck 36/36 normal Turbo tasks, 35 cached. Architecture: 0 service ownership edges, 0 value-cycle components. All seven translation locales passed. | `browser-closure-aade-typecheck.log`, `browser-closure-aade-architecture.log`, `browser-closure-aade-translations.log` |
| `84e333ae18dec45b82aafe31cf701f490d4e4781` | `pnpm exec turbo run test:finance-browser --filter=@nessie/api --concurrency=1 --continue=always` | API 55/55, 0 failures/skips/cancellations, including real bound DB/HTTP and signed daemon import. Worker prerequisite 22/32 passed, 10 failed, 0 skips/cancellations. Whole Turbo remains red: 36/37 tasks, 35 cached, 2m51.222s, exit 1. | `browser-closure-84e-api-browser.log` |
| `84e333ae18dec45b82aafe31cf701f490d4e4781` | Scoped `pnpm exec eslint` over the 17 changed TypeScript files since `486540d212`, with `--max-warnings=0` | Passed, exit 0. The only change after the `aade` typecheck is the test payload's required protocol version. | `browser-closure-84e-lint.log` |

The historical ten worker prerequisite failures were owner-principal foreign-key
failures in the local browser login-card and secret-entry fixtures. The fourth
worker now owns those two files and seeds stable `OrganizationPrincipal`
attribution before owned agents, separately from genuine local membership.
At `110222ca477f188ac49db5cfdb8988dc9498f289`, the normal finance-browser
task passed: worker 32/32 and API 55/55, zero failures, skips or cancellations;
Turbo 37/37, 35 cached, 3m27.428s. The preceding normal worker build passed
33/33 (32 cached). Logs: `browser-closure-110-finance-browser.log` and
`browser-closure-110-worker-build.log`. The earlier red logs remain preserved.

The bound API fixture records actual transaction query events and rejects UOA
fetches during them. It proves exact-team HTTP reads and claims, canonical
one-person homes, binding removal, revocation/outage distinction, receipt epoch
and expiry checks, signed import polling/upload and replay refusal, unknown
HTTP 500 behavior, and zero bound membership/profile copies. External provider
import I/O uses a typed seam; this does not claim a live Browserbase import.
Earlier failing logs `browser-closure-87d-api-browser.log`,
`browser-closure-2b8-api-browser.log` and `browser-closure-aade-api-browser.log`
remain preserved. Their API fixture failures are superseded by the exact `84e`
pass; their worker prerequisite failures are superseded by the exact `110222ca` pass.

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
The later full run at `486540d212` also preserves and visually verifies
`browser-closure-486-task-dialog\64-comment-menu-1280.png` and
`browser-closure-486-task-dialog\64-comment-menu-390.png`. It changes only
harness deadline/cleanup behavior, not the production overlay or renderer.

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

## Earlier accepted checkpoints and their scope

| Gate | Result | Still open |
| --- | --- | --- |
| Bound executor | 185/185, 0 skips at `a164903f0f81ffcfe85955bb6264da27e83be29a`; distinct local/external IDs, no copied memberships, Team A allow, Team B deny, revocation and outage. | This proves the executor seam, not all A01 readers. |
| Membership migration | SQL blob `97b1342e8fbf44b03fc20f81aa964e240f76efad` admits only the same-org hidden-system-team exception with a real non-system bound owner; all other malformed/system-owned rows remain refused. | Authority and root each passed pristine full-history 2/2 with 0 skips. Root independently applied all 625 migrations through normal deploy with 0 skips. No production migration has run; release remains held for consumer acceptance. |
| Calls | Persisted-call DB proof 3/3, live/pending proof 12/12 and normal Turbo proof 36/36 passed on the call owner's source; root independently passed 3/3 and 12/12 at `1d60`. | Incoming-call headless journey passed at exact root SHA `6129189d4ce5606846b5bc317366e4118913adbb`; API, worker, browser-cloud and read-model acceptance remain separately tracked. |
| API browser/session family | All 13 `api/test/*browser*.test.ts` files passed 55/55 with 0 skips/cancellations at `84e333ae18dec45b82aafe31cf701f490d4e4781`; normal API typecheck passed 36/36 at `aade2f8d6c2bd76864b89b29d995ceced5315a1b`. | Normal finance-browser passed worker 32/32 and API 55/55 at `110222ca477f188ac49db5cfdb8988dc9498f289`, zero skips/cancellations, Turbo 37/37. The separate owner-session fixture family and combined CI retain their own acceptance gates. |
| API identity readers and writers | Live UOA readers and selected-team identity handoffs are integrated. API clients identity passed 30/30 with 0 skips at `6129189d4ce5606846b5bc317366e4118913adbb`, closing contact/CRM acceptance. | Root owner PUT passed 1/1 with 0 skips and normal Turbo 73/73 at `ff2ee6cd`. Root later passed API Clients 38 + team-admin 24 = 62 with zero skips at `e03ffe07b03202698c6b7c378873ade3bb66d85c`, normal Turbo 74/74 (70 cached). Remaining package callers, responder/read-model gates and combined CI remain open. Current overview members retain `userId: null`, UOA subject and live nullable label; assignment requires a separate stable principal and product grant. |
| Worker transport | Integrated transport `0fc614980e` prepares live scope before transactions, checks subject/status/epoch rather than ambient org/team metadata, and uses true-bound-from-birth fixtures with distinct IDs and no copied memberships. | Recipient/PA/trigger/DeepWater behavior passed 110/110, worker build/typecheck 66/66 and lint passed. Later mail/client gate passed 207/207 with 0 skips and uncached normal Turbo 34/34 at root `bfc3d06bb4baed3fdc735235bb66ddcef674cdef`. Prepared-scope unit 10/10 and lifecycle 57 unique tests (API 33 + runtime 4 at `e063`, worker 20 at `135195`) passed; responder/MCP and combined CI closure remain separate. |
| Browser journeys | Real API/worker `test:e2e:agent-conversations` passed at `39a906f2b31fa6ff94bb3e94cd4feda40e2be032`. Changed-source `test:e2e:read-cache` passed desktop/phone at `7f5dfb7bc9981480186fbed9a68240b887ddee07`. Other historical journeys retain their reported revisions; they have not been rerun to reproduce unchanged evidence. | The full task-dialog journey and nullable-label journey passed at `726202d8f81542e00eec55db6fa7148021736b61`, including the session-retirement regression. The prior physical-click failure and its event/query trace remain preserved. Focused attachment screenshots at `39a906f2` and `a848b396` are historical visual evidence, not substitutes for the full journey. |
| Current compile and CI checks | Root independently passed normal API/team-admin build/typecheck 72/72 and API transport 74/74 with 0 skips at `4feae7e4fcd5a13b58b2d6f4ec802becc4f3cc2e`. Browser-branch schemas passed 663/663 and normal Turbo typecheck 40/40 at `726202d8f81542e00eec55db6fa7148021736b61`; admin unit passed 2737/2737 at `494982973f34b2c351a93145c6fe75ca8140e6ba`. All unit tests had 0 skips. | The historical CI diagnostic baseline is `ci-4fe-api1.log`, `ci-4fe-api2.log`, `ci-4fe-api3.log` and `ci-4fe-other-packages.log`: API shards reported 473 failures and 11 cancellations across all owners. Later focused fixes and passes do not establish a green combined CI run. |

Authority separately reported auth-refresh 67/67 with zero skips and normal
Turbo 36/36 at `ee122f09c755e8a6d04f9bc6597d1e99e3f2fd98`: recovery
uses the same presented cookie, a fresh roster and a deterministic upstream
successor. Root subsequently accepted refresh 67/67, zero skips, with normal
Turbo 73/73 at `0e407d8b3e224fdb605a5b22f1cf9fccb2f91c1e`. The separate
signed-in-account route uses the same cookie’s validated roster; owner 113
passed 114/114 with zero skips and normal prerequisites 36/36. Root independently accepted b107 114/114 with zero skips and normal Turbo 73/73. Final combined gates remain open.

### Typed fixtures and responsibility boundaries

The browser HTTP fixture uses canonical branded tenant IDs, a resolved dedicated
encryption ring and a typed user-actor predicate. The agent-config fixture
constructs a complete runtime context, owns its realtime transport/pool and
uses a fully typed refusal model. Stable local attribution and current local
membership remain separate. The exact-team `agent_update` regression stays in
the ordinary worker suite. Focused compiler evidence must include API ambient
declarations and the selected fixture/test roots: normal source tsconfigs exclude them.

Replay reads and retention are owned by `realtime-replay.ts`; transport still
owns connection recovery and publication. Retention retains its server-clock
cadence, cluster lock and per-instance probe throttle. Denial audit construction
has one worker module, called by the same authorization gate. Browser storage
fixtures and scenario files retain all 32 Postgres cases across account/session,
control, reset, tabs and lifecycle. Budget dispatch retains all 12 cases; Channels
menu scenarios retain all 39. The task-dialog entry point retains its 175
assertions and physical-click ordering. These are preservation checks, not
execution proof for the split source.

Root’s independent identity-reader run at
`eb2a7589d0e66435b31fd83213cd491d2de5141d` passed 107/107 with zero skips,
normal API/worker build/typecheck 73/73, 70 cached, 5m8.495s; raw log
`root-identity-eb2.log` has SHA256
`548EF2DBCD0799F9FA73C3B96736C0181B36B05F4BF0852AA020FC379AF8C3D2`.
The newer domains diagnostic API run at d9 reported 3,396/3,701 passed,
296 failed and 9 skipped. Transport owns the remaining mail/question/receipt,
newsletter sender/footer and contact-linker label corrections. Root later accepted the newsletter/contact family at 476 (166/166, zero skips);
the old d9 full-suite result remains diagnostic, not a current combined pass. A01, remaining A05 callers and release stay held.


### Typed-fixture and split verification

All following execution ran on actual Maxis in the owned verifier with the
retained SQL97 database through tunnel 55461. Each process exported
`DATABASE_URL`, `TZ=UTC`, the dedicated synthetic encryption ring, a 5 GiB heap
and Turbo concurrency 1. Normal dependency tasks stayed enabled. No native
build, new server, database reset or migration-journal change was made. Raw
logs are under the artifact roots above on both hosts.

Source **F** is `fd27b2dd9fd3cfc8c3cb7cac351fe9d43ac09fae`.
Source **D** is `daf7902da45c176fce0794dbd92e49a98a561450`; its only code
difference from F exports/imports the existing provider-failure fixture in the
split browser recovery test. Production source is identical.

| Source | Exact command | Result and raw log |
| --- | --- | --- |
| `fd531749e41a971765fc9622a8f0bedba5e04ded` | `pnpm exec turbo run build typecheck --filter=@nessie/api --filter=@nessie/worker --concurrency=1` | 72/72 tasks, 18 cached, 9m2.072s; `browser-closure-fd531-build-types.log`. |
| F | `pnpm exec turbo run build --filter=@nessie/worker --concurrency=1` | 33/33 tasks, 7 cached, 3m10.082s; `browser-closure-fd27-worker-build.log`. |
| F | `pnpm exec turbo run test:customer-provider-authority --filter=@nessie/api --concurrency=1` | **Red: 164/166 passed, 2 DeepCRM failures, zero skips/cancellations**; Turbo 35/36, 35 cached, 6m35.605s; `browser-closure-f8b158-customer-provider.log`. All customer-import and HubSpot cases passed. |
| `pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/client-core --concurrency=1` | 40/40 tasks, 11 cached, 4m42.099s; `browser-closure-fd27-typecheck.log`. |
| F | `node C:/Users/ondre/.codex/artifacts/nessie-api-architecture-20261017/check-a05-fixtures.cjs` | API 0 + worker 0 targeted diagnostics; `browser-closure-fd27-fixture-types-focused.log`. |
| F | `pnpm exec turbo run test --filter=@nessie/runtime --filter=@nessie/browser-cloud --filter=@nessie/admin --concurrency=1 --continue=always` | Runtime 819/819 and admin 2737/2737, zero failures/skips/cancellations. Browser-cloud 129 passed, 1 failed, 7 optional provider skips, zero DB skips. Whole Turbo **11/12 red**, 8 cached, 2m57.924s; `browser-closure-fd27-packages.log`. |
| D | `pnpm exec turbo run test --filter=@nessie/browser-cloud --concurrency=1` | 130 passed, 0 failed/cancelled, 7 optional external-provider skips, **0 DB skips**; Turbo 4/4, 3 cached, 1m50.114s; `browser-closure-daf790-browser-cloud.log`. |
| F | `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs ui test/finder-dialogs.test.ts test/context-menu.test.ts` | 30/30 local rendering/interaction tests, zero skips/cancellations; `browser-closure-fd27-finder-ui.log`. This is not headless browser proof. |
| F | `pnpm exec turbo run test:finance-browser --filter=@nessie/api --concurrency=1 --continue=always` | Worker 32/32 + API 55/55, zero failures/skips/cancellations; Turbo 37/37, 35 cached, 3m26.956s; `browser-closure-fd27-finance-browser.log`. |
| F | `pnpm exec turbo run test:tool-authorization --filter=@nessie/worker --concurrency=1` | 42/42, zero failures/skips/cancellations; Turbo 33/33, 32 cached, 41.824s; `browser-closure-fd27-tool-authorization.log`. |
| F | `pnpm exec turbo run test:unit --filter=@nessie/worker --concurrency=1` | 2547/2549, zero skips/cancellations; whole Turbo **33/34 red**, 33 cached, 7m45.366s. Only `email-account-tools.test.ts` account listing and Slack refusal fail before their assertions because its fake lacks the current organisation lookup; `browser-closure-fd27-worker-unit.log`. |

The focused compiler loads the actual API/worker tsconfig options, resolves real
imports and includes API `src/types/fastify.d.ts`. It checks syntactic/semantic
diagnostics for the browser-bound fixture and agent-config fixture/test roots,
plus configuration/global diagnostics. Normal source compilation above covers
implementation files. The initial probe that requested diagnostics for all
transitive implementation files exhausted its 5 GiB heap; the failed log
`browser-closure-fd27-fixture-types.log` is retained. No heap increase, fake
ambient declaration or fixture type suppression was used.

The source-F browser-cloud failure was the split recovery test's missing
`fakeClient` import; its strict expected provider-failure assertion caught it.
Source D restores that fixture import/export and passes the ordinary package
gate, including the strict provider-failure case; scoped ESLint also passes
(`browser-closure-daf790-lint.log`). The source-F whole package result stays
red in the record.

Scoped TypeScript ESLint, explicit harness JavaScript no-undef lint,
`pnpm lint:test-globs`, `pnpm lint:admin-layers`,
`pnpm lint:navigation-surfaces`, `pnpm lint:translations` and
`pnpm lint:markdown-structure` passed at F. Translation lint covered all seven
locales; Markdown covered 959 documents. Test-glob lint found 3029 covered
tests across 42 packages, with its existing Vitest/spreadsheet discovery limits.
The corresponding `browser-closure-fd27-{lint,harness-lint,test-globs,admin-layers,
navigation-surfaces,translations,markdown-structure}.log` files are retained.

The full diff from main `69301bcc43` has 280 owned changed code files, with
zero above 500 physical lines (`browser-closure-fd27-cap.log`). The audit
includes admin, browser-cloud, runtime, API browser/session files, non-mail
worker unit/context files and the two owned browser DB fixtures. Other owners'
`board-source-sync.ts`, PA `tickets.ts` and `ticket-trigger-dispatch.test.ts`
remain over the cap and were not edited here. The split preserves 83 test
declarations across browser storage/tabs/lifecycle, budget dispatch and Channels
menus, plus all 175 task-dialog assertions.

The historical `browser-closure-fd27-headless-prerequisite.log` records zero
browser cases while the prior server restriction applied. That restriction was
revoked. At `9254ed3b491d05b0c6d924b05c92584b16c750be`, actual Maxis
passed the full `pnpm --filter @nessie/admin test:e2e:task-dialog` journey,
including desktop and 390px physical Edit, held refresh, retirement, attachments,
viewer and Back. The image/PDF/external rows and both menu screenshots were
visually inspected with no overlap/overflow. Log:
`browser-closure-9254-task-dialog.log`; screenshots:
`browser-closure-9254-task-dialog/{14-comment-attachment-renderers-scrolled,
15-phone-comment-attachment-renderers-scrolled,64-comment-menu-1280,
64-comment-menu-390}.png` under the durable artifact root on both hosts.

The full `pnpm --filter @nessie/admin test:e2e:identity-labels` journey
passed at `f8b158d0a17c44d854cd19b50a38002193c5a7cc` on actual Maxis at 1280px and
390px. It renders nullable project members, Knowledge access, contact history,
assigned queues and HubSpot team labels, and physically opens Finder Get Info
and cancels delete. All ten captures were inspected without clipping or overflow.
Raw log: `browser-closure-f8b158-identity-labels.log`; captures:
`browser-closure-f8b158-identity-labels/` under the durable artifact root on
Maxis and its `browser-closure-astra/` directory on Minis.

The prior `9254`/`64f47` missing-handler failures are superseded: the real list
host now receives the shared menu handlers. Their raw logs and failure PNG/HTML
remain retained. The `0b465` run passed Finder at both widths but stopped at an
ambiguous HubSpot test locator; the current check targets the named Team control.
No physical action or assertion was bypassed.


### Root 71 consumer acceptance

Root integration `71d684555d683475bdcd6e5f5966b7956f9dd043` includes the
email-account unit fixture correction and transaction-entry receipt checks.
Independent root evidence now accepts signed accounts 114/114 at b107, voice
41/41 at c330, label readers 2/2 at a2, knowledge 238/238 at 0ba and request
contracts 58/58 at 2e1, all with zero skips and normal dependency graphs. The
58-test result supersedes the historical root93 53/56; it does not establish
newsletter/contact/Meta caller acceptance. Exact SHAs, task counts, raw logs
and hashes are in the [architecture register](2026-10-16-api-architecture-review.md#root-71-accepted-gates-and-remaining-api-boundaries).

Root's d04 admission gate now passes 113/113, superseding c7f. The PA owner
fixture semantic probe at d966 has zero diagnostics. Newsletter/contact callers
passed 166/166 at 476. These close those focused criteria, with exact source,
commands and hashes in the [later root register](2026-10-16-api-architecture-review.md#root-deed-acceptance-boundary).
They do not close A01 or final API/CI acceptance.

### Combined ordinary worker gate

Actual Maxis source `8b08b6b28897374f9d1f56c3fd54994aa3b85422`
includes root 71's Transport email-account fixture correction. Command:
`pnpm exec turbo run test:unit --filter=@nessie/worker --concurrency=1`,
with `DATABASE_URL`, `TZ=UTC` and the synthetic ring exported. Result:
**2549/2549, zero failures, cancellations or skips**; normal Turbo **34/34**,
7 cached, 15m33.467s. Raw log `browser-closure-8b08-worker-unit.log` is
preserved on Maxis and Minis outside worktrees. This supersedes the two
email-account setup failures in the historical `4daa` and `fd27` runs.
Other worker DB legs, remaining caller review and final combined CI remain
separate acceptance criteria.


### Customer import and HubSpot authority closure

| Boundary | Current implementation and verification limit |
| --- | --- |
| Human admission | Bound fixtures start with distinct local/external IDs, null human/hierarchy fields, stable principals and product links. Canonical UOA transport/parser supplies current roles; ambient active-team metadata does not select authority. Revocation and outage have distinct assertions. |
| Product grants and import writes | Document access belongs to a genuine product project inside the selected team, with no grants copied onto team anchors. Existing private-source disclosure, ownership, row disposition, recovery and before-write refusal assertions remain. |
| HubSpot settings labels | The exact admitted team's current UOA label flows through the single nullable shared settings schema. Local names are used only for genuinely unbound teams. The admin keeps stable selection with its existing seven-language fallback. No label is written locally. |
| HTTP failures | Real HubSpot HTTP proof covers null/current labels, exact-team isolation, revoked team membership, 503 directory outage and unknown 500 errors without private error disclosure. |
| Fixture dependencies | The cleanup fixture names only its update capability; The new HubSpot authority and setup-route fixtures use typed forwarded dependencies. A focused compiler checks ten fixture/test roots with actual API options and `src/types/fastify.d.ts`. This is not a claim that every repository fixture has been audited. |

On actual Maxis at `0b465e22ec`, the normal focused provider gate executed
**166 tests: 164 passed, 2 failed, zero skipped or cancelled**; Turbo **35/36**,
4 cached, 10m52.183s. Raw log: `browser-closure-0b465-customer-provider.log`.
This supersedes the 7-failure `64f47` diagnostic for the import/HubSpot family;
the earlier raw log remains retained. The historical f8 rerun below
reproduced only the two classified DeepCRM failures.

At `f8b158d0a17c44d854cd19b50a38002193c5a7cc` on actual Maxis:

| Command | Result and raw log |
| --- | --- |
| `pnpm exec turbo run test:customer-provider-authority --filter=@nessie/api --concurrency=1` | **Red: 164/166 passed, 2 DeepCRM failures, zero skips/cancellations**; Turbo 35/36, 35 cached, 6m35.605s; `browser-closure-f8b158-customer-provider.log`. All customer-import and HubSpot cases passed. |
| `pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/client-core --concurrency=1` | 40/40 tasks, 38 cached, 1m11.542s; `browser-closure-f8b158-typecheck.log`. |
| `pnpm exec turbo run test:documents-menu-loading --filter=@nessie/admin --concurrency=1` | 21/21 tests, zero failures/skips/cancellations; Turbo 10/10, 8 cached, 5.992s; `browser-closure-f8b158-finder-unit.log`. |
| `node --max-old-space-size=5120 <artifact-root>/check-provider-fixtures.cjs` | Ten explicit roots, zero diagnostics, real API ambient declarations; `browser-closure-f8b158-provider-types.log`. |
| `pnpm --filter @nessie/admin test:e2e:identity-labels` | Desktop and 390px PASS, physical Finder actions and nullable HubSpot selection included; `browser-closure-f8b158-identity-labels.log`. |
| Scoped ESLint | 21 changed code files, zero errors; `browser-closure-f8b158-eslint.log`. |

The retained migrated database, `TZ=UTC`, synthetic encryption ring and bounded
5 GiB heap were exported for the normal Turbo runs. The headless harness used
only its owned canonical Vite server at 5467; readiness returned HTTP 200 with
`@vite/client`. No API server was needed for these HTTP-mocked UI journeys.
The full diff against main `69301bcc43` contains 300 owned changed code files,
zero above 500 lines (`browser-closure-f8b158-cap.log`).

**DeepCRM after root deed:**

The two f8 failures are historical. Domains' af0 source now transports canonical
notification authority into announcement delivery and removes the forbidden
bound-team name write from its fixture. Both `loadDeepCrmAgentTools` and
`loadDeepCrmToolGroups` hydrate current UOA labels through `readUoaTeamName`;
their single shared schemas admit null. The fourth worker's consumer changes
reuse the translated unavailable-name label in Access summaries and tool-picker
section titles, retaining stable team IDs and grant controls. The agent-tools
HTTP fixture exercises the canonical signed label transport and distinct
403/503/unknown-500 outcomes. At `bf331ab3c3f58fb561eee219ea4b0fb6dda7b023`, actual
Maxis passed the provider gate 166/166 with zero skips and normal Turbo 36/36;
schemas passed 663/663 and API/admin/client-core typecheck passed 40/40.
This supersedes the two f8 DeepCRM failures. Current selected-team browser verification passes at
`a4a59480dc5710ac5098eb4e805a16802b1b3986`, desktop and 390px, superseding the
retained first two-team copy assertion failure. The 12 captures include physical
DeepCRM picker controls and were saved outside the worktrees. Exact commands/log hashes are in the
[acceptance register](2026-10-16-api-architecture-review.md#current-provider-and-nullable-schema-verification).

### Executor, local inference and private resource classification

| Family | Authority and fixture boundary | Acceptance |
| --- | --- | --- |
| Executor lifecycle and conversation launch | A stable local principal attributes the executor owner; explicit local team membership separately admits the selected team. Revoke/remove and conversation-lease tests retain real routes and transaction assertions. | Passed within the 133/133 gate at `86809d826c`; separate package claim-lock handoff remains below. |
| Local inference prepare and shared resource | Local custodians and owned agents reference principals; local team membership remains separate. Owner-only model binding, cross-tenant attachment refusal, pause and revision checks remain. | Passed within the same gate, including the unchanged strict notification timing assertion. |
| Private agent conversations and nested references | Genuine local principals and memberships seed private owners; organization administrators gain no private audience. Product channels, grants and session references retain their own access checks. | Local routes/policy and the real bound current-roster home test passed within the same gate, with zero copied bound memberships. This does not prove a different child-list/read-model path. |
| Agent documents | The fixture's expected local owner predicate follows explicit unbound organization membership; it does not treat the stable owner principal as entitlement. The shared audience predicate still gates the home read. | Audience route tests passed within the same gate; this is not a claim of separate bound document-provider coverage. |

`@nessie/api test:private-resource-authority` runs these existing families with
normal Turbo build prerequisites, exported migrated database, UTC and synthetic
encryption ring. On actual Maxis at `86809d826c08478a2a337d0a7c9d80e842fe794a`,
all 133 tests passed with zero failures, cancellations or skips; normal Turbo
passed 36/36, 35 cached, in 8m33.335s. API build/typecheck passed 72/72, and the
sixteen changed API fixture/test roots had zero focused compiler diagnostics
with the real API options and ambient declarations. Raw commands, historical
red classifications and hashes are in the
[acceptance register](2026-10-16-api-architecture-review.md#executor-and-private-resource-acceptance).
No migration, bound membership copy or production privacy exception is part of
these fixture corrections. A01, remaining A05 callers,
current combined API/CI and release remain held.

The pairing read now requires the exact selected current team and keeps missing
labels nullable. Local and external stored team references resolve through the
same current authority without rewriting their identity. Its real bound HTTP
fixture has zero copied memberships or profiles. Root 5e contains the package's
required canonical receipt and exact selected/requested-team contract. API mutation
authority carries the admitted actor and prepares its opaque receipt immediately
before returning; options and machine-name reads retain their narrower read type.
Package consumption after both locks and its writer-race acceptance remain the
Authority owner's proof. The API read proof alone does not close that criterion.
