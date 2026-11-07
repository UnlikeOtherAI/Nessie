# Finance layout review 07: source and evidence

The receipt editor should stay a page. Original-document views should stay readable viewers. The small evidence picker, attachment task and completion messages should use shared dialogs. The main remaining defects are artwork that still announces a wireframe, implementation copy on download outcomes, private control markup, and page-sized layouts for compact tasks.

This is a layout review of **27 pages / 54 desktop and phone layouts**, not a functional-completeness acceptance. No product files or authored data were changed.

## Ownership and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-217ca2d8`.
- Starting branch: `t3/217ca2d8`; delivery branch: `t3/finance-layout-review`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Assigned report: `docs/testing/finance-mock/completeness-20261107/layout/07-source-evidence.md`.
- External analysis only: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\07-source-evidence`.
- Product baseline supplied for this review: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Target renderer, desktop/mobile JSON, presentation-copy adapter and assignment inventory were read with **read-only `git show 28ae7f94a73a8b2800e1033e348d0b7837ee99d8:<path>`** against the coordinator repository. Its mutable working files were not used as final-product evidence.
- Canonical normal Nessie components were read from this review worktree at starting HEAD. Those components are real consumers, not remembered designs. The target revision differs in some shared overlay implementation details; recommendations depend on the shared contracts, not copying a newer overlay implementation into the target.
- Read `AGENTS.md`, `skills/ui-design/SKILL.md`, the design-system standard and catalog, navigation overview, page types, stacks/layout, overlays, relevant native screen-bar/file-export contract, and `docs/testing/finance-mock.md`. Unslop was fetched from `UnlikeOtherAI/nessie-skills` and read. The old Finance guide still mentions the catalog/reset; that text is historical input, not a recommendation to restore them.

Evidence keys below expand to absolute directories:

| Key | Directory | Revision and use |
| --- | --- | --- |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before` | Supplied baseline `edfd19611e5fc4f5a8ca204300c59ac8f636d802`; full-scroll segment files. |
| A | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after` | `27f06782de29deee515d89f23780045abce49250`; earlier single-viewport captures, used for initial review and shared-shell comparison. |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after` | Supplied copy-cleaned source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; all 27 desktop captures inspected, phone pending. |

Every B segment listed below was opened individually with `view_image`. All 27 A phone images were also opened individually, plus `A\receipt_source-1280.png`. The 27 C desktop captures arrived during delivery and were then each opened individually. That is **114 unique inspected image files: 59 B segments, 27 C desktop segments, 27 A phone images and one A desktop image**. The external `viewed-images.json` records the exact inspected files; `source-nodes.json` records selective authored-node extraction without image payloads. No contact sheet or image was committed.

The supplied parity statement allows the earlier A images to inform Finance content review, but **does not establish pixel-perfect final shell geometry**. B sometimes captures the sidebar loading skeleton and omits the global assistant button visible in A. These fixture differences are not reported as product regressions. Removed top banners, resets and catalog links in A/B are ignored as coordinator-owned cleanup.

The C desktop images confirm that the top announcements and reset/catalog strip are gone and that the attach button now reads `Attach reviewed receipt`. They also directly confirm the remaining artwork announcement, implementation prose, stretched action rows, placeholder page 2 and differing file icons. Removing the strip brings page-1 Download into the 900px desktop viewport; the footer finding below concerns scroll ownership, not an unresolved default-fold clipping claim.

## Canonical patterns actually inspected

Paths and line numbers in this section refer to normal source at starting HEAD. Target Finance citations in findings refer to `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`.

