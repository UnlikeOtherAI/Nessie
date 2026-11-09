# Czech accountant review after the fixes

The reviewed local document workflows now retain the main Czech accountant
additions: explicit rates and treatments, reviewed counterparties and dates,
dated CZK tax evidence, independent corrective documents and joined CSV/JSON.
The earlier six Czech findings do not reproduce in their original forms.
Three residuals remain: unresolved supplier-document links in the handoff,
asymmetric invoice/credit reference validation, and an untranslated new rate
label. The first prevents a complete handoff of the existing supplier examples.
This is not statutory-readiness approval.

## Revision and ownership

- Exact assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-721276b2`.
- Branch: `t3/review-czech-accountant-finance`.
- Reviewed source and starting HEAD: `01e9a757f839c0704876459045950e82ffa0ef3d`.
- Reviewed tree: `03697eae645d44dbaf7554191985093060927432`.
- Host: Maxis, Windows, Node `v24.19.0`, 8 November 2026.
- Initial status was clean. Only this report and its matching probe are owned
  changes. No parent or sibling worktree, historical report, product file or
  reference checkout/cache was changed.
- Read `docs/testing/finance-mock.md`, post-fix `delivery.md`, implementation
  reports `01` through `08`, the original Czech/UK/receipt/accounting reviews,
  and relevant original business, source-evidence, invoice and payment reports.
  Historical PF/C/L observations remain evidence at their own revisions.
- Writing follows the fetched internal [Unslop skill][unslop]. No ChatterBox
  tools were available; reporting is to the assigning T3 coordinator only.

The [bounded probe](03-czech-accountant.probe.mjs) reads **only the pinned Git
objects**, strips TypeScript with Node built-ins and executes the real composed
projections, field handlers, reducers and serializers. It imports no installed
dependencies. It completed eight observation groups: five supported-contract
checks and three assertions reproducing the residuals. All characterization
assertions passed; three deliberately confirm defects.

```powershell
node --experimental-vm-modules docs/testing/finance-mock/completeness-20261107/final-acceptance/03-czech-accountant.probe.mjs
```

The probe prints its receipt to stdout and starts no helper or service. No
build, install, dev server, browser, screenshot, package suite, database, native
job, provider call, PR, merge, watch or delegation ran. The parent's 376 focused
unit passes and desktop/phone credit-line/handoff acceptance are supplied
context, not independently repeated results. Final combined browser replay
remains parent-owned and unclaimed here. Source execution does not establish
browser entry, focus, dialog dismissal, file-picker or OS download behavior.

## Accountant tasks and actual contracts

Routes below are relative to the selected team's `/finance` surface. The live
field chain in `FinanceMockScreen.tsx:234` calls the receipt/line/business field
owners before generic fields. `applyFinanceCommand` composes domain reducers
and resolves the destination; `projectFinanceRecords` reads the same records.
The probe checks projected non-Help controls and committed outcomes rather than
counting destinations as acceptance. It invokes named screen contracts without
mounting React or claiming complete browser navigation.

| Task, home and doorway | Source result at the pinned revision | Verification and boundary |
| --- | --- | --- |
| Invoices → New invoice → details/lines → Save → Issue | `invoiceTaxChoices` distinguishes 21%, 12%, 20%, 5%, zero, exempt, outside-scope and reverse charge. `lineTaxMinor`, `lineTotals` and receipt arithmetic share exact once-rounded line-net calculation. `validateInvoice` rejects invalid dates, unsafe totals and chosen full-review errors. Currency does not choose a tax policy. | Probe creates a distinct EUR invoice with a 100.00 line at 21% and a 60.00 zero-rated line: net 160.00, tax 21.00, total 181.00. Other listed choices/arithmetic are source-inspected, not separately browser-tested here. |
| Invoice/receipt editor → Tax-document review → retained parties/dates | `TaxDocumentReview`, `invoiceTaxDocument` and `receiptTaxDocument` belong to their existing document drafts. They retain seller/buyer name, address and tax ID; format/jurisdiction; supply, tax, received and period fields. Standard review validates required parties and dates. | Probe retains both reviewed parties, distinct 2/3/5 November dates and `2026-11` metadata. Preview stays isolated from a later buyer edit; Discard restores the committed draft; Save/Issue retains the reviewed seller. No registry identity validation is claimed. |
| EUR document → Czech review → CZK tax evidence | `taxDocumentIssues` requires reviewed domestic evidence for nonzero foreign tax under the chosen standard CZ review. `taxDocumentConversionMinor` uses the explicit per-unit decimal rate, date and source; a differing reviewed amount requires a reason. | Probe rejects missing evidence and an unexplained 514.51 CZK override of 21.00 EUR × 24.5 = 514.50 CZK, then accepts an explanation. The retained date is 3 November. This verifies input/rounding provenance, not that the chosen rate/date is legally appropriate. |
| Invoice → Credit or cancel → Prepare credit → Review/Confirm → History | `prepareCreditDocument` snapshots the original invoice; `creditLineIssues` checks original-line identity and remaining reviewed net/tax capacity; `commitCreditDocument` retains a numbered, dated, reasoned immutable record. The credit has its own party/date/domestic-tax review. | Probe commits a 12.10 EUR reduction: design net −10.00, tax −2.10; handbook zero. Its own tax evidence is 51.45 CZK at 24.5 on 8 November. Original snapshot and cash are unchanged. A later 91.00 net reduction exceeds the design line's remaining 90.00 and is refused; leaving clears its pending draft. No refund is inferred. Reference residual CZ-AF-02 remains. |
| Receipts → Enter manually → Credit note → original-document selection | `editReceiptTaxDocument` captures the chosen original's ID, revision, reference, currency and amounts; `receiptTaxIssues` rejects stale/retired selected originals on a reviewed save. An external original reference is a deliberate alternative. | Probe saves a separate purchase credit with positive entered 100.00/21.00/121.00 and the retained OL-1082 snapshot, then discards an unsaved review edit. Export supplies `documentSign: -1`; it does not rewrite the original. Source trace covers stale-original rejection; that failure path was not browser-exercised. |
| Receipt → Original → View/Download/Replace; credit → supporting original | `selectReceiptOriginal` selects the exact receipt/source/page, never another primary source on a missing address. `sourceId` and source metadata survive structured export; `handleFinanceExportFile` uses the existing viewer/saver and epoch/team/access guards. | Probe reads the OfficeLab authored SVG Blob (1,010 bytes) and gets no Blob for an unknown source ID. Picked-original byte identity, replacement and browser retry remain covered only by the parent's cited acceptance, not by this probe. |
| Reports → period/currency; Preferences → dated rates/reporting | `selectFinanceReportSnapshot` declares `transaction-date-cash`, exact pair/date FX and explicit missing-rate/transfer/adjustment exclusions. Financial-year start day is metadata over explicit From/To dates. `statementOpeningMinor` uses the preceding retained close; mutation guards protect completed periods. | Probe saves GBP→CZK 29.00 dated 2 November, finds no 3 November rate, and confirms November's opening is 1,287,907 GBP minor units (£12,879.07). It does not replay reconciliation completion/reopening. Document tax period does not turn the cash report into a VAT report. |
| Reports → Ask agent for report/export → Records → Accountant handoff for this period | `captureFinanceExport` strips account/category report narrowing for handoff, uses the selected dates and captures committed records plus relationship closure. CSV contains typed rows with full nested JSON details; JSON retains the same supported owners. `exportReceipt` removes Blobs and explicitly declares `sourceBytes: not-included`. | Probe rejects XLSX, cancels without creating a file, then creates an actual JSON Blob (48,326 bytes) and serializes CSV (37,338 characters). It inspects signed credits, reviewed tax evidence, source/cash links and October statement anchor. Later draft editing does not change retained bytes. Supplier-document closure still fails CZ-AF-01. |

## Confirmed residuals

### CZ-AF-01 — P1 for the claimed joined handoff: supplier allocations have no exported obligation

**Broken local contract.** The handoff's own Help says it preserves relationships
between saved documents, cash, credits, allocations and statements. Existing
reachable supplier obligations still have no canonical document owner available
to its closure. This is not a request for a new payables backend.

**Exact reproduction:** Finance → Suppliers → Studio Power → SP-224 already
shows total £240.00 and retained £100.00 payment. Separately, Suppliers →
OfficeLab → CN-1082 → Link refund transaction → Link refund retains the existing
£12.00 bank refund. Create the November accountant handoff in JSON or CSV.
The probe follows the projected OfficeLab controls
`business-supplier-office → business-office-credit → button_523 → button_704`
and inspects the serialized handoff.

**Expected:** each included allocation resolves by its `recordId` to the retained
bill/credit and original relation, or an explicit unresolved/external-document
entry explains precisely what the export cannot supply. Supplier identities
needed by those included documents must be carried too.

**Observed:** both forms serialize allocations
`sp224-original → recordId: sp224, movementId: power-original, amount: 10000`
and `office-refund-link → recordId: cn1082, movementId: office-refund, amount: 1200`.
Neither ID exists in exported receipts, invoices or credits. `exclusions` is
empty. Studio Power's `power` supplier is absent as well. Cash is present;
the missing obligation and CN-1082→OL-1082 relation cannot be recovered by ID.
Matching bank prose or shared amounts would be guesswork.

**Cause:** [captureAccountantHandoff:47–50][handoff] follows allocation targets
only when they exist in `business.invoices`; supplier collection at line 74 is
derived only from exported receipts. [BusinessRecords/Allocation][business-model]
allows `sp224` and `cn1082`, but `settlements:165` supplies their £240/£12 totals
as constants. [documentRows:40][supplier-view] constructs CN-1082, and
`projectSuppliers` constructs SP-224 readback; neither is a `ReceiptRecord` or
the new sales `CreditDocument`. The [refund reducer:274][settlement] retains
the allocation without making those document facts canonical. This is an
existing model seam exposed by the newly promised export.

**Minimum repair and owner:** business/supplier owner with export owner. Give
the two existing authored obligations one retained document representation
reused by their current readback, settlement totals and handoff, with explicit
supplier/original IDs. Do not copy constants into an export-only dataset. If
these examples are deliberately excluded, export their unresolved links and
narrow the handoff's claimed coverage explicitly; do not silently omit them.
Add a focused assertion that every included allocation target resolves or has
an explicit exclusion, then let the parent replay the existing supplier/export
doorways at desktop/phone widths.

**Deduplication:** residual of **CZ-PF-05 / PF02-07 / UK-04**, adjacent to
historical **C16-004 / C17-008**. Count once as handoff completeness. The new
sales-credit and manually entered purchase-credit exports do work; this does
not reopen all of CZ-PF-04/05 or any layout L finding.

### CZ-AF-02 — P2: invoices can reuse an existing credit's reference

**Broken local admission contract, not a legal numbering opinion.**

**Exact reproduction:** Invoices → INV-014 → Prepare credit → amount £120.00,
reason Return → Review → Confirm accepts default reference `CN-001`. Invoices
→ New invoice → change Reference to `CN-001` → Save draft → Issue. The probe
executes `button_1026`, `button_1774`, `button_6764`, `button_942`, `button_969`
and inspects both committed records.

**Expected:** apply the same invoice/credit collision rule in both creation
orders, with the current recoverable reference error and the entered draft
preserved. If separate namespaces are intended, validation and readback must
state that consistently.

**Observed:** `credit-inv014-1` and issued `inv-local-0-1` both retain `CN-001`.
No invoice error is set. Their internal IDs remain distinct, so no overwrite or
money corruption is claimed; human reference lookup becomes ambiguous.

**Cause:** [creditDocumentIssues:59–62][credits] refuses references already used
by either a credit or an invoice. [invoiceReferenceClash:146][business-model]
searches invoices only. `reduceInvoiceEditor` uses that narrower predicate for
both Save and Issue; New invoice's automatic reference loop also ignores credits.

**Minimum repair and owner:** invoice/credit owner. Share the existing reference
admission rule across both document writers and automatic candidate numbering;
test both creation orders plus editable recovery. No new numbering service or
statutory rule is needed.

**Deduplication:** residual of **UK-01's unique-reference subset**, overlapping
**CZ-PF-04 / UK-02** corrective-document identity. Historical **C13-001** header
persistence is working; do not count this as its original save-no-op defect.

### CZ-AF-03 — P2 release-copy requirement: the new rate-direction label stays English

**Broken seven-language control requirement; rate arithmetic works.**

**Exact reproduction:** Preferences → Exchange rates → edit/add a dated pair;
choose GBP → CZK. Inspect the amount field under the Czech language choice.
The source projection always assigns `Rate: 1 GBP in CZK` to `input_1468`.
The probe confirms that `labelKey` is absent while its Help uses the translated
`configuration.rateHelp` key.

**Expected:** translate this newly authored Nessie label in every supported
language while retaining the currency codes as values. Imported English
wireframe prose is separately permitted and is not reported here.

**Observed/cause:** [projectRateRecord:66][rates] builds the new English string
directly. [MockFields:12][fields] translates a label only when `labelKey` exists;
it otherwise renders `props.label` verbatim. Language selection cannot change
that source-generated label. This is a static rendering-path conclusion;
no Czech browser screenshot was taken.

**Minimum repair and owner:** configuration/i18n owner. Use a translated label
plus a currency-only suffix, or the shared field label interpolation mechanism;
add all supported catalogs and run translation lint. Preserve the exact-date
and per-unit meaning already present in Help.

**Deduplication:** **CZ-PF-06** rate-control repair's copy residual. No new
arithmetic defect or historical **C19-010** nonfinite-rate regression is claimed.

## Historical disposition and scope

| Earlier ID | Current disposition in this re-review |
| --- | --- |
| CZ-PF-01 / PF02-02 / UK-07 | Original recalculated-opening/missing older-candidate cause is repaired in `ledger-statement-chain` and the guarded ledger writer. Probe checks the anchor only; complete chronological recovery is the parent's acceptance responsibility. |
| CZ-PF-02 / UK-03 | Fixed-rate-only limitation is removed. Explicit choices and shared arithmetic exist; no currency-derived policy is added. |
| CZ-PF-03 / UK-01 remainder | Party/date/domestic-evidence controls now retain their own reviewed snapshots. Probe confirms ordinary invoice validation/preview/save/issue and receipt discard. No statutory approval follows. |
| CZ-PF-04 / UK-02 | Scalar-only credit storage is replaced by independent documents, signed original-line allocations and credit-specific evidence. Purchase credits retain original facts. CZ-AF-02 is a narrow reference-validation residual. |
| CZ-PF-05 / PF01-003 / PF02-07 / UK-04 | General omission of lines/history/credit sign/cash joins is repaired. CZ-AF-01 isolates the still-unresolved authored supplier obligations. Original-file bytes remain deliberately separate. |
| CZ-PF-06 | All six report currencies and exact pair/date editing exist. Probe confirms GBP→CZK save. CZ-AF-03 concerns new control translation only. |

The accountant additions were accepted frontend scope, distinct from the
original authored behavior. Their presence does not claim a VAT return,
control statement, journal/general ledger, accrual accounts, depreciation,
currency revaluation, tax recoverability calculation, statutory invoice approval
or durable accounting archive. I do not count those services as residual bugs.
Cash corrections preserve their original and dated delta; income/spending
excludes `adjustment`, while balance/activity and handoff retain the relation.
That is the stated cash-report boundary, overlapping UK-05 rather than a new
claim that the adjustment disappeared.

The handoff selects receipts by their main document date, invoices by issue
date, credits by correction date and cash by transaction date, then includes
related records outside the period. Tax/supply/received dates remain document
facts; `taxPeriod` is not a VAT-period selector. Dated report FX and document
domestic-tax review are separate explicit decisions. Neither chooses a legal
scheme or verifies the supplied rate against an authority. CSV's nested JSON
is useful for preserving facts; it is not a Pohoda/Money/Helios adapter. Receipt
originals require separate downloads. Reload/sign-out/team-generation retirement
resets the browser-local store; source and financial facts are not durable books.

## Pinned reference comparison and legal limits

Both references were read using Git objects only, without executing or changing
their apps, checkouts or caches.

| Reference at supplied revision | Relevant comparison and limit |
| --- | --- |
| RIO `8ab43b823902270d9e891396360b607b0309c3e1`, `C:/Users/ondre/Projects/receiptsinorder.com` | `ReceiptReviewPage.tsx` binds numeric rate/amount/tax-ID fields into its PATCH mutation and optimistic readback/rollback. `CreateInvoicePage.tsx` still logs a payload, waits and navigates; its form is not proof of completed invoice creation. `API/src/services/czech-export.js` builds evidence filename/hash manifests, universal tables and separate attachments in a ZIP. This supports explicit evidence/identity and omission disclosure as a handoff principle, not a requirement to copy its backend or vendor files. Its VAT bucket thresholds are not adopted as current Czech policy or compliance evidence. |
| ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992`, supplied bare cache under `C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107/.artifacts/benchmarks/ezbookkeeping.git` | `default_transaction_data_plain_text_converter.go` exports type, both accounts/currencies/amounts, categories, tags and description; it is a cash-data comparison. `UpdateDialog.vue` saves a custom currency ratio; it does not prove the dated document-tax provenance now supported by Nessie. No Czech tax-document or corrective-document implementation is established by those files. |

