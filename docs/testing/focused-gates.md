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

## Interface loading

Run `eval:interface-realtime-resources --filter=@nessie/api --concurrency=1`
through Turbo with the private dedicated DB07 URL and fixture encryption ring
exported, followed by `-- --evidence` and an absolute durable directory.
The opt-in task first typechecks its evaluators against normal built declarations,
then measures actual delivery, canonical controlled UOA reads, Postgres work,
queue retirement and current-call resources in ten isolated processes.
It does not run in CI. See [resource evaluation](realtime-resource-evaluation.md)
for authority, heap and descriptive-timing limits and the separate SQL selector.

Run `test:interface-performance` through Turbo with filters for the changed
packages and `DATABASE_URL` exported. It covers render-free measurement and
domain contract regressions, with normal dependency builds and no cached DB
passes. The separate local headless `@nessie/admin
test:e2e:interface-performance` command records request/byte/readiness and CPU
comparisons with desktop/phone screenshots. Host-sensitive timing and rendered
flows never run in CI. See [the evaluation protocol](interface-performance.md)
for frozen revisions, scenario ownership, real DB evidence and durable paths.
The admin gate includes locale loading, feed derivation, eager import boundaries, editor entry points,
native locale publication and thread cache/read invalidation. API/runtime legs
include bounded inbox reads versus an exhaustive disclosure oracle, real signed
request admission, body-free summaries and SQL/JavaScript predicate equivalence.
Run `test:ui:startup-performance --filter=@nessie/admin` through Turbo locally
for the memoized feed, locale-loading lifetime, presence lookup and real editor
Markdown round trips. The editor file imports JSDOM and is intentionally absent
from the unit task; naming it there would silently exclude it. Run that file
alone with the same UI runner as well as in this combined local task.
It uses the existing UI runner and normal `^build` prerequisites in a fresh
process, outside the non-UI gate and CI. A DB leg with skips is not accepted coverage.
The admin unit gate also covers pending blob-read sharing. Run
`pnpm exec turbo run test:ui:blob-read-sharing --filter=@nessie/admin` locally
with exported `DATABASE_URL` and `TZ` for simultaneous mounted readers,
surviving observers, MIME pinning and retired-response fences. The focused task
keeps normal `^build` and disables result caching.
Repeat the affected avatar-bearing desktop/phone flows headlessly and inspect
their screenshots; the UI suite never runs in CI.

Saved Replies import repairs run the real native routes and public client through
the API `test:pagination-performance` gate with the exclusive migrated database.
Its `@nessie/client-core` test dependency supplies the normal prerequisite build;
production route code does not depend on the browser client. The local admin
`test:ui:pagination-performance` task runs the create/select/Back/reload/refusal
file in a fresh UI process after the existing pagination and freshness cases.
Run that file alone as well; it never enters the unit or CI suite. The owning
[pagination guide](bounded-selector-pagination.md) states the preflight,
publication and nontransactional batch boundaries.

The independent inbox implementation can run `test:thread-inbox-performance`
through Turbo on admin before the startup product is integrated. This narrower
unit gate covers the same thread cache, card presentation and read invalidation
cases without requiring another ticket's source files. It has normal dependency
builds and contains no UI tests; the combined gate remains the integrated check.

Targeted message updates use `test:incremental-message-reads` through Turbo on
admin, worker and API with an exclusive migrated `DATABASE_URL`, `TZ=UTC` and
the CI test encryption ring. The API leg follows the worker DB leg on that
database. It covers current-viewer exact message reads, unread reply counts,
worker notifications for the actual target, history/reaction/send preservation,
and held races involving restricted previews, replacement queries and retired
contexts. The required-full-read regression holds a targeted read indefinitely
while completion recovery still finishes, and rejects old/manual successes as
proof of a new full read. These are render-free tests. Run the PERF-08 1/5/20-page headless
scenarios locally, inspect their screenshots and record request/byte/CPU
measurements separately; browser journeys never enter CI. See
[incremental message reads](incremental-message-reads.md).

