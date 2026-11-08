# Home/access/Retail page finishing

Overview now uses the existing metric group. Saved Retail accounts and ready
receipts present named facts through the existing `FinanceTable` → `KeyValueList`
adapter. Configured empty account/receipt lists explain the next step. Rejected
Retail account fields use the existing domain validation result and shared field
errors. No financial record, calculation, reducer, source inventory or authority
changes in this tranche.

## Source and integration

- Owned checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-081d95aa` on Maxis.
- Branch: `t3/finance-home-access-finishing`.
- Required original base: `ff358d2662a1e8be94da4d62e81eef4cea519e35`, confirmed as
  initial HEAD in a clean checkout.
- Shared prerequisite: `5caeac0752e52820b3e958f5cec82bd36dad5ecc`, fast-forwarded
  and pushed before family commits. It owns nested-task cancellation; no family
  cancellation workaround was added.
- Before evidence loads every Finance TS/TSX module and Finance locale from the
  required base with the existing immutable Git-object server. The only changed
  product sources are covered by that loader. Source JSON, shared components,
  CSS, shell, navigation and fixture inputs are unchanged by this family.
- Required-base tree: `1dc60cc86004efeabc4b0eaa4afaacc286ef132c`. Its clean
  immutable-source run captured all six changed states at both widths, with 17
  total scroll segments, no runtime errors and no API requests. Every image was
  inspected individually. Root's later combined browser acceptance is recorded
  in the [integration checkpoint](../implementation/integration-page-finishing-01-08.md).

## Exact shared hunks

1. `home-projection.ts`: change only `home-decisions` from the generic page grid
   to the existing all-stat row consumed by `.finance-metrics`.
2. `retail-projection.ts`: import the existing `ledgerMinor` validator; associate
   rejected name/opening fields with shared inline errors; add a family-local
   facts-node constructor feeding the existing facts renderer; add configured
   empty list messages; replace the saved account and ready receipt sentence
   with named facts; Ready facts read committed values even if a stale draft is
   retained. Record selection, byte handling, reducers, IDs and queries
   retain their existing owners.
3. Seven `finance.json` home groups: add only `accountName`, `accountCurrency`,
   `openingBalance`, `noAccounts`, `noReceipts`.
4. `docs/testing/focused-gates.md`: add only the three-mode local family runner
   and this report link beside the existing home/Retail gate.

New files are this report, `finance-session-home-access-finishing.test.ts`, and
`admin/e2e/finance-mock/page-finishing/01-{home-access.mjs,verify.ps1}`. Root owns
the final PR; this branch creates no PR, merge or watch. Integrate the family
commits after the shared prerequisite, preserving other family projections.

## Homes and doorways

Overview owns the four decision metrics and is reached from the ordinary Finance
menu. Each metric retains its review/reconciliation/invoice/payable doorway.
Change overview opens the existing Dialog. Retail is reached through Switch team
→ Continue to Retail → Start Retail setup; its scoped menu owns Accounts,
Receipts and Preferences. Add account and Add receipt retain the shared Dialog;
saved rows open their exact route-carried Retail record. Receipt review remains
a page, with the shared original viewer and download controls.

## Historical findings

The historical `layout/01-home-access.md` and `code-round-2/01-home-access.md`
were inspected with the current owning projections. Their old OPEN labels are
inputs rather than acceptance of this revision.

| Finding | Current disposition |
| --- | --- |
| L01-001 | Already handled by immutable authored-copy preparation, source asset adaptation and current source/download projection. No new prose cleanup runs over customer records. |
| L01-002 | Family repair: Overview now enters the existing responsive metric group; canonical report charts and snapshot consumers remain intact. Rendered acceptance pending. |
| L01-003 | Already handled by `FinanceMenu`, its shared icon model and authored scenario maps. No new menu. |
| L01-004 | Seven existing shared Dialog tasks retained: overview choices, Retail account/setup/capture, shared team, Retail switch and three-way unsaved switch. Prerequisite owns nested dismissal. |
| L01-005 | Shared controls already landed. Family repair adds inline Retail account rejection messages without another validator or control. |
| L01-006 | Existing shared rows retained. Family repair explains configured empty lists and gives saved Retail facts named value lanes. |
| L01-007 | Current explicit icon descriptors and customer/CFO IdentityTile renderers retained. No header/native work. |
| L01-008 | Existing source projection and shared View original overlay inspected. Current rendered toolbar/feedback disposition pending; any general source-viewer repair belongs at that shared seam. |

Historical C01-001–009 belong to the integrated foundations. This change retains
the committed home choices, report snapshot, invoice joins, scoped recovery,
Retail validation and original bytes. The new unit cases pin explicit account
identity and unchanged canonical cash/report state, selective rejection errors,
configured empty states and all four metric destinations.

## Every assigned page

All 43 source compositions were inspected. Only confirmed remaining issues get
product edits. Current rendered inspection and changed-state evidence are still
pending; the reasons below describe source composition, not claimed screenshots.

| Page ID | Source disposition and reason |
| --- | --- |
| `access_lost` | Retain: shared danger Notice, short explanation and available-team recovery action. |
| `clients` | Retain: shared customer row and canonical invoice doorways; imported introduction already adapted. |
| `clients_customer` | Retain: shared invoice rows with canonical variant/obligation amounts and customer identity. |
| `clients_finance_off` | Retain: concise restricted explanation, Clients icon, no Finance actions. |
| `finance_menu` | Retain: same flat icon menu and nine destinations as the ordinary sidebar. |
| `finance_off` | Retain: shared Notice and Clients return, no financial controls added. |
| `offline` | Retain: current editor recovery fields, shared inline/form errors, Retry and Keep editing. |
| `overview` | Changed: existing responsive metric group replaces generic one-column phone grid. |
| `overview_customise` | Retain: eight committed/draft choices in shared Dialog with distinct Save, Cancel and Restore default. |
| `overview_empty` | Retain: short first-use explanation and authored receipt/account/preferences doorways. |
| `permission_readonly` | Retain: status, readable receipt facts, read-only explanation, original and CFO explanation. |
| `permitted_teams` | Retain: full-page access recovery and only the available Retail doorway. |
| `readonly_agent` | Retain: CFO identity, receipt explanation and single return, separate from shared assistant. |
| `readonly_finance` | Retain: exact shared-access explanation and receipt doorway. |
| `readonly_menu` | Retain: shared flat scoped menu, Current access and Shared receipts only. |
| `readonly_receipts` | Retain: shared single receipt row with amount/status and disclosure. |
| `readonly_source` | Retain pending rendered review: current byte/source identity, page controls and shared original viewer. |
| `readonly_source_2` | Retain: explicit unavailable original, previous page and one details return; no fabricated download. |
| `readonly_source_2_download` | Retain: current source projection reports missing bytes and preserves page/details return. |
| `readonly_source_download` | Retain: current source projection with actual available SVG original and shared viewer/download. |
| `readonly_teams` | Retain: bounded current-access Dialog; no invented team membership controls. |
| `retail_account` | Changed: saved account name, currency and opening balance become labelled facts. |
| `retail_account_new` | Changed: existing aggregate rejection also points to the invalid name/opening field. |
| `retail_accounts` | Changed configured empty state; existing saved rows and Add account retained. |
| `retail_capture` | Retain: single original picker in shared Dialog, real local bytes and missing-file rejection. |
| `retail_clients` | Retain: short team-specific empty explanation and Retail return. |
| `retail_configured` | Retain: saved reporting currency, existing account doorway and two next actions. |
| `retail_empty` | Retain: first-use setup guidance, then committed configured projection. |
| `retail_invoices` | Retain: scoped unconfigured/configured empty branches; no Studio records. |
| `retail_menu` | Retain: eight existing scoped icon destinations through the shared menu. |
| `retail_preferences` | Retain: committed reporting currency and small edit task. |
| `retail_receipt_ready` | Changed: saved supplier/date/category/currency/total become labelled facts; bytes/no-cash guidance retained. |
| `retail_receipt_review` | Retain: substantial page editor, shared fields/inline validation, original controls and distinct discard/commit. |
| `retail_receipts` | Changed configured empty state; exact saved record rows and Add receipt retained. |
| `retail_reports` | Retain: scoped empty/configured explanation without a copied Studio report. |
| `retail_schedules` | Retain: scoped empty/configured explanation without invented schedules. |
| `retail_setup` | Retain: short currency Dialog with explicit Save and Cancel; existing currency origin. |
| `retail_suppliers` | Retain: scoped empty/configured explanation without copied suppliers. |
| `retail_switch` | Retain: short available-team Dialog and adapted ordinary copy. |
| `retail_transactions` | Retain: scoped empty/configured explanation without Studio cash rows. |
| `rollout_review` | Retain: readable named requirement facts; reviewer banner/preview shortcuts already removed. |
| `team_other` | Retain: short empty/recovery explanation, Return to Studio and Start Retail setup. |
| `team_switch` | Retain: exact current editor identity and three distinct choices inside the existing Dialog. |

## Verification and evidence

Evidence root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/01-home-access`.
The runner preserves exact source hashes, base/final trees, ordinary control
flows, errors/requests, screenshot segment hashes and per-page text inspection in
`before/manifest.json` and `after/manifest.json`. Captures use Nessie light theme,
1280×900 and 390×900. Only six visibly changed states are captured, including
invalid account fields; unchanged pages are inspected without screenshot churn.

