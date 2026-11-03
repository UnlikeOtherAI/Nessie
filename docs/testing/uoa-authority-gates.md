# UOA authority verification gates

Owning commands from the [focused gate catalogue](focused-gates.md). Export an
isolated migrated `DATABASE_URL` for every database-backed gate.

## Enterprise sign-in assurance

`test:enterprise-sso` on `@nessie/runtime` checks confidential assurance custody,
exact subject/organisation/team/epoch binding, expiry and revocation refusal,
corrupt ciphertext refusal and signed assertion propagation. It also checks raw
revocation signatures, tenant/scope binding, concurrent PostgreSQL receipts,
delayed-event validation, retry progress, and checkpoint-before-walk recovery.
It also verifies scoped endpoint/personal-grant revocation, preserves unrelated
organisations and shared computers, and retains historical receipt keys.
Run through Turbo
with `DATABASE_URL` exported. It does not establish full enterprise activation
readiness or the identity-authority migration.

`test:enterprise-sso` on `@nessie/api` covers exact-scope status/management
continuations, billing actor proof transport, existing refresh error behavior
and at-rest secret rotation. Runtime's same gate includes display-cache
invalidation and captured assurance lineage. These are local headless/unit
checks, not provider sandbox certification or full migration completion.

`test:authority-cutover` on `@nessie/api` runs the standalone migration-tool
PostgreSQL regression with `DATABASE_URL` exported. It checks redacted inventory,
reviewed-digest binding, conflict refusal, idempotence and preserved product
grants. The same gate covers reviewed orphan bootstrap-team retirement: exact
project ownership and UOA mapping, preserved channel/thread IDs and grants,
stale review refusal, foreign scope, unsupported references, local members and
retained original/queued authority conflicts. It requires generated Prisma and the migrated isolated database, and
loads no API or worker application graph. See [cutover](../standards/uoa-authority-cutover.md).

`test:enterprise-sso` on `@nessie/team-admin` checks automatic-rule original
assurance capture, per-request custody resolution after pacing, missing legacy
proof and revocation before writes, alongside grant-ledger retries. The worker's
same gate covers stable-author health alerts and pacing. The API gate also
covers live hierarchy, reference-only materialization, exact host disclosure,
refresh lineage and preserved product grants. All require exported `DATABASE_URL`.

### Executor person display after UOA authority cutover

Full executor/MCP consumer fixture verification uses
`pnpm exec turbo run test typecheck --filter=@nessie/executor-manage --filter=@nessie/mcp-manage --concurrency=1`
with an isolated migrated `DATABASE_URL`. Local-mode fixtures supply explicit
unbound organisation and stable-principal reads. Bound MCP fixtures prepare the
original actor through the application admission factory and encrypted custody;
raw or serialized actors and withdrawn custody must reach no connector.


`test:executor-identity` on `@nessie/schemas` also checks nullable coding-session
ticket authors; the admin gate preserves null through the computer view model.
Local headless `@nessie/admin test:e2e:computer-identity-labels` covers missing
computer owners and ticket authors at 390/1280. Existing `test:e2e:executor-detail
-- --identity-only` covers unavailable standing-access authors. These browser
journeys remain outside CI.

`pnpm exec turbo run test:executor-identity --filter=@nessie/executor-manage --filter=@nessie/admin`
checks explicit missing-person contracts and computer presentation. Export the
isolated test `DATABASE_URL` so the executor inventory case runs against PostgreSQL.
The local headless `node admin/e2e/executor-detail/run.mjs --identity-only` journey includes 390/1280
missing-author screenshots. Bound principals never display leftover local profile
names. Complete bound management admission and live person projection remain
part of the enterprise SSO integration gate.

The executor gate also covers consumed original-proof authority, refusal of
serialized actors and local identity projections, daemon poll outage retry,
command/receipt state transitions and concurrent machine connection changes.
Migration `20261018000000_capture_executor_command_authority` adds immutable
per-command proof references; apply it before running these integration checks.

The runtime enterprise gate also covers app-owned human admission, absolute
freshness deadlines, custody checks on cached uses, opaque under-lock receipt
scope/instance/expiry checks, and real PostgreSQL revocation during transaction
consumption. Its principal race test concurrently materializes twelve identical
stable subjects without duplicate references or copied profile fields.

## Live identity reader projection

`pnpm exec turbo run test:live-identity-readers --filter=@nessie/api --concurrency=1`
with `DATABASE_URL` exported covers app-owned directory scoping, canonical self
profiles, selected-team person references, unavailable names, and shared API
403/503 responses. Browser checks remain local and headless; this gate contains
only unit and API contract tests.


