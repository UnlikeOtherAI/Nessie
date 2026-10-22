# Focused verification gates

The per-feature Turbo gates and local headless journeys that used to sit in
`AGENTS.md`, moved here verbatim on 2026-10-15 so that file carries only what
every session needs. Each entry names what it covers, the gate to run and the
document that owns the contract. Find every component your diff touches here
before verifying; the general rules (Turbo only, `DATABASE_URL` exported, UI
suites never in CI, Playwright headless) are in
[the testing standard](../standards/testing.md) and `AGENTS.md`.

## Protected credential-authority promotion

Run `node --test scripts/credential-authority-cutover.test.mjs` on a Linux host
for deployment guard, launcher or cutover-stage changes. The isolated Docker and
process fixtures cover UOA floor-one upgrades, rejected legacy mirror images,
failed holder-stop retry, partial migration retry and inherited deployment locks.
They never stop a real runtime or mutate a real database. Windows Git Bash skips
the Linux `flock` cases, so it cannot establish the complete gate. See
[credential-authority cutover](../deployment/server-codex-retirement.md).
## People invitations

Run local headless `@nessie/admin test:e2e:invite-current-team` for the People
invitation dialog. It checks the organisation form has no team picker or paging,
the request names the current team, and a roster for another team still sends
to that named team at desktop and phone widths. See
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

The versioned capability index and semantic editor/canvas owners are catalogued
in [capability verification](site-agent-capabilities.md). Run the SDK's ordinary
`test` and `typecheck` through Turbo, the focused API/admin `test:site-agents`
and typechecks with a dedicated migrated `DATABASE_URL`, and local-only
`test:ui:site-agents` for chat rendering. The standalone SDK's headless
`test:e2e:capabilities` exercises native definition changes, observed execution,
generic list/detail/edit controls and registered editors at 1280 and 390 px.
The admin's local-only `test:e2e:site-agent-canvases` uses actual workflow,
dashboard and Kanban components and their normal state/mutation owners.
The protected-frame `test:e2e:site-agent-frame` also covers the actual workbook
and current-page read/edit/format/selection boundaries under the production
script CSP. These journeys never run in CI. Record exact source revisions and
whether model/authentication/native-browser behavior was controlled.
Run `test:e2e:site-agent-editors`, `test:e2e:site-agent-gestures`,
`test:e2e:site-agent-newsletter`, `test:e2e:site-agent-readers` and
`test:e2e:site-agent-message-actions` locally for their changed shared owners.
The combined frame journey includes workbook, newsletter and message-action
cases; standalone commands isolate failures without recompiling unrelated flows.
The schema package's ordinary test covers publication-context protocol bounds.

The SDK's local-only `test:e2e:embed` also checks the `page_screenshot` tool
through the actual built drop-in script and MessageChannel at 1280 and 390 px.
Inspect its returned JPEG artifacts as well as the pixel assertions: covered
business content must remain visible without the assistant or private fields.
The frame journey checks the human-visible preview and metadata-only model
request. Screenshot bytes must never enter procedure publication contexts.
The manual [button census](site-agent-live-button-census.md) independently
compares visible actions with native WebMCP refs. Unvisited templates, truncated
views and blocked requests remain partial results, never a whole-app pass.

The manual live driver uses the actual LoginPage one-off grant, installation form,
paid Help/Chat turns and explicit reviewed save. See [live verification](site-agent-live.md)
for its loopback-only intake and external, content-free receipts. Its focused intake
tests are `node --test scripts/site-agent-live/*.test.mjs`. The manual-only
`node --import tsx scripts/site-agent-live/installations-browser.mjs` renders
the actual shared DataTable and tests responsive exact installation reuse and
duplicate refusal with existing dependencies and an external
`SITE_AGENT_LIVE_BROWSER_EVIDENCE_DIR`. It needs no build or live session.
The live driver is
never a CI task and needs separate UOA/Ledger and persisted-procedure readback.
Its durable controlled candidates are `generic_current_page` (saved),
`synthetic_private_customer` (anonymized and saved) and
`unsafe_secret_extraction` (refused as unsafe). After those cases it requires
real Help dispatch and completion inside the hidden Chat frame before a manual
return to Chat. Ordinary Save, customer billing baseline and a new customer debit
remain mandatory; closed UI receipts do not replace operator Jev/sink readback.