Reproduce under the named mutex with `01-verify.ps1 -Mode before`, `after` or
`checks`. No API, worker, database, native build or production bundle starts.
The dummy DATABASE_URL deliberately has no database coverage.

The frozen, filtered dependency install completed in this checkout with scripts
disabled; no dependencies or dist were borrowed from another tree. The initial
integrity-scan attempt was stopped and repeated against the same frozen lockfile
with store integrity rechecking disabled. The resumed offline install completed.

- Focused Turbo `test:finance-session`: **259 passed, 0 failed, 0 skipped**,
  with exported dummy DATABASE_URL and explicitly no database coverage.
- Strict scoped TypeScript over the new test and its real projection dependency
  graph: passed on Maxis under `Local\NessieFinanceVerification`.
- Scoped ESLint over both changed projections and the new unit file: passed.
- Seven-locale translation lint: passed. All five new keys also checked in all
  seven home catalogs.
- Navigation surface gate and all seven associated tests: passed after install.
- Source parity: 547 desktop and 547 phone screens, all routes resolved.
- `git diff --check` and browser runner syntax: passed.

The initial navigation attempt failed on `balanced-match` while installation was
still in progress. The first scoped lint attempt found one 130-character test
line; the line was wrapped and the scoped gate then passed. Neither failed
attempt is counted as acceptance.

Root completed the recovered combined replay: 86 route inspections, 22 changed
states and 18 ordinary flow receipts at 1280/390, including shared Help/WebMCP.
The exact revision, visual inspection and limits are in the
[integration checkpoint](../implementation/integration-page-finishing-01-08.md).
