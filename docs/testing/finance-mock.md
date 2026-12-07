# Finance mock workspace

Finance opens the selected team's live records. The first-time setup offers **See an example**
to open the preview described here. Its notice returns to Finance. On desktop the live menu stays dimmed while an example is open. Each example has a stable `/finance/:screen`
address and links to other examples. The phone section menu opens the live overview.
The live Finance menu groups destinations by the work they support. Invoices has an addressable
status strip for issued invoices, drafts and numbered preparations. The authored example menu is available inside the example screens. Every row uses a shared icon, including
the Clients return row in restricted scenarios.
Installed phone wrappers expose Finance in their Clients menu because their
native tab lists are fixed. The existing screen bridge projects Finance onto
Clients for wrappers that do not advertise a Finance tab, preserving the exact
Finance route, title and Back action. A shell advertising Finance receives the
actual section. This is presentation only and adds no permission or data access.
Unsupported Finance list-column messages retire the previous native controls so
they cannot cover the mock menu.

Track replacement of the example workflows in the [Finance catalogue retirement checklist](finance-catalogue-retirement.md).

## Scope and data

The complete Finance wireframe inventory contains 547 desktop screens and 547
phone counterparts. The native React renderer retains every authored main-slot
node, interaction, visibility condition, state binding and source image in its
compiled inventory. Presentation replaces the prototype help/chat chrome with
Nessie's shared Help and automatic assistant. `admin/scripts/finance-mock-source.mjs` compiles the source into two lazy
data modules plus a manifest of screen names, routes and source hashes. Run it
with `--check` to reject drift. Unsupported component and action kinds must fail
verification instead of silently disappearing.
The root `lint:finance-mock-source` gate checks this data parity without rendering
UI. Unit tests also prove that both review maps can reach every authored screen.

The wireframe template's simulated Nessie chrome is replaced by the real Nessie
shell, shared sidebar, screen header, navigation framework and overlay system.
The authored mock screens use the shared table, sections, tabs and icons.
Both widths now render one responsive financial body from the desktop inventory;
phones retain their authored contextual doorways. Every distinct phone financial
field and navigation action is represented in that canonical body. Tables keep
their row boundaries and numeric alignment through the shared DataTable;
non-tabular records use RowList. Fields and commit actions use the shared form
primitives. Financial list paging sits in PageFooter and retains `page` and
`limit` in the route; authored second-page routes remain accepted entry points.
Receipt editors retain their explicit record in the declared `receipt` query
state. Fields, authored visibility, actions and Back read the same scoped record;
receipt identity is independent of the previously selected cash movement.
Weekly, yearly and custom recurrence editors show only the end-count or end-date
field selected by Ends. Switching the option retains each local draft value.
Template editors contribute the owning Templates page's guidance to shared Help,
instead of the unrelated schedule guidance in the original editor panes.
The source review maps remain in the compiled inventory for local coverage
checks; the product menu contains only the nine financial destinations.
Presentation removes reviewer-only state selectors and replaces implementation
notes with ordinary financial copy while preserving the source inventory.

## Shared Help, assistant and WebMCP

The desktop template's right pane and phone `page_help` drawer are presentation
inputs, not extra panels. Their written guidance contributes to the same
`HelpRail` / `HelpRailLayout` used by other pages and to the shell's persistent
`SiteAgentGlobalRail`. Prototype Help/chat, Ask agent and Close panel controls
inside that chrome are removed. Pages without guidance rely on the shell's
automatic assistant doorway. Dedicated fictional CFO workflow screens and their
record actions remain mock screens; they are separate from the page assistant.

All Finance routes use the existing page-tool SDK and WebMCP registration owned
by the shell. Ordinary buttons, links, tabs, checkboxes, text/date/number fields
and selects use their actual React callbacks through observed references. No
parallel Finance dispatcher or privileged financial tool is added. Scrolling
and inspecting again reach controls below the fold; stale references are refused.
File inputs retain the SDK's explicit human-picker boundary and never grant the
assistant access to files on the device. The automatic page assistant uses
Nessie's existing authenticated conversation service; operating the Finance
mock still cannot perform a real financial action.

