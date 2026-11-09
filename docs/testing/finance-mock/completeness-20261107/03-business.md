# Finance completeness review: invoices, suppliers and payments

The review found nine gaps: five P1 continuity defects and four P2 recovery/copy/metadata gaps. These are frontend findings. No financial provider operation or persistence layer is requested.

| Order | ID | Severity | Change needed |
| --- | --- | --- | --- |
| 1 | 03-001 | P1 | Retain INV-013 payment completion. |
| 2 | 03-002 | P1 | Project current invoice state through Clients. |
| 3 | 03-008 | P1 | Expose the newly recorded supplier payment in the ledger. |
| 4 | 03-003 | P1 | Retain the reconciled invoice-send outcome. |
| 5 | 03-004 | P1 | Retain the supplier credit-note refund allocation. |
| 6 | 03-005 | P2 | Add scoped draft discard/delete recovery. |
| 7 | 03-006 | P2 | Add incorrect-payment allocation recovery. |
| 8 | 03-007 | P2 | Remove remaining business implementation copy. |
| 9 | 03-009 | P2 | Represent invoice-specific notes. |

## Revision and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-5a21f64d`.
- Branch: `t3/audit-finance-business-flows`.
- Initial HEAD, product base and exercised product revision: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- The coordinator's integration branch is `fix/finance-completeness-20261107`; its documentation seed `48d9b5669a` is not in this owned checkout. No checkout was switched, reset or created.
- Environment: Windows 11 Maxis, installed Google Chrome, headless, English, 1280×900 and 390×900. Reserved Vite port 6535; unused API placeholder 6534. Both ports were free before the run.
- Evidence directory: `D:\BuildArtifacts\nessie\finance-completeness-20261107\03-business`. Screenshots, accessibility snapshots and `results.json` stay outside Git.
- Read-only RIO checkout: `C:\Users\ondre\Projects\receiptsinorder.com`; all inspection used `git show 8ab43…:<path>`, never checkout working files.
- Read-only ezBookkeeping bare cache: `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107\.artifacts\benchmarks\ezbookkeeping.git`; all inspection used `git --git-dir=<cache> show ec335…:<path>` or `ls-tree`.
- No ChatterBox board tools were exposed. Maxis resource check before installation: 26% CPU, approximately 19.5 GiB free RAM; before browser work CPU was 40% with 14 GiB free. Dependencies were installed into this worktree with `pnpm --filter @nessie/admin... install --frozen-lockfile --ignore-scripts` after initializing its own executor submodule. No borrowed `node_modules` or junctions.

The UI design skill and the Unslop skill fetched from `UnlikeOtherAI/nessie-skills` were read. The existing Finance fixture is used with source aliases in the owned audit subtree to avoid building workspace packages. Those aliases map the real client, schema, protocol and billing source files; they do not stub financial behavior. No product source, generated Finance JSON, CI wiring, native inputs, database or provider state was changed.

The user's later instruction removes user-facing mock/prototype disclaimers and review controls. Their removal is accepted. Missing banners, reset buttons and review catalogs are **not** findings. Finding 03-007 records business-content copy still present in this baseline for the coordinator's cleanup, not a request to restore any control.

## Benchmark limits and capability map

Only these pins are authoritative here:

- RIO `8ab43b823902270d9e891396360b607b0309c3e1`.
- ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992`.

RIO has real invoice API source for list/detail/create/update/mark-paid/draft-delete. Its outbound invoice frontend is unfinished: [CreateInvoicePage.tsx:35–55](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L35-L55) simulates submission; [InvoiceDetailPage.tsx:17–19,40–64](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/InvoiceDetailPage.tsx#L17-L64) uses a null invoice and TODO saves; [CustomersPage.tsx:33–34](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L33-L34) has an empty placeholder dataset. This audit does not promote those placeholders into verified upstream GUI capabilities.

ezBookkeeping's [transaction model:23–28](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28) contains balance modification, income, expense and transfer. Its tree contains no invoice/supplier/customer/payment-allocation module by those names. It supplies the ledger/edit/delete/evidence comparison, not an invoice receivables subsystem. Neither upstream was executed in this review.

| Capability | Pinned upstream receipt | Authored Nessie surface and doorway | Classification / evidence |
| --- | --- | --- | --- |
| Invoice list, status/date/customer search and detail | [RIO API:68–139](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L68-L139), [detail:142–197](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L142-L197) | Finance → Invoices → row; Filters | Entry/detail executed. Search/filter controls inspected in source only; arbitrary filtering is a documented curated outcome, not claimed as a real query engine. |
| Customer selection and existing customer ownership | [RIO customer columns/row:41–94](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L41-L94) is placeholder UI | New invoice → Change customer → Clients; invoice → Open customer | Doorways exist. Customer lifecycle projection is defective: 03-002. No new CRM requirement. |
| Create/save/edit draft, reference, dates, currency and tax | [RIO API:200–294](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L200-L294), [update:313–385](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L313-L385) | Invoices → New invoice; draft → Edit draft | Authored draft save executed; inputs and editing source-inspected. Arbitrary calculated records/persistence excluded by the approved engineering contract. |
| Multiple lines, removal, retained net/tax and PDF preview | [RIO detail lineItems:154–159,196](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L154-L196); API create accepts totals rather than authored line operations | New invoice → Add invoice line; remove line → draft → issue → PDF → send → payment | Two-line £510 net/£90 VAT/£600 gross and retained handbook £60/£0 tax path executed. Opposite retained-design variant inspected in source only. No generic catalogue or dynamic pricing requirement. |
| Draft deletion/discard | [RIO API:440–462](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L440-L462) | Draft invoice owns it; missing in-context action | Concrete frontend recovery gap: 03-005. |
| Per-invoice notes | [RIO notes field:232–239](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L232-L239), [API notes update:377–379](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L377-L379) | New/edit draft and preview | Benchmark-derived frontend gap: 03-009; no equivalent authored field. |
| Issue, preview, authored Back and unpaid cancellation | [RIO statuses:11](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L11), [update status:337–342](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L337-L342) | Draft → Issue invoice; issued → Preview / Cancel invoice | Executed issue/preview/Back, cancellation recovery and retained cancellation. |
| Reviewed send, rejected mailbox and uncertain response | No equivalent verified upstream send implementation claimed; RIO submission is the TODO cited above | Issued → Ask agent to send invoice → reviewed request; failure/recovery examples | Normal send and reconnect path executed. Lost-response reconciliation defect: 03-003. Real mail/provider delivery excluded. |
| Partial payment and invoice/account separation | [RIO partial status:11,47–60](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L11-L60); [ez create/modify amounts:164–196](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L196) | INV-014 → £450 payment; Record payment → existing/new | Existing partial balance and completion executed. No requirement to compute arbitrary partial amounts. New-payment ledger continuity defect: 03-008. |
| Existing allocation versus new movement | [ez transaction types:23–28](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28); no upstream invoice-allocation subsystem claimed | Invoice/supplier bill → Record/link payment → review | Existing INV-014 completion and both INV-013 / supplier options executed. INV-013 loses completion: 03-001. |
| Overpayment £800 receipt / £750 allocation / £50 remainder | No equivalent upstream allocation UI claimed; ez amount model above distinguishes an actual movement | Overpayment scenario → Review allocation → invoice/history | Executed; actual £1,250 total receipts and £50 unallocated retained. Fixed documented scenario is sufficient. |
| Reverse/unlink incorrect payment | [ez delete UI:425–429](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L425-L429), [confirmed deletion:1083–1107](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1083-L1107) | Payment detail owns it; linked account/invoice are present, correction doorway absent | Concrete frontend recovery gap: 03-006. A refund is a different event; no bank reversal API requested. |
| Credit a partly paid invoice; retain original payment; link existing refund | No equivalent RIO/ez invoice credit subsystem claimed; their invoice statuses / ledger types are cited above | INV-014 → Credit or cancel → credit review → customer refund | Executed £1,200 credit against partly paid invoice and linked £450 refund; original payment retained, repeated refund hidden. |
| Full credit after payment; record refund | Same benchmark boundary | Paid invoice → Credit/refund → full credit → new refund | Executed with overpayment; original receipts and £50 excess remain, repeated refund hidden. Existing full refund variant source-inspected only. |
| Supplier list, document history and defaults | [RIO SupplierDetailPage.tsx:41–48,642–645](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L41-L48), [document hook:14–18](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/hooks/useSupplierDocuments.ts#L14-L18), [tax defaults:499–539](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L499-L539) | Finance → Suppliers → OfficeLab → Receipts / Defaults | List/document doorway executed. Defaults tab, save and merge confirmation source-inspected; no claim of dynamic supplier mutation. |
| Supplier obligation, exact source and independent document/payment status | [RIO supplier documents hook:14–18](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/hooks/useSupplierDocuments.ts#L14-L18); ez ledger type model above | Suppliers → Studio Power → SP-224; Receipts → unpaid invoices; bill → Original and reviewed fields | Executed exact SP-224 source identity and £200 net / £40 tax / £240 gross; document remains Ready independently of £140 due / Paid. |
| Supplier existing/new payment retention and no second obligation | Same document/ledger boundary | SP-224 → Record or link payment → existing or new £140 | Both routes executed; Paid retained and repeated payment action disappears. New cash row is missing: 03-008. No real money movement requested. |
| Supplier credit note, original purchase and refund link | [RIO invoice details include source pages/line items:150–196](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L150-L196); [ez pictures:393–420](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L393-L420) | OfficeLab → CN-1082 → original / Link refund | Exact credit source executed. Refund allocation has no retained outcome: 03-004. |
| Read-only/team/rollout boundaries | Upstream identity architecture is not copied | Shared receipt scenario; Nessie selected-team shell and superuser flag | Read-only original/Back executed; source confirms restricted menu has no invoice/payment doors. Live UOA, native wrappers and production entitlements not exercised. |

Additional upstream differences were checked rather than silently counted as present. RIO's [online/confirmed/requires-review supplier controls and strict/variable/user-selected billing policy:552–625](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L552-L625) have no authored business-flow equivalent. Their automatic supplier classification and billing-currency enforcement are backend receipt-policy work outside this mock; the authored expected-currency/tax suggestions do not claim that engine. RIO's [custom VAT registration/rate controls:505–539](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L505-L539) are represented only by curated tax-treatment choices here, not an arbitrary tax-policy calculator. RIO's supplier forwarding setup belongs to existing email intake/Apps, not a second supplier mailbox-login flow. ez transaction comments, tags, pictures and geographic metadata remain transaction-owned capabilities ([transaction request:164–179](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L179)); no separate invoice metadata or CRM subsystem is inferred from them. Provider subscription/settings duplication, actual document exports, native clients and identity/password systems are explicitly excluded.

## Findings

Severity: P1 means the illustrated business result contradicts another reachable state; P2 means a missing recovery capability or leftover user-facing implementation copy. These do not describe a proven monetary loss: the fixture has no backend.

### 03-001 · P1 · INV-013 forgets both completed payment paths

**Home/doorway:** Finance → Invoices → INV-013 → Record payment.

**Evidence:** RIO retains [payment status/date on the invoice:337–342,409–437](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L337-L437). Authored [payment_review_013.yaml:90–99](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/payment_review_013.yaml#L90-L99) and [payment_link_013.yaml:78–85](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/payment_link_013.yaml#L78-L85) only navigate. [invoice_013_paid.yaml:74–88](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_013_paid.yaml#L74-L88) announces zero remaining, but [invoice_overdue.yaml:79–124](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_overdue.yaml#L79-L124) is unconditional.

**Reproduce:** Open INV-013 from Invoices; Record payment; either review/create the £300 entry or inspect existing transactions/link the £300 entry; observe Paid/£0 remaining; Back to invoices; reopen INV-013. Expected: retained Paid and no further payment action. Observed: overdue £300 and Record payment return.

**Receipts:** `013-new-paid-<width>.png`, `013-existing-paid-<width>.png`, `03-001-new-list-<width>.png`, `03-001-new-reopen-<width>.png`, corresponding existing-path files and `results.json`.

**Fix/classification:** In-scope local state continuity. Add one retained INV-013 lifecycle and use it for list, detail and Clients destinations; completion should be idempotent in the fixture. No server or payment-provider work. Both desktop/phone source definitions share the missing transition.

### 03-002 · P1 · Clients reopens stale invoice lifecycles

**Home/doorway:** Existing Clients → Oak & Co; reached from Invoices → Open customers in Clients or invoice → Open customer.

**Evidence:** The benchmark customer row is intended to report [outstanding balance and open invoices, RIO CustomersPage.tsx:60–94](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L60-L94), but its dataset is a TODO, not verified behavior. Nessie's authored [clients_customer.yaml:86–181](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/clients_customer.yaml#L86-L181) hardcodes £750 outstanding for INV-014 and Draft/`invoice_draft` for INV-015. The real illustrated issued surface has [sent-state and payment actions, invoice_issued.yaml:74–176](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued.yaml#L74-L176).

**Reproduce:** (1) Complete INV-014's existing £750 allocation; reopen it to confirm Paid; return through Invoices → Open customers in Clients → Oak & Co. The row still owes £750. (2) Save/issue INV-015; Open customer; INV-015 says Draft · consulting; selecting it opens an editable draft with Issue invoice again. Expected: the existing customer doorway uses the same current lifecycle and line variant as Invoices.

**Receipts:** `03-002-customer-paid-summary-<width>.png`, `03-002-customer-issued-summary-<width>.png`, `03-002-customer-issued-destination-<width>.png`.

**Fix/classification:** In-scope state projection and doorway reuse. Reuse the invoice state/destination selection already used by the Finance list; do not build another customer surface or identity store. Include partial/paid/credited/refunded/cancelled and retained-line variants.

### 03-003 · P1 · Lost-send reconciliation contradicts the invoice

**Home/doorway:** Issued INV-015 → Ask agent to send invoice → Delivery response lost → Check existing outcome.

**Evidence:** No equivalent completed upstream email-sending capability is asserted; [RIO create frontend:35–55](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L35-L55) is a TODO. This is an authored Nessie recovery promise: [invoice_delivery_uncertain.yaml:53–75](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_delivery_uncertain.yaml#L53-L75) opens `agent_sent` without updating state, while the ordinary [agent_send.yaml:90–99](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/agent_send.yaml#L90-L99) sets `invoice_015_sent`. [invoice_issued.yaml:74–92](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued.yaml#L74-L92) reads that flag.

**Reproduce:** Issue draft; Ask agent to send invoice; Delivery response lost; Check existing outcome; observe the sent confirmation; Return to invoice. Expected: sent lifecycle. Observed: Issued · not sent. Normal Send this message correctly marks it sent, so the recovery path is inconsistent.

**Receipts:** `send-existing-outcome-<width>.png`, `03-003-send-recovery-<width>.png`, `supported-normal-send-<width>.png`.

**Fix/classification:** In-scope curated recovery transition. Record the reconciled sample outcome on its existing request and make Back return to the same sent invoice. Do not implement a mailbox or resend provider operation.

### 03-004 · P1 · Supplier credit-note refund linking has no result

**Home/doorway:** Suppliers → OfficeLab → CN-1082 → Link refund transaction.

**Evidence:** ez distinguishes actual [income/expense transactions, model:23–28](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28); RIO retains source [pages/line items in invoice readback:150–196](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L150-L196). Neither is claimed to implement this allocation UI. Authored [refund.yaml:74–101](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/refund.yaml#L74-L101) says the refund reduces the category once, but its action only navigates. [credit_note.yaml:123–141](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/credit_note.yaml#L123-L141) always offers linking again.

**Reproduce:** Open CN-1082; inspect original; return; Link refund transaction; leave the illustrated OfficeLab +£12 entry selected; Link refund. Expected: visible linked result identifying that transaction and original OL-1082, with repeated allocation prevented. Observed: unchanged credit note and the same Link refund transaction action, indefinitely repeatable.

**Receipts:** `supported-credit-original-<width>.png`, `03-004-supplier-refund-<width>.png`.

**Fix/classification:** In-scope retained local refund link and history. Preserve the existing cash entry once; do not create a second receipt, expense or provider refund. No actual double posting occurred in this backend-free fixture; the missing result makes the claimed once-only behavior unreviewable.

### 03-005 · P2 · Saved drafts have no scoped discard/delete recovery

**Home/doorway:** Invoices → INV-015 draft; a discard/delete action is missing on that owning detail.

**Evidence:** [RIO API:440–462](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L440-L462) deletes only drafts and rejects issued invoices. Authored [invoice_draft.yaml:74–134](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_draft.yaml#L74-L134) offers Edit, Preview and Issue; [invoice_new.yaml:227–261](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L227-L261) offers Save draft / Preview. Neither has scoped deletion or an edit-discard checkpoint.

**Reproduce:** Open/save the INV-015 draft; inspect all its actions; Edit draft and return with authored Back. There is no way to discard just this draft or restore its last saved fields. Expected: a draft-specific recovery, without changing other records. The removed global reset is not an acceptable product recovery and is not requested back.

**Receipts:** `03-005-draft-discard-<width>.png`; source inventory of invoice screens.

**Fix/classification:** Benchmark-derived frontend gap, not a lost authored screen. Add a scoped local discard/delete confirmation and list result; keep issued cancellation/credit separate. Arbitrary draft persistence and API deletion remain excluded. The browser confirms the absent doorway; it cannot execute a nonexistent recovery.

### 03-006 · P2 · An incorrect payment allocation cannot be corrected

**Home/doorway:** Invoice → payment row → payment detail. Supplier payments have the same missing correction door.

**Evidence:** ez exposes [Delete in editable transaction view:425–429](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L425-L429) and [confirmation/error recovery:1083–1107](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1083-L1107). It is not an invoice-allocation reversal model. Authored [invoice_payment.yaml:74–124](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_payment.yaml#L74-L124) only links back to invoice/account. Source inspection of `supplier_payment`, `payment_*`, `invoice_*` finds no unlink/reverse/correct-allocation action. The Transactions and account invoice-payment rows reopen this same detail.

**Reproduce:** Open INV-014's original £450 payment from its invoice, or its Transactions row; inspect detail; View account; reopen the same payment. No allocation correction or applicable transaction editor is reachable. Expected: undo the mistaken association while retaining genuine cash, or explain the permitted dated correction if locked. A customer refund is not correction of a mistaken allocation.

**Receipts:** `03-006-payment-reversal-<width>.png`; authored source above.

**Fix/classification:** Benchmark-derived, explicitly assigned frontend recovery gap. Add a reviewed local unlink/correction scenario with before/after invoice balance and unchanged bank-entry identity; do not add real money reversal or hard-delete original evidence. Browser evidence proves the missing door, not a runtime implementation failure.

### 03-007 · P2 · Business content still exposes implementation copy

**Home/doorway:** Invoices → New invoice; invoice → Preview; Preferences → invoice settings; Suppliers/Receipts → unpaid invoices after SP-224 completion.

**Evidence:** RIO's ordinary invoice fields are customer/issuer/dates/totals ([CreateInvoicePage.tsx:108–148](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L108-L148)); no matching mock disclaimer is required by that upstream contract. Baseline authored [invoice_new.yaml:264–267](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L264-L267) says “This sample also includes…”; [payables.yaml:142](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/payables.yaml#L142) says “in this sample”. [invoice_issued_preview.yaml:79–83](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued_preview.yaml#L79-L83) and `invoice_preview` show `GB SAMPLE 001` / `SAMPLE ACCOUNT — not payable`; [invoice_settings.yaml:86–99](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_settings.yaml#L86-L99) seeds the same copy. `clients` also says “Existing Clients section. Finance uses these customer records.”

**Reproduce:** New invoice; read the content under the save actions; Preview invoice; inspect issuer/payment details. Source-inspect the paid payables empty state and invoice settings. Expected per the user's correction: ordinary financial content without implementation narration. Observed baseline still includes the phrases above.

**Receipts:** `business-copy-detail-<width>.png` brings the below-fold copy into view; `03-007-business-copy-<width>.txt` retains the whole form inventory. Settings/payables/Clients examples are source inspection only.

**Fix/classification:** In-scope copy cleanup already being implemented by the coordinator. Remove narration or replace the data with neutral fictional field values; keep internal fixture names and truthful engineering scope. Do not count the global banner/reset/catalog removal as a regression. Recheck these examples against the coordinator's final revision before treating them as outstanding.

### 03-008 · P1 · Creating the illustrated supplier payment leaves no cash entry

**Home/doorway:** Suppliers → Studio Power → SP-224 → Record or link payment → Record a payment without a bank entry; then Finance → Transactions.

**Evidence:** ez transaction creation has an actual [account, amount and time model:164–177](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L177). Authored [supplier_pay_new_confirm.yaml:71–89](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/supplier_pay_new_confirm.yaml#L71-L89) promises one new Main-account £140 expense dated 4 November, but only sets `supplier_224_paid`. `transactions.yaml` and `account.yaml` have no conditional row for that movement; the latest supplier entry remains SP224A, 3 November, −£100.

**Reproduce:** Create/allocate the illustrated £140 supplier payment; Back to bill; observe £240 paid / £0 due; open Transactions through the ordinary Finance menu. Expected: one new 4 November −£140 entry linked to SP-224, and the original −£100 retained. Observed: only the old −£100 supplier entry appears among the list's explicitly newest-first records. The supplier obligation was marked paid without its promised cash record becoming inspectable.

**Receipts:** `supported-supplier-paid-new-<width>.png`, `03-008-new-supplier-payment-ledger-<width>.png`.

**Fix/classification:** In-scope continuity of the fixed authored outcome. Project one retained sample movement into Transactions and Main account, with reciprocal bill link; linking an existing transaction must reuse that entry rather than create another. This is not a demand for arbitrary ledger calculations or a financial backend. Coordinate with the bookkeeping reviewer on the shared list projection. Broader invoice/refund ledger projection was inspected in source, not independently reproduced here.

### 03-009 · P2 · Invoice-specific notes have no authored control or preview

**Home/doorway:** Invoices → New invoice, or draft → Edit draft; the note belongs to that invoice and its preview.

**Evidence:** RIO exposes the [notes textarea, CreateInvoicePage.tsx:232–239](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L232-L239), and the implemented API [reads notes:187–188](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L187-L188) and [updates notes:377–379](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L377-L379). The TODO frontend limitation still applies. Nessie's [invoice_new.yaml:115–267](https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L115-L267) has customer, reference, dates, currency, description/quantity/price/tax and save/preview, with no note; `invoice_lines` and `invoice_preview` provide none either. The send-message textarea is separate email content, not invoice content.

**Reproduce:** Open New invoice; inspect its complete form and Preview invoice; return to Edit draft. There is no invoice note control or note on the document. Expected for this benchmark capability: a local invoice-specific note retained through save/edit/preview. Observed: unavailable. No financial calculation is involved.

**Receipts:** `03-007-business-copy-<width>.txt` contains the executed new form's full ARIA control inventory; `supported-lines-and-tax-<width>.txt` contains the executed issued preview. This absence was checked against those browser inventories and authored source; it is not a separate automated assertion in `results.json`.

**Fix/classification:** Benchmark-derived frontend gap, not a lost authored screen. Add one locally retained note field and show it in the existing invoice preview, without a catalogue, CRM extension, backend or provider dependency. Treat this separately from a line description and from a message to the customer.

## Focused execution and limits

Replay from this worktree in PowerShell:

```powershell
$env:NAV_E2E_ADMIN_PORT = '6535'
$env:NAV_E2E_API_PORT = '6534'
$env:NESSIE_ADMIN_PORT = '6535'
$env:NESSIE_API_PORT = '6534'
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:FINANCE_EVIDENCE_DIR = 'D:\BuildArtifacts\nessie\finance-completeness-20261107\03-business'
node admin/e2e/finance-mock/completeness-20261107/03-business/run.mjs
```

The runner opens the existing Finance fixture, clicks the real Finance contextual menu and business doorways, records expected/observed text plus screenshot/ARIA receipts, and exits nonzero while findings remain. Each case continues after an unrelated failure. No package/CI command invokes it. The source-only benchmark gaps are explicitly distinguished from broken existing actions.

Final focused replay: 58 assertions across both viewports; 32 passed and 26 failed in findings 03-001 through 03-008; zero blocked cases, browser exceptions, console errors or backend requests. The 26 failed assertions are repeated manifestations of eight finding groups, not 26 distinct defects. 03-009 is an additional source/ARIA inventory finding. End-of-run overflow checks were false at both widths; this is not an all-page geometry sweep. The runner intentionally exited 1 while the gaps remain. `node --check` passed for the owned runner and server, and `git diff --check` passed.

The runner verified HTTP 200 and `@vite/client` after server startup and closed its browser and Vite server in `finally`. Port checks confirmed 6534/6535 were not listening after the final journey. The additional `capture-copy.mjs` uses the same fixture to scroll the below-fold wording into view; it adds no capability test or product code. Desktop and phone screenshots for the payment reversal, stale customer destination, send recovery, supplier refund, missing cash row, retained-line paid invoice and completed customer refund were visually inspected. Initial setup and harness-selector/loader mistakes are preserved under `setup-failure` and `pilot-*` artifact subdirectories; none is claimed as a product failure or a passing replay.

No 1,094-layout sweep, typecheck, production build, package suite, database, SSO, native installation, live email, PDF generation, bank operation, OCR, tax filing, payroll, budget, catalogue, subscription or extra CRM was run or requested. The authored PDF is an inspectable sample outcome, not a generated legal invoice. No new identity authority or duplicate UOA store is proposed. Existing Help/WebMCP work from merged PR #1630 was left intact and was not re-audited.

Fixed curated form outcomes remain acceptable under `docs/testing/finance-mock.md` and the proposal. Arbitrary amount/tax recalculation, durable invoice storage, invoice numbering concurrency, real provider delivery, money movement, audit immutability and bank reconciliation are explicit production/backend requirements, outside this mock audit. Screenshot layout inspection establishes only the focused states at the exercised revision. Source inspection of another path is never reported as its execution.
