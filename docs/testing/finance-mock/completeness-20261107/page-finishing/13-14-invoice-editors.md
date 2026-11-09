# Invoice editor and retained-line finishing

Invoice header and line forms now read in editing order: fields, notes, one total,
then the closing actions. Removing a line stays in the line editor with Restore,
Edit remaining line and Review draft. Eight bounded retained-line issue, send and
payment steps use the existing shared Dialog. Larger editors remain pages.

## Source and boundaries

- Owned checkout: `C:/Users/ondre/.t3/worktrees/Nessie/t3-34e237f4`.
- Branch: `t3/finance-invoice-editors-finish`.
- Clean required starting revision: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Final exercised source and tree: pending clean replay.
- Maxis performed implementation and verification. Dependencies were installed
  in this checkout with the frozen lockfile and executor initialized at its
  existing pin. Browser/compiler work takes `Local\NessieFinanceVerification`;
  its wrapper waits in 50-second intervals, reports progress, and releases in
  `finally`. Admin 6819 and unused API placeholder 6818 are this worker's slots.
- Read AGENTS/README, UI design and fetched Unslop, ordinary Contacts/Project
  forms and shared primitives, navigation/overlays/native-shell, Finance/testing
  and focused gates, original layout 13/14 and code-round-2 findings, business
  implementation/integration and shared-control/compact-task contracts.
- Frontend projection and presentation only. No financial reducer, canonical
  record, calculation, provider, backend, database, native, source inventory or
  identity authority change. No delegation, PR, merge or watch. ChatterBox tools
  were unavailable and were not used.

`invoice-presentation.ts` composes the owning business projection's existing
nodes. It introduces no React renderer, form primitive, overlay or data store.
The original control IDs still dispatch their existing typed commands. Notes
use the ordinary field renderer, including its inactive-background namespace.
Saved customer prose is never passed through template cleanup.

## Homes, doorways and composition

The home is Finance → Invoices. New invoice and Edit draft open the header page;
Edit invoice lines opens the two-line page. Remove acts immediately on the draft
and leaves its result beside the remaining line. Restore, Edit remaining line
and Review draft use the existing restore/edit/save commands. Back retains the
pending draft; Discard restores the committed invoice; Save commits it. These
are separate actions.

Retained-line draft → Review issue, issued → Review customer email, and sent or
reopened issued → Record payment open the shared Dialog. Cancel/Close/Escape
close through the existing overlay/navigation owner. They never dispatch Issue,
Send, Review payment or Create and allocate. Existing document previews and their
exact parent returns remain pages. No additional confirmation is introduced.

## Per-page disposition

