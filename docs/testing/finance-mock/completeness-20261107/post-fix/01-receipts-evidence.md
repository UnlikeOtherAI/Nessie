# Post-fix receipt evidence and accountant handoff review

Four functional failures remain at the required integrated revision: the receipt list hides distinct receipts from the same supplier; the retained alternate original has no ordinary doorway after a duplicate decision; CSV drops the credit-note type while exporting positive amounts; and fractional line arithmetic can reject a correctly rounded document total. Three findings belong to receipts and shared collections; the CSV finding belongs jointly to the export domain. Count it once across the review reports.

These failures affect ordinary month-end receipt preparation inside the authorized browser-local scope. Missing financial servers, durable storage, OCR, mailbox delivery and provider operations are separate delivery boundaries, not additional frontend defects in this report. No readiness to maintain real books is established.

## Revision, ownership and method

| Item | Exact value |
| --- | --- |
| Assigned checkout, confirmed before writing | `C:\Users\ondre\.t3\worktrees\Nessie\t3-3fe66337` |
| Assigned branch | `t3/post-fix-receipts-evidence-review` |
| Clean starting HEAD and required integrated source | `9d63a5afad76c23fcf645a61e331caa6f3c193d0` |
| Reviewed product tree | `d89e829416273a90f5acbd83c0fdf240094652a4` |
| RIO, read-only Git objects | `C:\Users\ondre\Projects\receiptsinorder.com` at `8ab43b823902270d9e891396360b607b0309c3e1`, tree `982d41ef1c67e01ccd914e887ed8231119f4eb0b` |
| ezBookkeeping, read-only bare cache | `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107\.artifacts\benchmarks\ezbookkeeping.git` at `ec335702d633074e8963a9a7e81123c910d73992`, tree `21dc5bdc305343dcc8c3d7886448cb470830064b` |
| Executed environment | Maxis, Windows, Node `v24.19.0` |

Read README/AGENTS, the Finance guide, navigation overview, testing/focused gates, financial guidance and the relevant integrated receipt, intake, supplier, collections, cash, export, settings, business, report, compact-task, control and chrome handoffs. Prose follows the fetched [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md). Historical C/L reports were used to identify overlap, never as evidence that an old failure remains. `delivery.md` and those reports are unchanged.

The owned [pinned probe](01-receipts-evidence.probe.mjs) loads the actual integrated TS/JSON Git objects using Node's type stripper and `vm.SourceTextModule`. It executes the shared field dispatch, reducers, projections, list adapter, source selection and export Blob generation. It replaces only React's external-store hook with `getSnapshot`; it does not render React. Each loaded source text has a SHA-256 in the output. Neither reference application is executed.

Run from the assigned checkout:

```powershell
node --experimental-vm-modules --no-warnings docs/testing/finance-mock/completeness-20261107/post-fix/01-receipts-evidence.probe.mjs
```

The final run completed with all probe assertions satisfied: **12 observation groups**, including four reproduced failures, supported paths, one benchmark limitation and one unranked validation observation. A successful probe exit means these observations were reproduced; it is not a product-suite pass. Results are outside tracked Git content at `.artifacts/post-fix/01-receipts-evidence/results.json` inside this owned checkout; SHA-256 `8b39d91d8421a08653caeecf84923765f7c27e6bea1c886ceafe3ca6b3bca9a2`. No screenshot is committed.

No dependency installation or borrowing, compiler, browser, dev server, API, database, native job, subdelegate, PR, merge or watch was used. This bounded Node probe needs no browser/compiler resource reservation; no such resource was acquired or left running. ChatterBox tools were unavailable, so registration/inbox checks could not run. Root combined browser checks are still pending for this review; their eventual result is not claimed here.

## What the reference code actually supplies

All Nessie citations below are immutable at the integrated SHA above, all RIO citations at its supplied pin, and all EZ citations at its supplied pin.

