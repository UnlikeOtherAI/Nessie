# Receipt completeness review — 7 November 2026

Eight functional gaps reproduced on desktop and phone: deletion does not remove the receipt; canonical selection is ignored; saved corrections disagree across screens; a Ready scan reopens as Needs review; conflict selection is ignored; the inbox address is neither copied nor selected; adding a line does not add it; original download opens a placeholder. A ninth finding records receipt-specific implementation copy that must disappear under the user's steering update.

This is an audit, not a product patch. All findings are frontend work against the approved authored journeys. None requires OCR, email delivery, financial persistence, accounting integrations, payments, another identity authority or a native build.

## Revision, environment and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-ffc0c85e`.
- Branch: `t3/receipt-intake-review`.
- Actual starting HEAD, product base and exercised product revision: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`. The supplied integration seed `48d9b5669a` was not this worktree's HEAD; this reviewer did not switch, merge or modify another tree.
- Host: Maxis, Windows, Node `v24.19.0`, headless installed Chrome `156.0.8078.80`, 1280×900 and 390×900, English/GB locale, default Nessie theme.
- Source: existing Finance `entry.html` and `index.html` fixtures; production React Finance components; Vite with this tree's source aliases and isolated dependencies. No writable dependency directory was borrowed from another tree. The executor submodule was already initialized at its pinned `18f9051fbad098de9f39a99696b58ff88c334729` revision.
- Ports 6530/6531 were checked unused. Vite alone used 6531; `/e2e/finance-mock/index.html` returned HTTP 200 with `@vite/client`. No API, worker, database, full build, typecheck, package test suite or native app was started. Initial host load was about 48% CPU and 13.4 GB free; the final replay started with about 16 GB free. No ChatterBox tools were available, so no board registration or resource reservation is claimed.
- Final local replay: **46 expected/observed records, no browser exceptions or harness errors**. This means the observations were collected successfully; the eight recorded defects remain failures of their stated expectations. Both widths clicked the real Nessie Finance entry and Receipts doorway before the edit/delete journey. Isolated failure scenarios then used the existing fixture's scenario parameter and clicked their real controls.
- External evidence: `D:\BuildArtifacts\nessie\finance-completeness-20261107\01-receipts\results.json`, `run.log`, and named PNG/TXT pairs. All screenshot names below exist with both `-1280` and `-390` suffixes. Screenshots are outside Git. The final server/browser were closed; neither reserved port remained listening.
- Initial harness attempts are retained under `attempt-01`, `attempt-02`, `attempt-03`. Wrong action names, a phone-only label and an overbroad locator were corrected. Only the final root `results.json` is the complete 46-record result. No product behavior was repaired between attempts.

I read `AGENTS.md`, the Finance mock guide, testing standard, focused gates, navigation overview/Back/draft guidance, proposal and journey audit. UI judgment follows `skills/ui-design/SKILL.md`; report prose follows Unslop fetched from `UnlikeOtherAI/nessie-skills`. The user forbade subdelegation; none was used.

## Benchmark authority

The comparison used only the requested immutable upstream commits, read through `git show` from the supplied read-only stores:

| Reference | Immutable source evidence | Relevance |
| --- | --- | --- |
| RIO intake | [Upload tutorial, lines 18–32][rio-intake]; [UploadContext, lines 184–294][rio-upload] | Email, upload and scan doorways; per-file acceptance and failure; successful siblings survive failures. |
| RIO review | [Review tutorial, lines 18–32][rio-review]; [ReceiptReviewPage, lines 315–389][rio-save] | Supplier/date/currency/category/net/tax/gross corrections, saving and explicit Ready. |
| RIO retry/delete | [ReceiptReviewPage, lines 394–454][rio-retry-delete] | Reprocess the existing document; remove its list row on deletion. |
| RIO original | [ReceiptPreviewPanel, lines 13–62][rio-preview]; [lines 72–130][rio-preview-controls] | Retained page URL, exact download URL and page selection. |
| RIO duplicates | [DuplicatesPage, lines 91–106][rio-duplicate-ui]; [API duplicate resolution, lines 359–445][rio-duplicate-api] | Explicit canonical document identifier; separate/primary/merge decisions. |
| RIO camera | [CameraCubit, lines 14–36][rio-camera] | Ordered append of camera/gallery images and individual removal. This source does not establish a reorder or retake command; those are explicit Finance-authored additions. |
| ezBookkeeping expense/evidence | [Desktop EditDialog, lines 385–425][ez-desktop-pictures]; [mobile EditPage, lines 393–428][ez-mobile-pictures]; [lines 1365–1424][ez-mobile-actions] | Evidence is attached to the transaction; view/add/remove are usable controls, distinct from expense/category editing. |

RIO is `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, not the proposal's older `6d946a…` pin. ezBookkeeping is `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`. ezBookkeeping supplies transaction pictures, not RIO's OCR/status workflow; I have not attributed OCR, duplicate detection or Ready semantics to ezBookkeeping.

