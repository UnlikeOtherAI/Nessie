# Finance code review 07: source evidence

Five functional defect groups remain across the 27 assigned pages: linked receipt edits are not saved, new-transaction evidence changes alter the existing transaction, chosen files never become evidence, several Download actions deliver no file, and deleted receipts can be selected again. These are local frontend defects. Fixing them needs no financial API, provider, database or identity store.

| Implementation priority | Finding | Severity |
| --- | --- | --- |
| 1 | C07-005 — deleted source can be selected and reopened | P1 |
| 2 | C07-001 — linked receipt Save/Cancel and review readback | P1 |
| 3 | C07-002 — new draft changes the saved evidence association | P1 |
| 4 | C07-003 — selected file never becomes an attachment | P2 |
| 5 | C07-004 — missing-source downloads have no usable result/recovery | P2 |

## Ownership and revision

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-1230aa3c`.
- Owned branch: `t3/finance-code-comparisons`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. This is the report base, **not** the reviewed implementation.
- Exact implementation reviewed: `UnlikeOtherAI/Nessie@2b95de5b0118f879d9f94ef9ac20a95d52c14790`, supplied branch `fix/finance-completeness-20261107`.
- Every implementation, generated-data and authored-YAML read used `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. No mutable coordinator files or newer-main implementation were substituted.
- RIO: `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, read through the supplied local repository. The proposal's older `6d946a…` pin was not used as benchmark authority.
- ezBookkeeping: `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read with `git --git-dir=<supplied bare cache> show`. Neither upstream was executed or changed.
- Read the target AGENTS, Finance mock contract, delivery ledger, four original benchmark reports, prior `layout/07-source-evidence.md`, proposal and journey audit. Fetched and applied [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md) before composing this report.
- Writes are confined to this report and `admin/e2e/finance-mock/code-round-2/07/`. Probe output is outside Git at `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\07-source-evidence`.

**Evidence labels:** **Static** means pinned implementation inspection. **Probe** means the actual pinned render-free TypeScript functions were executed after Node stripped types. **Unverified** means no browser/native/provider execution established the behavior. A probe's successful collection does not mean the product expectation passed.

## Benchmark and authored mapping

| Supported job | Immutable implementation evidence | Approved Finance mapping and limits |
| --- | --- | --- |
| View the selected retained page; download its source | RIO [preview/download URL construction, L13–42][RIO-preview], [download click, L72–85][RIO-download], [page selection, L110–130][RIO-pages] | [Journey audit, L13–25][N-audit]: exact original and shared attachment viewer. Eight OfficeLab viewer routes and nine download outcomes are assigned here. RIO supplies a concrete page/document identity; copying its API is unnecessary. |
| Save corrected receipt fields and reflect them in ordinary readback | RIO [save PATCH, optimistic detail/list update and rollback, L331–362][RIO-save] | [Proposal, L26–41][N-proposal], `linked_receipt_edit` ten-field form and Save for review. Changes may require re-review; the linked cash entry must remain unchanged. |
| Add/view/remove transaction-owned evidence | ez mobile [picture collection and controls, L391–428][EZ-controls], [upload/add/remove handlers, L1365–1425][EZ-handlers], [File extraction, L1433–1447][EZ-input] | Authored existing/new transaction evidence hubs, pickers, attachment tasks and unlink outcomes. The approved local interface must consume its selected file or expose an honest unavailable operation. Server upload/compression/storage are not required. |
| Retain evidence identity through create/edit | ez [picture IDs and per-picture mutation, L163–200][EZ-model], [create/modify request fields, L233–274][EZ-requests] | The same source may be referenced by a transaction; evidence selection for a new unsaved transaction needs its own draft association. Do not infer another cash movement from an attachment. |
| Delete the receipt without leaving a selectable source | RIO [matching document removal and error rollback, L424–455][RIO-delete] | Authored receipt deletion explicitly removes original/fields while keeping linked financial entries. Unlink, in contrast, explicitly retains the source. C07-005 concerns this distinction. |
| Credit-note original versus original purchase | RIO's page identity above; no equivalent ez supplier-credit allocation UI is asserted | `credit_note_source` explicitly identifies CN-1082 (£10 net + £2 tax = £12), with a separate doorway to OL-1082. That separation is authored Nessie behavior, not an inferred benchmark feature. |

The current user brief requires useful local input effects. The older proposal's finite-outcome allowance and `finance-mock.md` filename-only statement do not excuse an enabled free file picker whose selection is ignored, or a Save result that drops every edited value. Fixed examples remain suitable for unavailable external processing; these findings require only local records, validation and recovery.

## Actual handler and readback chain