Replay, LISTEN recovery, current call invitations and retained-page read ownership
use `test:realtime-performance` through Turbo on admin, API, runtime, team-admin
and client-core. Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the
CI test encryption ring. Runtime retention tests precede the API DB leg on that
database. The nullable routing migration, mixed-version delivery and replay
selection costs also need the explicit evaluation in
[realtime performance](realtime-performance.md); unit assertions do not replace it.
The runtime leg includes exact live UOA-to-local team mapping on PostgreSQL;
`test:live-team-mapping` isolates that unit/DB contract with normal prerequisites.
It checks both organisation bindings, current roster removal, organisation-wide
flags, hidden home ownership and the explicit stored-link background path.
The API leg includes original thread identity relay, ordinary selected-team
delivery and the existing immediate executor-resource-revocation control. Its
team freshness window must not cache an executor resource decision that was
previously checked on every status event.
`test:realtime-gate-concurrency --filter=@nessie/api` isolates the six controlled
held-authority unit cases with normal `^build`, exported `DATABASE_URL` and
`TZ=UTC`, without the runtime database-suite prerequisite. It proves same-key
concurrent WS questions, different keys/failure retry, issuance expiry and
retirement; it does not prove SQL, session admission or UOA transport authority.
The isolated cases also cover issuance expiry without a replacement question
and an older rejection arriving after a newer verdict; neither may extend or
erase the current authorization window.
Preserve its actual RED before changing the existing gate, then run the identical
GREEN and the full `test:realtime-performance` gate for real database coverage.
Run `test:ui:realtime-layer-performance`,
`test:ui:realtime-sharing-performance` and `test:ui:incoming-call-performance`
locally on admin. Each command starts its own UI process so DOM/TanStack setup
cannot leak between files. Preserve the real shared-handler RED before fixing
duplicate invalidation. These UI gates and the desktop/phone headless journeys
never run in CI.
The unit leg also checks the fixed task/board hint window across separate socket
tasks. Run `test:ui:retained-domain-performance` in its own local UI process for
real facade coverage, completion/target-read races, mixed pull refresh and a
covered-history gap revealed while the authoritative response is held. Retain
its failing pre-repair body-visibility oracle; source presence is not a pass.
Run `test:ui:global-gap-performance --filter=@nessie/admin` in a separate local
UI process with the same normal prerequisites. It drives only the canonical
global SSE gap while history, root and replies are covered, then holds/refuses
their independent reveal proofs. Its draft/scroll and global/sibling controls
do not rely on a thread stream. Preserve the unchanged-source result before
repairing a confirmed defect; this test never runs in CI.
Run `test:ui:global-gap-activity-performance --filter=@nessie/admin` separately
for the rich inbox facade. Its two cursor pages carry root/reply bodies and
need their own exact-page receipt: successful current-page recovery must not
release a dormant page. Preserve the actual RED before repair, then repeat the
same held/refused/empty-success and draft/scroll controls. This is a local UI
task with normal `^build`, exported `DATABASE_URL` and no CI invocation.
Run `test:ui:activity-event-coverage-performance --filter=@nessie/admin` in
another fresh local process. Actual global/thread streams prove that a healthy
global lane needs no extra inbox read for a local gap. Delivered global
disclosure/delete events reset covered rich bodies without a covered GET;
one held reveal read then accepts a fresh empty result. This task also keeps
normal `^build`, exported database/TZ and no CI invocation.
`test:ui:paged-read-cancellation-performance --filter=@nessie/admin` is a separate
local-only fresh UI process with normal `^build`. Its actual loopback HTTP
controls cover last-reader unmount/filter replacement, a surviving same-key
observer and a covered retained observer. Preserve the unchanged-source RED
before forwarding the existing query/transport signal; do not treat observer
disablement as permission to cancel a shared request. It has no DB authority
coverage and never runs in CI.