Authored evidence below is pinned to the actual Nessie base revision. The [Finance journey contract][authored-contract] explicitly requires retained acquisition, recoverable failure, review, original access and useful receipt/transaction evidence links. Generated parity was inspected for locating controls, never used as functional proof.

## Findings, ordered for implementation

### 01-001 — P1 — Deleted receipt and original remain reachable

**Home/doorway:** Finance → Receipts → OfficeLab → Mark ready → Edit receipt → Delete receipt.

**Evidence:** RIO [deletion removes the matching document from lists][rio-retry-delete]. The authored [confirmation promises removal of the original and fields][authored-delete], and [success says OL-1082 was removed][authored-deleted]. At this base both actions only navigate; the renderer applies authored state actions but cannot infer deletion ([runtime][runtime]).

**Reproduce:** Open Finance from Nessie's main navigation, open Receipts and OfficeLab, mark Ready, edit, confirm Delete, then use Back to receipts. Click the surviving OfficeLab row and View original.

**Expected/observed:** The receipt should disappear while its financial transaction remains. At each width, one Ready OL-1082 row still exists, opens normally, and still exposes the original after the success screen.

**Receipts:** `01-001-delete-success-{width}.png`, `01-001-list-after-delete-{width}.png`, `01-001-original-after-delete-{width}.png`; result `01-001` has `survivingRows: 1`, `originalStillReachable: true`.

**Proposed frontend fix:** Apply a local record deletion transition to all receipt lists, queues, detail/original access and evidence links; retain the transaction and represent its removed evidence. A tab-local record flag is sufficient. **Classification:** concrete in-scope mock gap. **Limit:** no backend deletion or storage deletion was exercised or requested.

### 01-002 — P1 — Canonical selection always keeps the first upload

**Home/doorway:** Receipts → OfficeLab Email copy → Compare duplicate receipts.

**Evidence:** RIO [sends the selected primary document identifier][rio-duplicate-ui] and [validates it in duplicate resolution][rio-duplicate-api]. The authored [Keep one document select offers First upload and Email copy][authored-duplicate-select], while [confirmation is hardcoded to the first upload][authored-duplicate-confirm]. The current runtime stores field values separately from authored state ([field storage][runtime-fields]).

**Reproduce:** Select Email copy, Continue, Confirm duplicate, then Decision history.

**Expected/observed:** The selected email copy should be the kept document, or the UI should disallow that choice. Both widths instead ask to keep the first upload, mark the email copy Duplicate, and record first-upload canonical history. Keep both as separate purchases does retain its default decision; that separate path passed.

**Receipts:** `01-002-email-selected-{width}.png`, `01-002-confirmation-{width}.png`, `01-002-history-{width}.png`; result `01-002` includes the selected value and full confirmation/history output.

**Proposed frontend fix:** Bind the supported canonical enum to confirmation, retained/alternate rows, history and Open kept receipt; preserve the existing keep-separate path. **Classification:** concrete in-scope mock gap. **Limit:** duplicate detection, actual financial merging and persistent canonical records remain excluded.

### 01-003 — P1 — Corrections disagree across review, list and reviewed editor

**Home/doorway:** Receipts → OfficeLab review → Save changes → Mark ready → Edit receipt → Save for review.

**Evidence:** RIO [patches the corrected document fields and list projection][rio-save]. Authored [review fields and Save changes][authored-review] and [reviewed editor/Save for review][authored-edit] describe the same OL-1082. Current [fields are namespaced by screen][runtime-fields], and [checkpoints cover the original review scope only][form-effects].

