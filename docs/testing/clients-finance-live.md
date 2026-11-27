# Live client Finance context

This page records the client selector and its original implementation checks.
For the current desktop and phone flow through a saved client, invoice and
payment, see the [PostgreSQL Finance journey](finance-postgres-journey.md).
The [Finance verification tasks](focused-gates/clients-finance.md) cover the selected-team boundary.

## Home and doorways

Finance home opens **Invoice drafts**, **Choose a real client** and **View Finance demo**.
The draft doorway requires independent current Finance View. Its shared
menu exposes the same live doorways and labels authored scenarios **Demo ·
fictional data**. Phones use that menu through the existing contextual root.
All authored /finance/:screen demo destinations remain intact.

The one surface registry and production router own:

- /finance/live/clients: current-team business/person selection.
- /finance/live/clients/:provider/:teamId/:bindingId/:objectId/:recordId:
  exact client context; its cold parent is selection, then Finance.
- /finance/live/*: unknown/malformed live routes refuse before the mock renderer.

financeRouteReference takes organisation from authenticated context, requires
the route team to equal the selection, validates the shared reference schema
and preserves the copied binding. A foreign link never changes teams.

Clients businesses and mapped people expose section=finance through the
existing URL-backed TabBar. Generic mapped-person aliases use the same host.
Standard native company aliases use the canonical company role when a profile
mapping is absent. Communications contacts without a CRM assignment retain their
existing link/create flow; they do not become bill-to records.

The rollout predicate remains sectionFeatureEnabled('finance', user.superAdmin)
with a selected authenticated team. Organisation roles do not enable the pilot.
Ineligible reciprocal bookmarks use useRedirect to remove the section and show
a translated availability notice before mounting a Finance read. Server
admission remains authoritative.

## Reusable interfaces

- facades/comms-crm/paths.ts owns crmRecordPath; records.ts re-exports it for
  every existing caller. Generic native-object links preserve exact identity.
- CrmRecordPicker preserves its original props/callbacks. Its added
  { control: CrmRecordPickerControlProps } variant adapts authorised data to
  the same selector control. There is no new CRM reader. Canonical redacted-
  primary masking, authorityVersion checks and directory scope keys remain.
- facades/finance-clients/hooks.ts exports admission, capability, paged search,
  exact resolution and typed failure classification. Configuration repair reads
  the existing /api/comms/crm-authorities entitlement through the same short-lived
  page-read lease; it exposes settings only for the selected team's canConfigure.
  Name search uses the canonical explicit native
  primary-attribute filter; no full-text reader or filter.text is added.
- ClientFinanceContext accepts { reference: FinanceClientRef } or
  { crm: { provider, teamId, authorityId, objectId, recordId } }. The CRM form
  derives identity only from the validated binding and ready native role.
  Both re-resolve the exact reference through the same API.
- financeClientPath, financeRouteReference, referenceFromCrm,
  sameFinanceReference, sameFinanceBinding, currentFinanceClient and financeLeaseValid are pure
  identity/freshness helpers. Observations remain outside durable identity.

Context puts the current permitted name first in the private body, followed by
one **View drafts** action for that exact reference, returned contact fields and
one reciprocal action: **View in Finance** from Clients, **View client in Clients**
from Finance. Team-wide inventory stays in the Finance menu. A CRM-refused
Clients host without an admitted exact binding retains an explicitly labelled
**All invoice drafts** fallback under independent Finance View. An existing exact
reference retains its filtered draft doorway during CRM refusal. No amount,
invoice count, risk, prediction, issue, send, pay or provider-write action is added.
Issued invoices, balances and forecasts remain unavailable on this surface.

Pending, empty, unconfigured, unsupported, denied, unavailable, incompatible
schema, replaced binding, missing/inaccessible record, source change and
expired cursor remain distinct. Retry starts a fresh authorised read; cursor
expiry restarts paging. A retired copied link offers explicit new selection.
A capability-level binding change explains that the team's source changed and
offers the existing Customer records settings doorway only under fresh current
configuration permission. Retry can discover a repaired source; neither path
automatically rebinds old references or retained drafts.

The shared picker has persistent **Record type** and **Search clients** labels
on Finance hosts. Navigable client rows use the shared chevron; party selection
rows do not. Both preserve exact native IDs and permitted distinguishing fields.
First-use empty results differ from a nonempty search with no match. The
[navigation follow-up guide](clients-finance-navigation-followup.md) records the
draft filter, role-specific chooser wiring and required fresh captures.

## Freshness, demo and disclosure

Reads reuse session/team content generations and retained-layer visibility.
Keys include principal/session, selected org/team, binding, observed authority/
schema revisions and exact record/query scope. They have no placeholder data,
transport retry, inactive retention or persisted snapshot.

Visible reads renew every 25 seconds and expire within 30 seconds of request
start. Each cycle retires pending older responses. Hidden/covered layers remove
protected content and stop reads. Visibility/focus resume starts fresh reads;
failed renewal removes old labels. Action callbacks also check age, generation
and current team content. Slow retired responses cannot restore data.
This is a page-read fence, not another auth framework.

Protected context and picker results use existing data-nessie-private observer
and screenshot exclusion. The reciprocal Finance section marks its entire
record host private, suppresses its ordinary profile intro and publishes a
structural Client Finance title. Live Finance headers also use structural
titles. ScreenHeader owns shared Help/Chat/native bars; FinanceHelpLayout
supplies guidance. Protected CRM values are withheld from page observation
until W11 disclosure parity. Structural Site Agent route templates cover the live
family without adding agent Finance business tools.

No live selection enters authored MockNodes, JSON, mock runtime or mock
assistant context. Leaving live retires its reads; returning re-resolves.
Demo reset only affects fictional state. Existing fixed-tab projection through
Clients preserves Finance route/title/Back. No native rebuild is needed.
All live copy is translated in the seven existing finance catalogs.

## Focused verification source

Registered package/Turbo gates are test:clients-finance-ui (render-free, including
Site Agent route totality) and test:ui:clients-finance (local UI only). The local
headless command is test:e2e:clients-finance. Export DATABASE_URL
for package checks through Turbo, even though the browser helper has no DB calls.

- admin/test/clients-finance.test.ts: exact cold links, forged scope/provider,
  copied binding, eligible native roles, encoded paths and lease boundaries.
- admin/test/clients-finance-ui.test.tsx: permitted context, stale binding,
  rollout/late-principal retirement, failed renewal and hidden-tab resume.
- Existing crm-reference-picker.test.tsx retains the root's redacted-primary
  and authority-version regressions and every original caller contract.

From admin/, individual diagnostic runner entries are:
node scripts/run-tests.mjs unit test/clients-finance.test.ts
and node scripts/run-tests.mjs ui test/clients-finance-ui.test.tsx.
Use the registered focused Turbo tasks when recording package evidence.
Also run existing local headless test:e2e:crm-records, test:e2e:crm-profiles,
test:e2e:crm-person and test:e2e:finance-mock commands on @nessie/admin.

The new real-router entry is node admin/e2e/clients-finance/run.mjs from repo root.
Set NAV_E2E_ADMIN_PORT to the reserved admin port, CLIENTS_FINANCE_SHOTS_DIR to a
new absolute external directory, and CHROMIUM_PATH when needed. It reuses the
existing dev-server launcher, worktree/health checks and headless Chromium.
It composes complete person/task/CRM and watch fixtures, explicitly handles
outreach reads and supplies exact Finance responses. Unknown reads fail.

The runner covers 1280/390 widths, actual menu/home entry, homonyms, name search,
cursor reset, keyboard selection, reciprocal business/person/generic-person
sections, browser Back/reload, demo/reset isolation, empty/failure states and
Retry, malformed/foreign/copied-binding refusal, same-team read retirement,
delayed reads, mounted pilot/team/principal renewal, fixed-tab native messages,
long names, seven locales and 200% zoom/focus. It records actual revision, host,
URLs and screenshots externally. Session changes use production refresh
coordination with controlled HTTP responses. Fixtures do not prove live
DeepCRM, legal issuance or physical-device behavior.

Run translation, navigation, raw-string, scoped ESLint and mock source-parity
checks after integration. UI suites remain local and headless, never CI.

## Visibly changed states

Capture matching base/final revision, viewport, theme and state for Finance
home/menu and business/person record section strips. Include generic-person
aliases only when materially different. New selection/context/error states have
no base equivalent: say so in each Before cell. Runner names distinguish
homonyms/empty, authorised context, capability/resolve failures, copied-binding
retirement, renewal denial and long-name/translation/zoom states. Do not capture
unchanged profile details for context. The coordinator owns actual base captures
and final side-by-side PR evidence.

## Worker evidence and limits

Host: Minis/Windows, Node 24.17.0. Static checks passed: TypeScript 5.9.3
syntax parsing of 20 changed code files; scoped ESLint; seven-locale translation
lint; navigation totality (209 routes, 151 surface rows); whitespace checks; and
the exported raw-copy checker on 9 changed UI files (zero candidates). Existing
parser/lint dependencies were read from the main checkout without modifying it.
The raw-copy CLI guard returned without executing on Windows, so its exported
checker was invoked explicitly. These are lightweight source checks only.
The worker has no heavy reservation and has not installed dependencies, built
packages, started a server, run package/SQL/UI suites or captured screenshots.
Runtime, manual user-flow, physical-device and upstream-account verification
remain unclaimed. The coordinator must record exact revision/host/outcomes after
Maxis execution. No central evaluation or build-progress checkbox is changed.

## Integration review safeguards

Procedure identity matches specific routes before splats; /finance/live/* cannot shadow the exact client template. Periodic capability renewal now leaves the structural role/search controls mounted and focused while clearing protected rows/actions. Toggling source admission retires the dependent directory query generation; fresh capability admission cannot reuse a cached pre-renewal row. Result navigation and paging check both live leases. CRM hosts pass their known semantic person/business role so reciprocal sections retain the source’s actual denied, unsupported, unavailable or unconfigured state before resolution. Namespace/authority/native-object checks still refuse source substitution. Component regressions explicitly hold an old successful response across a new eligible principal and test renewal focus/cursor with a controlled clock. Browser evidence remains pending.

The first integrated admin semantic typecheck found nullable scope/primary-field assumptions and a destructured fallback with an extra member. Explicit guards and the minimal search/cursor fallback correct them. That job stopped before component/browser checks, so those outcomes remain pending.

The headless journey also invokes the existing createPageTools/page_inspect and captureSiteAgentScreenshot interfaces on the actual live context and reciprocal Finance pages, using the production active-root selector. It checks the observation and, when capture is supported, the DOM serialization actually used for the delivered JPEG for fixture names/emails. A supported screenshot_unsupported_content refusal records a withheld image; it does not disable the production exclusion or turn a refusal into an image. Delivered JPEGs stay outside the checkout. The test restores its serialization observer and disposes its page tools. This is browser-boundary coverage; it does not prove a server Finance tool grant, retained derived-result audience or later model-input source retirement. Those W11 boundaries remain unavailable. At fba4b6028e on Maxis, the browser reached home, searched homonyms and opened an exact client. Capture then safely refused unsupported content before the harness checked its observation. That run is incomplete, and its startup home loading image is excluded. The corrected harness retains the observation on that exact refusal and waits for loaded home and matching Details states; a full rerun is required.

At5b88bbd8de on Maxis, the desktop main journey completed through reciprocal sections, Back/reload, demo isolation and privacy inspection, then the failure journey stopped on a broad text matcher that omitted the source-changed sentence. Failure checks now wait for each exact expected message. The runner writes a completed=false partial evidence manifest on failure and completed=true only after all journeys. This result does not claim phone, renewal, native projection or seven-locale completion.

Visual inspection of the loaded5b88desktop home found both the live Finance row and fictional Overview selected. Demo menu selection now requires a demo route; live/home routes do not inherit the mock’s stored selection. The real-entry browser journey asserts that the demo Overview link is not current on Finance home. Matching final captures remain pending.

The94ab21e1eb browser completed desktop main and failure journeys, then its held-response check matched Checking access in both retained picker and current context. The check now waits for the actual held request and scopes the status to the visible context host. This does not weaken response-retirement assertions. Phone and later clock/session/native/locale steps remain pending.

At87db2c2d60 the desktop journey completed through freshness/long-name/Details captures. The phone root then waited for a hidden desktop-style home body: the existing phone framework presents the Finance navigation list at that root. Readiness now waits for its visible live-client doorway at390px and the loaded home body at1280px. This preserves actual matching root-menu captures on each device. The local picker gate was also falsely held by the coordinator preflight treating sign-in-surface’s commandless build graph node as an executable compiler cache miss; only tasks with real commands now require that compiler reservation. No product build prerequisites were removed.

At0425aaf82a, desktop/phone main, failure, freshness, Details/long-name and nonpilot bookmark cases reached59partial evidence entries. The subsequent clock case observed an empty search value. Source review found search was editable before the first capability binding; admitting it resets the unbound selection. Initial controls now wait for that first admitted binding. Later periodic renewal retains the bound controls and focus while protected rows retire. The component regression holds initial capabilities, checks disabled admission, then verifies enabled focus/cursor through a held renewal. The browser clock test waits for the actual filtered response before advancing time. The remaining browser cases still require rerun.