The worker enterprise gate includes original queued-proof preparation, live-role
carrier propagation, queue-preserving refusal/outage behavior, transaction-bound
email custody, workflow/plan/task-set mailbox draining and quiet inference
revocation monitoring. Run it through Turbo with exported isolated `DATABASE_URL`;
a `--only` diagnostic does not replace the normal prerequisite build or worker build.


Website-chat authority changes use `test:website-chat-public` on `@nessie/api`
(consenting actor capture, cold publisher proof and stale publication races),
`test:enterprise-sso` on `@nessie/worker` (original CRM consent and queue retry),
and the `@nessie/website-chat` typecheck. The local headless `shots` command checks
390/1280 rendering and the real widget transport's product-owned responder label.

The local `pnpm --filter @nessie/admin test:e2e:identity-readers` journey renders
unavailable canonical people in the existing mailbox picker at 390 and 1280 px,
refuses an unidentifiable ownership recipient, and checks public contact/signup
forms and their embed previews using product-owned branding. It captures durable
screenshots and checks overflow and browser errors. It never runs in CI.
Private mailbox admission uses the existing API `test:private-mailboxes` gate.

- UOA worker identity readers — `DATABASE_URL=… pnpm exec turbo run test:uoa-worker-readers test:enterprise-sso --filter=@nessie/worker`: original-proof app offers and handoffs, injected canonical person names, DeepCRM labels, card transcripts, and product-owned public form mail labels. Run against an isolated migrated database.
Clients roster or assignment authority changes use `@nessie/api test:comms-start`, including the current selected-team people regression and PostgreSQL overview/start/send claim flows. Bound fixtures must supply app-owned identity directory and display resolvers; no mirrored profile or organization membership may authorize assignment.

Notification original-proof admission uses `DATABASE_URL=… pnpm exec turbo run
test:push-authority --filter=@nessie/worker --concurrency=1`. It covers native retry,
browser refusal, deactivation during a remote read, claim recovery after an outage,
concurrent registration renewal, selected-team/source permissions, durable message
previews and all seven notification languages. Use an isolated migrated database.

Clients nullable display labels use `DATABASE_URL=… pnpm exec turbo run test:live-identity-readers --filter=@nessie/admin`
and local headless `pnpm --filter @nessie/admin test:e2e:comms-identity-labels`.
The browser journey covers the dashboard, assignee picker and channel access list
at 390 and 1280 px. It is excluded from CI.


SSO context issuance and response-only identity readers use `test:selected-team-admission`
and `test:sso-context-readers` on `@nessie/api` through Turbo with `DATABASE_URL`.
The latter covers canonical card attribution, exact selected-team labels, account
projections, local operational usage and the original billing subject reference.
No browser or native UI test is included in either gate.


Immutable run-source admission uses `test:run-authority` on `@nessie/schemas`,
`@nessie/db` and `@nessie/worker` through Turbo with an isolated migrated
`DATABASE_URL` and bounded concurrency. It covers first-enqueue capture,
wrong-organization refusal, queue retention, database immutability, legacy bound
holds, continuation source restoration and worker rejection of replacement proofs.

