# Supplier page finishing — group 17

Supplier profiles and merge reviews now declare the shared fact-list contract.
Supplier creation points a rejected save at the field to repair. Supplier and
payable lists regain their explanatory/result context, the second supplier page
uses one pager, and compact payment tasks keep their current decision separate
from payment history. Financial records and reducers are unchanged.

## Checkout and ownership

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-2d954805`.
- Branch: `t3/finance-suppliers-layout-finishing`.
- Clean initial HEAD and required integrated base:
  `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Maxis, Windows, own frozen dependencies and the existing executor submodule
  pin. No borrowed dependencies, checkout creation, subdelegation, PR, merge,
  watch, API, worker, database, provider, native or identity work.
- Scope: all 23 exact group-17 IDs in `layout/assignments.json`. Historical
  `layout/17-suppliers.md` and `code-round-2/17-suppliers.md` were inputs, not
  current rendered acceptance. Root delivery and historical reports stay intact.
- Read AGENTS, README, UI design and Unslop; navigation, overlays and native
  contract; design-system, Finance/testing/focused gates; supplier, business,
  shared-control, compact-task and cash integration contracts/reports. The
  user's no-subdelegation instruction takes precedence over the UI skill's
  reviewer delegation step. ChatterBox tools were unavailable.

## Source changes and integration hunks

Only the following shared product hunks are required. Retain every unrelated
domain change when integrating; there is no generated inventory or reducer diff.

1. `supplier-projection.ts`: `facts` puts typed `presentation` on the node,
   where FinanceTable reads it; generic props no longer pretend to select facts.
2. The same module's `supplier_new` branch associates an existing rejected
   supplier save with the empty name, otherwise billing email. It introduces no
   validation rule or commit. Editing already clears the domain error.
3. Its list branch restores the document-total explanation with accurate copy
   and removes only `button_2292`, the body pager duplicated by PageFooter.
4. Its merge branch adds translated consequence guidance ahead of the owner
   facts. Alias IDs, retained profile, receipt membership and credit signs stay
   owned by the existing supplier selectors.
5. `FinanceRecordActions.tsx`: suppress the combined supplier error only for
   `supplier_new`, whose existing rejection is now described at its field.
6. `business-projection.ts`: import `financeRecordNodes` for the customer
   picker's existing filtered-result check; append the shared translated empty
   result without removing the Clients add doorway.
7. Its supplier-payment branch restores the authored document-ready badge and
   dates on bill pages. Payment history remains on bill/detail pages; compact
   payment entry/review tasks show their decision and current bill facts.
8. The same branch restores translated recording/duplicate-entry guidance and
   presents `business.settlement` amount, currency, date and account as shared
   labelled facts. No ambient selection, calculation or mirrored record is used.
9. Its Payables branch restores the authored tabs and recording explanation,
   plus an empty message for the existing due filter's zero-row result.
10. Each of seven `finance.json` locales adds only `supplierLayout` with seven
    keys. Existing imported financial prose remains English.

Owned verification files are `admin/test/finance-session-supplier-layout.test.ts`
and `admin/e2e/finance-mock/page-finishing/suppliers*`. The focused-gates signpost
names the same existing Turbo task and the new local journey. No new renderer,
table/form/dialog primitive, overlay, navigation controller or assistant exists.
All code files are below 500 lines.

## Findings and overlaps

