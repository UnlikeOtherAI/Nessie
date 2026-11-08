# Finance home and Retail consumers

Home/Retail consumer implementation and focused acceptance are complete. C01-002–008
are implemented and verified; C01-001 and C01-009 retain and verify foundation
fixes. Shared L01 chrome/compact-control finishing remains open with its owners.
The coordinator owns `delivery.md`, the unified PR, integration checks and the
new source/Czech/UK accountant reviews.

## Checkout and boundary

- Only writable checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-1a55417b`.
- Branch: `t3/finance-home-retail-completeness`.
- Confirmed exact clean starting HEAD:
  `c5fc2af6b179c8a5b9fb133a84190bf7686bae1f`.
- Maxis / Windows, Node 24.19.0, pnpm 10.22.0. Own frozen installation and
  initialized executor; no borrowed/junctioned dependencies or build output.
  Initial load was 13%, with about 13 GiB free RAM; later checks showed
  13–17 GiB free. Heavy checks acquire `Local\NessieFinanceVerification`,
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
ledger. The final receipts below cover both desktop and phone acceptance.

| Prior ID | Disposition |
| --- | --- |
| C01-001; 03-001/002 | Foundation retained: canonical invoice rows already use `invoiceHome`, `invoiceTotals` and `settlements`. Unit checks prove design/remainder draft routes and credited zero debt; ordinary browser Clients readback verifies the retained design route and credit. No replacement invoice projection was added. |
| C01-002; 01-003 | Implemented: typed origin, existing validated commit/discard, unrelated drafts preserved, invalid Save stays with the target. The base ordinary receipt leave dialog already saves before the authored switch page; that narrow foundation fix is retained, not recounted as missing. |
| C01-003; 01-003 | Implemented: Offline total/category and invoice fields consume the originating draft. Retry validates it; Keep/Back returns the same pending values. A contextless Offline route offers recovery without inventing a receipt. |
| C01-004; L01-002/004 | Implemented data behavior for all eight choices, saved versus draft selection, Save/Cancel/Back and draft Restore default. Each choice controls its actual rendered decision/chart. Shared compact Dialog finishing remains the sibling's scope. |
| C01-005; 02-001 overview part; 04-002 overview part | Implemented: committed receipt status, statement completion, credit/payment obligations and the shared cash/report snapshot drive the home. Completed tasks leave attention; all-paid customer debt is known zero. Missing-rate guidance follows exact current exclusions. |
| C01-006; L01-005/006 Retail accounts | Implemented: consumed/validated name, currency/opening balance, retained account identity, ordinary list/detail and scoped Cancel. Multiple accounts do not collapse into a boolean. |
| C01-007 | Implemented: EUR/CZK preference consumption and saved readback, draft Cancel, defaults for new records and preserved original denominations. |
| C01-008; L01-005/006 Retail receipts | Implemented: exact selected source, existing file validation, manual financial review, actual original/view/download, stable Ready/list/Back and no cash posting. Empty/invalid input cannot reach Ready. |
| C01-009; 01-008 restricted page-two part; L01-008 | Foundation retained: unavailable bytes have Previous/Return, no fake successful download, no edit doorway and restricted origin. No source/viewer module was duplicated. Unit regression and the final restricted browser return pass. |
| L01-001 | Existing copy/source cleanup retained. New controls/errors/help have all seven locales. Existing Finance copy/chrome sweep remains with its sibling. |
| L01-002 | Home uses the existing shared report/chart and stat/record primitives, with current values and explicit partial-conversion guidance. Desktop/phone home and chart captures were inspected; final integrated shared presentation remains open. |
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
13. `docs/testing/focused-gates.md` and `docs/testing/finance-mock.md`: scoped
    browser-gate signpost and current record/original-byte behavior.

The new cohesive files are `home-{model,record,projection,recovery}.ts`,
`retail-{record,projection,route}.ts`,
`finance-session-home-retail.test.ts` and
`e2e/finance-mock/implementation/home-retail.mjs`. All remain below 500 lines.
No generated inventory, historical probe, cash movement/allocation policy,
supplier identity, global language control or root delivery ledger is edited.

## Final verification and evidence

Product/test revision exercised: `2cdc233eaa0d7a20bd2c2e81e9374e08246f486c`.
Exercised Git tree: `cb73fc3419cb1903d9486631a366b6450098cc2b`. Both final browser receipts record a
clean checkout. The subsequent handoff commit changes documentation only;
product, fixture, tests and catalogs remain identical to this exercised revision.
Its exact commit and final tree are returned to the coordinator separately.

Environment: Maxis / Windows, Node 24.19.0, pnpm 10.22.0, installed Google Chrome
headless, Nessie theme, 1280×900 and 390×900. Checked-free port 6677 served this
checkout's real shell entry fixture. Every server start verified HTTP 200 and
`@vite/client`. Heavy browser/compiler jobs used the named mutex and a 5 GiB
Node heap, released in `finally`. Browser/server closed; final port check found
zero listeners. No ChatterBox, native, API/worker/database or provider ran.

- Focused Turbo `test:finance-session --filter=@nessie/admin`: **161 passed**,
  no failures/skips, including **15 home/Retail cases**. Exported dummy
  `DATABASE_URL`; this gate is unit-only and establishes no DB coverage.
- Strict focused TypeScript home/Retail/model/transition/projection/chart graph,
  including the new test and both responsive inventories: passed. Full admin
  typecheck/build and native work were not run.
- Changed-source/test ESLint, seven-language translations, navigation
  classification and all seven navigation tests, and source parity for
  547 desktop + 547 phone screens: passed. Logs are in the evidence root.
- Exact-base browser run: **56 recorded states/flows** at
  `c5fc2af6b179c8a5b9fb133a84190bf7686bae1f`, tree
  `376be19f9d36955630eed42e1b157372e87124ef`.
- Final browser run: **82 recorded states/flows**, zero page errors,
  zero Finance API requests and no document overflow. Screens settle after the
  inventory loading status, fonts and layout frames before capture. The evidence
  index rejects loading-text captures. Initial diagnostic attempts are excluded.

Actual ordinary flows: real shell Finance entry; saved/reopened choices for all
eight overview options; Cancel and draft Restore default; receipt Save/switch,
invalid Save, Keep and Discard; receipt Offline invalid Retry/Keep/save; invoice
Save/switch and saved £570 readback; invoice Offline invalid Retry and corrected
£576 saved readback; Clients' £540 design draft/reopen and credited remaining
debt; Ready removing OfficeLab from home attention; completed reconciliation
reducing its count to zero; existing-payment allocations reducing customer debt
to £0.00 without new cash; exact 0.90 EUR→GBP correction removing the stale
home exclusion; Retail EUR setup, saved CZK change and Cancel; invalid and saved
Shop float/GBP/−£12.34 account through the ordinary menu; empty capture rejection;
actual PNG selection, required receipt fields, original viewer/download, Ready,
list reopen and Back; restricted missing-byte page-two return; and the existing
selected-team retirement boundary for home choices and Retail receipt/viewer.

The picker fixture is a **68-byte PNG**, not a claimed PDF, scan or extraction.
Both browser widths downloaded `shop-selected.png` and compared the exact bytes:
SHA-256 `3fd24bcfdb17a6027c5f3ed896d17a020d6ff9d9e4d06362461a9b44b6ac1b52`.
Unit checks additionally cover independent receipt/invoice drafts, exact minor
units, one commit per account/capture editor, preserved original currencies,
explicit route identities/retired IDs, derived-state rejection and the phone
invoice recovery field regression caught by browser verification.

Evidence root, outside Git:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\home-retail`.