- Original personal-inference UOA custody, editor/host/run separation and transaction admission use the server `test:personal-inference` filters on team-admin, API and worker with an isolated migrated database; see [original proof verification](executor-personal-inference.md#original-uoa-proof-admission). Native executor filters remain separate.

DeepCRM approval identity projections use `DATABASE_URL=… pnpm exec turbo run test:deepcrm-display --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --filter=@nessie/team-admin`.
The gate covers original request display scope, missing/outage cases, real
PostgreSQL reviewed snapshot cleanup, worker approval persistence/continuation,
canonical inactive/missing organisation roles, opaque audience receipt scope and
custody revocation, PA delivery without local memberships, and existing card
permission semantics. Local headless
`pnpm --filter @nessie/admin test:e2e:deepcrm-identity-labels` renders unavailable
requester/team labels and directory-outage/retry states at 390 and 1280 px;
browser tests remain outside CI.


Approval original-proof retries and private-work continuation admission use
`test:approval-authority` on `@nessie/api` through Turbo with an isolated migrated
`DATABASE_URL`. The gate covers saved resolver re-admission, role demotion,
missing original factories, durable retry intent, checkpoint claim-once and
separate owner/resolver authority. No UI test runs in this gate.


Stable owner references and original-source private-agent creation use
`test:agent-owner-source` on `@nessie/team-admin` through Turbo with an isolated
migrated `DATABASE_URL`. The real PostgreSQL case creates the private home without
organisation/team membership copies, rejects serialized and revoked authority,
and asserts no HTTP under the creation transaction.

The agent-owner source gate also covers the ordinary list predicate and real
zero-mirror private-agent list/detail/pagination, including serialized and revoked
custody. The API SSO context-reader gate includes canonical owner projection and
the existing coding-session route journey; run them after agent visibility or
coding-session attribution changes.

- Calls original authority, canonical people and content-free ringing use `test:calls` on `@nessie/team-admin`, `@nessie/api`, `@nessie/worker` and `@nessie/admin`; run the local headless `test:e2e:calls` journey for presentation changes. See [Calls verification](calls.md).

The newsletter gate also includes `worker/test/db/newsletter-source-authority.test.ts`: zero-copy UOA campaign/source custody, immutable admitted source, subscriber re-authorization window fencing and canonical contact lookup. Run `test:newsletter` on `@nessie/team-admin`, `@nessie/worker` and `@nessie/api` with the isolated migrated database after changing these paths.

Newsletter permission-resume changes use the existing serial `test:newsletter`
Turbo gate on team-admin, worker and API with a migrated isolated database.
Keep campaign-wire compatibility, zero-mirror original source withdrawal,
explicit successor admission, stale job/claim/result fencing and unknown-SMTP
non-retry regressions in that gate. Run the existing local headless newsletter
journey at 390 and 1280 widths for report → permission pause → confirmation →
resumed progress; browser tests remain outside CI.

Queue delivery/indexing schema ownership changes retain the public wire exports. The schemas `test:run-authority` gate includes source-reference, push payload and ticket-work queue regressions; the API `test:identity-readers-delivery` gate includes the actual announcement reminder journey.
### Specialist and outcome original authority

With an isolated migrated `DATABASE_URL` and `TZ=UTC`, run
`pnpm exec turbo run test:specialist-authority --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/api --concurrency=1`.
The gate covers the existing specialist/outcome surfaces' server paths, separate original
requester and editor proofs, zero local membership copies, revoked consent despite a
healthy replacement login, scope changes, immutable legacy approval sources and no HTTP
under product locks. It builds server dependencies and does not build native bundles.

### Disclosure original authority

With an isolated migrated `DATABASE_URL`, run `test:disclosure-authority` on
`@nessie/runtime` and `@nessie/api` through Turbo with prerequisites. It covers
message and scope grant predicates, explicit renewed shares, canonical audience
reads, knowledge body release, reader mapping and actual PostgreSQL original
custody. The PostgreSQL case keeps two independent grants by one person, revokes
only one original and verifies that a healthy login cannot revive it. Run the
normal affected worker build for changed conversation/provider delivery paths.

`api/test/canonical-share-audience-postgres.test.ts` exercises actual bound page
share and announcement producer/reminder paths with no local membership copies.
It uses real encrypted custody and the application's admission factory, verifies
recipient roster facts without recipient impersonation, and checks revoked
originals, healthy replacement isolation, current recipient removal and outages.

## Board-source original credential authority

Run `pnpm exec turbo run test:board-source-authority --filter=@nessie/team-admin
--filter=@nessie/api --filter=@nessie/worker --concurrency=1` with `DATABASE_URL`
exported to an isolated migrated database. The PostgreSQL cases exercise zero-mirror canonical admission,
original-proof revocation despite a newer valid proof, unavailable authority,
absolute receipt expiry, immutable epoch/pointer fences, atomic reconnect and
independent same-account connections in two selected teams. Run the existing
`test:ticket-publication` gate and the changed provider package tests for frozen
publication and network-boundary regressions. Worker changes also require the
normal worker build; no native or UI bundle is changed by this server tranche.


The board-source callback origin correction also has a local headless check:
`pnpm --filter @nessie/api test:e2e:board-source-callback`. It uses isolated
loopback API/admin origins and the real callback renderer at 390/1280, proving
exact opener delivery, the fixed Accounts return and missing-origin refusal.
It runs locally only, never in CI or the ordinary API test command.

Saved Clients/comms and connected-mail source authority use `test:comms-source` on
`@nessie/team-admin`, `@nessie/api` and `@nessie/worker`; see
[the saved source authority standard](../standards/comms-source-authority.md).

### Native SSO withdrawal

Export an isolated migrated `DATABASE_URL` and `TZ=UTC`, then run
`pnpm exec turbo run test:native-withdrawal --filter=@nessie/runtime --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`.
This verifies cumulative original-proof withdrawal, persistent owner namespace
closes, healthy successors, offline close delivery, exact computer-owner grants,
and binding/delivery with zero local organisation or team membership rows.
No native bundle or UI inputs change.

### Dashboard original HTTP authority

Run `pnpm exec turbo run test:dashboard-authority --filter=@nessie/dashboard --filter=@nessie/api --filter=@nessie/worker --concurrency=1`
with `DATABASE_URL` exported against an isolated migrated database. This gate
covers zero-mirror canonical actors, immutable epochs, custody revocation,
absolute expiry, explicit legacy repair, late reconnect/endpoint/archive/304
races, and the existing source SSRF/normalization controls. Run owning API and
worker builds with their normal prerequisites. Existing Designer/card surfaces
are reused; no browser or native component is changed by the authority boundary.

### SSO route contract composition

Run `pnpm exec turbo run test:sso-route-contracts --filter=@nessie/api --concurrency=1`
with an isolated migrated `DATABASE_URL`. The existing executor management and
billing route suites cover the owning registration boundaries and strict request
schemas. Executor list reads share the executor management read registrar;
billing request contracts live in `routes/billing-request-schemas.ts`. These
module boundaries change neither routes nor permission policy.

Central UOA request/session authority has the owning API `test:request-authority` gate,
with regressions also covered by `test:selected-team-admission`,
`test:menu-loading`, `test:auth-refresh` and `test:jwt-auth` through normal Turbo
prerequisites with an isolated migrated `DATABASE_URL` and `TZ=UTC`. The request
journey uses the actual app-owned admission factory, encrypted original proof,
zero membership mirrors and canonical live Me roles. Its call accounting separates
assurance validation from reusable `/org/me` reads: one of each per recheck window,
none for a second request inside it, a fresh pair after its deadline, and a reread
after any refusal or outage. A UOA-side removal or revocation is asserted to hold
until the deadline and refuse after it; session revocation, a token-version bump
and revoked assurance custody are asserted to refuse inside the window with no UOA
call. Writes and upgrades receive no reusable read scope. The `Server-Timing`
header's call count is checked on the same requests. Local bootstrap/deactivation
and organisation-only recovery remain separate cases.

### Identity contract fixtures

`@nessie/api` `test:identity-contracts` checks agent document access, agent policy
and knowledge route fixtures against the explicit unbound local principal
contract. Local principals include `uoaSub: null`; a missing identity delegate
is not evidence that the install is local. Bound-source admission remains in
the enterprise and live identity reader gates.
`test:sso-consumer-fixtures` on `@nessie/runtime`, `@nessie/dashboard`, `@nessie/db` and
`@nessie/team-admin` covers canonical consumer fixtures, original email setup custody, independently
authorized inherited ticket goals and Kelpie terminal/wake recovery. Run through Turbo with an
exported isolated `DATABASE_URL`; include the normal runtime/team-admin and owning API/worker builds
after changing the preparation hook.

DeepWater's original-source boundary runs through `test:deepwater-authority` on
`@nessie/worker` with an isolated migrated `DATABASE_URL`. It exercises actual
UOA custody and admission with zero local membership rows, immutable run
references, source changes before consumption, knowledge provisioning rollback,
and independent owner action capture. The broader protocol and recovery suite
remains `test:deepwater-research` on runtime, MCP-manage, worker and API.

`@nessie/worker` `test:sso-continuation-authority` covers immutable stopped-run
source/routing, original custody consumed under the effect transaction, busy-slot
retry refusal, successor-login isolation, configured/pure machine purposes, and
serialized completion follow-up re-admission against its completed run/task.
Run through Turbo with an isolated migrated `DATABASE_URL`; its PostgreSQL cases
create no local UOA membership rows and assert that transactions perform no UOA HTTP.
`test:sso-worker-origins` retains the broader queued-run consumer fixture family
and DeepWater notices that direct a withdrawn original to a new research brief.

`test:sso-db-fixtures` on `@nessie/worker` covers the local principal, original
run capture and canonical person-reader wiring in legacy card, CFO, Designer,
memory, message-history, website-chat, workflow and local ticket-source database fixtures. Run through Turbo
with an isolated migrated `DATABASE_URL`; final worker verification still runs
both complete database shards through `scripts/ci-tests.mjs`.

`test:sso-db-callbacks` on `@nessie/worker` exercises the actual serialized
completion outbox for root reservation recovery and thought steering, with the
application admission factory and the run's captured original source. Run through
Turbo with an isolated migrated `DATABASE_URL`.

MCP original-source access, callback transactions and DeepCRM sync use
`DATABASE_URL=… TZ=UTC pnpm exec turbo run test:sso-mcp-authority --filter=@nessie/api --filter=@nessie/worker`
on an isolated migrated database. The gate exercises actual encrypted UOA
custody and same-app admission with canonical HTTP transport fixtures: zero
membership/profile copies, selected-team isolation, current demotion, original
withdrawal despite a healthy successor, outage/state retry, PKCE one-use
completion, transactional-store refusal, post-exchange withdrawal, canonical
alerts, canonical selected-team bell/count/read after mirror cleanup, original
withdrawal, saved sync legacy refusal and local notification projection/snapshot
regression cases. Build and
typecheck the owning MCP,
worker and API packages through their normal Turbo prerequisites.
