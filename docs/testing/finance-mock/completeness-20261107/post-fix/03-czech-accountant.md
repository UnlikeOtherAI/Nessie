# Czech accountant review of the integrated Finance source

An accountant can inspect individual local documents, correct their amounts,
follow cash links, reconcile the supported examples and generate useful CSV/JSON.
They cannot yet hand off a complete, joined evidence set or prepare an ordinary
Czech VAT invoice/correction from the structured controls. A separate, reproduced
reconciliation defect can hide a prior-month unmatched entry in the next opening
balance. These are narrower findings than the historical reviews.

This is a source review of the browser-local interface, not approval to keep real
books, file returns or issue statutory documents. Missing financial servers,
durable storage, OCR, providers and real inference are scope boundaries, not new
frontend defects in this report. English financial prose is permitted. No product
changes, new controls, translations, PR, merge, watch or delegation were made.

## Revision, ownership and evidence

- Prepared cwd: `C:\Users\ondre\.t3\worktrees\Nessie\t3-46b9ea1e`.
- Branch: `t3/finance-czech-accountant-readiness-review`.
- Starting HEAD and required integrated base: `9d63a5afad76c23fcf645a61e331caa6f3c193d0`.
- Reviewed tree: `d89e829416273a90f5acbd83c0fdf240094652a4`.
- Initial status was clean; the executor submodule was initialized at its pin.
  Only this report and its matching probe are owned changes.
- References were read with `git show` only: RIO checkout
  `C:/Users/ondre/Projects/receiptsinorder.com` at
  `8ab43b823902270d9e891396360b607b0309c3e1`; ezBookkeeping bare cache
  `C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107/.artifacts/benchmarks/ezbookkeeping.git`
  at `ec335702d633074e8963a9a7e81123c910d73992`. Neither app was executed.
- Read README/AGENTS, Finance mock/focused testing/navigation guidance and the
  relevant integrated receipts, business, ledger, settings, cash, supplier,
  reports, exports and shared-control checkpoints. Historical C/L findings are
  cross-references, not evidence of current failure. `delivery.md` is unchanged.
- Writing follows [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).

On MAXIS, Windows, Node `v24.19.0`, the dependency-free
[matching probe](03-czech-accountant-probe.mjs) loaded the exact Git objects with
Node's TypeScript stripping and VM modules. Its 11 observations/assertion groups
completed successfully, including assertions of the gaps below. That is not 11
browser journeys or a green claim for the root's combined checks.

```powershell
node --experimental-vm-modules docs/testing/finance-mock/completeness-20261107/post-fix/03-czech-accountant-probe.mjs D:/BuildArtifacts/nessie/finance-completeness-20261107/post-fix/03-czech-accountant
```

External evidence: `D:/BuildArtifacts/nessie/finance-completeness-20261107/post-fix/03-czech-accountant/`
contains `results.json`, generated `receipts.json` and generated `cash.csv`.
The receipt-original probe compared all 36 selected bytes, SHA-256
`32e3f9e9a2d1ad58e9ffe22c98448f44879f6741b0c57ef4dcdd2fb9ac7d4710`.
These are tiny source probes; no dependencies, ports, browser, mutex, build,
API, database or native jobs were used. Browser download callbacks, rendered
layout, accessibility, live SSO and root browser/typecheck results are unclaimed.

## What the current controls actually support

Routes below are relative to the selected team's Finance root. The existing
[route contract][routes] carries receipt/movement/report identity. The existing
[superuser rollout gate][rollout] remains a delivery restriction, not a newly
discovered accountant permission bug.