No new country-law conclusion is made here. The origin of the earlier Czech
data-field/rate/correction requests relies on the official-source check recorded
in the [historical Czech review](../post-fix/03-czech-accountant.md#legal-applicability-and-unresolved-limits)
on 8 November 2026: [Financial Administration tax-system description][fs-rates],
[its 2026 document-identification answer][fs-identity] and [accounting overview][fs-accounting].
I **did not independently recheck** those official texts or amendments in this
source-only review. The old e-Sbírka links carry a historical-date query and
are not adopted here as proof of current statutory wording. Nothing in this
report establishes applicable taxpayer regime, correct rate classification,
filing eligibility or statutory readiness.

[unslop]: https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md
[handoff]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/accountant-handoff.ts#L47
[business-model]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/business-model.ts#L146
[supplier-view]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/supplier-projection.ts#L40
[settlement]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/business-settlement.ts#L274
[credits]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/credit-documents.ts#L59
[rates]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/rate-record.ts#L66
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/MockFields.tsx#L12
[fs-rates]: https://financnisprava.gov.cz/cs/dane/danovy-system-cr/popis-systemu
[fs-identity]: https://app.fs.gov.cz/dotazy-verejnosti/dotaz/zadost-o-metodicke-stanovisko-k-rozsahu-identifikacnich-udaju-odberatelu-na-ucetnich-dokladech-4929
[fs-accounting]: https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/ucetnictvi/obecne-informace
