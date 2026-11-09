# UK accountant after-fix source review

The repaired local document and handoff model preserves substantially more of
the accountant's evidence. Three P2 residuals remain: the shared validator can
approve the wrong domestic currency, invoice readback omits saved line rates and
unit prices, and a goods-return credit has no structured credited quantity.
The first is a broken local review contract. The latter two are unfinished
parts of the accepted UK-01/02/03 accountant additions. None reinstates the old
claims that credits are scalar-only, exports contain no bytes, or reconciliation
cannot carry older unmatched items. This is not statutory-readiness approval.

## Revision, ownership and verification

- Exact assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-24f14176`.
- Branch: `t3/uk-accountant-review`; clean at admission.
- Reviewed product: `01e9a757f839c0704876459045950e82ffa0ef3d`.
- Reviewed tree: `03697eae645d44dbaf7554191985093060927432`.
- Environment: Maxis, Windows, Node `v24.19.0`, 8 November 2026.
- Read the Finance mock contract, post-fix delivery ledger, all eight post-fix
  implementation receipts, the earlier UK review/probe, relevant accounting
  workflow/Czech overlaps, original business/export reports and C12/13/15/16/19
  dispositions. Historical observations remain unchanged at their cited revisions.
- Applied the fetched [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).
- Only this report and its [bounded probe](04-uk-accountant.probe.mjs) are changes.
  No child, PR, merge, dependency install, borrowed dependency tree, build,
  browser, dev server, package suite, database, provider or native work occurred.
  No ChatterBox tools were used; delivery is to the T3 coordinator.

Run from the assigned worktree:

```powershell
node --check docs/testing/finance-mock/completeness-20261107/final-acceptance/04-uk-accountant.probe.mjs
node docs/testing/finance-mock/completeness-20261107/final-acceptance/04-uk-accountant.probe.mjs
```

Both commands passed. Six observation groups execute the exact pinned Git blobs
using Node's built-in type stripping and module hooks, with no installed
dependencies. The probe finds projected controls, dispatches their declared
actions through `applyFinanceCommand`, uses `setBusinessField`/`setFinanceSearch`,
then inspects committed records, projections and serialized Blobs. Its older
unmatched-item case is an explicitly identified statement-selector fixture;
it is not an independently exercised browser reconciliation journey. Passing
characterization assertions reproduce the residuals, not product acceptance.

The coordinator reports 376 focused units and desktop/phone credit-line and
handoff acceptance. I read those receipts but did not rerun or independently
observe the browsers. Final combined browser replay remains open. React
rendering, focus, Back-stack behavior, downloads to disk and every failure
branch are unclaimed here. Preliminary probe attempts used an absent action
ID, an already-cleared October item and a strict comparison of JSON-omitted
`undefined`; those harness assumptions were corrected before the passing run.

## Residuals, deduplicated

| Priority | Existing contract | Current residual and owner |
| --- | --- | --- |
| P2 | UK-01 / UK-03, shared with CZ-PF-02/03 | Wrong domestic-currency denomination can pass explicit review. Tax-document owner; one shared validator repair. |
| P2 | UK-01 / UK-03; related C13-001/003 and C15-006 | Issued invoice detail/preview drops saved unit price and tax-treatment/rate readback. Invoice presentation owner. |
| P2, accepted accountant addition | UK-02; related C15-001/004 and C16-007, shared with CZ-PF-04 | Original quantity is retained correctly, but there is no structured credited quantity for a goods return. Credit-document owner. |

These are three residuals, not new independent PF/C/L counts. There is no new
layout finding or screenshot claim. Fixes should stay in the existing owners;
new Nessie controls require all seven locales. Imported English wireframe copy
does not create a translation defect.

### UK-01 / UK-03: a GB review accepts EUR as domestic tax on a GBP document

**Reproduction.** Finance → Invoices → New invoice. Keep GBP and the default
20% design line (£90 tax). Choose Standard/full document and GB. Supply a buyer
address, supply date `2026-11-02` and tax point `2026-11-03`. Check
Domestic-currency tax reviewed; choose EUR, amount `108.00`, conversion date
`2026-11-03`, rate `1.2` and any nonempty source. Save draft → Issue invoice →
confirm. Probe `UK-AF-06` executes those projected actions.

**Expected:** a known GB domestic-tax review accepts GBP as its domestic
denomination; a contradictory entered denomination remains a recoverable field
error. **Observed:** Save and Issue both succeed. The issued record contains
`currency: 'GBP'`, `jurisdiction: 'GB'`, `domesticTaxReviewed: 'true'`,
`domesticCurrency: 'EUR'` and `domesticTax: '108.00'`. Saved tax facts and the
joined handoff retain this contradictory review rather than correcting it.

**Cause:** [`taxDocumentIssues`][tax-validation] calculates `domestic = 'GBP'`,
but enforces that denomination only under `foreignTax`. That condition is false
when the original document already uses GBP. The other branch then validates an
ordinary GBP→EUR conversion. The same validator serves invoice, receipt and
credit reviews; this is one defect, not three separately reproduced failures.

**Minimal repair:** tax-document owner should enforce the known jurisdiction's
domestic denomination whenever domestic-tax review is explicitly selected,
independently of whether mandatory foreign-currency evidence applies. Retain the
existing same-currency amount/override and dated foreign-rate rules. Add a
focused GB/GBP wrong-denomination regression and its CZ equivalent. No automatic
tax-policy selection or backend is needed. This conclusion follows from the
local field meaning and the validator's own explicit GB→GBP mapping.

The complementary foreign-document path works in the probe: an EUR invoice
with €20 tax refuses missing domestic review and a £17.01 amount without an
override explanation, then accepts £17.00 at an explicit `0.85` rate/source/date.
The credit has its own £4.25 review against its €5 tax; it does not borrow the
invoice's £17.00 amount.

### UK-01 / UK-03: invoice detail cannot show the saved treatment or unit price

**Reproduction.** Finance → Invoices → New invoice. Enter quantity `4`, unit
price `100.00`, description `Sample item`, treatment `5% VAT`, currency EUR; complete the deliberate GB tax
review above with £17.00 evidence, then Save/Issue → Preview. Probe `UK-AF-01`
executes admission/issue and inspects the actual projected preview.

**Expected:** the existing invoice detail/preview lets the reader inspect the
saved unit price and explicit tax treatment beside each line. **Observed:**
[`invoiceTable`][invoice-table] emits only Line / Net / VAT / Total. The row is
`4 × Sample item | €400.00 | €20.00 | €420.00`; neither `€100.00` nor `5% VAT`
appears. A zero-rated handbook shows €0.00 VAT, with no treatment label to
distinguish it from Exempt, Outside scope or Reverse charge. The shared table
function receives `item.price` and `item.tax` but does not project either.
`projectTaxDocuments` adds party/date/conversion facts, not those line facts.

This is a readback loss, not missing 5% arithmetic: `lineTotals` calculates 5%
and 20%, and preserves zero/exempt as different choices. The committed invoice
and joined export keep `price` and `tax`. No claim that the exported treatments
are collapsed is supported.

**Minimal repair:** invoice presentation owner should extend the existing
canonical line table/readback with the retained unit price and treatment/rate;
reuse it for issued detail and previews. Keep narrow-screen composition in the
shared table and translate any added Nessie column labels in seven locales.
Verify two otherwise equal zero/exempt lines remain visibly distinguishable.
This completes the previously accepted UK-01/03 readback request; it does not
require PDF generation or prove that the document is legally valid.

### UK-02: original quantity does not describe the quantity credited

**Reproduction.** Continue from the four-unit invoice above. Credit or cancel →
Prepare credit note. Enter €105, reason `One item returned`, Tax breakdown
reviewed, design net reduction €100 and tax reduction €5; leave the handbook's
reductions zero. Complete the credit's own document review and GBP evidence.
Review → Confirm → View credit/History, then Accountant handoff. Probe
`UK-AF-02` and the parsed JSON/CSV in `UK-AF-05` execute these record paths.

**Expected for the accepted goods-return task:** a structured credited quantity
can distinguish one item returned from a discount across all four original
items. **Observed:** [`CreditLineDifference`][credit-lines] contains only
`originalLineId`, `netMinor` and `taxMinor`. The stored design difference is
`-10000/-500`; `CreditDocument.original.lines[0].quantity` remains `'4'`.
[`lineFacts`][credit-view] displays the description and monetary differences;
there is no credited-quantity field in editor, review, History or export.
The free-text reason can explain the return, but is not structured quantity.

The original snapshot is correct and must stay unchanged. It does **not** say
four units were credited. Nor can the credited quantity safely be derived as
net reduction divided by original unit price: a price allowance can have the
same monetary result. This is an unfinished part of the earlier accepted UK-02
document task, not corruption of the implemented monetary-allocation contract.
That narrower contract passes: the probe retains signed differences by original
line ID, rejects €301 net after €100 of the original €400 net was already
credited, and leaves original invoice amounts and cash unchanged.

**Minimal repair:** credit-document owner should add an explicit optional
quantity/return decision to the same reviewed original-line allocation, retain
it through review/History/handoff, and validate successive quantity reductions
when that decision applies. Monetary-only allowances must remain possible;
never relabel the original quantity as credited quantity. Reuse the existing
credit editor and translate the added controls. This adds no refund authority
and supplies no statutory approval.

## Repaired contracts and boundaries

| Area / ordinary doorway | Current source outcome and evidence |
| --- | --- |
| Invoice facts: Invoices → New/Edit → Preview/Save/Issue | `Invoice.document` and `TaxDocumentReview` retain seller/buyer names, addresses and tax IDs; supply, tax-point, received dates and optional tax-period text. `validateInvoice` gates the selected full-document review. `invoiceReferenceClash` gates duplicate references. `reduceInvoiceEditor` keeps addressed drafts/preview snapshots and explicit Discard; issued seller facts use the retained review. Probe UK-AF-01 exercises required domestic evidence and issue, not every identity/Discard branch. UK-01 uniqueness is not reopened. |
| Rates/treatments: invoice/receipt line, supplier and review defaults | `projectTaxTreatments` offers 5%/20% as well as the other supported rates, zero, exempt, outside-scope and reverse-charge choices. `lineTotals`/`lineTaxMinor` use exact line arithmetic. Currency edits do not choose policy. Probe UK-AF-01 checks calculations; receipt/supplier handling is source-inspected. Remaining readback loss is grouped above. |
| Numbered credits: invoice → Credit → Review → History | `prepareCreditDocument`, `creditDocumentIssues` and `commitCreditDocument` retain a numbered immutable credit, original invoice snapshot, signed differences, optional evidence identity and an independent document review. Line capacity subtracts earlier reviewed differences; confirmation is idempotent and validates unchanged original facts. The probe commits two distinct credits and checks the first stays unchanged; no cash is generated. UK-02's old scalar-only defect is repaired. |
| Pending tax review | A total-only credit has `taxReview: 'pending'`, no invented net/tax/line allocation, and explicit `pendingHelp` in review/History. Selecting a tax-document format without a reviewed line breakdown is refused. Probe UK-AF-03 and handoff bytes preserve that distinction. A reviewed monetary breakdown is also not a VAT entitlement determination. Committed pending credits have no demonstrated in-app amendment/reapproval path; their limitation remains explicit and can be reviewed outside this mock. No mutation path or automatic allocation is silently promised. |
| 6 April reporting metadata: Preferences → Reporting preferences; Reports → chosen dates | `validYearStart` and `reportFinancialYear` retain month/day and derive the enclosing year from From. Probe UK-AF-04 saves April 6, gets `2026-04-06`–`2027-04-05`, and gets no single-year claim for an end date of April 6, 2027. This closes UK-06/C19-007's day/metadata issue at source level. It does not choose a taxpayer's tax year or alter the explicit report dates. |
| Reconciliation: Accounts → account → Reconcile | `statementOpeningMinor` uses the preceding retained complete close. `statementCandidates` carries older unmatched entries and excludes previously cleared identities. Completion, blocked backdating and `reopenedStatementChain` preserve chronological repair/history. The probe checks the £12,879.07 seed anchor and, with an explicit uncleared-bus fixture, carries that October item with a £12,894.07 anchor. UK-07/PF02-02/CZ-PF-01 is repaired by source; current browser acceptance is the coordinator's separate receipt. No statutory period-close claim. |
| Corrections and cash reports | `cash-integrity-presentation` shows original, previous/corrected totals, dated difference and reason. `report-model` excludes adjustments from income/spending while balances/activity include them; the visible exclusion and `reports.basis` explain this. `ReportSource.correctionOf` and the handoff preserve the relationship. UK-05/C16-002/C19-004 is a documented cash-policy boundary, not a newly reproduced missing correction or wrong spending sum. An accrual/tax report remains unimplemented and unclaimed. |
| Joined handoff: Reports → Ask agent for a report or export → Records → Accountant handoff | `captureFinanceExport` removes account/category narrowing, retains explicit dates and uses `captureAccountantHandoff` over committed owners. Its finite closure carries invoices/credits/allocations, receipts/cash, corrections/transfers, suppliers/accounts and statement anchors. UK-AF-05 creates the actual JSON Blob (49,504 bytes), parses its credit snapshots and pending status, and parses the actual CSV serializer output (38,141 UTF-8 bytes), checking the reviewed credit's nested details equal JSON. Later source edits do not change the retained export. UK-04/PF01-003/PF02-07/CZ-PF-05's disconnected-content defect is repaired for this documented structured handoff. |
| Export cancellation/recovery and originals | The probe rejects XLSX, cancels without creating a file, clears the draft, reopens and creates JSON. `handleFinanceExportFile` checks team/epoch/actor, uses the shared saver/viewer, and records failure for retry. Browser save/retry is source-inspected here. `exportReceipt` retains document type, explicit sign, positive entered values, lines/history/document/source metadata; `sourceBytes: 'not-included'` is explicit. Originals remain separate receipt downloads. No ZIP/evidence-archive or filing-adapter acceptance is claimed. |

`TaxDocumentReview.taxPeriod` is optional `YYYY-MM` metadata, not a VAT-return
period allocation or a claim decision. No model stores recoverable input-tax
amount/proportion, a partial-exemption determination, a cash-accounting scheme or
a reverse-charge return calculation. Those were broader parts of historical
UK-03; they remain boundaries of the deliberately narrower local evidence
review, not newly counted authored defects. Ready means the local receipt's
review rules passed. It does not establish VAT recoverability. A reverse-charge
choice with no supplier-charged VAT does not mean the return contains no tax.

Team generation retirement in `mock-store` resets the fictional tab state;
invoice IDs scope editor fields and credit routes. These are browser-local
records, with financial parties as document facts. Nothing reviewed introduces
another server-side identity store, financial provider or durable books.

## Pinned reference comparison

All comparison reads used immutable Git objects, without running or changing
either reference application. RIO's working checkout remained clean.

- RIO: `C:/Users/ondre/Projects/receiptsinorder.com`,
  `8ab43b823902270d9e891396360b607b0309c3e1`.
  [`CreateInvoicePage` form/payload][rio-form] carries issuer/customer facts,
  numeric rate/classification and amounts, but its submit still says TODO,
  logs, waits and navigates. Its [detail API][rio-detail] returns ordered line
  records and tax classification. These support retaining and exposing facts;
  they do not establish a working RIO invoice-create GUI or UK correctness.
- RIO [`buildExportRows`][rio-export] includes tax rate, source and original
  filename; [`resolveEvidenceFiles`][rio-evidence] retrieves evidence bytes and
  hashes. Nessie's new joined structured export now preserves the local joins
  that were missing. It deliberately excludes original bytes rather than
  claiming RIO-style evidence packaging. That distinction is disclosed, not a
  missing-download regression.
- ezBookkeeping bare cache:
  `C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107/.artifacts/benchmarks/ezbookkeeping.git`,
  `ec335702d633074e8963a9a7e81123c910d73992`.
  [`ReconciliationStatementPageBase`][ez-reconcile] keeps account/start/end
  scope; its [plain-text converter][ez-export] distinguishes balance
  modification, income, expense and transfer and carries both account
  currencies/amounts. This supports explicit scopes and cash-kind distinctions,
  not a demand for a VAT ledger, invoice credit system or statutory close.

No upstream implementation was credited with VAT compliance. Neither pin makes
its whole menu a required Nessie feature list.

## Legal citations and final limits

I did **not independently recheck legal pages** during this source-only turn.
The earlier [UK report](../post-fix/04-uk-accountant.md) says it checked these
official primary sources on 8 November 2026: [HMRC Notice 700, VAT invoices and
credits](https://www.gov.uk/guidance/vat-guide-notice-700), [VAT rates](https://www.gov.uk/vat-rates),
[Notice 700/21, records and digital links](https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021),
[VAT records](https://www.gov.uk/charge-reclaim-record-vat/keeping-vat-records),
and [self-employed records](https://www.gov.uk/self-employed-records/overview).
Any legal context inherited from that report relies on those previously checked
citations, not a fresh currency/applicability determination here. The residuals
above are source facts and local/accountant contract assessments, not new legal
advice or a conclusion that a particular invoice qualifies under those notices.

VAT returns, statutory accounts, MTD end-to-end compatibility, tax entitlement,
durable retention, live providers and native behavior remain outside the claim.
The coordinator still owns the final combined rendered replay. This review
does not replace it or alter the historical delivery ledgers.

[tax-validation]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/tax-document.ts#L38
[invoice-table]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/business-projection.ts#L48
[credit-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/credit-lines.ts#L4
[credit-view]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/credit-document-presentation.ts#L18
[rio-form]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L14
[rio-detail]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L143
[rio-export]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/exports.js#L8
[rio-evidence]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/export-packages/shared.js#L91
[ez-reconcile]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L59
[ez-export]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/converters/default/default_transaction_data_plain_text_converter.go#L22