| Accountant task and ordinary doorway | Input → local commit → readback/recovery at this revision |
| --- | --- |
| Finance → Receipts → Add manually (`/finance/receipt_manual`) | `receipt-add-manual` selects a fresh ID. `button_320` consumes the receipt fields through `commitReceipt`; `receiptHome` and canonical list projections read that record. Probe saved CZK net 100.00 + tax 21.00 = 121.00. Mark ready rejected 100 + 21 = 120 and retained the draft; correcting it to 121 succeeded. Ready → Edit → Cancel discarded a 999.00 draft and retained 121.00. [Model][receipts], [editor][receipt-editor], [commands][receipt-record]. |
| Receipt → Line items / original / History | Lines use currency minor units, quantity/rate calculations and Ready total checks. Existing line rate input accepts numeric percentages, including `21%`; it is incorrect to say all receipts force 20%. Line save records a revision/history entry; originals retain separate source IDs and picked Blobs. Source replacement and missing-byte recovery are explicit. The probe verified selected PDF bytes via `inspectReceiptFile` → `receiptOriginal`; it did not validate PDF semantics or browser viewing. [Lines][receipt-lines], [originals][originals], [file intake][files]. |
| Receipt → Create/choose transaction; Transactions → evidence | One canonical movement ID is linked, not another receipt-owned cash copy. Draft handoffs retain the receipt and return route; account/currency, allocation and lock guards apply before cash commit. Editing a receipt alone does not silently post cash. [Handoff][handoff], [allocation policy][policy], [cash records][ledger]. |
| Finance → Accounts → New account; Transactions → New | Account creation accepts CZK, date and opening amount. New movements use the selected account's currency and validated date/minor units, commit by a stable draft ID and read through `financeMovements`. Account balances include committed cash. These paths were source-traced, not browser-exercised. [Accounts][accounts], [transactions][transactions]. |
| Finance → Invoices → New / Settings / issue / payments | Draft header/lines and issuer settings commit; issue retains an issuer snapshot. Allocations reference canonical cash and change collectible/refundable balances. Probe confirmed a CZK invoice save and a reviewed 120.00 credit reducing INV-014's obligation; the applied credit action is removed on repeated readback. This does not establish Czech invoice completeness. [Invoice model][business], [editor][invoice-editor], [credit lifecycle][lifecycle]. |
| Finance → Reports → Income and spending / source rows / Exchange rates | The immutable snapshot reads canonical cash, split categories, exact dated pairs, original amounts, conversion provenance and explicit exclusions. Probe converted EUR -29.00 at supplied 25.00 to CZK -725.00. Cash reports declare `transaction-date-cash`; transfers and balance/correction adjustments are excluded from income/spending and remain in balance/activity context. That is an inspection aid, not an accrual or VAT report. [Report selector][reports], [cash correction][correction]. |
| Account → Reconcile → match → Finish; statement → Reopen | Setup values, selection, zero-difference gating, completed movement snapshots and reopen reason/timestamp exist. Previously reconciled movements are guarded. A new prior-period continuity failure remains below; the old assertion that Finish merely navigates is false. [Reconciliation][reconciliation]. |
| Reports → Export; Receipts → select → file task; Agents → request file (`/finance/agent_export`) | CSV/JSON creation captures committed selected receipts or the canonical report, builds real Blobs and retains immutable snapshots. CSV quotes/escapes fields and neutralizes formula-like text. Cancel clears the export draft; unsupported formats return a validation/recovery path. Preview/download use the shared attachment/download owners and epoch/team guards. The probe inspected generated bytes; browser save success is unclaimed. [Export builder][exports], [file owner][export-file], [task dispatch][agent-record]. |

The supported subset is coherent **within each snapshot**: receipt IDs/revisions
and cash movement IDs/revisions survive serialization, and selected originals
can be downloaded separately. It is not a complete joined accountant handoff:
receipt exports omit their movement link, lines and history; report exports omit
document references and evidence links; invoices, credits, allocations and
reconciliation snapshots are not export families. Manual matching by name/date/
amount cannot establish record identity. CZ-PF-05 describes the repair.

## Ranked task blockers and focused repairs

P1 below means the named task cannot be completed reliably through current local
controls. It does not mean every accountant or every non-VAT business needs that
workflow. Authored regressions and additional accounting workflows are identified
separately, so they should not all become reopened historical delivery rows.

### 1. CZ-PF-01 — P1, authored reconciliation continuity

**Task:** finish November after discovering an unreconciled October bank fee.
**Doorway:** `/finance/transactions` → New → `/finance/transaction_new`; then
Main account → `/finance/reconcile` → `/finance/reconcile_match` → Finish.

**Reproduced:** create -10.00 GBP dated 2026-10-31 through the current transaction
fields/Save. October's completed closing remains 12,879.07. November's matching
candidates exclude the new movement. After matching the offered refund, November
finishes with zero difference, closing 12,335.67 and opening **12,869.07**. The
late entry is absent from the completed snapshot. Thus the new opening differs
from the prior completed closing by exactly the omitted 10.00.

