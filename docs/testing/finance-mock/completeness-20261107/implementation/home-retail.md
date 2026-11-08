# Finance home and Retail consumers

Implementation is pushed. Final ordinary-entry browser acceptance and its
actual-base/final screenshot index are still in progress; they are not claimed
as passing in this checkpoint. The coordinator owns `delivery.md`, the unified
PR, integration checks and the new source/Czech/UK accountant reviews.

## Checkout and boundary

- Only writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-1a55417b`.
- Branch: `t3/finance-home-retail-completeness`.
- Confirmed exact clean starting HEAD:
  `c5fc2af6b179c8a5b9fb133a84190bf7686bae1f`.
- Maxis / Windows, Node 24.19.0, pnpm 10.22.0. Own frozen installation and
  initialized executor; no borrowed/junctioned dependencies or build output.
  Initial load was 13%, with about 13 GiB free RAM; later checks showed
  13–14 GiB free. Heavy checks acquire `Local\NessieFinanceVerification`,
  report waits at intervals of at most 60 seconds and release in `finally`.
- Read AGENTS, UI design, Unslop, navigation/overlays/native-shell, testing,
  Finance, completeness/delivery/ownership, foundation integration and the
  original/C01/L01 reports. Historical audits and their probes are unchanged.
- RIO and ezBookkeeping were read only through Git objects at the requested
  `8ab43b823902270d9e891396360b607b0309c3e1` and
  `ec335702d633074e8963a9a7e81123c910d73992` pins. Existing stores were not
  switched, edited or run. No other checkout was created or written.
- No subdelegation, PR, merge, watch, financial API, backend, provider, OCR,
  real LLM/SMTP, identity/membership mutation or native work. ChatterBox tools
  were unavailable and no board use is claimed.

## Public interfaces and authorities

`FinanceRecords.home: HomeRecords` owns eight saved overview choices and a
separate customization draft, one typed originating recovery editor, and
isolated authored Retail scenario records. Actual admitted-team retirement
uses the existing store generation and resets these records with the rest of
Finance. Fictional Studio/Retail/read-only navigation cannot grant an
entitlement or change a UOA team, membership or hierarchy.

`selectFinanceHome(session)` reads `selectFinanceReportSnapshot(session)` for
cash, dated conversions/exclusions, categories, original-currency balances and
activity. It does not calculate another cash ledger or use raw
`records.movements` as the full dataset. Receipt statuses, invoice obligations
and reconciliation candidates come from their canonical domains. Invoice
drafts/cancelled/deleted records are excluded from collectible obligations;
credits and allocations use `settlements`. Obligations never become extra cash.
SP-224 keeps its business-domain GBP denomination, independently of a supplier's
preferred currency. Canonical `oak014` and `power-original` references remain.
The shared report snapshot retains its detached, frozen source revisions,
minor units, currencies, dated conversion provenance and `totals.complete`.
`ReportRecords` continues to own saved immutable analyses.

`HomeEditor` is a discriminated receipt/invoice reference with the originating
editor route. Switch and Offline reuse `commitReceipt`,
`discardReceiptDraft`, `reduceInvoiceEditor` and the existing business state
publisher. Offline fields edit the same typed draft; invalid Retry cannot
reach a saved outcome. Save/Discard/Keep affect only that target. The former
global `button_1747` field reset is removed. A switch without an originating
editor does not invent an unsaved OfficeLab edit.

`RetailRecords` owns scenario accounts, reporting preference/drafts and one
`ReceiptDomain`. `retailReceiptSession` / `retainRetailReceipts` adapt that
domain to the existing receipt validator/commit/discard and file inspection
interfaces; they do not mirror Studio receipts. Accounts validate a nonempty
name, supported currency and exact minor-unit opening amount, retain their
stable ID and commit once per editor. Reporting-currency changes do not
relabel existing originals or create cash. A picked original retains its actual
filename, bytes and source ID; financial details require manual review rather
than an extraction claim. Ready, ordinary list reopen and Back read the same
receipt. The shared `receiptOriginal`, AttachmentViewer and `saveDownloadBlob`
handle original access; asynchronous selections retain generation/selection
fences. There is no second file viewer or byte store.

`withRetailRoute` and `retailNavigationPath` carry `retailAccount` and
`retailReceipt` through the existing declared route state. Another selection
cannot substitute a different record on reopen; retired IDs return to the
owning list. Existing `receipt` and `reportSource` contracts remain intact.
Authored Retail booleans are derived visibility output, never commit authority.

## Homes and doorways

| Capability | Home and ordinary entry |
| --- | --- |
| Overview decisions/charts | Real shell Finance → Overview. Review count/receipt rows → current receipt; reconciliation count/resume row → its statement; customer/supplier due → Invoices/Payables; report buttons → existing report surfaces. |
| All eight overview choices | Overview → Change overview. Save commits, Cancel/Back discards, Restore default changes the draft; normal reopen reads saved choices. |
| Clients continuity | Invoices → Open customers in Clients → Oak & Co → exact retained invoice variant. No second Clients implementation. |
| Scoped switch | Originating receipt/invoice editor → existing Switch team → Save/Discard/Keep. Return to Studio and ordinary list reopening read the committed target. |
| Offline recovery | The existing authored Offline screen, with an explicitly captured editor. The local shell fixture can fail one Save before commit; no real network/provider failure is simulated as success. |
| Retail setup/accounts | Switch → Retail → existing setup; Retail menu Preferences and Accounts reopen saved currency/accounts. New account → validated Create or Cancel/Back to its origin. |
| Retail receipts | Retail menu Receipts → Add receipt → choose original → review fields/original → Ready → ordinary Receipts list. Ready creates no cash transaction. |
| Restricted original | Existing shared Finance → shared receipt → original → page two → restricted return. Missing bytes remain unavailable; no enabled download or edit is added. |

## Exact finding disposition

These are scoped implementation dispositions, not edits to the root delivery
ledger. Browser acceptance remains pending at this checkpoint.

| Prior ID | Disposition |
| --- | --- |
| C01-001; 03-001/002 | Foundation retained: canonical invoice rows already use `invoiceHome`, `invoiceTotals` and `settlements`. New unit checks prove design/remainder draft routes and credited zero debt. No replacement invoice projection was added. |
| C01-002; 01-003 | Implemented: typed origin, existing validated commit/discard, unrelated drafts preserved, invalid Save stays with the target. The base ordinary receipt leave dialog already saves before the authored switch page; that narrow foundation fix is retained, not recounted as missing. |
| C01-003; 01-003 | Implemented: Offline total/category and invoice fields consume the originating draft. Retry validates it; Keep/Back returns the same pending values. A contextless Offline route offers recovery without inventing a receipt. |
| C01-004; L01-002/004 | Implemented data behavior for all eight choices, saved versus draft selection, Save/Cancel/Back and draft Restore default. Each choice controls its actual rendered decision/chart. Shared compact Dialog finishing remains the sibling's scope. |
| C01-005; 02-001 overview part; 04-002 overview part | Implemented: committed receipt status, statement completion, credit/payment obligations and the shared cash/report snapshot drive the home. Completed tasks leave attention; all-paid customer debt is known zero. Missing-rate guidance follows exact current exclusions. |
| C01-006; L01-005/006 Retail accounts | Implemented: consumed/validated name, currency/opening balance, retained account identity, ordinary list/detail and scoped Cancel. Multiple accounts do not collapse into a boolean. |
| C01-007 | Implemented: EUR/CZK preference consumption and saved readback, draft Cancel, defaults for new records and preserved original denominations. |
| C01-008; L01-005/006 Retail receipts | Implemented: exact selected source, existing file validation, manual financial review, actual original/view/download, stable Ready/list/Back and no cash posting. Empty/invalid input cannot reach Ready. |
| C01-009; 01-008 restricted page-two part; L01-008 | Foundation retained: unavailable bytes have Previous/Return, no fake successful download, no edit doorway and restricted origin. No source/viewer module was duplicated. New unit regression passes; browser recheck is pending. |
| L01-001 | Existing copy/source cleanup retained. New controls/errors/help have all seven locales. Existing Finance copy/chrome sweep remains with its sibling. |
| L01-002 | Home uses the existing shared report/chart and stat/record primitives, with current values and explicit partial-conversion guidance. Final pixels await browser inspection. |
| L01-003 | Existing scoped menu/navigation model retained; flat authored-menu finishing remains Finance chrome ownership. |
| L01-004 | Semantic Save/Cancel/recovery boundaries implemented. No parallel Dialog framework; compact route host remains sibling-owned. |
| L01-005 | New fields/actions reuse the current renderer's FormField/Input/Select/Checkbox/FormActions; shared-control geometry remains sibling-owned. |
| L01-006 | Retail committed accounts/receipts render stable shared record rows; Clients' canonical invoice rows remain. |
| L01-007 | Existing owning menu/header icon mapping and ScreenHeader publication retained; chrome finishing remains sibling-owned. |
| L01-008 | Shared original viewer/byte behavior retained and reused for Retail; no replacement file framework. |

## Shared-file integration hunks

Preserve these alongside the six sibling tranches:

1. `finance-records.ts`: `home` type/import/initialization only.
2. `finance-transition.ts`: reject authored Retail derived-state writes; run
   `reduceHomeRecord` before report refresh; compose `retailDestination`.
3. `finance-record-presentation.ts`: final `projectHomeRecord` composition,
   retaining receipt/source/intake/report/domain projections.
4. `settings-runtime.ts`: home/Retail/recovery field dispatch/readback and Retail
   validation error. Existing settings/analysis/schedule handlers remain.
5. `mock-form-state.ts`: remove only global `button_1747` reset.
6. `receipt-record.ts`: allow explicit `team_switch` / `offline` handoff to the
   typed recovery owner; ordinary dirty leave Dialog remains unchanged.
7. `business-record.ts`: export the existing state publisher; leave supplier
   recovery there and move invoice switch behavior to the typed home owner.
8. `report-record.ts`: Overview's existing report doorways snapshot through the
   same Reports command boundary. Saved analysis authority is unchanged.
9. `FinanceMockScreen.tsx`: compose explicit Retail route IDs, use the existing
   original/view/download branch for Retail, and adapt async Retail file
   selection to its receipt domain with the same epoch/team fences.
10. `FinancePage.tsx` / `finance-surfaces.ts`: read/declare the two Retail query
    IDs and include them in the existing screen identity. No new router/host.
11. Seven `finance.json` catalogs: new `home.*` and four `validation.retail*`
    keys only; no language authority or selector changes.
12. Local-only `entry.tsx`: existing selected-team retirement hook plus explicit
    `saveFailure=once` fixture interception. It retains edits through the
    supported leave-keep command and opens the existing Offline route.
    Ordinary product sources contain no failure flag or network simulation.

The new cohesive files are `home-{model,record,projection,recovery}.ts`,
`retail-{record,projection,route}.ts`,
`finance-session-home-retail.test.ts` and
`e2e/finance-mock/implementation/home-retail.mjs`. All remain below 500 lines.
No generated inventory, historical probe, cash movement/allocation policy,
supplier identity, global language control or root delivery ledger is edited.

## Verification checkpoint and remaining work

- Focused Turbo `test:finance-session --filter=@nessie/admin`: **160 passed**,
  no failures/skips. Exported dummy `DATABASE_URL`; unit-only, no DB coverage.
- Focused model/transition/projection/chart TypeScript graph passed earlier;
  final graph replay after route additions is pending the shared mutex.
- Seven-language translations, navigation classification and its seven tests,
  and 547 desktop / 547 phone source parity passed. Final rerun after the two
  declared Retail query keys is pending.
- Focused changed-source/test ESLint passed before the last small changes;
  final replay is in progress. Full admin typecheck/build and native work are
  outside this focused checkpoint and have not run.
- Local headless Chrome uses checked-free 6677, this checkout's source aliases,
  the actual shell entry, and 1280×900 / 390×900. Server health and `@vite/client`
  are checked on every start. Browser/server close in `finally`.
- Exact-base screenshots load product modules/catalogs/Page/surface through
  `git show c5fc2af6…`; no checkout is switched or written. Initial attempts
  exposed fixture timing/doorway assumptions and are diagnostic, not acceptance.
  Completed base/final receipt counts, actual revision/tree, image hashes and
  visually inspected final states will be recorded after the queued replay.
- Evidence root, outside Git:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\home-retail`.
  Unchanged Clients/read-only pages receive flow observations, not new PR images.

Security/architecture self-review: canonical domain selectors and commands own
money and drafts. No natural-language string matching, financial network call,
identity duplication or permission mutation is introduced. User-entered names
render as React text. Original downloads use captured team context; retirement
stops pending selections/viewers through the existing fences.

Brief/no-extra-UI self-review: all eight authored choices are consumed; existing
menus, routes, Help/global assistant, WebMCP, shared forms, charts, record rows
and attachment/download contracts are reused. There is no customer catalog,
reset, mock/prototype/sample announcement, extra menu or backend-success claim.

Outstanding: finish this tranche's browser acceptance/evidence and final checks;
integrate the sibling cash/supplier/filter/compact-control/chrome scopes; rerun
integrated source and Czech/UK accountant reviews and the unified PR gates.
This tab-local frontend work establishes no live SSO, native/provider operation,
durable financial persistence or statutory/accountant readiness.
