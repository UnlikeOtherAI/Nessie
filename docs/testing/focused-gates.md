# Focused verification gates

Archived canonical instruction repair uses `test:agent-document-home` on API
and knowledge through Turbo, with a dedicated exported `DATABASE_URL`. It
checks no-write reads, explicit CAS/idempotent restore, current original human
authority and exact-version disclosure. The headless Instructions restore
journey covers desktop and mobile error, navigation, pending and restored states;
see [required instruction repair](agent-core-restore.md) for commands and capture coverage.

Abandoned preclaim instruction reads use `turbo run test:core-run-recovery
--filter=@nessie/worker --concurrency=2` with an exclusive migrated
`DATABASE_URL` and the test encryption ring exported. It verifies real database
recovery, concurrent sweeps, Stop while row admission waits, unchanged dead-job
evidence, current-authority refusal, nonempty-source failure before inference,
thread draining and completion follow-ups. See [agent documents](../standards/agent-documents.md).

Document extraction and Mistral OCR recovery: `turbo run test:document-extraction --filter=@nessie/worker` with `DATABASE_URL` exported; see [document extraction](../standards/document-extraction.md#verification).

Whole-file preparation, research, source access and indexing recovery use
`turbo run test:document-workflow` on worker, API, knowledge and admin with
`DATABASE_URL` exported. Run the headless admin `test:e2e:document-preview`
journey locally for desktop and phone viewer states; see
[document preview evidence](document-preview/README.md).

The per-feature Turbo gates and local headless journeys that used to sit in
`AGENTS.md`, moved here verbatim on 2026-10-15 so that file carries only what
every session needs. Each entry names what it covers, the gate to run and the
document that owns the contract. Find every component your diff touches here
before verifying; the general rules (Turbo only, `DATABASE_URL` exported, UI
suites never in CI, Playwright headless) are in
[the testing standard](../standards/testing.md) and `AGENTS.md`.

## Sidebar name resizing

Run `pnpm --filter @nessie/admin test:e2e:sidebar-resize` locally and headless
on an isolated admin port. It drags the actual Documents, Projects, Channels,
Clients, Admin and Your settings menus through two shrink/grow cycles, and
resizes Finder list/column views on desktop and phone. The existing HTTP
fixture supplies long document, folder, space and project names; no API or
database is needed. Each label must return to its original text and width.
`SIDEBAR_MENUS_LABEL` selects the screenshot directory. For a base-revision
capture, `SIDEBAR_RESIZE_BASELINE=1` records the stuck names and requires the
regression to reproduce. This browser suite stays outside CI.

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

Run `pnpm --filter @nessie/web test:e2e:team-links` locally and headless for
changes to the signed-in team cards or adjacent hero geometry. It checks every
card's pointer targets, hover, click/tap destinations and keyboard navigation
across desktop, tall desktop, tablet and phone viewports. This browser command
never runs in CI. See [homepage team links](home-team-links/README.md).

## Protected credential-authority promotion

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

One-off UOA debug login, original-proof admission and profile hydration, capped
grant expiry, mixed legacy/current account and landing listings, recipient
session ownership, and family logout follow
[debug login](../standards/debug-login.md). Run focused server checks through
`DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`.

UOA cold-start renewal, response recovery and refresh-family races use
`DATABASE_URL=… pnpm exec turbo run test:auth-refresh --filter=@nessie/api`;
see [authentication](../deployment-modes-and-auth-spec/authentication.md#refresh-tokens-rotating-server-tracked).

The team switcher's avatar sources — the selected team reads the current-team relay first and keeps an uploaded picture, every other row keeps UOA's versioned public URL — use `test:custom-themes` on `@nessie/admin` through Turbo and the local headless `test:e2e:team-avatar-switcher` journey; see [browser suites](browser-suites.md) and the team avatar row in [functionality](../functionality.md).

Session renewal refusal classification is covered by the `@nessie/client-core` Turbo `test` gate, with `DATABASE_URL` exported; the local tenant-handoff journey covers the renewal cases in headless Chromium.

Browser team-entry handoffs preserve the selected named-cookie sign-in across origins; the focused `test:tenant-handoff` Turbo gate and local headless `test:e2e:tenant-handoff` journey follow [tenant handoffs](tenant-session-handoff.md). The `entry-stalled` and `entry-throttled` cases cover sign-in during the tenant wait, its timeout and subsequent direct reopening.

The tenant-handoff focused gate also covers homepage account selectors and
incoming restoration; `test:e2e:landing-entry` drives the actual homepage and
admin together, including empty/conflicting account storage, new tabs,
reauthorization and reload.

Organisation subdomains, team paths, homepage entry and foreground-tab recovery use
`test:tenant-paths` on API and admin through Turbo; the local browser journeys and
frontend hosting checks follow [tenant paths](tenant-paths.md).
The API gate includes the database-backed `uoa-request-read` regression: each
host GET retains independent original-proof admission, shares only its exact
request's directory answer, retires the scope at response completion, and
observes revocation on the next request. Export a migrated `DATABASE_URL` so
this coverage runs rather than skips.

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

- Agent memory placement uses local headless `@nessie/admin test:e2e:agent-memories`
  with external `AGENT_MEMORY_EVIDENCE`; `AGENT_MEMORY_PHASE=before` captures
  the base. It checks profile tabs, Back and direct URL restoration, supported
  built-in/reader boundaries, and desktop/phone Documents and Instructions
  chrome alongside memory states. See [agent memories](../standards/agent-memories.md#tests).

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

- Private ticket-worker attribution in REST/MCP follows [ticket-work](../standards/ticket-work.md#private-workers-on-shared-tickets); its focused gate is `turbo run test:ticket-display` with `DATABASE_URL` exported.

- Managed Linear setup and exact-state move controls use the local `test:e2e:linear-managed` journey and `test:linear-managed` gate in [managed boards UI verification](linear-managed-boards-ui.md).

- Conversation check-back reminders and their in-context controls follow [ticket-work reminders](../standards/ticket-work-reminders.md).

- Saved recurring-task amendments use `schedule_task` with the existing task ID; the contract and focused `test:conversation-actions` gate are in [personal-assistant tools](../standards/personal-assistant-tools.md#amend-recurring-conversation-work).

- Agent failure replies and versioned run stop/approval/access notices persist typed keys; the client translates conversation rows, previews and copy actions in the viewer's language. See [localization](../standards/localization.md) and [conversation verification](conversation-actions.md).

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
blocking.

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

The [UOA authority gates](uoa-authority-gates.md#enterprise-sign-in-assurance)
cover original proof, reviewed cleanup, canonical readers and refresh custody.

## Live identity reader projection

Canonical person readers and saved-action gates are listed in
[UOA authority gates](uoa-authority-gates.md#live-identity-reader-projection).

## Board-source original credential authority

The [original-source gates](uoa-authority-gates.md#board-source-original-credential-authority)
cover Board, Dashboard, Clients, native withdrawal and worker continuations.

## Live directory rows

`test:live-directory` through Turbo on `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported, covers one-row agent cache replacement, entitlement
refusal, late results after a team switch, coalesced subscribers, edits during
an in-flight read, and team-scoped post-commit rename publication. It also checks
targeted channel and project menu updates. `task-identity-directory.test.ts`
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

Channel Files scope facts use `node e2e/dashboard-designer/files.mjs` from
`admin/`: shared channel and private-assistant routes at both widths. Set
`NESSIE_FILES_EVIDENCE_DIR` outside the checkout; `NESSIE_FILES_MODE=before`
records base markup without expecting the final semantic definition list.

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
