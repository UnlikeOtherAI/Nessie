# Business record implementation

The business domain now commits identified invoice and supplier records. Invoice
drafts, reviewed payments, allocations, credits and reviewed messages have
separate lifecycles. An allocation references a retained ledger movement;
removing or moving that allocation does not remove or recreate cash.

## Ownership and source

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-d90d7ffb`.
- Branch: `t3/finance-business-records`.
- Required and verified clean starting revision:
  `a7fc3f39f6b78f5c4f119d01f241f4ca16827b98`.
- The final pushed revision is reported by the implementer and recorded in the
  external `results.json`. Earlier local browser receipts used the base revision
  with this worktree's uncommitted implementation; they are not base screenshots.
- Maxis performed the work and checks. Its observed CPU load was 45% before
  dependency installation and 18% at a later checkpoint. Dependencies were
  installed in this tree with `pnpm install --frozen-lockfile --ignore-scripts
  --prefer-offline`; its executor submodule was initialized locally.
- Read the repository, UI design, navigation, overlay, native shell, testing,
  focused-gate, Finance and implementation ownership instructions. Fetched Unslop
  before prose. Consulted reports 13–17, the business benchmark report and their
  linked layout findings. Read actual immutable RIO create-invoice code at
  `8ab43b823902270d9e891396360b607b0309c3e1` and ezBookkeeping transaction code at
  `ec335702d633074e8963a9a7e81123c910d73992`; neither upstream was run or modified.
- No delegation, other checkout edits, financial API, provider call, API/database
  server, full project build/typecheck, admin production bundle or native work.
  ChatterBox tools were not exposed in this session.

## Record contracts

`business-model.ts` owns `BusinessRecords`, `Invoice`, `InvoiceLine`, `Supplier`,
`Allocation`, `SettlementDraft` and `Delivery`. The only committed business
authority is `session.records.business`. `invoiceDraft` and `supplierDraft` are
editor drafts. `preview` and `settlement` are reviewed snapshots. Ordinary generic
screen fields retain pending payment, settings, filter and message input until
their explicit commit. Authored financial booleans are derived output for legacy
visibility bindings, not inputs to settlement calculations.

- `selectInvoice(session, id)` accepts `inv012`, `inv013`, `inv014`, `inv015`.
  INV-015 is the fixture's editable invoice across its standard/design/remainder
  routes. A changed reference does not change its identity. These are the finite
  authored records, not a new unlimited invoice service.
- `invoiceTotals(invoice)` returns integer minor-unit `net`, `tax`, `total`.
  Decimal quantities use integer arithmetic for rounding. Supported currencies
  are GBP, EUR, USD and CZK, all with two minor units here. Saving changes the
  entered invoice currency; it performs no exchange-rate conversion.
- `settlements(session, recordId)` returns minor-unit `total`, `paid`, `refunded`,
  `credit`, `due`, `refundable` and the retained allocations. It accepts invoice
  IDs, `sp224` and `cn1082`. Reporting/home consumers should use these selectors,
  not sample strings or old state flags. Cash amount and allocation amount are
  separate: an £800 movement can retain a £500 allocation and £300 unallocated.
  `movementAllocationBalance(session, movementId)` derives `cash`, `allocated`
  and `unallocated` minor units directly from that movement and its allocations.
- `selectSupplier(session, id)` reads the saved profile and committed category,
  currency and tax defaults. Supplier IDs include `office`, `eurotrain`, `power`,
  `cafe`, `office-duplicate` and newly created `supplier-N` IDs. The duplicate's
  `mergedInto` retains the finite merge decision and its original profile.
- `commitSettlement(session, draft)` in `business-settlement.ts` validates and
  commits once by operation ID. A new entry uses **only** the existing
  `additionalLedgerMovement(session, movement)` writer. Existing candidates
  reference `movementId` and change only the allocation.
- `reallocateBusinessPayment(session, allocationId, targetInvoiceId, amount)`
  retains both allocation and movement IDs, checks currency, available cash and
  destination balance, and leaves unused cash unallocated. Repeating the same
  allocation has no additional effect. A payment supporting an already recorded
  refund cannot be detached and make that refund inconsistent.
  Allocating cash left after a partial reallocation creates a separate retained
  allocation ID referencing the same movement; it does not overwrite the other
  invoice's allocation.
- `businessFieldValues` / `setBusinessField` connect the existing form renderer
  to the typed drafts. `invoiceFieldErrors` uses the existing `FormField` error
  wiring. `reduceBusinessRecord` accepts the pre-command session for scoped team
  recovery; unrelated pending fields survive the older shared discard action.

Canonical candidate cash IDs are `oak012`, `oak014-original`, `oak014-existing`,
`oak014-overage`, `oak013-existing`, `power-sp224a`, `power-sp224b`,
`oak-refund450`, `oak-refund1200`, `office-refund`. New movement IDs equal their
operation ID, such as `new-payment_new_013-1`, `new-supplier_pay_new-1` and
`variant-payment-1`. An allocation contains `recordId`, `movementId`, minor-unit
`amount`, `kind` and `linked`. Cash remains solely in `records.movements`.

Supplier picker selection returns the chosen ID in
`fields[origin + ':business-supplier-id']`, plus the pending supplier name in the
existing receipt field (`input_286` or reviewed-editor `input_375`). The receipt
domain must consume that ID when it commits its own association. Supplier
defaults are available through `selectSupplier`; no reviewed receipt is rewritten.

## Implemented findings and ordinary doorways

| Findings | Result |
| --- | --- |
| C13-001/002/003/004, C14-001/002/004, 03-005/009 | Invoices → New/Edit/lines commits headers, currency, notes, retained lines and totals. Invalid dates, quantities and amounts reject Save/Issue with retained inputs and field errors. Preview reads the chosen draft snapshot. Delete/restore and discard use the owning invoice checkpoint. |
| C13-005/006/007 | Invoice filters use committed records; accepted no-match aliases return to the real list. Detail Back retains page/limit. Business team-recovery keeps its record origin and scopes Save/Discard. Customer picker search consumes its field. |
| C14-003/005/006, C15-003/005/008/009 | Variant issue/send/payment uses the same invoice; ordinary sent/issued reopening has payment access. Cash is retained once. Stale issue/save/cancel routes cannot cancel or rewrite a paid invoice. Cancellation retains its reason. Paid INV-013 reads Paid in Invoices and Clients. |
| C15-001/002/004/007, C16-001/004/005/006/007, 03-001/002/003/006 | Entered payment/refund amount/date/account, reviewed credits/reasons and immutable sent messages drive readback. Existing candidates are retained cash identities. Overages have an ordinary payment doorway. Allocation correction uses the selected allocation; reallocation is confirmed. Clients uses collectible/refundable balances from the same records. Uncertain delivery without a retained sent outcome returns to review rather than inventing success. |
| C15-006 | All seven invoice settings commit. Document review consumes issuer/payment fields; New uses a changed prefix/next number, and issuing advances that number once. Issued documents retain their issuer snapshot when settings change later. |
| C17-001/002/004/008/009/010, 03-004/008 | Supplier create/edit validates and retains profiles. Cancel restores saved data. New and existing supplier payments retain distinct cash identities and allocated amounts; every bill/payable summary derives its balance. Existing cash pickers, receipt supplier selection, retained OfficeLab refund linking and due choices work through ordinary doors. |
| C17-006/007, business portion of C17-005 | Merge decisions and supplier defaults commit and cancel correctly. OfficeLab totals read the saved office receipt; Eurotrain's ready doorway follows its local completion state. Receipt identity/membership integration remains below. |

These are implementation dispositions, not permission to close cross-domain
delivery rows without their integration checks. The coordinator owns delivery.md
and shared guide/README changes.

## Focused verification

- `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_pure_tests`
  exported for `pnpm exec turbo run test:finance-session --filter=@nessie/admin
  --concurrency=2`. This is a pure-state suite; **no database coverage** is claimed.
  The final focused suite passes **47 tests**, including **24 business tests**.
- Focused ESLint covers owned domain modules, changed shared wiring, tests and
  local browser scripts. A standalone strict TypeScript check covers
  `business-record.ts` and the domain test graph, not the admin project.
- `pnpm lint:translations`, `pnpm lint:navigation-surfaces`, `git diff --check`
  and `node admin/scripts/finance-mock-source.mjs --check` verify translations,
  navigation contracts and all 547 desktop / 547 phone source entries.
- `business.mjs` plus `business-recovery.mjs` runs the actual fixture menu and
  shared controls in **headless Chrome** at **1280×900 and 390×900**. It checks
  saved £312 line arithmetic, invalid quantity recovery, delete-dialog Cancel,
  delete/restore, discard, issue/keep-draft, retained sends, entered partial
  payment, cross-invoice reallocation, supplier validation/create/edit/cancel,
  defaults, partial supplier payment, unlink-dialog Cancel/unlink/relink,
  partial credit and refund, page return, team recovery, both retained-line
  lifecycles, EUR preview, issuer settings, reminder, cancellation reason,
  merge/keep-separate, supplier creation from a receipt picker, existing incoming
  and outgoing cash allocation, and supplier credit-note refund linking.
  The completed 48-state replay covers the ordinary overage doorway and empty
  Overdue payables choice. The final replay also exercises creating a new draft
  after deletion; its exact revision, state count and outcomes are in `results.json`.
- The server resolves only this tree's source dependencies and uses admin 6655;
  API 6654 remains unused. It verifies served HTML contains `@vite/client`, then
  closes its server/browser in `finally`. The browser asserts no `/api/` requests,
  no runtime errors and no document overflow in captured states.
- Evidence: `D:/BuildArtifacts/nessie/finance-completeness-20261107/implementation/business`.
  `results.json` records the exercised revision and screenshot state/width pairs;
  `browser.log` records the run outcome. Screenshots are outside Git. Base/after
  PR pairs remain coordinator work; these captures are implementation evidence.

## Shared edits and integration dependencies

Shared edits are limited to the business domain: `finance-records.ts` imports and
initializes `BusinessRecords` and canonical candidate movements, removes the
unused global `invoiceNotes`, and adds `FinanceCommand.businessListRoute`;
`finance-transition.ts` supplies the pre-command session to the business reducer;
`FinanceMockScreen.tsx` supplies domain field values/errors, localized action
labels and invoice-list origin; `mock-types.ts` adds optional `fieldErrors` and
`MockFields.tsx` passes them to the existing form primitive. `FinanceRecordActions`
owns the business confirmations and allocation controls. The existing session
test now counts imported IDs rather than all seeded cash and follows the real
review prerequisite before confirming a new payment. Historical pinned probes
and generated source data are unchanged.

Remaining integration requirements are explicit:

1. **Ledger: C16-002, C16-003 and the integration part of C16-008.** Expense
   correction belongs to the ledger worker. Account/report totals and old authored
   cash rows must consume the canonical movement map without adding duplicate
   representations of the ten candidate IDs. New payments currently admit only
   the authored active Main account in GBP, checking `state.main_archived`;
   additional accounts/currencies are refused. Bind this guard to the ledger
   worker's typed account selector when integrated. Ledger deletion must retire
   dependent allocations through a coordinated policy, not silently leave paid
   balances with a missing movement.
2. **Receipts: C17-003, remaining C17-005/006/007 and picker integration in
   C17-009.** OfficeLab deletion must not retire Harbour's `receipt_ready` alias.
   Receipt identity, supplier membership, duplicate exclusion and currency totals
   must come from the receipt worker's selectors. Replace the current narrow
   `records.office` supplier projection with that interface, consume the selected
   supplier ID on receipt commit, and apply committed defaults only to new receipt
   drafts. No second receipt authority was added here. The retained finite merge
   decision must be joined to those document ownership references.
3. **Reporting/home:** consume minor-unit `invoiceTotals` and `settlements`, and
   distinguish obligations, allocated cash, refunds and unallocated cash. A new
   cash record does not establish that the old summary/report projections have
   been repaired. Retain the original source pin audits as historical evidence.
4. These checks do not establish live SSO/team changes, financial backend/provider
   behavior, actual email/PDF delivery, native installation or Czech/UK statutory
   accounting readiness. The independent missing-feature/accountant review comes
   after integration.

Self-review checked explicit identity, committed-versus-pending readback,
idempotence, validation/recovery, cross-record mutation, source parity, shared
forms/table/paging/header/Help/overlay use and translated Nessie controls. Browser
verification found and fixed a supplier-control ID collision and same-screen
confirmation selection reset; both have regression coverage. No other worker's
reducers, delivery ledger or shared guide was edited.

The final deletion/cash review also added regressions for New after draft
deletion, retirement of deleted draft previews, an independent supplier credit
surviving purchase deletion, and allocation of cash left after moving a partial
allocation. A deleted draft becomes editable only through New or Restore; old
draft document aliases remain retired until that explicit action.
The ordinary numbering/Clients follow-up also caught a saved settings field
masking the advanced next number. Settings Save/Back now retire only that editor's
pending fields, so reopening reads the committed counter and cannot reset it
when a later issuer edit is saved.