`shared-help-run.mjs` exercises the real shared host provider and global rail
with a controlled connection-recovery state, plus native WebMCP inspection,
field fill, Clear filters and stale-reference rejection on desktop and phone.
`shared-help-sweep.mjs` inventories every rendered layout and compares its
ordinary visible controls to distinct advertised SDK references. Its opt-in
fixture supplies a native WebMCP producer and stub sign-in; it does not prove a
live host session, autonomous model execution or a financial backend.

The **Demo with example records** route uses fictional records, organisations, teams, balances and agent replies. Typed browser-local records retain validated fields
separately from editor drafts across the supported authored financial flows.
Picked originals retain their actual bytes and metadata for local viewing and
download; no OCR, remote upload or durable financial storage is supplied. Sending, connecting,
importing, paying, exporting and fictional CFO workflow requests never invoke a
financial API or provider. The automatic page assistant remains the existing
Nessie service, rather than another mock conversation embedded in these pages.
The selected team’s saved Finance opens at `/finance`. Its [live workflow checks](focused-gates/clients-finance.md) use the API and PostgreSQL.
Record transitions share browser-local state across their list, detail and
recovery surfaces. Local receipt corrections/lines, imported movements, invoice
allocations/notes and categories/rates have explicit reducers and projections.
New invoices retain separate document IDs, editors and previews. Their addresses
carry that identity through review, payment, credit and delivery; Save and Issue
reject duplicate references. A paid invoice can open the amount/reason credit
editor, and each deleted draft can be restored from the invoice list.
Preview Back returns to the originating invoice editor with its unsaved header,
notes and lines intact. Save, Issue, Discard, deletion and restoration clear that
preview origin. Travel-tag transaction rows open their authored tag-context
details; ordinary transaction lists retain their own detail doorway.
Credits are separate numbered documents with retained original invoice facts,
dates, reasons and signed differences; obligation balances derive from those
documents. Reviewed net/tax reductions must add up to the credit total. An
unreviewed tax breakdown remains explicit in review and History. A credit does
not create a cash refund or establish statutory validity.
Reviewed credits retain signed net/tax reductions by original invoice-line ID.
Each line is limited to its original amounts less earlier reviewed reductions;
unreviewed credits retain only the agreed total. Each credit has a separate
party/date/domestic-tax review, reused from the existing document controls.
Review and invoice History display those retained line and document snapshots.
Reviewed line reductions can also retain an explicit credited quantity. Exact
four-decimal validation limits cumulative returns to the original quantity;
blank quantities remain monetary allowances and are never inferred from price.
Invoice detail/preview shows retained unit prices and distinct tax treatments.
Stackable Finance tables keep all amount cells within the narrow viewport;
record lists take their available row width even inside wrapping action groups.
Task acknowledgements and explicit recovery returns can declare
`dismissToDestination` in the existing route registry. Continue reviewing opens
the saved receipt; Keep reconciled returns to its retained statement. Ordinary
Cancel still returns to the originating page or parent task.
An explicitly reviewed GB/CZ domestic-tax denomination must match the chosen
jurisdiction even when the original document already uses GBP/CZK.
Invoice and receipt lines share exact decimal tax arithmetic. Explicit 5%, 12%,
20% and 21% choices coexist with distinct zero-rated, exempt, outside-scope and
reverse-charge treatments; currency changes never select a tax policy.
The existing document editors also retain an explicit tax-document format,
jurisdiction, party snapshots, supply/tax/received dates and reviewed domestic
tax evidence. Foreign-currency evidence uses a dated explicit rate/source, with
an explanation for a reviewed amount override. Preview, Save/Discard and
readback share the same per-document state; these fields do not establish
statutory validity, a VAT claim or a filing service.
Transfers use an atomic paired writer, including fees and scheduled occurrences.
Account choices carry stable IDs, with distinct labels for same-name accounts.
Payment and refund selectors use those same IDs and labels through review,
cash posting and allocation readback; ambiguous legacy labels are rejected.
Transfer templates retain the destination through both new-transaction and
missed-occurrence editors. Archiving an account validates its replacement and
moves future schedule ownership atomically, retaining cash and occurrence history.
Report export captures the selected period after refreshing the report; existing
files keep their frozen scope. Sales invoices and credits share reference admission
and candidate-number checks. The dated-rate direction label uses all seven locales.
The receipt-file preview shows document type and signed monetary values.
Its wrapping receipt column keeps supplier, reference, type and date together;
all monetary columns fit on desktop, with the same facts stacked on a phone.
The sign remains in downloaded records; the preview expresses it through the
amounts. Export readback uses document references and translated record kinds,
labels its period and formats file sizes. Omission labels are captured with the
export rather than read from later edits. Account labels remain disambiguated in
cash and transfer readback. Evidence detours preserve the owning transaction
edit draft until Save or Cancel. Archive receipts retain affected schedule IDs
and read their current account ownership for the result.
Joined handoffs include the retained SP-224 supplier bill and CN-1082 credit,
their supplier IDs and the credit's original OL-1082 receipt relation. The authored
credit has no document date; handoff explicitly includes it as undated rather
than inventing one. Balance accounts and all movements used in their calculation
are included, even before the selected period. Current receipt/cash joins derive
from receipt ownership; raw historic movement evidence pointers cannot restore
an unlinked association. Missing linked records have explicit exclusions.
Completed statements protect their account period from late writes; explicit
reopening preserves completion history and reopens later statements in that
account. Matching uses the preceding retained close and carries older unmatched
entries rather than absorbing them into a recalculated opening.
Cash forms use the canonical active category IDs. Schedules and templates retain
account/category IDs, so account renames do not change their ownership; archived
accounts require an explicit replacement choice. Historical cash labels remain
the recorded snapshot. Manual dated rates cover GBP, EUR, USD, CZK, KWD and JPY
with exact pair/date selection and decimal conversion. Reporting preferences
include an annual start month and day; the selected From/To dates stay explicit.
These reporting settings do not calculate tax or select a country's tax policy.
The current implementation and remaining checks are tracked in the
[delivery ledger](finance-mock/completeness-20261107/delivery.md); a success
route alone is not evidence that a finding is fixed.
The upload picker displays locally selected filenames. Phone agent handoffs carry their
desktop counterpart's actor and task, and sent text is displayed as the local
requested action. Error alerts retain their severity through the shared Notice;
badges, loading blocks and checkboxes use the shared primitives.
The existing current-page route catalogue recognises the two Finance browser
routes. Its generic page controls operate the same mock actions; this adds no
financial tool or provider access.