| Comparison | Actual code contract | Applicability and limit |
| --- | --- | --- |
| Receipt intake | [RIO `UploadContext.tsx:184–294`][R-upload] tracks files by returned storage key, preserves accepted/failed identities and completes the corresponding upload batch. | Compare local per-file validation, retained bytes, batch membership and recovery. Its remote storage, extraction and provider transport are excluded here. |
| Corrections | [RIO `ReceiptReviewPage.tsx:109–138,315–391`][R-review] binds supplier, document tax ID, date, currency, type, amounts and notes; Save patches the same document and rolls back optimistic detail/list changes on error. | Nessie now has real receipt commits and scoped drafts. RIO's two-decimal amount formatter is not an authority for JPY/KWD precision. |
| Original retrieval | [RIO `ReceiptPreviewPanel.tsx:13–130`][R-preview] selects a page and constructs its preview/download from document ID plus page ID; missing URLs do not produce a download control. | Compare the selected local Blob and ordinary retrieval doorway. It does not require synthetic originals for missing authored files. |
| List identity and bulk | [RIO `DocumentsTable.tsx:30–56`][R-table] uses `doc.id` for selection, opening and cards; [Inbox:18–104][R-inbox] applies search/status and paging. | Supports stable-record identity. RIO's ready-list “Export selected” button is disabled at this pin; it is not proof of a completed bulk-export path. Nessie's own authored selection flow is the controlling requirement. |
| Duplicates | [RIO duplicate service:222–255,320–363][R-duplicates] matches exact page hashes and retains reasons; [duplicate routes:154–177,359–415][R-duplicate-routes] distinguish choose-primary, keep-separate and merge, with page movement in the merge path. | Nessie correctly implements its finite OfficeLab canonical choice. Arbitrary picked-file duplicate review remains an addition, not missing OCR. RIO's choose-primary behavior must not be confused with its page-merging operation. |
| Accountant files | [RIO export rows:8–69][R-export] include original filename, source, tax rate and document identity. [ExportDataCard:61–109,175–206][R-export-card] reaches the package route; [package route:438–566][R-package-route] reaches the package builder. [Czech package:426–490][R-package] includes manifest files and attachments from [the evidence resolver:94–138][R-evidence]. | The package gives a useful evidence-to-row handoff pattern. This is source inspection, not an import or compliance pass. The resolver keeps only one file per extension; copying it would not prove all same-format pages survive. RIO's generic table also omits document type, so PF01-003 is an internal Nessie contract failure, not a claim that RIO solves it. |
| Transaction evidence | [EZ `transaction_picture_info.ts:1–29`][E-picture] retains picture ID and original URL; [mobile editor:393–428][E-editor] exposes each attached picture and add/view/remove operations. | Relevant only to stable evidence identity and retrieval. This picture workflow is not a supplier-invoice, legal evidence archive or complete accountant export reference. |

## Coverage matrix: doorways, state and readback

Routes are section-relative below; e.g. `receipts` means `/finance/receipts`. The shell adds the admitted organisation/team prefix. Each generic receipt route must retain `?receipt=<id>` through the [existing route adapter][N-route]. “Probed” means the pinned nonbrowser probe; “traced” means source inspection only.