| Concern | Concrete normal source | Contract and legitimate exception |
| --- | --- | --- |
| List page structure | `admin/src/pages/comms/CommsContactsPage.tsx:325`, `:371`, `:408` | `ScreenHeader`, scrolling `PageBody`, then sibling `PageFooter`. The actual Contacts table is inside the body; its pager is outside it. This is not a reason to give a one-receipt picker pagination. |
| Search and filters | `admin/src/components/shared/ListToolbar.tsx:40`; Contacts at `CommsContactsPage.tsx:266` | A shared search/filters row, with `Input` and compact `Select`. The assigned one-record evidence picker has no demonstrated search need; do not invent filters. |
| Table rows and disclosure | `admin/src/components/shared/DataTable.tsx:310`, `:352` | Shared row activation and named trailing disclosure preserve keyboard handling. Read-only credit-note line items have no destination and correctly need no disclosure. |
| Small record list | `admin/src/components/shared/RowList.tsx:49`, `:211`, `:263`, `:336` | `RowList` owns framing/dividers; `Row` owns title/subtitle/trailing lanes and real button/link semantics. Suitable for an evidence attachment or pick result. Add the existing right-chevron icon to its trailing lane when it opens another surface. |
| Body, section and footer | `admin/src/components/shared/PageBody.tsx:30`, `:51`, `:86` | One page gutter; a shrinkable content track; unframed `Section`; footer outside the content scroller. Document artwork may preserve its own paper aspect/measure inside the full-width viewer. |
| Pager suppression | `admin/src/components/shared/PaginationFooter.tsx:51` | A one-page list at the default size gets no pager. PDF page navigation is not record pagination: it needs a document page position, not an Items per page selector. |
| Fields and accessibility | `admin/src/components/shared/FormField.tsx:61`, `:73`, `:83`; `FormControls.tsx:56`, `:78`, `:102` | Labels, help and existing errors share IDs; controls inherit `aria-describedby` and `aria-invalid`, native type and value behavior. No new financial validation is requested. |
| Commit and destructive actions | `admin/src/components/shared/FormActions.tsx:29` | Cancel/primary at the end; destructive action separated in its own lane. Shared `.admin-button` classes own button treatment. |
| Compact creation | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` | Actual `Dialog size="lg"` hosts the reusable record form, preserves pending state and closes or navigates after creation. The existence of this dialog does not make every large editor a modal. |
| Larger record editing | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:145`, `:157`, `:214`; `CrmRecordForm.tsx:190`; `CrmRecordFields.tsx:79` | A real detail page retains `ScreenHeader`/Back and a full-width editor with responsive fields. Keep the ten-field linked receipt edit page and its financial warning. Do not import CRM autosave semantics into Finance's authored Save flow. |
| Dialog and confirmation | `admin/src/components/shared/Dialog.tsx:138`, `:154`, `:177`, `:226`; `ConfirmDialog.tsx:76` | Shared portal, layer/Back ownership, focus, Escape, close and scrollable body/footer. Use `ConfirmDialog` only for an existing confirmation decision; do not add an extra confirmation to every evidence action. |
| File viewing exception | `admin/src/components/shared/AttachmentViewer.tsx:59`, `:96`, `:104`, `:137`, `:172` | The real attachment viewer is an explicitly documented `useOverlay` carve-out with a scroll owner and accessible unavailable-preview state. Finance can reuse/extract its presentation seam with sample callbacks; do not invoke authenticated production file APIs or invent attachment IDs. |

## Ranked findings

### L07-001 — P1: the retained receipt artwork still announces a wireframe

**Affected:** `receipt_source`, `linked_receipt_source`, `evidence_view_edit`, `evidence_view_new`, each `image_447` in both authored variants.

**Evidence:** `C\receipt_source-1280-0.png`, `B\receipt_source-390-0.png`, and each corresponding page's captures in the disposition table. The SVG was selectively decoded from `desktop.json[receipt_source].content[id=image_447].props.src`: its first text element is `FICTIONAL DOCUMENT · WIREFRAME`. `MockNodes.tsx:117` renders that data URI unchanged. `mock-presentation.ts:12` and `finance-presentation-copy.ts:39` adapt strings, not text baked into the encoded SVG.

**Current / expected:** The screenshot visibly labels the receipt as a wireframe. The user requested ordinary Finance presentation without customer-facing prototype announcements. The supplier, reference, date and amounts are useful and must remain.