**Static:** [FinanceMockScreen L100–115][T-runtime] merges record-derived defaults with screen-scoped `fields`. `MockFields` sends every input/select/upload through `runtime.field`; [setFinanceSearch L18–22][T-fields] stores non-search values under `screen:id`. [applyFinanceCommand L9–30][T-transition] applies explicit state actions and form effects, then the receipt, ledger, business and report reducers. Its destination is resolved again by `FinancePage`, so record guards apply to navigation and ordinary route opening. [projectFinanceRecords L8–15][T-project] projects those same records before presentation/list handling.

The responsible source modules were traced, including `finance-records`, `receipt-record`, `ledger-record`, `business-record`, `report-record`, `finance-search`, `finance-collections`, `finance-inventory`, `finance-navigation`, `FinanceRecordActions`, `FinanceRecordRows`, `MockNodes`, `mock-form-state`, `mock-store`, source assets, presentation/copy adapters, `FinancePage`, shared attachment components and download ownership. None of the other reducers consumes these attachment filenames or repairs the missing linked-editor field map.

Both widths use the desktop financial body through [financeInventory L3–7][T-inventory]; phone context comes from the authored phone screen. All 27 phone counterparts exist. Comparing their financial field IDs and navigation destinations found no additional phone-only financial field or destination missing from the canonical body. This is a source comparison, not visual or interaction approval.

Common controls were traced for every page:

- Ordinary Back/Return, Next/Previous, picker Cancel and in-context record links call the same `act`/route adapter. Pure navigation retains the screen-scoped transaction draft. Standard receipt source Back/Return preserves the parent `office_ready` condition and then the linked/unlinked condition; it does not automatically mark Ready or relink.
- Context Switch team routes to authored `team_switch`; its generic save/discard/keep-editing actions belong to the existing fictional team journey. They do not activate a real UOA team. Exact origin restoration through that generic dialog is unverified here. The actual selected-team retirement reset is separately verified below.
- Template Help/chat controls and panes are adapted by `mock-presentation`, not implemented as another Finance assistant. Explicit source-page Ask agent actions set authored context/task/actor and navigate to the existing fictional CFO request. No live assistant response, SSO or provider authority is claimed.
- The only assigned financial fields are the ten linked-editor fields and two `upload_3403` instances. There is no assigned checkbox, textarea, free filter or selection count to waive. The picker has one clickable record, not an unconsumed checkbox.
- Evidence hubs/pickers do not use list pagination. `finance-search` returns unchanged screens outside its explicit list homes. Document Next/Previous are authored file-page navigation, not `PaginationFooter` record pagination.

## Ranked functional findings

### C07-001 — P1 — Linked receipt Save ignores all ten fields, and Cancel keeps its draft

**Existing IDs:** still-broken extension of **01-003**; L07-004's shared-control repair does not fix it. The stale evidence review status is part of this same incomplete edit/readback lifecycle, not another counted finding.

**Home and doorway:** Finance → Transactions → OfficeLab → linked receipt → Edit receipt (`linked_receipt_edit`), or Ready receipts → OfficeLab → Edit receipt.

**Exact code:** [receipt-record.ts L5–31][T-receipt-fields] defines field maps for `receipt_review` and `receipt_edit_ready`, but none for `linked_receipt_edit`. `button_387` is a recognized save ID, so its reducer runs an empty field loop and still returns success. Cleanup also omits the linked-editor field prefix. [mock-form-state.ts L5–36][T-form-effects] has no `button_388` discard effect. [MockFields L13–40][T-mock-fields] provides no validation for these ten IDs. The authored [linked editor L71–207][W-linked-edit] contains `select_374`, `input_375`, `input_376`, `input_377`, `select_378`, `input_380`, `input_381`, `input_382`, `select_383`, `input_384`, and Save `button_387` / Cancel `button_388`.

**Expected versus actual:** each supported field should initialize from the same receipt, commit into it on Save, and restore its committed value on Cancel. The existing transaction must retain its amount and identity. Instead, Save only sets authored review flags and opens `receipt_saved`; the record is unchanged. No amount/date validation gates success. Reopening the linked editor retrieves its stranded fields, while continuing to the ordinary review retrieves old record values. Cancel is navigation only, so an abandoned edit returns on reopening.

**Probe:** `C07-001-save` changed all ten values, including supplier `Changed supplier`, reference `CHANGED-REF`, EUR, net/tax/total `90/18/108`, Software and a changed tag. Destination was `receipt_saved`; `records.office` remained OfficeLab / OL-1082 / GBP / `100/20/120` / Office supplies. All ten linked-editor fields remained stranded, and `receiptFieldValues('linked_receipt_edit')` was `{}`. `C07-001-cancel` reopened `Changed supplier` after Cancel while committed supplier was OfficeLab. `C07-001-status` found `office_ready=false` beside unchanged `Reviewed · original retained` (`text_3386`) and transaction receipt `Ready` (`text_608`). This does not mean the cash entry should change when the receipt changes.

