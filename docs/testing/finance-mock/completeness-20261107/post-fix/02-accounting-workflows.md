# Post-fix accounting workflows review

The integrated interface now records cash, allocations, splits, statements and
exports. It still cannot support a reliable month-end handoff. The main frontend
blockers are independent edits to transfer legs, inconsistent consecutive
statements, a single reusable invoice slot, and the loss of partial-credit entry
once an invoice is paid. These reproduce against the required integrated source.
They are not assertions carried forward from the old reviews.

## Revision, scope and method

- Reviewer: authorized Sol xhigh accounting-workflows source reviewer; no delegation.
- Exact assigned cwd: `C:\Users\ondre\.t3\worktrees\Nessie\t3-2f5315cb`.
- Branch: `t3/finance-accounting-workflows-review`.
- Starting HEAD and required base: `9d63a5afad76c23fcf645a61e331caa6f3c193d0`.
- Exact source tree: `d89e829416273a90f5acbd83c0fdf240094652a4`.
- Host: Maxis, Windows, Node `v24.19.0`; review date `2026-11-08`.
- Initial checkout was clean. No checkout was created or switched. Only this
  report and its matching probe are owned changes. Product source, `delivery.md`
  and historical reports remain unchanged.
- Read README, AGENTS, Finance/testing/navigation guides, focused-gate index and
  the relevant integrated ledger/business/settings/cash/report/collection/
  supplier/export/chrome/task/file/home handoffs. Their earlier verification
  receipts are context, not this review's acceptance evidence.
- Used the repository's fetched
  [Unslop instructions](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).
  ChatterBox tools were unavailable in this session's tool inventory.

The [matching probe](02-accounting-workflows.probe.mjs) imports the current
composed `projectFinanceRecords` and `applyFinanceCommand` paths. It finds
visible, non-Help controls in the integrated inventory, checks offered select
values, dispatches their declared actions, uses the public field dispatcher,
then checks canonical records, projections, selectors and generated Blob bytes.
It also guards the exact required tree and rejects Finance product-source drift.
Some probes return to a named owning page as menu navigation would; they do not
exercise browser history, compact-dialog focus or the React shell. The file
import probe supplies the filename field that the current picker supplies; it
does not claim to have driven a native file chooser.

**Verification:** 11 review probes passed their characterization assertions.
Several assertions deliberately confirm defects; this is not an 11-flow product
acceptance pass. No browser, screenshot, strict-type, package-test, native, API,
database or provider job ran. No dependencies were installed or borrowed, no
ports/services were started, and no heavy verification reservation was needed.
The coordinator's still-running combined browser checks are unclaimed.

## Pinned code comparison

Both reference stores were read with Git object commands, without executing
their applications or changing their checkouts/cache.

