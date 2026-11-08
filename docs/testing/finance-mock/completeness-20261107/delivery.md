# Finance delivery ledger

Status: in progress. This is the ordered list of every finding from the four
benchmark comparisons and twenty page-layout reviews. All twenty assigned layout
reports are integrated; their assignment inventory covers 495 financial pages
and excludes 52 review-index pages. The 179 original findings and 169 second-round
code findings retain their separate IDs below (348 rows).

The completed post-fix benchmark/Czech/UK code reviews and their deduplicated
repair owners are tracked in [post-fix delivery](post-fix/delivery.md). Their
new residuals and jurisdiction additions are not a blanket reopening or closure
of the historical items below. All sixteen page-family heads and the four
integrity tranches have been recovered and integrated. Their original worktrees
remain preserved until delivery. The current integrated replay and remaining
verification are tracked in the [acceptance checkpoint](post-fix/implementation/12-integration-acceptance.md).
The single PR remains open work.

The user requested the reviews again, with the rerun focused on functional CODE
comparison against Receipts in Order and ezBookkeeping. The next reviewers must
trace handlers, local state, projections, validation and navigation readback;
text presence and a success destination alone do not prove completion.

## Verification checkpoint

- Maxis: the source-preserving copy cleanup has paired full-scroll captures for
  all 990 financial layouts (495 pages at 1280 and 390 px), under the external
  finance-completeness-20261107/layout directory. These precede the record/layout
  refactor and do not approve its final UI.
- The new unit-only Finance session gate passed 21 cases through Turbo. It makes
  no database calls; DATABASE_URL was exported only to satisfy the runner contract.
- The first admin typecheck needed the existing billing statement protocol's
  generated declarations. That prerequisite was built; follow-up checks are in
  progress. Final browser verification and green CI remain required.