**Smallest frontend fix:** map this editor to the existing receipt field schema and local checkpoint; commit supported values once, restore on Cancel, and project the receipt's current review status into evidence rows/pickers. Validate supported date/money choices before claiming a save. Keep cash and original bytes separate from corrected extracted fields. Do not add another receipt model or update the transaction silently.

**Impact/limits:** both widths, receipt review/list/editor continuity and transaction evidence labels; in one admitted team only. Valid-input loss and Cancel were executed as pinned module probes; DOM errors/focus and arbitrary money validation were not exercised in a browser. This is frontend work, not a new tax/accounting engine.

### C07-002 — P1 — A new transaction draft mutates the saved transaction's evidence link

**Existing IDs:** new functional finding; related to the evidence lifecycle reviewed in **02-002**, L07-003 and L07-006. Do not count its two manifestations as two defects.

**Exact code and nodes:** [finance-records.ts L13–36][T-records] has no transaction/draft evidence association. Both authored hubs use the one global `evidence_linked` and `office_review_linked`: [existing hub L136–158][W-existing-hub], [new hub L136–158][W-new-hub], `button_3393`. Both pickers' `section_3400` set only `evidence_linked=true`: [new picker L71–120][W-new-pick]; the existing picker does the same. [applyFinanceCommand L9–30][T-transition] applies these actions without an owner scope or reconciliation of the second flag.

**Failure path:** start with a linked OfficeLab purchase, open New transaction → Manage receipt evidence → Unlink receipt only, then leave the new transaction without saving and reopen the existing OfficeLab transaction. Its previously committed receipt is now missing. Choosing the receipt in either picker can conversely change the saved transaction's link before any new transaction is saved.