Changes are in memory for the current tab and admitted team context. Navigation
retains them; reloading, signing out or changing the selected team resets them.
Local verification resets the page by reloading. Team and access scenarios
change only the fictional screen context, never UOA membership or permissions.
The shared Finance menu preserves each authored Studio, Retail or view-only
destination map, including when a phone returns to the section root. Header
controls use the same visibility and binding rules as the page body. Explicit
Save and Discard actions retain or restore the local form checkpoint; Clear
filters resets that form's fields. These checkpoints remain in memory only.

Overview consumes the shared immutable cash/report snapshot, canonical receipt
statuses, invoice obligations and reconciliation records. Its eight choices
have saved/draft Save, Cancel and Restore default behavior. The authored Retail
scenario has isolated validated account/receipt records and a reporting preference;
it does not create a UOA team or change membership. Switch and Offline recovery
retain the originating typed editor, and Retail record IDs travel through the
existing declared route state. See [home/Retail contracts and acceptance](finance-mock/completeness-20261107/implementation/home-retail.md).

The user explicitly approved keeping imported wireframe copy in English for
this mock. The Nessie navigation and loading/error messages are translated
into all seven supported languages. Production Finance remains a separate
implementation with its own access, money and agent contracts.
The contextual Finance menu control is translated. Page-top Switch team controls
are omitted on desktop and phone; team selection remains in the shared shell.
Fictional team names and imported financial screen copy remain authored data.
Every work team member can reach Finance and Dev from the main navigation or
a direct link. Members can explore the Finance demo. Live records require
pilot access and the appropriate permissions for the selected team.
The ordinary phone Finance-menu control
uses Nessie's contextual root; authored menu screens stay in the review catalog.

## Local verification