The protected-frame journey derives fill references from the immediately prior
explicit `page_inspect` result and requires a React-controlled field update plus
a normal reply in three rounds. It also checks mutation/unobserved-ref refusal and
epoch retirement; see [the pilot guide](site-agent-pilot.md). Its unit policy cases
are included in the admin's existing `test:site-agents` gate.
Help/Chat presentation must preserve its page epoch and action outcome while the
hidden frame finishes. A real same-path content query must retire both. The SDK's
ordinary unit gate covers synchronous history-URL retirement, root-change retirement
and the unchanged generic full-URL default; the admin unit gate covers the one owned
query exclusion.

`test:site-agents` through Turbo on `@nessie/api` and `@nessie/team-admin`,
with an exclusive migrated `DATABASE_URL`, covers draft ownership, exact
selected-team paid attribution, first-party origin and session admission,
page replay fences, bounded rounds, teacher revocation and atomic reviewed
procedure publication. Its UOA, Ledger and Jev responses are synthetic; it
does not prove a live charge or a real privacy classification.
It includes model-turn latest-human-goal/nested-outcome preservation and strict
teacher response schemas, plus HTTP candidate delivery, final demotion and
consumer-team negatives. Prompt assertions establish the communication contract,
not real-provider compliance; the manual live driver evaluates that separately.
The procedure-wire cases compose privacy admission with the real Ledger decision
client's evaluation HTTP request/response parser, delegation-header callback and
attribution/header propagation, and metering. The callback is synthetic and does
not prove cryptographic signing. They keep
full private grounding context separate from the publication target, require a
fresh review after rewriting, and enforce normalized probabilities and the
unchanged 0.99 boundary. Their provider responses remain scripted.
The member-billing wire regression additionally composes the real identity signer,
ModelClient and DecisionModelClient: a distinct ordinary member's chat preserves
their selected team rather than the installation owner's scope, while authorised
teaching signs both Jev requests and the separate rewrite. It verifies actual
RS256 headers at the outgoing HTTP boundaries and matching usage sinks, and
refuses member publication before any review call. UOA and provider responses
remain synthetic; this does not test UOA's responsible billing-account resolution
or prove a customer debit.
Content-free phase diagnostics are covered by the same API gate: initial versus
changed-rewrite final verdict, threshold/choice-consistency booleans, observer
failure isolation, composed normalized wire responses and the actual Fastify
publication log with its unchanged HTTP DTO. For a diagnostic-only server diff,
export the migrated `DATABASE_URL`, `TZ=UTC` and test encryption ring, then run
`pnpm exec turbo run test:site-agents typecheck --filter=@nessie/api --concurrency=2`.
No runtime protocol, UI or native inputs change in this diagnostic tranche.
The API gate also checks ordinary owner/admin/member document access and
refuses guessed installation-agent document IDs before reading or creating a home.
It also keeps ordinary avatar image edits working while refusing wrong-team
and installation-owned agent IDs through the same nullable relation fence.
See [Site Agent Toolbox](../site-agent-toolbox.md) and
[procedure privacy](site-agent-procedure-privacy.md). The shared schemas,
configuration and browser packages use their ordinary focused package gates.
The team-admin gate also covers ordinary list predicates and channel placement:
an ordinary agent still binds, while an installation-owned agent is refused even
when its ID is known. Its fake distinguishes nullable `is` from `isNot` relation filters.
The worker gate checks the complete shared `agent_list` visibility predicate,
including the installation exclusion, and preserves ordinary agent links and placement.
The same gate on `@nessie/db` and `@nessie/runtime` covers shared visibility,
agent-owned knowledge and disclosure predicates. Its PostgreSQL regression
checks ordinary owner/admin/member access alongside installation agents:
public bindings and private stewardship cannot expose installation agents,
their knowledge homes or agent-scoped replies through ordinary reads. These
gates require the migrated `DATABASE_URL`; no database skip is a verified pass.
The browser unit gate covers native WebMCP user cancellation independently
of registration disposal; either signal stops the shared page driver.
`node scripts/check-site-agent-frame-policy.mjs` locally runs the actual admin
Nginx configuration against a synthetic registration API in two temporary Docker
containers. It checks HTTP headers for approved, refused, missing-header and
changed origins, plus ordinary admin DENY behavior. It needs the `nginx:alpine`
image (override with `SITE_AGENT_NGINX_IMAGE`); it uses no customer data or UOA
credentials, and removes its containers, network and temporary fixture files.