**Smallest frontend fix:** Adapt the specific presentation artwork/source asset to omit the announcement while retaining its authored financial contents and original inventory provenance. Fix the asset/projection once for all four uses; do not hide the entire receipt, cover text with a theme-colored rectangle, or reinstate a banner elsewhere. The coordinator owns the product/asset change; this review did not edit generated data.

**Verify next:** Open original from an ordinary receipt, a linked receipt and both transaction edit/create evidence entries at 1280/390. Confirm the announcement is gone, £100/£20/£120 remain readable, Next/Previous and the exact originating Back/Return survive. Scope: frontend artwork only; no backend conflict.

### L07-002 — P1: nine download outcomes still describe the implementation

**Affected nodes:** `credit_note_download:paragraph_2969`; `receipt_source_download:paragraph_3092`; `receipt_source_2_download:paragraph_3095`; `linked_receipt_source_download:paragraph_3098`; `linked_receipt_source_2_download:paragraph_3101`; `evidence_view_edit_download:paragraph_3734`; `evidence_view_edit_2_download:paragraph_3736`; `evidence_view_new_download:paragraph_3738`; `evidence_view_new_2_download:paragraph_3740`.

**Evidence:** Each download page's C/B/A images in the table; for example `C\credit_note_download-1280-0.png` and `B\evidence_view_new_download-390-0.png`. These exact paragraphs remain in committed target JSON. `mock-presentation.ts:12` projects them through the finite map in `finance-presentation-copy.ts:3`; that map has no replacement for either “production shared attachment viewer” sentence.

**Current / expected:** A person sees an explanation of what the production implementation does, rather than a useful file state. The global copy cleanup does not remove these sentences.

**Smallest frontend fix:** Extend the exact authored-copy projection for these existing messages to retain the filename and useful retained-original status only. For example, `OfficeLab.pdf · original retained.` and `CN-1082.pdf · original retained.` Do not invent a successful disk save or ask for real financial/file-provider work. Use the compact outcome presentation in L07-003.

**Verify next:** Follow Download from page 1 and page 2 in every origin. Confirm the wording, filename, and Return to original destination; close/Back must return to the correct page, not always page 1. Scope: frontend copy; functional auditors retain ownership of actual outcome behavior.

### L07-003 — P2: fifteen compact tasks/outcomes occupy entire pages

**Affected:** all nine download pages in L07-002; `transaction_evidence_attach`, `new_transaction_evidence_attach` (`paragraph_3402`, `upload_3403`, `button_3404`); `transaction_evidence_pick`, `new_transaction_evidence_pick` (`section_3400`, `button_3401`); `transaction_evidence_unlinked`, `new_transaction_evidence_unlinked` (`paragraph_3405`, `button_3406`, `button_3407`).

**Evidence:** `B\transaction_evidence_attach-1280-0.png`, `B\new_transaction_evidence_pick-1280-0.png`, `B\transaction_evidence_unlinked-390-0.png`, plus the per-page evidence rows. The upload task has one file input, the picker one result, the unlink outcome one sentence/two actions, and the download outcome one sentence/one return. `FinanceMockScreen.tsx:87` gives all of them the same full page body. Canonical comparison: `CreateCrmRecordDialog.tsx:60`, `Dialog.tsx:154`, `:226` and `ConfirmDialog.tsx:76`.

**Current / expected:** A short decision loses its transaction or document context and leaves most of a desktop work area empty. These particular tasks fit a dialog; the receipt editor and full document viewer do not need to be squeezed into one.

**Smallest frontend fix:** Define explicit screen presentation metadata and host these existing route-addressable contents in shared `Dialog` instances over their owning transaction/evidence/viewer surface. Reuse one body for create/edit origin pairs, parameterized by their existing return route and callbacks. Use the same dialog for the small completion state, or existing in-place status feedback where it preserves the authored outcome. Keep cold-link restoration and authored Back resolution; do not create a second navigation controller, an arbitrary new wizard or nested ordinary modals. A viewer opened from a modal must use the existing sanctioned blocking viewer behavior.

