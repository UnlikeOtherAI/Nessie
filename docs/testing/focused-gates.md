# Focused verification gates

The per-feature Turbo gates and local headless journeys that used to sit in
`AGENTS.md`, moved here verbatim on 2026-10-15 so that file carries only what
every session needs. Each entry names what it covers, the gate to run and the
document that owns the contract. Find every component your diff touches here
before verifying; the general rules (Turbo only, `DATABASE_URL` exported, UI
suites never in CI, Playwright headless) are in
[the testing standard](../standards/testing.md) and `AGENTS.md`.

When you add a gate, add it here under its area, not to `AGENTS.md`. The
browser suites these entries name are catalogued in
[browser-suites.md](browser-suites.md).

## API architecture

The public landing's cookie-backed team list, including the live selected-team
admission before a cached UOA directory can be shown, uses
`test:landing-teams` on `@nessie/api` through Turbo. The route test injects the
canonical live-team reader at its boundary; anonymous and local-cookie cases
remain independent of UOA.

System-team bootstrap, standalone channel placement, and the historical
channel-root migration use `test:system-teams` on `@nessie/api` through Turbo.
The migration SQL runs unchanged in a unique temporary PostgreSQL schema so
its deployment-wide lock and backfill cannot touch another suite's rows.

The deployment encryption preflight, credential installers and internal-service
secret recovery tests require POSIX shell behavior; run `test:deployment-posix-contracts`
on Linux through Turbo. A Windows `spawnSync` failure is a platform mismatch, not
a product result.

Accounts, mailbox automation, executor grant routes and operational health use
`test:dependency-contracts` on `@nessie/api` through Turbo with an exclusive
migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring exported.
The health regression supplies only the limiter's two read methods and rate
configuration; provider credential access remains explicit on account routes.

API service ownership boundaries and value-import cycles use the root
`pnpm lint:api-architecture` gate (including in `pnpm lint`); its annotated
legacy-edge baseline is exact and must shrink as refactors remove dependencies.
The gate's parser and baseline regressions run with
`node --test scripts/lint-api-architecture.test.mjs`.
Transport-neutral Agent Designer and newsletter event loops, the HTTP/SSE
framing adapter, local password refusal, and live UOA request-admission and
access-check HTTP contracts, subject-scoped mailbox team labels, and
selected-team board-source connection owner labels use
`test:api-transport-contracts` on API through Turbo with
`DATABASE_URL` exported.

API app construction rollback, reverse-order shutdown ownership, import purity,
Fastify close-hook ordering, shared Prisma leases, readiness/drain behaviour,
maintenance shutdown and PostgreSQL listener cancellation use `test:app-lifecycle`
through Turbo on `@nessie/api`, `@nessie/runtime` and `@nessie/worker` with an
exclusive migrated `DATABASE_URL` exported. The worker cases also cover repeated
same/mixed shutdown signals and bounded nacks and handler settlement.
The app-construction cases use an unopened Prisma
client, real `pg.Pool` objects and a passive realtime transport; worker
ownership cases start the real worker against the isolated migrated database,
including standalone signal handling, repeated stop and rollback after later
startup resources have been acquired.
The source-only `test:app-lifecycle-unit` task on `@nessie/worker` covers drain
deadlines, teardown attempts and signal joining independently of API builds.
It imports only Node values and the worker lifecycle module; its runtime type
import is erased, so this task consumes no sibling `dist` and needs no
prerequisite builds. The worker database-backed gate explicitly builds runtime
and its dependencies, which supply its queue provider; it consumes no other
worker dependency. The API lifecycle gate retains `^build`, including the real
worker build for its ownership tests.
Worker notification team admission and browser private-write preflight use
`test:authority-callers` on `@nessie/worker` through Turbo with `DATABASE_URL`
exported. It covers missing-team refusal before viewer reads, admitted UOA
identity propagation and the private-browser write gate.

Channel creation and agent placement, project-directory profile projection,
subject-scoped UOA organization/team labels, and user task-field validation use `test:live-team-people` on team-admin and
`test:api-transport-contracts` on API through Turbo with a migrated
`DATABASE_URL`. The package gate covers exact-team local and UOA roster use;
the API gate covers selected-team channel creation and refusal. The API
`test:selected-team-admission` gate also verifies that a UOA team first
materialized during a switch provisions the person's system-agent homes without
copying their profile into the local user row.

Platform super-admin CLI target parsing and profile-free output use
`test:super-admin-contract` on `@nessie/cli` through Turbo; run the CLI typecheck
and build to verify nullable user-profile consumers. UOA operators select by
stable user ID or UOA subject, while local-only installations can keep using
email.

## Runs, budgets and recovery

Request validation, safe server response-schema failures, project/team member
bodies, Remember's signed callback wire errors and typed authority refusals use
`test:request-failure-contracts` through Turbo on API with an exclusive migrated
`DATABASE_URL`; it intentionally avoids the broad worker test prerequisite.
The worker's mail authority typed-failure adapter is covered by
`test:agent-email-authority` through Turbo on worker with `DATABASE_URL` exported.
The runtime's typed UOA denial/outage contract is covered by
`test:linear-managed` through Turbo on runtime with `DATABASE_URL` exported.

Native voice provisioning proof, live UOA selected-team admission, retryable
voice-hook outages and both assistant-reply disclosure lanes use
`test:voice-authority` through Turbo on API, runtime and team-admin with an
exclusive migrated `DATABASE_URL`; see [voice authority](voice-authority.md).

Voice configuration, tool declarations/catalogue, call records and live session
tool behavior use `test:product-awareness` and `test:soft-budgets` through Turbo
on API with `DATABASE_URL` exported. Agent-todo route ownership and lifecycle
use `test:todo-lifecycle` through Turbo on API with the same database and test
encryption ring. It also verifies that a locally created agent retains its
to-do setting under the selected team's current owner and principal authority.

