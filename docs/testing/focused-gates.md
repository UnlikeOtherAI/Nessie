# Focused verification gates

Lifecycle-disabled private Git dependencies: [scoped preparation](private-git-preparation.md).
The tooling gate is `node --test scripts/private-git-package-build.test.mjs`;
it runs real compiler canaries without invoking package lifecycle hooks.

Selected-team executor session and legacy management metadata:
[authority checks and the separate computer-grant write boundary](executor-session-authority.md).

Security secret subject references: [migration and authority boundary](security-secret-subjects.md).
Run `test:secret-uoa-subject-authority --filter=@nessie/api --concurrency=1`
through Turbo with an isolated migrated `DATABASE_URL`.
The source-integrated runtime authority gate is `pnpm exec turbo run
test:secret-vault-authority --filter=@nessie/api --concurrency=1`. It includes
PostgreSQL, route and Infisical adapter regressions; export `TZ=UTC` and the
standard hosted encryption fixture inputs. Registration does not claim it passed.

Public executor extraction: [source pins, portable builds and consumer checks](executor-public-source.md).

T3 sessions: [contracts, source preparation, request privacy and PostgreSQL mapping](focused-gates/t3-sessions.md).
T13 answer and canonical-vault source: [scoped qualification and current blockers](secret-session-answers.md).

Photo input, private-source recovery and read-only CRM hours follow [photo and CRM gates](focused-gates/photo-and-crm.md).

