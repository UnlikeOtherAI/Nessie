# Payment, credit, refund and correction page finishing

Group 16 owns 26 authored pages. This change finishes their settlement facts,
review guidance, task titles and correction fact presentation through the existing
projection. It retains the integrated Dialog, FormField, FormActions, RowList,
DataTable, KeyValueList, Help and navigation owners.

## Checkout and scope

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-8b9f7a2d` on Maxis.
- Branch: `t3/finance-payments-refunds-layout`.
- Required and actual starting base: `ff358d2662a1e8be94da4d62e81eef4cea519e35`; clean on arrival.
- Source and evidence revisions, commands and remaining checks are recorded below.
- No other checkout, raw inventory, reducer, route registry, backend, financial
  provider, inference, database or native input is changed. No sub-agent or PR
  was created. No ChatterBox tools were exposed or registration claimed.
- Read AGENTS, README, UI-design, Unslop, navigation overview/overlays/native
  shell, Finance, testing/focused gates, the original L16 layout report, current
  C16 code-round-2 report, and business/cash/shared-control/compact integration
  checkpoints. Their historical receipts are not current browser proof.

## Implementation and integration

`payment-task-presentation.ts` is one family projection at the existing
`projectFinanceRecords` seam. It uses canonical invoice/settlement/cash selectors,
matching settlement IDs and committed allocation IDs. Result amounts, dates and
accounts come from the committed movement rather than an edited draft or the
ambient selected allocation. No cash, allocation, balance or report authority is
added. Existing account/capacity validation and transition ordering stay with
their domain owners. Saved customer notes and credit reasons are retained verbatim.

Payment and refund tasks use named facts instead of dense, repeated sentences.
Reviews distinguish original cash, the reviewed allocation and capacity before
allocation; results show the canonical unused cash. Choice/form guidance explains
existing versus new cash. The existing INV-013 duplicate warning retains its
authored text and warning presentation. Payment review/commit labels no longer
advertise an obsolete default amount after the person edits it. Rejected zero or
malformed amounts get the existing shared field error association. Capacity errors
remain decision-level errors. Correction review/results give their generated
facts actual `node.presentation` metadata; the old `props.presentation` alone was
not consumed by FinanceTable.

The fully paid credited invoice’s refund task also exposes the authored refund
picker through Other refund transactions. That picker previously had no ordinary
doorway after the canonical invoice redirect. This optional action retains both
the direct refund form and the existing £450 refund option; it neither records
nor consumes a payment, credit or allocation.

Exact shared hunks:

1. `finance-record-presentation.ts`: import `projectPaymentTask`; apply it after
   `projectCashIntegrity` and before `projectAgentRecord`, passing the already
   prepared authored source. Keep this order when integrating.
2. Seven `admin/src/i18n/locales/*/finance.json` files: add only the `paymentTasks`
   object beside `headerActions`. Preserve other workers’ keys and objects.

All other additions belong to this family: the presentation module, focused unit
file, headless runner, mutex wrapper and this report. No changes are required in
the common renderer, task routes, field primitives, header, navigation or reducers.

## Homes and doorways

Invoices owns incoming payments and customer refunds. Invoices → INV-014 → Record
payment opens the existing/new/overage choices. INV-013 and issued INV-015 expose
their payment forms from the record. Credit or cancel → Prepare credit note →
review leads back to the canonical invoice, which exposes Record refund when
there is refundable cash. Existing-refund selection and new refund recording
retain their authored decisions. A fully paid credited invoice exposes Other
refund transactions from that task → authored picker → existing/new review →
recorded refund. The credited-invoice alias resolves to its canonical invoice.

Transactions owns corrections: locked transaction → Record a later correction →
review → recorded result → View original entry. Receipts owns the unchanged
credit-note detail and its original-receipt/source doorways. No pager is useful
for these one-candidate lists or bounded reviews.

## Historical finding disposition

| Finding | Current disposition and overlap |
| --- | --- |
| L16-001 | The integrated 20 compact task classifications already use the shared Dialog. Retained six detail/result routes remain pages. This change preserves that ownership; L13/L15/L17 compact-task work is not duplicated. |
| L16-002 | Integrated MockFields already uses FormField/Input/Select and namespaced retained-background IDs. This change adds amount feedback after domain rejection; it does not add a second form or new financial validation rule. |
| L16-003 | Integrated MockNodes/FormActions already uses canonical buttons and secondary-before-primary ordering. This change keeps original callbacks and actions, with amount-independent labels on edited payment tasks. |
| L16-004 | Current business review facts had been flattened into prose; correction facts lacked consumed metadata. This family projection restores semantic named facts at both widths. Current rendered acceptance is listed below. |
| L16-005 | Integrated FinanceRecordRows already handles credit-note/candidate disclosure with the shared record rows. Preserve it; no private picker or unnecessary table/pager is added. |
| L16-006 | `finance-navigation.ts` already maps credit_note/source/download to fileText. No new mark or header implementation is needed. |

C16-001–008 are historical financial-domain findings, overlapping the integrated
business/cash work. This finishing change does not independently close cash,
account, allocation recovery, Clients, report or financial-authority findings.
Focused units and actual changed UI flows supplement those owners’ evidence.

## Every assigned page

Evidence names below are relative to the external evidence root. Every pair uses
`before/` and `after/`, followed by the same name and `-1280-<segment>.png` or
`-390-<segment>.png`. Default task captures are explicitly distinct from prepared
review/result captures reached through ordinary actions.

| Assigned page | Disposition / evidence state |
| --- | --- |
| credit_note | Already conforms: shared page header/fileText, original receipt RowList disclosure, two bounded navigation actions, source doorway. No product edit or unchanged-screen capture. |
| customer_refund | Changed: invoice/refundable facts and guidance; `page-customer_refund`, `refund-invalid`, `refund-form`. |
| customer_refund_done | Changed: committed refund movement/account/date/amount and invoice balance; `refund-result`, `existing-refund-result`. |
| customer_refund_existing | Changed: existing cash/capacity facts and allocation guidance; `page-customer_refund_existing`, `existing-refund-review`. |
| expense_correction | Already conforms: shared three-field Dialog, original cash summary, correction help, existing domain Notice; Cancel/invalid/reopen exercised without changing this rendered form. |
| expense_correction_done | Changed: committed correction facts in KeyValueList; `correction-result`. |
| expense_correction_review | Changed: retained original/previous/corrected/date/reason facts in KeyValueList; `correction-review`. |
| paid_invoice_credit | Changed: invoice/paid/credit/refundable facts and separate-record guidance; `page-paid_invoice_credit`. |
| paid_invoice_credited | Already conforms as a canonical alias to invoice; no duplicate page/rendering is introduced. Ordinary invoice readback remains owned by the business projection. |
| paid_refund_done | Changed: committed refund facts when reached with its retained allocation; `full-refund-result` is a newly reachable ordinary state. |
| paid_refund_link | Changed: existing outgoing cash/capacity facts and retained commit; `page-paid_refund_link`. |
| paid_refund_new | Changed: invoice/refundable facts and new-entry guidance; `page-paid_refund_new`. No fabricated immutable account/date review is added when the domain has not prepared one. |
| paid_refund_pick | Changed: invoice/refundable facts and original shared candidate row; `page-paid_refund_pick`. |
| payment_create | Changed: invoice/remaining facts and new-cash guidance; `page-payment_create`. Existing shared fields, alternative and primary action retained. |
| payment_invalid | Changed: named current invoice facts plus warning-severity recovery guidance and both choices; `page-payment_invalid`. |
| payment_link_013 | Changed: existing cash/capacity facts; `page-payment_link_013`. |
| payment_link_confirm | Changed: retained cash/allocation facts; `page-payment_link_confirm`, `existing-payment-review`. |
| payment_new | Changed: named invoice facts and existing/new explanation, all three financial choices retained; `page-payment_new`. |
| payment_new_013 | Changed: named facts, review label and rejected amount feedback; `page-payment_new_013`, `new-payment-invalid`. |
| payment_new_015 | Changed: named facts, new-payment guidance and amount-independent commit label; `page-payment_new_015`. |
| payment_overage | Changed: actual cash/capacity facts with existing allocation field; `page-payment_overage`, `overage-invalid`. |
| payment_overage_done | Changed: committed £800 cash, exact allocation and canonical remainder; `overage-result`. |
| payment_overage_review | Changed: retained cash/allocation facts and separate unused-cash guidance; `page-payment_overage_review`, `overage-partial-review`, `overage-full-review`. |
| payment_pick | Changed: named invoice facts; existing shared candidate record retained; `page-payment_pick`. |
| payment_pick_013 | Changed: named invoice facts; shared candidate and new-payment alternative retained; `page-payment_pick_013`. |
| payment_review_013 | Changed: exact retained amount/date/account, preserved authored duplicate warning and Back/commit controls; `page-payment_review_013`, `new-payment-review`. |

## Verification and evidence

Evidence root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/16-payments-refunds`.

The runner uses `startBusinessServer({ immutableRevision: requiredBase })` for
Before. The Git-object loader covers every changed Finance TS/TSX source and
every changed Finance locale in full; the pinned presentation owner does not
import the new module. All other product sources remain at the required base.
This is complete immutable base loading for this product diff, not an old
copy-only screenshot. After uses this checkout’s source aliases and own frozen
dependencies. Neither phase starts an API or builds production/native inputs.

The mutex wrapper acquires `Local\NessieFinanceVerification` in 50-second waits,
reports Maxis load/RAM, checks owned 6823/6822 ports and releases in `finally`.
Vite HTTP and `@vite/client` are checked after startup; the runner closes its own
browser and server in `finally`. Captures include every needed internal scroll
segment; result receipts include runtime errors, Finance API requests and IDs.

Verification is in progress. No current rendered acceptance is claimed until the
final revision, passing receipts and individual visual inspection are recorded.