Call records use the shared nullable `@nessie/schemas` contract. API
`test:call-profile-contract`, `test:call-incoming-delivery` on API, and
team-admin `test:call-profile-authority` run through Turbo with `DATABASE_URL`
exported. The API profile gate verifies a bound HTTP read hydrates names from
the exact live team roster and that the actual `realtime_events` row contains
only the stable caller reference with null profile fields; it also verifies
persisted user-scope call and invite-update replay is limited to the selected
team, current UOA team authority, and the call's actual channel. The incoming
delivery gate checks selected-team authorization on live fan-out and pending
events that arrive during backlog hydration, including revocation. The
team-admin gate covers
both call-link entitlement modes, channel placement, selected-team call-start
scope and the profile-free durable event payload. The bound API fixture proves
both link modes and call start from live UOA authority with no local org/team
membership projections. The headless `@nessie/admin` `test:e2e:incoming-call`
flow proves a durable null-profile event is hydrated from the live call read
before the caller name is shown, with screenshots of both states.

Project-optional billing admission and null-safe root proof use `test:run-billing-origin` on API, runtime and worker through Turbo with `DATABASE_URL` exported; see [run budgets](../standards/tech-and-run-budgets.md).

Fenced takeover of abandoned root reservations and checkpoint recovery use
`test:run-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see
[run budgets](../standards/tech-and-run-budgets.md).

One-on-one run cleanup followed by a fresh provider-backed Goal turn uses
`test:goal-helper-return` on the worker through Turbo with a migrated
`DATABASE_URL`; it proves model routing is owned by each pipeline instance.

Durable composer sends, transactional agent wakes and same-key retry follow
[message recovery](message-recovery.md); run `test:context-integration`
through Turbo with `DATABASE_URL` exported. Its outcome-cooperation case has a
local eight-minute deadline because it executes a twelve-run approval and
delegation journey through the durable queue; other cases keep the normal
three-minute limit.

The public thread-message and attachment runtime schemas, inferred consumer
types, nullable live-author labels, and API attachment mapper use
`test:message-record-contract` on API and schemas through Turbo with
`DATABASE_URL` exported. `test:identity-consumers` also checks that an author
with an unavailable live label is never rendered as the viewer. Run API,
client-core and admin typechecks through Turbo to catch consumer drift.

The team directory base and API response records, including the API-owned call
provider availability and directory ownership flags, use
`test:team-api-record-contract` on API, admin and schemas through Turbo with
`DATABASE_URL` exported. Run client-core typecheck through Turbo to verify the
established `TeamRecord` alias remains inferred from the API response schema.
Browser read snapshots persist only for the canonical `local` /
`local-bootstrap` provider contract. Bound, external, unknown and missing
provenance use live reads; an authority or selected-team retirement purges all
scoped v1/v2 snapshots while preserving product drafts. Verify this policy and
the safe projection with `test:identity-consumers` on admin through Turbo. Run
the headless `test:e2e:read-cache` journey after changes to cache activation or
reload behavior; it checks the selected-team scoped storage key and account
switch purge. Team picker and UOA team-create
dialog behavior use `test:identity-consumers` and `test:ui:identity-consumers`;
run the headless tenant/team destination flow when those user journeys change.
API `/me`, live user directories, refresh-bound roster consumption, and project
grants against exact UOA team membership use `test:identity-readers-delivery`
through Turbo on API. That gate also verifies stable-principal name hydration,
exact-team channel-member admission, UOA-role lookup by external team id,
selected-team DM recipients, private-agent owner admission, and live author
hydration for thread reads and activity. It also proves that a project member
can manage a genuine Nessie project in a bound team while the UOA anchor remains
read-only without local organization, team or project membership projections.
The same gate covers bound project-member names from the current selected-team
roster, refusal/outage mapping, and the unbound local profile path.
The same gate includes the public signed-in-account route: it verifies that
each bound cookie uses its own live subject/team profile and that a transient
roster failure neither revives scrubbed local profile fields nor clears the
cookie slot.
Announcement recipient persistence and first-visit materialization across
distinct local UUIDs and UOA subjects use
`test:announcement-audience-materialization` on API through Turbo with an
exported `DATABASE_URL`; it also proves exact-team refusal and that bound
identity and hierarchy labels are not copied into local profile rows.
DeepCRM sync owner alerts use `test:deepcrm-announcement` through Turbo with an
exported `DATABASE_URL`; the gate supplies an explicit live UOA organization
and selected-team roster and keeps the bound team label absent from local rows.
User-alert route, service, selected-team workflow visibility, budget bell, and
mention delivery behavior use `test:user-alerts` through
Turbo with an exported `DATABASE_URL` and the normal encryption test key ring.
The gate covers recipient-scoped listing, unread summaries, keyset paging,
read mutations and current selected-team visibility. Live selected-team label
hydration and mapped UOA failures are covered by `test:deepcrm-announcement`.
Knowledge page-share recipients are checked against the exact selected-team
roster in that gate via `knowledge-shares.test.ts`; a same-organization person
outside the selected team is refused.
Nullable project labels in computer sharing and Knowledge surfaces preserve an explicit unavailable
state in `test:identity-consumers`; run the existing headless executor sharing journey for the edited
overview and People tabs. The project label must never fall back to a local anchor or Documents-folder
name.
Generated DM title markers localize only newly-created defaults while preserving
custom and legacy titles; `test:identity-consumers` checks the title projection,
and `test:identity-readers-delivery` covers exact-team DM admission. Exercise the
DM sidebar and conversation header at desktop and 390px after API/title changes.
Workflow admission, durable approval delivery and maintenance shutdown use `test:workflow-delivery`; narrow consumer gates are `test:workflow-completion-recovery` and `test:workflow-authoring-recovery`, with an exclusive migrated `DATABASE_URL`; see [the recovery delivery contract](../plans/2026-10-15-remediation-recovery-delivery.md).

Worker UOA background recipient and run-authority checks use
`test:uoa-live-recipient-delivery` through Turbo. It includes PA approver,
presence, app-setup and ticket-publication checks, plus workflow-failure
recipient delivery; run with the isolated migrated `DATABASE_URL` and hosted
test encryption ring.

Working-run steering records use the focused `test:thought-steering` Turbo gate
with exported `DATABASE_URL` and the CI test encryption ring; see
[working-run messages](../standards/working-run-messages.md).

App-connection continuation fairness uses `test:app-recovery-sweep` through Turbo with an exclusive migrated `DATABASE_URL`; see [recovery sweep verification](app-recovery-sweep.md).

Saved-actor app recovery authority and admitted-team probe propagation use
`test:app-recovery-delivery` on API/MCP-manage/worker through normal Turbo;
see [the bounded recovery delivery](app-recovery-delivery.md) for exact selection
and pending acceptance. This gate does not repeat the fairness sweep.

## Auth, sessions and tenancy

UOA identity attribution backfill and the product-FK cutover use
`NESSIE_TEST_EMPTY_DATABASE_URL=… pnpm exec turbo run
test:uoa-organization-principal-migration --filter=@nessie/api`. Point it at a
new, dedicated scratch database with no preinstalled extensions; the historical
replay installs pgvector in the schema being migrated, and the test rejects a
reused database whose database-wide extension is already installed elsewhere.
Ordinary API test discovery leaves this gate skipped unless the explicit
`NESSIE_TEST_EMPTY_DATABASE_URL` is supplied. One isolated schema covers a successful Prisma
upgrade through the pending membership contraction, an ambiguous-subject
preflight refusal, and a deliberately orphaned attribution that must roll back
the multi-statement FK cutover. It verifies bound profile
erasure from pre-migration NOT NULL columns, unbound local retention, anchor
stability, tenant/subject immutability, restoration of earlier FKs and product
rows after a later FK refusal, and that bound UOA labels are cleared while local
team names and Nessie-owned project names are preserved. The hierarchy-name
case starts from pre-cutover NOT NULL name columns, verifies they accept NULL,
rejects bound label rewrites and binding a named project as a team anchor, and
preserves genuine names even when legacy `Team.project_id` references them.
`organization-rename-uoa.test.ts` checks that accepted
organization renames update only the bounded UOA directory and that a cold
directory returns a null label. The team-admin project-structure database test
checks directory labels hydrate bound teams and cold misses remain null through
`DATABASE_URL=… pnpm exec turbo run test:uoa-team-directory
--filter=@nessie/team-admin`.
The shared signed organization/team label readers validate UOA response IDs,
optional team labels and subject assertions through
`pnpm exec turbo run test:uoa-profile-labels --filter=@nessie/team-admin`.
`test:uoa-org-team-read` through Turbo on team-admin verifies exact organization
and team binding for selected-team hierarchy reads, including an explicit null
current team name, malformed responses, upstream refusal and availability errors.
The SMS directory's nullable team-name wire contract is covered by
`test:sms-directory` through Turbo on schemas; the API's selected-team
projection is covered by `test:sms-team-labels` through Turbo on API. A
still-authorized team remains present when its current UOA name is unavailable,
while mismatched or refused team bindings cannot use a stored label.

The read-only operator preview for the pending final contraction is
`api/scripts/uoa-membership-projection-preflight.sql`. It reports blockers and
the counts of bound rows selected for removal, local memberships to preserve,
and real project grants to preserve. It does not write, backfill, or delete
anything; the migration repeats its blocking checks inside its transaction.

Assistant tools that act for a person use current UOA organisation and selected-team authority; `test:identity-ci-correction` through Turbo on worker verifies fresh role, team revocation, outage and genuine local-mode behavior with `DATABASE_URL` exported.

Live selected-team recipient resolution for task assignment, messages, calls,
announcements and worker deliveries uses `test:uoa-live-recipient-delivery`
through Turbo on worker with `DATABASE_URL` exported; it includes the Clients
attention recipient, dashboard source authority and board-source exact-team
audience regressions. The shared UOA team roster's active-status filtering,
current message-author profiles, agent-owner hydration in bound and local
modes, stored background identity, pagination/error contract, malformed
binding refusal, read-only backend notification audiences, Agent Store sender
profiles, local organization-wide projection boundaries, API/worker
project-creation authority and prepared exact-team roster receipts use
`test:live-team-people` through Turbo on team-admin; stored UOA entitlement
reads use `test:uoa-live-entitlements` through Turbo on runtime.
The worker's PA agent-create and bind entry points forward the admitted actor
separately from the agent owner target; `test:agent-owner-authority` through
Turbo on worker exercises both against a bound-from-birth team and refuses a
missing request identity or mismatched selected team; UOA outages stay typed
and make neither agent creation nor channel binding proceed.

Outcome-job setup approval prepares the requester and approver against the
live owning team before its transaction, then consumes one receipt at the
transaction boundary for all proposed agents. `test:outcome-jobs` through
Turbo on team-admin covers a bound multi-agent approval, team revocation,
unavailable authority, and the existing local idempotent retry; export
`DATABASE_URL` for the migrated database.

The worker recipient gate also covers UOA-backed organization-admin audiences for trigger, budget, and automatic-membership health alerts. Team/project scopes intersect the live organization-admin roster with the owning team's active roster; private trigger owners are checked against that exact team. It proves roster-outage retry behavior, omission of bound hierarchy labels from budget jobs and automatic-membership alert metadata, and product/local label preservation. The API migration proof is `test:uoa-operational-alert-references` with `NESSIE_TEST_EMPTY_DATABASE_URL` set to a dedicated scratch database; it verifies structural scrubbing and redaction of legacy worker writes.

The PA `people_search` tool reads an exact active UOA team roster, or uses
local profiles only on a no-IdP install with fully unbound organization/team
rows and current local team membership. Its focused worker gate is
`test:people-search` through Turbo; it covers binding failures, local scoping,
and role omission when UOA does not return a role.

User-alert list, summary, read, and badge predicates use the current actor and
selected-team audience, including project budget and task-set scopes. Verify
the database predicate with
`DATABASE_URL=… pnpm exec turbo run test:user-alert-visibility --filter=@nessie/db`.
This gate includes current UOA authority for bound billing attention and
agent-owned published-space alerts, plus local-mode and revoked/cross-team
visibility cases.

Menu loading, request-scoped UOA read reuse, sidebar conversation summaries,
safe Documents list projections and paginated saved reads use `test:menu-loading`
through Turbo with `DATABASE_URL` exported. Run only the packages changed by the
tranche. Rendering checks use local-only `test:ui:menu-loading`; browser journeys
remain local and headless. The checklist and exact evidence are in
[the menu-loading plan](../plans/2026-10-16-menu-loading.md).
The Documents tranche's admin prewarm, Finder navigation/source contracts and displayed-space/deep-link regressions
use `test:documents-menu-loading` and local-only
`test:ui:documents-menu-loading`, filtered to `@nessie/admin`.

Session JWT compatibility, strict HS256 headers/claims, imported-key reuse,
expired-token exact-session logout, live revocation, UOA admission and Gmail
RS256 push verification use `test:jwt-auth` through Turbo on `@nessie/api` with
a migrated `DATABASE_URL`; see [session tokens](../deployment-modes-and-auth-spec/session-tokens.md).
The narrower `test:jwt-admission-fixtures` gate covers login recovery and
PostgreSQL context-switch fixtures during authority cutovers. It retains the
same prerequisites and database/encryption environment as the full JWT gate.
Bound membership revocation and genuine local project-grant retention use
`test:uoa-membership-revocation` through Turbo on `@nessie/api` with a migrated
`DATABASE_URL`.

One-off UOA debug login, recipient session ownership, and family logout follow
[debug login](../standards/debug-login.md). Run focused server checks through
`DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`.

UOA cold-start renewal, response recovery and refresh-family races use
`DATABASE_URL=… pnpm exec turbo run test:auth-refresh --filter=@nessie/api`;
the dedicated roster-expiry test in that gate proves a delayed prepared-roster
receipt returns retryable `503`, preserves the current refresh family and
upstream credential, and permits a subsequent same-cookie rotation. See
[authentication](../deployment-modes-and-auth-spec/authentication.md#refresh-tokens-rotating-server-tracked).

Invitation attention keeps stable references in alerts and hydrates current UOA
labels at read time. Run `test:uoa-invitation-attention` on API through Turbo
with `DATABASE_URL` exported; the immutable alert scrub proof also requires
`NESSIE_TEST_EMPTY_DATABASE_URL` pointing to a dedicated scratch database.
The team switcher's avatar sources — the selected team reads the current-team relay first and keeps an uploaded picture, every other row keeps UOA's versioned public URL — use `test:custom-themes` on `@nessie/admin` through Turbo and the local headless `test:e2e:team-avatar-switcher` journey; see [browser suites](browser-suites.md) and the team avatar row in [functionality](../functionality.md).

Browser team-entry handoffs preserve the selected named-cookie sign-in across origins; the focused `test:tenant-handoff` Turbo gate and local headless `test:e2e:tenant-handoff` journey follow [tenant handoffs](tenant-session-handoff.md).

## Mail and Clients

Mail processing, attachments, sender inboxes, Clients composition and Gmail Send recovery
follow the [mail verification checklist](../standards/testing.md#mail-verification),
which retains their focused Turbo gates and local headless journeys.
Customer-answer recovery and ordinary restart context fences share the API/worker
`test:clients-questions` gate in [support verification](clients-questions.md).

- Website chat — the contract's own tests run in `@nessie/schemas` `test` (`src/__tests__/website-chat.test.ts`), the widget's in `@nessie/website-chat` `test`, and the admin page's headless journey is `test:e2e:website-chat` on `@nessie/admin`; see [browser suites](browser-suites.md) and [the plan](../plans/2026-10-16-website-chat/overview.md#verification-built-here). The server's admin routes, the `web` endpoint record, a person's reply to a visitor and `GET /api/widget/v1/chat.js` are `test:website-chat-admin` on `@nessie/api` (Turbo, with a migrated `DATABASE_URL` and `TZ=UTC`); the Support template's prompt and policy are in `@nessie/team-admin` `test` (`test/website-chat-support-template.test.ts`). The admin gate also includes real bound-from-birth WebsiteChat HTTP identity/refusal and no-write regressions in `website-chat-bound-authority.test.ts`, plus the actual endpoint-lock/epoch HTTP race in `website-chat-bound-locks.test.ts` and interrupted Support provisioning recovery in `website-chat-support-recovery.test.ts`. The public routes and intake have the Postgres gate `test:website-chat-public` on `@nessie/api` (export `DATABASE_URL`); [api.md → Tests](../plans/2026-10-16-website-chat/api.md#tests) lists what it covers.
- Website chat CRM capture — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-crm --filter=@nessie/worker` on a migrated database: the worker job against real rows with a fake DeepCRM that records every call and whom it was signed as ([the plan](../plans/2026-10-16-website-chat/api.md#the-crm-capture-built)). It proves no live DeepCRM or HubSpot write.
- Website chat agent boundary — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-agent --filter=@nessie/worker` on a migrated database: a visitor's wake gets only the Clients tools and knowledge reads fenced to the widget's team-wide answer folders, a read outside them is refused, and the widget's daily budget and pause stop the agent ([the Support agent](../plans/2026-10-16-website-chat/support-agent.md#verification-to-write-with-it)).

- Mail arrival receivers, leased listeners and account recovery intervals use the focused `test:mail-events` Turbo gate and local headless account journey in [mail arrivals](mail-arrival-events.md).

- SMS Admin mock review and Twilio field/flow evidence follow [the provider contract](clients-sms-provider-contract.md) and [journey evaluation](clients-sms-ui-evaluation.md); `dev:sms-review` uses the worktree's normal port resolver and no live provider calls.

- Production SMS credentials, shared API/worker runtime and unavailable UOA quotation/admission boundaries follow [deployment configuration](../deployment/configuration.md#clients-sms-runtime); provider recovery and source evidence follow [the production ledger](clients-sms-production-provider.md).

- Clients Add contacts (by hand, import, pasted text) and contact-list verification follow [the client import evaluation](client-import-e2e.md), using this worktree's ports and a dedicated migrated database for API tests.

- Contact identity assignment, merge/unmerge, suggestions and CRM record links use `test:clients-identity` through Turbo with a dedicated migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring exported; it also proves exact-team Clients assignees and responders come from live UOA people joined by existing principals and endpoint grants, and historical message IDs remain after a person leaves.

- Meta webhooks, account connection, channel lifecycle, replies and typing use
  `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:comms-meta --filter=@nessie/api`.
  The gate verifies signed raw-body acknowledgement and duplicate delivery,
  callback/session ownership, channel/reply state transitions and typing
  authorization against the persisted endpoint/conversation rows.

- Local operational usage is fenced to the selected team and resolves people from the current UOA team roster (or local team membership only when UOA is not configured). The same `test:selected-team-usage` gate proves budget scope labels use subject-scoped UOA organization/team names, identify only canonical team-anchor projects as UOA labels, keep product project names, and suppress local org/team labels in configured-IdP mode. Run it through Turbo with `DATABASE_URL` and `TZ=UTC`; its Postgres cases keep usage from other teams out of every grouping.

Clients agent conversation reads and replies use `test:clients-tools` through
Turbo with `DATABASE_URL` exported; it verifies current team-scoped assignee
labels from the bound live UOA roster and unbound local roster alongside the
conversation access and reply contract. A bound link revocation omits the
profile label, while a roster outage fails the read for retry.

- Clients operator defaults, client language routing, exact-model team policy, cached message translation and reviewed translated replies follow [Clients translation](../standards/clients-translation.md).

Lifecycle stage dropdowns, the in-context stage editor and collapsed Records
navigation follow [client CRM records](../standards/clients-crm-records.md#lifecycle-stages).
Run `test:clients-lifecycle` through Turbo on API, schemas and admin with
`DATABASE_URL` exported, and the local headless `test:e2e:clients-lifecycle` journey.

Newsletter campaigns, sending, tracking and the email builder follow
[newsletter](../standards/newsletter.md#verification): `test:newsletter` (or the one-case `test:newsletter-overlap` claim gate)
through Turbo with `DATABASE_URL` exported, and the local headless
`test:e2e:newsletter` screens and journeys.

## Documents and knowledge

Spreadsheet actor-reference/profile projection uses `test:spreadsheet-actor-authority` on `@nessie/knowledge` through Turbo. It verifies that persisted human references carry no copied display name and product-owned agent labels remain available.

The API MCP spreadsheet mirror and current-team author projection use
`test:mcp-spreadsheet-tools` through Turbo with `DATABASE_URL` exported. It
covers credential scope, write history and version author labels against
PostgreSQL.

- Generated-document recovery uses `test:document-recovery` through Turbo and the headless `@nessie/admin` `test:e2e:document-recovery` journey; see [document recovery](document-recovery.md).

Documents creation receipts, scoped retry and publication CAS, native policy/page/attachment ordering and document stream recovery use `test:documents-recovery` and the narrow `test:documents-publication-cas`/`test:documents-provider-fixture`/`test:documents-worker-write`/`test:documents-publication-lock` through Turbo; see [Documents recovery delivery](documents-recovery-delivery.md). Admin consumers use the same focused unit task, the single-case `test:documents-draft-identity`, local-only `test:ui:documents-recovery` and headless `test:e2e:documents-recovery`; see [consumer ownership and verification](documents-recovery-consumers.md).

Agent creation's two-page publication transaction also verifies that its live
team audience is prepared after attachment reads, consumed once at transaction
entry and reused only for both page events in that transaction; this is covered
by `test:model-discovery` on `@nessie/api` and the `test:documents-recovery`
agent-core migration cases on `@nessie/knowledge`, through Turbo with an
exported `DATABASE_URL`.

Knowledge publication races, owner-memory sharing proofs and automatic-email
prompt admission use `test:source-provenance` through Turbo with an exclusive
migrated `DATABASE_URL`; see [source proofs](../standards/source-provenance.md).

Resource-share foundation constraints, immutable lifecycle audit, unique live grants and
board-publication revision triggers use `test:resource-sharing-foundation-migration`
through Turbo on `@nessie/api` with an exclusive migrated `DATABASE_URL`. The fixture
uses bound organizations and teams with null UOA-owned labels, separate local product
project names, and cascaded organization cleanup that preserves the final anchor guards.
The live resource-share lifecycle and access regressions use `test:resource-shares`
through Turbo on `@nessie/team-admin` with the same isolated migrated database.

- Exact human [published-body sharing](../standards/document-body-sharing.md), same-page published-base amendments, source-entitled draft review and published-only reading follow [agent documents](../standards/agent-documents.md); run `test:document-links` through Turbo on knowledge/API/worker with an exclusive migrated `DATABASE_URL`; its API selection includes base-route and access-policy contracts, and the headless `test:e2e:agent-documents-disclosure` flow for reader changes.

- Platform Skills uses the shared Documents browser/editor/history; its opt-in preview flag and headless journey follow [the platform Skills UI guide](platform-skills-ui.md).

- Platform-owned skill documents, published agent reads and seed maintenance follow [platform skills](../standards/platform-skills.md); run `test:platform-skills` through Turbo with a dedicated `DATABASE_URL`.

## Executors

- DeepTest native inference grammar, grant revocation, model pins and CLI tool proposals use `test:local-openai` through Turbo on `@nessie/executor`; see [native adapters](../standards/deeptest-native-adapter.md#inference-grant-and-protocol). These are hermetic tests with no paid provider calls.

- Personal ChatGPT source pins, original-reservation receipt settlement and every auxiliary disclosure consumer follow [the control-plane audit](executor-chatgpt-controlplane-audit.md); incomplete rows block activation.

- Executor ChatGPT public SIWC wire and capacity fixtures use `test:chatgpt-backend` through Turbo; see [backend verification](executor-chatgpt-backend.md).

- Private automation permission controls use the local headless `@nessie/admin test:e2e:personal-automation` journey; see [personal inference verification](executor-personal-inference.md).

- Executor pairing, independent account/server connections on each platform, live presence on the computers lists, and their browser verification are documented in [docs/executor-pairing.md](../executor-pairing.md) and [docs/executor-protocol/management.md](../executor-protocol/management.md).
  Executor ChatGPT source contracts and OS-user-wide credential/host admissions follow [personal executor inference](../standards/executor-personal-inference.md); account activation requires verified runtime compatibility and interactive-user context.
  The shared macOS/Windows console, optional Windows personal-plan pairing, its local headless doorway proof and machine-only, per-team resource permissions follow [local executor controls](../executor-local-controls.md).
  Shared browser requests and product-specific session operations follow [browser control](../standards/browser-control.md).
  The focused `test:executor-sessions` Turbo gate on API, worker and team-admin covers computer routes, team boundaries, local-app session flows and ticket policies; export `DATABASE_URL` for an exclusive migrated database.
  `@nessie/api test:private-resource-authority` runs the executor, local-inference,
  private-agent conversation/lifecycle, nested private references and agent-document
  audience families together. Its normal Turbo graph builds runtime prerequisites;
  export the migrated `DATABASE_URL`, `TZ=UTC` and test encryption ring. Genuine
  local fixtures create stable principals separately from local team membership.
  The gate retains private-owner, selected-team, revocation and pause/epoch assertions.
  Executor code expiry/retry, CLI compatibility and swept-receipt recovery use `test:executor-pairing` through Turbo on executor and executor-manage, with an exclusive migrated `DATABASE_URL` for the server tests; see [executor pairing](../executor-pairing.md).
  Its executor-manage authority case also exercises the current UOA principal tenant guard for bound private assignments and operation grants, while retaining local-membership coverage for unbound installs.

- Windows service recovery fixtures use `cargo test --manifest-path
  executor/service-windows/Cargo.toml` on Windows. Select
  `recovery_retries_an_offline_connect` as the test-name filter for repeated
  offline/recovery/shutdown regression runs. The fixture waits for the failed
  connect child to be observed and its future backoff scheduled before restoring
  connectivity; Start's initial retry timestamp alone is not that proof.
  Phase names identify a timed-out wait. These checks do not require an installer.

- Direct machine access from private agent chat and its self-reminders follows [executor sharing](../standards/executor-sharing.md); named internal links, owning-project channel references and the `nessie_link` tool follow [agent voice](../standards/agent-voice.md).

Run Stop/Pause cancel dispatched executor commands through signed control checks;
the protocol, old-daemon TTL behavior and focused `test:executor-cancellation`
Turbo gate are in [command cancellation](../executor-protocol/command-cancellation.md).
The executor cancellation gate also checks the selected-team binding rechecks
on command delivery, including stopped and pending session refusals.

## Agents, conversations and boards

- Agent to-do lifecycle, completion-card association and explicit continuation adoption follow [the focused checklist verification](agent-todo-lifecycle.md); run `test:todo-lifecycle` through Turbo with `DATABASE_URL` exported.

- Task-set model discovery binds an admitted UOA identity only to its matching
  human actor, checks the exact selected team for bound and local members, and
  keeps temporary authority outages waiting for recovery. Agent-run reads opt
  into stored identity explicitly. Verify with
  `pnpm exec turbo run test:task-set-identity --filter=@nessie/team-admin` and
  `DATABASE_URL=… pnpm exec turbo run test:task-sets --filter=@nessie/worker`.

- Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](../plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).

DeepWater brief origins, actions, visibility and delivery use the focused
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/api`
gate, with the hosted-mode test encryption ring exported as described in
[testing](../standards/testing.md); see [DeepWater](../standards/deepwater.md).
The same task on `@nessie/runtime` and `@nessie/worker` verifies independent stages and verified early-summary receipts.

Agent/dashboard route responsibilities and the retained Documents owner follow [route size boundaries](../standards/route-size-boundaries.md); the focused `test:route-size-boundaries` Turbo gate and `lint:size-boundaries` static checks preserve normal prerequisites. DB build metadata stays with its cached outputs; see [incremental build cache](../standards/build-and-release.md#database-incremental-build-cache).

- Private ticket-worker attribution in REST/MCP follows [ticket-work](../standards/ticket-work.md#private-workers-on-shared-tickets); its focused gate is `turbo run test:ticket-display` with `DATABASE_URL` exported. Human attribution labels come only from the selected team's current live roster; local membership remains install-owned.

- Live assignee lists, provider identity email matching, task assignment, and board watcher delivery use the exact owning team's current UOA roster; `test:ticket-source-work` through Turbo covers bound/local source mapping, watcher writes and audiences, provider-worker lifecycle, and task-assignment alert retry/retirement. API and worker adapters prepare assignment audience receipts before the task transaction and consume them inside it. `test:live-team-people` covers the shared domain-backend roster projection and receipt behavior. Run both through Turbo with `DATABASE_URL` exported. Knowledge-page sharing maps known roster refusal and outage separately, with unknown reader defects left as server errors; `test:identity-readers-delivery` covers that route contract.

- Managed Linear setup and exact-state move controls use the local `test:e2e:linear-managed` journey and `test:linear-managed` gate in [managed boards UI verification](linear-managed-boards-ui.md).

- Conversation check-back reminders and their in-context controls follow [ticket-work reminders](../standards/ticket-work-reminders.md).

- Saved recurring-task amendments use `schedule_task` with the existing task ID; the contract and focused `test:conversation-actions` gate are in [personal-assistant tools](../standards/personal-assistant-tools.md#amend-recurring-conversation-work).

- Agent failure replies and versioned run stop/approval/access notices persist typed keys; the client translates conversation rows, previews and copy actions in the viewer's language. See [localization](../standards/localization.md) and [conversation verification](conversation-actions.md).

- Instance announcement dismissal and desktop title-bar hit targets follow [announcements](../announcements.md); the focused headless gate is `test:e2e:announcement-strip`.
- Project visibility, remote Markdown images, board binding bursts, patch rollback, announcement embed CSP and newsletter edit/undo use the focused [Admin mutation delivery gates](admin-mutations-delivery.md); live `/me` retirement, unchanged-permission refresh and StrictMode restored reads use [live entitlement delivery gates](live-entitlements-delivery.md).

## Apps and catalogues

- Persisted connector descriptor names, fingerprints and grant compatibility use
  `test:registry-descriptor` on MCP-manage/API/worker through Turbo; scope and
  pending acceptance are recorded in [descriptor delivery](connector-descriptor-delivery.md).

- Agent Store's focused server gate is `turbo run test:agent-store` with `DATABASE_URL` exported; the [store test guide](agent-store-real.md) also describes its real-stack browser evaluation.
- The populated bound owner-transfer route proof is `test:agent-owner-authority` through Turbo on API with `DATABASE_URL` exported. It covers actor/target separation, current exact-team profile hydration, refusal for an off-roster owner, UOA outage handling, and the absence of local profile or membership copies; shared create/update admission is covered by the team-admin gates above.
- Stable local attribution anchors and organization-scoped UOA subject resolution are proved by `test:stable-principal-attribution` through Turbo on API with `DATABASE_URL` exported. The local fixture helper creates only `OrganizationPrincipal` attribution rows; local membership stays a separate authorization fact.

- Public MCP discovery, evidence-backed flags and atomic refresh use `test:owned-catalog` through Turbo with a dedicated `DATABASE_URL`; the local headless Apps journey and public-repository curation workflow follow [public catalog](../standards/mcp-public-catalog.md).

- App catalogue edits stay in the app detail's superuser dialog; exact-content checks and registry preservation follow [MCP connectors](../standards/mcp-connectors.md) and the focused `test:app-curation` Turbo gate.

Callback URL redaction, public signed intake, bounded ZIP previews and Ledger acknowledgements use `test:boundary-protocol` on API/Admin/worker through Turbo; see [protocol delivery](boundary-protocol-delivery.md).

## Admin architecture boundaries

Run `test:admin-architecture` through Turbo for `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported and concurrency 1. The API task requires a real migrated PostgreSQL database: it creates isolated
fixtures and verifies regular and organisation-wide team creation responses.
It also covers public policy action serialization, wire response rejection,
identity-snapshot migration, in-memory entitlement retirement, route dispatch, key families and registry totality.
Local-only `test:ui:admin-architecture` covers scoped Knowledge selection,
policy command refusal/invalidation, cache retirement and avatar presentation.
The unit-only ordinary admin test command remains unchanged.
`pnpm lint:navigation-surfaces` includes parser/composition, route-action import
and database-prerequisite checks. Browser journeys use `test:e2e:navigation`
with selected phone, split, cold-link, retained-layer and Knowledge cases;
blocked exit 2 is never a pass. The state contract is
[Knowledge selection](../standards/admin/knowledge-selection.md).

`test:e2e:admin-architecture` runs the actual team settings and Ops routes with
controlled HTTP at desktop/phone widths: parsed externally managed teams,
reload, v1 cleanup, malformed responses, telemetry refresh and manager refusal.
Set `ADMIN_ARCHITECTURE_EVIDENCE_DIR` outside the checkout for screenshots.
`node admin/e2e/navigation-forms/run.mjs --surface=policy` narrows the existing
form journey to the moved policy operations; the unfiltered fixture also tests
unrelated news, security and backlog flows. Billing-cycle/invoice and routed
tool-feedback journeys cover the other moved facades. The composer-send-recovery
journey verifies uploaded attachment persistence/retry; the connected-mail
journey accepts `--attachments-only` to cover Gmail/mailbox upload, removal,
reload and send without unrelated mail workflows. Contextual menu history uses
`NESSIE_TREE_RETURN_ONLY=1 node --import tsx admin/e2e/agent-conversations/run.mjs`
with a real migrated test database. The current-team relay and generated-image
fallback use `node admin/e2e/team-avatar-switcher/run.mjs`.

## Selected-team admission and recovery

The local-only `@nessie/admin test:e2e:identity-labels` journey renders project
members, the Knowledge access readout, contact merge notices/history and the
Clients assigned queue through
their actual facade contracts. It preserves rows and actions when a current
human label is null, distinguishes assigned-without-a-label from unassigned,
and checks desktop/390px layouts. Set `IDENTITY_LABELS_ARTIFACTS_DIR` outside
the checkout. Ordinary admin tests remain unit-only.

Cloud-browser local PostgreSQL fixtures create stable `OrganizationPrincipal`
references before their membership and product records. Their shared seed
rejects bound organizations; it cannot create copied UOA memberships. Run the
ordinary `@nessie/browser-cloud` test task through Turbo with the retained
private `DATABASE_URL` and `TURBO_FORCE=true`. `CHROMIUM_PATH` enables the local
request-fence CDP test. Report optional live Browserbase skips separately from
database coverage.
The private-home check also compares a supplied selected team to the home's
owning project team. The ordinary gate proves cross-team refusal even when the
same person belongs to both teams, plus exact-team control claim and hand-back.

The local headless `@nessie/admin test:e2e:task-dialog` journey covers physical
comment-menu choices, editing, drafts, attachments and navigation on desktop
and 390px layouts. Its fixture waits for the real session provider to settle
before mounting stubbed product queries. Signed-out refresh returns 401;
an unhandled refresh route would keep retrying and retire those queries during
interaction. A held-refresh regression asserts that neither readiness nor
comment rows appear before retirement finishes, then physically clicks the
comment menu and persists an edit at both widths. The held request has a
20-second arrival deadline and is always released and unrouted in `finally`,
including when readiness assertions fail. It never substitutes a
synthetic or forced click. `NESSIE_TASK_DIALOG_ARTIFACTS_DIR` preserves
screenshots outside the checkout. This browser suite remains outside CI.

Run `test:selected-team-admission` through Turbo on API, admin and client-core
with the actual isolated DATABASE_URL, UTC and synthetic encryption ring. It
covers exact UOA team admission, real Me/HTTP refusal before resource reads,
identity-only receipt isolation, actual PostgreSQL refresh rotation with refused
remembered selection and preserved source credential, explicit target switching,
local-mode controls, shared renewal mapping and admin mutation replay fences.
The existing real-app headless recovery flow remains local only; prove denied B
is retired while A renewal is held/unavailable, then only fresh A can activate.
The team-context recovery cases also prove exact stable-principal reuse without
local profile or bound-membership copies, and refusal before target writes.
The `team-context-roles.test.ts` companion records token role scope without
writing UOA-owned organization, team, or project membership projections.
See [selected-team recovery](selected-team-admission.md).

Selected-team rendered recovery uses local-only `@nessie/admin test:e2e:selected-team-recovery` (never CI); see the recovery guide above.
## Chat transcripts

`@nessie/admin` uses `test:chat-virtualization` through Turbo for stable row and
scroll ownership contracts. Run the local-only `test:ui:chat-virtualization` and
headless `test:e2e:chat-virtualization` for measured scrolling, focus, streaming,
reset, long histories and first-message mail arrival. For a scoped mail/date
follow-up, run `node admin/e2e/chat-virtualization/scope-run.mjs`; its
`--date-focus` mode checks SVG ownership, same/earlier-day prepends and focus
scope reset. See
[chat virtualization](../standards/chat-virtualization.md).

The API `test:finance-browser` gate discovers every `api/test/*browser*.test.ts`
file, including direct/team sessions, cookie imports, sign-in cards and canvas
races. Run it through Turbo with `--filter=@nessie/api --concurrency=1` and
`DATABASE_URL` exported; its existing worker prerequisite remains part of the
result. Genuine local fixtures seed stable organization principals before
product browser references and retain their local membership rows.
The worker login-card and secure-entry database fixtures follow that same
ordering: stable principal for owned-agent attribution, then genuine local
organization/team membership for authority. A principal alone grants no access.
Runtime Kelpie job fixtures start bound, with stable subject/principal references,
null identity labels and no copied organization/team memberships. Their job
protocol tests consume an already-admitted owner/team; they do not replace the
separate live owner-admission tests. Private-ticket local fixtures retain local
membership authority, and bound billing fixtures keep anchor labels null.

Worker unit/context acceptance uses `pnpm exec turbo run test:unit
--filter=@nessie/worker --concurrency=1` with `DATABASE_URL` and the standard
synthetic encryption ring exported. It retains normal dependency builds and the
local-inference-host bridge prerequisite, runs the ordinary unit discovery, and
does not run the separate worker DB leg. Database tests colocated in that unit
discovery still execute; a missing database is not accepted as coverage.

### Typed browser and agent tool fixtures

`api/test/browser-bound-authority.test.ts` admits branded tenant IDs and resolves
a dedicated fixture encryption ring through the startup resolver.
`worker/test/agent-config-tools-fixture.ts` constructs the complete tool context
and owns a real realtime transport and pool for the duration of each case.
The browser finance gate and worker unit gate execute these fixtures. Their
source package tsconfigs exclude `test/`; a focused compiler probe must include
the fixture roots and the package’s actual ambient declarations separately.
Runtime execution alone is not proof that these fixtures satisfy their types.

The task-dialog entry point composes editing, attachments, board work, phone
layout and work-state proofs in their original order. Its command remains
`pnpm --filter @nessie/admin test:e2e:task-dialog`; the existing details proof
still owns the bounded held-refresh physical Edit regression. Browser-cloud
Postgres tests separate account selection, session sharing, control and reset
recovery, with tenant-scoped storage fixtures. Ordinary `test` and
`test:finance-browser` discover every scenario through the existing test glob.
Budget alert tests keep their existing focused selector and use a dedicated
dispatch fixture. Runtime’s ordinary test covers replay retention; worker’s
`test:tool-authorization` covers denial audit dispatch.

The local `test:e2e:identity-labels` journey also opens the real Finder row menu
at desktop and 390px, reads Get Info, and cancels its delete confirmation. The
existing document HTTP fixture supplies the read model; production navigation,
menu focus and shared dialog composition execute unchanged. This verifies the
Finder dialog extraction alongside nullable identity labels; it remains outside CI.

### Customer provider authority fixtures

`pnpm exec turbo run test:customer-provider-authority --filter=@nessie/api --concurrency=1`
executes the customer-import, HubSpot sync and DeepCRM PostgreSQL adapter families
through normal dependency builds. Export a migrated `DATABASE_URL`, `TZ=UTC` and
the synthetic test encryption ring; the database task is never cached. The broader
`test:customer-imports` and `test:hubspot-sync` gates retain their existing coverage.

Bound import/sync fixtures start with null identity and hierarchy labels, distinct
local IDs and UOA references, stable principals and product links. The canonical
UOA transport/parser supplies current roles before each requested admission.
Product document grants belong to a real project inside the selected team; team
anchors have no copied membership. Adoption seeds a second stable principal, and
sign-in tests retain their owner, team, revocation and provider-disclosure checks.

The identity-label journey also opens the real Finder list/folder menu at
1280px and 390px, then checks Get Info and delete cancellation. `DocumentsFinder`
passes the existing `useFinderMenus` handlers to each list row and its background;
`useFinderFolderSelection` owns the shared row/selection state across layouts.
The menu, dialog, Back and focus owners remain the standard ContextMenu/Popover/
Sheet and navigation framework. No second overlay implementation is introduced.


The same local identity-label journey verifies the HubSpot settings team selector
at 1280px and 390px with a null current label. The canonical settings schema and
existing localized fallback preserve the selected team without a local hierarchy
copy. `hubspot-sync-authority.test.ts` exercises the corresponding real HTTP route
and current UOA transport, including denial, outage and unknown-error handling.