| Layout ID | Current disposition |
| --- | --- |
| L17-001 | Already repaired at the required base: financeInventory prepares immutable authored SVG copy through financeSourceImage before domain projection. The source invoice retains its content without the wireframe announcement. No customer prose is cleaned or source inventory rewritten. |
| L17-002 | Existing shared Dialog already owns all nine compact tasks. This branch improves their field/result/payment composition. Shared Back semantics below remain a coordinator dependency; no blanket closure. |
| L17-003 | Supplier profile/merge facts fixed here. Canonical bill totals and source facts already use the correct shared metadata; payment review now uses labelled snapshot facts too. |
| L17-004 | Shared DataTable/RowList already owns supplier lists, documents, candidates and allocations. Retained stable IDs, aliases, currencies and exact targets. No new row renderer. |
| L17-005 | Removed the remaining body Previous page action. Shared PageFooter owns truthful four-record paging (three plus Harbour), with the existing address/query behavior. |
| L17-006 | Shared fields/buttons already replace the historical skin. This branch adds precise submitted supplier-field feedback, restores lost guidance and empty results, and preserves primary-last/danger ownership. |
| L17-007 | Already repaired by the integrated financePageIcon/menu metadata: supplier organisation, document and payment marks use the shared header. Dialogs reuse the ordinary dialog header. |

C17-004/006/007/009 supplier fixes and canonical receipt membership were already
integrated. This change consumes them and claims no new financial-authority
closure. C17-001/002/008/010, cash allocation policy and accountant/benchmark
review remain coordinator-owned. No source-only C finding is promoted to UI proof.

## Every assigned page

Evidence state names below expand to `before/<state>-<width>-<segment>.png` and
`after/<state>-<width>-<segment>.png` under the external evidence root. Widths
are 1280 and 390; all actual required scroll segments are indexed in results.
Only visibly changed states are captured. Every assigned route also has a
current composition/controls/image observation at both widths in `results.json`.

| Page ID | Disposition and owning home/doorway |
| --- | --- |
| customer_picker | Changed no-match result; pair `customer-no-matches`. Invoice editor → choose customer → shared Dialog; clearing the query restores Oak and Clients remains the add doorway. |
| payables | Changed tabs/guidance/empty filter; pairs `payables`, `payables-filter-empty`. Receipts → To pay; source invoice row → bill; due filter stays on its owning list. |
| supplier | Changed profile facts; pairs `supplier`, `supplier-merged`. Suppliers → OfficeLab → receipt/credit, Edit, Merge or Defaults. Alias and original-currency readback retain canonical records. |
| supplier_bill | Changed restored document context; pairs `supplier_bill`, `supplier-bill-paid`. Receipts/Payables/Studio Power → SP-224 → source, allocation detail or payment task. |
| supplier_bill_paid | Accepted alias resolves to current `supplier_bill`; actual paid state is `supplier-bill-paid`. No separate fake paid surface or duplicate capture. |
| supplier_bill_source | Already conforming: shared source facts, retained whole invoice image and payment-status return; document/source status stays separate from settlement. No product change or redundant image pair. |
| supplier_cafe | Changed profile facts; pair `supplier_cafe`. Suppliers page 2 → Harbour Cafe → its own HC-018 receipt. |
| supplier_defaults | Already conforming: durable page/tab with three shared selects, scope-specific Save, intake doorway and Back. No compact conversion or redundant capture. |
| supplier_eurotrain | Changed profile facts; pair `supplier_eurotrain`. Suppliers → Eurotrain → canonical EUR document/review status. |
| supplier_merge | Changed facts and consequence guidance; pair `supplier_merge`. OfficeLab → Merge duplicates → retained-owner selection and review. |
| supplier_merge_confirm | Changed fact/consequence review; pairs `supplier_merge_confirm`, `merge-retained-alias`. The same Dialog owns confirmation/Keep separate. Separate step Back remains the shared dependency below. |
| supplier_new | Changed rejected-submit state only; pair `supplier-invalid`. Suppliers/empty/picker New or profile Edit → shared four-field Dialog; Save/Cancel/Close retain existing ownership. Normal unchanged form gets no image pair. |
| supplier_pay | Changed focused recording task/guidance; pair `supplier_pay`. Bill → Record or link payment → existing candidate or new-entry branch. |
| supplier_pay_confirm | Changed focused candidate review/guidance; pair `supplier_pay_confirm`. Existing candidate → confirm allocation. The labelled Back action has the shared dismissal defect below. |
| supplier_pay_new | Changed focused form/guidance; pairs `supplier_pay_new`, `supplier-payment-invalid`. Bill → payment chooser → record without a bank entry; existing validation and form snapshot stay authoritative. |
| supplier_pay_new_confirm | Changed labelled reviewed snapshot; pairs `supplier_pay_new_confirm`, `supplier-payment-review`. Payment form → review → create/allocate, existing-entry alternative or Close. |
| supplier_payment | Already conforming: shared allocation/cash readback, invoice return and existing correction controls. No history/financial policy changes or redundant capture. |
| supplier_picker | Already conforming: shared compact picker, identity-bearing rows, search/no-match/Clear, Add, selected receipt return and namespaced fields. Exercised, without unchanged screenshots. |
| supplier_power | Changed profile facts; pair `supplier_power`. Suppliers → Studio Power → bill or Payables. Document totals and bill due remain distinct. |
| suppliers | Changed restored authored totals explanation; pair `suppliers`. Finance menu → Suppliers → search, stable record rows, New and shared pager. |
| suppliers_empty | Already conforming: short actual add doorway into the same Dialog; existing create destination retires the empty route after Save. No invented data or separate renderer. |
| suppliers_no_matches | Accepted alias resolves to the current list/query owner; existing search, Clear and truthful count remain shared. No second list or stale static recovery page. |
| suppliers_page_2 | Changed duplicate body paging removal; pair `suppliers_page_2`. Shared Next → Harbour row; shared Previous returns to page 1. |