- `before/receipt.json` and `after/receipt.json`: actual revisions/trees, clean
  status, host, viewport, captured text and request/error observations.
- `comparison.json`: **66 final images**, **52 matching base images** and
  **14 new-state images**, exact paths, sizes, SHA-256s and both download hashes.
  Matching names use `before/<state>-<width>.png` and
  `after/<state>-<width>.png`; selected long states also have `-lower-` pairs.
- Changed states: overview/default/personalized charts and completion, the eight
  choices and default draft, receipt/invoice switch and Offline, Retail setup,
  configured/preferences, account editor/list/detail, capture/review/Ready and
  original. New states are default draft, invalid Offline/invoice Offline,
  invalid Retail account/capture/review and the Retail original viewer. The
  index states why each has no prior equivalent. Clients, unchanged receipt
  renderers and restricted originals are flow observations without PR images.
- I inspected desktop/phone home and charts, choice/default controls, switch and
  Offline fields/errors, Retail setup/preferences/account records, invalid
  account/capture/review, Ready and the actual shared viewer. Phone invoice
  fields and settled initial Overview were rechecked after their fixes.

The coordinator should upload the indexed matching pairs side by side in the
unified PR; new-state Before cells use the index's explanation. Older diagnostic
PNGs that remain in these directories are not part of this index. No screenshot
is tracked in Git.