**Reproduce:** In review, change Supplier to `OfficeLab reviewed correction` and Category to Software; Save changes and Continue reviewing. Mark Ready, return to Receipts, reopen, choose Edit receipt, change Supplier to `OfficeLab ready correction`, Save for review and Continue reviewing.

**Expected/observed:** Same-form Save/Discard passed. Across surfaces, however, the list still says Office supplies, the reviewed editor initially says OfficeLab, and saving its new correction reopens review with the older `OfficeLab reviewed correction`. This reproduced at both widths. The correction is still stranded in a different screen's field scope rather than reflected in the record.

**Receipts:** `01-003-reopened-review-{width}.png`; result `01-003` records saved category, actual summary, editor initial supplier and reopened supplier.

**Proposed frontend fix:** Keep one local receipt draft/checkpoint shared by its review and edit surfaces and derive summaries from saved supported fields. Preserve discard/cancel behavior. No arbitrary accounting calculations are needed. **Classification:** concrete in-scope mock gap. **Limit:** recovered/manual variants share the same source-level risk but were not edited and cross-reopened with custom values in this replay; do not count those variants as separately reproduced.

### 01-004 — P1 — A Ready scanned receipt is lost on ordinary reopening

**Home/doorway:** Receipts → Add receipts → Scan a receipt → Capture → Review captured pages.

**Evidence:** RIO's [camera retains an ordered image collection][rio-camera] and [review marks the document Ready][rio-review]. Finance explicitly authors [reordered page content and a Ready state][authored-scan-review], [an original in that order][authored-scan-source], and ordinary receipt-list continuity in the [journey contract][authored-contract]. Reordered Ready sets `scan_reordered_status`; the [ordinary list uses the separate OfficeLab receipt state][authored-receipts].

**Reproduce:** Retake page 2 and capture replacement; move page 2 before page 1; Use this order; Review captured receipt; View captured original. Return, Mark ready, then navigate through the ordinary Finance menu to Receipts and open OL-1082.

**Expected/observed:** The within-scan original correctly shows item detail first and receipt front second. After Ready, ordinary Receipts instead shows OL-1082 as Needs review plus the perpetual OfficeLab.pdf Processing row. Opening OL-1082 returns to default `receipt_review` with receipt front as page 1. The scan result is a detached scenario rather than the reachable record just completed. Both widths reproduced this. Removing page 2 separately produced the correct one-page source.

**Receipts:** `scan-reordered-original-{width}.png`, `01-004-scanned-ready-{width}.png`, `01-004-scan-reopened-as-review-{width}.png`; result `01-004` contains the intervening list.

**Proposed frontend fix:** Associate the authored capture variant/order and status with the same local record used by list/queue/detail/original links. **Classification:** concrete in-scope mock gap. **Limit:** retaking/capturing remains a curated route; no camera permission, new image bytes or OCR service was exercised. RIO's source does not imply it has Finance's exact reorder control.

### 01-005 — P1 — Conflict recovery ignores the offered latest value

**Home/doorway:** Receipts → Problems → OfficeLab conflict comparison. The replay seeded the existing `receipt_conflict` failure scenario directly, then used its actual controls.

**Evidence:** The upstream baseline is [correcting and saving review values][rio-save]; this exact conflict dialog is a Finance-authored addition, not a claimed RIO/ezBookkeeping screen. Authored [Total to keep offers £120 and £126, with Review selected values][authored-conflict]. Its actions only return to the ordinary review.

**Reproduce:** Choose `Latest value: £126.00`, then Review selected values; inspect Total amount.

**Expected/observed:** The expressly selected authored £126 should become the review value. Both widths show `120.00` instead. This requires no arbitrary-money calculation: both choices already exist in the authored flow.

**Receipts:** `01-005-latest-value-{width}.png`; result `01-005`: selected £126, observed `120.00`.

**Proposed frontend fix:** Apply the chosen supported conflict revision to the local receipt draft, keep the other value visible until selection, and make Use latest saved version select the same latest state. **Classification:** concrete in-scope mock gap. **Limit:** server concurrency/revision enforcement is excluded; the fixture tests the displayed recovery decision only.