## Shared compact-task dependency

At the required base, `finance-task-routes.ts` gives `supplier_pay_confirm`
`dismissId: button_2067`. Its label is Back to payment. FinanceMockScreen uses
that ID as the dismiss action, and FinanceTaskPresentation overrides the result
with the originating bill when `dismiss=true`. Thus ordinary bill → Record or
link payment → SP224B → Back to payment returns to the bill, not the chooser.
The authored header Back in later compact steps is also removed with the page
header and has no separate step control. Affected supplier sequences include
merge confirmation and new-payment review. Close/Cancel correctly leave the
whole task; they must remain distinct from a visible step Back.

Proposed shared repair: let the compact-task adapter retain an explicit step
Back separately from dismissal, using the existing navigation command and its
IDs; remove Back-to-step controls from `dismissId`. Verify Back retains the
reviewed merge/payment choice, while Cancel/Close returns to the origin without
committing. This is reported to the coordinator instead of copying per-page
renderer workarounds. No final approval of these Back flows is claimed.

## Verification and evidence

External root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/17-suppliers`.
The new local headless runner uses its own fixture on 6825 and unused API
placeholder 6824, verifies HTTP and `@vite/client`, and closes its browser/server
in finally. The wrapper checks host load/port ownership and takes
`Local\NessieFinanceVerification` with 50-second progress waits before browser
or strict-type work. Frozen installation uses this checkout only.

Base loading uses the existing proven `startBusinessServer({immutableRevision})`
loader: every Finance product TypeScript module and Finance locale is read from
the required base's immutable Git object. This covers every product hunk here;
unmodified fixture/shared/dependency source stays identical. The receipt records
base tree and source blob hashes. No old copy-only screenshot is substituted.

The runner inventories all 23 requested IDs at 1280/390, records canonical alias
destinations, captures only changed states including scroll segments, and uses
real controls in foreground dialogs. The ordinary flow enters the Finance menu,
creates/edits suppliers, rejects invalid fields, cancels/escapes, chooses each
merge owner, keeps separate/merges, validates and reviews payment data, closes
without allocating, completes the existing-payment branch, exercises Payables
empty recovery and receipt supplier search/Clear/selection.

Validation is in progress. Exact final source/tree, check outcomes, image
inspection and manifests will be recorded after clean-source acceptance.