The shell tranche uses `test:interface-shell-performance` through Turbo on
admin, API, schemas and team-admin with its isolated database. It covers compact
agent/product contracts, live signed UOA admission, the News page and attention
reads, agent visibility and websocket/query-key regressions. System singletons
must have no aggregate operational metadata in current directory/configuration
reads, participant-readable placements, or realtime directory patches; legacy
strict full-record clients receive ordinary records only. PA shell GET/bootstrap
omit configuration while the internal voice reader remains complete. These
controls include real PostgreSQL and actual injected HTTP. Run
`test:ui:interface-shell-performance --filter=@nessie/admin` through Turbo locally
for shared identity rendering, one global alert subscription with one/two
summary readers, and ordinary/system selection with delayed directory and team
retirement. Each file runs in its own fresh UI process; these never run in CI.
The unit task includes the bounded shell response-listener failure lifecycle.
The separate
headless PERF-02 scenarios prove closed-bell traffic and owning-page controls;
they remain outside CI. See [shell read verification](interface-shell-reads.md).
The local-only `eval:interface-shell-news`, filtered to `@nessie/api`, runs
the exclusive News 100/1 archive measurement with exported `DATABASE_URL` and
`-- --evidence <absolute durable directory>`. It refuses CI and populated
archives, and is separate from ordinary shared-safe database regression tests.

The selector/continuation tranche uses `test:pagination-performance` through
Turbo on admin, API, schemas, team-admin and knowledge. It covers canonical workflow
installation contracts, bounded selector queries, guarded whole-set reads and
task-set continuation/total semantics, exact owning-installation selection and
latest-run projection/entitlement/SQL shape. Query-key family invariants remain
in the render-free gate. Its signed spaces HTTP case executes canonical session
and selected-team admission, signed UOA transport and real PostgreSQL/provider
pagination, including membership removal/restoration and refusal before resource
SQL. The route registration test bounds finite request-proof reuse. Existing
saved-directory key policy and Details viewport rules run in the admin leg.
Run `pnpm exec turbo run test:ui:pagination-performance --filter=@nessie/admin` locally for
`pagination-list-ui.test.tsx`, `workflow-summary-ui.test.tsx` and
`workflow-column-owner-ui.test.tsx`, followed by
`workflow-summary-freshness-ui.test.tsx` in its own existing-runner process so
the query observer first loads after browser globals. The latter exercises the
real bounded foreground interval, terminal/error stops, layer reveal and retired
responses. Run the PERF-09 headless scenarios locally too; neither belongs in CI.
Knowledge checks intersect readability and admitted team
ownership before both page selection and counting, including reverse/capped
pages and missing-team refusal. Signed route acceptance also requires the
reviewed selected-team admission predecessor. See [bounded selectors](bounded-selector-pagination.md).

The independent channel/board tranche uses `test:directory-board-performance`
through Turbo on API, runtime and team-admin with its isolated `DATABASE_URL`.
It covers unread/recency query equivalence, run-derived record batches, selected
team and grant boundaries, board placement and hierarchy reads. It contains no
browser or React-rendering tests. Its real-database fixture regression injects
failures after committed setup writes, verifies scoped recovery and foreign
fixture survival, and repeats normal cleanup. See [the channel/board evaluation](channel-directory-and-board-performance.md).

## Runs, budgets and recovery

Native voice provisioning proof, live UOA selected-team admission, retryable
voice-hook outages and both assistant-reply disclosure lanes use
`test:voice-authority` through Turbo on API, runtime and team-admin with an
exclusive migrated `DATABASE_URL`; see [voice authority](voice-authority.md).

Project-optional billing admission and null-safe root proof use `test:run-billing-origin` on API, runtime and worker through Turbo with `DATABASE_URL` exported; see [run budgets](../standards/tech-and-run-budgets.md).