| Accountant task and ordinary doorway | Input → commit/identity → readback/recovery | Result at integrated source |
| --- | --- | --- |
| Finance menu → Receipts → Upload (`receipts → upload`) | [File inspection][N-files] checks supported MIME/header/size; selection tokens fence stale callbacks. Keep files creates distinct receipt/source IDs and an identified batch; [batch rows][N-intake] reopen those receipts. | Probed: two picked files retain exact bytes; no-file/invalid rejection, replacement Cancel and stale selection work. Actual OS download/attachment rendering unclaimed. |
| Receipts → Enter manually (`receipt_manual`) | Fields enter a receipt-scoped draft; [commit][N-editor] creates `manual-N`, advances identity once and records saved fields. Cancel/dirty Leave use that owner. | Probed: both manual records are created. Ordinary reopening is broken by PF01-001. Saved correction/Cancel are separately supported. |
| Scan → accepted page order → Check outcome | [Capture reducer][N-capture] retains page/source identity, marks Processing and permits a bounded local review outcome. [Source projection][N-source] offers bytes only where actually available. | Traced. Finite capture, not a camera or OCR implementation. Missing authored pages correctly offer missing-source recovery; no new defect inferred from missing fixtures. |
| Intake → inbox address/rule → Review and save | [Intake rule store][N-rules] owns the read-only address, rule draft, validated sender/subject/restriction, Save/Cancel and rule readback. Accepted/rejected activity is finite authored content. | Traced. No live email ingestion or rule execution is claimed or newly counted as missing frontend work. |
| Review queue/list → receipt correction → Save/Ready | [Typed receipt][N-model] owns fields, lines, status and revision; [commit][N-editor] validates dates, supported currency/minor units, totals and line agreement; committed rows use that receipt. | Probed: correction persists; Cancel discards pending reference; JPY fractions are rejected and corrected JPY becomes Ready. Not a blanket pass for every editor variant. |
| Receipt → Line items → Add/edit/remove | [Line editor/reducer][N-lines] owns line IDs and cancelable line-editor state, writes the selected line and invalidates Ready when changed. [Totals][N-linecalc] drive readback and Ready. | Probed numeric counterexample PF01-002. Source shows genuine edit/remove paths; their dialogs were not browser-tested here. |
| Problems/Duplicates → compare → Continue → Confirm | [Decision reducer][N-decisions] stages the canonical ID, confirms it, transfers the evidence association and retains the alternate; Keep separate retains its submitted reason. | Probed: choosing email keeps only it in supplier membership and leaves cash unchanged. PF01-004 blocks ordinary access to the retained alternate original. |
| Problems → receipt conflict → choose field → Save | [Decision reducer][N-decisions] changes only the selected total in the pending draft; [commit/discard][N-editor] resolves or restores that decision. | Traced. No stale historical assertion that all edits are overwritten. Broad concurrency/recovery acceptance is outside this probe. |
| Receipt → Original → View/Download/Replace | [Source selector][N-source] chooses receipt/source/page; [runtime][N-runtime] passes its actual Blob to the shared viewer/saver. Replacement appends a source, changes active ID and requires review; deletion removes byte availability. | Probed: exact picked Blob, replacement and cancellation. Source trace covers shared viewer/download integration; no browser save result is claimed. Alternate-source doorway fails PF01-004. |
| Receipt → Choose supplier/defaults; Suppliers → documents | [Supplier joins][N-supplier] save stable supplier IDs, resolve aliases/defaults, derive membership from canonical receipts and keep totals by original currency. Draft association is distinct from document text. | Canonical supplier membership probed; remaining picker/merge/default behavior traced. No duplicate supplier authority is requested. |
| Ready receipt → Create/Choose transaction; transaction → evidence | [Shared cash handoff][N-cash] projects eligible cash and explicit receipt IDs; [association helper][N-association] references a movement without copying its balance. Multiple linked receipts have separate evidence rows/unlink controls. | Traced; canonical-choice association probed. Full ledger creation, settlement and reconciliation conclusions belong to the ledger domain. |
| Receipts → Search/Filters → select → bulk category | [List adapter][N-search] combines/paginates rows; [filters][N-filters] commit predicates and reject reversed dates. [Bulk][N-bulk] snapshots selected IDs/revisions and refuses stale, locked, allocated, drafted or retired records through shared guards/writer. | Probed: EUR filter, invalid-range preservation, selected category write and untouched Harbour. PF01-001 loses list identity before query matching/paging. |
| Selected receipts → Ask agent → Request a file → Preview/Download | [Export capture][N-export-capture] snapshots committed selected/Ready fields and exclusions. [Serializer][N-export] emits real CSV/JSON; [file handler][N-file-actions] uses the shared viewer/saver with epoch/context guards and retry status. | Probed through the ordinary local Create file command to exact Blob text: CSV omission PF01-003; JSON retains type/tags/filename. No real inference, transport or browser download is claimed. |

## Ranked confirmed failures

### PF01-001 · P1 · A second receipt from the same supplier disappears from the list and exact search

