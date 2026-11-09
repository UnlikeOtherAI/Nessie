# Receipt review page finishing — group 02

Receipt review keeps the existing record projections, large editors and compact
tasks. This tranche aligns the original-document comparison, puts first-receipt
actions with their prompt, moves the two queue review controls into their receipt
rows, and separates destructive editor actions. Verification is in progress;
the entries below do not yet claim final browser acceptance.

## Ownership and source

- Checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-412de4ad`.
- Branch: `t3/finance-receipt-review-finishing`.
- Required starting revision: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
  The checkout was clean and exactly at that revision before this work.
- The coordinator's prerequisite `5caeac0752e52820b3e958f5cec82bd36dad5ecc`
  is integrated in pushed merge `5c3337a12d09647a5388a0856b91c4a8e5e7c26d`.
  Nested cancellation remains owned by FinanceTaskPresentation.
- Host: Maxis. No API, worker, database, native build, provider or model job.
  No subdelegation or ChatterBox registration; those tools were not available.
- Read AGENTS/README, UI-design/Unslop, navigation/overlays/native-shell,
  Finance/testing/focused gates, original L02 and code-round-2 C02 reports,
  receipt/filter/shared-control/compact-task implementation and integration reports.
- Compared with CommsContactsPage's DataTable/PageFooter, shared EmptyState,
  FormActions, FormField/FormControls, Section and KeyValueList. Imported customer
  prose is never passed through authored-template cleanup by this change.

## Implementation and integration hunks

The new cohesive `receipt-review-presentation.ts` operates at the existing
receipt projection seam. It does not introduce a renderer, store or calculation.
Queue controls retain `button_4170` and `button_4171`, their labels, visibility and
callbacks, with explicit `receipt=office` / `receipt=eurotrain` navigation identity.
Resolved/removed records have no detached review command. Existing row disclosure,
selection and queue-agent controls remain available.

Shared files edited, exhaustively:

1. `receipt-projection.ts`: import `presentReceiptReview`; return its composition
   from the existing final receipt projection. No reducer or record value changed.
2. `mock-types.ts`: add opt-in `comparison` and `empty` presentation kinds.
3. `MockNodes.tsx`: import shared EmptyState; align only an explicitly marked
   comparison grid at its start; use EmptyState's action slot only for an
   explicitly marked empty node. Every other rendering branch is unchanged.
4. `docs/testing/focused-gates.md`: one receipt-family verification signpost.

Reviewed-receipt edit and its linked alias use the existing danger action slot.
The authored unsaved-edits dialog uses danger for Discard. No new confirmation,
overlay owner, navigation renderer, assistant, copy or translation key is added.
The line-item, duplicate, intake and cash reducers, canonical movement/account and
report snapshots, category guards, local file bytes and team/epoch fences remain
their existing owners.

## Every assigned page

The family home is Finance → Receipts. Detail rows and tabs are its ordinary
doorways; compact tasks keep the originating page inert behind the shared Dialog.
`manifest.json` records actual resolved addresses, controls, text and geometry at
both 1280 × 900 and 390 × 900. Only visibly changed pages/states are captured.

| Assigned page | Disposition and reason | Home / doorway |
| --- | --- | --- |
| `bulk_category` | Existing bounded category Dialog; shared category Select/errors and fixed footer already conform. | Receipts → select records → Change category. |
| `bulk_result` | Existing partial-result Dialog and saved result snapshot; retains unchanged-record recovery and return action. | Apply category. |
| `ready_queue` | Existing shared receipt table, status-filtered records and one queue agent action; no artificial pager. | Receipts → Ready. |
| `receipt_bulk` | Existing selection Dialog with stable record checkboxes, clear and category/agent actions. | Receipts → Select receipts. |
| `receipt_delete` | Existing compact Dialog; destructive confirmation styling and Keep/Close already conform. | Reviewed receipt → Edit → Delete receipt. |
| `receipt_deleted` | Existing compact outcome with distinct return action and retained cash movement. | Confirm Delete receipt. |
| `receipt_edit_ready` | **Changed:** Delete uses danger and the existing separate FormActions slot. Ten-field editor stays a page. Same correction applies to its linked alias. | Ready receipt → Edit receipt. |
| `receipt_empty` | **Changed:** shared EmptyState contains both original first-step actions beside their prompt. | Empty overview → Receipts; retained empty address. |
| `receipt_filtered` | Shared table, applied filter summary, change/clear controls and existing PageFooter already conform. | Filters → Apply filters. |
| `receipt_filters` | Existing bounded Dialog, associated field errors and fixed footer already conform. | Receipts → Filters. |
| `receipt_invalid` | Retained amount-recovery address uses shared fields/errors and both correction/source doorways. Ordinary invalid submission remains inline in the editor. | Authored recovery address; invalid review submission. |
| `receipt_manual` | Existing substantial creation page, shared fields, unknown/zero guidance and composed commit actions already conform. | Receipts → Add receipt manually. |
| `receipt_ready` | Existing short Harbour detail with shared linked-transaction row and separate original/history actions already conforms. | Ready queue → Harbour Cafe. |
| `receipt_ready_linked` | Shared named facts, stable linked movement, original/edit/history/Xero and all-receipts actions already conform. | Review → Mark ready with linked evidence. |
| `receipt_ready_unlinked` | Same fact surface plus explicit existing/create transaction decision already conforms; Ready creates no cash movement. | Manual receipt → Save → Review → Mark ready. |
| `receipt_review` | **Changed:** source comparison keeps natural height beside the form. Existing source bytes, supplier actions, tabs, amount errors and Save/Ready remain distinct. | Receipts row or queue Review OfficeLab. |
| `receipt_saved` | Existing compact saved-state result with continuation and return actions already conforms; saved values remain separate from drafts. | Editor → Save changes / Save for review. |
| `receipts` | Shared table, selection, search/filter controls and PageFooter already conform. | Finance menu → Receipts. |
| `receipts_page_2` | Same shared paged collection, retained legacy address and symmetric end controls already conform. | Receipts → Next page. |
| `review_queue` | **Changed:** both original review controls live in the matching stable receipt rows; one queue-agent action remains below. | Receipts → Needs review. |
| `unsaved_receipt` | **Changed:** authored Discard has danger styling. Existing three-way Dialog and typed dirty-exit guard retain separate save/discard/keep actions. | Review → Leave without saving; retained task address. |

## Historical finding disposition

These are current-source dispositions, subject to the browser receipts below.
The old reports' screenshot/source gaps are not treated as final evidence.

| Finding | Disposition / overlap |
| --- | --- |
| L02-001 | Shared semantic controls already landed; this tranche finishes editor Delete and authored Discard tones. |
| L02-002 | Already repaired by shared PageFooter/PaginationFooter and real collection paging; no replacement pager added. |
| L02-003 | Already repaired by shared compact task routes. Coordinator prerequisite owns nested cancellation; large editors remain pages. |
| L02-004 | Already repaired by immutable authored-image cleanup in financeInventory/source assets. No customer/source-byte cleanup added. |
| L02-005 | Already repaired by shared fields and canonical local validation; invalid amount recovery is included in this journey. |
| L02-006 | Shared DataTable/RowList already landed; this tranche finishes review controls within their owning rows. |
| L02-007 | Already repaired by explicit table_2413/table_2414 facts and KeyValueList. |
| L02-008 | Shared FormActions already landed; this tranche finishes danger separation and queue row composition. |
| L02-009 | Already repaired by financePageIcon's authored receipt icon mapping. |
| L02-010 | Repaired here with the shared EmptyState action slot. |
| L02-011 | Repaired here with explicit comparison start alignment. |

C02-001–009 are historical financial behavior findings addressed by the integrated
receipt, collection, intake and cash foundations. They are not reopened or claimed
closed by a presentation-only source inspection. This tranche adds a focused
regression proving queue actions keep their exact receipt query identity after
another receipt was selected and do not mutate receipt records.

## Verification and external evidence

Evidence root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/02-receipt-review`.