**Cause:** [statementCandidates:12][reconciliation] restricts candidates to the
statement's calendar month. Setup at line 104 and `statementOpeningMinor` at line
52 derive opening from the current ledger minus those candidates; they do not
anchor it to the prior completed statement. Completion at line 142 snapshots
only candidates. This is a general reconciliation defect, not a Czech-law claim.

**Useful behavior / local repair:** retain the preceding closing as the opening
anchor, surface every intervening unreconciled movement regardless of month and
make late changes to a completed period require an explicit reopen/bridge
decision. Keep the existing reviewed snapshot/history. Add a focused reducer
regression with this exact late-entry case and a headless ordinary-account flow.
No bank API or database is needed.

**Deduplication:** residual in C12-001/004/006 territory, not their historical
no-op reproduction. Count once with the ledger/source review. Neither pinned
reference was found to prove a matching statement-reconciliation implementation;
this finding rests on integrated behavior, not benchmark parity.

### 2. CZ-PF-02 — P1 for Czech VAT invoicing, jurisdiction workflow addition

**Task:** prepare a domestic taxable invoice line at the applicable Czech rate.
**Doorway:** `/finance/invoices` → New → `/finance/invoice_new` → Tax treatment;
line editor `/finance/invoice_lines` and supplier defaults have the same limitation.

**Observed:** changing invoice currency to CZK retains `20% VAT`, `Zero rated`,
`Exempt` as the only line choices. The probe saved net 160.00, tax 20.00, total
180.00 across the two retained lines. The taxed line itself was 100.00 + 20.00.
Attempting `21% VAT` at the reducer boundary is rejected as `invoiceLine`.
[lineTotals:101 and validateInvoice:115][business] hardcode the 20% enum/calculation.
[Supplier defaults][supplier-joins] also offer only those tax treatments.

**Applicability:** Czech taxable supplies subject to the ordinary standard or
reduced VAT rates need the applicable 21% or 12% treatment; this is not a rule
for every receipt, non-payer, exemption or foreign supply. The current official
[Financial Administration tax-system description][fs-rates] states those rates.
That legal fact does not select the right rate for a particular product.

**Useful behavior / local repair:** make line tax a structured rate/treatment
with explicit jurisdiction/effective-date context, retain original document
amounts and expose reviewed overrides where needed. Carry it through lines,
totals, preview and export. Do not silently relabel 20% as Czech VAT. Reuse one
money/tax calculation rather than adding Czech arithmetic beside the current
calculator. Preserve GBP examples and the working receipt numeric-rate input.

**Benchmark / deduplication:** [RIO receipt review][rio-review] sends a reviewed
numeric rate and amounts through its PATCH mutation and optimistic readback/
rollback. [RIO invoice authoring][rio-invoice] exposes a numeric rate too, but
its submission only logs a payload, waits and navigates: it is not evidence of
completed invoice creation. The receipt workflow demonstrates useful input
flexibility, not a tax-rule engine.
C13-001/002/003 and C14-001/002 now retain edits and validate; this is an additional
rate-model requirement, not evidence those fixes failed. Share ownership with
business/source review; no L-series layout finding is added.

### 3. CZ-PF-03 — P1 for structured full tax-document review, jurisdiction addition

**Task:** distinguish issue date from supply/accounting date, identify both
parties and hand over a foreign-currency invoice's CZK VAT evidence.
**Doorway:** receipt review/manual/edit (`/finance/receipt_review`,
`receipt_manual`, `receipt_edit_ready`); invoice New/Settings/Preview.

**Source evidence:** [ReceiptFields:6][receipts] has one `date`, plus due date,
supplier text/ID, currency and net/tax/total. There is no separate issue/supply/
receipt/tax-period date or document-specific tax-ID/address snapshot.
A supplier profile does have editable tax number/address, so “no tax ID anywhere”
would be false. [Invoice:8][business] retains issuer settings but only an `oak`
customer reference, issue/due dates and one currency. [Preview:108][business-view]
renders that identity and issue/due dates; it has no buyer legal-address/DIČ
snapshot, distinct supply date or separately reviewed CZK VAT amount/rate basis.
Receipt JSON preserves `supplierId`, not the supplier profile itself.