Finance mock workspace: [source parity and headless desktop/phone journeys](finance-mock.md#local-verification).
Finance shared Help/assistant and native WebMCP: [local flows and complete control inventory](finance-mock.md#shared-help-assistant-and-webmcp).
Finance WF prototype: `node docs/plans/2026-11-04-finance/verify-prototype.cjs`
checks desktop/phone routes, actions and layout. `node docs/plans/2026-11-04-finance/verify-journeys.cjs`
checks intake, evidence, financial outcomes and leave/reopen continuity.
Use the local environment in the [proposal](../plans/2026-11-04-finance/README.md#reproduce-the-preview)
and [journey audit](../plans/2026-11-04-finance/journey-audit.md). Neither runs in CI,
builds Nessie applications, uses a database or verifies production Finance behavior.
`test:web-gathering`: [public web gathering](web-gathering.md#verification-and-cost).
`test:tool-results`: [tool-result bounds and retained originals](context-recovery-evaluation.md#deterministic-tool-result-gate).

Request timing (`Server-Timing`, `Timing-Allow-Origin`, the slow-query log):
`turbo run test:request-timing --filter=@nessie/api --filter=@nessie/runtime
--filter=@nessie/db --concurrency=1` with `DATABASE_URL` exported; only the db
leg opens Postgres, read-only. See [request timing](../deployment/request-timing.md).

Private checklist source admission: `turbo run test:todo-source-admission
--filter=@nessie/worker --concurrency=1` with an exclusive migrated `DATABASE_URL`
and the hosted test encryption ring exported. This gate covers the exact agent
audience, owner/home lineage and private handler persistence; see
[personal checklist scope](../plans/2026-09-30-personal-todos-and-tool-discovery.md).

Qwen non-thinking utilities and Vercel Anthropic continuations:
`turbo run test:provider-compatibility --filter=@nessie/runtime --concurrency=1`
with `DATABASE_URL` exported. This synthetic emitted-wire gate covers main,
tool continuation, worker-shaped, silent/JSON review and raw Designer requests;
it makes no live provider calls. See [provider reasoning](../standards/inference-reasoning.md).

Multilingual tool-group coverage: `turbo run test:tool-groups --filter=@nessie/worker`
with `DATABASE_URL` exported. This unit gate checks catalog coverage, probe
behavior and fixed-matrix identity/replay/fencing without a database connection
or provider call. The plan-only `eval:tool-group-matrix` export is described in
[the FullSend matrix contract](fullsend-tool-group-matrix.md). The separate opt-in
`eval:tool-groups` command defaults to a plan; see
[tool-group language evaluation](tool-group-language-evaluation.md).

The same `test:tool-groups` task on API and admin checks the authenticated
[fixed-bank transport](tool-group-evaluation-transport.md), durable scoped
PostgreSQL claims, exact provider dialects, readback and render-free WebMCP
registration. Export an exclusive migrated `DATABASE_URL`; live provider calls
remain opt-in and are never part of this gate.

Inbound SMS delivery, passive sender boundaries and automatic receipt recovery:
`test:sms-inbox` through Turbo on team-admin, API and admin with an exclusive
migrated `DATABASE_URL`; see [SMS inbox delivery](sms-inbox-delivery.md).

Required instruction repair and same-run recovery: see the
[focused server gates and headless journey](agent-core-restore.md).

Document extraction and Mistral OCR recovery: `turbo run test:document-extraction --filter=@nessie/worker` with `DATABASE_URL` exported; see [document extraction](../standards/document-extraction.md#verification).

Whole-file preparation, research, source access, indexing recovery and bulk document actions use
`turbo run test:document-workflow` on worker, API, knowledge and admin with
`DATABASE_URL` exported. Run the headless admin `test:e2e:document-preview`
journey locally for desktop and phone viewer states; see
[document preview evidence](document-preview/README.md). Bulk selection, ZIP download, move/delete and `test:e2e:documents-bulk` follow [bulk document actions](documents-bulk-actions.md).

The per-feature Turbo gates and local headless journeys that used to sit in
`AGENTS.md`, moved here verbatim on 2026-10-15 so that file carries only what
every session needs. Each entry names what it covers, the gate to run and the
document that owns the contract. Find every component your diff touches here
before verifying; the general rules (Turbo only, `DATABASE_URL` exported, UI
suites never in CI, Playwright headless) are in
[the testing standard](../standards/testing.md) and `AGENTS.md`.

## Worker receipts

Worker report evidence and strict completion-review repair use
`pnpm exec turbo run test:worker-receipts --filter=@nessie/worker --concurrency=2`
with an exclusive migrated `DATABASE_URL` and the hosted test encryption ring.
This includes the real worker/delegation pipeline: the model fixture reads a
successful persisted tool id from its actual transcript, returns that receipt,
and the parent receives it beside the verified fixture effect. It also checks
foreign-evidence refusal and content-free schema diagnostics. These fixtures
do not replace the signed-in direct-provider journey.

## Documents folders for agents

With an exclusive migrated `DATABASE_URL` and `TZ=UTC`, run `pnpm exec turbo run
test:knowledge-folders --filter=@nessie/knowledge --filter=@nessie/worker
--concurrency=2`. The real PostgreSQL cases cover concurrent exact-folder reuse,
native published/no-version properties, team/private/restricted and collision
refusals, plus worker dispatch, discoverability and original-admission custody. The
gate also interleaves a real transfer with folder creation, checks changed audiences
and refuses private-source publication in versionless titles, including former
project members who still own a space, inherited folder shares and public-project
readers outside its membership. Agent-source fixtures distinguish public-channel
reach from an unbound visibility flag. Existing ticket publication, canonical
creation lock-order and version-writer tests run in the same gate. No browser or
native build is needed for this machine-only adapter.

## Sidebar name resizing

See [Docs browsing gates](focused-gates/docs-browsing.md) for filename, category,
resize-pill and headless shrink/grow checks.

## Page loading

Channel recency, unread DMs, agent activity and conversation lists, background
suggestions, and alert reads use the [page-loading gates](page-loading.md).
Whether a screen moves while its reads arrive is measured by the local headless
`@nessie/admin test:e2e:loading-stability` suite ([loading stability](loading-stability.md)).

## Optional product counts

`pnpm exec turbo run test:product-usage --filter=@nessie/admin --concurrency=2`
covers consent, bounded counters, actual command outcomes and browser transport.
Run `pnpm --filter @nessie/admin test:e2e:product-usage` locally and headless on
an isolated admin port (5280 for live QA). It renders the actual settings menu
and Profile page on desktop and phone in the Nessie and Midnight themes. No
database writes or native build is required. See [product counts](product-usage.md)
for the closed data contract, build input and production release gate.

## Homepage team links

Run `DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/web` for the
website's render-free cookie, link, embed and landing-response unit tests.
React rendering tests use `pnpm --filter @nessie/web test:ui` locally; the
ordinary `test` command includes only `*.test.ts`, while `test:ui` includes
`*.test.tsx`. Keep these suites separate so rendering never enters CI.

## Website languages

`pnpm lint:translations` holds every website language to the British English
catalogs (keys, array lengths, placeholders, markup tags, address slugs), and
`pnpm audit:translations` adds the English-left-behind check.
`pnpm --filter @nessie/web build` prerenders every page in every language and
fails on any component that touches the browser during render;
`NESSIE_PRERENDER_LOCALES=en-gb,ar,ja` limits a local check to a few languages.
See [website localisation](../standards/website-localisation.md).

Run `pnpm --filter @nessie/web test:e2e:team-links` locally and headless for
changes to the signed-in team cards or adjacent hero geometry. It checks every
card's pointer targets, hover, click/tap destinations and keyboard navigation
across desktop, tall desktop, tablet and phone viewports. This browser command
never runs in CI. See [homepage team links](home-team-links/README.md).

## Protected credential-authority promotion

GitHub board sources: [deployment credentials, issue workflow and history-import gates](github-board-sources.md)
cover atomic credential updates, rejected input, secret-free transport,
all-age open issues, checkpoint recovery and subsequent polling.

Run `node --test scripts/credential-authority-cutover.test.mjs` on a Linux host
for deployment guard, launcher or cutover-stage changes. The isolated Docker and
process fixtures cover UOA floor-one upgrades, rejected legacy mirror images,
failed holder-stop retry, partial migration retry and inherited deployment locks.
They never stop a real runtime or mutate a real database. Windows Git Bash skips
the Linux `flock` cases, so it cannot establish the complete gate. See
[credential-authority cutover](../deployment/server-codex-retirement.md).
## Admin form validation

For shared field errors and invitation validation, run `node
admin/e2e/member-management/validation.mjs` against this worktree's admin dev
server with `NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE=1`. The headless journey covers
empty and malformed email in team and organisation invitations at desktop and
phone widths; it saves screenshots under `e2e/screenshots/form-validation/`.
Pass `--before` against the pre-validation revision to assert native validity
without expecting the inline error. The current-team People baseline is
`075bae7455`; its fixture has no organisation team picker.
Run focused `@nessie/admin` UI tests locally, and `pnpm lint:translations` for
the error copy. See [the design system](../standards/design-system.md).

The Comms mailbox validation journey uses the real connection dialog and its
mocked API at 1280px and 390px. Run
`pnpm --filter @nessie/admin test:e2e:comms-validation`; set
`FORM_VALIDATION_MODE=before` against the pre-change revision and `after` on
the changed revision to capture matching empty address, password, and server
states. Set `FORM_VALIDATION_SHOTS_DIR` to keep each capture set outside the
checkout. The old address step disables Continue while empty, so its Before
capture shows the untouched form; the password and server Before captures
show the empty submit attempt. The updated address step captures the inline
error after submit. For the other actual Comms forms, run
`pnpm --filter @nessie/admin test:e2e:comms` with `COMMS_SHOTS_DIR` set to a
directory outside the checkout, `pnpm --filter @nessie/admin test:e2e:finance-cards`
for the Xero own-app connection, `pnpm --filter @nessie/admin test:e2e:crm-records`
and `pnpm --filter @nessie/admin test:e2e:crm-profiles` for CRM field and object
definitions, `pnpm --filter @nessie/admin test:e2e:comms-import` for the sheet
and list flows, `pnpm --filter @nessie/admin test:e2e:newsletter-signup` for
consent, and `pnpm --filter @nessie/admin test:e2e:clients-sms` for first SMS
and email messages. These existing journeys now capture the empty submit states
at 1280px and 390px where their fixture already exercises both widths. Set
`FORM_VALIDATION_EXPECT_INLINE=0` on the base revision to capture the matching
pre-change state without assertions that require the inline errors; set it to
`1` or omit it on the changed revision. Each suite has its own `*_SHOTS_DIR`
environment variable, and screenshots should stay outside the checkout. These
suites are local only and never run in CI.

`pnpm --filter @nessie/admin test:e2e:crm-definition-validation` checks the
DeepCRM record type required fields and nested JSON property key/label errors
at 1280px and 390px. It asserts invalid attempts make no fixture writes. Set
`FORM_VALIDATION_EXPECT_INLINE=0` on the 30f9 baseline to capture the native
browser validation state; the final runner asserts inline error and ARIA state.

Residual Comms submit validation is covered by the same paired desktop/phone
journeys: `test:e2e:connected-mail` checks an empty recipient before sending,
`test:e2e:crm-profiles` checks a malformed URL in a typed CRM field,
`test:e2e:clients-sms` checks an empty and zero prepaid amount,
`test:e2e:newsletter` checks empty campaign, duplicate and template names,
`test:e2e:newsletter-signup` checks empty signup-form and challenge settings,
`test:e2e:contact-forms` checks an empty contact-form name, and
`test:e2e:index-consistency` checks the empty feedback title and details.
Each journey uses `FORM_VALIDATION_EXPECT_INLINE=0` on the base revision and
the default inline assertions on the changed revision; its suite-specific
`*_SHOTS_DIR` variable keeps paired screenshots outside the checkout. The
signature details form has no required fields or native constraints, and the
import mapping form uses custom mapping status with plain controls, so neither
has an empty-submit screenshot state to add. These are local-only journeys.
## People invitations

Run local headless `@nessie/admin test:e2e:invite-current-team` for the People
invitation dialog. It checks the organisation form has no team picker or paging,
the request names the current team even when UOA's active team ID differs from
the local session context, and a roster for another team still sends to that
named team at desktop and phone widths. See
[member management](member-management-e2e.md).

## Native build and release scope

Run `node --test scripts/native-build-inputs.test.mjs scripts/ci-scope.test.mjs
scripts/ci-scope-integration.test.mjs scripts/release-components.test.mjs` for
native CI or automatic-release input changes. These are Node/Git regression
checks; they do not compile native apps or need a database. They cover unrelated
lockfile edits/removals, native workspace and transitive dependencies, build
configuration, API/admin task diffs and edge publication. The main-CLI fixture
uses a POSIX shell and also runs on a POSIX host. See
[verification scope](../standards/testing.md#verification-scope).

## Site agent pilot

[Site Agent verification gates](site-agent-gates.md) lists the SDK, API/admin,
helper availability, protected-frame, capability and procedure-publication gates,
including their database, browser, evidence and live-provider boundaries.
Run the gates for the shared owners changed by the diff; browser journeys stay
local and headless.

## SSO CI contracts

The UOA original-authority, signed memory transport and SSO fixture gates are in [SSO CI contracts](sso-ci-contracts.md).

## Native screen-bar ordering

Run `@nessie/mobile` tests through Turbo with `DATABASE_URL` exported, plus
mobile TypeScript and scoped ESLint after changing the native partition helper.
The pure tests check retention separately from authored output order across
slot budgets 1–4 and infinite width, disabled actions, all descriptor kinds,
text-primary overflow and pinned Focus/Account.

For rendered changes, use `admin/e2e/header-actions/native-server.mjs` locally
with a dedicated resolved API/admin port pair and `NESSIE_HEADER_SOURCE_ROOT`
pointing to the exact base archive or final source root. It serves the actual
SPA and page publishers with controlled HTTP/WebSocket data. A source-matched
iOS dev client and Metro load the native renderer; the control endpoint only
selects fixture data and observes actual published descriptors. Capture the
changed inline/More states on matching simulator sizes. This native UI gate
runs locally only, never in CI. The exact exercised matrix and exclusions live
in [header actions](../design-system/header-actions-audit.md).

## iOS device update identity

Direct-install identity checks use `node --test scripts/install-ios-device.test.mjs`.
The [device update guide](ios-device-updates.md) covers read-only physical-device
preflight, same-identity updates and the legacy/current app boundary. No native
compilation is needed for changes limited to this installer.

## Native attachment downloads

The bounded authenticated file-export bridge uses `test:file-download` on
`@nessie/admin` and `@nessie/mobile` through Turbo with `DATABASE_URL` exported.
These pure source tests need no dependency build or database reads. They cover
binary integrity, file metadata, native version support, transfer bounds,
ordered acknowledgements, OS failures and context retirement during export.
The [native shell contract](../navigation/native-shell.md#file-export) owns this
behavior. Native dependency changes also require an Android compile; the
attachment viewer's separate headless journey verifies its web doorway.

## MCP endpoint sign-in

OAuth, discovery, consent and per-tool team admission checks follow
[the MCP endpoint gate](mcp-endpoint.md).

## Runs, budgets and recovery

Native voice provisioning proof, live UOA selected-team admission, retryable
voice-hook outages and both assistant-reply disclosure lanes use
`test:voice-authority` through Turbo on API, runtime and team-admin with an
exclusive migrated `DATABASE_URL`; see [voice authority](voice-authority.md).

Project-optional billing admission and null-safe root proof use `test:run-billing-origin` on API, runtime and worker through Turbo with `DATABASE_URL` exported; see [run budgets](../standards/tech-and-run-budgets.md).

Fenced takeover of abandoned root reservations and checkpoint recovery use
`test:run-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see
[run budgets](../standards/tech-and-run-budgets.md).

The memory block budget, its packer and caps, the per-section prompt telemetry
and the prompt-size gate run with `pnpm exec turbo run test:prompt-budget
--filter=@nessie/worker` (no database). A failing ceiling names the adapter and
its delta; raise it in `worker/test/fixtures/prompt-budget.json` only in the
change that grows it. The Timing rows render in the admin's local
`run-timing-section` UI test; see [run budgets](../standards/tech-and-run-budgets.md).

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

See [auth, session and tenancy focused gates](auth-session-focused-gates.md) for
UOA authority, live person display, session renewal, menu loading and tenant entry.

Canonical secret-vault authority uses the API and PostgreSQL regressions in
[vault authority verification](secret-vault-authority.md), including the existing
Secrets and agent-card capture doors, pinned historical subjects and exact-team locks.

## Mail and Clients

Customer services, outreach batches and templates use
[their focused gates](focused-gates/customer-services-and-outreach.md).

Mail processing, attachments, sender inboxes, Clients composition and Gmail Send recovery
follow the [mail verification checklist](../standards/testing.md#mail-verification),
which retains their focused Turbo gates and local headless journeys.
Original hosted-mail authority is covered by `test:agent-email-processing` and
`test:agent-email-external` on the worker, `test:agent-email-identity` on team-admin,
and `test:agent-email` on the API. Runtime `test:enterprise-sso` also verifies the
canonical self-profile boundary. Export a migrated isolated `DATABASE_URL` for
all Turbo runs; the processing gate includes pending-work retention when the
original UOA credential is unavailable.

Customer-answer recovery and ordinary restart context fences share the API/worker
`test:clients-questions` gate in [support verification](clients-questions.md).
Saved replies have a standalone local headless gate,
`pnpm --filter @nessie/admin test:e2e:comms-saved-replies`, for desktop WebMCP
list/create/import/picker/save-as edit and fixture readback plus the phone
directory layout. It uses the shared Comms API fixture and real admin components;
all writes are intercepted and no message is sent.

Public website language selection and chat use the [website focused checks](website-focused-gates.md).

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
The signup forms' embed script and its route also run alone, with no database:
`pnpm exec turbo run test:newsletter-embed --filter=@nessie/api`.
Signup forms in the admin, their hosted pages, marketing consent on a record,
the Spam protection settings and the website rows on Clients › Channels run as
the local headless `test:e2e:newsletter-signup` screens and journeys at 1280
and 390 ([browser suites](browser-suites.md)).
Contact forms follow [contact forms](../standards/contact-forms.md#verification):
`test:contact-forms` through Turbo on `@nessie/api` and `@nessie/worker` with
`DATABASE_URL` exported; the shared signup machinery stays under `test:newsletter`.

## Documents and knowledge

- [Wireframe package and thread SSE verification](wireframe-packages.md) covers
  the focused gates, database requirements, folder sync, and local/FullSend journeys.

- Spreadsheet live publication and legacy draft repair use
  `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:spreadsheet-publication --filter=@nessie/knowledge --concurrency=2`.
  Use an isolated migrated test database; see [spreadsheets](../standards/spreadsheets.md#publication-is-the-live-workbook).

- **Collaboration presence** (documents and spreadsheets;
  [standard](../standards/collaboration-presence.md)):
  `DATABASE_URL=… pnpm exec turbo run test:collab-presence --filter=@nessie/schemas --filter=@nessie/knowledge --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --concurrency=2`
  — the wire schemas and helpers; the publish door and the snapshot collector;
  the lane, ingress and snapshot routes through the route fixture; the
  two-replica case (`api/test/knowledge-multi-instance.test.ts`, which needs an
  exclusive migrated database); the worker publisher, run registry,
  `sectionAtOffset` and `kb_page_presence` against Postgres and a real
  LISTEN/NOTIFY lane; the admin store, renderer and anchor walk. Local only:
  `pnpm --filter @nessie/admin test:ui:collab-presence` for the strip's states,
  `pnpm --filter @nessie/admin test:e2e:collab-presence` for the fixture states
  (with `COLLAB_PRESENCE_EVIDENCE_DIR` outside the checkout),
  `test:e2e:collab-presence-journey` for the real two-person-plus-agent
  journey on a fresh database, and the existing `test:e2e:spreadsheets`
  `two-browsers` and `agent-presence` cases. See
  [collaboration presence verification](collab-presence.md).

- Floating spreadsheet controls use local headless `@nessie/admin test:e2e:spreadsheet-shell`
  and local UI `node scripts/run-tests.mjs ui test/spreadsheet-pane.test.tsx` from `admin/`.
  `SPREADSHEET_EVIDENCE_DIR` keeps screenshots outside the checkout. The folder welcome
  journey also checks all three creation doorways and their absence for readers.

- Selected-folder guidance, illustrated empty states and uploads use the local headless `@nessie/admin test:e2e:docs-folder-welcome` journey. Set `DOCS_FOLDER_EVIDENCE_DIR` outside the checkout; see [folder welcome](../plans/2026-09-16-documents-finder-ui/uploads-and-indexing.md#selected-folder-welcome). Shared `EmptyState` composition also uses local-only `node scripts/run-tests.mjs ui test/content-kit.test.ts` from `admin/`.

- Agent memory placement uses local headless `@nessie/admin test:e2e:agent-memories`
  with external `AGENT_MEMORY_EVIDENCE`; `AGENT_MEMORY_PHASE=before` captures
  the base. It checks profile tabs, Back and direct URL restoration, supported
  built-in/reader boundaries, and desktop/phone Documents and Instructions
  chrome alongside memory states. See [agent memories](../standards/agent-memories.md#tests).

- Generated-document recovery uses `test:document-recovery` through Turbo and the headless `@nessie/admin` `test:e2e:document-recovery` journey; see [document recovery](document-recovery.md). Streaming media uses the same runtime gate and local headless `@nessie/admin test:e2e:audio-preview`; see [media previews](attachment-viewer.md#streaming-audio-and-video).

Documents creation receipts, scoped retry and publication CAS, native policy/page/attachment ordering and document stream recovery use `test:documents-recovery` and the narrow `test:documents-publication-cas`/`test:documents-provider-fixture`/`test:documents-worker-write`/`test:documents-publication-lock` through Turbo; see [Documents recovery delivery](documents-recovery-delivery.md). Admin consumers use the same focused unit task, the single-case `test:documents-draft-identity`, local-only `test:ui:documents-recovery` and headless `test:e2e:documents-recovery`; see [consumer ownership and verification](documents-recovery-consumers.md).

Knowledge publication races, owner-memory sharing proofs and automatic-email
prompt admission use `test:source-provenance` through Turbo with an exclusive
migrated `DATABASE_URL`; see [source proofs](../standards/source-provenance.md).

- Exact human [published-body sharing](../standards/document-body-sharing.md), same-page published-base amendments, source-entitled draft review and published-only reading follow [agent documents](../standards/agent-documents.md); run `test:document-links` through Turbo on knowledge/API/worker with an exclusive migrated `DATABASE_URL`, and the headless `test:e2e:agent-documents-disclosure` flow for reader changes.

- Platform Skills uses the shared Documents browser/editor/history; its opt-in preview flag and headless journey follow [the platform Skills UI guide](platform-skills-ui.md).

- Platform-owned skill documents, published agent reads and seed maintenance follow [platform skills](../standards/platform-skills.md); run `test:platform-skills` through Turbo with a dedicated `DATABASE_URL`.

## Executors

See [executor focused gates](executor-focused-gates.md) and [Computers menu and monitor checks](dev-computers.md),
including the scoped saved-read `test:menu-loading` gate and local headless
`test:e2e:computer-cache` reload/reconciliation journey.

## Folder sync

Run the focused Turbo gate with an exclusive migrated DATABASE_URL and TZ=UTC.
Package coverage, simulator replay, console checks and the headless desktop/phone
journey are in [folder-sync verification](folder-sync-verification.md#focused-gates).

## Agents, conversations and boards

- Board creation, settings and project navigation: `pnpm exec turbo run test:boards-only --filter=@nessie/admin --concurrency=2`. The local headless `pnpm --filter @nessie/admin test:e2e:boards-only` journey checks desktop and phone creation, empty-name validation, failed-create retry and persisted rename against HTTP fixtures. Set `BOARDS_EVIDENCE` outside the worktree for screenshots. Database migration and API integration remain separate checks.

- Memory outcome attribution — the run id on recall-ledger rows, applied memories, the verifier, reaction, next-turn and terminal outcomes, failed-run episodes, the ranking prior and the `use` outcome report — runs with `DATABASE_URL=… pnpm exec turbo run test:memory-outcomes --filter=@nessie/memory --filter=@nessie/worker --filter=@nessie/api --concurrency=2` against a migrated database the worker may use exclusively; see [agent memories](../standards/agent-memories.md#learned-recall-and-admission) → "Use".

- Agent to-do lifecycle, completion-card association and explicit continuation adoption follow [the focused checklist verification](agent-todo-lifecycle.md); run `test:todo-lifecycle` through Turbo with `DATABASE_URL` exported.

- Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](../plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).

- The agent-learning evaluation harness (fixture-world engine replay, the scripted-pipeline arms, and the no-import / no-leak rules) uses `DATABASE_URL=… pnpm exec turbo run test:learning --filter=@nessie/worker --concurrency=1` against a dedicated database; the live `eval:learning` runner is request-only. See [learning evaluation](agent-learning-evaluation.md).

DeepWater brief origins, actions, visibility and delivery use the focused
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/api`
gate, with the hosted-mode test encryption ring exported as described in
[testing](../standards/testing.md); see [DeepWater](../standards/deepwater.md).
The same task on `@nessie/runtime` and `@nessie/worker` verifies independent stages and verified early-summary receipts.

Agent/dashboard route responsibilities and the retained Documents owner follow [route size boundaries](../standards/route-size-boundaries.md); the focused `test:route-size-boundaries` Turbo gate and `lint:size-boundaries` static checks preserve normal prerequisites. DB build metadata stays with its cached outputs; see [incremental build cache](../standards/build-and-release.md#database-incremental-build-cache).

The same API gate includes `agent-detail-authority-postgres.test.ts`: a listed
UOA agent must open through `GET /api/agents/:agentId` with the request's original
human authority. It covers an administrator's unbound team agent, an owned private
agent, foreign-team refusal, copied authority and revoked custody without local
membership mirrors. It also reads the granted agent's browser status through the
shared runtime access predicate, including copied-custody 503 and revoked-access
404 outcomes. Runtime `test:site-agents` includes unavailable-agent-read cases.
Browser permission remains the existing Browser switch in
the agent's Access tab; connection keys live in Apps and connections → Cloud browser
and the company/team Cloud browsers section of Company connections.

API `test:finance-browser` includes `browser-uoa-direct-authority-postgres.test.ts`:
the person's own conversation opens the selected team's browser and grants
manual control only after the existing team-sharing confirmation, with original
UOA custody and no membership mirrors. It verifies copied, retargeted and revoked
authority and transaction rollback when sharing is unconfirmed. Run the same
gate on `@nessie/browser-cloud` for the local-install and control-lifecycle cases.
Local headless `node admin/e2e/agent-browser-access/run.mjs` checks Settings →
Access, a real protected browser grant and its persistence after reload, and the
selected team's editable password-style key field at 1280 and 390 pixels. It also
follows the own-conversation Browser doorway (including the compact phone header),
selects Team and verifies the real direct-browser read and enabled Open button. Export
a dedicated migrated `DATABASE_URL`, fixed worktree ports, `CHROMIUM_PATH` when
needed and an external `AGENT_BROWSER_EVIDENCE` directory. It creates no provider
session and does not submit a Browserbase key. This browser journey never runs in CI.
Build the admin's workspace dependencies first through Turbo
(`pnpm exec turbo run build --filter='@nessie/admin^...' --concurrency=2`);
the journey starts the source-based API and Vite server from its own checkout.

- Private ticket-worker attribution in REST/MCP follows [ticket-work](../standards/ticket-work.md#private-workers-on-shared-tickets); its focused gate is `turbo run test:ticket-display` with `DATABASE_URL` exported. Card opening, per-column scrolling and paired-MCP assignment checks follow [card tools](card-tools.md).
- Ticket documents and automatic folders: `pnpm exec turbo run test:empty-document-folders --filter=@nessie/api --concurrency=2` covers database-free route fixtures and archive planning. Run local headless admin `test:e2e:empty-document-folders`; see [the folder audit](automatic-document-folders.md). For document/folder links, run `test:ticket-documents` through Turbo on API/worker with an exclusive migrated `DATABASE_URL`, and local `test:e2e:ticket-document-links` on admin; see [ticket activity](../standards/ticket-activity.md#internal-document-and-folder-links).

- Managed Linear setup and exact-state move controls use the local `test:e2e:linear-managed` journey and `test:linear-managed` gate in [managed boards UI verification](linear-managed-boards-ui.md).

- Conversation check-back reminders and their in-context controls follow [ticket-work reminders](../standards/ticket-work-reminders.md).

- Saved recurring-task amendments use `schedule_task` with the existing task ID; the contract and focused `test:conversation-actions` gate are in [personal-assistant tools](../standards/personal-assistant-tools.md#amend-recurring-conversation-work).

- Agent failure replies and versioned run stop/approval/access notices persist typed keys; the client translates conversation rows, previews and copy actions in the viewer's language. See [localization](../standards/localization.md) and [conversation verification](conversation-actions.md).

- Structured global-agent mentions and channel invitations use `test:agent-mentions` through Turbo on API and Admin with an exclusive migrated `DATABASE_URL`; the local headless `@nessie/admin test:e2e:agent-mentions` journey checks consent, exact binding destination and trigger, typed refusal handling, draft preservation and the non-admin next step at desktop and phone widths. See [agent-channel binding](../standards/agent-channel-binding.md#mentions-and-consent).

- Instance announcement dismissal and desktop title-bar hit targets follow [announcements](../announcements.md); the focused headless gate is `test:e2e:announcement-strip`.
- The News editor's blank-title rejection uses the local headless `node admin/e2e/news-validation/run.mjs` fixture; it checks field ARIA and blocks writes without requiring a database.
- Project visibility, remote Markdown images, board binding bursts, patch rollback, announcement embed CSP and newsletter edit/undo use the focused [Admin mutation delivery gates](admin-mutations-delivery.md); live `/me` retirement, unchanged-permission refresh and StrictMode restored reads use [live entitlement delivery gates](live-entitlements-delivery.md).

## Apps and catalogues

- Persisted connector descriptor names, fingerprints and grant compatibility use
  `test:registry-descriptor` on MCP-manage/API/worker through Turbo; scope and
  pending acceptance are recorded in [descriptor delivery](connector-descriptor-delivery.md).

- Agent Store's focused server gate is `turbo run test:agent-store` with `DATABASE_URL` exported; the [store test guide](agent-store-real.md) also describes its real-stack browser evaluation.
- Product validation residuals use local headless `test:e2e:agent-store` plus `test:e2e:product-validation-residual`. The Agent Store journey asserts remove-reason, review-note, rejection-reason and install-model errors, their field associations, and no mutation on blank submissions. The residual fixture covers channel-creation rejection, a UOA address-unavailable response, and the hidden personal-plan model-error ARIA boundary. Run these on the base and final checkouts for paired screenshots; no database is required.

- Public MCP discovery, evidence-backed flags and atomic refresh use `test:owned-catalog` through Turbo with a dedicated `DATABASE_URL`; the local headless Apps journey and public-repository curation workflow follow [public catalog](../standards/mcp-public-catalog.md).

- App catalogue edits stay in the app detail's superuser dialog; exact-content checks and registry preservation follow [MCP connectors](../standards/mcp-connectors.md) and the focused `test:app-curation` Turbo gate.
- Browser-cloud connection and browser address validation use the local headless `node admin/e2e/browser-cloud-validation/run.mjs` fixture; synthetic callbacks assert blank keys do not connect and invalid URLs do not navigate.

Callback URL redaction, public signed intake, bounded ZIP previews and Ledger acknowledgements use `test:boundary-protocol` on API/Admin/worker through Turbo; see [protocol delivery](boundary-protocol-delivery.md).

### AI model customer prices

Run `test:model-pricing` through Turbo on `@nessie/api` and `@nessie/admin`
with `DATABASE_URL` exported. It checks backend-only Ledger cards, exact UOA
subject/model/unit/expiry binding, lifecycle credential and exact endpoint audience,
region transport regressions, catalogue authorization regressions and exact
credit formatting. Run the local headless `@nessie/admin test:e2e:model-pricing`
with `NESSIE_MODELS_HOME_E2E_FIXTURE=1` and a durable
`MODEL_PRICING_SCREENSHOTS` directory outside the checkout. It covers desktop
and phone collapsed/expanded rows, keyboard controls, independent switches,
standard/cached/time-band rates, missing/nonstandard/invalid pricing and loading.
Synthetic rates do not verify a live UOA tariff or provider settlement.

## Admin architecture boundaries

Run `test:admin-architecture` through Turbo for `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported and concurrency 1. The API task requires a real migrated PostgreSQL database: it creates isolated
fixtures and verifies regular and organisation-wide team creation responses.
It also covers public policy action serialization, wire response rejection,
identity-snapshot migration, in-memory entitlement retirement, route dispatch, key families and registry totality.
Local-only `test:ui:admin-architecture` covers scoped Knowledge selection,
policy command refusal/invalidation, cache retirement and avatar presentation.
The unit-only ordinary admin test command remains unchanged.
[Navigation gates](admin-homes-navigation.md) cover route admission, shared Agents tabs and the Workflows menu.

`test:e2e:admin-architecture` runs the actual team settings and Ops routes with
controlled HTTP at desktop/phone widths: parsed externally managed teams,
reload, v1 cleanup, malformed responses, telemetry refresh and manager refusal.
Set `ADMIN_ARCHITECTURE_EVIDENCE_DIR` outside the checkout for screenshots.
`node admin/e2e/navigation-forms/run.mjs --surface=policy` narrows the existing
form journey to the moved policy operations. `--surface=security` captures and
asserts the change-password field errors at 1280 and 390 px; add `--before` when
running the same capture script against the base revision. `--surface=sprint`,
`--surface=custom-app` and `--surface=pricing` capture the sprint name, malformed
custom app address and pricing required/rate errors at 1280 and 390 px. The
synthetic API asserts invalid submissions do not persist; the custom app's
malformed URL attempt is rejected by the fixture API after the browser check is
disabled. For paired captures, apply the fixture and runner changes to the
`30f9d27e89` checkout without product-source changes, run the selected surface
with `--before`, then run it on the final branch without that flag. The
unfiltered fixture also tests unrelated news, security and backlog flows.
Billing-cycle/invoice and routed tool-feedback journeys cover the other moved
facades. The composer-send-recovery
journey verifies uploaded attachment persistence/retry; the connected-mail
journey accepts `--attachments-only` to cover Gmail/mailbox upload, removal,
reload and send without unrelated mail workflows. Contextual menu history uses
`NESSIE_TREE_RETURN_ONLY=1 node --import tsx admin/e2e/agent-conversations/run.mjs`
with a real migrated test database. The current-team relay and generated-image
fallback use `node admin/e2e/team-avatar-switcher/run.mjs`.

The focused `@nessie/admin` journey `test:e2e:form-validation-settings` captures
submit-time errors from the real login and bootstrap pages, automatic-membership
domain form, secret dialog, telephone number form, APNS and FCM credential cards,
and status creation and scheduling forms. It asserts field error associations
and that invalid submissions do not call their mutations. Run with
`--surface=<name>` and `--before` to collect matching baseline screenshots;
screenshots use 1280×800 and 390×844 viewports.

`pnpm --filter @nessie/admin test:e2e:billing-privacy` exercises the fixed-seat
upgrade refusal in the customer statement at 1280×900 and 390×844. An empty
seat count shows the shared inline field error, associates it with the number
input, and makes no hosted billing request. Credit-budget creation saves only
when Add budget is clicked. Clicking it with the required cap blank now shows a
shared inline field error and sends no write; the same journey then adds a
valid budget. It verifies desktop and mobile layouts, field ARIA and write
blocking. Billing uses `test:billing-mode` (API/team-admin), `@nessie/admin test:e2e:billing-mode` and `test:e2e:billing-access`; see [customer billing](../standards/customer-billing.md).

`pnpm --filter @nessie/admin test:e2e:app-store-purchases` renders the credits,
plan, add-on, statement and credit-refusal surfaces as each shell publishes
itself: web (1280 and 390), the Developer ID Mac app, Android, the iOS app and
the Mac App Store build. The first four must show every purchase control and the
two App Store apps none, while all keep the balance, owned add-ons and
cancellation. `--before` only captures screenshots; set
`NESSIE_APP_STORE_PURCHASES_PROOF_DIR` to choose where.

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

## Return-visit startup

Startup snapshot bindings, restoration, renewal and local browser verification
follow [the return-visit startup guide](startup-snapshot.md).

## Chat transcripts

Channel first-history rendering uses admin `test:chat-virtualization` (unit),
`test:ui:channel-history` (local rendering), and local headless
`test:e2e:channel-history-loading`. Run the first two through Turbo with
`--filter=@nessie/admin`. The browser gate covers 55 delayed initial messages,
newest-message positioning and cached Back/Forward at desktop/phone widths;
see [Channels menu loading](channel-menu-loading.md). It uses a controlled HTTP
boundary and needs no database or native build. UI tasks never run in CI.

Saving a chat file to a selected Docs folder uses `test:chat-attachment-docs`
through Turbo on `@nessie/api` and `@nessie/runtime`, with an exclusive migrated `DATABASE_URL`, UTC
and the hosted test encryption ring. The local headless
`@nessie/admin test:e2e:attachment-docs` checks the shared viewer/folder-picker
flow; see [received file viewers](attachment-viewer.md).

Chat attachment inventories, bounded text reads, PDF extraction and attachment
privacy use `test:chat-attachments` through Turbo on `@nessie/worker`, with an
exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring.
It includes a 4,000-line pasted file, Unicode ranges, stream closure, prompt
inventories without text/PDF bytes, and real attachment access checks.
Rebuild the worker after this gate; see [file storage](../standards/file-storage.md).

Received chat, mail and Clients file pills share the local headless
`@nessie/admin test:e2e:attachment-viewer` journey for touch activation, inert
text/code, PDF zoom, stable long-document scrolling in Docs and attachments,
and header downloads; see [received file viewers](attachment-viewer.md).
Document Share link and nested folder uploads use `test:document-link-share` and local `test:e2e:document-folder-upload`; see [mobile document actions](mobile-document-actions.md). Admin preview units use `test:chat-attachments`; existing transfer controls and
preview lifetimes use local-only `test:ui:chat-attachments` through Turbo.

`@nessie/admin` uses `test:chat-virtualization` through Turbo for stable row and
scroll ownership contracts. Run the local-only `test:ui:chat-virtualization` and
headless `test:e2e:chat-virtualization` for measured scrolling, focus, streaming,
reset, long histories and first-message mail arrival. For a scoped mail/date
follow-up, run `node admin/e2e/chat-virtualization/scope-run.mjs`; its
`--date-focus` mode checks SVG ownership, same/earlier-day prepends and focus
scope reset. See
[chat virtualization](../standards/chat-virtualization.md).

Exact agent-authored scheduled messages: `test:scheduled-messages` on
`@nessie/worker`, with an exclusive migrated `DATABASE_URL` and `TZ=UTC`.
Covers saved content, required recipient timezone/offset, DST, intrinsic tool
availability, ownership and fire-time admission, transaction recovery and the
message publishing outbox; no browser or native build is involved.

## Enterprise sign-in assurance

The [UOA authority gates](uoa-authority-gates.md#enterprise-sign-in-assurance)
cover original proof, reviewed cleanup, canonical readers and refresh custody.

## Live identity reader projection

Canonical person readers and saved-action gates are listed in
[UOA authority gates](uoa-authority-gates.md#live-identity-reader-projection).

## Board-source original credential authority

The [original-source gates](uoa-authority-gates.md#board-source-original-credential-authority)
cover Board, Dashboard, Clients, native withdrawal and worker continuations.

## Live directory rows

Channels/Documents cache restoration and recovery use admin
`test:channel-doc-cache` (unit), `test:ui:channel-doc-cache` (local component
rendering), and local headless `test:e2e:channel-doc-cache`. The first two run
through Turbo with `--filter=@nessie/admin`. The browser fixture runs on the
assigned worktree ports and exercises 1280/390 px plus iOS/Android bridge touch
refresh. No database, native build or production access is needed for this
client-only gate. See [Documents menu loading](document-menu-loading.md) and
[screenshot evidence](../evidence/channel-doc-cache/README.md). UI tasks never
run in CI.

`test:live-directory` through Turbo on `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported, covers one-row agent cache replacement, entitlement
refusal, late results after a team switch, coalesced subscribers, edits during
an in-flight read, and team-scoped post-commit rename publication. It also checks
targeted channel and project menu updates; [project archives](project-archives.md) covers archive and restore. `task-identity-directory.test.ts`
verifies live board/detail/epic labels, preserved assignments and delegated
private-worker identities, and exclusion of profile fields from saved cards. Realtime scope, revocation, single
publication and SSE framing regressions cover the shared delivery boundary,
including JSON key reordering after PostgreSQL storage and channel-only replay with no team audience. Canonical person selectors and HTTP rosters retain their stable UOA subject while reading profile fields only from the live directory. The headless
`@nessie/admin test:e2e:live-directory` journey drives the real admin against
controlled HTTP and activity-WebSocket boundaries at desktop and phone widths;
its evidence directory must live outside the worktree. No native build is needed.

### Documents live directory

`test:live-directory` on API and admin includes knowledge metadata rollback,
PostgreSQL listener and exact entitlement reads, plus cache-row and retired-team
regressions. Project emoji/image projection uses knowledge `test:menu-loading` and API `test:live-directory`; the local headless admin `test:e2e:docs-project-avatars` covers both views at 1280/390 px. Set `DOCS_AVATARS_EVIDENCE_DIR` outside the checkout. The same gate on `@nessie/knowledge`, `@nessie/runtime` and
`@nessie/worker` covers injected spreadsheet human labels and selected-team
mention candidates. Run it through Turbo with a dedicated migrated `DATABASE_URL`.
The API leg also covers private-room invite previews against the current team
roster, retaining the original identity and refusing local-mirror fallback on
an upstream outage.
`@nessie/admin test:e2e:knowledge-live-directory` is a local headless journey
with controlled HTTP and WebSocket boundaries. Set `KNOWLEDGE_LIVE_EVIDENCE_DIR`
outside the checkout. It captures Documents and project Docs rename, addition,
move, deletion, Get Info access loss, standalone document, Latest, Shared and
root-name states at 1280 and 390 px. Each deletion journey starts with its victim
loaded on both revisions; no remount follows the deletion event. For matching base-revision
captures set `KNOWLEDGE_LIVE_BASELINE=1`. This proves rendered cache behavior;
PostgreSQL and real entitlement proof belong to the API leg. Native apps and
production delivery are outside this gate.
`@nessie/admin test:e2e:knowledge-identity` drives the real spreadsheet and project
access readout at 1280 and 390 px with controlled HTTP, activity WebSocket and an
open document SSE stream. Two initial peer frames are followed only by directory
events: person/agent rename, null person name and removed identities must update
both stationary cursor tags and presence tiles. It also covers nullable and
renamed project members in the access readout. Set
`KNOWLEDGE_IDENTITY_EVIDENCE_DIR` outside the checkout; use
`KNOWLEDGE_IDENTITY_BASELINE=1` for base-revision stale states. This is rendered
client proof, not an upstream provider or real producer proof.

The worker gate also covers durable completion-followup mention recovery with explicit local organisation/team membership.

The API live-directory gate also runs the spreadsheet route, sharing, I/O and summary-advisory regressions. Their local-install fixture supplies the same application-owned live person-display resolver and explicit selected-team memberships; private space and page-share grants remain independently tested.

### Clients metadata directory

`test:live-directory` includes `admin/test/clients-directory.test.ts` and
`api/test/clients-directory-db.test.ts`: exact-row cache replacement, insertion,
removal, coalescing, selected-team fences, stage names, transactional rollback
and the exact contact-list/endpoint/mail/stage presenter boundaries. Include
`@nessie/runtime` for the owner/team non-durable replay regression. Export
`DATABASE_URL` and run through Turbo, with the Clients directory migrations applied.
`@nessie/admin test:e2e:clients-directory` drives the real admin shell at 1280
and 390 px against controlled HTTP/WebSocket boundaries. Evidence belongs in
`CLIENTS_DIRECTORY_EVIDENCE_DIR` outside the worktree;
`CLIENTS_DIRECTORY_BASELINE=1` captures the base revision's stale states. It
covers the Clients menu, contact-list title, mailbox listing and header, Channels
list, Add channel catalogue and live mailbox selector, lifecycle dashboard and
Inbox stage chips. It checks metadata hints cause no collection reads.
UOA reference-only webhook authentication/team mapping and exact-person reads
use the API `test:live-directory` gate, including
`uoa-directory-webhook.test.ts` and `uoa-directory-person.test.ts`, with an exported
`DATABASE_URL`. Reviewed profile/hierarchy cleanup uses the separate API
`test:authority-cutover` gate, which verifies digest binding, conflicts, local
account preservation and unchanged product grants. The provider contract and rollout order are in
[UOA directory events](../standards/uoa-directory-events.md).

`test:refresh-original` on `@nessie/api` runs the refresh-family unit and PostgreSQL
race suites plus the confidential original-proof wire fixtures. Export
`DATABASE_URL` and `TZ=UTC`, then run `pnpm exec turbo run test:refresh-original
--filter=@nessie/api --concurrency=1`. It covers reference/deadline/client/connection
substitution, original revocation during I/O, legacy no-proof refusal to upgrade,
exact ordinary selected scope/version, stable custody IDs and interaction-required
source-family preservation. Provider HTTP is synthetic; no live sign-in is issued.
## Page Help and chat

The local-only `@nessie/admin test:e2e:help-header` journey audits Dashboard,
Inbox, connected mail, newsletter pages, models/choices/profiles, Computers,
platform Skills, Website chat, Email addresses and SMS at 1280 and 390 px.
Set `HELP_HEADER_EVIDENCE_DIR` outside the checkout and enable the existing
newsletter/models/computers/platform-skills fixture flags for its Vite server.
It checks one trailing header action or one existing More item, no body Help
buttons, help-present versus chat-only panels, closing/reopening, and browser
errors. `HELP_HEADER_PHASE=before` captures matching base-revision evidence;
`HELP_HEADER_CASES` can narrow a debugging run. Its API and inference answers
are controlled; this does not establish live model inference or native builds.

Organisation-scoped tenant sign-in uses `test:tenant-organization` through Turbo
for `@nessie/api`, `@nessie/admin` and `@nessie/client-core`, with `DATABASE_URL`
exported. It covers host validation, signed config/code-exchange continuity, PKCE
binding and stored refresh URL validation. Browser verification uses the tenant
handoff journey and UOA's organisation chooser journey on desktop and phone.

Targeted reauthorization also uses the local-only
`test:ui:team-reauthorization --filter=@nessie/admin --concurrency=2` Turbo gate,
with `DATABASE_URL` exported. It exercises the actual callback provider's stale
state handling and the recovery hook with an account change before callback
restoration or while the recovery mutation waits in the session queue. It never
runs in CI. The unit `test:tenant-organization` gate covers launch-source storage,
validation, exact-target completion and explicit retry account selection.

## UI source catalog

Developer-only component examples live in `admin/e2e/ui-catalog`. Set
`NESSIE_UI_CATALOG_E2E_FIXTURE=1` and run
`pnpm --filter @nessie/admin test:e2e:ui-catalog` with `NESSIE_ADMIN_PORT`
and an external `UI_CATALOG_SCREENSHOTS` directory. This headless browser
check starts its own dev server and stays local, never in CI. It covers family previews at 1280/390 pixels,
field validation, interactive selection, and dialog/menu states.

## Shared embedded tables

Run `node e2e/dashboard-designer/tables.mjs` from `admin/` locally and headless
for embedded DataTable presentation changes. The actual project dashboard,
channel dashboard workspace, message embed and Documents reader use the same
deterministic dataset at 1280px and
390px: populated/empty, long text, dates, numeric sorting, row limit notice,
inline and expanded dialog. Set `NESSIE_TABLE_EVIDENCE_DIR` outside the checkout
for durable screenshots. Compare the same fixture against the base product
revision and final product revision. Existing default record rendering is
covered by local-only `node scripts/run-tests.mjs ui test/content-kit.test.ts`.
Neither command runs in CI.

Channel Files availability and the View messages action use `node e2e/dashboard-designer/files.mjs` from
`admin/`: shared channel and private-assistant routes at both widths. Set
`NESSIE_FILES_EVIDENCE_DIR` outside the checkout; `NESSIE_FILES_MODE=before`
records the previous placeholder. The final journey checks the honest unavailable
state, absence of the Scope card, keyboard message-tab navigation, phone overflow
and a minimum 44px action target with touch emulation at 390px.

## Reply broadcast control

The local-only `@nessie/admin test:e2e:reply-broadcast` journey verifies the
actual ThreadInboxCard and ThreadReplyPanel: broadcast routing, keyboard toggle,
pending and unknown-result freezing, and idempotent retry at 1280/390 pixels.
See [reply broadcast verification](reply-broadcast.md) for fixture flags and
matching base/final evidence. It never runs in CI.

### Legacy trigger navigation context

Local-only `pnpm --filter @nessie/admin test:e2e:legacy-trigger-context` checks
the real SPA's legacy trigger redirect, state preservation through reload,
replacement history and browser Back at 1280 and 390. Setup and evidence scope:
[navigation audit](../design-system/navigation-audit.md). No CI browser gate.

### Dashboard tile navigation

Run `pnpm --filter @nessie/admin test:e2e:dashboard-navigation` locally and headless when changing project dashboard tile entry, automatic expansion cleanup, or its Back behavior. Set `NAV_CONSISTENCY_EVIDENCE_DIR` to an absolute external artifact directory and `NAV_CONSISTENCY_PHASE=before|after`. The actual SPA journey covers 1280×900 and 390×900 touch: overview tile → dashboard → Back → reopen/reload → phone resize/reload. It asserts transition rectangle consumption and history length; this journey does not assert unrelated state/hash fields, whose preservation at the dashboard call site is source-reviewed. It does not run in CI. See [captured journeys](../design-system/evidence/navigation/README.md).

### Agent Store install drafts

`pnpm exec turbo run test:agent-install-draft --filter=@nessie/admin` checks
serialized editable choices against current install plans and model availability.
Its only built runtime dependency is schemas; these are unit tests without a
database. Actual account-setup return, modal reopening, close and successful
creation/install clearing belong to the local account-return browser journey.

### Agent model account navigation

Local-only `pnpm --filter @nessie/admin test:e2e:model-account-navigation` exercises the shared model account doorway in actual new-agent, existing-agent, and store install consumers. It covers desktop/phone, direct/More options placements, model-only views, draft return, completion and clearing. Set `MODEL_NAV_EVIDENCE_DIR` to an absolute external path; `MODEL_NAV_PHASE=before` characterizes the PR base, while the default `after` asserts the repaired journey. See [fixture scope](model-account-navigation.md). Never add this browser suite to CI.

`pnpm exec turbo run test:navigation-motion --filter=@nessie/admin` is the pure source/motion gate for stack and dashboard transitions. It verifies single-layout rectangle cleanup returns before expansion, split-layout completion spends the rectangle, cancellation stops a departed entry, and the existing layout-effect timing. It makes no database calls and does not replace the actual dashboard browser journey.

Agent Documents names, canonical empty-source recovery, retained snapshots and
referenced attachment protection use `DATABASE_URL=… pnpm exec turbo run
test:agent-document-home --filter=@nessie/knowledge --filter=@nessie/api
--filter=@nessie/worker
--concurrency=2` with an exclusive migrated database and the hosted test
encryption ring. Run the corresponding local headless
`test:e2e:agent-document-names` for directory, Tree and instruction recovery
evidence; see [browser suites](browser-suites.md).

## Conversation project billing scope

Run `test:run-billing-origin` through Turbo on `@nessie/db`, `@nessie/runtime`,
`@nessie/worker` and `@nessie/api` with an exclusive migrated `DATABASE_URL`,
`TZ=UTC` and the hosted test encryption ring. The database admission cases
distinguish session, agent and conversation projects, cover uncapped and capped
admissions and project-free Clients rooms, and refuse five first-admission
scope mismatches. Home admission cases compare the SQL guard with the canonical
owning-team resolver for explicit project owners, legacy anchors and tied anchor
creation times; hidden placement and sibling teams are refused without capture.
They preserve actor/UOA authority and restart roots. Pending
drain and steering cases retain the selected team, scope queued execution to
the conversation project, and keep ticket, reminder and Clients wakes separate
from human messages and capped turns. Worker
cases cover orchestration, continuations and agent conversation launches with
the full admission-scope fixture. The preclaim instruction-recovery case retains
its original job, actor and cap while normalizing an ambient project, skips a
mismatched source, and keeps terminal requests excluded. Runtime cases refuse organization, team,
project, UOA-team and owner mismatches and prove immutable physical/root origins.
API cases exercise the existing Restart doorway with an ambient session project
and retain the failed run; this is new admission, never a replay or rewrite of
the terminal queue job. The home-team regressions also exercise private/global
agent handoffs and drains, dashboard and outcome workers, email reply delivery,
knowledge amendments and body release, CFO document homes, scheduled delivery
retry, API webhook/manual pending drains, board manager briefs, access-wait
resume, Designer Continue in chat, manual-fire dedupe namespaces and delegated
card continuation. Internal-event and document-trigger wakes in a team's shared
room admit with the room's owning team, never the channel root's hidden
`Channel.teamId`; the newsletter follow-up and document-trigger suites cover them. Ordinary retry fixtures record their
agent's actual project/team; a missing selected team is never inferred at drain.

The home-admission checks above do not establish complete financial-origin or
run-budget capture for homes. The existing financial-origin trigger still joins
the physical `Channel.teamId`; a hidden placement team without the matching UOA
binding can therefore leave that origin absent. This admission correction does
not change that trigger, backfill historical proof or claim physical/root budget
coverage for those homes. Existing captured origins remain immutable and paid
dispatch still rejects a mismatch.

## Sign-in action hierarchy

Run `pnpm --filter @nessie/admin test:e2e:login-hierarchy` locally and headless
with this worktree's free `NESSIE_ADMIN_PORT`. The isolated Vite fixture renders
`SignInSurface`, `AppDownloads` and the showcase directly, without an API or
production bundle. It captures English and Czech at 1280 and 390 pixels and
checks Mac architecture choices, More, runtime errors and horizontal overflow.
`LOGIN_HIERARCHY_SCREENSHOTS` selects the output directory; `CHROMIUM_PATH`
selects an installed browser. This browser suite never runs in CI.
For shared source changes also run Turbo lint/typecheck for
`@nessie/sign-in-surface`, changed admin source ESLint and `pnpm lint:translations`.

### Team rename from General settings

Run `pnpm exec turbo run test:team-rename --filter=@nessie/api --concurrency=2`
with `DATABASE_URL` exported. The two route suites cover the team profile and
legacy project settings doorway, the signed upstream PUT and normalized name,
provider refusals and outages, missing identity, selected-team isolation,
organisation administration, unchanged names and ordinary local project edits.
No admin rendering or native inputs change in this backend gate. The local headless [profile forms journey](team-organization-profile.md) covers layout and rename controls.

The knowledge `test:live-directory` gate also covers spreadsheet inference
provenance: separate CSV imports into project folders with nullable visibility
team fields, worker completion, edits and snapshots, and foreign-team refusal.

Human reply-panel reactions use the existing local-only
`test:e2e:reply-broadcast --reactions-only` journey. It checks successful toggle
requests and visible add/remove results for the root and reply at 1280/390 px
without realtime delivery; see [reply-panel reactions](reply-broadcast.md#human-reactions-in-the-reply-panel).

## Automatic DeepCRM storage

DeepCRM connection, CRM authority resolution, retired HubSpot imports/consent/contact-form writes and
CRM settings use `pnpm exec turbo run test:crm-storage --concurrency=2` with an
isolated `DATABASE_URL`. Rendered checks use the local-only
`pnpm --filter @nessie/admin test:e2e:crm-storage`; see
[the verification contract](hubspot-sync.md). No native app inputs change.

Saved record watch database gates and the local headless journeys, including automatic
temporary-check recovery (`test:e2e:crm-watch-recovery`), follow [watch verification](crm-record-watches.md).
[Person overview and journal verification](crm-person.md) covers the CRM gate,
employment-link policy, local browser journey and manual follow-up checks.

Board connected sources: see [board source settings](board-source-settings.md) for the board-scoped connection journey and GitHub token authentication gates.

Tablet sidebar navigation: [browser flow and native checks](tablet-sidebar-navigation.md).
Appearance tabs, personal team navigation and shortcuts: [Appearance navigation](appearance-navigation.md). Startup theme ordering, reading size, locale and UOA avatar bytes: [startup appearance](startup-appearance.md).

## Live Computers and conversations

See [computer and conversation gates](focused-gates/live-computers.md) for the
focused Turbo command, local browser journey and native verification scope.

Retained T3 permission review uses the local-only `test:ui:retained-import`
Turbo gate and genuine-human journey in [retained import review](retained-import-review.md).

## Superuser section rollout

`pnpm exec turbo run test:section-features --filter=@nessie/admin` checks the
Finance/Dev flag decision (export `DATABASE_URL`; this gate has no database calls).
`pnpm --filter @nessie/admin test:e2e:section-features` runs locally and headlessly
against the Finance entry fixture: member, owner, admin and superuser navigation,
desktop and phone, native overflow and Clients doorway, and denied direct links.
Set `FINANCE_EVIDENCE_DIR` outside the worktree. The fixture mounts the real
section gate and navigation controls; unrelated backend reads are synthetic.
## T03C finite session effects

`@nessie/api#test:executor-session-effects` runs the signed custody HTTP fixture
against the public request, secret, host-spawn, answer and Codex driver owners,
plus actual managed start-handler replay. Export a dedicated migrated
`DATABASE_URL`, `TZ=UTC` and the test encryption ring; run through Turbo with
`--concurrency=1`. The task uses `executor/scripts/run-tests.mjs`; Windows
requires this checkout's native ACL helper and its adjacent test Node. Missing
prerequisites must fail, never skip. Fixtures stay under `.artifacts/t03c/` and
use generated identities and isolated homes. No personal provider runs.

The source-only checkpoint is superseded by the
[transport qualification report](../reviews/2026-11-08-t03c-effect-transport-qualification.md).
Development ACL checks do not establish protected launch custody: release Job
and ConPTY fixtures also require the admitted signed runtime and compatible
custody service. Retain launch failures when that prerequisite is absent.

## Coding session MCP adapters

Source-only contract and adapter fixtures are described in
[coding-session tools](../plans/2026-11-07-t3-coding-sessions/mcp-tools.md).
The shared `test:coding-session-mcp` Turbo task declares `dependsOn: ["^build"]`,
`cache: false` and `env: ["DATABASE_URL", "TZ"]` for the five owning-package
scripts. No dependency build may be skipped.

With an allocated serial Maxis lane and `DATABASE_URL` exported, run
`pnpm exec turbo run test:coding-session-mcp --filter=@nessie/executor-manage
--filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/schemas --concurrency=1`.
Use `NODE_OPTIONS=--max-old-space-size=512` for the test phase, including the
admin runner's child process. Build/typecheck prerequisites use
at most 5120 MiB. The public schema fixture joins the existing
`test:t3-session-contracts --filter=@nessie/executor-protocol --concurrency=1`
gate; its build consumes the original source package.

The API focused task includes `test/mcp-endpoint-team-admission.test.ts`, using
the actual `/mcp` registration and gateway with selected-team and scope
withdrawal. The worker task includes `src/run/execute/run-t3-tools.test.ts`,
using actual run composition, catalog and executor dispatch with persisted
named-operation/scope policy withdrawal and registry disablement. Neither
substitutes a successful human/source/runtime authority producer. These new
fixtures are authored and unrun. Root's serial lane must also rebuild the worker
(`pnpm --filter @nessie/worker build`) before checking the embedded runtime.
Live acceptance requires the six offered finite reads through external MCP and
an ordinary internal agent run, then grant withdrawal and same-input recovery;
record exact environment/source revisions and actual outputs.

The executor-manage task also includes `test/t3-tool-gateway.test.ts`. Launch
fixtures cover the original command codec/targets, read-only UI exclusion,
deterministic transport identity and unavailable/unknown outcomes without
successful authority mocks. Actual endpoint and worker fixtures add the named
launch tool, independent execute scope, policy/registry/team withdrawal and
same-command retry across distinct tool call IDs. All additions are authored
and unrun. After integration, use the registered external tool and ordinary
main/inline agent path to launch against an enrolled signed native runtime;
inspect the original projected result, IDs and provenance. Exercise loss after
dispatch and closed-reader refusal. The gateway now consumes the integrated
persisted disposition/reconciliation producer before runtime selection; recorded
attempts return without execution. Include the broker's `test:t3-session-broker`
gate for erased-spool and concurrent first-dispatch fences. New serialization
fixtures preserve original terminal errors, unknown observations, exact status
reads and bounded refusal. Actual MCP/main/inline fixtures reject caller retry,
disposition, reader and routing fields and deny attempt access before authority.
These additions are unrun. Positive terminal reconciliation still needs the
live journey; never reopen a cancelled reader or substitute a new command or
correlation to pass it.

Catalog additions in those production endpoint/worker fixtures cover the actual
canonical catalog service, exact method grants, revocation and same-input retry.
`@nessie/schemas#test:coding-session-mcp` adds `t3-catalog-tools.test.ts` for the
shared table, strict queries, original encoded replies/mappings/fences and the
131072-byte UTF-8 envelope refusal. The executor-manage grant fixture checks the
shell grant registration and all four table-to-canonical-key mappings. These
additions are authored and unrun; include positive active/older/archive/family
reads, cursor staleness and oversized-result refusal in the real tool journeys.

The in-memory MCP SDK wire fixture proves registered adapter behavior against
a synthetic gateway. It does not qualify live UOA authority, native custody,
the broker's receipt transaction, retained source continuity or a real provider.
Retained management adds `retained-tools.test.ts` to the public protocol gate,
`test/retained-import-tools.test.ts` to executor-manage,
`test/mcp-retained-import-tools.test.ts` to API, and
`src/run/retained-import-tools.test.ts` to worker. They cover safe projections,
actual eight-tool registration, scope withdrawal, same-ID refusal metadata and
live protected-policy revocation, including the PA. Canonical services are bound
directly; no fixture manufactures positive UOA or native authority. Real
request/status/revoke and post-commit retry through internal/external transports,
plus human review in the existing computer/native surfaces, remain unrun.
`coding-session-actor-grants.test.ts` and
`coding-session-actor-grants-postgres.test.ts` join the executor-manage task.
They cover the protected registry entries, exact method/command and independent
scope policy, unlocked negative snapshots, the shared policy-mutation lock and
reconsumption after revoke. The database fixture uses its own organisation and
agent; it claims no UOA/source authority. Both are authored and unrun. The
combined graph must also run the runtime builtin summary/category/PA-set checks
and team-admin protected policy checks because the lock was moved to runtime
and the existing team-admin export now re-exports it unchanged.
Public policy and both private dispatch fixtures cover `vcs.listRefs`: false/
omitted refresh needs read, only true needs execution and a durable command ID,
the combined method advertises `readOnlyHint: false`, and withdrawal blocks retry.
The API task also covers OAuth scope parsing, each scope's real consent/token
exchange/rotation/revoke, and device intersection without upgrading old requests.
The admin task is render-free and checks all seven consent translations and
independent read/execute summaries. Apply migration `20261108008000` and regenerate
Prisma through the normal prerequisite graph before running the DB fixtures.

The local-only `pnpm --filter @nessie/admin test:e2e:coding-session-consent`
mounts the real existing decision panel and selection hook. Set
`CODING_CONSENT_EVIDENCE_DIR` outside the checkout; it checks desktop/phone,
both permissions initially off, independent selection, and an execute-only
request without a read checkbox. It captures the two changed consent states.
The fixture does not prove an authenticated OAuth/device journey; that manual
flow and matching base/final screenshot evidence remain required. Run
`pnpm lint:translations` in the combined qualification lane too.

All gates and the browser journey are authored and unrun in the MCP worker source
checkpoint. Installed apps are unchanged and require no native build. The new
consent choices need browser verification before this tranche can be qualified.

## Session page WebMCP

The existing admin `test:site-agents` Turbo gate includes the registered-dispatch
session tests. Local-only `test:ui:site-agents` checks same-schema session/team
registration retirement; `test:e2e:session-webmcp` checks the rendered Dev session
page through hosted and optional native WebMCP at desktop/phone sizes. These new
checks are authored, unrun pending the serial qualification lane. Exact commands,
operation coverage, resource bounds and missing prerequisites are recorded in
[session WebMCP](session-webmcp.md). No native app build is selected.

The render-free `test:site-agents` task also includes
`test/t3-finite-read-site-agent.test.ts`, which exercises the original-codec
consumer through the canonical finite-read facade with controlled HTTP results.
Production source composition now consumes the atomic original-host scope port
and human UI endpoint; the retained finite runtime has no subscriptions and
cannot enable the live-state-gated tools. See
[T3 finite-read WebMCP](t3-finite-read-webmcp.md) for remaining limits and pending
real browser journey. The tests are authored, unrun in the source-only lane.

The same render-free `test:site-agents` gate includes
`test/retained-import-site-agent.test.ts`. The local-only
`test:e2e:retained-import-webmcp` journey exercises the eight permitted issuer/import
operations through the shared catalog and hosted/native dispatcher. Exact source
composition prerequisites and controlled-versus-live evidence boundaries follow
[retained import WebMCP](retained-import-webmcp.md). These checks are authored,
unrun; they do not perform UOA approval or a native source-owner ceremony.
### Retained T3 import operation leases

The shared source catalog uses `test:session-catalog` through Turbo for schemas,
executor-manage and admin, with the isolated `DATABASE_URL` exported. Its original
codec/page fixtures include >5000 identities, equal-time rows, family membership,
missing Watch mappings and mixed capture/publication/runtime fences. Run
`test:t3-environment-authority` for HTTP shell/older-settled admission and the
family whole-source requirement. The real local-only
`test:e2e:session-catalog` journey and production limits are documented in
[session source catalog](session-source-catalog.md). Source-only authoring does
not qualify the UOA/native/source read or these unrun checks.

`pnpm exec turbo run test:retained-t3-owner --filter=@nessie/executor-manage`
covers historical-owner refusal, enrolled native proof consumption, operation
binding negatives and PostgreSQL immutable/revocation fences. Export the isolated
`DATABASE_URL`; absent it, database tests skip and do not qualify the fences.
`pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor` includes
original-request and keyed-spool correlation fixtures. Source-only authoring does
not satisfy either gate. The parent-integrated manual journey must exercise the
existing Computer Sessions review, UOA step-up, protected native consent, capture,
publication and per-caller catalog read, including cancellation and expiry.
## T3 native execution enrollment

The existing `test:t3-environment-authority` Turbo task on
`@nessie/executor-manage` includes exact Ed25519 domain/byte/key fixtures and
Postgres immutability, phase-order and revocation fixtures. Export an isolated
migrated `DATABASE_URL`; migration `20261108010000_t3_execution_authority` and
Prisma generation are prerequisites. Source-only worker checkpoints do not run
this gate. The coordinator qualifies the integrated graph and the protected
owner-dialog/UOA enrollment journey described in
[native execution authority](../plans/2026-11-07-t3-coding-sessions/native-execution-authority.md).

The same task includes secret-read receipt signature/binding/recipient/deadline
and unsealed-authority fixtures, plus PostgreSQL graph/environment-index race,
expiry, substitution and immutability cases. These require additive migration
`20261108011005_t3_execution_secret_reads` and regenerated Prisma. They exercise
backend verification and storage only; they do not establish a live native
secret-read producer or noninteractive tool execution. The initial worker
checkpoint authored these fixtures without running them.

### T3 native execution intake

`pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`
includes the opaque phase signer, strict machine envelope, actual PostgreSQL
daemon-key/purpose/epoch rejection and human enrollment HTTP boundaries. Export
the isolated migrated `DATABASE_URL`; database skips are not coverage. The new
fixtures are authored and unrun under SOURCE/TINY. Canonical native authority
producers/migration10000 and protected execution schemas must be integrated first.
The [broker contract](../plans/2026-11-07-t3-coding-sessions/broker-intake.md#native-execution-phase-intake)
records remaining original-graph composition and installed manual qualification.

### T3 native execution destination

`pnpm exec turbo run test:t3-session-runtime --filter=@nessie/executor --concurrency=1`
covers destination scope recognition, strict metadata, file-selector refusal and
drained cleanup alongside the original SQLite preclaim cases. The actual outbox
cases compare all 14 physical fields, including lease expiry, and refuse live
schema changes after cached reads or candidate preparation. Set the dedicated
external `T3_RUNTIME_FIXTURE_ROOT`; retain the normal build prerequisite.

On Windows Maxis, run `cargo test --locked --manifest-path executor/windows-common/Cargo.toml -- --test-threads=1`,
then the same command with `executor/service-windows/Cargo.toml` and
`executor/native/Cargo.toml`, serially. These exercise actual destination writer,
namespace/file handles, mutable SQLite contents, sender-close duplication and
graph-process retirement/clearance. Metadata doubles establish no native grant.
The service's pending-row cases use its own actual read-only SQLite transaction,
verify VFS main/WAL identity and required sidecars, and reject schema/private-table/
write/extension/namespace substitution without releasing raw payloads or errors.
They return unsigned observations and prove no parent-operation edge or grant.
The original-capture cases additionally match live captured parent/message/run/
release IDs against actual accepted receipts and run events, rejecting pruned/
duplicate/ambiguous records, wrong correlation and sequence order. Runtime cases
exercise the actual original recorder against a metadata-only channel double,
including retirement, immutable arguments, cancellation joins and uncertain-close
source invalidation. Neither case family establishes a signature or claim grant.
The direct volume-path probe and signed installed limits are recorded in
[execution resources](../../executor/docs/t3-execution-resources.md#native-execution-destination-ownership)
and [integration qualification](t3-integration-qualification.md#native-destination-ownership-9-november-2026).

### T3 finite original SQL preclaims

Run `pnpm exec turbo run test:t3-environment-authority test:t3-session-broker
--filter=@nessie/executor-manage --concurrency=1` with the dedicated migrated
`DATABASE_URL`, regenerated Prisma and additive `11006`. The new crypto/context
cases verify enrolled exact bytes, original message/parent, Graph/custody,
observation deadline, persisted evidence matching and unsealed signer/consumer
refusal. Actual PostgreSQL cases cover immutable Graph/effect/BIGINT-attempt
identity, concurrent issuance, replacement/expiry, FK/window constraints and
parent-only cleanup. They do not simulate a successful enrolled production grant.

The public `test:t3-session-runtime` and `test:t3-session-broker` tasks cover the
actual SQLite monotonic deadline after transaction waits, unknown trigger
refusal, false host/source rejection, cancellation joins, command-read wake
preservation, finite relay ports and exact HTTP evidence/deadline checks with
no retries. Run source-engine and request-source gates for the shared original
function and declaration changes. Use the preceding locked Windows Cargo gates
for the shared Unicode claim identity and native/service consumers. The
[preclaim contract](../../executor/docs/t3-execution-preclaims.md) records the
remaining signed installed positive journey and reconciliation requirements.

### T3 original lifecycle mutations

Run `pnpm exec turbo run test:t3-session-engine test:t3-session-runtime
--filter=@nessie/t3-session-source --filter=@nessie/executor --concurrency=1`.
Export the dedicated `DATABASE_URL`, `TZ=UTC` and external
`T3_RUNTIME_FIXTURE_ROOT`, and retain the actual build prerequisites. The new
cases wrap original SQLite/outbox methods with explicitly synthetic owners:
refusal leaves all physical fields unchanged; skipped/repeated/escaped actions
and promoted errors refuse; detached transactions roll back and join cleanup;
startup refusal still invokes provider shutdown while refusing shutdown SQL.
Strict NodeNext/Bundler consumers require `SessionLifecycleAuthority` for
executing composition and prove passive reads do not require it. An ordinary
package-interface activation probe must refuse that missing owner before SQL or
provider construction. These tests establish no enrolled positive recovery
authority; see the [lifecycle contract](../../executor/docs/t3-lifecycle-authority.md).