**Verify next:** From both new and existing transaction entry points: choose, cancel, reopen, attach, return, unlink and choose again. For every modal test Escape, scrim/close, browser/phone Back, focus return, Help/Chat layering and 390px reachable actions. Retain the existing transaction draft through these changes. No real upload/provider operation is required. Scope: frontend only; no scope conflict.

### L07-004 — P2: fields bypass the shared form control contract

**Affected:** `linked_receipt_edit` (`select_374`, `input_375`, `input_376`, `input_377`, `select_378`, `input_380`, `input_381`, `input_382`, `select_383`, `input_384`); both attach pages (`upload_3403`).

**Evidence:** `B\linked_receipt_edit-1280-0.png`, `B\linked_receipt_edit-390-0.png`, **`B\linked_receipt_edit-390-1.png`** for the full lower form, and both attach captures. `MockFields.tsx:11` invents control classes; `:15`–`:27` renders labels/raw inputs/selects and an unassociated hint paragraph. The file hint `PDF or receipt image` has no described-by association. Normal `FormField.tsx:73`–`:89` and `FormControls.tsx:56` own that wiring and focus/control appearance.

**Current / expected:** The fields are readable and their labels are linked, but the shared control, hint and error semantics are bypassed. The screenshot is not evidence that a nonexistent validation state failed; this part of the finding is source-based.

**Smallest frontend fix:** Render these node kinds through `FormField` and shared `Input`/`Select`/`Textarea` as appropriate, retaining exact DOM IDs, native input types, stored values and current callbacks. Use `FormField.help` for authored hints and its error slot only for errors the authored flow already supplies. Keep file selection under the explicit human picker boundary. Do not add arbitrary arithmetic, server validation or a new save model.

**Verify next:** Edit all ten fields, save/cancel through their authored outcomes and reopen. Tab through the form at both widths; inspect label/hint associations and any existing invalid state, focus treatment and selected-file name. Cancel a file picker and recover without losing the transaction. Scope: frontend forms only.

### L07-005 — P2: shared button roles and action layout are lost

**Affected:** every assigned screen has body/context buttons from `MockNodes.tsx:29`–`:38`. Particularly: `linked_receipt_edit:row_390/button_387/button_388/button_389`; both attach pages `button_3404`; both evidence hubs `button_3391`–`button_3394`; credit source `button_2966`–`button_2968`; all viewer/download controls listed in the table.

**Evidence:** `B\linked_receipt_edit-390-1.png` shows Save, Cancel then neutral Delete wrapping onto a new row. `B\transaction_evidence-1280-0.png` gives four equally weighted full-width strips. `B\transaction_evidence_attach-1280-0.png` gives the commit action the same secondary treatment as navigation. Normal `FormActions.tsx:29` separates destructive actions and ends with the primary; `.admin-button` is the canonical CSS contract described in the design-system catalog. A shared CSS class is sufficient reuse; no Button wrapper is demanded.

**Current / expected:** Private rounded/border/fill classes drift from Nessie's controls. Grid children stretch ordinary desktop actions to the entire content width; the commit and delete decisions are not clearly separated. Full-width phone actions are legitimate when translated labels need them.

**Smallest frontend fix:** Use `.admin-button` semantic variants and a shared action-row composition. Keep a compact, wrapping desktop row close to the relevant record; use `FormActions` for the receipt editor/attach commit, with Cancel before Save and Delete separated and styled as destructive. Retain Delete's existing destination/confirmation. Keep one primary commit for the task; the target's already-cleaned attach label is `Attach reviewed receipt`, so do not restore `sample`.

**Verify next:** At desktop and phone sizes check touch targets, keyboard focus and wrapping of long seven-language controls. Ensure Save/attach remain the commit action and Cancel/Delete retain their own exact actions. No new confirmation or financial operation is requested. Scope: shared frontend renderer.

### L07-006 — P2: evidence records imitate a shared row with a generic section