### 01-006 — P2 — Copy address neither copies nor selects it

**Home/doorway:** Receipts → Add receipts → Use the team inbox → Copy address; also Preferences → receipt intake.

**Evidence:** RIO [uses a team receipt inbox as a real intake doorway][rio-intake]. Finance [authors Copy address][authored-intake] and [claims the address is selected for copying][authored-copy]. The current action is navigation only; [ordinary fields have no focus/selection or clipboard behavior][mock-fields].

**Reproduce:** Open intake, press Copy address and inspect the destination field's selected range/focus.

**Expected/observed:** The address should be copied or selected for manual copying. At both widths its length is 36, `selectionStart` and `selectionEnd` are both 36, and the field is not focused. No clipboard handler exists in the source. I did not read the system clipboard, so clipboard contents are not an execution claim.

**Receipts:** `01-006-copy-address-{width}.png`, result `01-006` with actual selection/focus values.

**Proposed frontend fix:** Use a real client clipboard action for the displayed address, with a focused full selection if the browser refuses access; show success only after the action succeeds. Remove the implementation disclaimer under the user's steering update. **Classification:** concrete in-scope frontend gap. **Limit:** no mailbox provisioning or email send/receive is required.

### 01-007 — P2 — Saving an added receipt line does not add it

**Home/doorway:** Receipts → OfficeLab → Line items → Add line.

**Evidence:** RIO [requires corrections to survive review][rio-review]; ezBookkeeping [keeps editable transaction/evidence state][ez-mobile-actions]. Neither is cited as having this exact line editor. The capability comes from Finance's [Add receipt line form and Save line][authored-line-new], returning to [the existing line-items surface][authored-lines]. No authored state transition appends a line.

**Reproduce:** Enter Description `Shipping`, keep Quantity 1, set Unit price `5.00`, then Save line.

**Expected/observed:** A reviewable added line should appear, or this should be a clearly supported finite line scenario. Both widths return to the unchanged Paper line; Shipping is absent. The form values persist only on the isolated add-line screen. The issue is the dead save outcome, not the absence of a production tax engine.

**Receipts:** `01-007-saved-line-missing-{width}.png`; result `01-007`: `addedLineVisible: 0`.

**Proposed frontend fix:** Implement one local add/cancel/save line transition and show the resulting line in the owning editor. A finite authored example is sufficient if unsupported free choices are removed. Keep total review explicit. **Classification:** concrete in-scope mock gap. **Limit:** no arbitrary tax/accounting computation or persisted invoice-line business flow is requested.

### 01-008 — P2 — Download original opens implementation text, no attachment

**Home/doorway:** Receipts → OfficeLab → Open/Compare original → Download original.

