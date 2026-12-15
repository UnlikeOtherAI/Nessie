# Site Agent verification gates

Part of the [focused verification gates](focused-gates.md#site-agent-pilot).

`pnpm --filter @nessie/admin test:e2e:page-assistant-layout` is a local-only
headless source fixture for the shared rail, teaching notice, initial greeting,
composer and admission loading state at 1280 and 390 px. Set
`HELP_HEADER_EVIDENCE_DIR` outside the checkout; `NAV_E2E_ADMIN_PORT` selects
an unused worktree port. It checks mouse/keyboard resizing, the hover pill,
centred spinner and ordinary message submission. `HELP_LAYOUT_BASE=1` captures
the same states on the base revision without asserting the new layout. The
fixture controls chat and admission; it does not prove live authentication or
model responses. Run the protected-frame journey for frame transport changes.
The local-only `test:e2e:site-agent-modal-help` journey uses the actual host
provider, shared rail, Dialog and ScreenHeader at 1280 and 390 px. It checks
pointer delivery to a dialog’s right-edge close control over an already-open
Help rail, explicit Help from that dialog, nested confirmation precedence,
Escape closing Help while retaining the dialog and its form text, and a later
dialog’s independent ownership. It uses a
source-checked Vite server and writes an exact-revision completion manifest
and screenshots to an absolute external SITE_AGENT_PILOT_EVIDENCE_DIR.
The machine-only full-bleed-layers.test.ts lifetime regression is included in
the Turbo test:site-agents gate. These checks preserve ordinary native-chrome
suspension and never require a native build.

The local-only `test:e2e:site-agent-locale` journey opens the real protected frame,
switches all seven interface locales at desktop/phone widths, checks translated
greetings and draft/frame continuity, and sends Japanese while the app is English.
Its provider response is synthetic; it proves locale and human-message transport,
not real-model language compliance. Set `SITE_AGENT_PILOT_EVIDENCE_DIR` outside
the checkout. The SDK embed journey also checks language updates preserve the
page epoch and draft. API `test:site-agent-language` through Turbo checks the
default-locale and unrestricted human-language prompt/schema contract.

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
`test:e2e:site-agent-newsletter`, `test:e2e:site-agent-newsletter-designs`, `test:e2e:site-agent-readers` and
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
Helper availability and origin recovery use API `test:helper-drawer` through
Turbo and the existing admin `test:site-agents`/`test:ui:site-agents` gates.
The admin gate includes entry-document CSP and facade query-key invariants.
`site-agent-surface.test.ts` verifies canonical/tenant origins, unrelated-site
refusal, tombstones, bootstrap and exact frame policy. The local
`test:e2e:helper-availability` journey covers header entry, loading, refusal,
Retry and recovered Chat with and without written Help at 1280 and 390 px.
`node scripts/check-site-agent-frame-policy.mjs` verifies the actual Nginx
parent-origin forwarding and canonical-frame CSP. These browser checks stay out
of CI; the API's ordinary test suite includes the origin regression.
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