The existing Reports/receipt/agent export editor offers **Accountant handoff for
this period** in CSV and JSON. It includes committed receipts, cash, invoices,
credits, allocations, corrections, transfers, accounts, suppliers and statements
for the selected dates, plus their linked records and earlier statement anchors.
It uses the selected period across all accounts, without inheriting report
category or account filters. CSV includes complete nested JSON details per typed
record; JSON retains the same snapshot. Handoff always uses All columns.
Receipt exports retain document type and an explicit credit sign, original
positive entered amounts, due date, tags, treatment, cash/source IDs, lines,
history and reviewed tax evidence. Report exports retain references, correction,
transfer, receipt and allocation IDs alongside their existing cash exclusions.
Original source bytes are downloaded separately through the existing receipt
viewer; structured exports identify that omission. No archive, filing format or
statutory-readiness claim follows from this handoff.

The local mutex-protected `post-fix/accountant-handoff.ps1 -Mode types|before|after`
journey covers the ordinary export editor, unsupported-format refusal, Cancel,
shared file preview and byte-checked JSON/CSV downloads with download retry.
Its baseline pins `d9c982071c`; desktop/phone acceptance and byte checks passed
at `e070d9594a`. See the [handoff receipt](finance-mock/completeness-20261107/post-fix/implementation/08-accountant-handoff.md).

Finance chrome uses one scenario-scoped `FinanceMenu` model for the sidebar and
the three authored menu pages. Repeated read-only destinations collapse to
Current access and Shared receipts. Entity and action metadata supply the
shared header's marks and translated labels. The language doorway uses the
account menu's shared `LanguageSelect` and `LocalizationProvider.setLanguage`;
its draft applies only on Save, and Cancel/Back leave the shared choice intact.
Imported financial prose keeps its authored language.

`node --import tsx admin/e2e/finance-mock/implementation/chrome.mjs` captures
changed chrome at 1280/390 and exercises ordinary/scenario menus, Back, all seven
language choices, cancellation, team retirement and shared-preference rollback.
Set `FINANCE_CHROME_BASE=1` for actual-base captures through the pinned Git-object
loader. `chrome-copy.mjs` records all 1,094 authored layouts, their responsive
record projections and decoded SVG copy. Both use `FINANCE_EVIDENCE_DIR` outside
Git. Maxis browser/compiler jobs take `Local\NessieFinanceVerification` before
running. See the [chrome report](finance-mock/completeness-20261107/implementation/finance-chrome.md)
for revisions, findings, screenshot pairs and limits.

`node admin/e2e/finance-mock/recurrence-form.mjs` exercises all three recurrence
ending choices and retained values, plus Help opening and phone dismissal for
all three template editors, at 1280 and 390 pixels. Set the same evidence and
revision variables as the other Finance journeys. `FINANCE_RECURRENCE_BASE=1`
captures the pre-change implementation with its original visible fields and
guidance; it does not claim the corrected behavior. This suite is local-only.

Run `node admin/scripts/finance-mock-source.mjs --check` for source parity, then
`pnpm lint:translations` and `pnpm lint:navigation-surfaces`.

The headless browser journey is `pnpm --filter @nessie/admin test:e2e:finance-mock`.
Set `FINANCE_EVIDENCE_DIR` to an artifact directory outside the worktree and
`FINANCE_SOURCE_REVISION` to the exercised commit. It renders every screen at
1280 and 390 pixels, checks runtime errors and horizontal overflow, records
screenshots and asserts that the mock makes no backend requests.
The sweep uses one fresh page per layout, sharing only the viewport context,
then waits for the screen, decoded images and fonts before capturing it.
Continuous journeys verify the real Finance menu and Back controller, retained receipt edits,
team-retirement reset, Help, local file selection, receipt retry, account restore,
invoice issue/payment, reconciliation and mock agent proposal/permission flows.
`FINANCE_SCREENS` optionally limits a development run to comma-separated ids;
that is a focused pass, not a full-inventory pass.

These UI tests run locally on Maxis, never in CI. This browser-only change does
not require building or installing an unchanged native wrapper.
The shared Finance menu loads lazily when its section opens, so the authored
scenario maps and mock defaults do not enter the initial shell bundle. Its
loading state uses the existing list skeleton.