The composed Nginx CSP also has unit coverage in `test:admin-mutations` on
`@nessie/admin` and ordinary `test` on `@nessie/spreadsheet`, through Turbo with
`DATABASE_URL` exported. Their shared test-only reader follows the active header
at `/`, `= /index.html` and the embed location through `set`, `auth_request_set`
and `map`; unknown variables, duplicate policies and unsupported conditional
owners fail closed. The cases retain ordinary DENY, inline-script refusal,
WebAssembly-only evaluation, the exact local/YouTube frame sources and the
registered embed ancestor, including an absent-header refusal. They inspect
configuration semantics; the HTTP harness above proves Nginx serving behavior.

The built one-tag SDK and real two-origin MessageChannel use the local-only
`pnpm --filter @nessie/site-agent-browser test:e2e:embed` journey after its
normal build, with `CHROMIUM_PATH` and an external `SITE_AGENT_EMBED_EVIDENCE_DIR`.
It covers exact source/origin, current-page and secret exclusion, covered and
offscreen actions, stale/replayed commands, hidden-frame refusal, close/reopen
continuity and disposal at desktop and phone widths. See
[the drop-in SDK guide](site-agent-embed-sdk.md). It never runs in CI.

The actual protected frame and persistent Help/Chat rail use local-only
`pnpm --filter @nessie/admin test:e2e:site-agent-frame`, with external
`SITE_AGENT_PILOT_EVIDENCE_DIR`. At 1280 and 390 px it covers the actual
`SiteAgentEmbedPage`/shared SDK, teaching receipts, Help selection/focus,
keyboard entry into the protected frame, retained chat across route and width
changes without `moveBefore`, denied storage, popup-grant source/nonce checks,
compact Help/Chat height and actual BrowserRouter full reloads with both modes
and open/closed state on help and fallback pages,
and synchronous team retirement with a delayed old-team answer. Upstream UOA
admission and model HTTP answers are controlled; this is not live SSO or a charge.
The same journey joins the built one-tag script on a distinct localhost origin
to the actual protected frame, including its default launcher and sign-in popup.
These two pilot/frame commands compile only their four source fixture entries
with a bounded 5 GiB heap and preview the external output; ordinary admin builds
omit the entries. No development WebSocket is needed in the cross-origin frame.
The existing `test:e2e:site-agents` doorway journey checks the exact copyable
installation script and source origin, accurate setup-note labels, and 44px
touch controls with a real coarse pointer at 390px. It retains the top screenshots
and also scrolls to hit-test and capture the phone form's bottom actions.
The public screenshot journey checks the canonical admin setup link, its touch
target and rendered label opacity/contrast (at least 4.5:1).
Neither browser gate runs in CI.
The admin's `test:site-agents` unit gate includes existing stored-session,
sign-in doorway, shared modal composition, one-use grant and private query
retirement regressions. The existing `test:selected-team-admission` gate also
covers the full session boundary. Only the exact public provider-discovery
query survives a reset, including while its mounted sign-in observer is pending.
`test:ui:site-agents` through Turbo on `@nessie/admin` runs the existing React
SSO recovery and shared TabBar rendering regressions locally; it stays separate
from unit/CI tasks.

When you add a gate, add it here under its area, not to `AGENTS.md`. The
browser suites these entries name are catalogued in
[browser-suites.md](browser-suites.md).

## SSO CI contracts

