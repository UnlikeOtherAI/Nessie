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

## Verification record

At this implementation checkpoint, the focused unit-only Turbo gate passed
146 tests, zero failures/skips, with an explicitly dummy `DATABASE_URL`; no
DB coverage is claimed. All seven translation catalogs, source parity
(547 desktop/547 phone screens) and navigation gates passed. Final focused
lint/type/browser receipts and screenshot inspection are recorded below after
execution. Heavy type/browser work acquires `Local\NessieFinanceVerification`
in bounded 60-second attempts and releases it in `finally`.

## Remaining verification and limits

The final report will name exact product revision/tree, desktop/phone flows,
matching base/final captures and any discovered limitations. An initial headless run passed 34 base and 42 implementation receipts at
1280/390 pixels with zero page errors or Finance API requests. Inspection found
stale analysis headings and an all-missing-rate zero display; those are corrected,
and expanded final captures are pending below. Unified PR/checks, shared layout,
home/agent/export consumers and jurisdiction-specific accountant readiness
remain outside this tranche. No live SSO/native/provider readiness is claimed.