**Affected:** `transaction_evidence`, `new_transaction_evidence` (`section_3390`, `stack_3387`, `text_3385`, `text_3386`, `text_3388`, `icon_3389`); `transaction_evidence_pick`, `new_transaction_evidence_pick` (`section_3400`, `stack_3397`, `text_3395`, `text_3396`, `text_3398`, `icon_3399`).

**Evidence:** `B\transaction_evidence-1280-0.png`, `B\new_transaction_evidence_pick-390-0.png`. The title, status, amount and chevron are visible and currently fit. `MockNodes.tsx:60`–`:66` instead implements record behavior as a focusable `div role="button"` with private keyboard/divider/flex rules. Normal `RowList.tsx:49`, `:211`, `:263`, `:336` already owns these jobs.

**Current / expected:** The appearance is close, but hover/focus, shrinking and semantics are maintained a second time. This is an architectural finding backed by source, not a claim of current horizontal overflow.

**Smallest frontend fix:** Adapt explicit record nodes to `RowList`/`Row`, preserving title, status, amount, visible disclosure and the existing action list. Keep status and amount bound to the same record. A shared `DataTable` is also valid if used consistently, but one simple evidence result does not need invented columns, filters or pagination.

**Verify next:** Open an attached original by pointer and keyboard; pick the only existing receipt by pointer and keyboard. Check 390px metadata wrapping and a long filename, and the unlinked state where `section_3390` disappears. Scope: frontend record composition; no backend work.

### L07-007 — P2: document page navigation scrolls with the document

**Affected:** `receipt_source`, `linked_receipt_source`, `evidence_view_edit`, `evidence_view_new` (`image_447`, `row_450`, `button_448`, download `button_3091` or `button_3097`); their four page-2 routes (`image_451`, `row_454`, `button_452`, download `button_3094` or `button_3100`). Preserve every conditional Return/Back node inside those rows.

**Evidence:** all eight viewer B images; the four page-1 desktop **segment 1** captures show the lower Download control. `FinanceMockScreen.tsx:92`–`:102` places the entire node sequence, including document page navigation, inside `PageBody`. Normal Contacts at `CommsContactsPage.tsx:407`–`:421` and `PageBody.tsx:51` demonstrate independent footer ownership.

**Current / expected:** The page controls are ordinary content rows with a separate full-width Download strip. At baseline page 1, Download sits beyond the first desktop fold. The C desktop captures confirm that removing the old banner brings Download into view. The structural problem remains: growing/zooming a document moves its navigation away.

**Smallest frontend fix:** Give the shared source viewer a bounded document body and a sibling `PageFooter` containing compact document navigation, position and existing return/download actions. Use `Page 1 of 2` / `Page 2 of 2` context for both states. **Do not add record `PaginationFooter` or Items per page to a PDF**, and do not put pagination on one-record lists. Retain the paper aspect ratio and any necessary internal viewer scrolling.

**Verify next:** At both widths scroll/zoom the document, then move Next/Previous and download/return without losing the controls. Test conditional receipt-ready/linked returns and create/edit origins, plus phone safe-area clearance through the existing web fixture. No native build is authorized or needed. Scope: frontend layout only.

### L07-008 — P2: page 2 looks like a wireframe placeholder rather than a file state

**Affected:** `receipt_source_2`, `linked_receipt_source_2`, `evidence_view_edit_2`, `evidence_view_new_2`, each `image_451`.

**Evidence:** each page-2 B capture at both widths. The authored node has `alt: "Page 2: item and supplier details"` and no image `src`; `MockNodes.tsx:119`–`:120` turns that into a large dashed rectangle with the alt text centered. Compare the actual unavailable-preview presentation at `AttachmentViewer.tsx:96`.

**Current / expected:** A caption sits where the document should be, without explaining whether it is unavailable. The current authored data does not contain a page-2 image, so no reviewer can certify the missing document contents.

**Smallest frontend fix:** Use the shared viewer's honest unavailable-preview state with the existing Previous/Return/Download paths available, or display an existing authored page-2 asset if the coordinator locates one. Do not fabricate supplier details, add a new source record or claim a successful preview. This is a useful interface state, not a prototype disclaimer.

