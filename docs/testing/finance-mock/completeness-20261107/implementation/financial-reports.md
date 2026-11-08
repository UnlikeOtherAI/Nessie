# Finance report and analysis implementation

This tranche replaces fixed report amounts with a typed immutable projection of
the canonical browser-local cash ledger. It owns C19-003/004/005/006/007,
C10-009 and original 04-003; other domains and the final accountant/comparison
reviews remain with the coordinator.

## Source and scope

- Prepared worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-cc1f1a78`.
- Branch: `t3/finance-report-analysis`.
- Confirmed clean base and HEAD: `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Host: Maxis, Windows, Node 24.19.0, pnpm 10.22.0; own frozen installation,
  initialized executor submodule. No shared dependency directories, native
  build, database, provider, financial API or identity store is used.
- Read the project/UI/Unslop/navigation/overlay/native-shell/testing standards,
  completeness brief and delivery ledger, integrated domain contracts and
  relevant original, C19/C10 and L19 findings. Historical audits are unchanged.
- Before/final screenshots and machine-readable receipts belong outside Git:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\financial-reports`.

## Implemented contracts

`selectFinanceReportSnapshot(session, query?)` in `report-model.ts` is the public
read interface for later home, export and agent consumers. It returns a detached,
recursively frozen version-1 `FinanceReportSnapshot` with:

- Validated inclusive date range, reporting currency/timezone/year start and
  optional account IDs, categories, exact tags, original currencies and kinds.
- Stable source movement IDs and revisions, original string amounts/currencies,
  signed minor units, committed category allocations, exact dated conversion
  provenance and explicit exclusions.
- Income, net spending and difference in reporting-currency minor units with
  an explicit `totals.complete` flag,
  category totals with source IDs, and daily cash-movement counts.
- Original-currency balances at the end date, opening amounts/dates and the
  contributing cash identities/amounts. Archived accounts retain history.
- Financial-year boundaries containing the selected end date.

The only cash authority is `financeMovements`: immutable seeds plus committed
keyed overrides/additions. Receipts and invoice obligations do not contribute
additional cash. Positive supplier refunds reduce spending; outgoing customer
refunds reduce income. Transfers/adjustments are excluded from income/spending,
retained in counts/balances, and transfer fees remain spending. A split contributes
its category shares once; conversion rounds half minor units away from zero symmetrically and keeps its
rounding remainder on the last share.

`applicableReportRate` requires the exact pair and transaction date, a finite
positive decimal and a source. No implicit rate, nearest date, inverse or cross
rate is supplied. Invalid amounts/dates/splits and missing rates are retained as
exclusions. Original currencies are never added together. Date-only movements
retain their calendar day in the selected reporting timezone: this is cash by
transaction date, not invoice accrual, statutory profit, VAT or tax due.

`ReportRecords` owns retained report snapshots, a selected source category/return
surface, analysis definitions, previews and saved immutable results. The authored Travel analysis is initialized as a saved immutable cash snapshot.
Report entry commits the picker scope; retry/source return retains it. Committed cash/account/rate changes replace the active report snapshot using
that same scope, including edits made through a source row. Drafts and Cancel
leave it unchanged. Rate correction uses that same refresh boundary. Saved analyses keep their historical
snapshot until explicitly edited and previewed again.

`buildFinanceAnalysis`, `selectFinanceAnalysis`, `analysisFieldChange` and
`analysisFieldValues` consume all eleven authored inputs. Name/date/enum validation
precedes preview. Save upserts one stable identity; Cancel/Back discards unsaved
editor/preview values. Grouping uses Month/Category/Supplier and Account/Tag/None;
a multi-tag combination is one series so money is not duplicated per tag.
Original-currency charts render separate currency panels. Converted charts use
exact dated rates. Pie charts show positive values and retain zero/negative
values in their exact-value table, with translated guidance.

## Shared integration edits

Preserve these small composition changes when integrating other branches:

1. `finance-records.ts`: typed `reports: ReportRecords` and `initialReportRecords()`.
2. `settings-runtime.ts`: analysis draft dispatch/readback and validation error.
3. `finance-transition.ts`: report reducer runs after existing settings/rate
   reducers, so a report snapshots the just-validated scope and committed rate.
4. `MockNodes.tsx`: existing image-node path renders a typed `reportChart` through
   `FinanceReportChart`; ordinary source images keep their prior path.
5. All seven Finance catalogs: `reports.*` controls/help and
   `validation.analysisInvalid`.
6. `FinancePage.tsx`, `FinanceMockScreen.tsx`, `finance-surfaces.ts`: declared
   `reportSource` query identity uses the shared route/Back ledger. Source
   selection follows its address; ordinary menu links clear that view. Opening
   report sources clears the previous Transactions search instead of silently
   narrowing the report. Paging and search retain the source query identity.
7. Two old report assertions in `finance-session.test.ts` and
   `finance-session-settings.test.ts` now inspect canonical totals/chart data
   instead of the superseded baked SVG and incomplete seed-only total.

No generated authored inventory, route registry, overlay, Help, assistant,
receipt authority, ledger reducer or business reducer was replaced. No root-owned
`delivery.md`, audit probe or other checkout was written.

## Finding disposition

The final verification receipts below determine closure within this tranche.
The coordinator still owns the shared delivery ledger and unified acceptance.

| Prior ID | Implemented behavior and evidence boundary |
| --- | --- |
| C19-003 | The entered inclusive dates/currency reach report totals, charts and source rows; retry retains the committed query. Browser October/November/EUR selections and unit invalid-period/retry checks. |
| C19-004 | Seed cash plus committed additions/overrides drive amounts, categories, balances and activity. Browser create/split/delete/import/edit/payment/refund effects and unit count/balance/transfer/adjustment checks. |
| C19-005; original 04-003 | Category source rows retain category and report scope, show the committed split share, and exclude unrelated records. Browser Office supplies/split readback and unit unrelated-import, date/currency/category checks. |
| C19-006 | All eleven inputs feed validated preview, immutable Save, normal list/detail/source reopen, Edit and Cancel/Back. Bar/Line/Pie use the shared responsive chart pattern; exact values remain in tables. |
| C19-007 | Committed currency/timezone/year start supply defaults and the supported transaction-date/fiscal-year basis. Browser CZK/Prague/April readback; unit preference/draft isolation and fiscal boundaries. |
| C10-009 | The source transaction uses the exact saved dated pair and provenance used by the report; original EUR cash remains. Browser 0.90 correction and source explanation; unit missing/wrong-date/non-finite rates. |
| C19-009/010; original 04-002 | Settings foundation ownership is preserved. This tranche replaces its seed-only report consumer with canonical chart/totals/detail readback and explicit incomplete conversions. No duplicate settings or rate authority is added. |

Open outside this tranche: all other C01–C20 findings; shared L19 layout work
beyond the report/chart changes here; Finance home/agent/export consumers;
the final source comparisons and Czech/UK accountant-readiness review. No
unrelated finding is implicitly closed.

## Final verification

Product revision exercised: `effa6a145a8a743a7966eb71100c4d6385ee0de9`.
Product Git tree: `c39adeee73b1827fcfdc4636480d2b63859992ca`.
The only working change during that replay was this report. Product files,
fixtures and tests matched the committed revision. The final handoff commit
updates documentation only and is reported to the coordinator separately.

Host: Maxis / Windows, Node 24.19.0, pnpm 10.22.0, installed Google Chrome
headless, theme Nessie, 1280×900 and 390×900. Host checks showed 11–18 GiB free
RAM and 28–59% CPU load during this task. Heavy type/browser jobs used the
named mutex and a 5 GiB Node heap; no concurrent owned heavy job ran. The
suggested port 6665 was blocked by browser/Fetch policy. Checked-free port 6675
served this worktree's source fixture; Vite health and `@vite/client` were
verified. Its server/browser closed in `finally`; no owned listener remains.
No ChatterBox tools were available or used.

- Focused Turbo `test:finance-session --filter=@nessie/admin`: **146 passed**,
  no failures/skips, including 15 report/analysis cases. An exported dummy
  `DATABASE_URL` was used; this gate is unit-only and proves no DB coverage.
  Log: `unit-final.log` in the evidence root.
- Strict focused TypeScript model/transition/projection/analysis/chart graph,
  including `finance-session-reports.test.ts`: passed. Full admin build and
  full admin typecheck were not run.
- Changed-source/test ESLint, `lint:translations` in all seven locales,
  `lint:finance-mock-source` (547 desktop + 547 phone screens),
  `lint:navigation-surfaces` and its seven tests: passed.
- Headless ordinary-entry browser replay: **48 actual-base receipts** and
  **52 final receipts**, across both widths, zero page errors, zero Finance API
  requests and no document overflow. The base fixture loads the exact base
  Finance modules, FinancePage, surface descriptor and catalogs through
  `git show`; it never checks out or writes another tree.

Observed through ordinary menu/forms: October and November income/spending;
selected-period sources; Office supplies sources excluding unrelated cash;
all eleven analysis fields, Line preview, Save/reopen, source readback, Cancel
and invalid-date recovery; a Pie preview with labelled positive segments and
negative values retained in the table; new cash, committed split shares and
keep/delete recovery; end-date balances and daily activity; exact 0.90 dated
conversion and source explanation; six corrected imported movements; imported
amount/category edits; a £50 supplier payment; a £125 customer refund; source
paging/search/detail Back; EUR reporting; committed CZK/Prague/April preferences;
and selected-team retirement of saved analysis/rates. Unit cases additionally
cover missing/wrong-date/non-finite rates, NaN/invalid dates/splits, original
currency separation, transfer/fee/adjustment effects, archived account history,
snapshot preservation and idempotent Save.

Concrete readbacks: imported spending became £1,509.10; correcting £64 to £74
made it £1,519.10; the supplier payment made it £1,569.10. The customer refund
reduced income to £825.00, with difference −£744.10. Missing CZK rates produce
an explicit incomplete notice and unavailable headline amounts, while retaining
every excluded original. The original −€29 movement reads the exact 0.90 rate
and −£26.10 conversion. No invoice obligation is added as another cash entry.

## Screenshot and receipt handoff

Evidence root:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\financial-reports`.

