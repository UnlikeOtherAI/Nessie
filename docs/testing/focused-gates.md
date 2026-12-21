# Focused verification gates

**Android phones and tablets.** Use the [Compose launch and route checks](android-compose-pages.md) for WebView deferral, scoped grants, Channels, Clients, Calendar, Mail and Dev.

**Shared document links.** Run `pnpm --filter @nessie/admin test:ui:shared-document` for the Share states, policy controls, list and capability path. Run `pnpm --filter @nessie/admin test:e2e:shared-document` locally at 1280 and 390 px for host binding, cross-origin playback under the shipped media policy, recipient recovery, copy, revocation and the organisation lock. Set `SHARED_DOCUMENT_EVIDENCE_DIR` outside the checkout.

See also [App Release Agent](app-release-agent.md), [rich email, document links and signatures](focused-gates/rich-email.md),
[Stripe, UOA and billing](billing-evaluation.md) and [private-agent creation and chat recovery](../standards/agent-communications.md#creation-verification).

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
Microsoft 365 capabilities, tools, Teams call links and the local headless `test:e2e:microsoft-permissions` journey: [Microsoft 365](../standards/microsoft-365.md#verification); the Microsoft calendar: [family calendar](focused-gates/family-calendar.md).

T3 sessions: [contracts, source preparation, request privacy and PostgreSQL mapping](focused-gates/t3-sessions.md). Tables and team databases: [database, API, tool, admin and local browser gates](focused-gates/tables.md). Ticket and document Activity: [history reads](../standards/history-reads.md#verification). [Repository feedback routing](repository-feedback-routing.md) covers host reads and the original T3 writer.
T13 answer and canonical-vault source: [scoped qualification and current blockers](secret-session-answers.md).
Agent pairing: local headless `pnpm --filter @nessie/admin test:e2e:agent-pairing`
exercises the Security doorway, code entry/correction and decision recovery at
desktop, tablet and phone sizes. Add `--webkit` for WebKit. The fixture enables
`NESSIE_AGENT_PAIRING_E2E_FIXTURE=1` source aliases only in its own dev server;
it does not add a production entry point. See [the dialog contract](../standards/paired-agents.md#personal-security-navigation).

Shared UOA team archive: [authority, source withdrawal and signed-out recovery checks](team-archives.md#focused-checks).

- Sentry issue triage: [signed intake, grouped tickets and local browser journey](../standards/sentry-issue-triage.md#verification).
- Error reporting: [focused SDK tests and local browser journey](../standards/error-reporting.md#verification).
- Public executor extraction: [source pins, portable builds and consumer checks](executor-public-source.md).
  `pnpm exec turbo run test:logical-tools --filter=@nessie/executor-manage`
  checks the server registry against the public protocol after a pin update,
  including operations that require server authority before they can be offered.
  `pnpm exec turbo run test:executor-descriptors --filter=@nessie/worker`
  verifies model-facing schemas and deliberately withheld operations, including
  iMessage until the server owns its switch and Personal Assistant authority.
  Export `DATABASE_URL` for both invocations; these unit gates do not open a database.

Remember Git preparation: run `pnpm --filter @remember-ninja/learning test:install`
in Remember, then the focused `@nessie/memory` `test:remember-protocol` Turbo gate
with `DATABASE_URL` exported. Production image checks verify the compiler-free
app, admin and web install stages; see [private Git dependencies](../standards/build-and-release.md#private-git-dependencies).

Photo input, private-source recovery and read-only CRM hours follow [photo and CRM gates](focused-gates/photo-and-crm.md).

Finance: [selected-team records and exact-money gates](focused-gates/clients-finance.md).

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
with `DATABASE_URL` exported. This unit gate checks callable catalog coverage,
exclusion of Access-only coding-session permissions, probe
behavior and fixed-matrix identity/replay/fencing without a database connection
or provider call. The plan-only `eval:tool-group-matrix` export is described in
[the FullSend matrix contract](fullsend-tool-group-matrix.md). The separate opt-in
`eval:tool-groups` command defaults to a plan; see
[tool-group language evaluation](tool-group-language-evaluation.md).

The runtime’s `test:tool-groups` task also checks category coverage, category size
and explicit Personal Assistant grants. Coding-session permissions have their
own Access group; regrouping never changes entitlement.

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

Native Word uploads: `pnpm exec turbo run test:docx-import --filter=@nessie/knowledge --filter=@nessie/api --concurrency=1` with a migrated `DATABASE_URL` exported.
The knowledge leg checks synthetic DOCX bytes without workspace builds; the API leg builds its dependencies and checks native edits, original downloads and team boundaries.
Run `node scripts/run-tests.mjs ui test/knowledge-rich-text-image.test.ts` from `admin/` for the image round-trip check, then `pnpm --filter @nessie/admin test:e2e:docx-import` for desktop and phone evidence.
`DOCX_IMPORT_EVIDENCE_DIR` selects an output directory outside the checkout. See [Word uploads](../standards/document-extraction.md#word-uploads-as-native-documents).

Document-trigger configuration and live reader permissions use `turbo run test:document-triggers --filter=@nessie/team-admin` with a migrated
`DATABASE_URL` exported; see [document triggers](../standards/document-triggers.md#tests-that-hold-these-rules). Private and team-wide triggers (who reads one, and whose access its run has) use `turbo run test:trigger-visibility` on team-admin, API, worker and admin with a migrated `DATABASE_URL`, and the local headless `pnpm --filter @nessie/admin test:e2e:trigger-visibility` for the editor and list; see [trigger visibility](../standards/trigger-visibility.md#tests-that-hold-these-rules). Where an agent DM's standing sources report (report threads, occurrence threads, conversation bindings, moves) uses `pnpm --filter @nessie/team-admin test:agent-source-conversation` against a migrated `DATABASE_URL`; see [agent conversation organisation](../plans/2026-12-17-agent-conversation-organisation.md).

Whole-file preparation, research, source access, indexing recovery and bulk document actions use `turbo run test:document-workflow` on worker, API, knowledge and admin with
`DATABASE_URL` exported. Run the headless admin `test:e2e:document-preview`
journey locally for desktop and phone viewer states; see
[document preview evidence](document-preview/README.md). Bulk selection, ZIP download, move/delete and `test:e2e:documents-bulk` follow [bulk document actions](documents-bulk-actions.md). Right-click menus, the Move to picker, one-or-two-question Delete and `test:e2e:documents-context-menu` follow [documents context menu](documents-context-menu.md).

Find each changed component's gate here before verifying. Follow [the testing standard](../standards/testing.md): use Turbo, export `DATABASE_URL`, and run UI suites locally with headless Playwright, never in CI.
Scoped-settings policy authority: [focused checks](focused-gates/scoped-settings.md).
Nessie Family (the team interface, the family shell and sections, the native app): [focused checks](focused-gates/family.md).

## Worker receipts

Worker report evidence, completion-review repair and multi-instance smoke
diagnostics use the [worker receipt gates](focused-gates/worker-receipts.md).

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

## Channel agent readiness

`pnpm --filter @nessie/admin test:e2e:local-ollama-agents` checks server-derived
readiness in conversation headers and the Channels menu, including bottom-right
avatar placement for online and offline agents. Run it locally and headless;
see [local model availability](local-ollama-agents.md).
The bounded `node admin/e2e/local-ollama-agents/run-strata-picker.mjs` gate
executes base/final API label mappings and verifies search, selection and exact
prepare/Save payloads through the shared picker on desktop and phone; its source
archive and external evidence-directory inputs are documented in that guide.

## Sidebar rows

See [Docs browsing gates](focused-gates/docs-browsing.md) for filename, category,
resize-pill and headless shrink/grow checks.
Starred row menus use `@nessie/admin test:e2e:sidebar-menu-component` locally and headless on desktop and phone.

## Page loading

Channel recency, unread DMs, agent activity and conversation lists, background
suggestions, and alert reads use the [page-loading gates](page-loading.md). Personal Assistant model settings use local headless `@nessie/admin test:e2e:agent-detail` ([checks](page-loading.md#agent-list-to-model-settings)).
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

[Website language gates](focused-gates/website-languages.md) covers catalog
checks, prerendering, hosting-region badges and signed-in homepage team links.

## Download page

The website's download page offers what the public manifest lists. Its three
decisions (which computer the visitor is on, what a manifest may say, what the
top of the page offers) are in `web/test/download.test.ts`, run by
`pnpm exec turbo run test --filter=@nessie/web`. The manifest's own rules and
its agreement with the release workflows' asset names are
`node --test scripts/downloads-manifest.test.mjs`, which CI runs. Look at the
page locally at 1280 and 390 px as a Mac, a Windows, a Linux and a phone
visitor; the user agent decides which it leads with. See
[public downloads](../releasing.md#public-downloads).

The guides that begin with installing an app (`/docs/executors`,
`/docs/executor-setup`, `/docs/installation`) and the docs home's Computers
section lead to the page with one card, drawn from the page registry
(`web/src/pages/docs-card.tsx`). `web/test/download-doorways.test.tsx` renders
them; run it locally with `pnpm --filter @nessie/web test:ui`.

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

Shared field errors, invitations and Comms validation follow
[admin form validation](focused-gates/admin-form-validation.md).

## People invitations

Email acceptance returns are covered by the admin `test:tenant-organization`
gate (`invitation-return.test.ts`, `external-auth-completion.test.ts` and
`external-auth-callback-replay.test.ts`). Run
`pnpm --filter @nessie/admin test:e2e:tenant-handoff` with
`NESSIE_TENANT_HANDOFF_SCENARIOS=invitation-return,invitation-signed-out,invitation-reauthorize,invitation-cancel,invitation-back,invitation-refused,invitation-malformed`
for a restored previous team, signed-out sign-in, exact-team reauthorization,
stale tenant return, cancellation, browser Back, malformed target and a failed switch followed
by an explicit retry. The provider's allowlist and accepted-target tests live in
UnlikeOtherAuthenticator; both deployments are needed for the email doorway.

Run local headless `@nessie/admin test:e2e:invite-current-team` for the People
invitation dialog. It checks the organisation form has no team picker or paging,
the request names the current team even when UOA's active team ID differs from
the local session context, and a roster for another team still sends to that
named team at desktop and phone widths, plus billing recovery and non-manager privacy.
The API `test:billing-admission` gate (Turbo, exported `DATABASE_URL`) covers team and organisation invite/resend error mapping; see [member management](member-management-e2e.md).

## Admin release versions and native updates

Release versions, cached updates, per-PR notes and their focused and headless checks
follow [admin release gates](focused-gates/admin-release-notes.md).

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

See [run, budget and recovery checks](focused-gates/runs-and-recovery.md) for
focused Turbo gates, database requirements and local verification.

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
- Clients channel-agent saves and Outbox projection follow [channel access verification](focused-gates/clients-channel-access.md).
- Mail arrival receivers, leased listeners and account recovery intervals use the focused `test:mail-events` Turbo gate and local headless account journey in [mail arrivals](mail-arrival-events.md).

- SMS Admin mock review and Twilio field/flow evidence follow [the provider contract](clients-sms-provider-contract.md) and [journey evaluation](clients-sms-ui-evaluation.md); `dev:sms-review` uses the worktree's normal port resolver and no live provider calls.
- `pnpm --filter @nessie/admin test:e2e:sms-editing` starts its own isolated SMS mock and Vite preview. It checks native pointer focus and keyboard typing through Phone numbers → Add number at desktop and phone widths, draft-save failure/recovery, document selection, reload and resume. Add `--webkit` for WebKit; `SMS_SHOTS_DIR` selects the evidence directory. Run locally and headless, never in CI.
- Shared dialog/sheet focus, native input types, rich editors, framed controls and representative product forms use local headless `test:e2e:input-focus`; see [scope and audit](input-focus-audit.md). Add `--webkit` for WebKit. This suite never runs in CI.

- Production SMS credentials, shared API/worker runtime and unavailable UOA quotation/admission boundaries follow [deployment configuration](../deployment/configuration.md#clients-sms-runtime); provider recovery and source evidence follow [the production ledger](clients-sms-production-provider.md).

- Clients Add contacts (by hand, import, pasted text) and contact-list verification follow [the client import evaluation](client-import-e2e.md), using this worktree's ports and a dedicated migrated database for API tests.

- Clients operator defaults, client language routing, the team's translation level, cached message translation and reviewed translated replies follow [Clients translation](../standards/clients-translation.md).

- Creating a ticket from a Clients conversation (the draft, the linked create and each side's link) follows [conversation tickets](../standards/clients-conversation-tickets.md): run `test:clients-tickets` and `test:clients-translation` on `@nessie/api` through Turbo with `DATABASE_URL` exported.

Lifecycle stage dropdowns, the in-context stage editor and collapsed Records
navigation follow [client CRM records](../standards/clients-crm-records.md#lifecycle-stages).
Run `test:clients-lifecycle` through Turbo on API, schemas and admin with
`DATABASE_URL` exported, and the local headless `test:e2e:clients-lifecycle` journey.

Newsletter campaigns, sending, tracking and the email builder follow
[newsletter](../standards/newsletter.md#verification): `test:newsletter` (or the one-case `test:newsletter-overlap` claim gate)
through Turbo with `DATABASE_URL` exported, and the local headless
`test:e2e:newsletter` screens and journeys. The design store's and brand panel's page tools run in the admin's `test:site-agents` and the local headless `test:e2e:site-agent-newsletter-designs` journey at 1280 and 390 ([capabilities](site-agent-capabilities.md)); `@nessie/newsletter-designs` has its own `test` (no database), and designs, brand, all 31 block kinds, starting a draft's email again, per-block edits, template names and the challenge secret guard over `/mcp` are in `test:newsletter-mcp` on `@nessie/api`. The builtins' pictures, drafts, edits, duplicate, resend, list paging and language default are in `test/db/newsletter-draft-tools.test.ts` under `@nessie/worker`'s `test:newsletter`.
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

- Spreadsheet opening, large snapshots, Retry recovery and floating controls use
  the focused gates in [spreadsheet browser verification](spreadsheet-browser.md).

- Selected-folder guidance, illustrated empty states and uploads use the local headless `@nessie/admin test:e2e:docs-folder-welcome` journey. Set `DOCS_FOLDER_EVIDENCE_DIR` outside the checkout; see [folder welcome](../plans/2026-09-16-documents-finder-ui/uploads-and-indexing.md#selected-folder-welcome). Shared `EmptyState` composition also uses local-only `node scripts/run-tests.mjs ui test/content-kit.test.ts` from `admin/`.

- Agent memory placement uses local headless `@nessie/admin test:e2e:agent-memories`
  with external `AGENT_MEMORY_EVIDENCE`; `AGENT_MEMORY_PHASE=before` captures
  the base. It checks profile tabs, Back and direct URL restoration, supported
  built-in/reader boundaries, and desktop/phone Documents
  chrome alongside memory states. See [agent memories](../standards/agent-memories.md#tests).
- The agent page's tabs (About · Skills · To-dos · Sub-agents · Triggers · Advanced) use local headless
  `@nessie/admin test:e2e:agent-page` over the agent-setup fixture (`&page=1`), with external
  `AGENT_PAGE_EVIDENCE`; `AGENT_PAGE_PHASE=before` photographs a base revision with the tabs it had.
  It photographs every tab, every surface Advanced opens and the manager, reader, built-in, helper,
  working, attention, to-dos-off, loading and error states at 1280 and 390 px, and asserts the strip,
  that `?tab=settings` and `?tab=instructions` open About, that `?tab=access`, `memories`, `activity`
  and `documents` open their surface under Advanced, and that Back returns to Advanced first. Adding sub-agents on that tab, in conversation and over MCP follows [sub-agent checks](focused-gates/sub-agents.md).
- A conversation with one agent has no Agent section: its header's **Open agent page** action is
  pinned by `admin/test/agent-page-doorway.test.ts`, the strip and the retired `?tab=agent` value by
  `admin/test/channel-agent-tabs.test.ts` (both in `@nessie/admin` `test`), and the old link's read by the
  local-only `node scripts/run-tests.mjs ui test/channel-retired-tab.test.ts`. The local headless
  `test:e2e:model-account-navigation` journey follows the doorway from a new agent's conversation to its
  page and back, and opens the old link; `test:e2e:dashboard-designer` checks the drawer's header.

- Generated-document recovery uses `test:document-recovery` through Turbo and the headless `@nessie/admin` `test:e2e:document-recovery` journey; see [document recovery](document-recovery.md). Streaming media uses the same runtime gate and local headless `@nessie/admin test:e2e:audio-preview`; see [media previews](attachment-viewer.md#streaming-audio-and-video).

Documents creation receipts, scoped retry and publication CAS, native policy/page/attachment ordering and document stream recovery use `test:documents-recovery` and the narrow `test:documents-publication-cas`/`test:documents-provider-fixture`/`test:documents-worker-write`/`test:documents-publication-lock` through Turbo; see [Documents recovery delivery](documents-recovery-delivery.md). Admin consumers use the same focused unit task, the single-case `test:documents-draft-identity`, local-only `test:ui:documents-recovery` and headless `test:e2e:documents-recovery`; see [consumer ownership and verification](documents-recovery-consumers.md).

Knowledge publication races, owner-memory sharing proofs and automatic-email
prompt admission use `test:source-provenance` through Turbo with an exclusive
migrated `DATABASE_URL`; see [source proofs](../standards/source-provenance.md).

- Exact human [published-body sharing](../standards/document-body-sharing.md), same-page published-base amendments, source-entitled draft review and published-only reading follow [agent documents](../standards/agent-documents.md); run `test:document-links` through Turbo on knowledge/API/worker with an exclusive migrated `DATABASE_URL`, and the headless `test:e2e:agent-documents-disclosure` flow for reader changes.

- Platform Skills uses the shared Documents browser/editor/history; its opt-in preview flag and headless journey follow [the platform Skills UI guide](platform-skills-ui.md).

- Platform-owned skill documents, published agent reads and seed maintenance follow [platform skills](../standards/platform-skills.md); run `test:platform-skills` through Turbo with a dedicated `DATABASE_URL`. The same gate runs the agent Skills routes for a UOA-bound organisation (`api/test/agent-skills-uoa-db.test.ts`); an agent page that survives a failing tab is `admin/test/agent-read-retirement.test.ts` and the local `test:e2e:agent-skills-unreachable` journey.

## Executors

See [executor focused gates](executor-focused-gates.md) and [Dev machines and monitor checks](dev-computers.md),
including the scoped saved-read `test:menu-loading` gate and local headless
`test:e2e:computer-cache` reload/reconciliation journey. The phone apps' Dev screens
follow [native Dev](dev-native.md).
Dev's New session follows [Dev New session checks](focused-gates/dev-new-session.md).
Dev before a computer is connected, and Failing CI before GitHub is, follow [setup flows](../standards/setup-flows.md): run the local headless `@nessie/admin test:e2e:setup-doorway` journey ([dashboard guide](computer-dashboard.md)).

## Folder sync

Run the focused Turbo gate with an exclusive migrated DATABASE_URL and TZ=UTC.
Package coverage, simulator replay, console checks and the headless desktop/phone
journey are in [folder-sync verification](folder-sync-verification.md#focused-gates).

## Agents, conversations and boards

- Board columns, ticket types, board placement and connected sources: see [board settings checks](focused-gates/board-settings.md), which also hold the checks for creating a ticket from each door. Incoming channel webhooks run `api/test/channel-webhooks*.test.ts` through `pnpm exec turbo run test --filter=@nessie/api` with `DATABASE_URL` exported; see [channel webhooks](../standards/channel-webhooks.md#verification).

- Memory outcome attribution — the run id on recall-ledger rows, applied memories, the verifier, reaction, next-turn and terminal outcomes, failed-run episodes, the ranking prior and the `use` outcome report — runs with `DATABASE_URL=… pnpm exec turbo run test:memory-outcomes --filter=@nessie/memory --filter=@nessie/worker --filter=@nessie/api --concurrency=2` against a migrated database the worker may use exclusively; see [agent memories](../standards/agent-memories.md#learned-recall-and-admission) → "Use". The request-only [deterministic memory casebook runner](memory-catalogue.md) emits a receipt per frozen kind/path pair on a dedicated migrated loopback PostgreSQL fixture.

- Agent to-do lifecycle, completion-card association and explicit continuation adoption follow [the focused checklist verification](agent-todo-lifecycle.md); run `test:todo-lifecycle` through Turbo with `DATABASE_URL` exported.

- Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](../plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).

- The agent-learning evaluation harness (fixture-world engine replay, the scripted-pipeline arms, and the no-import / no-leak rules) uses `DATABASE_URL=… pnpm exec turbo run test:learning --filter=@nessie/worker --concurrency=1` against a dedicated database; the live `eval:learning` runner is request-only. See [learning evaluation](agent-learning-evaluation.md). Recall ranking is pinned by `worker/test/db/thought-recall-ranking.test.ts` in the worker database leg; the request-only `bench:recall` runner measures it at scale ([recall benchmark](memory-recall-benchmark.md)).

- How agents talk about finished work is measured by the request-only `eval:agent-communication` worker task: synthetic cases built with the real prompt code, or replays of exported runs, answered by a real model and graded by a judge model. It needs no database and never runs in CI. Its deterministic `eval:agent-communication:self-check` task needs no model. See [agent communication evaluation](agent-communication-evaluation.md).

DeepWater brief origins, actions, visibility, delivery, manifest version and designer
grant/bootstrap/revocation against the owning tool schemas use the focused
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/api`
gate, with the hosted-mode test encryption ring exported as described in
[testing](../standards/testing.md); see [DeepWater](../standards/deepwater.md).
The same task on `@nessie/runtime` and `@nessie/worker` verifies independent
stages, summary receipts, progress retries, transcript recovery, connector
accounting and original-source access. Run the worker and API database legs
sequentially against an exclusive migrated database; export `TZ=UTC` and force
fresh database tests as required by the testing standard.
The schema and MCP-manage legs pin the brief vocabulary and Ledger manifest;
the admin leg includes the report reader and brief edit/retry tests. The local
`@nessie/admin test:e2e:research-brief` suite exercises the Advanced settings
and assessment disclosures, separate report format, live updates and recovery
at desktop and phone widths. These fixture results do not establish live
provider quality or Ledger/UOA usage settlement.

Agent/dashboard route responsibilities and the retained Documents owner follow [route size boundaries](../standards/route-size-boundaries.md); the focused `test:route-size-boundaries` Turbo gate and `lint:size-boundaries` static checks preserve normal prerequisites. DB build metadata stays with its cached outputs; see [incremental build cache](../standards/build-and-release.md#database-incremental-build-cache). [Agent deletion](agent-deletion.md) uses `DATABASE_URL=… pnpm exec turbo run test:agent-delete --filter=@nessie/api --concurrency=1`. It covers original UOA request authority, copied/revoked custody refusal, system and sibling-team protection, local ownership, document-home deletion, retired identity boundaries, capability revocation and site-agent deletion; the same task on worker covers stored-file cleanup and retry. Run local headless `pnpm --filter @nessie/admin test:e2e:agent-setup -- --delete-only` with external `AGENT_SETUP_SCREENSHOTS`; it covers both deletion doorways, ZIP bytes, pending/failure/cancel states and retained author/reference labels at 1280 and 390 px. Manually download the ZIP and delete an owned agent through Admin → Agents, then confirm the agent and its folders disappear after reloading.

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
- Ticket documents and automatic folders: `pnpm exec turbo run test:empty-document-folders --filter=@nessie/api --concurrency=2` covers database-free route fixtures and archive planning. Run local headless admin `test:e2e:empty-document-folders`; see [the folder audit](automatic-document-folders.md). For document/folder links, run `test:ticket-documents` through Turbo on API/worker with an exclusive migrated `DATABASE_URL`, and local `test:e2e:ticket-document-links` on admin; a document's Linked tickets are a Related group (`api/test/task-document-links-tickets.test.ts` runs in the same API gate, and with `test:related` on `@nessie/api`, `test:entity-links` on `@nessie/worker`, root `pnpm lint:related-surfaces` and the local headless `test:e2e:related-sweep` and `test:e2e:knowledge-backlinks` journeys covers admission before the limit, no counts, the team boundary, the message-write projection, backfill resumption, and the three placements at 1280 and 390 px); see [ticket activity](../standards/ticket-activity.md#internal-document-and-folder-links) and [the Related sweep](../plans/2026-12-09-nessie-ontology/step3-related-sweep.md).

- Managed Linear setup and exact-state move controls use the local `test:e2e:linear-managed` journey and `test:linear-managed` gate in [managed boards UI verification](linear-managed-boards-ui.md).

- Conversation check-back reminders and their in-context controls follow [ticket-work reminders](../standards/ticket-work-reminders.md).

- Saved recurring-task amendments use `schedule_task` with the existing task ID; the contract and focused `test:conversation-actions` gate are in [personal-assistant tools](../standards/personal-assistant-tools.md#amend-recurring-conversation-work).

- Done one-off schedules, the agent's Triggers tab and its paged done list use `test:index-pagination` on team-admin, API, worker and admin, and the local headless `test:e2e:agent-schedule` journey; see [done schedules verification](done-schedules.md).

- Agent failure replies and versioned run stop/approval/access notices persist typed keys; the client translates conversation rows, previews and copy actions in the viewer's language. See [localization](../standards/localization.md) and [conversation verification](conversation-actions.md).

- An agent DM's home starts a conversation from the conversation composer ([reply threads](../standards/reply-threads.md#the-homes-message-box)). The admin's ordinary `test` holds the source rules and the draft contract (`admin/test/agent-home-first-message.test.ts`); the local-only `node scripts/run-tests.mjs ui test/agent-home-first-message-delivery.test.ts` (from `admin/`) drives the composer through a failed start, a lost answer, a reload and a retry. The local headless `test:e2e:agent-conversations` and `test:e2e:agent-suggestions` journeys send a typed first message and a suggestion against the real API and worker at desktop and phone widths, and check where the box stands and that a phone is not focused on arrival.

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

- Public MCP discovery, evidence-backed flags, atomic refresh and remotes at the customer's own address (address templates, connect at the filled address, credentials sealed with that address) and a person's own sign-in client (`own-oauth-client.test.ts`) use `test:owned-catalog` through Turbo with a dedicated `DATABASE_URL`; the ServiceNow and n8n field journeys and the own-client form in Apps and the card run in the local headless `@nessie/admin test:e2e:verified-connectors`; the local headless Apps journey and public-repository curation workflow follow [public catalog](../standards/mcp-public-catalog.md).

- App catalogue edits stay in the app detail's superuser dialog; exact-content checks and registry preservation follow [MCP connectors](../standards/mcp-connectors.md) and the focused `test:app-curation` Turbo gate.
- Browser-cloud connection and browser address validation use the local headless `node admin/e2e/browser-cloud-validation/run.mjs` fixture; synthetic callbacks assert blank keys do not connect and invalid URLs do not navigate.

Callback URL redaction, public signed intake, bounded ZIP previews and Ledger acknowledgements use `test:boundary-protocol` on API/Admin/worker through Turbo; see [protocol delivery](boundary-protocol-delivery.md). Organisation routing uses `test:organisation-model --filter=@nessie/worker` through Turbo with an exclusive migrated `DATABASE_URL` and `TZ=UTC`; see [model availability](../standards/inference-model-availability.md#run-routing-verification).

### AI model customer prices

Run `test:model-pricing` through Turbo on `@nessie/api` and `@nessie/admin`
with `DATABASE_URL` exported. It checks backend-only Ledger cards, exact UOA
subject/model/unit/expiry binding, lifecycle credential and exact endpoint audience,
region transport regressions, catalogue authorization regressions and exact
credit formatting. Run the local headless `@nessie/admin test:e2e:model-pricing`
with `NESSIE_MODELS_HOME_E2E_FIXTURE=1` and a durable
`MODEL_PRICING_SCREENSHOTS` directory outside the checkout. It covers the
All models tab of Super users › AI models on desktop and phone: collapsed and
expanded rows, keyboard controls, a Test button that leaves the row closed,
standard/cached/time-band rates, missing/nonstandard/invalid pricing and loading.
Synthetic rates do not verify a live UOA tariff or provider settlement.

## Admin architecture boundaries

See [the focused guide](focused-gates/admin-architecture-boundaries.md).

## Selected-team admission and recovery

Run `test:selected-team-admission` through Turbo on API, admin and client-core
with the actual isolated DATABASE_URL, UTC and synthetic encryption ring. It
covers exact UOA team admission, real Me/HTTP refusal before resource reads,
identity-only receipt isolation, actual PostgreSQL refresh rotation with refused
remembered selection and preserved source credential, explicit target switching,
local-mode controls, shared renewal mapping and admin mutation replay fences.
The existing real-app headless recovery flow remains local only; prove denied B
is retired while A renewal is held/unavailable, then only fresh A can activate.
See [selected-team recovery](selected-team-admission.md) and [saved agent data checks](selected-team-admission.md#saved-agent-data).

Selected-team rendered recovery uses local-only `@nessie/admin test:e2e:selected-team-recovery` (never CI); see the recovery guide above.

## Waiting surface and departures

See [one waiting surface](../standards/team-hosts.md#one-waiting-surface).
Run `test:entry-stage` and `test:tenant-handoff` through Turbo on admin, and local `test:ui:entry-stage`.
Browser journeys: `test:e2e:tenant-handoff` (including `incoming-retry` and `departure-retry`), `test:e2e:tenant-org-address`, `test:e2e:landing-entry`, `test:e2e:startup-snapshot`.

## Return-visit startup

Startup snapshot bindings, restoration, renewal and local browser verification
follow [the return-visit startup guide](startup-snapshot.md).

## Chat transcripts

See [chat transcript verification](focused-gates/chat-transcripts.md) for history,
attachment, virtual scrolling and exact scheduled-message gates.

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
## Document editing through agents

The focused Turbo gates and desktop/phone journeys are in [document agent gates](focused-gates/document-agents.md).

## Page Help and chat

See [Page Help and chat gates](focused-gates/page-help.md) for the header and
drawer journeys.

Organisation-scoped tenant sign-in uses `test:tenant-organization` through Turbo
for `@nessie/api`, `@nessie/admin` and `@nessie/client-core`, with `DATABASE_URL`
exported. It covers host validation, signed config/code-exchange continuity, PKCE
binding and stored refresh URL validation. Browser verification uses the tenant
handoff journey and UOA's organisation chooser journey on desktop and phone.

Queued switch user/slot binding and bearer-rotation checks are described in
[team session source queue checks](team-session-source-queue.md).

Targeted reauthorization also uses the local-only
`test:ui:team-reauthorization --filter=@nessie/admin --concurrency=2` Turbo gate,
with `DATABASE_URL` exported. It exercises the actual callback provider's stale
state handling and the recovery hook with an account change before callback
restoration or while the recovery mutation waits in the session queue, and handoff flags in the serialized recovery request. It never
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

A conversation's Files tab, its paged read and the link to an agent's documents
follow [conversation files](conversation-files.md): the database-backed
`test/channel-files.test.ts` in `@nessie/api`, the unit
`test/channel-files-doorway.test.ts` in `@nessie/admin`, and the local-only
headless `test:e2e:conversation-files` (the grid's states) and
`test:e2e:channel-files` (the tab inside the real conversation screen).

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

The run-billing origin gate and its checks: [conversation billing scope](focused-gates/conversation-billing-scope.md).

## Sign-in action hierarchy

Run `pnpm --filter @nessie/admin test:e2e:login-hierarchy` locally and headless with a free `NESSIE_ADMIN_PORT`.
Headline checks cover all seven locales, selection boundaries, local songs, longest copy and language stability. The isolated Vite fixture renders
`SignInSurface` and `SignedInTeamsList` directly, without an API or production
bundle, one state per `?state=`: plain, teams, notice and adding. At 1280 and
390 pixels it checks that the button is centred and nothing animates, where the
footer's two links go, that the teams sit to the right of the button when wide
and under it when narrow, that a team without an address is not a link, Czech,
runtime errors and horizontal overflow.
`LOGIN_HIERARCHY_SCREENSHOTS` selects the output directory; `CHROMIUM_PATH`
selects an installed browser. This browser suite never runs in CI.
For shared source changes also run Turbo lint/typecheck for
`@nessie/sign-in-surface`, the website's tests (`@nessie/web`, which own the
shared team reader and list), changed admin source ESLint and
`pnpm lint:translations`.

### Team rename from General settings

Independent project/team rename uses the focused Turbo gate with an isolated `DATABASE_URL`;
[profile forms](team-organization-profile.md) lists the backend and rendered checks.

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
[Person overview and journal verification](crm-person.md) covers employment links, journal and follow-ups.
The Relationships selector uses `test:crm-recovery` on `@nessie/admin` for
catalog identity, self and polymorphic choices. Run
`pnpm --filter @nessie/admin test:e2e:crm-relationships` locally and headless for
the real Clients → Businesses → Relationships entry, typed selection, exact
mutation/readback, keyboard, cancellation, CRM confirmation, denial and phone
geometry. Its provider boundary is the existing CRM fixture, not a live
provider. `CRM_RELATIONSHIPS_SHOTS_DIR` keeps screenshots outside the checkout.

Record delete/restore uses `test:crm-recovery` and `test:e2e:crm-recovery` in the same guide.

Tablet sidebar navigation: [browser flow and native checks](tablet-sidebar-navigation.md).
The same guide lists `test:e2e:tablet-team-menu` for native team-dropdown placement and dismissal.
Appearance tabs, personal team navigation and shortcuts: [Appearance navigation](appearance-navigation.md). Startup theme ordering, reading size, locale and UOA avatar bytes: [startup appearance](startup-appearance.md).

## Live Computers and conversations

See [computer and conversation gates](focused-gates/live-computers.md) for the
focused Turbo command, local browser journey and native verification scope. For the [Builderella checks](builderella-builds.md#check-the-flow), export an isolated, migrated `DATABASE_URL` and run `pnpm exec turbo run test:dev-builds --concurrency=1` to verify PostgreSQL samples, read access, triggers and MCP admission. The guide also covers the UI and stop controls.

Retained T3 permission review uses the local-only `test:ui:retained-import`
Turbo gate and genuine-human journey in [retained import review](retained-import-review.md).

## Work team section visibility

`pnpm exec turbo run test:section-features --filter=@nessie/admin` checks the
work and family navigation (export `DATABASE_URL` for the local run).
`pnpm --filter @nessie/admin test:e2e:section-features` runs locally and headlessly
against the shell entry fixture: member, owner, admin and superuser navigation,
desktop and phone, native overflow and Clients doorway, and Finance and Dev deep links.
Set `FINANCE_EVIDENCE_DIR` outside the worktree. The fixture mounts the real
section gate and navigation controls; unrelated backend reads are synthetic.

T3 effects, MCP, WebMCP, native enrollment, preclaims and lifecycle checks use
[the T3 session gates](focused-gates/t3-sessions.md).
Personal project sidebar/tab shortcuts: [settings, bridge and focused checks](project-shortcuts.md).

## Organisation billing usability

See [organisation billing verification](organisation-billing.md) for Turbo gates,
headless journeys, team-reader admission and recovery, and integration boundaries.

## Executor AI connections and owner confirmation

See [Executor AI connection and owner-confirmation checks](focused-gates/executor-ai-connections.md)
for public executor, shared console and API owner-recovery verification.

[Popover outside-press checks](popover-dismiss.md) cover mouse and touch dismissal, nested menus, search, history and dialog ownership.

## Embedded Kelpie host session

See [embedded Browser verification](focused-gates/embedded-browser.md)
for native sessions, API gates, browser journeys and iOS cache probes.

### Dashboard source links

Use the focused schema/admin `test:dashboard-links` Turbo task and the local
headless `@nessie/admin test:e2e:dashboard-links` journey when changing table
source navigation. See [dashboard link verification](dashboard-designer-e2e.md#table-source-links).

### Dashboard widget visuals

Run the local headless `@nessie/admin test:e2e:dashboard-visuals` journey when
changing a widget renderer, the card frame, the grid or the chart tokens. See
[dashboard visual verification](dashboard-designer-e2e.md#widget-visuals). The pure
format, palette and table-layout rules run in the `test:dashboard-links` Turbo
task with the link boundary.

Dashboard-agent finalization after tool use is covered by `@nessie/runtime`
`test:model-discovery` through Turbo, including DeepSeek history replay when
the final request offers no further tools.

Local inference reconnects: run `pnpm exec turbo run test:local-inference-reconnect --filter=@nessie/api --concurrency=1` with `DATABASE_URL` exported. The signed HTTP regression covers lost claim answers, automatic stale-epoch recovery, replay, parent fences, key checks and unchanged socket fences. It is render-free and uses a scoped Prisma fake; it claims no PostgreSQL coverage.

Local inference organisation enrolments: export an exclusive migrated `DATABASE_URL`
and `TZ=UTC`, then run `pnpm exec turbo run test:local-inference-enrollment
--filter=@nessie/api --concurrency=1`. The contract and rollout are recorded in
[organisation enrolments](../plans/2026-11-10-local-inference-organisation-enrollments.md).

### Conversational GitHub issue triage

The scoped Turbo gate and local desktop/phone journey are in
[GitHub board sources](github-board-sources.md#conversational-issue-triage).

### UI copy

Run `node scripts/report-raw-ui-strings.mjs --check` and
`node --test scripts/report-raw-ui-strings.test.mjs` on the development host.
The CLI regression checks rejected raw copy and accepted translation keys through
the real entry point, including Windows paths. Both checks are part of root lint.

### Computer session authorization after a slow command

Run `pnpm exec turbo run test:executor-cancellation --filter=@nessie/worker --concurrency=1`
with an isolated migrated `DATABASE_URL` exported. This gate includes the
60-second UOA receipt-expiry regression, original-source renewal, revoked and
unavailable authority, known refusals before dispatch, unknown commit failures,
blank optional catalogue/session-list fields and root-usage settlement. It
requires no native build. Then use the installed computer through a signed-in
conversation: start a terminal, read its output after a slow launch, start
Claude and Codex, read their real replies and close only those test sessions.
The Dev **New session** doorway also requires its Personal Assistant's selected
model host to be available; that inference dependency is separate from the
computer's installed coding programs.

## Sponsored serial board research

Use the [focused verification guide](serial-board-research.md) for the database,
authority, serial-pickup, handoff and browser checks for sponsored board research.

## Sidebar search visibility

`node admin/e2e/navigation/sidebar-search.mjs` runs a local headless check of
the real rail and top search control: the redundant rail entry is hidden only
when search is directly visible, the top search field remains usable, and
phone navigation stays separate.

## Dashboard discovery and Security tabs

`node admin/e2e/dashboard-designer/discovery.mjs` exercises the real SPA with
fixture HTTP data at desktop and phone widths: dashboard previews, navigation,
creation and tree discovery; Security tab order; saved-key redirects and filters;
the personal add-key doorway; audit actor/action links and their retained filters; and computer detail's pending skeleton, failure
and Retry. It captures no screenshots.

## Skeleton loading states

`DATABASE_URL=… pnpm exec turbo run test:ui:loading-states --filter=@nessie/admin`
runs local component checks for QueryState's skeleton shapes, accessible loading
labels, error/retry separation and PageArrival's existing handoff. UI checks do
not run in CI. Computer detail uses the detail variant of the same loader.

## Central browser billing

Use the [browser billing checks](focused-gates/central-browser-billing.md) for
the PostgreSQL lifecycle tests, UOA refusal mapping and manual Kelpie fixture.

## Official Odoo and Google Analytics connectors

Provider manifests, secure connection placement, bounded provider calls, conventional OAuth and conversational form handoff use `test:official-connectors` through Turbo with `DATABASE_URL` exported, filtered to `@nessie/mcp-manage` and `@nessie/api`. The local headless `@nessie/admin test:e2e:verified-connectors` journey checks shelf links and masked setup on desktop and phone; see [the connector contract](../standards/official-data-connectors.md#shared-limits-and-verification). API apps (Brave Search, Discord, Freshdesk, Zendesk, Telegram and the rest in `packages/api-apps`) and connection fields add `@nessie/api-apps` `test`, `@nessie/schemas` `test` and `@nessie/worker` `test:unit` to the same two gates, and the same `test:e2e:verified-connectors` journey checks the fields in the Apps dialog and the chat card; see [API apps](../standards/api-apps.md#verification). Built-in apps ([App Store](../standards/app-store.md)) add `app-builtin-transport` to that `@nessie/mcp-manage` gate, the `app-builtin-postgres` file run with a dedicated `DATABASE_URL`, and built-in states to `test:e2e:verified-connectors` (the conversation card) and `test:e2e:owned-catalog` (search, card, its Built into Nessie wording, page and connect link). Nessie's app manifest (`packages/nessie-apps`) adds `@nessie/nessie-apps` `test` (schema, one file per supported service, the definitions), the `@nessie/mcp-manage` `nessie-apps-row-material` file, and the `nessie-apps-sync-postgres` and `app-search-postgres` files with a dedicated `DATABASE_URL` (changed-only writes, concurrent runs, retirement, hidden duplicates, the paged Verified group); `test:e2e:verified-connectors` pages and searches Every app Nessie supports and checks a reviewed connector's dialog line. Approved calls skipping a second automated review are covered by `worker/src/run/execute/approved-call-auto-review.test.ts` in `@nessie/worker` `test:unit`.

## Native Admin

See the [Admin inventory and action checklist](../plans/2026-12-21-native-admin.md).
Run the Admin shell tests, including `admin/test/native-admin-routes.test.ts`, and the mobile shell and origin tests.
On a Mac with Xcode, `node mobile/test/admin-native/check-ios.mjs` checks the production SwiftUI controls
against NessieUI. The Android pages probe opens `nessie-pages-probe://admin` for offline list, sheet and form
checks. Verify the signed-in app on each platform for navigation, entitlements, exports and mutations.