| Reference | What the inspected code actually establishes |
| --- | --- |
| RIO `8ab43b823902270d9e891396360b607b0309c3e1`, read from `C:/Users/ondre/Projects/receiptsinorder.com` | [Generic export rows and byte generation](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/exports.js#L8) carry document identity, amounts, tax rate, problems, source and original filename. [Czech package assembly](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js#L422) creates a manifest, universal tables, named accounting-software files and attachments; [manifest rows](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js#L62) include evidence filenames/hashes. This is concrete handoff-code evidence, not certification that the mappings satisfy current law or import successfully into those products. |
| RIO invoicing caveat | The [invoice POST handler](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L200) validates and creates an identified outbound document. Its inspected [CreateInvoicePage submit](https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L35) still has a TODO API call, logs a payload, waits and navigates. I do not credit that RIO UI with a working invoice-create workflow. |
| ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992`, read from `C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107/.artifacts/benchmarks/ezbookkeeping.git` | [Transaction model](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L126) retains account/category IDs, integer amounts and related transfer identities. [Save/readback](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214) distinguishes create/edit, reads returned records and invalidates balances/statistics. [Related-transfer update](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/services/transactions.go#L1110) handles the related record rather than treating its legs as unrelated expenses. |
| ezBookkeeping imports/reconciliation/export | Its [text converter](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/converters/default/default_transaction_data_plain_text_converter.go#L22) exports type, both accounts/currencies/amounts, categories, tags and description; `ParseImportedData` consumes file data at line 89. [Import submission](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1719) sends reviewed transaction records and distinguishes uncertain outcomes. The [reconciliation page](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L148) displays opening/closing balances, and [statement export](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L307) includes per-transaction account balance. This does not establish a statutory period-lock system. |
| ezBookkeeping accounts/templates | [Accounts](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/account.go#L16) distinguish assets/liabilities and parent IDs. [Templates/schedules](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction_template.go#L32) retain IDs, source/destination accounts, amounts, recurrence and dates; [template Save](https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transactionTemplate.ts#L227) distinguishes creation and editing. Its server scheduler is outside Nessie's authorized browser-only scope. |

All Nessie source citations below are fixed at `9d63a5af...`, not reviewer HEADs
or mutable branches. `/finance/<screen>` is the exact route shape from
[`mock-routes.ts`](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/mock-routes.ts#L4).
Movement/schedule query identity and task origins remain with the shared route
owner; none of the proposed repairs requires a second navigation framework.

## Blocking frontend findings

### PF02-01 · P1 · Transfer integrity depends on the doorway

**Task:** correct or remove a transfer while keeping both bank accounts and its
retained transfer record consistent.

**Ordinary path and result:** Transactions → New transfer
(`/finance/transfer_new`) → review/confirm creates `transfer-1`: GBP 100 sent,
EUR 115 received, zero fee, dated 8 November. Reports → Activity
(`/finance/report_activity`) → Inspect transactions → that outgoing row opens
`/finance/transaction`, not the transfer editor. Edit → Save GBP 101 changes
only cash `transfer-1-out` to `-101.00`. `ledger.transfers['transfer-1'].sent`
still says `100.00`; the incoming leg remains `115.00`.

The scheduled variant is worse: Schedules → software attention → Review missed
entry (`/finance/software_missed_entry`) offers Type = Transfer. Recording
EUR 100 → GBP 90 creates two movements without `transferId` or a
`LedgerTransfer`. View transaction → Edit → Remove deletes the outgoing leg
alone; GBP 90 remains, while the occurrence still says both IDs were recorded.

**Evidence:** report [source rows](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/report-presentation.ts#L42)
use the ID-only `ledgerDetailRoute`, while the ordinary
[ledger row](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-movement-presentation.ts#L12)
recognizes a retained transfer. The generic [edit/delete reducers](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-transactions.ts#L155)
do not enforce paired transfer ownership. The
[scheduled cash writer](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/schedule-record.ts#L123)
creates the unlinked pair. Both variants are executed by the probe.

**Useful behavior and local repair:** every transfer doorway should open the
same transfer owner. Enforce a paired mutation policy at the cash writer as
well as the UI. Have manual scheduled transfers use the existing reviewed
transfer commit and retain that ID on the occurrence. Cancellation must leave
both legs untouched; completion must commit or retire the pair together, with
reconciliation/allocation guards applied to every leg.

Classification: authored completeness defect. Deduplicate under transfer and
schedule integrity: C09-002/C08-001/C18-005; report-source ownership also touches
C19-004. These are residual paths, not the old navigation-only reproductions.

### PF02-02 · P1 · A new backdated row can break the retained statement chain

**Task:** enter a missed October bank charge, then reconcile November without
silently changing the October closing position.

**Path:** Transactions → New transaction (`/finance/transaction_new`), expense
GBP 10 dated `2026-10-30`; Accounts → Main → Reconcile
(`/finance/reconcile`), closing `12335.67` on `2026-11-03`; match all offered
November rows → Finish (`/finance/reconcile_ready`).

**Result:** October remains complete with closing `12879.07`. November completes
with opening `12869.07`, closing `12335.67` and difference zero. The late charge
appears in neither completed statement snapshot. A zero difference therefore
does not prove continuity with the prior retained bank statement.

**Evidence:** [candidate selection and calculated opening](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-reconciliation.ts#L12)
exclude prior-month rows from the matching list but fold them into current cash
opening; setup/completion at lines 87–144 do not compare that opening with the
previous completed closing. New transaction Save has no statement-period check
([transaction creation](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-transactions.ts#L106)).
Existing matched-row locks and reopening histories are real; they do not catch
this new-row case.

**Useful behavior and local repair:** derive the next statement's opening from
the previous retained statement and expose intervening outstanding rows. A
backdated insertion affecting a completed statement needs an explicit correction
or reopen decision, or a visible outstanding-item bridge. Preserve old snapshots
and require an explainable opening-to-closing equation before Finish. This is
local statement consistency, not a claim that every business needs a statutory
period lock.

Classification: authored continuity defect, overlapping C12-002/C12-004/C12-007
and original 02-001. Do not reopen all of those old findings independently.

### PF02-03 · P1 · New invoice cannot create a second invoice

**Task:** issue one customer invoice, then create another for the next job.

**Path/result:** Invoices → New (`/finance/invoice_new`) → Save draft → Issue
(`/finance/invoice_issue`) retains `inv015` as issued. Return to Invoices → New,
enter `INV-016` and Save: the route returns `invoice_issued`; the collection still
contains only `inv012`, `inv013`, `inv014`, `inv015`. The new input is not a new
record and the original remains `INV-015`.

**Evidence:** [`InvoiceId`/record model](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/business-model.ts#L4)
is a four-ID union; [editor entry/Save/Issue](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/invoice-editor.ts#L87)
reuse `inv015`. Save refuses to change it once issued, but New does not allocate
a different draft. This is not a failure of the first invoice's Save or Issue.

**Useful behavior and local repair:** allocate a fresh local invoice ID and
independent draft on every New; pass it through the existing address, customer,
line, issue, delivery, payment, history and export readers. Keep issued records
unchanged. Audit all `inv015` special cases together rather than adding a second
editor. This is frontend identity work; it requires no financial API.

Classification: authored create-loop gap; related C13-001/C13-004 and C14-006.
The RIO POST handler demonstrates distinct document creation; its TODO UI is
not evidence of a functioning upstream doorway.

### PF02-04 · P1 · Paid invoices lose the partial-credit doorway

**Task:** credit GBP 100 of an already paid GBP 1,200 invoice for an unused part
of the service, leaving the other GBP 1,100 charge intact.

**Path/result:** `/finance/invoice` → Record payment →
`/finance/payment_create`, record the remaining GBP 750. Paid and due now read
GBP 1,200 / zero. The ordinary credit doorway becomes
`/finance/paid_invoice_credit`, which has only the full-credit action and no
amount/reason editor. Confirming it credits GBP 1,200. A GBP 100 cash refund
after that works, but leaves GBP 1,100 refundable because the whole obligation
was credited. That cannot express the requested partial credit.

**Evidence:** [integrated desktop inventory](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/data/desktop.json)
has `invoice/section_1977` visible only when `invoice_014_paid=false`; it contains
`button_993` → `invoice_cancel` → editable `invoice_credit`.
Paid `button_3290` opens the full-only page. The
[full-credit reducer](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/invoice-lifecycle.ts#L8)
uses remaining invoice total for `button_3292`. The probe verifies the composed,
visibility-aware control set and the resulting balances.

**Useful behavior and local repair:** expose the same amount/reason review from
paid and partly paid invoices, retaining the invoice identity. Validate against
remaining creditable total and derive refundable cash from actual payments.
Keep the full-credit action as an explicit choice; partial credit must not
require typing an undiscoverable route.

Classification: authored doorway gap; semantic overlap C15-001/C16-001/C16-007,
not a claim those old amount/no-cash bugs still reproduce. Credit-note legal
content belongs to the country/invoice reviewers.

## Other confirmed frontend gaps

### PF02-05 · P2 · Configured income categories cannot be used normally

An accountant recording interest or miscellaneous income can choose
`Other income` in `/finance/transaction_new`, but Save remains on the form with
ledger error `review`. Changing only the category to `Client income` succeeds.
The [final category projection](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/category-record.ts#L118)
offers all active categories, while [Save line 113](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-transactions.ts#L106)
equates Income with the literal category name `Client income`.

Repair the picker and validator against the same stable category ID and kind;
filter by movement type and retain renamed/new income categories. Do not solve
this by requiring all income to be called client revenue. Authored settings/
ledger join defect; overlap C09-001/C19-001, with detailed settings ownership
left to its reviewer. This blocks classification, although cash can be entered
under the wrong category, so it ranks below transfer/statement corruption.

### PF02-06 · P2 · Renaming an account strands schedule references

Configure the software schedule to `Main account · GBP`, then rename account
`main` to `Operating bank` through `/finance/account_edit`. The schedule keeps
the old string. Schedules → that software record → Review missed entry retains
the obsolete default; Save rejects it with `settingsMovement`. Selecting the
offered `Operating bank · GBP` recovers. The probe checks both failure and
recovery; the new account option is present.

The [account editor](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-accounts.ts#L49)
changes only the canonical account name, while [schedule/template fields](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/settings-model.ts#L4)
retain display strings. The [occurrence writer](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/schedule-record.ts#L128)
resolves an account by exact name/currency text.

Use account IDs for schedule/template ownership and derive names for display;
validate active account/currency at Save and occurrence commit. Keep the current
select-and-retry recovery. Authored identity join defect; overlaps C08-002,
C18-003/C18-005/C18-007. A general hierarchy redesign is not needed to fix it.

### PF02-07 · P2 · Real exports omit existing accounting relationships

An accountant can generate a real report CSV/JSON from Reports → Ask agent for
a report/export → `/finance/agent_export` → Create file. This is no longer a
navigation-only download example. However, an All columns export cannot explain
which original an expense adjustment corrects, which pair a transfer belongs
to, or which invoice an allocated movement settles.

[`ReportSource`](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/report-model.ts#L13)
omits `correctionOf`, `transferId`, reference, evidence identity and settlement
allocation IDs. JSON serializes that limited snapshot; CSV additionally omits
movement `kind` from its row/detail schema
([export serializer](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-export-model.ts#L41)).
The correction probe finds no `correctionOf` in exported JSON even though the
canonical adjustment has it. A readable payee or an ID containing another ID is
not a declared relationship.

Extend the same immutable snapshot/serializer with typed existing relationship
IDs and kind, including original/adjustment lineage and allocation references.
Retain captured revisions and scope; do not reconstruct another cash store.
Add reconciliation/history records only through an explicit expanded export
profile (B02 below). This is authored data-loss in an existing export, overlapping
C20-002/C20-003/C19-004; agent permissions/download UI remain sibling scope.

## Expense-correction semantics: implemented, limited, and useful only for a stated purpose

The old C16-002 claim that expense correction only navigates **does not
reproduce**. Completing the November statement, opening the locked OfficeLab
expense, and correcting GBP 120 to GBP 100 creates one separately dated
`cash-correction-office-1` adjustment of `+20.00`, linked by `correctionOf=office`.
The original remains `-120.00`; the main-account balance rises by GBP 20; activity
includes the new movement. Reconfirming does not duplicate it. Back out of the
review/editor creates no adjustment.

The [correction reducer](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-correction.ts#L57)
checks dates/reason, active account, current original and effective prior total.
The [cash policy](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-allocation-policy.ts#L15)
protects corrected-original/adjustment amount, currency, account, date and
deletion. That is financial-value protection, not total object immutability:
classification/note/tag editing is a different operation.

The [report selector](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/report-model.ts#L49)
deliberately excludes every `adjustment` from income/spending, while balances
include it and activity counts it. The UI explicitly describes those exclusions
([report presentation](https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/report-presentation.ts#L26)).
The probe's spending stays GBP 1,148 before/after; these default converted totals
are already partial because the EUR source lacks its dated rate. This review
does not mislabel those totals as complete.

**Assessment/inference:** this is coherent as a separately disclosed balance
adjustment with preserved prior evidence. It is insufficient for a task whose
meaning is “actual bank spending was GBP 100, correct the mistyped GBP 120”:
cash balance is corrected but spending remains GBP 120 for that purchase. A
category-only correction would instead leave the bank balance unchanged. The
interface needs an explicit operation meaning and a bridge from cash reports
to adjustments before an accountant can explain the difference. Do not silently
remove the designed exclusion or call this statutory accounting. A separate
corrected-cash/economic view is a product-scope addition; PF02-07 covers the
existing export's missing lineage, not a second copy of this finding.

## Benchmark additions and accounting-scope decisions

These are explicit missing capabilities, not permission to build a backend or
to count every upstream feature as an authored defect.

| ID/rank | Accountant task and exact current home | Code evidence, useful behavior and bounded next step |
| --- | --- | --- |
| B01 · blocks arbitrary statement intake | Import the person's actual bank CSV, including another created CZK/GBP account, at `/finance/import_upload`. | `FinanceMockScreen.tsx:193–212` supplies byte inspection only for receipt file screens; `MockFields.tsx:46–51` otherwise retains filenames. `ledger-imports.ts:18–60` creates finite seed rows; lines 82–105 reject other offered formats/mappings. `ledger-import-presentation.ts:29–32` limits destinations to `main`/`eur`. Two different filenames produce the same five purchases; their unchanged rows can then be genuinely undone. ezBookkeeping's converter consumes actual file data. Add browser-local parsing/preview with row identity, validation, mapping, duplicate decisions and batch undo, beginning with CSV and canonical active-account IDs. This is a benchmark addition; unsupported provider feeds and OCR remain excluded. |
| B02 · blocks a self-contained month-end handoff | Export the invoices, distinct credits, allocations, statement matches and correction histories behind the cash at `/finance/agent_export` / `/finance/statements`. | `ExportSnapshot` in `agent-export-model.ts:10–19` offers receipts or cash reports only. `Invoice.credit`/history in `business-model.ts:8–14` and `invoice-lifecycle.ts:25–27` store aggregate credit plus prose rather than independent credit documents; `LedgerStatement.history` snapshots are retained but not exported. RIO demonstrates manifest/evidence packaging and ezBookkeeping a statement export. Add an explicit local accounting-review profile with identified records and reconciliation equations; reuse the byte saver. PF02-07 is the narrower existing-schema repair and must not be counted again here. Detailed source bytes and country-specific credit fields stay with siblings. |
| B03 · required scope decision if the product is intended to replace a full accounting system | Prepare journals, a trial balance, balance-sheet accounts and accrual movements rather than only cash/category totals, starting from `/finance/accounts` and `/finance/reports`. | `FinanceMovement` in `finance-records.ts:15–24` is a signed cash movement, with positive category splits, not a balanced journal. `report-model.ts:21–30` declares `transaction-date-cash`; invoice obligations are deliberately separate. There are no debit/credit lines or trial-balance result in these inspected models. ezBookkeeping's inspected model also exposes income/expense/transfer/balance modification; it is not proof of a general ledger or Czech/UK statutory books. Define the intended cashbook versus full-ledger scope first. Any local journal/report design is an explicit addition, with backend persistence and tax filing separately deferred. |
| B04 · useful extension after identity repairs | Inspect all receivables/payables and age outstanding obligations as of month-end at `/finance/invoices`, `/finance/payables` and `/finance/reports`. | `business-model.ts:20–26,137–145` has identified allocations but fixed supplier obligations; `business-projection.ts:246–250` renders only SP-224 with fixed due date. Reports aggregate cash, not an as-of open-item ledger. Add generic bill/credit identities, dated allocation history and an as-of open-item/ageing selector. Current invoice totals, partial payments and supplier links are present; do not report them all as missing. This extends the benchmark/handoff need, not a jurisdiction-specific ageing rule. |
| B05 · useful extension, not a blocker for a two-part cashbook example | Allocate one purchase across three or more cost categories at `/finance/office_split`. | `ledger-transactions.ts:176–190` reads exactly two split rows; exact totals and three-decimal KWD precision work. Add an editable allocation collection if accountants need more cost centres. This is additional breadth beyond the authored two-row editor, not a failed precision gate. |

The source paths in this table all live under immutable Nessie directory
[`admin/src/components/features/finance`](https://github.com/UnlikeOtherAI/Nessie/tree/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance).
Their named symbols/line numbers identify the contracts inspected. For source
handoff comparison, the immutable RIO and ezBookkeeping paths above are the
evidence; their presence is not a legal requirement to support those formats.

For accountants in Czechia and the UK, PF02-01–07 and B01/B02 obstruct the same
ordinary tasks regardless of local tax treatment. CZK accounts and reporting
currency already exist; this review does not claim they are absent. I make no
country-specific legal/tax requirement or statutory-readiness claim. Detailed
VAT, tax-point, invoice/credit-note and filing requirements belong to the
country-law reviewers and need current official primary-source browsing. No
legal conclusion is inferred from RIO's named export targets or a UK-style
fixture's 20% tax option.

## Workflow trace coverage

These are source traces unless an executed probe is named; none is browser
acceptance. Paths below share the immutable Finance source directory cited above.

| Owning surface and doorway | Inputs → commit → readback / recovery |
| --- | --- |
| Accounts → New / account Edit, Archive, Restore | `ledger-accounts.ts:31–88` validates name, currency, opening/date and credit limit; stores account IDs and archived status. `ledger-model.ts:136–143` calculates dated balance from opening plus canonical movements. Active-account guards protect new cash and settlements. `ledger-account-presentation.ts` reads the same account and retained history. Creation/rename were probed; archive/restore were inspected, not replayed. PF02-06 concerns dependent display-string references. |
| Transactions → New / Edit / Delete / Split | `ledger-transactions.ts:69–212` validates precision/date/type and writes signed expense/income/refund rows; stable drafts/submissions prevent repeated creation. `ledger-identity.ts` starts/clears drafts; `ledger-movement-presentation.ts` projects lists/detail/history; cancellation clears editor fields. `report-model.ts:93–113` nets positive purchase refunds against spending and negative customer refunds against income. Income recovery, KWD splits and deletion were probed; PF02-01/05 are residual cross-path failures. |
| Transactions → Import → mapping/review/result/undo | `ledger-imports.ts` retains mapping, source name, row decisions, batch IDs and eligible removal IDs; `ledger-import-presentation.ts` reads actual committed/retained counts. Sample commit/undo were probed. Actual chosen-file bytes do not reach that model: B01. |
| Account → Reconcile → match/pause/finish; locked transaction → Reopen | `ledger-reconciliation.ts` commits selected IDs and immutable completion snapshots, checks difference, and appends reason/actor/time/old snapshot when reopening. Its projection reads retained statement facts and history. Matching/completion and later correction were probed; the new-row continuity defect is PF02-02. Old reopen snapshots are retained but not individually inspectable/exportable as full historical statements through the current handoff: B02. |
| Schedules → record → edit/resume/missed-entry; Transactions → Use template | `schedule-model.ts` validates recurrence and previews bounded dates; `schedule-record.ts` saves selected records, pause/resume decisions and occurrence IDs. `template-record.ts:45–104` retains editor/origin and applies defaults before an explicit movement commit. Generated-entry readers use occurrence IDs. Rename recovery and manual transfer generation were probed; scheduled transfer pairing fails PF02-01. The manual occurrence writer is fixed to the reviewed November example; unattended execution is a scope boundary, not an added bug. |
| Invoices → New → lines/draft/issue → payment / credit / refund | `invoice-editor.ts` separates draft/issued values, validates quantity/price/tax and retains issuer settings at issue. `business-settlement.ts` validates available due/refundable/cash capacity, reuses existing movement IDs for allocations and creates new cash once. `business-model.ts:137–161` calculates due/refundable/unallocated cash. Invoice history/projections read those records. Initial issue, next-create failure, payment/full-credit/refund were probed; PF02-03/04 concern repeatability and entry points. |
| Reports → period/currency → income/categories/balances/activity; Analysis → Preview/Save | `preferences-record.ts:62–71` commits report scope; `report-model.ts` retains source IDs, exact dated conversion provenance and exclusions. `analysis-model.ts:43–84` applies definition filters and builds immutable grouped results; `report-record.ts` saves analyses and refreshes live report snapshots after cash/account/rate mutations. Exports capture that read model, not unsaved editors. Split report amounts, adjustment exclusions and export capture were probed; full analysis input permutations were inspected, not replayed. |

## Supported paths and limits

The probes establish actual local record behavior, not just labels:

- An Income Save rejected under Other income recovers under Client income and
  retains GBP 100 on its canonical movement.
- A new KWD account and KWD 1.001 expense reject splits 0.500 + 0.500, accept
  0.501 + 0.500, retain both categories and produce exactly 1,001 spending minor
  units and a -1,001 account balance. C09-003/C10-004/original 02-006 are not
  repeated as unchecked or unsaved splits.
- New invoice payment GBP 750 joins the original GBP 450 allocation: paid
  GBP 1,200, due zero, both cash IDs present. Replaying the submission does not
  create more cash. Full credit and a GBP 100 cash refund retain credit
  GBP 1,200, refunded GBP 100, refundable GBP 1,100. These working calculations
  distinguish PF02-04's missing partial-credit doorway from old no-cash bugs.
- Import confirmation creates five identified movements; undo actually removes
  all five eligible unchanged rows. The source guard also checks revisions,
  evidence, allocations/corrections and completed statement membership before
  undo (`ledger-imports.ts:65–71`); those protected variants were read, not all
  executed by this review. B01 concerns arbitrary input parsing, not failed
  sample-batch commits/undo.
- Report CSV generation yields a real `text/csv;charset=utf-8` Blob with 9,420
  bytes and SHA-256
  `ecf16a35909e9297a496757d85a40de8a01da8694d11fab8bd62f55f1711b530`.
  It contains the snapshot's source IDs, original amounts, currencies,
  allocations, conversion/exclusion facts and balances. JSON creation through
  the same ordinary export action yields 16,269 bytes with SHA-256
  `f1075bdeea3390f530a02a3a5b7045d0091cf2a603236cfb8b0f6e0d10658c9c`.
  Both Blob profiles and the correction-case serialized files are saved as
  evidence outside Git. The shared saver/viewer has real guarded
  callbacks in `agent-file-actions.ts:10–52`, but I did not click Download or
  inspect an OS-saved file in a browser; that acceptance remains unclaimed.
- Schedule preview/save/manual missed-entry and template-origin code retain
  local drafts and occurrence identities. Their automatic clock/provider
  execution is outside scope. Generated-entry selectors now scope by occurrence
  movement IDs (`schedule-form.ts:95–110`); the historical C18-009 OPEN row is
  not evidence that its old unscoped list still reproduces.

No new nonblocking visual-polish findings are counted. English financial prose
is allowed. The seven-locale Nessie-control requirement, superuser rollout,
shared dialogs/navigation, Help and assistant remain existing constraints for
future fixes; no banners/catalog or additional UI is proposed here.

## Reproduction and handoff

Run from the assigned checkout with Node 24; no package dependencies are needed:

```powershell
node docs/testing/finance-mock/completeness-20261107/post-fix/02-accounting-workflows.probe.mjs
```

Optional `FINANCE_ACCOUNTING_EVIDENCE_DIR` must name an ignored directory inside
this assigned worktree. The run records source/tree, host, branch, Node version
and observations in `receipt.json`, with `observations.jsonl` and the cash and
correction CSV/JSON bytes beside it. Final observation digest:
`9c28769383f7802e51500bdac20da93cb1fea25cb2c5468ef04b96445b941cf7`.
Review output lives outside Git at
`C:\Users\ondre\.t3\worktrees\Nessie\t3-2f5315cb\.artifacts\accounting-review`.
It is disposable evidence, not durable user state. No screenshots are committed.

The final source comparison must remain against `9d63a5af...`: the reviewer
commit changes documentation/probes only. There is no PR, merge, watch,
subdelegate, product edit or newly authorized backend work in this handoff.