Fenced takeover of abandoned root reservations and checkpoint recovery use
`test:run-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see
[run budgets](../standards/tech-and-run-budgets.md).

Durable composer sends, transactional agent wakes and same-key retry follow
[message recovery](message-recovery.md); run `test:context-integration`
through Turbo with `DATABASE_URL` exported.

Workflow admission, durable approval delivery and maintenance shutdown use `test:workflow-delivery`; narrow consumer gates are `test:workflow-completion-recovery` and `test:workflow-authoring-recovery`, with an exclusive migrated `DATABASE_URL`; see [the recovery delivery contract](../plans/2026-10-15-remediation-recovery-delivery.md).

Working-run steering records use the focused `test:thought-steering` Turbo gate
with exported `DATABASE_URL` and the CI test encryption ring; see
[working-run messages](../standards/working-run-messages.md).

App-connection continuation fairness uses `test:app-recovery-sweep` through Turbo with an exclusive migrated `DATABASE_URL`; see [recovery sweep verification](app-recovery-sweep.md).

Saved-actor app recovery authority and admitted-team probe propagation use
`test:app-recovery-delivery` on API/MCP-manage/worker through normal Turbo;
see [the bounded recovery delivery](app-recovery-delivery.md) for exact selection
and pending acceptance. This gate does not repeat the fairness sweep.

## Auth, sessions and tenancy

Menu loading, request-scoped UOA read reuse, sidebar conversation summaries,
safe Documents list projections and paginated saved reads use `test:menu-loading`
through Turbo with `DATABASE_URL` exported. Run only the packages changed by the
tranche. Rendering checks use local-only `test:ui:menu-loading`; browser journeys
remain local and headless. The checklist and exact evidence are in
[the menu-loading plan](../plans/2026-10-16-menu-loading.md).
The Documents tranche's admin prewarm, Finder navigation/source contracts and displayed-space/deep-link regressions
use `test:documents-menu-loading` and local-only
`test:ui:documents-menu-loading`, filtered to `@nessie/admin`.
The document-directory performance follow-up uses
`test:document-directory-performance`, filtered to `@nessie/api`,
`@nessie/knowledge` and `@nessie/worker` with `DATABASE_URL` exported. It covers batched history
authority, published-only captions, body-free project recency and existing
root/recent ordering. The worker leg retains the published-body release wrapper,
email/SMTP dispatch and current source/epoch/lock fences. No rendering tests run in this gate.
Session JWT compatibility, strict HS256 headers/claims, imported-key reuse,
expired-token exact-session logout, live revocation, UOA admission and Gmail
RS256 push verification use `test:jwt-auth` through Turbo on `@nessie/api` with
a migrated `DATABASE_URL`; see [session tokens](../deployment-modes-and-auth-spec/session-tokens.md).

One-off UOA debug login, recipient session ownership, and family logout follow
[debug login](../standards/debug-login.md). Run focused server checks through
`DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`.

UOA cold-start renewal, response recovery and refresh-family races use
`DATABASE_URL=… pnpm exec turbo run test:auth-refresh --filter=@nessie/api`;
see [authentication](../deployment-modes-and-auth-spec/authentication.md#refresh-tokens-rotating-server-tracked).

The team switcher's avatar sources — the selected team reads the current-team relay first and keeps an uploaded picture, every other row keeps UOA's versioned public URL — use `test:custom-themes` on `@nessie/admin` through Turbo and the local headless `test:e2e:team-avatar-switcher` journey; see [browser suites](browser-suites.md) and the team avatar row in [functionality](../functionality.md).

Browser team-entry handoffs preserve the selected named-cookie sign-in across origins; the focused `test:tenant-handoff` Turbo gate and local headless `test:e2e:tenant-handoff` journey follow [tenant handoffs](tenant-session-handoff.md).

## Mail and Clients

Mail processing, attachments, sender inboxes, Clients composition and Gmail Send recovery
follow the [mail verification checklist](../standards/testing.md#mail-verification),
which retains their focused Turbo gates and local headless journeys.
Customer-answer recovery and ordinary restart context fences share the API/worker
`test:clients-questions` gate in [support verification](clients-questions.md).

- Mail arrival receivers, leased listeners and account recovery intervals use the focused `test:mail-events` Turbo gate and local headless account journey in [mail arrivals](mail-arrival-events.md).

- SMS Admin mock review and Twilio field/flow evidence follow [the provider contract](clients-sms-provider-contract.md) and [journey evaluation](clients-sms-ui-evaluation.md); `dev:sms-review` uses the worktree's normal port resolver and no live provider calls.

- Production SMS credentials, shared API/worker runtime and unavailable UOA quotation/admission boundaries follow [deployment configuration](../deployment/configuration.md#clients-sms-runtime); provider recovery and source evidence follow [the production ledger](clients-sms-production-provider.md).

- Clients Add contacts (by hand, import, pasted text) and contact-list verification follow [the client import evaluation](client-import-e2e.md), using this worktree's ports and a dedicated migrated database for API tests.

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

- Generated-document recovery uses `test:document-recovery` through Turbo and the headless `@nessie/admin` `test:e2e:document-recovery` journey; see [document recovery](document-recovery.md).

Documents creation receipts, scoped retry and publication CAS, native policy/page/attachment ordering and document stream recovery use `test:documents-recovery` and the narrow `test:documents-publication-cas`/`test:documents-provider-fixture`/`test:documents-worker-write`/`test:documents-publication-lock` through Turbo; see [Documents recovery delivery](documents-recovery-delivery.md). Admin consumers use the same focused unit task, the single-case `test:documents-draft-identity`, local-only `test:ui:documents-recovery` and headless `test:e2e:documents-recovery`; see [consumer ownership and verification](documents-recovery-consumers.md).

Knowledge publication races, owner-memory sharing proofs and automatic-email
prompt admission use `test:source-provenance` through Turbo with an exclusive
migrated `DATABASE_URL`; see [source proofs](../standards/source-provenance.md).

- Exact human [published-body sharing](../standards/document-body-sharing.md), same-page published-base amendments, source-entitled draft review and published-only reading follow [agent documents](../standards/agent-documents.md); run `test:document-links` through Turbo on knowledge/API/worker with an exclusive migrated `DATABASE_URL`, and the headless `test:e2e:agent-documents-disclosure` flow for reader changes.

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
  Executor code expiry/retry, CLI compatibility and swept-receipt recovery use `test:executor-pairing` through Turbo on executor and executor-manage, with an exclusive migrated `DATABASE_URL` for the server tests; see [executor pairing](../executor-pairing.md).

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

## Agents, conversations and boards

- Agent to-do lifecycle, completion-card association and explicit continuation adoption follow [the focused checklist verification](agent-todo-lifecycle.md); run `test:todo-lifecycle` through Turbo with `DATABASE_URL` exported.

- Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](../plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).

DeepWater brief origins, actions, visibility and delivery use the focused
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/api`
gate, with the hosted-mode test encryption ring exported as described in
[testing](../standards/testing.md); see [DeepWater](../standards/deepwater.md).
The same task on `@nessie/runtime` and `@nessie/worker` verifies independent stages and verified early-summary receipts.

Agent/dashboard route responsibilities and the retained Documents owner follow [route size boundaries](../standards/route-size-boundaries.md); the focused `test:route-size-boundaries` Turbo gate and `lint:size-boundaries` static checks preserve normal prerequisites. DB build metadata stays with its cached outputs; see [incremental build cache](../standards/build-and-release.md#database-incremental-build-cache).

- Private ticket-worker attribution in REST/MCP follows [ticket-work](../standards/ticket-work.md#private-workers-on-shared-tickets); its focused gate is `turbo run test:ticket-display` with `DATABASE_URL` exported.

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

Run `test:selected-team-admission` through Turbo on API, admin and client-core
with the actual isolated DATABASE_URL, UTC and synthetic encryption ring. It
covers exact UOA team admission, real Me/HTTP refusal before resource reads,
identity-only receipt isolation, actual PostgreSQL refresh rotation with refused
remembered selection and preserved source credential, explicit target switching,
local-mode controls, shared renewal mapping and admin mutation replay fences.
The existing real-app headless recovery flow remains local only; prove denied B
is retired while A renewal is held/unavailable, then only fresh A can activate.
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