- `before/receipt.json`: base revision
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`, tree
  `df3ae2b01e7d52cd4e78931ad8cc291e26bfbbb1`.
- `after/receipt.json`: final product revision/tree above; full rendered text,
  viewport, runtime-error and request observations per state.
- `comparison.json`: **60 final screenshots**, with exact paths and SHA-256s:
  58 matching base captures plus two newly validated error-state images. The
  latter have no prior validation state: the base accepted the reversed dates.
- Matching names use `before/<state>-1280.png` and
  `after/<state>-1280.png`, and the same pair at 390. Representative states:
  `october-income`, `november-income`, `income-sources`, `categories`,
  `category-sources`, `analysis-editor`, `analysis-preview`, `analysis-sources`,
  `analysis-saved`, `analysis-pie`, `created-cash-report`,
  `split-category-report`, `split-category-sources`, `deleted-cash-report`,
  `balances`, `activity`, `rate-corrected-income`, `rate-corrected-source`,
  `imported-cash-report`, `edited-import-report`, `supplier-payment-report`,
  `customer-refund-report`, `eur-report` and `saved-preferences-report`.
  Selected long states also have matching `-lower-` segments. New validation
  images are `after/analysis-invalid-{1280,390}.png`.

I inspected representative actual desktop/phone images, including chart labels
and legend, current analysis titles, category split shares, invalid fields,
original-currency balances/activity, dated rate provenance, all-missing-rate
headlines and the final refund result. Earlier failure images remain diagnostic
and are not indexed as final evidence. No screenshots are tracked in Git.
The coordinator should upload the indexed before/after pairs into the unified
PR's side-by-side screenshot table.

## Self-review and limits

Security/architecture: reports read the canonical cash selector and exact saved
rate authority. Immutable results are detached from editor drafts; Save upserts
one analysis identity and Cancel leaves saved results intact. React renders
names/labels as text; no raw financial HTML, new network operation, file-byte
store, backend, provider, OCR or identity authority was added. Selected-team
retirement uses the existing store/fences. This is tab-local state and reload
starts the local data anew.

Brief/no extra UI: all authored inventory and routes remain. This change reuses
the existing renderer, table/record groups, form/Notice primitives, Recharts
pattern, route/Back ledger and shared Help/assistant. It adds no menu, catalog,
reset, sample announcement, second Help or overlay. Code files remain under
500 lines. All new Nessie controls/errors/help have seven locales.

Scoped findings in the disposition table are implemented and focused-verified.
Other domains, the unified PR and required CI, final benchmark/accountant review,
and later home/export/agent consumers remain with the coordinator. No live SSO,
native installation, provider operation or statutory/accountant readiness is
claimed. The fixture's finite import data is inherited from the ledger domain;
this report does not claim a general financial file parser.

## Pushed implementation history

Every commit was pushed immediately. The final documentation-only handoff commit
follows this product/test history; no PR, merge, watch, checkout creation,
subdelegation or other-worktree write was performed.

```text
ae384156de1e8110ee20ab7616f0a67f616da0cc Compute Finance reports and retained analyses from canonical cash
0ef8243dc573eb44155188002b43839cf0bd5ce6 Translate report exclusions and retired-source explanations
2aebf9a29b5357c049acd2326d978528337b1409 Retain report source identities through navigation and saved analysis history
87bb3d2b016fe40cee548a3b2e6e1fdf11ae8453 Preserve exact report conversion rounding and source explanations
ee9707a66a641d094e3744c56a02dfd9e6e64145 Wait for the ordinary phone Finance entry before report journeys
772b49e67c19a8b1acd122427a070631a8866f9b Show report conversion gaps and selected analysis identity
c383e1a15e5ab5c84e950fa0eff695163aa5d44c Refresh retained report scope after committed cash changes
883501d88b1bf0b99a1073f2f835f8651c1243f5 Open report sources without an unrelated transaction search
4a8397cf79408e502d6c55578605e6eb88e2ebb2 Cover report source Back and signed pie-chart readback
effa6a145a8a743a7966eb71100c4d6385ee0de9 Label report pie segments with their source groups
```