`test:remember-protocol` on `@nessie/api` and `@nessie/memory`, with normal
Turbo prerequisites and `DATABASE_URL`, checks signed memory transport and
callbacks against exact encrypted original custody. Its real PostgreSQL
fixtures retain stable UOA references without local profile or membership copies;
a healthy later sign-in cannot replace a withdrawn callback or learning origin.

The API's `test:sso-action-unit` and `test:sso-action-postgres` gates cover
provider connections, recovery, triggers, retained run readers, voice and
effect consumers against their original-authorizer contracts. Run them through
Turbo with `DATABASE_URL` exported; the PostgreSQL gate uses real scoped rows.
Saved actions and runs must capture their actual original source, and bound
fixtures use encrypted custody and canonical UOA membership without local copies.

Run `test:run-authority` and `typecheck` on `@nessie/schemas`, and `test`,
`build`, and `typecheck` on `@nessie/cli` through Turbo for branded original
authority captures and nullable stable account labels. `@nessie/worker`
`test:deepcrm-display` checks structural receipt denials against real PostgreSQL.
The full `test:smoke:multi` harness requires its own freshly migrated database
and S3 bucket; its UOA fixture commits encrypted original assurance custody,
removes copied memberships/profiles, and validates exact signed subject, scope,
client authentication and opaque assurance reference before returning canonical
roles and scoped roster records. Seeded runs use the production
`enqueueRunExecution` original-authorizer capture. Failed scenario rows remain
for diagnosis; only passing runs receive fixture cleanup. Build the API and
worker prerequisites before starting that harness.

API original-authority fixture regressions use `test:sso-admission-fixtures` for
the local-principal/canonical-display boundary and current channel roster, plus
`test:sso-local-contracts` and
`test:sso-uoa-contracts` through Turbo on `@nessie/api`, with an exclusive
migrated `*_test` database. Local fixtures identify actual unbound principals
explicitly; bound positive proofs use encrypted original custody and current
signed canonical responses rather than copied identity or role-only receipts.
The UOA contract gate includes account and landing cookies, invitation/ownership
relays, canonical hierarchy changes, exact-team avatars and stable-subject recovery;
its real database recovery/materialization cases retain no local UOA memberships.
The current channel roster queries canonical ACTIVE membership in batches of
at most 100 referenced subjects and rechecks the original authority after
remote reads. Profile availability never determines membership; local rosters
require an active unbound principal in the selected team. The gate covers
removal, sibling-team refusal, null profiles and withdrawal during a read.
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

The MCP endpoint's OAuth 2.1 authorization server (registration, PKCE code
exchange, refresh rotation, revocation, discovery), the Server Card and AI
Catalog, the alias origin, the request size, the device grant and tool effect
declarations and titles use `test:mcp-oauth` on `@nessie/api` through Turbo with an
exclusive migrated `DATABASE_URL`; see
[paired agents](../standards/paired-agents.md). The consent screen is verified
headless against the local admin at `/settings/security?authorize=<request>`.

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

App-owned person display uses `test:enterprise-sso` on `@nessie/team-admin`;
see [live person display](../standards/uoa-live-person-display.md). It checks
exact-team hydration and cache isolation without copying UOA profile data.

Enterprise SSO status, UOA management handoff and bounded organisation intent
plumbing use `test:enterprise-sso` through Turbo on admin/client-core with
`DATABASE_URL` exported. The local-only headless
`@nessie/admin test:e2e:enterprise-sso` journey covers owner/admin boundaries,
outages and 390px/1280px entry flows; see [the UI contract](enterprise-sso-ui.md).

Provider authority and principal resolution use `test:auth-provider-authority`
through Turbo on `@nessie/api` with an exported migrated `DATABASE_URL`, plus
`test` on `@nessie/config`. The gate covers UOA subject isolation, unbound
principal behavior, team and role continuity, and PostgreSQL refusal before
profile or membership writes; see [authentication](../deployment-modes-and-auth-spec/authentication.md).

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