**Verify next:** Open page 2 from each origin. Confirm a legible unavailable state, explicit position and reachable recovery to page 1/details. If an actual asset is supplied, inspect that asset at both widths. Scope: frontend fallback state; content availability remains a stated limitation rather than a backend task.

### L07-009 — P3: the same document acquires a coin icon in other origins

**Affected:** `credit_note_download`, `credit_note_source`; all eight `evidence_view_*` pages; `linked_receipt_edit`, `linked_receipt_source`, `linked_receipt_source_2`, `linked_receipt_source_download`, `linked_receipt_source_2_download`.

**Evidence:** compare `B\receipt_source-1280-0.png` (file mark) with `B\linked_receipt_source-1280-0.png` and `B\evidence_view_edit-1280-0.png` (coin mark) for the same original. `FinanceMockScreen.tsx:90` selects `fileText` solely when the route ID begins with `receipt`, otherwise `credits`. Most affected authored header icons are `receipt`; the four evidence-download headers author `wallet`, but their file identity still differs from the same OfficeLab.pdf in the receipt origin. Shared `ScreenHeader` is already the right owner.

**Current / expected:** The icon follows the spelling of a screen ID rather than the object. An original file should keep a consistent document mark across its entry points. Transaction hubs may legitimately retain a transaction/wallet mark.

**Smallest frontend fix:** Supply semantic icon metadata to the existing shared header from the presentation adapter. Use the same file/document mark for these document/editor surfaces; preserve transaction marks on the evidence manager/attach/pick flow where appropriate. No second header, Help button or icon library.

**Verify next:** Compare the same OfficeLab original reached through receipt, linked receipt, existing transaction and new transaction; compare both document pages and download outcomes. Confirm Back/title/actions and the single shared Help/Chat doorway survive. Scope: frontend only.

## Every assigned page

`B:1280[0,1]` means both exact files `<ID>-1280-0.png` and `<ID>-1280-1.png` in B were viewed. `C:1280[0]` names the corresponding copy-cleaned desktop file. `A:390` means `<ID>-390.png` in A was also viewed. All rows include A:390; it is abbreviated in the phone column to keep the table readable. No C phone file was available for any row. Source node IDs are exact selectors within `desktop.json[ID]` and `mobile.json[m_ID]`, both one-line generated files; line 1 alone would not identify a node.