- `02-receipt-review.ps1 -Mode before|after|type` acquires
  `Local\NessieFinanceVerification` in 50-second waits, reports wait/load, checks
  ports 6802/6803 and releases the mutex in finally. Its browser runner owns and
  closes only its own Vite server and headless Chrome. Health requires HTTP and
  `@vite/client`; dependencies are this checkout's frozen installation with source
  aliases, not another worktree's node_modules/dist.
- Before mode loads **all admin/src TS/TSX/JSON/CSS from the exact required base**
  with `git show`, including shared components and all inventories/catalogs. The
  manifest records every loaded source SHA-256. This is complete immutable source
  loading, not old captures or copy-only overrides.
- Changed-page pairs use `before/<state>-<width>-<segment>.png` and
  `after/<state>-<width>-<segment>.png`, with identical Nessie theme, 900-pixel
  viewport height, state and scroll recipe. Each manifest records all necessary
  scroll segments and the actual source revision/tree.
- Planned pairs: receipt_empty, receipt_edit_ready, receipt_review, review_queue,
  unsaved_receipt and receipt_review-invalid, each at 1280/390. No unchanged page
  gets a screenshot merely because the journey visits it.
- Focused Turbo test requires exported dummy DATABASE_URL and has **no database
  coverage**. Strict scoped UI types, scoped ESLint, seven-language, navigation and
  source-parity gates supplement browser inspection.

Final clean revision/tree, individual screenshot inspection, flow receipts and
check results will be recorded after verification. No final rendered approval is
claimed while that evidence is pending.