Evidence root is external:
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/13-14-invoice-editors`.
For changed rows, `pair NAME` means all `before/NAME-{1280,390}-N.png` and matching
`after/NAME-{1280,390}-N.png` scroll segments listed in each `results.json`.
Segment counts can differ when the repaired form is shorter. Before is the actual
required-base module graph, loaded immutably with `git show`; it is not an old
copy-only capture. Unchanged pages have no additional screenshot requirement.

| Assigned page | Current disposition and evidence |
| --- | --- |
| `invoice_draft` | Already uses canonical invoice rows, labelled totals, shared actions and invoice identity. Ordinary saved readback remains a page. |
| `invoice_filters` | Already a three-select shared Dialog over the list. Apply/Clear/Cancel remain the existing filter owner. |
| `invoice_invalid` | Retained authored recovery address; Return/Back reach the real header editor. Ordinary rejected Save already keeps the editor with field-local errors; pair `invoice_new-invalid` covers that changed form. |
| `invoice_line_invalid` | Retained authored correction address. Ordinary rejected Save retains line 2 and its exact quantity error; pair `invoice_lines-invalid`. |
| `invoice_line_removed` | Retained addressable task; ordinary removal now reports inline on `invoice_lines`, preserving edit/review/restore actions; pair `invoice_remainder-removed`. |
| `invoice_lines` | Changed: separate numbered sections, attached danger actions, inline result/recovery, Notes and one total before Save; pairs `invoice_lines`, `invoice_lines-invalid`, `invoice_remainder-removed`, `invoice_design-removed`. |
| `invoice_multiline_draft` | Already resolves to the canonical saved INV-015 detail rather than a competing draft. Same line table and totals as `invoice_draft`. |
| `invoice_new` | Changed: header fields first, editable line and both included lines together, correctly named Edit invoice lines doorway, Notes and totals before actions; pairs `invoice_new`, `invoice_new-invalid`. |
| `invoices` | Already shared responsive DataTable and sibling PageFooter; search, stable rows, page/limit and detail Back retained. Shared no-match frame repair remains root-owned below. |
| `invoices_empty` | Useful authored creation/recovery remains. Its private empty-state frame is part of the shared-renderer repair reported to root, not duplicated here. |
| `invoices_no_matches` | Already accepted as canonical Invoices/search context. The bare no-match message needs the shared root repair below. |
| `invoices_page_2` | Already uses the same record projection and shared footer; older invoice/detail/Back is exercised through ordinary paging. |
| `invoice_design_current` | Already canonical variant/lifecycle resolver; no independent amount or status renderer. |
| `invoice_design_draft` | Already a canonical one-line detail with aligned money and Review issue/preview. |
| `invoice_design_draft_pdf` | Already structured read-only invoice/issuer facts, retained notes, line and totals, with exact draft return. |
| `invoice_design_edit` | Changed: compact field rows, Notes and one total before Discard/Save; pairs `invoice_design_edit`, `invoice_design_edit-invalid`. Kept as a page for line editing, notes and preview-return context. |
| `invoice_design_issue` | Changed to shared Dialog; pair `invoice_design_issue`. Same Issue and preview commands. |
| `invoice_design_issue_pdf` | Already structured read-only preview and exact issue return; no PDF-delivery claim. |
| `invoice_design_issued` | Already canonical issued record and payment doorway with shared rows/actions. |
| `invoice_design_issued_pdf` | Already structured read-only issued preview and exact issued return. |
| `invoice_design_only` | Retained addressable result; ordinary handbook removal now has inline feedback and the same Edit/Restore/Review commands; pair `invoice_design-removed`. |
| `invoice_design_paid` | Already canonical paid record, zero due and retained allocation readback. |
| `invoice_design_payment` | Changed to shared Dialog; pair `invoice_design_payment`. Existing reviewed-payment preparation retained. |
| `invoice_design_payment_review` | Changed to shared Dialog; pair `invoice_design_payment_review`. Closing does not create cash. |
| `invoice_design_pdf` | Already uses the shared canonical read-only document composition and issued return. |
| `invoice_design_send` | Changed to shared Dialog; pair `invoice_design_send`. Existing recipient/attachment review and approval retained. |
| `invoice_design_send_pdf` | Already structured read-only preview and exact send-review return. |
| `invoice_design_sent` | Already immutable reviewed-message readback, canonical totals and payment/preview doorways. |
| `invoice_design_sent_pdf` | Already structured read-only preview, saved notes and exact sent return. |
| `invoice_remainder_current` | Already canonical variant/lifecycle resolver; no separate status store. |
| `invoice_remainder_draft` | Already canonical handbook-only detail with aligned money and Review issue/preview. |
| `invoice_remainder_draft_pdf` | Already structured read-only invoice/issuer facts, notes, line and totals, exact draft return. |
| `invoice_remainder_edit` | Changed: description and amount fields, Notes, one total then Discard/Save; pairs `invoice_remainder_edit`, `invoice_remainder_edit-invalid`. Remains a page. |
| `invoice_remainder_issue` | Changed to shared Dialog; pair `invoice_remainder_issue`; issue and preview commands retained. |
| `invoice_remainder_issue_pdf` | Already structured read-only preview and exact issue return. |
| `invoice_remainder_issued` | Already canonical issued record, history and ordinary payment doorway. |
| `invoice_remainder_issued_pdf` | Already structured read-only issued preview and exact issued return. |
| `invoice_remainder_paid` | Already canonical paid record, zero due and retained cash allocation readback. |
| `invoice_remainder_payment` | Changed to shared Dialog; pair `invoice_remainder_payment`; existing preparation retained. |
| `invoice_remainder_payment_review` | Changed to shared Dialog; pair `invoice_remainder_payment_review`; Close/Cancel retain cash map. |
| `invoice_remainder_pdf` | Already shared canonical read-only document composition and issued return. |
| `invoice_remainder_send` | Changed to shared Dialog; pair `invoice_remainder_send`; recipient/attachment approval retained. |
| `invoice_remainder_send_pdf` | Already structured read-only preview and exact send-review return. |
| `invoice_remainder_sent` | Already immutable message readback, canonical invoice totals and payment/preview doorways. |
| `invoice_remainder_sent_pdf` | Already structured read-only preview, saved notes and exact sent return. |

## Layout finding reconciliation

| Finding | Current status and overlap |
| --- | --- |
| L13-001 | Already repaired by integrated shared table/footer and business return-route work; focused ordinary page/detail/Back replay retained. No second pager. |
| L13-002 | Integrated validation already rejects the actual header/line inputs beside their controls. This change composes those same controls and tests recovery; legacy authored warning addresses remain. Overlaps C13-003. |
| L13-003 | Shared fields/buttons/actions already adopted; this change fixes editor grouping, closing order and removal danger tone. |
| L13-004 | Shared populated/older list is already in place. Empty/no-match framing is a shared-renderer blocker reported to root; not claimed closed by this branch. Overlaps C13-005. |
| L13-005 | Inline-feedback remainder implemented. Existing filters remain shared Dialog. Restore/review/edit retain stable existing command IDs and the canonical draft. Overlaps C13-004/005. |
| L13-006 | Already repaired: explicit numeric columns, responsive DataTable line rows and labelled KeyValueList totals. No fake line disclosure or pager. |
| L13-007 | Implemented through one family projection; header → lines → Notes → total → actions. The former Add label now accurately says Edit invoice lines. |
| L13-008 | Already repaired by the invoice owning-section icon mapping. |
| L14-001 | Eight bounded decisions adopted into the existing Dialog seam. Two line editors deliberately remain pages with Notes, amounts and validation; they share the larger editor composition rather than another form. |
| L14-002 | Shared controls already adopted. This change orders fields/Notes/total/Save and gives bounded decisions fixed dialog actions. |
| L14-003 | Already repaired by canonical `business-invoice-lines` with explicit numeric columns and responsive rows. Variants keep their existing integer totals. |
| L14-004 | Already repaired by the shared invoice icon owner. |
| L14-005 | Already repaired by structured canonical invoice header/line/totals/issuer facts and retained notes. Preview Return remains secondary. No decorative paper or new file renderer. |

Historical C13/C14 financial findings are inputs, not reopened authority work.
This branch does not duplicate the integrated record/settlement/lifecycle repair
or claim provider, PDF-byte, Czech/UK statutory or database acceptance.

## Verification

Pending completion of the current runs. The owned local runner is
`admin/e2e/finance-mock/page-finishing/invoice-editors.mjs`; invoke its PowerShell
wrapper with `-Mode before`, `-Mode after`, or `-Mode types`. The wrapper owns no
API, worker or database. `before` captures the base and then the current revision
sequentially under one reservation; `after` runs only the current revision. It
checks free ports, serves source aliases from this
checkout, verifies HTTP and `@vite/client`, launches headless Chrome and stops its
server/browser in `finally`.

The required-base loader supplies all Finance TypeScript modules and Finance
locale JSON with `git show ff358d2:<path>`. Generated JSON, fixture, shared
primitives and CSS are unchanged by this branch. New family modules are
unreachable from the immutable base business projection. This is a complete
product-source override for this branch's diff, not a copied screenshot.

## Exact shared hunks and coordinator integration

1. `business-projection.ts`: import `invoiceEditorPresentation`; replace only
   the invoice return-body expression with the family composition or the
   existing read-only rows/actions. Supplier/settlement projections unchanged.
2. `FinanceRecordActions.tsx`: remove the invoice editor Notes/Discard block
   and now-unused editor/Textarea/FormActions imports/flag. Notes and Discard
   now live in the owning invoice projection before Save. All delete/payment
   confirmations and their commands are unchanged.
3. `finance-task-routes.ts`: add exactly the eight L14 issue/send/payment/review
   dialog entries and remove those same eight IDs from the L14 page array.
   No unrelated route entry changes. All 495 authored financial IDs remain.
4. Seven `locales/*/finance.json` files: one `invoicePresentation` object with
   nine keys. No imported financial prose is translated or rewritten.

The remaining shared empty-state defect is reproducible in
`MockNodes.tsx`'s `empty_state` case (private div) and `finance-search.ts`'s
`finance-search-empty` append (bare paragraph). Root was sent the exact owners
and proposed shared `EmptyState` repair. This branch does not add invoice-only
fallback components. Root should integrate that shared repair and replay the
invoice empty/no-match states before closing L13-004.

Root owns delivery.md, historical audits, global Finance documentation, screenshot
uploads and the one final PR. Add this focused runner/report to the shared gate
index when integrating. Screenshots and logs stay outside Git.