| ID / title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict / proposed owner | Create/edit or surface decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `credit_note_download` / CN-1082.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | Readable but nearly empty outcome with implementation prose; `paragraph_2969`, `button_2970` -> shared file outcome Dialog. | Dialog; no form. | L07-002, 003, 005, 009 |
| `credit_note_source` / Original · CN-1082 | B:1280[0]; C:1280[0] | B:390[0]; A:390 | Four-column one-row shared `table_2965`; phone has readable labelled values. Keep its source summary and original-purchase separation; `button_2966`–`2968` need shared action layout. | Page; create/edit n/a. | L07-005, 009; table structure pass. |
| `evidence_view_edit` / OfficeLab · attached original | B:1280[0,1]; C:1280[0] | B:390[0]; A:390 | Readable `image_447`; announcement remains, page actions scroll. One shared source viewer. | Viewer page; create/edit n/a. | L07-001, 005, 007, 009 |
| `evidence_view_edit_2` / OfficeLab · attached original | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `image_451` is a caption-only dashed box; shared viewer unavailable state and footer. | Viewer page; create/edit n/a. | L07-005, 007, 008, 009 |
| `evidence_view_edit_2_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3736`, `button_3737`; compact outcome returns to edit-origin page 2. | Dialog; no form. | L07-002, 003, 005, 009 |
| `evidence_view_edit_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3734`, `button_3735`; compact outcome returns to edit-origin page 1. | Dialog; no form. | L07-002, 003, 005, 009 |
| `evidence_view_new` / OfficeLab · attached original | B:1280[0,1]; C:1280[0] | B:390[0]; A:390 | Same original `image_447`; reuse viewer with new-transaction return, retain draft. | Viewer page; create/edit n/a. | L07-001, 005, 007, 009 |
| `evidence_view_new_2` / OfficeLab · attached original | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `image_451` unavailable; reuse viewer with new-transaction return. | Viewer page; create/edit n/a. | L07-005, 007, 008, 009 |
| `evidence_view_new_2_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3740`, `button_3741`; outcome must restore new-origin page 2. | Dialog; no form. | L07-002, 003, 005, 009 |
| `evidence_view_new_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3738`, `button_3739`; outcome must restore new-origin page 1. | Dialog; no form. | L07-002, 003, 005, 009 |
| `linked_receipt_edit` / Edit OfficeLab · OL-1082 | B:1280[0]; C:1280[0] | B:390[0,1]; A:390 first fold | Document/Amounts sections align at desktop and stack on phone. All ten fields and lower actions inspected. Keep warning `alert_373`; shared fields/FormActions. | **Page**: substantial editor, not a tiny popup. | L07-004, 005, 009 |
| `linked_receipt_source` / OfficeLab · original | B:1280[0,1]; C:1280[0] | B:390[0]; A:390 | `image_447`, `row_450`, `button_3097`; readable artwork, shared viewer with linked-receipt return. | Viewer page; create/edit n/a. | L07-001, 005, 007, 009 |
| `linked_receipt_source_2` / OfficeLab · original · page 2 | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `image_451`, `row_454`, `button_3100`; unavailable state instead of dashed caption. | Viewer page; create/edit n/a. | L07-005, 007, 008, 009 |
| `linked_receipt_source_2_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3101`, `button_3102`; outcome must restore linked page 2. | Dialog; no form. | L07-002, 003, 005, 009 |
| `linked_receipt_source_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3098`, `button_3099`; outcome must restore linked page 1. | Dialog; no form. | L07-002, 003, 005, 009 |
| `new_transaction_evidence` / OfficeLab · receipt evidence | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `section_3390` plus four stretched actions; shared evidence RowList and compact action row, new origin. | Page as contextual evidence home; create/edit n/a. | L07-005, 006 |
| `new_transaction_evidence_attach` / Attach OfficeLab original | B:1280[0]; C:1280[0] | B:390[0]; A:390 | One `upload_3403` and commit; shared attachment body and form controls. Target copy already removes “sample.” | Dialog for this compact attachment task. | L07-003, 004, 005 |
| `new_transaction_evidence_pick` / Choose evidence for OfficeLab | B:1280[0]; C:1280[0] | B:390[0]; A:390 | One `section_3400` result and Cancel; shared RowList picker. No pager/search needed. | Dialog. | L07-003, 005, 006 |
| `new_transaction_evidence_unlinked` / OfficeLab · evidence unlinked | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3405` preserves transaction/source distinction; use compact existing outcome/status with recovery actions. | Dialog/status within owning evidence surface. | L07-003, 005 |
| `receipt_source` / Original receipt | B:1280[0,1]; A:1280 comparison; C:1280[0] | B:390[0]; A:390 | `image_447`, conditional return stacks in `row_450`, `button_3091`; preserve conditional reviewed/unreviewed returns. | Viewer page; create/edit n/a. | L07-001, 005, 007 |
| `receipt_source_2` / Original receipt · page 2 | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `image_451`, conditional `row_454`, `button_3094`; shared unavailable state/footer. | Viewer page; create/edit n/a. | L07-005, 007, 008 |
| `receipt_source_2_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3095`, `button_3096`; compact outcome returns to ordinary receipt page 2. | Dialog; no form. | L07-002, 003, 005 |
| `receipt_source_download` / OfficeLab.pdf | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `paragraph_3092`, `button_3093`; compact outcome returns to ordinary receipt page 1. | Dialog; no form. | L07-002, 003, 005 |
| `transaction_evidence` / OfficeLab · receipt evidence | B:1280[0]; C:1280[0] | B:390[0]; A:390 | `section_3390` and four actions; shared evidence RowList and action composition, existing edit origin. | Page as contextual evidence home; create/edit n/a. | L07-005, 006 |
| `transaction_evidence_attach` / Attach OfficeLab original | B:1280[0]; C:1280[0] | B:390[0]; A:390 | One `upload_3403` with help and commit; share body with new-origin attachment. | Dialog. | L07-003, 004, 005 |
| `transaction_evidence_pick` / Choose evidence for OfficeLab | B:1280[0]; C:1280[0] | B:390[0]; A:390 | One `section_3400` result and Cancel; share picker body and pass existing origin. | Dialog. | L07-003, 005, 006 |
| `transaction_evidence_unlinked` / OfficeLab · evidence unlinked | B:1280[0]; C:1280[0] | B:390[0]; A:390 | Useful retained-source consequence plus two recovery actions; compact outcome/status. | Dialog/status within owning evidence surface. | L07-003, 005 |

## No-change decisions and boundaries

**Whole pages accepted unchanged: none.** Every page has at least the shared body-button issue. This does not mean every page needs a redesign.

Explicit structural no-change decisions:

- Keep the page ownership and two-section responsive layout of `linked_receipt_edit`, its warning about re-review, existing Save/Cancel/Delete destinations and financial values. The phone lower fields/actions are visible after scrolling; no overlap was observed.
- Keep all eight original-document routes as viewer surfaces and preserve their distinct origin/conditional Back behavior. Keep readable artwork sizing and the full-width outer body; the paper itself may retain a fixed aspect ratio. Do not add nested decorative cards.
- Keep `credit_note_source` as a page with its one authored line, readable phone labelled values and separate original-purchase action. Its line is read-only, so no row disclosure is needed. Its one row needs no pagination.
- Keep both evidence hubs as reachable contextual homes. Their one linked-record amount/status/disclosure currently fit at both widths. Consolidating the row is justified by duplicated interaction ownership, not by an invented overflow failure.
- Keep one shared `ScreenHeader` and global Help/automatic assistant/WebMCP system. Do not remove an authored dedicated CFO workflow action merely because a shared assistant doorway also exists. Do not restore the removed prototype banners, reset controls, review catalog or prototype-state shortcuts.
- Keep the existing selected-team/view-only boundaries, superuser rollout and flat Finance menu. No new identity data, backend/provider calls, money posting, native package or financial calculation is part of these recommendations. New Nessie controls need all seven translations; the imported English financial content remains approved.

## Limits and handoff

At the final evidence checkpoint, every assigned B page/width was available and all **59 segments** were inspected. No B visual gap remains. The completed `B\results.json` confirms `sourceRevision: edfd19611e5fc4f5a8ca204300c59ac8f636d802`; its capture-harness `revision` is `4ecd9d758e0b87b871e4961e3c43192e6f866401`. These are distinct provenance fields. The earlier A phone first fold for `linked_receipt_edit` did not show the entire form; B phone segments 0 and 1 close that gap.

**All 27 assigned C desktop captures arrived and were inspected before handoff.** Each has segment 0 only; the removed banner eliminates the four additional baseline desktop scroll segments. The C sweep is still running and its completed provenance manifest is not yet available; its supplied source revision is `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`. **All 27 assigned C phone layouts remain unavailable and visually unverified at that revision.** This means every ID in the disposition table is missing `<ID>-390-0.png` in C, plus any further segments its eventual manifest records. Baseline phone coverage is complete; it is not silently relabelled as copy-cleaned phone acceptance.

No live browser interaction, arbitrary data entry, provider operation or money action was run by this reviewer. Proposed main/recovery checks above are the coordinator's implementation verification, not executed test claims. No dependency installation, build, typecheck, database, API/native server, Vite sweep or native build was started. ChatterBox registration/inbox tools were not available. No subdelegation, PR, merge or watch was performed.

The coordinator owns shared renderer fixes, updated final captures, integration and delivery. This branch contains only the assigned report; external node/image ledgers are supporting evidence, not product data.
