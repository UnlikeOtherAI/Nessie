# Shared Finance controls and structural presentation

This branch repairs shared rendering, control geometry and accessible field
associations. It does not close Finance completeness or the later page-family
acceptance. The original twenty audits were used as findings, not repeated.

## Source and boundaries

- Only writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-b2b9692e`.
- Branch: `t3/finance-shared-controls`.
- Verified clean starting HEAD and coordinator base:
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Environment: Maxis, Windows, Node 24.19.0, pnpm 10.22.0, own frozen dependency
  installation and initialized executor submodule at its existing pin.
- No other checkout, benchmark cache, generated inventory, historical audit
  probe, delivery ledger, financial reducer, provider, identity authority,
  database, native app, PR, merge, watch or sub-agent was changed or created.
  ChatterBox tools were unavailable.

Read the repository instructions, UI design and fetched Unslop skills,
navigation/overlays/native-shell contracts, testing and focused-gate standards,
Finance guide, completeness ownership/delivery reports, all five integrated
domain contracts and worker reports, original benchmark findings and the
relevant layout/code findings. Imported financial text remains English. This
change adds one Nessie validation message, “Choose at least one weekday”, in all
seven locales; other labels and messages use existing locale keys.

## Rendering contracts

`MockNode.presentation` is a typed rendering contract, separate from records:

- `facts` declares label/value keys and optional numeric value-row indexes.
  Movement details now opt into `KeyValueList`; saved notes/references wrap.
- `table` declares numeric column keys and whether rows stack on phones.
  Two-column history/payment/line/comparison tables stay tables. Numeric
  alignment no longer depends on whether every current cell parses as money.
- `calendar` retains seven weekday columns, actual source dates and counts.
  Interactive date sections use shared buttons with their original IDs and
  action arrays, rather than thirty individual record-list frames.
- `record` can declare a numeric value lane. The record-row constructor supplies
  it for its financial amount lane. Existing authored rows retain their nodes.

`finance-structure.ts` assigns presentation to explicit authored node identities;
the final presentation pass applies it after domain projections. Unknown
two-column tables are never guessed to be facts. Future domain projections
must declare their own metadata and numeric columns. This is not another
financial dataset or source of calculated values.

`financeRecordParts` filters visibility before extracting title, supporting
details and trailing values. Adjacent records share one `RowList` frame;
paged collections keep the shared `DataTable`, labelled responsive cells and
its disclosure. List variants, including no-match routes, share that owner.
Long financial values stay together; nonnumeric long text may wrap.

Fields retain their existing `finance-<nodeId>` identities and callbacks.
`FormField` and Input/Select/Textarea carry label, help and submitted error IDs.
Checkbox gains optional `id`, `invalid` and `describedBy` props, composed with
the shared error renderer. Defaults preserve other checkbox consumers. A typed
`FinanceFieldIssue` lets two choices describe one group error, rendered once.
`sharedFinanceFieldErrors` only associates existing rejected-submit results
with known controls; it does not validate, mutate or mirror domain records.
Errors without a precise field mapping remain the owning form's Notice.

`scheduleValidation` exposes the existing validator's key and typed field names;
`validateSchedule` retains its original string result and every validation rule.
The renderer consumes that metadata instead of duplicating validation. Missing
weekdays no longer flag a valid numeric interval. Field-associated errors replace
the duplicate whole-form notice; ambiguous ledger amount failures remain a
whole-form notice until their owning domain supplies precise field metadata.

The shared `FormActions` adapter puts secondary actions before the primary,
keeps destruction in the separate lane, and wraps both inner lanes. Individual
primary submits also get the closing action placement. Scoped Finance CSS
keeps controls at 44px, aligns paired fields with grid subrows, permits long
headers and record text, and gives metrics sufficient value width. No global
control palette, overlay, assistant, Help or navigation owner was added.

Pagination remains the existing `PaginationFooter` in sibling `PageFooter`.
This branch does not own dataset predicates, record totals, query/page-size
state or deep-link logic. Footer positioning and ordinary paging are exercised
through the existing implementation; unresolved logic belongs to Filters/bulk.

## Small shared integration patches

Keep these changes when combining domain branches:

| File | Exact shared change |
| --- | --- |
| `mock-types.ts` | Add optional typed `FinanceNodePresentation` and string-or-group field issues; existing string error consumers remain supported. |
| `mock-presentation.ts` | Apply explicit structural metadata after preserving copy/help extraction. |
| `FinanceMockScreen.tsx` | Merge shared errors before existing invoice errors; omit duplicate form notices when fields describe them. No action, route, file callback or team fence changes. |
| `finance-records.ts` | Add rendering-only numeric record metadata to the row constructor. |
| `ledger-movement-presentation.ts` | Mark movement detail tables as facts, including generated detail nodes. No ledger values or reducers change. |
| `business-projection.ts` | Explicit fact/table metadata and numeric totals; invoice lines remain tables. The existing delivery review ID now renders its same To/Subject/Attachment values as named facts. |
| `schedule-model.ts` | Expose typed validation field metadata through `scheduleValidation`; preserve `validateSchedule`'s result and rules. No recurrence, posting, record or reducer changes. |
| `receipt-source.ts` | Optional primary/secondary presentation argument on `intakeButton`; existing callers keep their secondary default. |
| `intake-projection.ts` | Declare file commit/subset actions primary; group Save/Cancel separately from intake alternatives. Preserve every existing command ID, callback and return route. |
| Seven `finance.json` catalogs | Add only `validation.scheduleWeekdays`. |
| `Checkbox.tsx` | Optional pinned ID and ARIA props; preserve generated IDs and existing default behavior. |
| `implementation/business-server.mjs` | Optional plugins/cache-name arguments to the existing source-alias fixture server; existing business caller defaults stay the same. |
| `focused-gates.md` | Link this local shared-pattern journey; no CI UI task. |

Owned adapters are MockNodes, MockFields, FinanceRecordRows, FinanceTable,
finance-collections, finance-structure, finance-field-errors and scoped CSS.
Integration must retain all receipt file callbacks, team fences, state fields,
reducers and canonical ledger/business/settings selectors unchanged.

## Verification and evidence

Verification passed 136 unit cases through Turbo with a dummy
`DATABASE_URL`, scoped Finance ESLint, seven-locale translation lint, navigation
gates and 547 desktop/547 phone source parity. The strict pure projection/test
graph and shared Checkbox compile passed under the mutex. No database coverage
is claimed. A full admin typecheck and production build were not run.

The clean final browser run passed **86 states and 117 PNG captures**, including
vertical and horizontal segments, with no Finance API requests, page errors,
console errors, document/body overflow, title cropping or tested controls below
44px. The final run also checks the intake Save/Cancel role and geometry.

- Product commits, both immediately pushed:
  `04d19966414d3302b131d6d81da555df3aaa667b` and
  `31fe1c51033183272abed93499a38f04db099f69`.
- Exercised clean product revision:
  `31fe1c51033183272abed93499a38f04db099f69`.
- Exact exercised Git tree: `d34fbd628ec468061235d979ded68636619f56ab`.
- Host Maxis; Windows; Node `v24.19.0`; headless Chrome `156.0.8078.80`.
- Viewports: 1280/390 with 900px height, plus 768/1024; Nessie and Midnight;
  en-GB, en-US, cs, de, es, fr and it control geometry.
- Before the final scoped type check: 13.7 GiB free RAM, 62% CPU. Before the
  final browser run: 13.9 GiB free RAM, 22% CPU. Both owned the named mutex.

Observed flows use the ordinary Finance menu and Transactions entry, pinned
Next/Previous paging, record disclosure and keyboard Enter, a cancelled edit,
invalid amount Save/correction, long committed supplier/note/amount readback,
invalid schedule correction, actual receipt Ready and income commits, and
destructive Keep returning to its editor. Calendar day 2 shows 2 November and
excludes 1/3 November. A newly saved marker record exists before the real
team-retirement signal and is absent afterward, with the epoch advanced;
this check does not reload away the retirement transition. Upload fields
consume an actual selected local PDF buffer and retain its long filename.
There are no financial API/runtime errors in these flows.

This scope claims no additional Cxx functional closures. Existing financial
domain dispositions remain with their foundations and the coordinator.

Local commands:

```powershell
$env:DATABASE_URL='postgresql://finance_unit:finance_unit@127.0.0.1:1/finance_unit_no_database'
pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1
& admin/e2e/finance-mock/implementation/shared-controls.ps1 -Mode type
& admin/e2e/finance-mock/implementation/shared-controls.ps1 -Mode before
& admin/e2e/finance-mock/implementation/shared-controls.ps1 -Mode after
```

The PowerShell wrapper checks host memory/CPU, waits in 50-second intervals for
`Local\NessieFinanceVerification`, checks port 6671, and releases the mutex in
`finally`. The browser runner owns and closes only its Vite server and headless
Chrome. It checks served Vite health before use. Port 6670 is not started.
Before uses `git show` for the exact integration-base modules, through Vite's
source loader in this checkout; it never switches or writes another checkout.

Evidence stays outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\shared-controls`.
Revision/tree, source dirtiness, viewport/theme/locale, paths, Finance API
requests and runtime errors are recorded in JSON. Failed attempts remain
separate from final receipts. Screenshots are not committed. Exact final paths,
relative to that artifact root:

| Evidence | Path |
| --- | --- |
| Actual-base screenshots and revision receipt | `before\2026-11-08T01-22-41-064Z\` |
| Clean final screenshots and revision receipt | `after\2026-11-08T01-52-20-774Z\` |
| All 86 matching page/state/theme/viewport pairs, PNG SHA-256 and scroll positions | `pairs.json` |
| Representative visual inspection and observations | `inspection.json` |
| Final 136-case unit output | `unit-final.log` |

For example, both screenshot directories contain `movement-facts-390.png`,
`transaction_new-768-nessie.png`, `report_activity-390.png`,
`upload-selected-390.png`, `agent_send-390.png` and
`schedule_weekly-390-midnight-cs.png`. Bottom/right filenames in the pair index
cover content outside the initial viewport. Both fixture ports were closed
after acceptance; only the runner's own server/browser were stopped.

Representative pages cover movement facts/cancel/recovery, long committed
records, receipt facts and two-column histories, generated income facts,
invoice line items, supplier fields/totals, account history, import comparison,
workbook left/right columns, send metadata, destructive Keep, upload fields and
long filenames, report metrics/activity and chosen calendar-day results.
Additional geometry runs cover 768/1024, light/dark and all seven locales.
These are shared-pattern checks, not a substitute for the root's remaining
per-page finishing and accountant/source review. No live SSO, native,
financial API/provider, tax or accountant readiness is claimed.

The core patterns were visually inspected at actual PNGs from clean product
revision `04d19966414d3302b131d6d81da555df3aaa667b`, including the phone
fact blocks and long notes, complete signed amounts at 768/1024, paired fields,
file selection with an unbroken filename, invoice lines/totals, source rows,
send preview, destructive tone, calendar and seven-locale dark controls.
The final intake action, selected-file, tablet field and Czech weekday captures
were re-inspected at `31fe1c51033183272abed93499a38f04db099f69`; the other shared
renderer/CSS/field/fact/table/validation sources are byte-identical between
those product commits. The complete automated browser replay is at the latter.
Inspection found and corrected amount/date misalignment, a Help drawer covering
resize evidence, duplicate/misleading weekday errors, and body-only horizontal
overflow that a document-width check missed. The runner now asserts those
geometry and error associations directly.

Self-review found no new financial authority or mirrored records. Rendering
metadata consumes the canonical projections; input/Save/Cancel/Back callbacks,
source-byte and team fences remain owned by their existing domains. The shared
controls keep their IDs and ordinary events. One navigation, overlay, Help and
assistant owner remains. Open page composition, compact tasks, chart typography,
remaining financial joins and accountant/source acceptance stay with their
owners in the dispositions below; this branch does not close them.

## Original layout finding dispositions

Every original Lxx finding is listed below. “Shared repair” identifies this
branch's adapter change; it does not claim that every page named by that audit
has received its final page-family acceptance. “Retained” means the integrated
base already owns the implementation; this branch takes no new closure credit.
“Open” keeps the full original finding for the owning page/domain worker.

| Finding | Disposition |
| --- | --- |
| [L01-001](../layout/01-home-access.md) | Retained from integrated base; no new closure claimed. |
| [L01-002](../layout/01-home-access.md) | Shared repair: responsive metric geometry. Open: chart readability. |
| [L01-003](../layout/01-home-access.md) | Retained from integrated base; no new closure claimed. |
| [L01-004](../layout/01-home-access.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L01-005](../layout/01-home-access.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L01-006](../layout/01-home-access.md) | Shared repair: grouped record rows. Open: Retail record-button projections. |
| [L01-007](../layout/01-home-access.md) | Retained from integrated base; no new closure claimed. |
| [L01-008](../layout/01-home-access.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L02-001](../layout/02-receipt-review.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L02-002](../layout/02-receipt-review.md) | Retained from integrated base; no new closure claimed. |
| [L02-003](../layout/02-receipt-review.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L02-004](../layout/02-receipt-review.md) | Retained from integrated base; no new closure claimed. |
| [L02-005](../layout/02-receipt-review.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L02-006](../layout/02-receipt-review.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L02-007](../layout/02-receipt-review.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L02-008](../layout/02-receipt-review.md) | Shared repair: action lanes. Open: page-specific evidence/action sequence. |
| [L02-009](../layout/02-receipt-review.md) | Retained from integrated base; no new closure claimed. |
| [L02-010](../layout/02-receipt-review.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L02-011](../layout/02-receipt-review.md) | Retained from integrated base; no new closure claimed. |
| [L03-001](../layout/03-receipt-currency-lines.md) | Retained from integrated base; no new closure claimed. |
| [L03-002](../layout/03-receipt-currency-lines.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L03-003](../layout/03-receipt-currency-lines.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L03-004](../layout/03-receipt-currency-lines.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L03-005](../layout/03-receipt-currency-lines.md) | Retained from integrated base; no new closure claimed. |
| [L03-006](../layout/03-receipt-currency-lines.md) | Retained from integrated base; no new closure claimed. |
| [L04-001](../layout/04-receipt-duplicates-conflicts.md) | Retained from integrated base; no new closure claimed. |
| [L04-002](../layout/04-receipt-duplicates-conflicts.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L04-003](../layout/04-receipt-duplicates-conflicts.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L04-004](../layout/04-receipt-duplicates-conflicts.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L04-005](../layout/04-receipt-duplicates-conflicts.md) | Retained from integrated base; no new closure claimed. |
| [L04-006](../layout/04-receipt-duplicates-conflicts.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L05-001](../layout/05-intake-upload.md) | Retained from integrated base; no new closure claimed. |
| [L05-002](../layout/05-intake-upload.md) | Retained from integrated base; no new closure claimed. |
| [L05-003](../layout/05-intake-upload.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L05-004](../layout/05-intake-upload.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L05-005](../layout/05-intake-upload.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L05-006](../layout/05-intake-upload.md) | Retained from integrated base; no new closure claimed. |
| [L06-001](../layout/06-scan-damaged-locked.md) | Retained from integrated base; no new closure claimed. |
| [L06-002](../layout/06-scan-damaged-locked.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L06-003](../layout/06-scan-damaged-locked.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L06-004](../layout/06-scan-damaged-locked.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L06-005](../layout/06-scan-damaged-locked.md) | Shared repair: record frames. Open: per-page attachment-action placement. |
| [L06-006](../layout/06-scan-damaged-locked.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L06-007](../layout/06-scan-damaged-locked.md) | Retained from integrated base; no new closure claimed. |
| [L07-001](../layout/07-source-evidence.md) | Retained from integrated base; no new closure claimed. |
| [L07-002](../layout/07-source-evidence.md) | Retained from integrated base; no new closure claimed. |
| [L07-003](../layout/07-source-evidence.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L07-004](../layout/07-source-evidence.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L07-005](../layout/07-source-evidence.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L07-006](../layout/07-source-evidence.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L07-007](../layout/07-source-evidence.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L07-008](../layout/07-source-evidence.md) | Retained from integrated base; no new closure claimed. |
| [L07-009](../layout/07-source-evidence.md) | Retained from integrated base; no new closure claimed. |
| [L08-001](../layout/08-accounts.md) | Retained from integrated base; no new closure claimed. |
| [L08-002](../layout/08-accounts.md) | Retained from integrated base; no new closure claimed. |
| [L08-003](../layout/08-accounts.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L08-004](../layout/08-accounts.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L08-005](../layout/08-accounts.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L08-006](../layout/08-accounts.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L08-007](../layout/08-accounts.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L09-001](../layout/09-transaction-editors.md) | Retained from integrated base; no new closure claimed. |
| [L09-002](../layout/09-transaction-editors.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L09-003](../layout/09-transaction-editors.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L09-004](../layout/09-transaction-editors.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L09-005](../layout/09-transaction-editors.md) | Retained from integrated base; no new closure claimed. |
| [L09-006](../layout/09-transaction-editors.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L09-007](../layout/09-transaction-editors.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L09-008](../layout/09-transaction-editors.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L10-001](../layout/10-transaction-lists-calendar.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L10-002](../layout/10-transaction-lists-calendar.md) | Retained from integrated base; no new closure claimed. |
| [L10-003](../layout/10-transaction-lists-calendar.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L10-004](../layout/10-transaction-lists-calendar.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L10-005](../layout/10-transaction-lists-calendar.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L10-006](../layout/10-transaction-lists-calendar.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L10-007](../layout/10-transaction-lists-calendar.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L10-008](../layout/10-transaction-lists-calendar.md) | Retained from integrated base; no new closure claimed. |
| [L10-009](../layout/10-transaction-lists-calendar.md) | Retained from integrated base; no new closure claimed. |
| [L11-001](../layout/11-statement-import.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L11-002](../layout/11-statement-import.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L11-003](../layout/11-statement-import.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L11-004](../layout/11-statement-import.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L11-005](../layout/11-statement-import.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L11-006](../layout/11-statement-import.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L11-007](../layout/11-statement-import.md) | Retained from integrated base; no new closure claimed. |
| [L12-001](../layout/12-reconciliation.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L12-002](../layout/12-reconciliation.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L12-003](../layout/12-reconciliation.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L12-004](../layout/12-reconciliation.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L12-005](../layout/12-reconciliation.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L13-001](../layout/13-invoice-create-lines.md) | Retained from integrated base; no new closure claimed. |
| [L13-002](../layout/13-invoice-create-lines.md) | Retained from integrated base; no new closure claimed. |
| [L13-003](../layout/13-invoice-create-lines.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L13-004](../layout/13-invoice-create-lines.md) | Shared repair: list variants/record geometry. Open: empty/no-match page composition. |
| [L13-005](../layout/13-invoice-create-lines.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L13-006](../layout/13-invoice-create-lines.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L13-007](../layout/13-invoice-create-lines.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L13-008](../layout/13-invoice-create-lines.md) | Retained from integrated base; no new closure claimed. |
| [L14-001](../layout/14-invoice-design-remainder.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L14-002](../layout/14-invoice-design-remainder.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L14-003](../layout/14-invoice-design-remainder.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L14-004](../layout/14-invoice-design-remainder.md) | Retained from integrated base; no new closure claimed. |
| [L14-005](../layout/14-invoice-design-remainder.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L15-001](../layout/15-invoice-issue-delivery.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L15-002](../layout/15-invoice-issue-delivery.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L15-003](../layout/15-invoice-issue-delivery.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L15-004](../layout/15-invoice-issue-delivery.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L15-005](../layout/15-invoice-issue-delivery.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L16-001](../layout/16-payments-credits-refunds.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L16-002](../layout/16-payments-credits-refunds.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L16-003](../layout/16-payments-credits-refunds.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L16-004](../layout/16-payments-credits-refunds.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L16-005](../layout/16-payments-credits-refunds.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L16-006](../layout/16-payments-credits-refunds.md) | Retained from integrated base; no new closure claimed. |
| [L17-001](../layout/17-suppliers.md) | Retained from integrated base; no new closure claimed. |
| [L17-002](../layout/17-suppliers.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L17-003](../layout/17-suppliers.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L17-004](../layout/17-suppliers.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L17-005](../layout/17-suppliers.md) | Retained from integrated base; no new closure claimed. |
| [L17-006](../layout/17-suppliers.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L17-007](../layout/17-suppliers.md) | Retained from integrated base; no new closure claimed. |
| [L18-001](../layout/18-schedules-templates.md) | Shared repair: typed schedule field/group errors. Remaining per-page invalid states need family acceptance. |
| [L18-002](../layout/18-schedules-templates.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L18-003](../layout/18-schedules-templates.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L18-004](../layout/18-schedules-templates.md) | Retained from integrated base; no new closure claimed. |
| [L18-005](../layout/18-schedules-templates.md) | Retained from integrated base; no new closure claimed. |
| [L18-006](../layout/18-schedules-templates.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L18-007](../layout/18-schedules-templates.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L18-008](../layout/18-schedules-templates.md) | Retained from integrated base; no new closure claimed. |
| [L18-009](../layout/18-schedules-templates.md) | Retained from integrated base; no new closure claimed. |
| [L18-010](../layout/18-schedules-templates.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L19-001](../layout/19-reports-preferences.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L19-002](../layout/19-reports-preferences.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L19-003](../layout/19-reports-preferences.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L19-004](../layout/19-reports-preferences.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L19-005](../layout/19-reports-preferences.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L19-006](../layout/19-reports-preferences.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L19-007](../layout/19-reports-preferences.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L20-001](../layout/20-agents-scenarios.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L20-002](../layout/20-agents-scenarios.md) | Shared repair: send preview facts. Open: typed conversation-context facts. |
| [L20-003](../layout/20-agents-scenarios.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L20-004](../layout/20-agents-scenarios.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L20-005](../layout/20-agents-scenarios.md) | Open; page-specific composition, chrome, chart, file-viewer or compact-task work is outside this adapter change. |
| [L20-006](../layout/20-agents-scenarios.md) | Retained from integrated base; no new closure claimed. |
| [L20-007](../layout/20-agents-scenarios.md) | Shared repair; final per-page acceptance remains with the owning family. |
| [L20-008](../layout/20-agents-scenarios.md) | Retained from integrated base; no new closure claimed. |
