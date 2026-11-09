# Invoice delivery page finishing

Implementation work owns layout assignment 15 and its 31 financial routes.
The prepared checkout is `C:\Users\ondre\.t3\worktrees\Nessie\t3-a3c76742`,
branch `t3/finance-invoice-delivery-layout`, starting at the required integrated
base `ff358d2662a1e8be94da4d62e81eef4cea519e35` with a clean worktree.

## Changes and boundaries

`invoice-delivery-presentation.ts` restores the explanations and relevant facts
that the generic business projection discarded from issue, credit, PDF-request
and recovery tasks. It composes the existing node renderer, Dialog, Notice,
fact-list, DataTable and action controls. It adds no renderer or record store.
Issue retains the complete committed line basis. Credit keeps its explanation,
reviewed amount/reason, recorded guard and agent-preparation doorway. Recovery
leads with the reason, groups the useful actions and preserves every existing
action ID and destination. Approved messages read their immutable delivery
snapshot; unfinished messages read the exact composer fields.

Invoice settings remains a page. Business, payment and numbering controls are
grouped, address and payment instructions use shared multiline controls, and
existing rejected submissions receive field-specific translated errors.
The editor's existing field-error hook suppresses its unrelated generic
date/reference error when a settings field explains the rejection.

`invoice_credit_review/button_1775` is Edit credit, not dismissal. Removing its
`dismissId` retains that action in the dialog footer and restores the ordinary
Close/Cancel/Escape distinction. The previously repaired agent-preparation
action remains a workflow action. Neither dismissal commits a credit.

Draft PDF request/result routes now select `inv015`, matching their preview
doorway, instead of falling through to `inv014`. They read the committed invoice
and issuer/payment basis. This change creates no PDF bytes or external email.

No financial reducer, account/movement selector, report calculation, provider,
API, OCR, database, native code or identity authority is changed. The immutable
authored-copy preparation remains before projection; customer notes, reasons,
message text and saved settings never pass through template cleanup.

## Shared integration hunks

Apply the scoped commits together. There are no unrelated route entries.

1. `business-projection.ts`: import the family presentation function; add
   `invoice_pdf_request` and `invoice_pdf_ready` to the explicit `inv015` map;
   invoke the family presentation at the existing projection's final return.
2. `invoice-editor.ts`: import the family field-error selector and dispatch
   non-line-editor errors to it before the existing editor validation path.
   Financial rejection rules and mutation ordering are unchanged.
3. `finance-task-routes.ts`: remove only `invoice_credit_review.dismissId`.
4. The seven `finance.json` locale files: append only `invoicePresentation`.

The new family module, unit file and three local runner files are owned here.
The coordinator owns the final PR, screenshot uploads and integration gate
catalogue. Historical audits and the root delivery ledger remain unchanged.

## Homes and doorways

Invoices is the home. Its INV-014 row opens the invoice, Credit or cancel opens
the compact choice, Prepare credit note opens the amount/reason task, and Review
credit note opens its review. Edit credit returns to the same editor. Agent
preparation keeps its existing task route. INV-015's draft Preview offers the
PDF request and Issue invoice; the issued invoice offers cancellation and the
issued preview/PDF request. Preferences → Invoice details owns settings.
Recovery retains its declared invoice/reminder routes and links to the same
reviewed request. External-provider failure arrival is outside this local
implementation; the local fixture opens those declared recovery routes directly.

## Finding disposition

| Finding | Current treatment |
| --- | --- |
| L15-001 | Existing seven task classifications remain shared dialogs. Repair decision context and Edit credit semantics; retain larger settings/preview pages. |
| L15-002 | Existing shared natural-width actions and danger styling are retained. Recovery actions now have the appropriate order and primary emphasis; no global button/CSS change. |
| L15-003 | Shared fields already existed. Finish multiline settings, grouping and precise inline errors for settings, credit and cancellation. |
| L15-004 | Canonical business invoice tables already declare numeric columns and shared phone stacking. Preserve them; no second line renderer. |
| L15-005 | Generic projection had removed the notices altogether. Restore reason-first recovery and preserve all controls, including the separate return action. |

C15-001/006/007/008 overlap this presentation where credit fields, settings,
message readback and cancellation reasons are visible. Their financial mutation
work is already integrated and is not reimplemented or independently signed off
here. C15-002/003/004/005/009 remain with canonical cash/lifecycle/domain owners.
This report does not close benchmark or accountant-review findings by inference.

## Every assigned page

Each changed row names its paired capture stem. Each stem has matching
`before/<stem>-1280-<segment>.png` / `after/<stem>-1280-<segment>.png` and the
390px equivalents; the manifest records all necessary scroll segments.
Unchanged pages receive a current source/DOM inspection, without extra screenshots.
These are composition dispositions; rendered acceptance is recorded separately.