**Applicability:** for a standard Czech VAT document, §29 distinguishes party
identification, issue date and the relevant supply/advance date when different,
and specifies tax in CZK. Exceptions matter: unassigned tax IDs and qualifying
simplified documents do not have the same information requirements. The official
[2026 Financial Administration answer][fs-identity] explicitly distinguishes
standard and simplified documents; [current indexed §29][vat-fields] supplies
the date/currency details. Separately, entities keeping accounting need document
and accounting-event dates where different; those facts may be in linked records
rather than every field on one screen. [Financial Administration accounting guide][fs-accounting].

**Inference / local repair:** missing structured fields prevent a complete
machine-readable review/handoff; they do not prove an attached original is
invalid. Add explicit document-regime fields and retained party snapshots,
separate dates and reviewed CZK tax conversion context. Expose them through the
existing editor, preview and export, with conditional validation. Keep UOA-owned
human identity out of financial counterparty records. No registry lookup or
filing service is required.

**Benchmark / deduplication:** RIO's invoice form exposes customer name/country
and issuer fields, but its simulated submit is no proof of committed readback.
Its receipt review does save tax ID/rate. I did not find proof of complete
DUZP/accounting-date handling there, so do not copy its omissions or claim parity
equals compliance. This extends the business/receipt contract; it does not reopen
C15-006's fixed settings persistence or C02/C03's corrected receipt saves.

### 4. CZ-PF-04 — P1 for VAT correction handoff, jurisdiction addition

**Task:** review two successive price corrections, identify each corrective
document and its original, then export their tax differences and dates.
**Doorway:** invoice → `/finance/invoice_credit` → review/confirm;
receipt → type Credit note; supplier → CN-1082 / `/finance/credit_note`.

**Observed:** the 120.00 reviewed credit reduces INV-014's balance and retains
reason/history. [Lifecycle:6–37][lifecycle] stores cumulative `credit`, latest
`creditReason`, `lastCreditId` and history strings on that invoice. There is no
independent credit-document collection carrying reference/date/net/tax lines.
The receipt Credit note type likewise has no original-document relation in
[ReceiptRecord][receipts]. The seeded CN-1082 is a separate fixed obligation;
its original bytes are explicitly unavailable, not evidence of a retained file.
[Original source selector:27][originals].

**Applicability:** a Czech VAT corrective document under §45 requires its own
and original document references, reason, relevant differences and correction
date, subject to the section's exceptions. [Current indexed §45][vat-credit].
This does not make every receipt edit or refund a VAT corrective document.

**Useful behavior / local repair:** introduce an immutable local corrective
document with a stable ID, original ID/reference, effective date, signed line/base/
tax differences and source association; derive cumulative credit from it.
Review/cancel before commit, read it from both documents and export it. Preserve
the existing allocation/refund guards. Cash expense corrections already preserve
the original and a dated delta; do not replace that mechanism or count the old
C16-002 no-op as reproducing. A cash adjustment is not this tax document.