**Second failure path:** in the initial Needs review example, existing transaction → Manage evidence → Unlink → Choose evidence → select OfficeLab. Evidence now appears linked, but `office_review_linked` stays false. Ordinary Receipts → OfficeLab → Mark ready uses `button_302`, which clears `evidence_linked` again. The chosen association is lost on a normal subsequent decision. This follows [receipt_review's explicit ready actions][W-review].

**Probe:** `C07-002-draft-leaks` observed both saved transaction `section_610` and existing evidence `section_3390` disappear after only `new_transaction_evidence:button_3393`. `C07-002-relink` began from the default review state, unlinked/picked using existing-flow controls, and observed `evidence_linked=true`, `office_review_linked=false`, then `evidence_linked=false` after Mark ready. No new movement was created; the defect is lost ownership and retention of the association.

**Smallest frontend fix:** retain the evidence reference on its existing local transaction and on a separate new-transaction draft. Commit/discard the draft with that transaction's Save/Cancel lifecycle. Derive the receipt-review association from the same relation, or update all necessary retained flags atomically. Preserve idempotent choose/unlink and original retention.

**Impact/limits:** crosses existing/new records inside the same team; actual team retirement resets the shared session. ez's [per-transaction picture IDs][EZ-model] demonstrate the relevant ownership boundary; its backend is not needed. Probes execute mutations/visibility, not live user navigation.

### C07-003 — P2 — Attach ignores the chosen original and succeeds with no file

**Existing IDs:** new functional finding beside L07-004 and **02-009**. The repaired attach label is not evidence that the attachment task works.

**Home:** existing or new transaction → Manage evidence → Attach another original.

**Exact code:** [MockFields L32–39][T-mock-fields] reduces `FileList` to a comma-joined filename string, with no retained File/Blob, type constraint or validation. [setFinanceSearch L18–22][T-fields] stores that string. [attachment YAML L71–94][W-existing-attach] and its [new counterpart][W-new-attach] use `upload_3403`, then `button_3404` sets `evidence_linked=true` unconditionally. No reducer consumes `upload_3403`; `FinanceRecords` has no attached-source collection. The evidence hub and viewer remain fixed OL-1082 / OfficeLab.pdf (`section_3390`, `image_447`).

**Expected/actual and probe:** choose `Personal invoice.pdf`, Attach reviewed receipt, then open the evidence. The chosen original should be retained locally and inspectable by its own identity, or the task should reject an unavailable operation. Both origin probes found unchanged records and the original OfficeLab.pdf viewer. With no selection at all the same action still relinks OL-1082. Repeating Attach cannot append an additional original; it only sets the same boolean. Invalid file types also have no rejection path. Back retains the filename string on the attachment page but not usable source bytes.

**Smallest frontend fix:** retain selected File/Blob references in a team-scoped draft attachment model, validate the supported types/selection, commit the selected sources to the correct transaction draft/record, and show them in the existing row/viewer. Cancel must discard pending selection while keeping the transaction draft. Reuse local attachment preview/download and revoke any URLs on retirement. No OCR, PDF parsing, server upload or persistence is necessary.

**Impact/limits:** both attachment pages, both evidence hubs/viewers and incorrect file provenance; cash must remain unchanged. The filename-only behavior is static proof; probes supplied the exact state the field handler produces and executed the real reducer. No OS file picker or user file was opened. A deliberate fixed-source action is possible only if the unrelated free picker no longer suggests that its file was attached.

### C07-004 — P2 — Page-two and credit-note Download actions navigate without a file or failure

**Existing IDs:** **01-008 remains partially broken**; overlaps L07-008's unavailable page two. L07-002's implementation-copy removal is fixed by code and is not counted again. **04-009** is a related copy finding, not proof of a working download.

**Exact code:** [FinanceMockScreen L75–85][T-download] intercepts a `_download` navigation only when the current screen's first image has a string `src`. It then constructs a local SVG and uses the shared viewer/save owner. Otherwise it silently falls through to normal navigation. [receiptSourceImage L112–122][T-source-image] finds no bytes for page two. Authored `image_451` has no `src` in all four assigned page-two viewers ([ordinary page two L123–127][W-receipt-source-2]); `credit_note_source` has only the £12 table and `button_2966` ([L71–118][W-credit-source]). Each destination contains a retained-original sentence and Return, with no download behavior or unavailable/retry handling.

**Probe and deterministic paths:** from each of `receipt_source_2`, `linked_receipt_source_2`, `evidence_view_edit_2`, `evidence_view_new_2`, click Download; from CN-1082 original click Download original credit note. All five current screens have no source bytes, and all five destination pages have no file action. Ordinary Return works, but repeating Download repeats navigation. Directly opening any of the nine assigned `_download` routes also produces only the outcome page; nothing on mount saves a file.

**Verified improvement:** the four page-one sources do have byte-bearing SVG data. Executing `financeSourceBlob` returned a 1,010-byte `image/svg+xml` Blob in each origin. Static code opens the shared viewer and requests `saveDownloadBlob`; it does **not** generate OfficeLab.pdf or a two-page original. Browser download acceptance was not executed. The proper claim is local authored page-one SVG support, not complete PDF/original parity.

**Smallest frontend fix:** use explicit source identity/availability for view and download in every origin. Route available authored bytes through the shared local viewer/save contract. For an absent page/credit-note asset, show a useful unavailable state with Return/Previous and make Download unavailable or report a recoverable error; do not invent an original or claim a disk save. Cold-link outcomes should restore the owning viewer or expose the same real available action. Preserve the chosen page and origin.

**Impact/limits:** five normal Download actions and nine cold-link outcomes, both widths. Static handler proof plus actual Blob construction/projections; no browser save/native export executed. No external file provider or generated financial export is required.

### C07-005 — P1 — Deleted receipt remains selectable and its original can be reopened through evidence

**Existing IDs:** **01-001 still broken**, despite fixed canonical source guards. The evidence-retention side of **02-002** must keep the opposite behavior for transaction-only deletion.

**Exact code:** [receipt-record L12–13, L33–34, L62–79][T-delete] removes canonical OfficeLab routes using the finite `officeRoutes` set. It omits `linked_receipt_edit`, both `evidence_view_*` families and both evidence pickers. The projection removes interactive sections only when their destination is in that same set. `section_3400` points to an evidence hub, so it survives deletion and can set the link true again. `section_3390` then opens an unguarded evidence viewer. `FinancePage` resolves only the guards supplied by these reducers ([L19–24][T-page]).

**Normal failure path and probe:** linked receipt → Edit → Delete → confirm. Then Transactions → OfficeLab → Edit → Manage receipt evidence → Choose existing receipt. Deleted OL-1082 is still offered as reviewed/not allocated elsewhere. Select it, open its evidence row and inspect/download page one. `C07-005-delete` observed canonical `receipt_source` resolve to `receipt_deleted`, while `evidence_view_edit`, `evidence_view_new_2` and `linked_receipt_edit` remained unguarded and the picker record remained visible. `C07-005-resurrection` retained `office_deleted=true` alongside `evidence_linked=true` and a visible source row. The cash transaction still resolves to `transaction`, correctly preserving the financial entry.

**Smallest frontend fix:** apply one receipt/source availability decision to pickers, editors, all source aliases and downloads. Exclude the deleted source before choice, and refuse a stale choose command. Keep an explicit removed-evidence state on the remaining transaction. Merely hiding the canonical receipt-list row or another finite route alias does not close this path. Do not delete retained sources on ordinary unlink or transaction-only deletion.

**Impact/limits:** source deletion semantics, stale actions and same-team evidence retention. No cross-team access or server deletion is claimed; UOA is unchanged. This is an ordinary recovery path, not only a guessed direct-link issue.

## Per-page functional coverage

Every row is **Static** at the target pin; relevant **Probe** observations are named above. References link each page's immutable authored YAML. The shared handler chain, team reset and common controls above apply to every row. No row implies a browser pass. Apart from the linked editor and attachment tasks, these pages have no editable fields/selects/checkboxes.

| Assigned page / authored source | Field and action consumption | Mutation and ordinary readback | Cancel, Back, failure/retry disposition |
| --- | --- | --- | --- |
| [credit_note_download][W-credit-download] | No fields. Back `button_10904` and Return `2970` navigate to `credit_note_source`. | No file/mutation on entry or from its body. Copy projection removes implementation prose. | Return preserves CN origin; no download error/retry. **Broken C07-004**; L07-002 fixed by code. |
| [credit_note_source][W-credit-source] | Read-only `table_2965`; `2966` Download, `2967` Return, `2968` original purchase; header Back → credit note. | Correct separate CN-1082 identity, £10 + £2 = £12; no cash posting. Download falls through without bytes. | Return and separate OL-1082 route consumed. Missing-file recovery absent. **Partial C07-004**. |
| [evidence_view_edit][W-edit-view] | `image_447`; `448` Next → edit page 2, `449` Return/header Back → `transaction_evidence`, `3091` Download. | Byte-bearing authored page-one SVG; static viewer/save interception. No record mutation; existing transaction draft retained. | Closing viewer has shared overlay Back; normal Return retains draft. Deleted-source guard absent. **Partial C07-004/005**. |
| [evidence_view_edit_2][W-edit-view-2] | `image_451`; `452` Previous → edit page 1, `453` Return/header Back → existing evidence, `3094` Download. | No page-two bytes; navigation-only download. No record mutation. | Previous/Return work by code; unavailable/retry absent. **Broken C07-004/005**, L07-008. |
| [evidence_view_edit_2_download][W-edit-download-2] | No fields. Back `13620` / Return `3737` → `evidence_view_edit_2`. | Text-only outcome; no save/download. | Exact origin/page restored; repeated download remains dead. **Broken C07-004**, deleted alias C07-005. |
| [evidence_view_edit_download][W-edit-download] | No fields. Back `13585` / Return `3735` → `evidence_view_edit`. | Page-one normal click bypasses this page for viewer; cold link has no file action. | Exact origin/page restored; no cold-link recovery action. **Partial C07-004/005**. |
| [evidence_view_new][W-new-view] | `image_447`; `448` Next → new page 2, `449` Return/header Back → `new_transaction_evidence`, `3091` Download. | Same authored SVG, no second cash movement; new transaction fields retained. File is not a newly selected upload. | Correct new origin; deleted-source guard absent. **Partial C07-003/004/005**. |
| [evidence_view_new_2][W-new-view-2] | `image_451`; `452` Previous → new page 1, `453` Return/header Back → new evidence, `3094` Download. | No page-two bytes; file choice cannot supply them. | Previous/Return retain draft; no unavailable/retry. **Broken C07-003/004/005**. |
| [evidence_view_new_2_download][W-new-download-2] | No fields. Back `13690` / Return `3741` → `evidence_view_new_2`. | Text-only outcome; no file action or mutation. | Correct page-two new origin; no download recovery. **Broken C07-004/005**. |
| [evidence_view_new_download][W-new-download] | No fields. Back `13655` / Return `3739` → `evidence_view_new`. | Normal byte-bearing click uses viewer; cold outcome has no file action. | Correct page-one new origin; stale alias still accessible. **Partial C07-004/005**. |
| [linked_receipt_edit][W-linked-edit] | All ten IDs listed in C07-001 call `field`; `387` Save, `388` Cancel, `389` Delete; header Back → linked receipt. | Save consumes zero field values, sets Needs review/link flags, then success. Delete opens existing confirmation. | Cancel/Back leave draft values; invalid values have no local rejection; deleted editor alias remains admitted. **Broken C07-001/005**, 01-003. |
| [linked_receipt_source][W-linked-source] | `image_447`; `448` Next, `449` Return/header Back → `receipt_ready_linked`, `3097` Download. | Page-one Blob and shared viewer/save hook present; no money mutation. | Correct linked origin and guarded source route after receipt delete. Its cold download outcome is still text-only. **Partial C07-004**. |
| [linked_receipt_source_2][W-linked-source-2] | `image_451`; `452` Previous, `453` Return/header Back → linked receipt, `3100` Download. | No source bytes on page two. Canonical route is deletion-guarded. | Previous/Return consumed, no unavailable/download retry. **Broken C07-004**, L07-008. |
| [linked_receipt_source_2_download][W-linked-download-2] | No fields. Back `11466` / Return `3102` → linked page 2. | No file action/mutation; copy cleaned. | Return resolves deletion guard; cold outcome itself not guarded. **Broken C07-004**, related C07-005. |
| [linked_receipt_source_download][W-linked-download] | No fields. Back `11453` / Return `3099` → linked page 1. | Normal page-one action bypasses this page; cold link is inert. | Correct Return; no save retry on outcome. **Partial C07-004**. |
| [new_transaction_evidence][W-new-hub] | Row `3390` opens new viewer; `3391` choose, `3392` attach, `3393` unlink, `3394` Return/header Back → `transaction_new`. | Global evidence flag controls row; unlink mutates saved transaction association too. Labels stay reviewed/£120 regardless of receipt edits. | Back from unlink does not reattach; leaving new draft does not undo its change to saved association. **Broken C07-002**, C07-001 status/003/005. |
| [new_transaction_evidence_attach][W-new-attach] | Only `upload_3403` → filename string; `3404` → global link true, new hub. Header Back → new transaction. | No chosen bytes/additional source; empty input succeeds; repeated action only relinks fixed source. | Back retains form filename, no explicit discard/type/empty recovery. Transaction text fields retained. **Broken C07-002/003**. |
| [new_transaction_evidence_pick][W-new-pick] | No field. Record `3400` sets global link true → new hub; `3401` Cancel/header Back → new transaction. | Does not retain selected owner or restore review-link flag; deleted record remains selectable. | Cancel itself does not mutate, and preserves transaction draft. Choose affects saved relation. **Broken C07-002/005**. |
| [new_transaction_evidence_unlinked][W-new-unlinked] | No field. `3406` choose; `3407` Return → new transaction; Back `13344` → new evidence. | Retained-source/cash message is valid for unlink; association is incorrectly shared. | Back does not relink; choose restores only one flag. **Partial C07-002**, verified source retention. |
| [receipt_source][W-receipt-source] | `image_447`; `448` Next; `449` review Return vs `4233/4234` reviewed Return; `4228/4229/4230` conditional Back; `3091` Download. | Current-page SVG Blob; canonical source deletion guard works. Receipt Ready remains distinct from payment/reconciliation. | Parent conditions retained; correct linked/unlinked origin. Page-one save hook present, full-original/cold outcome incomplete. **Partial C07-004**. |
| [receipt_source_2][W-receipt-source-2] | `image_451`; `452` Previous; `453/4241/4242` conditional Return; `4236/4237/4238` Back; `3094` Download. | No second-page bytes; canonical deletion guard works. | Conditional origin preserved; download navigation supplies no failure/retry. **Broken C07-004**, L07-008. |
| [receipt_source_2_download][W-receipt-download-2] | No fields. Back `11440` / Return `3096` → ordinary page 2. | Text-only outcome, no file action. | Correct page/origin; source guard applies on Return; unavailable/retry missing. **Broken C07-004**. |
| [receipt_source_download][W-receipt-download] | No fields. Back `11427` / Return `3093` → ordinary page 1. | Ordinary page-one click uses shared viewer; direct outcome has no file action. | Correct Return; no independent download retry. **Partial C07-004**. |
| [transaction_evidence][W-existing-hub] | Row `3390` viewer; `3391` picker, `3392` attach, `3393` unlink; `3394` Return/header Back → `transaction_edit`. | Unlink hides row and preserves source/cash; labels are static after re-review. Shares new-draft flag and admits removed source through picker. | Unlink Back is retained, unsaved transaction fields survive. Relink/re-review inconsistent. **Partial C07-001/002/003/005**. |
| [transaction_evidence_attach][W-existing-attach] | `upload_3403` filename only; `3404` global true → existing hub; header Back → edit. | Selection, empty/invalid file and repeat all share the same fixed receipt outcome. | No reject/retry/discard lifecycle for pending file; draft text retained. **Broken C07-003**, shared relation C07-002. |
| [transaction_evidence_pick][W-existing-pick] | No field. `3400` sets global link true → existing hub; `3401` Cancel/header Back → edit. | Choose does not restore review-link flag; deleted source is still a candidate. | Cancel is mutation-free; choice is not availability-guarded. **Broken C07-002/005**. |
| [transaction_evidence_unlinked][W-existing-unlinked] | No field. `3406` choose; `3407` Return → edit; Back `12515` → existing evidence. | Original and cash retained; hidden row stays hidden on Back. | No repeated automatic relink. Explicit choose has the flag/availability defects above. **Partial C07-002/005**, unlink retention verified. |

Numeric control IDs in the matrix abbreviate the `button_` prefix; full `section_`, `input_`, `select_`, `upload_` and `image_` IDs remain explicit. All 27 assigned pages are listed once; the probe result also inventories their controls and actions separately.

## Supported capabilities and previous-finding disposition

| Capability / previous finding | Target disposition and evidence |
| --- | --- |
| Source/cash separation; ordinary unlink recovery | **Probe + static support.** Unlink changes flags only, hides the receipt row, preserves `records`, and Back does not relink. `transaction` and `receipt_source` remain reachable. Receipt status is not turned into cash posting/reconciliation. |
| Existing transaction draft during evidence viewing | **Probe support.** `input_638=245.00` survives evidence → page 1 → page 2 → Return. This proves retained unsaved form state, not successful transaction Save. |
| New versus edit return origins, conditional Ready Back | **Static support; one conditional Back probe.** The four viewer origins and all nine download Return targets remain distinct. The code honors nested visibility conditions. No browser Back/focus acceptance is claimed. |
| Local source viewer/save owner | **Partially fixed by code, actual save unverified.** Page-one sources pass `localBlob` to `AttachmentViewer`, use `saveDownloadBlob`, and have honest `.svg` filenames. [Viewer L89–99, L182–183][T-viewer] supplies download failure handling; [LocalAttachmentPreview L14–39][T-local-preview] revokes object URLs. C07-004 records missing-source and cold-link gaps. |
| Actual selected-team reset | **Probe support.** Executed real `team-content-context` retirement/activation and `mock-store` snapshot code with only `useSyncExternalStore` shimmed. Prior signal aborted; epoch advanced; all fields and deleted-record state reset. [mock-store L13–35][T-store] and [uploads L125–138][T-save] fence local state/saving. The viewer subscribes to retirement and closes ([L235–250][T-viewer-retire]). No cross-team retention bug demonstrated. |
| Read-only and superuser boundaries | **Static, narrow support.** Read-only receipt/source routes keep read-only Return targets and have no edit/attach doorway. Rollout uses the pre-existing platform-superuser gate. These assigned editable routes are not themselves a server authorization mechanism; live UOA/deep-link entitlement enforcement was not exercised or approved here. |
| 01-001 | **Still broken, partial repair.** Canonical receipt/detail/source routes and list sections are guarded, but C07-005 supplies an ordinary picker/evidence escape. |
| 01-003 | **Still broken for linked editor.** Record mapping improves the ordinary review/unlinked-ready editor; `linked_receipt_edit` is omitted. C07-001 is the exact remaining scoped manifestation. No whole-receipt closure claimed. |
| 01-008 | **Partially fixed by code.** Four page-one SVG hooks exist; page-two/CN/cold outcomes remain C07-004. Actual disk save unverified by this reviewer. |
| 02-002 | **Evidence consequence fixed by code, broader finding unverified here.** `button_650` removes the local movement flag and unlinks evidence while leaving the receipt available. This review does not claim every ledger list/removal flow passed. |
| 02-009; relevant part of 04-009 | **Assigned implementation-copy examples fixed by code.** Attach label and all nine source-download paragraphs are adapted. This does not close file behavior or unrelated export pages. |
| 03-004 | **Fixed by code, not upstream/browser execution.** Refund link `button_704` sets retained `supplier_refund_linked`; credit-note action becomes View linked refund, repeat link disappears and readback says existing £12 entry retained once (`business-record.ts` L25, L91–95, L115–117). CN/source and OL/purchase remain distinct. Allocations/calculations outside these source pages were not revalidated. |
| L07-001 / L07-002 | **Fixed by code.** `financeSourceImage` removes the exact artwork announcement; presentation copy L42–47 removes the nine implementation paragraphs. No visual sign-off. |
| L07-003 | **Still incomplete, static.** Four page-one Download clicks now open the shared viewer, but compact picker/attach/unlink and fallback download outcomes remain full routes. This round adds no layout-only finding. |
| L07-004 | **Fixed by code for shared fields.** `MockFields` uses `FormField`, `Input`, `Select`, `Textarea`, help/errors. Input consumption is separately broken in C07-001/003. |
| L07-005 | **Partially fixed by code; rendered result unverified.** Shared `.admin-button` and `FormActions` replace private buttons; the authored editor Delete remains secondary and action arrangement is not fully repaired. |
| L07-006 | **Fixed by code.** Interactive evidence rows/picker use shared `RowList`/`Row` through `FinanceRecordRows` L44–50. Selection calls the actual row action. No keyboard/browser pass claimed. |
| L07-007 | **Still incomplete, static.** Document controls remain in `PageBody`; only financial-list pagination gets `PageFooter`. No screenshot/layout acceptance in this review. |
| L07-008 | **Still broken.** All four page-two `image_451` nodes lack source bytes and render only a caption; no honest unavailable/download recovery. C07-004 is its functional overlap, not an additional count. |
| L07-009 | **Unverified for final visual disposition.** `financePageIcon` now maps the owning section rather than a source object. This does not prove consistent document identity or a visual fix. No new functional count. |

The delivery ledger intentionally remains unchanged by this reviewer. The coordinator should close shared IDs only after its final implementation and relevant real user flow pass, rather than replacing their IDs with these manifestation IDs.

## Probe, verification and limits

On Windows/Node `v24.19.0` in the owned report worktree:

```powershell
node --experimental-vm-modules --disable-warning=ExperimentalWarning admin/e2e/finance-mock/code-round-2/07/probe.mjs
```

The probe reads **all product modules and both generated data files from the exact target Git objects**. Node's built-in TypeScript stripper and VM module linker execute real render-free transitions/projections; no mutable checkout/dependency import is used. The store check provides only a `useSyncExternalStore` snapshot shim. Output records module/data blob IDs, target revision, report base, 27-page control inventory and 22 observations. It is not an admin package test, UI harness or replacement application.

Final probe exit: **1, intentionally**, with **8 failed product expectations and 4 passing invariant checks**. These are grouped into the findings above, not eight separate defects. The nine source/download observations are inspected alongside the actual React handler; no fake React execution is used to assert download delivery. Output: `probe-results.json` and `probe-run.txt` under the external evidence directory. `inspect.mjs` provides bounded node/numbered-source reads without dumping SVG/base64 data.

Both owned scripts passed `node --check`. Report verification found exactly 27 unique coverage rows, no omitted assigned page and no undefined Markdown reference. The staged diff passed `git diff --cached --check`; only the report and its two owned probes are included.

No pnpm install, full/package test suite, typecheck, build, database, API/worker, Vite, screenshot sweep, native build, upstream runtime, live SSO, provider or real money action ran. No helper/service remains running. This round has **no visual approval** and cannot close manual browser verification. Authored source maps and pure-module observations establish the specific code failures; final Save/Cancel, file picker/retry, stale deleted-source choice, viewer Close/Back, downloads and team retirement still need focused headless user-flow verification after repair.

Upstream servers, OCR/extraction, authoritative permissions, real file upload/storage, durable financial persistence, external delivery, payment posting, tax filing and native export acceptance remain deferred backend/platform work. No defect here requires adding those capabilities, duplicating Clients/Apps/identity/settings, restoring prototype disclaimers/reset/catalog controls or inventing budget/catalogue scope. No product code, shared document, generated data, primary/coordinator checkout, PR, merge or watch was changed; no subdelegation was used.

## Immutable source references

[RIO-preview]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L42
[RIO-download]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L72-L85
[RIO-pages]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L110-L130
[RIO-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L331-L362
[RIO-delete]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L424-L455
[EZ-controls]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L391-L428
[EZ-handlers]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L1365-L1425
[EZ-input]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L1433-L1447
[EZ-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction.ts#L163-L200
[EZ-requests]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction.ts#L233-L274
[N-audit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L13-L25
[N-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L26-L41
[T-runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L100-L115
[T-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L75-L85
[T-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L22
[T-transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L30
[T-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L15
[T-inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[T-receipt-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L5-L31
[T-form-effects]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L36
[T-mock-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L40
[T-records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L36
[T-source-image]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L112-L122
[T-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L12-L79
[T-page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L19-L24
[T-viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L89-L183
[T-local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L39
[T-store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L13-L35
[T-save]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/uploads.ts#L125-L138
[T-viewer-retire]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L235-L250
[W-linked-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_edit.yaml#L71-L207
[W-existing-hub]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_evidence.yaml#L71-L175
[W-new-hub]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/new_transaction_evidence.yaml#L71-L175
[W-existing-pick]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_evidence_pick.yaml#L71-L120
[W-new-pick]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/new_transaction_evidence_pick.yaml#L71-L120
[W-existing-attach]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_evidence_attach.yaml#L71-L94
[W-new-attach]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/new_transaction_evidence_attach.yaml#L71-L94
[W-existing-unlinked]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_evidence_unlinked.yaml#L71-L94
[W-new-unlinked]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/new_transaction_evidence_unlinked.yaml#L71-L94
[W-credit-source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/credit_note_source.yaml#L71-L118
[W-credit-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/credit_note_download.yaml#L29-L65
[W-receipt-source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source.yaml#L29-L220
[W-receipt-source-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source_2.yaml#L123-L213
[W-receipt-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source_download.yaml#L29-L65
[W-receipt-download-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_source_2_download.yaml#L29-L65
[W-linked-source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_source.yaml#L29-L119
[W-linked-source-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_source_2.yaml#L29-L114
[W-linked-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_source_download.yaml#L29-L65
[W-linked-download-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_source_2_download.yaml#L29-L65
[W-edit-view]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_edit.yaml#L29-L119
[W-edit-view-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_edit_2.yaml#L29-L114
[W-edit-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_edit_download.yaml#L29-L65
[W-edit-download-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_edit_2_download.yaml#L29-L65
[W-new-view]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_new.yaml#L29-L119
[W-new-view-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_new_2.yaml#L29-L114
[W-new-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_new_download.yaml#L29-L65
[W-new-download-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/evidence_view_new_2_download.yaml#L29-L65
[W-review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_review.yaml#L274-L322