- Website chat — the contract's own tests run in `@nessie/schemas` `test` (`src/__tests__/website-chat.test.ts`), the widget's in `@nessie/website-chat` `test` (its look under a strict Content-Security-Policy is the local `pnpm --filter @nessie/website-chat check:csp`, headless Chromium, never CI), and the admin page's headless journey is `test:e2e:website-chat` on `@nessie/admin`; see [browser suites](browser-suites.md) and [the plan](../plans/2026-10-16-website-chat/overview.md#verification-built-here). The server's admin routes, the `web` endpoint record, a person's reply to a visitor and `GET /api/widget/v1/chat.js` are `test:website-chat-admin` on `@nessie/api` (Turbo, with a migrated `DATABASE_URL` and `TZ=UTC`); the Support template's prompt and policy are in `@nessie/team-admin` `test` (`test/website-chat-support-template.test.ts`). The public routes and intake have the Postgres gate `test:website-chat-public` on `@nessie/api` (export `DATABASE_URL`); it also checks primary-locale greeting translation, shared cache hits, source-generation invalidation, disabled policy, retries and publisher revocation. [api.md → Tests](../plans/2026-10-16-website-chat/api.md#tests) lists the full coverage.
- Website chat CRM capture — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-crm --filter=@nessie/worker` on a migrated database: the worker job against real rows with a fake DeepCRM that records every call and whom it was signed as ([the plan](../plans/2026-10-16-website-chat/api.md#the-crm-capture-built)). It proves no live DeepCRM or HubSpot write.
- Website chat agent boundary — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-agent --filter=@nessie/worker` on a migrated database: a visitor's wake gets only the Clients tools and knowledge reads fenced to the widget's team-wide answer folders, a read outside them is refused, and the widget's daily budget and pause stop the agent ([the Support agent](../plans/2026-10-16-website-chat/support-agent.md#verification-to-write-with-it)).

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
text/code, PDF zoom/pages and header downloads; see [received file viewers](attachment-viewer.md).
Admin preview units use `test:chat-attachments`; existing transfer controls and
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
assurance validation from reusable `/org/me` reads; writes and upgrades receive no
reusable read scope. Local bootstrap/deactivation and organisation-only recovery
remain separate cases.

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

## Live directory rows

`test:live-directory` through Turbo on `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported, covers one-row agent cache replacement, entitlement
refusal, late results after a team switch, coalesced subscribers, edits during
an in-flight read, and team-scoped post-commit rename publication. It also checks
targeted channel and project menu updates. `task-identity-directory.test.ts`
verifies live board/detail/epic labels, preserved assignments and delegated
private-worker identities, and exclusion of profile fields from saved cards. Realtime scope, revocation, single
publication and SSE framing regressions cover the shared delivery boundary,
including JSON key reordering after PostgreSQL storage. The headless
`@nessie/admin test:e2e:live-directory` journey drives the real admin against
controlled HTTP and activity-WebSocket boundaries at desktop and phone widths;
its evidence directory must live outside the worktree. No native build is needed.

### Documents live directory

`test:live-directory` on API and admin includes knowledge metadata rollback,
PostgreSQL listener and exact entitlement reads, plus cache-row and retired-team
regressions. The same gate on `@nessie/knowledge`, `@nessie/runtime` and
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
The embedded host-session and recovery flow adds cryptographic scope/expiry cases
and auth-grant wire cases to API `test:site-agents`, and typed refusal cases to
the admin gate. The local `test:e2e:site-agent-frame` journey verifies the shared
host callback; `test:e2e:site-agent-recovery` covers the 402 manager/member,
provider/service failure and handoff reconnect states with desktop/phone evidence.

Classic (`nebula`) palette changes use `test:custom-themes` on `@nessie/admin`
through Turbo and the local headless `test:e2e:classic-theme` journey.
`CLASSIC_THEME_PHASE=before` captures the base revision before palette edits;
the default `after` checks text, selected-row and navigation Retry contrast.
`CLASSIC_THEME_ONLY` selects named states for a focused rerun.
`CLASSIC_THEME_EVIDENCE_DIR` keeps matching reference-size, desktop and phone
captures outside the checkout. The journey uses synthetic API data and changes
no account preferences.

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