`node admin/e2e/finance-mock/entry-run.mjs` additionally clicks the real desktop
rail, phone browser bar and installed-shell Clients menu. It supplies unrelated
shell reads with fixture responses; it does not verify SSO or a native install.
`node admin/e2e/finance-mock/menu-run.mjs` verifies the flat menu, one shared icon
per row, desktop/phone entry to Receipts and the restricted Clients return.
`node admin/e2e/finance-mock/evidence.mjs` makes the labelled contact sheets and
PR screenshot table from the external capture directory. Its committed index
records the full sweep, focused follow-up and navigation revisions separately.

The local adversarial replay is
`node admin/e2e/finance-mock/adversarial-sol.mjs`. It independently compares all
authored nodes and image bytes, then checks scenario continuity, conditional
header destinations, saved/discarded fields, cleared filters and exact mock
navigation translations in all seven locales. It writes expected/observed
results and screenshots to `FINANCE_EVIDENCE_DIR` and exits nonzero on a failed
expectation. It is not part of CI or the ordinary package test command.
`node admin/e2e/finance-mock/audit-repro.mjs` covers the independent Opus
findings, including completed-step Back, phone identity, title wrapping, upload
copy and prefilled message visibility. `visual-variants.mjs` additionally checks
768/1024-pixel layouts and Midnight theme examples. All remain local-only.

## Canonical report and analysis snapshots

Reports and saved analyses read canonical cash through the public immutable
`selectFinanceReportSnapshot` selector. Exact dated conversion, source identities,
committed split allocations, cash-kind exclusions and report-source URL identity
are documented in the [report implementation contract](finance-mock/completeness-20261107/implementation/financial-reports.md).
The focused unit gate includes `finance-session-reports.test.ts`. The local-only
headless runner is `node admin/e2e/finance-mock/implementation/financial-reports.mjs`;
set `FINANCE_EVIDENCE_DIR` outside Git, `CHROMIUM_PATH` and a free
`NAV_E2E_ADMIN_PORT`. Port 6665 is browser-restricted; use a permitted free port.
It uses this worktree’s source dependencies and starts no API or database.

## Local agent requests and generated files

The authored Finance task controls retain exact reviewed requests, actor-scoped
local access choices, receipt category decisions, message approvals and Xero
request readback. Supported CSV/JSON files contain the selected committed
receipts or canonical report snapshot and use the shared attachment viewer and
download owner. No provider or email operation is performed. Contracts, C20
dispositions, shared integration hunks and evidence are in
[agent requests and exports](finance-mock/completeness-20261107/implementation/agent-exports.md).
The actor picker, file request, chart/credit proposals, reviewed tag rename and
Xero draft proposal use the existing compact Dialog owner. Larger conversations,
message editors, receipt reviews and generated-file readers stay pages. Closing
a proposal returns to its calling page without approving its financial action.
Picker rows use the same shared identity tiles as their actor headers, and
generated previews explicitly align monetary columns. Focused checks and paired
evidence are in [agent page finishing](finance-mock/completeness-20261107/page-finishing/20-agents-scenarios.md).
The local headless runner is
`node admin/e2e/finance-mock/implementation/agent-exports.mjs`; set an external
`FINANCE_EVIDENCE_DIR`, `CHROMIUM_PATH` and a permitted free
`NAV_E2E_ADMIN_PORT`. `FINANCE_AGENT_BASE=1` reads the exact prepared base using
`git show`. The focused unit gate discovers `finance-session-agent-exports.test.ts`.

Retained task backgrounds namespace their field, label, help and error IDs;
active controls keep stable field addresses. The integrated export journey
checks duplicate field IDs before exercising accessible selection controls.
Nested-task Cancel returns to its authored parent task with the original page
origin retained; closing the top-level task restores the opener. The supplier
journey covers receipt → picker → New supplier → invalid Save → Cancel → picker.
The account-language task submits its existing language editor from the shared
dialog footer and discards it through the same Close/Cancel path. Integration
checks and limits are recorded in the [chrome checkpoint](finance-mock/completeness-20261107/implementation/integration-finance-chrome.md).