**Accountant task:** find and reopen every purchase from one supplier before closing the month. **Home/doorway:** Finance → Receipts → Enter manually twice → Receipts; exact routes `receipt_manual → receipt_saved → receipts`, then `receipts` search `input_2`.

The probe saves `ME-001` and `ME-002`, both for `Month End Stationery`. Both canonical records exist as `manual-1` and `manual-2`, with separate references. [Receipt projection:188–193][N-receipt-rows] produces both rows. [List adapter:57–78][N-search] deduplicates receipts using destination plus the text before the first ` · `, rather than the receipt ID. Both Needs review rows target `receipt_review` and begin with the same supplier, so the second is dropped. `seen.add` runs before text matching: searching **ME-002 returns zero**, although its committed record exists. The probe requests a 100-row page, so this is not an off-page result.

This also affects later uploads corrected to the same supplier/status/route; distinct references and source IDs do not protect them. A retained upload-batch or supplier page can provide another route in some cases, but it does not fix the ordinary Receipts list/search. The record is hidden, not deleted.

**Expected useful behavior and focused repair:** recognize `receipt-open:<id>` as stable identity, as movement and supplier rows already do. Deduplicate repeated projections of the same ID, then apply query/filter/paging. Keep both same-supplier records, including a query that matches only the later one. Exercise both ordinary list reopening and selection at desktop/phone widths.

**Basis/overlap:** authored manual receipt/readback completeness, not a new benchmark feature. Related to C02-002 and C02-004; their old “Save creates nothing” and “filters do nothing” failures are fixed and are not restated. Route/list identity is a shared collections concern; count this once with any sibling finding of the same root cause. No L-series layout failure is asserted.

### PF01-004 · P1 · Duplicate readback cannot open its retained alternate original and compares stale images

**Accountant task:** verify that an apparent duplicate is the same purchase, retain the chosen canonical document, and retrieve the other received original when challenged. **Home/doorway:** Receipts → original → Replace (`receipt_source → upload`) → Check outcome → Duplicates (`duplicate_compare → duplicate_confirm`) → duplicate row (`receipt_duplicate`) → View comparison.

The probe replaces OfficeLab's active original with a real `replacement.pdf`, checks the local outcome, and confirms **Email copy** as canonical. OfficeLab becomes Duplicate; its replacement Blob is still retained and byte-correct. The email copy owns the movement association and supplier membership, which is correct.