**Evidence:** RIO [derives a download URL for the selected original page][rio-preview] and [executes that download from its viewer][rio-preview-controls]. ezBookkeeping [opens transaction evidence for viewing][ez-mobile-actions]. Finance [authors Download original][authored-original] but sends it to [text about a future production viewer][authored-download], despite the [journey contract's original/download requirement][authored-contract].

**Reproduce:** Open the original, visit page 2 and back, then Download original. Observe the destination and browser download events.

**Expected/observed:** A usable local authored attachment/viewer should result. At each width, zero downloads occur and the destination only describes a production shared attachment viewer. Both original page previews themselves worked. Filename-only handling of a person's picked upload is explicitly excluded from this finding: the failure concerns the already-authored original fixture.

**Receipts:** `original-second-page-{width}.png`, `01-008-download-placeholder-{width}.png`; result `01-008`: `downloads: 0`, destination text retained.

**Proposed frontend fix:** Route the authored fixture attachment through the existing shared viewer/download contract using local fixture bytes; do not invent an API or claim an SVG is the person's uploaded PDF. **Classification:** concrete in-scope mock gap. **Limit:** the actual original of an arbitrary locally chosen file cannot be downloaded under the current filename-only contract; no such byte retention is claimed.

### 01-009 — P2 — Receipt-specific implementation copy survives inside pages and images

**Home/doorways:** Add receipts; Use the team inbox; failed-file manual entry; original preview/download.

**Authority/evidence:** The user explicitly required removal of user-facing mock/prototype/demo explanations and review controls. The benchmark's [intake instructions][rio-intake] and [actual original viewer][rio-preview-controls] establish person-facing acquisition/evidence, not engineering explanations. This finding does not request restoring any removed banner, reset button, catalog or Help/chat chrome.

**Reproduce/observed at the audited base:** Open Add receipts; intake/Copy address; an OfficeLab original; Download original. Visible leftovers include the [sample-files section title][authored-upload], [sample/prototype inbox explanation][authored-intake], [copy disclaimer][authored-copy], [production-viewer paragraph][authored-download], and the embedded `FICTIONAL DOCUMENT · WIREFRAME` header in [officelab.svg][authored-image]. Source inspection additionally found [manual failure sample wording][authored-damaged] and [encrypted manual sample wording][authored-locked]. These last two paragraphs were inspected in source, not opened for this specific copy check.

**Receipts:** `scan-reordered-original-{width}.png` visibly contains the image header; `01-006-copy-address-{width}.png` and `01-008-download-placeholder-{width}.png` retain body copy. The generic banners visible in these historical screenshots are already coordinator-owned removal work and are not separate findings.

**Proposed frontend fix:** Remove the remaining engineering explanations, reviewer state sections and image labels from user-visible content; retain truthful internal docs and fixture identifiers. Functional Copy/Download results still need 01-006/01-008. **Classification:** in-scope user-directed UI cleanup, subject to coordinator recheck after its concurrent removal. **Limit:** this reviewer audited `edfd196…`, not the coordinator's later implementation; do not report these as still present after a fix without checking it.

## Supported capabilities and remaining source-only coverage

“Verified” below means a real control was used in the existing headless fixture at both viewports. It never means a financial provider, SSO session or persistent backend worked.

| Capability and owning doorway | Benchmark/authored comparison | Result at this revision |
| --- | --- | --- |
| Main Nessie entry → Finance → Receipts | One owning surface rather than a standalone RIO/ez login | Verified on desktop rail and phone browser bar; real menu opened Receipts. |
| Choose multiple files; local filename display | [RIO intake/upload][rio-upload]; authored Add receipts | Verified with two local files; the authored outcome remains curated and does not pretend to inspect their bytes. |
| Per-file processing, partial failure and successful sibling | [RIO per-file completion][rio-upload]; upload → partial → locked replacement | Verified: unlocked replacement retains Locked_invoice identity, preserves the stated OfficeLab sibling and reaches Ready. |
| Unsupported/oversize rejection | [RIO per-file failures][rio-upload]; invalid upload → valid subset | Verified explicit sample: Notes.exe/30 MB Archive.pdf remain rejected while OfficeLab proceeds. Proposed 25 MB/type list is not represented as RIO's authoritative limit. |
| Interrupted upload reconciliation | Authored interruption → existing partial outcome; [RIO settled per-file results][rio-upload] | Verified Continue reaches the retained partial result. No actual network interruption/provider retry occurred. |
| Failed extraction, original retention, retry | [RIO reprocess][rio-retry-delete]; failed → retained original → retry → Ready | Verified Damaged_scan.pdf identity survives retry/review and list reopening. Its retained unreadable-original state is explicit. |
| Failed/locked manual entry | [RIO editable review][rio-save]; damaged_manual/locked_manual forms | Source inspected, including existing-source provenance and payment separation. Custom manual edits across their save/reopen boundaries were not executed; 01-003 explains the source-level risk. |
| Camera decline and alternative upload | [RIO camera][rio-camera]; scan_denied → upload | Verified recovery to Add receipts. No device camera was accessed. |
| Capture, page-2 retake, reorder and single-page removal | RIO ordered image collection; additional authored scan flows | Verified within their finite authored journeys; source order/single-page output correct. Ordinary Ready reopening fails 01-004. New camera bytes are outside this fixture. |
| Processing / Needs review / Ready / Duplicate / Failed meaning | [RIO lifecycle tutorials][rio-intake]; [Finance status contract][authored-contract] | Processing/failed/review/Ready/duplicate surfaces exercised. Ready explicitly leaves payment, ledger posting and reconciliation separate. No real background extraction was run. |
| Original page retention/preview | [RIO page selection][rio-preview-controls]; [Finance original][authored-original] | Verified page 1/2 navigation and images. Download is the separate 01-008 gap. |
| Supplier/reference/date/type/currency/category/net/tax/total/tags correction | [RIO review/save][rio-save]; [authored review][authored-review] | Supplier and category edits, same-screen Save and checkpoint Discard verified. Cross-surface state fails 01-003. Other fields are source-inspected editable controls, not separately verified calculations. |
| Supplier selection, tax identifier/defaults | [RIO supplier/tax/category fields][rio-save]; Finance supplier_picker/new/defaults | Source inspected. Tax number has a supplier-form home, so absence of a duplicate tax-number field on every receipt is not called a gap. Saving arbitrary supplier defaults was not executed here. |
| Unknown versus zero; currency precision; missing reporting rate | RIO amounts; authored manual, JPY/KWD, precision-error and EUR review scenarios | Source inspected. Net/tax/total and tax-treatment controls are separated from payment; no arbitrary validation, rounding or FX calculation is claimed. Finance precision/FX implementation belongs to the accounting reviewer. |
| Duplicate compare, canonical/alternate history, keep separate | [RIO duplicate resolution][rio-duplicate-api]; Finance duplicate screens | Keep-separate default decision/history/list retention verified. Canonical alternate choice fails 01-002. No duplicate detection or backend merge was attempted. |
| Existing transaction evidence link/unlink/reselect | [ez desktop pictures][ez-desktop-pictures], [mobile actions][ez-mobile-actions]; Finance matching and evidence management | Verified match to an existing expense, manage evidence, unlink-only result, reselect retained OfficeLab evidence. The transaction remains £120 and source is not deleted. Additional-original picker is source inspected, not a second byte-retention claim. |
| Receipt line editing/addition | Authored line editor beyond upstream evidence baseline | Existing editor and tax-treatment controls inspected; Add line/Save reproduced 01-007. No invoice business-flow assertions. |
| Inbox address, explicit mailbox rule and accepted/rejected attachment outcomes | [RIO inbox acceptance][rio-intake]; Finance intake/rule/outcome screens | Rule result and both attachment outcomes rendered at both widths. Copy fails 01-006. Actual delivery, scanning old mail and mailbox setup are excluded. |
| Receipt conflict, correction, deletion and reopening | RIO save/delete baseline plus authored recovery scenarios | Conflict 01-005, deletion 01-001 and reviewed reopening 01-003/004 reproduced. Same-form checkpoint recovery passed. |
| Selected-team and read-only variants, rollout, shared Help/WebMCP | Existing Nessie authority/shell, not another upstream account/settings system | Source inspected and preserved by this audit. No live UOA/team authorization, all-language pass or WebMCP/assistant execution is claimed; no removed chrome is requested back. |

## Upstream differences deliberately not promoted into backend requirements

| Difference | Classification and reason |
| --- | --- |
| RIO storage URLs, multipart/XHR progress, completion API, OCR and timed polling | Explicit backend/provider work excluded. The mock must show coherent per-file outcomes, not implement those services. [UploadContext][rio-upload] is the source of the benchmark semantics, not permission to add endpoints. |
| RIO persistent canonical/merge operation, including filling missing fields and merging document pages | [API merge code, lines 83–178][rio-merge] goes beyond the authored identical OfficeLab pair. The authored mock offers canonical choice/keep separate; 01-002 covers their useful frontend behavior. Persistent field/page merging and rescan algorithms are excluded; no separate merge service/control is silently assumed implemented. |
| RIO auto-computation of missing net/tax/gross from known values/default VAT | [Review calculation code, lines 199–279][rio-calculation] is an upstream difference. The approved fixed outcomes and explicit manual values do not require a new arbitrary financial calculator. Tax-treatment display and honest correction results remain in scope. |
| RIO receipt-date fallback to upload date | Documented in [the upstream review tutorial][rio-review]. Current sample records have known dates; no missing-date scenario is authored or executed here. This is a future missing-data fixture decision, not evidence that the current known-date screens are broken. |
| ezBookkeeping picture conversion/upload/delete, configurable picture enablement/limits | [Mobile upload/removal][ez-mobile-actions] requires backend/configuration. The relevant approved frontend contract is attach/select/view/unlink evidence separately from an expense; it does not require a second media backend or copying ezBookkeeping settings. |
| RIO exports and external accounting delivery; real inbox receipt acknowledgements | Backend/provider work excluded. Existing Nessie conversations/Apps own agent export and provider configuration. No new export catalog, subscriptions, identity/settings app, payment flow or inbox service is requested. |
| RIO/ezBookkeeping native camera/gallery, persistent storage and sign-in | Native/device/provider work excluded. This browser fixture exercises authored steps, not an installed scan app. UOA and the selected team remain the authority. |

The user's disclaimer-removal correction does not expand the mock into a financial backend. It does remove the option of replacing ordinary Copy/Download/Save actions with engineering explanations. Their frontend results must be concrete and consistent.

## Reproduction and handoff

The local-only collector is `admin/e2e/finance-mock/completeness-20261107/01-receipts/run.mjs`; its small server adapter aliases this checkout's workspace source exports and serves the existing fixtures. It is not in a package command or CI. With this worktree's dependencies available and the two reserved ports free:

```powershell
$env:NESSIE_ADMIN_PORT = '6531'
$env:NESSIE_API_PORT = '6530'
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:FINANCE_EVIDENCE_DIR = 'D:\BuildArtifacts\nessie\finance-completeness-20261107\01-receipts'
node admin/e2e/finance-mock/completeness-20261107/01-receipts/run.mjs
```

The output records expected and observed state for each stable finding; exit zero is collection success, not a declaration that the recorded defects passed. The coordinator should turn each repaired expectation into a focused assertion and check its final product revision. This reviewer changed no product source, generated data, translations, primary checkout, benchmark cache, CI wiring or other reviewer's assets. No PR, merge or watch was created.

[rio-intake]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Docs/public/tutorials/upload-documents.md#L18-L32
[rio-upload]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/context/UploadContext.tsx#L184-L294
[rio-review]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Docs/public/tutorials/review-documents.md#L18-L32
[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L315-L389
[rio-retry-delete]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L394-L454
[rio-preview]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L62
[rio-preview-controls]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L72-L130
[rio-duplicate-ui]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/DuplicatesPage.tsx#L91-L106
[rio-duplicate-api]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/duplicates.js#L359-L445
[rio-merge]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/duplicates.js#L83-L178
[rio-calculation]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L199-L279
[rio-camera]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Flutter/lib/features/camera/bloc/camera_cubit.dart#L14-L36
[ez-desktop-pictures]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L385-L425
[ez-mobile-pictures]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L393-L428
[ez-mobile-actions]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L1365-L1424
[authored-contract]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/journey-audit.md#L10-L28
[authored-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_delete.yaml#L73-L98
[authored-deleted]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_deleted.yaml#L70-L84
[authored-duplicate-select]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/duplicate_compare.yaml#L114-L141
[authored-duplicate-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/duplicate_confirm.yaml#L70-L96
[authored-review]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_review.yaml#L148-L275
[authored-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_edit_ready.yaml#L73-L193
[authored-receipts]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipts.yaml#L145-L326
[authored-scan-review]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/scan_reordered_review.yaml#L70-L112
[authored-scan-source]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/scan_reordered_source.yaml#L50-L91
[authored-conflict]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_conflict.yaml#L72-L124
[authored-intake]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/intake.yaml#L78-L101
[authored-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/intake_copied.yaml#L70-L84
[authored-line-new]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_line_new.yaml#L72-L134
[authored-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_lines.yaml#L88-L166
[authored-original]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source.yaml#L205-L218
[authored-download]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source_download.yaml#L50-L65
[authored-upload]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/upload.yaml#L108-L116
[authored-damaged]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/damaged_manual.yaml#L73-L81
[authored-locked]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/locked_manual.yaml#L70-L77
[authored-image]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/assets/officelab.svg#L1
[runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/FinanceMockScreen.tsx#L41-L62
[runtime-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/FinanceMockScreen.tsx#L64-L74
[form-effects]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/mock-form-state.ts#L5-L33
[mock-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/MockFields.tsx#L10-L37