| Assigned page | Disposition and concrete reason / paired state |
| --- | --- |
| `invoice` | Already conforming: canonical facts, numeric line table, payment disclosure and shared actions. |
| `invoice_012` | Already conforming: short paid record, canonical dates/totals and natural-width customer doorway. |
| `invoice_013_paid` | Already conforming: canonical INV-013 summary and payment rows; settlement owns paid mutations. |
| `invoice_015_cancel` | Changed: compact danger decision and blank-reason error; `invoice_015_cancel`, `cancel-invalid-reason`. |
| `invoice_015_cancelled` | Already conforming: committed cancellation reason, retained basis and scoped history doorway. |
| `invoice_015_current` | Already conforming: resolver opens the current lifecycle/line variant through the one record renderer. |
| `invoice_015_paid` | Already conforming: canonical paid lifecycle, allocations and history, without another calculation. |
| `invoice_cancel` | Changed: explanation and readable paid amount before the credit doorway; `invoice_cancel`. |
| `invoice_credit` | Changed: decision context, inline rejection, recorded guard and agent action; `invoice_credit`, `invoice_credit-invalid`. |
| `invoice_credit_review` | Changed: reviewed amount/reason, explanation and separate Edit/dismissal; `invoice_credit_review`, `credit-review-100`. |
| `invoice_credited` | Already conforming: canonical invoice alias supplies credit, due/refundable facts and refund/history actions. |
| `invoice_delivery_failed` | Changed: warning first, retained request and emphasized connection action; `invoice_delivery_failed`. |
| `invoice_delivery_uncertain` | Changed: check explanation and immutable approval facts before the check action; `invoice_delivery_uncertain`. |
| `invoice_history` | Already conforming: bounded invoice-scoped history, canonical basis and allocations; no paging needed. |
| `invoice_issue` | Changed: complete numeric basis and issue consequence inside the roomy dialog; `invoice_issue`, `issue-from-preview`. |
| `invoice_issued` | Already conforming: committed facts/lines and payment/cancel/preview/history doorways. |
| `invoice_issued_pdf_ready` | Changed: INV-015 result and retained issuer/payment facts; `invoice_issued_pdf_ready`. No file bytes claimed. |
| `invoice_issued_pdf_request` | Changed: compact request and committed issued basis; `invoice_issued_pdf_request`. |
| `invoice_issued_preview` | Already conforming: substantial read-only document with numeric lines, issuer facts and PDF doorway. |
| `invoice_mailbox_reconnect` | Changed: connection-review explanation and honest return label; `invoice_mailbox_reconnect`. |
| `invoice_overdue` | Already conforming: canonical balance, line table and reminder/payment/customer actions. |
| `invoice_paid` | Already conforming: canonical alias preserves paid/credited/refunded branches without a duplicate outcome. |
| `invoice_payment` | Already conforming: current allocation/cash readback, shared actions and scoped allocation controls. No competing cash repair. |
| `invoice_pdf_ready` | Changed: correct INV-015 identity, basis and issuer/payment context; `invoice_pdf_ready`. No file bytes claimed. |
| `invoice_pdf_request` | Changed: correct identity and compact explanation; `invoice_pdf_request`, `pdf-request-from-preview`. |
| `invoice_preview` | Already conforming: substantial preview with numeric lines, issuer facts and separate issue/PDF doorways. |
| `invoice_settings` | Changed: groups, multiline values and inline validation; `invoice_settings`, `invoice_settings-invalid`, `settings-multiline`. |
| `reminder_failed` | Changed: warning-first recovery with every control preserved; `reminder_failed`. |
| `reminder_mailbox_reconnect` | Changed: connection review and retained-request return; `reminder_mailbox_reconnect`. |
| `reminder_sent` | Already conforming: existing agent projection supplies the local approval and immutable content without an external-sent claim. |
| `reminder_uncertain` | Changed: warning/check context and retained request facts; `reminder_uncertain`. |

## Verification

The local runner is
`admin/e2e/finance-mock/page-finishing/15-invoice-delivery.ps1` with `before`,
`after`, `type` and `unit` modes. Every mode owns
`Local\NessieFinanceVerification`, waits in 50-second intervals with progress,
checks Maxis load and releases the mutex in `finally`. Browser modes use only
the worktree's source/dependencies and port 6821, with unused API placeholder
6820, verify HTTP and `@vite/client`, and close their own browser/server.

Before mode uses `startBusinessServer({ immutableRevision: requiredBase })`.
Its Git-object loader pins the complete Finance TypeScript tree and seven
Finance catalogues; all other product inputs are unchanged from the base.
No old screenshot or copy-only override is a Before capture. The same fixture,
theme, viewport and scenario steps supply each pair.

External evidence root:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/15-invoice-delivery`.
The `before/results.json` and `after/results.json` manifests record exact source,
tree, dirty status, page dispositions, current body text, viewport, scroll
segments, runtime errors and requests. Final results are recorded below after
the clean-source replay.