However, [source projection's detail set:54–59,101–138][N-source] excludes both `receipt_duplicate` and `duplicate_compare`. The visible duplicate controls offer Back, Open kept receipt, View comparison and Decision history, with no alternate-source action. The comparison also has no source action: its two images remain the unchanged authored `image_468`/`image_472`. [Receipt projection:57–58,148–162][N-compare] hides these images on deletion and changes decision text, but never projects the retained replacement. The probe records **zero source actions** across the two pages and unchanged authored-image hashes. Manually constructing `receipt_source?receipt=office` can retrieve the Blob; that is not an ordinary product doorway.

**Expected useful behavior and focused repair:** show each compared document's retained active source and offer explicit View original/Download actions using `{receiptId, sourceId}` through the existing source viewer. Keep the alternate's original action on Duplicate after confirmation. Reuse `receiptOriginal` and the shared viewer; do not create another source store or merge arbitrary documents automatically. Verify replacement → compare → confirm → reopen alternate, as well as missing/deleted-source recovery.

**Basis/overlap:** authored “retain the other original as an alternate” completeness and source identity. Related to C04-001/C04-009 and C07-004, but this is not the old wrong-canonical-ID, deleted-byte leak or empty-download defect. It is a remaining doorway/stale-comparison defect. Screenshot/layout approval is unclaimed.

### PF01-003 · P1 · Receipt CSV loses the document type and cannot distinguish positive credit notes

**Accountant task:** hand selected reviewed purchases and credits to an accountant without reversing a credit's meaning. **Home/doorway:** Receipts → Select receipts → Ask agent → Request a file → `agent_export` → **Only my selected receipts / CSV / All columns** → Create file → file preview/download.

The probe uploads and reviews `CN-PROBE` as **Credit note**, net `10.00`, tax `2.00`, total `12.00`. It selects that receipt and uses the ordinary `button_1675` command, which completes to `agent_export_done` with real CSV bytes. The [capture:99–101][N-export-capture] retains `values.type = 'Credit note'` and the original filename. The [CSV serializer:50–55][N-export] emits only `id, revision, supplier, date, reference, net, tax, total, currency, category, status, sourceId`. It drops type, supplier ID, filename, tags, due date, tax treatment and manual reason. All three exported amounts remain positive. A reference beginning `CN` is user-authored text, not a reliable accounting type.

JSON retains the committed type/tags/filename; this is a supported workaround, not a nonexistent-file finding. CSV quoting and formula neutralization are implemented. The receipt/file preview likewise omits the type, so ordinary preview does not expose the lost distinction ([export presentation:41–53][N-export-view]).

**Expected useful behavior and focused repair:** define an explicit receipt CSV schema preserving type, stable supplier identity and source filename alongside all committed receipt fields. Declare whether credit amounts are signed or positive plus type; preserve that convention in preview and generated bytes. Add one selected receipt plus one same-currency credit to the byte check. No provider integration, tax calculation or financial API is required.

**Basis/overlap:** authored **All columns** and current receipt-type semantics. This is shared C20-002/003 export scope and overlaps the original accountant-export request; count it once in the consolidated export domain. The old failures “no retained request/bytes” do not reproduce. RIO's generic export also lacks type; benchmark imitation is not the reason for this finding. No jurisdiction mandates this exact CSV schema in the sources checked.

### PF01-002 · P2 · Binary multiplication changes fractional line totals by one minor unit

**Accountant task:** transcribe a supplier's measured-quantity line and mark the document Ready with matching totals. **Home/doorway:** receipt → `receipt_lines` → Add line (`button_333`) → `receipt_line_new` → Save line (`button_342`) → receipt review → Mark Ready (`button_302`).

Enter quantity `0.145`, price GBP `1.00`, Zero rated. Both are valid offered inputs and the line is actually saved. [Line calculation:127–139][N-linecalc] first converts price to integer pennies, but converts quantity to binary `Number` and calls `Math.round(price * quantity)`. `100 * 0.145` becomes just below `14.5`, producing **14p**. Exact integer-ratio evaluation under the implementation's positive-half rounding policy produces **15p**.

With the seeded Paper line, the probe enters net `100.15`, tax `20.00`, total `120.15`. Ready is rejected with `errors.total = 'lines'`. Changing the header to `100.14 + 20.00 = 120.14` is accepted as Ready. This is an internal arithmetic contradiction, not a claim about a jurisdiction's prescribed invoice-rounding method.

**Expected useful behavior and focused repair:** parse the accepted decimal quantity/rate strings to integer ratios and round once under a declared policy, keeping the same minor-unit precision used by validation and display. Test the exact half and values immediately either side for supported currency precisions. Preserve Unknown/reverse-charge outcomes as unresolved rather than inventing rates. Keep the repair in the shared receipt-line calculator.

**Basis/overlap:** authored line calculation/Ready completeness; C03-005/006/007/008 arithmetic family. Saved lines, precision rejection and currency-specific records now exist, so the historical “line inputs ignored” assertions are not repeated. No deep ledger or tax-policy conclusion is added.

## Useful additions, separate from broken authored behavior

These are source-confirmed workflow limits and proposed frontend additions. They are not extra P1 bug counts, statutory requirements or permission to implement a backend.

| Addition and accountant task | Current route/code evidence | Useful local behavior and scope |
| --- | --- | --- |
| **B01 · Evidence bundle for month-end handoff.** Give the accountant a table they can join to every supporting original, including alternates and replacements. | `agent_export → agent_file` produces CSV/JSON only. [ExportReceipt][N-export-capture] snapshots fields plus the active source ID/filename, excluding lines, history, alternate sources and original bytes. A `sourceId` is meaningful inside this tab, not a fetchable attachment in the recipient's spreadsheet. One-at-a-time original downloads exist. RIO's [reachable package builder][R-package] supplies a manifest/attachments comparison. | Reuse the committed receipt/source selectors to build a local archive plus manifest: receipt ID/revision/type, source ID, filename, active/alternate role, byte length/hash and explicit missing-file list. Include line/correction sidecars where selected. Freeze the selection at review, and verify every manifest member against exported bytes. Hashes/archive layout are engineering choices, not claims of legal necessity. Coordinate with the export domain; no duplicate file store or cloud archive. |
| **B02 · Duplicate review for newly picked originals.** Avoid entering the same attachment again during monthly collection. | `upload → upload_progress`: the probe imports identical bytes twice under distinct filenames, yielding two independent Processing receipt/source IDs. [Intake][N-files] does no byte comparison; [duplicate domain/decisions][N-decisions] are a single finite OfficeLab/email pair. RIO [exact hash matching][R-duplicates] is the relevant structural comparison. | Offer a local exact-byte duplicate candidate keyed by digest and explicit receipt IDs, then reuse a generalized human canonical/keep-separate review. Preserve both originals and record the decision. Detection by OCR/semantic similarity remains provider work and is not requested. Distinct same-supplier purchases must stay distinct; PF01-001 is not deduplication. |
| **B03 · Review annotations and correction evidence.** Explain a changed supplier/reference/tax amount to the next reviewer. | `receipt_edit_ready → receipt_history`: [commit history:116–123][N-editor] stores supplier/reference/category/total text, while `ReceiptRecord.history` is only title/text ([model:21–24][N-model]). It does not preserve a structured before/after for every changed field. The manual-entry reason is not a general correction note. RIO [review fields][R-review] include document tax ID and notes. | Add a receipt-owned correction note and before/after field/revision record, including source changes; expose it through existing History and the same handoff. Preserve supplier profile ID separately from what the received document says. Whether any additional document-level tax identifiers/dates are mandatory belongs to the tax/invoice review; this report does not prescribe them. Local history alone cannot establish durable audit integrity. |

An additional probe records that Ready validation accepts net `100.00`, blank tax and total `1.00` on a line-free record because arithmetic is checked only when all three are present. This is **unranked**: the product permits unknown amounts, and this review does not decide whether incomplete tax evidence must prevent Ready. The tax/receipt-contract owners should define that policy before treating the observation as another defect.

## Czech and UK evidence applicability, checked 8 November 2026

These are current official pages checked by browsing for this review, with their publication/update dates retained. This checks published authority guidance, not every amendment to consolidated legislation effective on the review date. The guidance informs the evidence task, not a statutory-readiness verdict or a claim that RIO is compliant.

| Jurisdiction/source | Narrow applicable statement | Product inference, kept separate |
| --- | --- | --- |
| **Czechia:** Financial Administration, [Archivace kopií zjednodušených daňových dokladů v účetnictví](https://app.fs.gov.cz/dotazy-verejnosti/dotaz/archivace-kopii-zjednodusenych-danovych-dokladu-v-ucetnictvi-3846), published 11 July 2024; current official page retrieved 8 November 2026. | The response permits technical/electronic forms subject to readable, evidential records. In its VAT-document discussion it states ten years from the end of the relevant tax period, with authenticity of origin and integrity of content. It does not demand that every paper original remain the sole permissible form. The response expressly depends on the taxpayer's circumstances and is not binding individual advice. | An accountant needs a retrievable document and a defensible link to the corrected row. PF01-004 frustrates local retrieval; B01/B03 would improve handoff and explanation. A ZIP or hash alone does not meet every authenticity/retention obligation. No universal retention period is asserted for every Czech business record. |
| **UK:** HMRC, [Electronic invoicing, VAT Notice 700/63, sections 4.4 and 5.1–5.4](https://www.gov.uk/guidance/electronic-invoicing-notice-70063), last updated 26 May 2022; current official page retrieved 8 November 2026. | For electronic VAT invoices the notice addresses authenticity, integrity, legibility, readable recreation of the original invoice data and suitable storage controls. It normally requires invoice copies for six years. Paper VAT records can be stored electronically under the notice's conditions. This is an electronic VAT-invoice scope, not a statement about all UK entities or taxes. | A spreadsheet export without retrievable source evidence is not by itself a usable invoice archive. PF01-003 loses credit/purchase meaning in the handoff; B01/B03 would improve traceability. Neither a particular export format nor retention of an original email for every purchase is inferred as a universal legal rule. |

The browser-local session resets on reload/team retirement by design. That boundary cannot serve the durable storage/control obligations described by either authority. It is disclosed here as an intentionally deferred production capability, **not a fifth frontend finding**. Tax rates, invoice/credit-note statutory contents, VAT returns, MTD eligibility/digital links and Czech filings remain with the sibling domains; no conclusion about them follows from this receipt review. English authored financial prose is permitted and is not treated as a Czech/UK blocker.

## Nonblocking polish and remaining verification

The export format picker offers XLSX/PDF, but [capture][N-export-capture] rejects them with recoverable unsupported-format feedback rather than fabricating matching bytes. Making those choices visibly unavailable, or adding them later, would reduce wasted steps. This is nonblocking polish under the explicitly supported CSV/JSON profile, not a recurrence of the old fake-download finding. No new visual/accessibility finding is asserted from source inspection, and no L-series item is closed.

Before closing the four functional findings, the owning implementation should add focused checks of these counterexamples and run the corresponding ordinary desktop/phone flow on the final integrated source. Source probes do not prove accessible controls, viewport layout, Back/dialog behavior, attachment display, OS download success, live SSO, provider execution or statutory readiness. Any new Nessie control/error in those repairs needs all seven locales; the report adds no product copy, banner, catalog or UI.

Only this new report and its matching probe are owned changes. References, product source, root delivery bookkeeping and historical evidence remain untouched. The final response records the pushed report commit; the reviewed product revision stays the pinned SHA above.

[N-search]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/finance-search.ts#L44-L82
[N-receipt-rows]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-projection.ts#L187-L198
[N-compare]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-projection.ts#L148-L162
[N-model]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-model.ts#L6-L42
[N-association]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-model.ts#L81-L111
[N-linecalc]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-model.ts#L115-L163
[N-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-lines.ts#L25-L92
[N-editor]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-editor.ts#L82-L134
[N-files]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-files.ts#L10-L138
[N-source]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-source.ts#L25-L138
[N-runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/FinanceMockScreen.tsx#L118-L143
[N-intake]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/intake-projection.ts#L29-L88
[N-capture]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-capture.ts#L6-L42
[N-rules]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/intake-rules.ts#L9-L91
[N-decisions]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-decisions.ts#L6-L66
[N-supplier]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/supplier-joins.ts#L15-L70
[N-cash]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/cash-handoff-presentation.ts#L61-L145
[N-route]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/receipt-route.ts#L18-L55
[N-filters]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/collection-filters.ts#L52-L96
[N-bulk]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/collection-bulk.ts#L19-L150
[N-export]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-export-model.ts#L31-L68
[N-export-capture]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-export-model.ts#L10-L115
[N-export-view]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-export-presentation.ts#L41-L53
[N-file-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/9d63a5afad76c23fcf645a61e331caa6f3c193d0/admin/src/components/features/finance/agent-file-actions.ts#L9-L47
[R-upload]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/context/UploadContext.tsx#L184-L294
[R-review]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L109-L391
[R-preview]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L130
[R-table]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/DocumentsTable/DocumentsTable.tsx#L30-L56
[R-inbox]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/InboxPage.tsx#L18-L104
[R-duplicates]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/duplicate-service.js#L222-L363
[R-duplicate-routes]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/duplicates.js#L154-L415
[R-export]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/exports.js#L8-L69
[R-export-card]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ExportDataCard/ExportDataCard.tsx#L61-L206
[R-package-route]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/exports.js#L438-L566
[R-package]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js#L426-L490
[R-evidence]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/export-packages/shared.js#L94-L138
[E-picture]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction_picture_info.ts#L1-L29
[E-editor]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L393-L428