**Benchmark / deduplication:** [RIO's schema][rio-schema] has a `credit_note` document type;
that alone does not establish an original/correction chain or Czech §45 support.
[ezBookkeeping's transaction types][ez-transactions] are income/expense/transfer/balance changes,
not a Czech tax-credit model. This is a scoped addition adjacent to fixed
C15-001/004 and C16-001/007, not four reopened findings. Consolidate with business.

### 5. CZ-PF-05 — P1 for a joined local accountant handoff, export completeness

**Task:** send the month's documents, cash, corrections and reconciliation to an
accountant who must match identities without guessing by display text.
**Doorway:** Receipts → selection → `/finance/agent_export`, or Reports → Export.

**Reproduced:** All columns JSON for OfficeLab retains `office`, revision,
supplier ID, source ID and filename, but drops its `movementId`, line items,
history and actual source bytes. The report export retains movement `office`,
amounts and provenance, but [ReportSource:13][reports] has no receipt/evidence ID
or payment reference. Equal fixture IDs are coincidence, not a supported join.
[captureFinanceExport:75][exports] copies a subset; its CSV receipts profile also
drops type/due/tags/tax treatment, even though JSON includes those values.
Invoices, credit documents, allocations and completed statements have no export
snapshot variant. The probe's real `receipts.json` and `cash.csv` show the loss.

**Useful behavior / local repair:** extend the existing snapshot/serializer with
explicit receipt↔movement, allocation↔obligation and original↔correction keys;
retain document type, source metadata, lines/history and reconciliation status/
snapshot. Include payment references. Offer a reviewed local evidence package
with original bytes and manifest hashes as a separate benchmark addition.
Do not add another agent exporter or recreate the ledger. Keep failure/retry,
formula protection, scope and epoch/team guards.

**Benchmark:** RIO's ordinary [export data card][rio-export-card] selects a Czech
package; [route handler][rio-export-route] invokes [the package builder][rio-package].
That code emits manifest IDs/filenames/SHA-256, attachments and universal bills/
suppliers/VAT files. Its POHODA/Money/HELIOS adapters are evidence of an implemented
handoff, not certified imports. In particular its historical rate-bucket heuristic
must not be adopted as current Czech tax logic. ezBookkeeping's [converter][ez-export]
serializes actual transaction/account/currency data; it is not a Czech tax exporter.

**Deduplication:** extend C20-002/003 and original 04-001 only for these omitted
relationships/content. File generation and Blob/download handling now exist;
do not repeat “Download only navigates.” One cross-domain export finding owns
this loss; Czech package formats are optional additions, not separate bugs or
legal requirements.

### 6. CZ-PF-06 — P2, supported report-currency recovery is incomplete

**Task:** inspect GBP cash alongside EUR/CZK cash in a CZK month report.
**Doorway:** Reports → missing rates → `/finance/exchange_rates` → Edit rate.

**Reproduced:** the rate editor rejects GBP→CZK 29.00 for 2026-11-02 and retains
the error; GBP sources remain `missing-rate` in the report. The same control
accepts EUR→CZK 25.00 and the report includes EUR -29.00 as CZK -725.00 with its
date/source. [Rate validation:50][rates] permits only EUR/KWD/USD as source and
GBP/CZK as target, while [report queries][reports] admit six reporting currencies
and source cash already includes GBP. JPY receipts are supported, but JPY is
also absent from rate entry. No silent inverse/nearest-day conversion occurs.

**Useful behavior / local repair:** derive valid explicit pairs from supported
source/report currencies and preserve exact dated provenance. Validate a positive
reviewed per-unit rate, retaining exclusions until repaired. This is manual local
input, not a request for a ČNB/provider fetch. Applicable-rate policy is a separate
accounting decision. The [ČNB published table][cnb] demonstrates why published
date and units matter; it quotes some currencies per 100 or 1000 units.

**Benchmark / deduplication:** [ezBookkeeping's rate editor][ez-rate] allows a
currency chosen relative to the user's default and sends the reviewed amount
ratio. Its latest-rate model is not proof of historical tax conversion. Count
once with settings/report review near C19-003/007/009; C19-010's nonfinite-rate
bug is not reproduced. This is a conditional blocker for that mixed-currency
report, lower priority because missing amounts are visibly excluded.

## Useful additions and nonblocking polish

These do not reopen authored bugs or create a statutory release checklist.

| Area | Current evidence, practical value and focused local addition |
| --- | --- |
| Real local bank-file parsing — benchmark addition | `/finance/import_upload` validates a filename/account; [reviewedLedgerImport][imports] generates finite GBP/EUR seed rows, not rows from selected file bytes. Mapping/commit/undo are real local transitions around that finite dataset. For actual Czech bank handoff, add a browser-local CSV parser, reviewed column/date/decimal mapping and stable batch/row IDs; keep current undo guards. EZ's [DSV importer][ez-import] reads supplied bytes, separators, encodings and decimal settings; its CAMT/OFX/MT converters are further optional formats. No upstream parser or bank was executed. Do not count provider connectivity as this gap. |
| Czech payment references — useful addition | `/finance/transaction_new` already commits a free reference (`input_625`); supplier/invoice settlement cash has canonical IDs. Separate VS/SS/KS, bank transaction ID and IBAN would reduce manual matching; preserve leading zeros and export them. They are not asserted here to be universally mandatory invoice fields. First fix the existing reference omission in CZ-PF-05. |
| Accrual/VAT period and month-end working papers — scope addition | `/finance/reports` is explicitly cash by transaction date. It is useful for cash review but cannot stand in for receivables/payables ageing, tax-base/rate summaries, journals/trial balance, accruals or currency revaluation. Add local review/export views over supported records only if that scope is chosen. Entities keeping accounting have financial-statement obligations distinct from this cash report; applicability depends on regime/category. [Official accounting overview][fs-accounting]. Neither benchmark proves a Czech statutory ledger, and this report does not prescribe one. |
| Spreadsheet convenience — polish | Current UTF-8 BOM CSV/JSON bytes are usable; Czech decimal-comma/semicolon preferences would reduce import setup. EZ's [DataExportDialog][ez-export-ui] defaults to semicolon format for decimal-comma locales and offers preview/copy/download. Reuse current serializer/download owner. Authored English financial prose is not a defect. Any added Nessie control still needs all seven locales. |

## Legal applicability and unresolved limits

Official primary sources were checked by browsing on **2026-11-08**. VAT-document
claims above concern the stated Czech VAT regimes. General bookkeeping usefulness,
accounting under the Accounting Act, income-tax evidence and VAT evidence are not
interchangeable. No blanket IČO/DIČ, signature, QR-payment, Czech-language invoice,
filing-format or storage-service requirement is inferred from model memory.

The Financial Administration's July 2026 answer is current administrative
guidance with its own case-specific qualification. Its accounting overview
confirms functional-currency alternatives; “every Czech business must keep all
amounts only in CZK” would be wrong. The e-Sbírka search index labels the cited
VAT text current from 1 January 2026, but also warns of possibly unprocessed
amendments; direct opens yielded no readable body. Section extracts were checked
through the official index, with the 2026 Financial Administration guidance used
for cross-checks. This is sufficient to identify the missing data dimensions,
not a full amendment audit, rate-classification opinion or statutory approval.
The report deliberately makes no filing-deadline or retention-period claim.

No existing root browser run was interrupted, borrowed or credited as a pass.
No browser or strict typecheck was needed for this source-only assignment; those
remain the coordinator's integrated acceptance work. The source probes invoke
actual reducers/selectors/serializers and inspect current projections, but do not
prove rendered entry, browser picker/save behavior, real taxpayer validity or
arbitrary financial datasets. RIO/EZ were code comparisons, not executed products.
Their identity/auth implementations were not copied or proposed for Nessie.

Only the owned report/probe should be integrated. Shared source/settings/ledger/
business/export reviewers should consolidate the overlap mappings above before
changing counts. No layout Lxx finding is added. Historical reports and delivery
rows have been left intact.

[routes]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/navigation/finance-surfaces.ts
[rollout]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/navigation/section-feature-flags.ts
[receipts]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-model.ts
[receipt-editor]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-editor.ts
[receipt-record]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-record.ts
[receipt-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-lines.ts
[originals]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-source.ts
[files]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-files.ts
[handoff]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-handoff.ts
[policy]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-allocation-policy.ts
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-model.ts
[accounts]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-accounts.ts
[transactions]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-transactions.ts
[business]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/business-model.ts
[invoice-editor]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/invoice-editor.ts
[business-view]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/business-projection.ts
[lifecycle]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/invoice-lifecycle.ts
[reports]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/report-model.ts
[rates]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/rate-record.ts
[correction]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-correction.ts
[reconciliation]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-reconciliation.ts
[exports]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-export-model.ts
[export-file]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-file-actions.ts
[agent-record]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-record.ts
[supplier-joins]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/supplier-joins.ts
[imports]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/ledger-imports.ts
[rio-invoice]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx
[rio-review]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx
[rio-schema]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/prisma/schema.prisma
[rio-export-card]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ExportDataCard/ExportDataCard.tsx
[rio-export-route]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/exports.js
[rio-package]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js
[ez-export]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/converters/default/default_transaction_data_plain_text_converter.go
[ez-rate]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/exchangerates/list/dialogs/UpdateDialog.vue
[ez-import]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/converters/custom/custom_transaction_data_dsv_file_importer.go
[ez-export-ui]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/DataExportDialog.vue
[ez-transactions]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go
[fs-rates]: https://financnisprava.gov.cz/cs/dane/danovy-system-cr/popis-systemu
[fs-identity]: https://app.fs.gov.cz/dotazy-verejnosti/dotaz/zadost-o-metodicke-stanovisko-k-rozsahu-identifikacnich-udaju-odberatelu-na-ucetnich-dokladech-4929
[fs-accounting]: https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/ucetnictvi/obecne-informace
[vat-fields]: https://e-sbirka.gov.cz/sb/2004/235?odkazId=22700129&predmetneDatum=2010-06-30
[vat-credit]: https://e-sbirka.gov.cz/sb/2004/235?odkazId=22700129&predmetneDatum=2010-06-30
[cnb]: https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/index.html