- The follow-up admin typecheck passed after the missing protocol declarations
  were built. The focused state smoke passed 12 desktop/phone journeys; the
  copy check passed 30 presentations. Results are outside Git under
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\state-smoke` and `record-state`.
- No financial backend, provider call, native build or identity authority was added.

Items stay open until their concrete behavior and relevant recovery have been
exercised at the implementation revision. Overlapping reports retain their IDs
so a shared fix can close every affected item with the same verification receipt.

## 01-receipts

| Item | Finding | Status |
| --- | --- | --- |
| [01-001](01-receipts.md) | P1 — Deleted receipt and original remain reachable | Open: implementation and browser verification in progress. |
| [01-002](01-receipts.md) | P1 — Canonical selection always keeps the first upload | Open: implementation and browser verification in progress. |
| [01-003](01-receipts.md) | P1 — Corrections disagree across review, list and reviewed editor | Open: implementation and browser verification in progress. |
| [01-004](01-receipts.md) | P1 — A Ready scanned receipt is lost on ordinary reopening | Open: implementation and browser verification in progress. |
| [01-005](01-receipts.md) | P1 — Conflict recovery ignores the offered latest value | Open: implementation and browser verification in progress. |
| [01-006](01-receipts.md) | P2 — Copy address neither copies nor selects it | Open: implementation and browser verification in progress. |
| [01-007](01-receipts.md) | P2 — Saving an added receipt line does not add it | Open: implementation and browser verification in progress. |
| [01-008](01-receipts.md) | P2 — Download original opens implementation text, no attachment | Open: implementation and browser verification in progress. |
| [01-009](01-receipts.md) | P2 — Receipt-specific implementation copy survives inside pages and images | Open: implementation and browser verification in progress. |

## 02-ledger

| Item | Finding | Status |
| --- | --- | --- |
| [02-001](02-ledger.md) | P1 — reconciliation completion is forgotten and ordinary edit bypasses correction | Open: implementation and browser verification in progress. |
| [02-002](02-ledger.md) | P1 — confirmed removal leaves the transaction in the ordinary list | Open: implementation and browser verification in progress. |
| [02-003](02-ledger.md) | P1 — imported transactions cannot be inspected from the import result | Open: implementation and browser verification in progress. |
| [02-004](02-ledger.md) | P1 — paused and repaired schedules revert through their owning list | Open: implementation and browser verification in progress. |
| [02-005](02-ledger.md) | P2 — balance adjustment promises history but writes no illustrated history | Open: implementation and browser verification in progress. |
| [02-006](02-ledger.md) | P2 — saved split has no resulting breakdown in transaction detail | Open: implementation and browser verification in progress. |
| [02-007](02-ledger.md) | P2 — matching checkboxes do not affect the reviewed match result | Open: implementation and browser verification in progress. |
| [02-008](02-ledger.md) | P1 — selecting a GBP transfer destination still asks for EUR and reviews another account | Open: implementation and browser verification in progress. |
| [02-009](02-ledger.md) | P2 — ledger-specific implementation copy remains after the removal instruction | Open: implementation and browser verification in progress. |

## 03-business

| Item | Finding | Status |
| --- | --- | --- |
| [03-001](03-business.md) | P1 · INV-013 forgets both completed payment paths | Open: implementation and browser verification in progress. |
| [03-002](03-business.md) | P1 · Clients reopens stale invoice lifecycles | Open: implementation and browser verification in progress. |
| [03-003](03-business.md) | P1 · Lost-send reconciliation contradicts the invoice | Open: implementation and browser verification in progress. |
| [03-004](03-business.md) | P1 · Supplier credit-note refund linking has no result | Open: implementation and browser verification in progress. |
| [03-005](03-business.md) | P2 · Saved drafts have no scoped discard/delete recovery | Open: implementation and browser verification in progress. |
| [03-006](03-business.md) | P2 · An incorrect payment allocation cannot be corrected | Open: implementation and browser verification in progress. |
| [03-007](03-business.md) | P2 · Business content still exposes implementation copy | Open: implementation and browser verification in progress. |
| [03-008](03-business.md) | P1 · Creating the illustrated supplier payment leaves no cash entry | Open: implementation and browser verification in progress. |
| [03-009](03-business.md) | P2 · Invoice-specific notes have no authored control or preview | Open: implementation and browser verification in progress. |

## 04-reports-agent

| Item | Finding | Status |
| --- | --- | --- |
| [04-001](04-reports-agent.md) | P1 · Report-specific agent question has no send/reply path | Open: implementation and browser verification in progress. |
| [04-002](04-reports-agent.md) | P1 · Saving the offered missing rate does not resolve it | Open: implementation and browser verification in progress. |
| [04-003](04-reports-agent.md) | P2 · Office supplies drill-down opens unrelated account entries | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [04-004](04-reports-agent.md) | P1 · Search fields accept input without searching | Open: implementation and browser verification in progress. |
| [04-007](04-reports-agent.md) | P2 · Archive category performs the same transition as Keep category | Open: implementation and browser verification in progress. |
| [04-008](04-reports-agent.md) | P2 · Default New category does not create a usable category | Open: implementation and browser verification in progress. |
| [04-009](04-reports-agent.md) | P2 · File preview/download screens still advertise implementation scope | Open: implementation and browser verification in progress. |

## 01-home-access

| Item | Finding | Status |
| --- | --- | --- |
| [L01-001](layout/01-home-access.md) | P1: remaining review copy and image watermark still reach the customer | Open: implementation and browser verification in progress. |
| [L01-002](layout/01-home-access.md) | P2: overview labels and metric layout are hard to scan | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L01-003](layout/01-home-access.md) | P2: authored Finance menus fork the existing flat icon menu | Open: implementation and browser verification in progress. |
| [L01-004](layout/01-home-access.md) | P2: small tasks consume a whole route instead of a shared dialog | Open: implementation and browser verification in progress. |
| [L01-005](layout/01-home-access.md) | P2: body actions and fields bypass the normal control system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L01-006](layout/01-home-access.md) | P2: record lists use ad hoc sections or navigation buttons | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L01-007](layout/01-home-access.md) | P2: the page header loses the owning destination's mark | Open: implementation and browser verification in progress. |
| [L01-008](layout/01-home-access.md) | P2: original-document controls and feedback need the shared viewer frame | Open: implementation and browser verification in progress. |

## 02-receipt-review

| Item | Finding | Status |
| --- | --- | --- |
| [L02-001](layout/02-receipt-review.md) | P1: body controls lose the shared action hierarchy and destructive tone | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L02-002](layout/02-receipt-review.md) | P1: receipt pagination scrolls with content and has a different contract | Open: implementation and browser verification in progress. |
| [L02-003](layout/02-receipt-review.md) | P1: compact decisions and outcomes occupy full pages | Open: implementation and browser verification in progress. |
| [L02-004](layout/02-receipt-review.md) | P1: the source receipt image still announces a wireframe | Open: implementation and browser verification in progress. |
| [L02-005](layout/02-receipt-review.md) | P2: fields bypass shared geometry and accessible invalid-state wiring | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L02-006](layout/02-receipt-review.md) | P2: receipt records reimplement the shared list geometry | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L02-007](layout/02-receipt-review.md) | P2: phone reviewed facts repeat column headings as prose | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L02-008](layout/02-receipt-review.md) | P2: form actions and secondary row actions need one composed home | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L02-009](layout/02-receipt-review.md) | P2: receipt siblings change icon because their IDs have different prefixes | Open: implementation and browser verification in progress. |
| [L02-010](layout/02-receipt-review.md) | P2: first-receipt actions are detached from the empty-state prompt | Open: implementation and browser verification in progress. |
| [L02-011](layout/02-receipt-review.md) | P2: desktop source comparison stretches its short section vertically | Open: implementation and browser verification in progress. |

## 03-receipt-currency-lines

| Item | Finding | Status |
| --- | --- | --- |
| [L03-001](layout/03-receipt-currency-lines.md) | Precision errors do not identify their invalid field | Open: implementation and browser verification in progress. |
| [L03-002](layout/03-receipt-currency-lines.md) | Fields and actions bypass the shared control contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L03-003](layout/03-receipt-currency-lines.md) | Three compact tasks use full-page editing surfaces | Open: implementation and browser verification in progress. |
| [L03-004](layout/03-receipt-currency-lines.md) | The Line items collection is presented only as an expanded edit form | Open: implementation and browser verification in progress. |
| [L03-005](layout/03-receipt-currency-lines.md) | KWD correction changes the receipt's icon to a generic money mark | Open: implementation and browser verification in progress. |
| [L03-006](layout/03-receipt-currency-lines.md) | Removed prototype selectors leave their separator in the presentation | Open: implementation and browser verification in progress. |

## 04-receipt-duplicates-conflicts

| Item | Finding | Status |
| --- | --- | --- |
| [L04-001](layout/04-receipt-duplicates-conflicts.md) | P1: wireframe announcement remains inside both receipt images | Open: implementation and browser verification in progress. |
| [L04-002](layout/04-receipt-duplicates-conflicts.md) | P2: four short decisions use full pages instead of the existing dialog family | Open: implementation and browser verification in progress. |
| [L04-003](layout/04-receipt-duplicates-conflicts.md) | P2: Finance controls bypass the shared control contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L04-004](layout/04-receipt-duplicates-conflicts.md) | P2: duplicate and match candidates hand-build record rows | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L04-005](layout/04-receipt-duplicates-conflicts.md) | P3: duplicate pages lose their authored receipt icon | Open: implementation and browser verification in progress. |
| [L04-006](layout/04-receipt-duplicates-conflicts.md) | P2, reproduction required: phone title beginnings are cropped in supplied captures | Open: implementation and browser verification in progress. |

## 05-intake-upload

| Item | Finding | Status |
| --- | --- | --- |
| [L05-001](layout/05-intake-upload.md) | P1: the retained original still announces itself as a wireframe | Open: implementation and browser verification in progress. |
| [L05-002](layout/05-intake-upload.md) | P1: the picker and “Selected files” disagree | Open: implementation and browser verification in progress. |
| [L05-003](layout/05-intake-upload.md) | P2: small intake tasks should stay with their owner | Open: implementation and browser verification in progress. |
| [L05-004](layout/05-intake-upload.md) | P2: use the shared field and action contracts | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L05-005](layout/05-intake-upload.md) | P2: short records should use `RowList`, not interactive layout sections | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L05-006](layout/05-intake-upload.md) | P3: the page icon should identify the object | Open: implementation and browser verification in progress. |

## 06-scan-damaged-locked

| Item | Finding | Status |
| --- | --- | --- |
| [L06-001](layout/06-scan-damaged-locked.md) | P1: remove wireframe announcements embedded in the OfficeLab image | Open: implementation and browser verification in progress. |
| [L06-002](layout/06-scan-damaged-locked.md) | P2: use shared button styling and task-sized action groups | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L06-003](layout/06-scan-damaged-locked.md) | P2: keep the large editors as pages, with shared fields and a responsive form grid | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L06-004](layout/06-scan-damaged-locked.md) | P2: compact tasks should use the shared dialog over their originating page | Open: implementation and browser verification in progress. |
| [L06-005](layout/06-scan-damaged-locked.md) | P2: captured pages need record grouping and actions attached to the affected page | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L06-006](layout/06-scan-damaged-locked.md) | P2: render the damaged-source sentence as a sentence | Open: implementation and browser verification in progress. |
| [L06-007](layout/06-scan-damaged-locked.md) | P3: map document headers to their authored object icon | Open: implementation and browser verification in progress. |

## 07-source-evidence

| Item | Finding | Status |
| --- | --- | --- |
| [L07-001](layout/07-source-evidence.md) | P1: the retained receipt artwork still announces a wireframe | Open: implementation and browser verification in progress. |
| [L07-002](layout/07-source-evidence.md) | P1: nine download outcomes still describe the implementation | Open: implementation and browser verification in progress. |
| [L07-003](layout/07-source-evidence.md) | P2: fifteen compact tasks/outcomes occupy entire pages | Open: implementation and browser verification in progress. |
| [L07-004](layout/07-source-evidence.md) | P2: fields bypass the shared form control contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L07-005](layout/07-source-evidence.md) | P2: shared button roles and action layout are lost | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L07-006](layout/07-source-evidence.md) | P2: evidence records imitate a shared row with a generic section | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L07-007](layout/07-source-evidence.md) | P2: document page navigation scrolls with the document | Open: implementation and browser verification in progress. |
| [L07-008](layout/07-source-evidence.md) | P2: page 2 looks like a wireframe placeholder rather than a file state | Open: implementation and browser verification in progress. |
| [L07-009](layout/07-source-evidence.md) | P3: the same document acquires a coin icon in other origins | Open: implementation and browser verification in progress. |

## 08-accounts

| Item | Finding | Status |
| --- | --- | --- |
| [L08-001](layout/08-accounts.md) | P1: Archive loses the authored destructive treatment | Open: implementation and browser verification in progress. |
| [L08-002](layout/08-accounts.md) | P1: Restored-account screens highlight Transactions | Open: implementation and browser verification in progress. |
| [L08-003](layout/08-accounts.md) | P2: Compact tasks occupy entire pages | Open: implementation and browser verification in progress. |
| [L08-004](layout/08-accounts.md) | P2: Finance fields/actions bypass the shared control system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L08-005](layout/08-accounts.md) | P2: History/payment tables lose numeric alignment and phone record boundaries | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L08-006](layout/08-accounts.md) | P2: Account records duplicate list behavior and spacing | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L08-007](layout/08-accounts.md) | P2: The balance chart is scaled like a document image | Open: implementation and browser verification in progress. |

## 09-transaction-editors

| Item | Finding | Status |
| --- | --- | --- |
| [L09-001](layout/09-transaction-editors.md) | P1: destructive transaction removal loses its semantic treatment | Open: implementation and browser verification in progress. |
| [L09-002](layout/09-transaction-editors.md) | P2: Finance bypasses the shared field and action contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L09-003](layout/09-transaction-editors.md) | P2: five compact tasks are routed as oversized full pages | Open: implementation and browser verification in progress. |
| [L09-004](layout/09-transaction-editors.md) | P2: the Amount helper stretches and lowers Date | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L09-005](layout/09-transaction-editors.md) | P2: the child account list is prose rather than records and a balance | Open: implementation and browser verification in progress. |
| [L09-006](layout/09-transaction-editors.md) | P2: phone transfer summaries discard shared record grouping | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L09-007](layout/09-transaction-editors.md) | P3: the location editor reserves a map-sized hole without a map | Open: implementation and browser verification in progress. |
| [L09-008](layout/09-transaction-editors.md) | P2: receipt evidence appears after the editor's final decision | Open: implementation and browser verification in progress. |

## 10-transaction-lists-calendar

| Item | Finding | Status |
| --- | --- | --- |
| [L10-001](layout/10-transaction-lists-calendar.md) | P1: Filter actions precede three editable criteria | Open: implementation and browser verification in progress. |
| [L10-002](layout/10-transaction-lists-calendar.md) | P1: Transactions' paging has no owning footer | Open: implementation and browser verification in progress. |
| [L10-003](layout/10-transaction-lists-calendar.md) | P2: Phone tables lose fact and record grouping | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L10-004](layout/10-transaction-lists-calendar.md) | P2: Transaction records bypass the shared row contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L10-005](layout/10-transaction-lists-calendar.md) | P2: Finance form controls and primary actions have a separate skin | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L10-006](layout/10-transaction-lists-calendar.md) | P2: Two small decisions should reuse a dialog | Open: implementation and browser verification in progress. |
| [L10-007](layout/10-transaction-lists-calendar.md) | P2: Dynamic sentences become disconnected blocks | Open: implementation and browser verification in progress. |
| [L10-008](layout/10-transaction-lists-calendar.md) | P2: Harbour's original image still announces the wireframe | Open: implementation and browser verification in progress. |
| [L10-009](layout/10-transaction-lists-calendar.md) | P3: Receipt-related headers get a money icon | Open: implementation and browser verification in progress. |

## 11-statement-import

| Item | Finding | Status |
| --- | --- | --- |
| [L11-001](layout/11-statement-import.md) | P2: phone transaction records flatten into paragraphs | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L11-002](layout/11-statement-import.md) | P2: one reviewed dataset has multiple visual owners | Open: implementation and browser verification in progress. |
| [L11-003](layout/11-statement-import.md) | P2: compact tasks occupy full pages | Open: implementation and browser verification in progress. |
| [L11-004](layout/11-statement-import.md) | P2: fields and actions bypass the normal shared contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L11-005](layout/11-statement-import.md) | P2: monetary columns do not use the table's numeric alignment | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L11-006](layout/11-statement-import.md) | P2: interactive records retain a second row renderer | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L11-007](layout/11-statement-import.md) | P3: one implementation-description phrase remains after cleanup | Open: implementation and browser verification in progress. |

## 12-reconciliation

| Item | Finding | Status |
| --- | --- | --- |
| [L12-001](layout/12-reconciliation.md) | High: the Statements creation action breaks the phone title | Open: implementation and browser verification in progress. |
| [L12-002](layout/12-reconciliation.md) | Medium: entry and statement records bypass shared row layouts | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L12-003](layout/12-reconciliation.md) | Medium: setup/reopen fields use a parallel form contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L12-004](layout/12-reconciliation.md) | Medium: Finance buttons use text colour as primary fill and stretch by accident | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L12-005](layout/12-reconciliation.md) | Medium: compact setup and confirmation decisions occupy full route pages | Open: implementation and browser verification in progress. |

## 13-invoice-create-lines

| Item | Finding | Status |
| --- | --- | --- |
| [L13-001](layout/13-invoice-create-lines.md) | P1: use the ordinary footer for the authored second invoice page | Open: implementation and browser verification in progress. |
| [L13-002](layout/13-invoice-create-lines.md) | P1: put the known validation outcome beside its correction | Open: implementation and browser verification in progress. |
| [L13-003](layout/13-invoice-create-lines.md) | P2: Finance bypasses the shared field, button and form-action system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L13-004](layout/13-invoice-create-lines.md) | P2: keep populated, empty, no-match and older invoices in one shared list layout | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L13-005](layout/13-invoice-create-lines.md) | P2: use a dialog for compact filters and local feedback for line removal | Open: implementation and browser verification in progress. |
| [L13-006](layout/13-invoice-create-lines.md) | P2: make line summaries comparable on desktop and compact on phones | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L13-007](layout/13-invoice-create-lines.md) | P2: give New invoice one clear editing and totals sequence | Open: implementation and browser verification in progress. |
| [L13-008](layout/13-invoice-create-lines.md) | P3: use the invoice's existing icon in its header | Open: implementation and browser verification in progress. |

## 14-invoice-design-remainder

| Item | Finding | Status |
| --- | --- | --- |
| [L14-001](layout/14-invoice-design-remainder.md) | Put the ten compact tasks in shared dialogs | Open: implementation and browser verification in progress. |
| [L14-002](layout/14-invoice-design-remainder.md) | Reuse shared field and action roles instead of full-width custom controls | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L14-003](layout/14-invoice-design-remainder.md) | Keep invoice-line records structured and align money to the right | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L14-004](layout/14-invoice-design-remainder.md) | Give invoices the existing invoice mark | Open: implementation and browser verification in progress. |
| [L14-005](layout/14-invoice-design-remainder.md) | Give the twelve file summaries readable document hierarchy | Open: implementation and browser verification in progress. |

## 15-invoice-issue-delivery

| Item | Finding | Status |
| --- | --- | --- |
| [L15-001](layout/15-invoice-issue-delivery.md) | P2: compact decisions leave their invoice context for full pages | Open: implementation and browser verification in progress. |
| [L15-002](layout/15-invoice-issue-delivery.md) | P2: Finance actions bypass shared styles and stretch into bars | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L15-003](layout/15-invoice-issue-delivery.md) | P2: the settings editor and small forms miss shared field behavior | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L15-004](layout/15-invoice-issue-delivery.md) | P2: invoice lines lose numeric hierarchy and a shared phone row shape | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L15-005](layout/15-invoice-issue-delivery.md) | P2: failed-delivery recovery puts an action before its explanation | Open: implementation and browser verification in progress. |

## 16-payments-credits-refunds

| Item | Finding | Status |
| --- | --- | --- |
| [L16-001](layout/16-payments-credits-refunds.md) | P2 · Compact payment decisions occupy full pages | Open: implementation and browser verification in progress. |
| [L16-002](layout/16-payments-credits-refunds.md) | P2 · Six compact forms bypass the shared field contract | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L16-003](layout/16-payments-credits-refunds.md) | P2 · Body actions use a second button system and inconsistent action grouping | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L16-004](layout/16-payments-credits-refunds.md) | P2 · Phone review facts lose the desktop hierarchy | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L16-005](layout/16-payments-credits-refunds.md) | P2 · Receipt and transaction records use bespoke interactive sections | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L16-006](layout/16-payments-credits-refunds.md) | P3 · Credit note receives the generic money icon | Open: implementation and browser verification in progress. |

## 17-suppliers

| Item | Finding | Status |
| --- | --- | --- |
| [L17-001](layout/17-suppliers.md) | P1: the source invoice still announces the wireframe inside the image | Open: implementation and browser verification in progress. |
| [L17-002](layout/17-suppliers.md) | P2: bounded tasks use full pages instead of the shared dialog | Open: implementation and browser verification in progress. |
| [L17-003](layout/17-suppliers.md) | P2: phone tables become verbose paragraphs and desktop amounts lose alignment | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L17-004](layout/17-suppliers.md) | P2: record rows bypass the shared table/list presentation | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L17-005](layout/17-suppliers.md) | P2: the authored second supplier page has a content button for paging | Open: implementation and browser verification in progress. |
| [L17-006](layout/17-suppliers.md) | P2: body fields and buttons use a separate control skin | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L17-007](layout/17-suppliers.md) | P3: every assigned header uses a money glyph instead of the owning mark | Open: implementation and browser verification in progress. |

## 18-schedules-templates

| Item | Finding | Status |
| --- | --- | --- |
| [L18-001](layout/18-schedules-templates.md) | P1: invalid schedule fields are not shared field errors | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L18-002](layout/18-schedules-templates.md) | P2: Finance body controls bypass the normal control system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L18-003](layout/18-schedules-templates.md) | P2: schedule/template records recreate the shared list row | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L18-004](layout/18-schedules-templates.md) | P2: the existing second-page control is in the content scroller | Open: implementation and browser verification in progress. |
| [L18-005](layout/18-schedules-templates.md) | P2: inactive recurrence-limit fields compete with the chosen end rule | Open: implementation and browser verification in progress. |
| [L18-006](layout/18-schedules-templates.md) | P2: two compact tasks deserve the shared dialog shell | Open: implementation and browser verification in progress. |
| [L18-007](layout/18-schedules-templates.md) | P2: the missed-entry amount/date controls do not share a baseline | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L18-008](layout/18-schedules-templates.md) | P2: template editors contribute the wrong Help guidance | Fixed: all three editors reuse the Templates guidance; desktop/phone opening, dismissal and reopening verified by `recurrence-form.mjs`, with paired external captures. |
| [L18-009](layout/18-schedules-templates.md) | P3: schedule page marks disagree with their menu owner | Open: implementation and browser verification in progress. |
| [L18-010](layout/18-schedules-templates.md) | P3: schedule facts become repetitive column-label prose on phone | Fixed: shared KeyValueList renders the facts; desktop/phone schedule flow and captures rechecked at `353edbd6cb`. |

## 19-reports-preferences

| Item | Finding | Status |
| --- | --- | --- |
| [L19-001](layout/19-reports-preferences.md) | P1: phone activity loses the calendar | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L19-002](layout/19-reports-preferences.md) | P1: the negative report amount splits across lines | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L19-003](layout/19-reports-preferences.md) | P2: phone tables become ungrouped prose, and numeric columns lack alignment | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L19-004](layout/19-reports-preferences.md) | P2: compact creation/edit/archive tasks need shared dialogs | Open: implementation and browser verification in progress. |
| [L19-005](layout/19-reports-preferences.md) | P2: form/control styling forks the shared system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L19-006](layout/19-reports-preferences.md) | P2: chart artwork scales text down too far on phone | Open: implementation and browser verification in progress. |
| [L19-007](layout/19-reports-preferences.md) | P2: navigation records duplicate the shared row system | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |

## 20-agents-scenarios

| Item | Finding | Status |
| --- | --- | --- |
| [L20-001](layout/20-agents-scenarios.md) | P1: preserve record boundaries in phone reviews | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L20-002](layout/20-agents-scenarios.md) | P2: use named facts for the send preview and conversation context | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L20-003](layout/20-agents-scenarios.md) | P2: adopt the existing control and record-row contracts | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L20-004](layout/20-agents-scenarios.md) | P2: compact choices and confirmations should retain their parent | Open: implementation and browser verification in progress. |
| [L20-005](layout/20-agents-scenarios.md) | P2: explain the rejected Xero request before its recovery action | Open: implementation and browser verification in progress. |
| [L20-006](layout/20-agents-scenarios.md) | P3: actor-owned screens need their actor's shared identity | Open: implementation and browser verification in progress. |
| [L20-007](layout/20-agents-scenarios.md) | P3: align numeric columns through the shared table metadata | Shared control repair integrated: [coverage and limits](implementation/integration-shared-controls.md). Final page-family composition and visual acceptance remain open. |
| [L20-008](layout/20-agents-scenarios.md) | P3: remove the separator left by a removed reviewer-only section | Open: implementation and browser verification in progress. |


## Functional code comparisons, round 2

All 20 reports compare checkpoint `2b95de5b` with pinned reference code. Each maps prior findings; repeated observations here do not represent independent additions to the original 179-item count. A completed audit is not a completed fix.

| Finding | Functional gap | Disposition |
| --- | --- | --- |
| [C01-001](code-round-2/01-home-access.md) | · P1 · Clients still opens the wrong saved draft and reports credited debt | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-002](code-round-2/01-home-access.md) | · P1 · Save and switch never commits the pending receipt | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-003](code-round-2/01-home-access.md) | · P1 · Offline Retry and Keep editing lose the values shown on the recovery form | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-004](code-round-2/01-home-access.md) | · P2 · All eight overview choices, Save and Restore default are inert | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-005](code-round-2/01-home-access.md) | · P1 · Overview still demands completed work and overstates amounts due | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-006](code-round-2/01-home-access.md) | · P1 · Retail account creation ignores name/balance and accepts invalid input | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-007](code-round-2/01-home-access.md) | · P2 · Saving Retail reporting currency always configures GBP | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-008](code-round-2/01-home-access.md) | · P1 · Retail receipt capture cannot lead to the stated original or a stable completed review | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C01-009](code-round-2/01-home-access.md) | · P2 · Read-only page-two Download falls through to a success route without bytes | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C02-001](code-round-2/02-receipt-review.md) | — P1 — Saved receipt values do not drive all receipt surfaces | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-002](code-round-2/02-receipt-review.md) | — P1 — Manual Save does not create or correct a receipt | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-003](code-round-2/02-receipt-review.md) | — P1 — Bulk operations ignore the selected receipts and category | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C02-004](code-round-2/02-receipt-review.md) | — P1 — Applying receipt filters returns the unfiltered dataset | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C02-005](code-round-2/02-receipt-review.md) | — P1 — Invalid amounts can be marked Ready; error edits are discarded | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-006](code-round-2/02-receipt-review.md) | — P1 — A linked receipt can open an unrelated imported movement | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-007](code-round-2/02-receipt-review.md) | — P2 — Cancel and ordinary leave paths do not apply receipt decisions | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-008](code-round-2/02-receipt-review.md) | — P1 — Receipt deletion leaves an editable alias and processing entry | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C02-009](code-round-2/02-receipt-review.md) | — P1 — Create transaction from a Ready receipt saves nothing new | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C03-001](code-round-2/03-receipt-currency-lines.md) | — P1 — Currency review ignores accepted supplier, amount and category edits | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-002](code-round-2/03-receipt-currency-lines.md) | — P1 — Precision validation and correction do not govern Ready | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-003](code-round-2/03-receipt-currency-lines.md) | — P2 — Completed currency reviews reopen as unfinished | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-004](code-round-2/03-receipt-currency-lines.md) | — P1 — Six currency states have no ordinary product entry | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-005](code-round-2/03-receipt-currency-lines.md) | — P1 — Save line items consumes none of Paper's editable values | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-006](code-round-2/03-receipt-currency-lines.md) | — P1 — Added lines never enter totals or the Ready decision | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-007](code-round-2/03-receipt-currency-lines.md) | — P1 — Line readback changes the owning currency and rounds KWD | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-008](code-round-2/03-receipt-currency-lines.md) | — P2 — New-line numeric validation accepts Infinity and unsupported precision | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C03-009](code-round-2/03-receipt-currency-lines.md) | — P2 — An added line has no local correction or removal path | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-005](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: a reviewed OfficeLab match opens a previously selected imported transaction | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-001](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: selecting Email copy still fails canonical/alternate identity on normal reopening | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-002](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: Continue rewrites a confirmed duplicate decision before the person confirms again | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-004](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: conflict recovery discards unrelated edits and does not carry the selected total into downstream reviews | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-009](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: deleting the first upload leaves its original reachable through duplicate comparison | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-006](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: Search/Create alternatives abandon the receipt-linking task | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C04-008](code-round-2/04-receipt-duplicates-conflicts.md) | — P1: completed Xero draft outcome is forgotten as soon as the receipt reopens | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-003](code-round-2/04-receipt-duplicates-conflicts.md) | — P2: Keep separate records the fixed default reason instead of the entered one | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C04-007](code-round-2/04-receipt-duplicates-conflicts.md) | — P2: receipt history reports a category change that disagrees with the saved correction | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C05-003](code-round-2/05-intake-upload.md) | — P1: the selected upload never becomes the uploaded batch | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C05-002](code-round-2/05-intake-upload.md) | — P1: marking Internet Ready discards every edited financial value | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C05-004](code-round-2/05-intake-upload.md) | — P1: ordinary acquisition/recovery cannot reach five authored outcomes | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C05-001](code-round-2/05-intake-upload.md) | — P2: Review and save rule ignores mailbox, sender, subject and restriction | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C05-005](code-round-2/05-intake-upload.md) | — P2: edited inbox address copies one value and offers another as fallback | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C05-006](code-round-2/05-intake-upload.md) | — P2: retry Back reopens Failed after the document has left that stage | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C05-007](code-round-2/05-intake-upload.md) | — P2: Problems retains a resolved or deleted OfficeLab conflict | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C06-001](code-round-2/06-scan-damaged-locked.md) | — P1 — Recovery editors accept corrections but save fixture facts | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C06-004](code-round-2/06-scan-damaged-locked.md) | — P1 — Ordinary accepted scans stay Processing without an outcome action | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C06-006](code-round-2/06-scan-damaged-locked.md) | — P1 — Later correction reaches a success page without a correction | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C06-002](code-round-2/06-scan-damaged-locked.md) | — P1 — Replacement pickers do not determine the retained replacement | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C06-005](code-round-2/06-scan-damaged-locked.md) | — P1 — Capture identity is stored only at Ready; subsequent choices read the old source | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C06-003](code-round-2/06-scan-damaged-locked.md) | — P2 — Completed damaged/locked documents reopen a finished review decision | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C06-007](code-round-2/06-scan-damaged-locked.md) | — P2 — The completed-capture redirect removes normal receipt actions | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C07-001](code-round-2/07-source-evidence.md) | — P1 — Linked receipt Save ignores all ten fields, and Cancel keeps its draft | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C07-002](code-round-2/07-source-evidence.md) | — P1 — A new transaction draft mutates the saved transaction's evidence link | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C07-003](code-round-2/07-source-evidence.md) | — P2 — Attach ignores the chosen original and succeeds with no file | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C07-004](code-round-2/07-source-evidence.md) | — P2 — Page-two and credit-note Download actions navigate without a file or failure | Implemented and integration-verified within the intake/file scope: [contracts, checks and limits](implementation/integration-intake-files.md). Missing source bytes show recovery; backend/provider processing remains out of scope. |
| [C07-005](code-round-2/07-source-evidence.md) | — P1 — Deleted receipt remains selectable and its original can be reopened through evidence | Implemented and integration-verified within the receipt scope: [contracts, checks and limits](implementation/integration-receipts.md). Transaction/file dependencies remain open in their own items. |
| [C08-001](code-round-2/08-accounts.md) | — P1 — Card payment ignores amount/date and records no linked transfer | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-002](code-round-2/08-accounts.md) | — P1 — Account and child forms save raw fields without creating or editing an account | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-003](code-round-2/08-accounts.md) | — P1 — A cancelled adjustment edit rewrites recorded history | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-004](code-round-2/08-accounts.md) | — P1 — Archive/restore membership does not control new-entry eligibility | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-005](code-round-2/08-accounts.md) | — P2 — Completed November still counts as six unreconciled entries on Accounts | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-006](code-round-2/08-accounts.md) | — P2 — The language selector has no language or formatting effect | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C08-007](code-round-2/08-accounts.md) | — P2 — A completed restore can reopen an archived result for an active account | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C08-008](code-round-2/08-accounts.md) | — P2 — Office supplies scope admits new client income | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C08-009](code-round-2/08-accounts.md) | — P1 — An abandoned card-transfer draft rewrites an existing Euro-account transfer | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-001](code-round-2/09-transaction-editors.md) | — P1 — New and edited transactions never become the saved record | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-002](code-round-2/09-transaction-editors.md) | — P1 — Transfer review/record ignores values and later reads unsaved edits | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-003](code-round-2/09-transaction-editors.md) | — P1 — Harbour split changes OfficeLab; saved allocation has no checkpoint or validation | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-004](code-round-2/09-transaction-editors.md) | — P1 — Child purchase ignores payee/amount and repeated posting overwrites one flag | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-005](code-round-2/09-transaction-editors.md) | — P1 — Record income returns a pre-existing fixed record | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-006](code-round-2/09-transaction-editors.md) | — P1 — Transaction removal misses tagged/day surfaces and scoped details | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-007](code-round-2/09-transaction-editors.md) | — P2 — Cancel leaves discarded transaction edits in the next editor opening | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C09-008](code-round-2/09-transaction-editors.md) | — P2 — Save and Remove location have identical navigation-only behavior | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C10-001](code-round-2/10-transaction-lists-calendar.md) | — P1: Apply filters renders the unfiltered collection, even for the authored default | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C10-002](code-round-2/10-transaction-lists-calendar.md) | — P2: The authored no-match input and Clear recovery use a different search store | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C10-003](code-round-2/10-transaction-lists-calendar.md) | — P1: Bulk review ignores Change/New category and Apply never updates Studio Power | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C10-004](code-round-2/10-transaction-lists-calendar.md) | — P1: Split totals are unchecked, unsaved edits replace saved readback, and Harbour saves OfficeLab's flag | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C10-005](code-round-2/10-transaction-lists-calendar.md) | — P1: Day/tag routes retain deleted entries and omit newly imported movements | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C10-006](code-round-2/10-transaction-lists-calendar.md) | — P2: Accepting latest Eurotrain tags records no decision | Implemented and integration-verified within the filters/bulk/tag scope: [combined checks and limits](implementation/integration-filters.md). Remaining page finishing and other-domain joins stay open. |
| [C10-007](code-round-2/10-transaction-lists-calendar.md) | — P1: Alternate payment routes show obsolete allocation and payable decisions | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C10-008](code-round-2/10-transaction-lists-calendar.md) | — P2: Imported transaction History displays OfficeLab's unrelated audit trail | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C10-009](code-round-2/10-transaction-lists-calendar.md) | — P2: Supplying the dated EUR rate leaves its source transaction claiming the rate is missing | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C10-010](code-round-2/10-transaction-lists-calendar.md) | — P1: Transaction saves checkpoint input but do not change the transaction shown to the person | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C10-011](code-round-2/10-transaction-lists-calendar.md) | — P1: Deleting OfficeLab's receipt also removes Harbour's unrelated receipt doorway | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-001](code-round-2/11-statement-import.md) | — P1 — Alternate confirmations and recovery report uncreated movements | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-002](code-round-2/11-statement-import.md) | — P1 — Undo reports removal while preserving every movement and a contradictory retained record | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-003](code-round-2/11-statement-import.md) | — P1 — Selecting Euro account still reviews and creates GBP movements in Main account | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-004](code-round-2/11-statement-import.md) | — P1 — Correction accepts another or empty date, then imports the fixed 3 November date | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-005](code-round-2/11-statement-import.md) | — P1 — An imported selection changes which record the OfficeLab duplicate link opens | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-006](code-round-2/11-statement-import.md) | — P2 — Preparation choices have no consumer; the worksheet capability has no ordinary doorway | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-007](code-round-2/11-statement-import.md) | — P2 — Save/apply mapping and Cancel do not manage a saved snapshot | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C11-008](code-round-2/11-statement-import.md) | — P2 — Result, history and reopening have no retained batch identity or scope | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-001](code-round-2/12-reconciliation.md) | — P1 — Statement setup accepts values it never reviews or reconciles | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-002](code-round-2/12-reconciliation.md) | — P1 — Reviewing a completed statement permits edits without reopening | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-003](code-round-2/12-reconciliation.md) | — P1 — Statement rows can open a different locally selected record | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-004](code-round-2/12-reconciliation.md) | — P1 — Reconciliation does not consume local ledger changes or repairs | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-005](code-round-2/12-reconciliation.md) | — P1 — Card and EUR Finish have no retained result or account doorway | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-006](code-round-2/12-reconciliation.md) | — P2 — Progress, investigation and account readback disagree | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C12-007](code-round-2/12-reconciliation.md) | — P2 — Reopen accepts a reason but retains no decision history | Implemented and integration-verified within the ledger scope: [contracts, checks and limits](implementation/integration-ledger.md). Cross-domain joins, reporting and layout remain in their own open items. |
| [C13-001](code-round-2/13-invoice-create-lines.md) | — P1 — Saved header/currency choices never become invoice data | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-002](code-round-2/13-invoice-create-lines.md) | — P1 — The two line editors accept different unsaved truths and save neither | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-003](code-round-2/13-invoice-create-lines.md) | — P1 — Invalid inputs can be issued; error pages are disconnected examples | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-004](code-round-2/13-invoice-create-lines.md) | — P1 — Save two-line draft leaves status, deletion and amount history inconsistent | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-005](code-round-2/13-invoice-create-lines.md) | — P2 — Applied filters and no-match recovery have different, disconnected state | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-006](code-round-2/13-invoice-create-lines.md) | — P2 — Authored Back discards the chosen invoice list page and size | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C13-007](code-round-2/13-invoice-create-lines.md) | — P2 — Invoice Switch team recovery returns to a receipt | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-001](code-round-2/14-invoice-design-remainder.md) | — P1 — Save does not consume either retained line's edited values | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-003](code-round-2/14-invoice-design-remainder.md) | — P1 — Create and allocate has no corresponding incoming movement | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-006](code-round-2/14-invoice-design-remainder.md) | — P1 — Route resolution admits the wrong variant and finished steps | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-002](code-round-2/14-invoice-design-remainder.md) | — P1 — Confirming Delete leaves both retained drafts available | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-005](code-round-2/14-invoice-design-remainder.md) | — P1 — Normal sent-invoice reopening requires another send to reach payment | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C14-004](code-round-2/14-invoice-design-remainder.md) | — P2 — Saved invoice notes are omitted from most previews | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-001](code-round-2/15-invoice-issue-delivery.md) | — P1: editable credit amount and reason never reach the credit decision | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-002](code-round-2/15-invoice-issue-delivery.md) | — P1: allocation correction and later payment readback disagree | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-003](code-round-2/15-invoice-issue-delivery.md) | — P1: old issued/issue routes can overwrite a paid or cancelled lifecycle | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-004](code-round-2/15-invoice-issue-delivery.md) | — P1: full credit leaves the customer owing £750 | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-005](code-round-2/15-invoice-issue-delivery.md) | — P1: newly recorded invoice payments have no corresponding local cash entry | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-006](code-round-2/15-invoice-issue-delivery.md) | — P2: all seven invoice-settings inputs are stranded in form state | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-007](code-round-2/15-invoice-issue-delivery.md) | — P2: send/reminder recovery retains an editable form, not a completed reviewed delivery | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-008](code-round-2/15-invoice-issue-delivery.md) | — P2: cancellation promises a retained reason but only caches the input | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C15-009](code-round-2/15-invoice-issue-delivery.md) | — P2: paid INV-013 still appears overdue in its ordinary invoice row | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-001](code-round-2/16-payments-credits-refunds.md) | — P1 — Editable payment/refund choices never become the recorded result | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-002](code-round-2/16-payments-credits-refunds.md) | — P1 — Expense correction is navigation only, even for its default result | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C16-003](code-round-2/16-payments-credits-refunds.md) | — P1 — New payments/refunds lack their promised cash record; a working INV-013 record does not update totals | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C16-004](code-round-2/16-payments-credits-refunds.md) | — P1 — Existing-payment candidates have no retained allocation identity | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-005](code-round-2/16-payments-credits-refunds.md) | — P1 — The approved overage/recovery flow has no ordinary doorway | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-006](code-round-2/16-payments-credits-refunds.md) | — P1 — Allocation unlink recovery and payment readback use inconsistent balances | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-007](code-round-2/16-payments-credits-refunds.md) | — P1 — A credited invoice still appears as collectible debt in Clients | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C16-008](code-round-2/16-payments-credits-refunds.md) | — P1 — New payment flows can still write to archived Main account | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-001](code-round-2/17-suppliers.md) | — P1 — payment review and commit ignore entered amount and date | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C17-002](code-round-2/17-suppliers.md) | — P1 — unlink recovery produces contradictory balances and false Paid | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C17-003](code-round-2/17-suppliers.md) | — P1 — deleting OfficeLab retires Harbour Cafe's unrelated document | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-004](code-round-2/17-suppliers.md) | — P1 — supplier creation and editing never create or update a supplier | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C17-005](code-round-2/17-suppliers.md) | — P2 — supplier document readback ignores current receipt state | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-006](code-round-2/17-suppliers.md) | — P2 — confirming merge is indistinguishable from leaving it unfinished | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-007](code-round-2/17-suppliers.md) | — P2 — saved supplier defaults are only unsaved field retention | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-008](code-round-2/17-suppliers.md) | — P2 — existing and new payments lose cash/allocation identity | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C17-009](code-round-2/17-suppliers.md) | — P2 — picker search/selection and legacy no-match recovery stop at fields | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C17-010](code-round-2/17-suppliers.md) | — P2 — payables Due choices have no filtering semantics | Implemented and integration-verified within the business scope: [contracts, checks and limits](implementation/integration-business.md). Ledger and supplier-association joins remain in their own open items. |
| [C18-001](code-round-2/18-schedules-templates.md) | — P1 — visible pause decisions and list state still contradict reopening | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-002](code-round-2/18-schedules-templates.md) | — P1 — saving Studio rent silently repairs the unrelated software schedule | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-003](code-round-2/18-schedules-templates.md) | — P1 — recurrence fields and saves do not create or update the reviewed schedule | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-004](code-round-2/18-schedules-templates.md) | — P1 — Resume ignores the missed-entry decision | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-005](code-round-2/18-schedules-templates.md) | — P1 — missed-entry Save records nothing and remains repeatable | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-006](code-round-2/18-schedules-templates.md) | — P1 — Save template changes no template record or directory | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-007](code-round-2/18-schedules-templates.md) | — P1 — Use template does not apply its defaults or preserve its source task | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-008](code-round-2/18-schedules-templates.md) | — P2 — invalid schedule recovery is detached from the form and never validates its correction | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C18-009](code-round-2/18-schedules-templates.md) | — P2 — View generated entries drops the selected schedule's scope | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C18-010](code-round-2/18-schedules-templates.md) | — P2 — schedule no-match Search is omitted from the new search adapter | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-001](code-round-2/19-reports-preferences.md) | — P1: category drafts cross record identities and archive reviews identify the wrong record | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-002](code-round-2/19-reports-preferences.md) | — P1: seeded category saves and two archive paths still only navigate | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-003](code-round-2/19-reports-preferences.md) | — P1: report period and currency never reach a report, source list or retry | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C19-004](code-round-2/19-reports-preferences.md) | — P1: new local cash entries never change report totals, categories, balances or activity | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C19-005](code-round-2/19-reports-preferences.md) | — P2: repaired Office supplies drill-down includes unrelated new movements | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C19-006](code-round-2/19-reports-preferences.md) | — P2: all eleven analysis inputs are ignored by Preview and Save | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C19-007](code-round-2/19-reports-preferences.md) | — P2: saved reporting preferences have no consumers | Implemented and verified within the report scope: [integrated source, checks and limits](implementation/integration-reports.md). Home/export/agent consumers and final accountant review remain open. |
| [C19-008](code-round-2/19-reports-preferences.md) | — P2: ordinary tag creation always claims November was saved | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-009](code-round-2/19-reports-preferences.md) | — P2: successful rate correction disagrees with its owning list and chart | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-010](code-round-2/19-reports-preferences.md) | — P2: invalid dated rates can save non-finite report amounts | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C19-011](code-round-2/19-reports-preferences.md) | — P2: mailbox reconnect/check never leaves the initial expired state | Implemented and integration-verified within the settings scope: [contracts and limits](implementation/settings.md). Ledger aggregation and dependent consumers remain open below. |
| [C20-001](code-round-2/20-agents-scenarios.md) | — P1 — ordinary file creation is permanently running | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-002](code-round-2/20-agents-scenarios.md) | — P1 — export scope, format and records never become the request | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-003](code-round-2/20-agents-scenarios.md) | — P1 — Download file only changes routes | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-004](code-round-2/20-agents-scenarios.md) | — P1 — saved local agent access never gates an action | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-005](code-round-2/20-agents-scenarios.md) | — P1 — receipt proposal ignores the actual checkbox selection | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-006](code-round-2/20-agents-scenarios.md) | — P1 — category approval changes a flag but leaves the saved category | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-007](code-round-2/20-agents-scenarios.md) | — P1 — edited send/reminder content never becomes a sent decision | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-008](code-round-2/20-agents-scenarios.md) | — P2 — report conversation describes a superseded report | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-009](code-round-2/20-agents-scenarios.md) | — P2 — conversation recovery changes actor or reuses an old task | Open: pinned-code reproduction integrated; implementation and browser verification required. |
| [C20-010](code-round-2/20-agents-scenarios.md) | — P1 — Xero approval has no retained source/request/completion | Open: pinned-code reproduction integrated; implementation and browser verification required. |