## Self-review and remaining limits

Security/architecture: canonical selectors/commands own cash, obligations,
receipt status, file bytes and drafts. No NLP intent heuristic, financial network
call, identity duplication or membership mutation was introduced. Names render
as React text. Scope, original-source identity, epoch/team retirement and shared
download context remain effective. This is tab-local state; reload starts anew.

Brief/no extra UI: all eight authored choices are consumed. Existing menus,
routes, Help/global assistant, WebMCP, forms, charts, record rows and
AttachmentViewer/download contracts are reused. There is no customer catalog,
reset, mock/prototype/sample announcement, extra menu, overlay framework or
backend-success claim. Code files remain below 500 lines; new Nessie controls,
help and errors have all seven locales.

Shared presentation remains open: compact tasks still use this base's page
host until the sibling Dialog adapter is integrated. The captured base maps
Retail detail/create chrome to Overview and the generic Offline route to
Receipts even for an invoice-owned editor; the body/header record and return
are correctly scoped. Those active-menu/icon finishing changes belong to the
Finance chrome owner (L01-003/004/007), alongside the remaining shared-control
geometry. They are not silently marked complete here. Final integrated rendered
flows and PR screenshot selection must follow those integrations.

Root still must finish all sibling scopes, integrated checks and the fresh
pinned-source/Czech/UK accountant reviews before its unified green PR. No live
SSO, native installation, provider operation, durable financial persistence or
statutory/accountant readiness is claimed.

## Pushed history

Every commit was pushed immediately. This is the complete pre-handoff history;
the final documentation-only commit/hash is reported separately. No PR, merge,
watch, subdelegation or other-checkout write occurred.

```text
e4f41c12c39414ee5e00f4b364a9572df0c082f3 Consume canonical Finance records on home and retain Retail editors
1558815763ae7f84ebc351d7e17f944cd4d54945 Retain Retail record identities in Finance navigation
8d514a102585dced505b72730ff67cfb19a66b55 Keep supplier obligation currency and recovery state canonical
53114286f189dc8e634d5d27e3f90e5050eac20c Exercise canonical home obligations and Retail retirement in the browser
facb073e1b0d6e42eed4fd2ef5641507732004d9 Show known zero customer debt and scope home cash explanations
6ee7ff12d12d8c56b3993a93c007e6c8827a7369 Respect the foundation leave guard in exact-base recovery captures
60e453501f9675d9dae6d5b2b1f6feec622749ff Limit screenshot evidence to changed home and Retail states
91fa63cbdb8d950706f6ec531a0d1e65c3231614 Read credited Clients through its retained ordinary doorway
4b46f84f99a807574f1b71e88a080074a9193d42 Assert the receipt domain's existing amount validation in recovery
68549090549115d1603a9bac70f62bf56b238eac Verify Retail reporting choices preserve original denominations
85129906e89893b02e26eacb3c29b97ddeb299f4 Keep the cash period beside its charts and separate from open obligations
3bed419bfb973b686879bcf27d3503ca904ac377 Require committed Retail setup before reopening configured tasks
80dfec315fbc676d79f1b0a0728b6a58b54783d4 Document home and Retail contracts, scoped findings and pending browser acceptance
7a6ccb900f49736087ec2813469d57ba1c8e4aff Catalog the focused home and Retail browser acceptance gate
48b01fecae32b13b2dcfb37a386e964066a99b6a Open financial record rows without matching the header Back control
f4d531fddf4a6987c3d75ad926d72a40467734d7 Follow the existing dated-rate return before inspecting home
c3188eb47408055712a24006b3fb97f329453a66 Use the shared screen header's accessible Back action in Retail
3cb2370488e862f069fe790bff1eeaac3b62605b Return Retail preference Cancel to its originating surface
788bf103f31d0108cf9eb30f20b9db99f1ad8e54 Exercise originating invoice drafts through switch and offline recovery
c1327914d56cbacd4b8fac7e7db14c6058c59d6c Reuse the existing business validation message in offline recovery
4209d556d0f598bab0f48da5ec7b42a3413f39f9 Identify receipt originals in home attention and settle screenshot navigation
ad50cd7cde9c270ed013f522392e5e8d1c63d619 Keep originating invoice fields editable in phone offline recovery
ce8e6fb2075388eb829d987c74afc5b7257b5e9b Capture settled Finance content after phone inventory loading
2cdc233eaa0d7a20bd2c2e81e9374e08246f486c Keep unchanged receipt renderers as flow observations in the evidence
```
