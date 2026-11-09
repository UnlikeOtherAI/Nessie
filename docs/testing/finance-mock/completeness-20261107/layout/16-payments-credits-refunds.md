# Finance layout review 16: payments, credits and refunds

The 26 pages are readable at 1280 and 390 pixels. Their largest layout problem is that compact decisions and three-field tasks occupy whole pages. Use the existing dialog family for those operations, shared fields and actions throughout, and shared record/fact layouts for the pickers and reviews. Keep the credit-note detail and the five outcome pages as pages. No extra pagination is warranted by these bounded lists.

This is a layout review, not a functional acceptance report. No product source, generated inventory, API, provider operation or financial calculation was changed or exercised by this reviewer.

## Ownership and revisions

- Assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-21c25240`.
- Branch: `t3/finance-payments-layout-review`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Reviewed Finance renderer, authored desktop/mobile nodes, assignment inventory and copy-cleaned contract: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read through `git show` in the coordinator integration repository. Mutable integration files were not used as the final product source.
- Canonical normal-page sources were read from this checkout. References below are unchanged from the product baseline unless marked otherwise. `Dialog` and `ConfirmDialog` were also read explicitly at `28ae7f94…`; their cited lines use that revision.
- Visual evidence was produced by the coordinator's existing headless fixture on Windows Maxis. This reviewer opened the supplied PNGs with `view_image`; no browser/server, build, dependency installation, database or native work was started.
- Read `AGENTS.md`, the UI design skill, design-system standard/catalog, navigation overview, overlay/header/native-shell contracts and the Finance guide. Unslop was fetched from `UnlikeOtherAI/nessie-skills` and applied to this report. The explicit no-subdelegation instruction overrides the UI skill's separate reviewer step.

## Evidence key and limits

`B` = `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`, source `edfd19611e5fc4f5a8ca204300c59ac8f636d802` as recorded in the completed `results.json` (`revision` identifying the capture harness: `4ecd9d758e0b87b871e4961e3c43192e6f866401`). Each page's desktop image is `B\<id>-1280-0.png`, and its phone image is `B\<id>-390-0.png`. All 52 were individually opened. Every assigned layout has exactly one recorded segment, `0`, with body height and total content height both 847 pixels and `overflow: false`; the viewport images are 1280×900 and 390×900. There is no unexamined below-fold base segment for this group.

`P` = `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`, source `27f06782de29deee515d89f23780045abce49250`. Every phone image `P\<id>-390.png` was visually inspected in one of seven legible, labelled, native-size contact sheets, with individual inspection of the three dense review summaries and `paid_invoice_credited`.

`R` = `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\16-payments-credits-refunds`. Contact sheets are `R\prior-390-01.png` through `prior-390-07.png`, in assignment order, four pages per sheet except the last two-page sheet. They preserve the full source-image width and height. `authored-nodes.txt` records selectively parsed node IDs, props, conditions and actions for all 52 authored layouts; it omits image bytes and template Help panes. `available-evidence.json` records the capture inventory at the analysis checkpoint.

The prior images contain the removed mock banners/catalog/reset links. Those controls are ignored as the coordinator's completed copy cleanup; this report never recommends restoring them. The coordinator states Finance renderer/data/sidebar/English copy were unchanged between the prior image revision and `edfd…`; the surrounding shell may differ. These older images therefore support the observed Finance layout, not a pixel-perfect final-shell claim. The before captures show a fixture sidebar skeleton, not the actual Finance menu; menu appearance and live SSO are outside these images.

Final capture availability, counts and remaining gaps are recorded at the end. Source inspection of conditional states is distinguished from actually viewing those states.

## Canonical examples and legitimate exceptions

| Pattern | Current source evidence | Application to this tranche |
| --- | --- | --- |
| Page, list toolbar, fixed paging | `admin/src/pages/comms/CommsContactsPage.tsx:256` composes `ListToolbar`; `:327` owns the shared header; `:371` opens `PageBody`; `:407` closes it before `PageFooter` at `:408`, with `PaginationFooter` at `:410`. | Reuse this composition for a true full-page list. Do not put paging among body nodes. |
| Body, footer and unframed section | `admin/src/components/shared/PageBody.tsx:31`, `:54`, `:95` respectively own the scroll region, non-scrolling closing row and section. | Finance already uses `PageBody`. Preserve the single gutter and scroller. Empty space alone is not a reason to add cards or sections. |
| Shared tables and disclosure | `admin/src/components/shared/DataTable.tsx:98` / `:104` expose row opening and its disclosure label; `:130` exposes `stackBelowSm`; `:352` renders the standard trailing Open control. `features/comms/contacts/ContactsTable.tsx:199` is a real canonical table consumer. | A row opening a record needs a clear disclosure. A comparison table can legitimately have no opening action. Do not manufacture chevrons for read-only facts. |
| Small record lists | `admin/src/components/shared/RowList.tsx:49`, `:211`, `:266`, `:338` own list frame, row, title/subtitle/trailing lanes and native link/button semantics. | Suitable for the existing one-record receipt/payment/refund selectors. Preserve their authored chevrons and destinations. Do not turn one candidate into a large table only to match another page. |
| Named facts | `admin/src/components/shared/KeyValueList.tsx:43`, `:48`, `:66` render semantic `dl` pairs with responsive grid or row layout. | A payment's transaction, unallocated amount and invoice balance are facts about one decision. They do not need generic Item/Value headings. |
| Shared fields and accessible errors | `admin/src/components/shared/FormField.tsx:61`, `:73`, `:84`, `:89`; `FormControls.tsx:55`, `:74`, `:90` supply label/help/error association, invalid state and styled native inputs/selects/textareas. | Replace custom Finance field markup. Preserve current values, date semantics, selected account and local state keys. Do not introduce unrequested financial validation. |
| Action geometry and order | `admin/src/components/shared/FormActions.tsx:29`; the design-system standard's One control system at `docs/standards/design-system.md:669`. | `.admin-button` primary/secondary variants, canonical select chevron/focus styles, primary at the end of a form action group. Page-navigation links are not full-width form-submit bars. |
| Compact creation and confirmation | `features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses `Dialog size="lg"` and closes before opening the created record at `:81`; `shared/Dialog.tsx:138`, `:154`, `:178`, `:226` at `28ae7f94…` supply overlay ownership, accessible shell and optional fixed footer; `ConfirmDialog.tsx:54`, `:68`, `:94` supply cancel focus and semantic action styling. | Use a dialog only where the complete decision fits. Use `Dialog` for forms or several choices; `ConfirmDialog` for a single confirm/cancel decision. Keep buttons reachable when the phone body scrolls. |
| Large editors remain pages | `features/comms/crm-records/CrmRecordDetail.tsx:147`, `:157`, `:187`, `:217` compose header, page body, sections and record form; `pages/project/ProjectSettingsPage.tsx:63`, `:87`, `:112` compose multi-section settings. `features/agents/page/AgentSettingsTab.tsx:120` has several editable groups. | Invoice/receipt editors with lines, evidence and multiple decisions remain pages. This tranche's three-field payment/correction forms are much smaller. Existing record editors having tabs or autosave does not require adding either to a payment decision. |
| Paging only when useful | `shared/PaginationFooter.tsx:53`–`:57` omit the default one-page strip; `docs/standards/design-system.md:784` specifies footer placement and `:797` specifies no one-page strip. | All candidate lists and review tables here contain one to three records. Their lack of a pager is correct. No search/filter toolbar is needed for one candidate. |
| Header, icon, Help and native bridge | `FinanceMockScreen.tsx:88` already uses `ScreenHeader`; `FinanceHelpLayout.tsx:9` uses shared `HelpRailLayout`; `docs/navigation/overlays.md:7` and `docs/navigation/native-shell.md:48` describe overlay/Finance bridge ownership. | Keep exactly one header and shared Help/global assistant/WebMCP. Modal conversion must use the existing overlay controller and preserve authored Back and native section projection. |

## Ranked findings

### L16-001 · P2 · Compact payment decisions occupy full pages

**Affected pages:** the 20 entries marked Dialog or ConfirmDialog in the disposition table. Exact decision/control nodes are listed there, shared by the desktop/mobile authored variants. `FinanceMockScreen.tsx:87`–`:102` treats every screen as an identical header/body route and has no compact-operation presentation. This is the root cause, not 20 unrelated page designs.

**Visual evidence:** `B\paid_invoice_credit-1280-0.png` and `B\paid_refund_new-1280-0.png` show one paragraph and one 1008-pixel-wide action above a mostly empty page. `B\payment_overage-1280-0.png` has one editable amount. `P\customer_refund-390.png` and `P\expense_correction-390.png` show the complete three-field tasks fit a short form. All affected pages were inspected individually or on labelled phone sheets, not inferred from those examples.

**Expected/current:** normal Nessie creates a compact record in `CreateCrmRecordDialog.tsx:60` and confirms a bounded change with `ConfirmDialog.tsx:54`. Finance instead navigates away from the invoice/entry for every tiny decision. For these operations, a shared dialog can preserve context without suppressing the financial consequences or recovery choices.

**Smallest frontend fix:** give these exact authored screen IDs a compact-operation presentation in the shared renderer; use one `Dialog` with a form/selection/review state, or `ConfirmDialog` where only confirm/cancel fit. Preserve all node IDs, state conditions, authored transitions and direct route reachability. Do not stack ordinary modals when moving from form to review; move the owning dialog's content. Return/cancel through the existing navigation/overlay framework to the same invoice/entry and retained field state. Keep the credited/result/detail pages as pages. No arbitrary max-width on normal `PageBody`, and no complex invoice/receipt editor in this dialog.

**Verify:** invoice → payment choice → existing transaction → review → linked outcome; new-payment → review → outcome; paid invoice → full credit → refund choice → existing/new refund → outcome; locked expense → correction → review → outcome. At 1280/390, test Cancel/close, Escape, Back, focus return, overflowing phone body/footer and opening Help from the dialog. Revisit already-recorded states and the overage variant; they must keep their authored safe doorway rather than redisplaying a commit action.

**Scope:** frontend presentation only. The actual financial outcome logic remains the functional auditors' ownership; no backend, provider or posting work is requested.

### L16-002 · P2 · Six compact forms bypass the shared field contract

**Affected nodes in both authored variants:** `customer_refund` `input_2426`, `input_2427`, `select_2428`; `expense_correction` `input_3227`–`input_3229`; `payment_create` `input_1890`, `input_1891`, `select_1892`; `payment_new_013` `input_2770`, `input_2771`, `select_2772`; `payment_new_015` `input_1765`, `input_1766`, `select_1767`; `payment_overage` `input_3278`.

**Visual evidence:** `B\payment_new_013-1280-0.png`, `B\payment_create-1280-0.png`, and `P\customer_refund-390.png`. All six have large custom rounded fields; selects use the browser arrow rather than the shared control treatment. The fields are legible and labels are associated in the current source; this is not a claim that their labels are absent.

**Expected/current:** `MockFields.tsx:11` defines another border/background/padding class; `:15`–`:27` renders native fields and unattached helper paragraphs. It never uses `FormField` or its described/error context. Canonical sources are `FormField.tsx:61` and `FormControls.tsx:55`/`:74`.

**Smallest frontend fix:** use `FormField` with a pinned existing field ID and the shared `Input`/`Select`/`Textarea` underneath. Keep type, label, local value and callback; carry existing help into the shared association. Amounts can keep their authored text values; do not add new financial computations. If an authored field error is presented, wire it to that field with the shared error contract. The current `payment_invalid` warning is a decision-level warning and should remain such unless shown beside its offending allocation control.

**Verify:** edit each of the 16 fields, tab through them, select the account, use the date picker, move to review and Back, and confirm values/labels are retained. Inspect focus, described-by links and any authored error state. Check phone keyboard and reachable commit/cancel actions. No invalid-input behavior was interaction-tested by this reviewer.

**Scope:** frontend only; no invented validation rules or live account lookup.

### L16-003 · P2 · Body actions use a second button system and inconsistent action grouping

**Affected pages:** all 26. Exact committing nodes are in the disposition table; result/detail actions include `button_523`, `button_524`, `button_2432`, `button_3236`, `button_3988`, `button_3989`, `button_3308`, `button_3285`. Context controls also pass through this path.

**Visual evidence:** `B\customer_refund-1280-0.png` stretches submit and alternative navigation across the whole page; `B\paid_invoice_credited-1280-0.png` does the same for history/return navigation. `B\payment_create-1280-0.png` and `P\payment_review_013-390.png` put the primary first in a left-aligned group, while other forms stack each action as an independent bar. Phone touch sizes are adequate in the supplied images; do not reduce them.

**Expected/current:** `MockNodes.tsx:29`–`:38` builds buttons from custom colors and border classes; primary fill is the text token, rather than the canonical accent role. Link/ghost variants also fall into the same bordered branch. `:73` uses grid stretching for standalone buttons, producing the wide bars. The canonical owner is `.admin-button` in the shared stylesheet, with `FormActions.tsx:29` for form commits and `ConfirmDialog.tsx:94` for confirmations.

**Smallest frontend fix:** map authored variants to the shared button classes. Put related form actions in `FormActions` with the committing action at the end and the authored return/alternative beside it; use wrapping/stacking where a long phone label needs it. Give standalone record-navigation actions their natural size. Retain all existing financial controls and destinations. Do not add an extra create action or another header, and do not turn every navigation action into Cancel.

**Verify:** compare body and header controls in the same theme at 1280/390; inspect primary/secondary/link, hover/focus and touch geometry. Use the preserved existing/new-payment alternatives and history/return actions. Check a dark palette as a follow-up: the custom text-token fill is a source-level theme risk, not a visually proven contrast failure in this light-theme evidence.

**Scope:** shared frontend styling/grouping only. Newly introduced Nessie close/cancel labels must use the seven-locale shared catalogues; imported financial wording may remain approved English.

### L16-004 · P2 · Phone review facts lose the desktop hierarchy

**Affected exact nodes:** `payment_link_confirm` desktop `table_1884`, mobile paragraphs `paragraph_17954`–`paragraph_17961`; `payment_overage_review` desktop `table_3281`, mobile `paragraph_21110`–`paragraph_21117`; `expense_correction_review` desktop `table_3232`, mobile `paragraph_20876`–`paragraph_20882`.

**Visual evidence:** individually opened `P\payment_link_confirm-390.png`, `P\payment_overage_review-390.png`, `P\expense_correction_review-390.png`; matching desktop `B\<id>-1280-0.png`. Mobile shows runs of equally styled “Item: … / Value: …” and “Fact: … / GBP: …” paragraphs. They wrap safely, but repeat schema labels and separate each decision label from its amount. The correction comparison also relies on spacing alone to distinguish the two records.

**Expected/current:** `MockNodes.tsx:81`–`:88` correctly uses `DataTable` for desktop tables, but the authored mobile nodes are independent stacks of prose. Two of these tables are really named facts about one allocation, which `KeyValueList.tsx:43` already owns. The expense review is legitimately a comparison of two records and should remain a table/record comparison, using `DataTable.stackBelowSm` (`DataTable.tsx:130`) or the same shared record rows on phone.

**Smallest frontend fix:** present the allocation fact/value pairs with `KeyValueList` using the existing row keys and full GBP values. Present original/correction as two clearly titled shared records, keeping movement/date/category together. Derive the desktop and phone semantic view from the same authored facts rather than parsing English sentences for intent. A narrow grid of labelled pairs avoids long label/value collisions. Do not add nested frames or paging.

**Verify:** compare original £120, correction £5 and net £115; existing £750 bank reference and remaining balance; true £800 receipt, £750 applied and £50 remainder. Inspect full references and amounts with 390-pixel wrapping. Use confirm, return, and overage recovery; no arbitrary recalculation is required.

**Scope:** frontend fact presentation. Authored amounts and financial outcomes are preserved.

### L16-005 · P2 · Receipt and transaction records use bespoke interactive sections

**Affected exact nodes:** `credit_note` `section_522` (`stack_519`, `text_517`, `text_518`, `text_520`, `icon_521`); `paid_refund_pick` `section_3301` (`stack_3298`, `text_3296`, `text_3297`, `text_3299`, `icon_3300`); `payment_pick` `section_1881` inside `section_1882` (`text_1876`, `text_1877`, `text_1879`, `icon_1880`); `payment_pick_013` `section_3273` (`text_3268`, `text_3269`, `text_3271`, `icon_3272`). IDs match across desktop/mobile.

**Visual evidence:** matching `B\credit_note-1280-0.png`, `B\paid_refund_pick-1280-0.png`, `B\payment_pick-1280-0.png`, `B\payment_pick_013-1280-0.png`, and their four `P\<id>-390.png` images. Names, amounts and authored chevrons are present. The gap between primary name and metadata is larger than a normal compact record row; hover/focus semantics are separately implemented.

**Expected/current:** `MockNodes.tsx:60`–`:66` creates a `div role="button"` with its own keyboard handling and border. `RowList.tsx:49` / `RowList.tsx:211` already own the name/subtitle/trailing shape and native link/button behavior. This is an actual interaction/layout duplication, not merely reuse of CSS classes.

**Smallest frontend fix:** render these record-shaped sections through `RowList`/`Row`, placing name and metadata in the shared lanes and amount plus existing chevron in trailing content. Keep the original receipt destination and exact allocation/refund selection. Do not add disclosure to non-interactive financial facts or add a toolbar/pager for a one-record selector.

**Verify:** click the row and activate it with Enter/Space as appropriate to the resulting native control; inspect one keyboard focus stop and visible focus. Long reference text must wrap without moving the amount/chevron off-screen. Return from review and choose the same candidate; select a new-payment alternative and return without losing context.

**Scope:** frontend record rendering only; no candidate retrieval or entitlement change.

### L16-006 · P3 · Credit note receives the generic money icon

**Affected exact screen/nodes:** `credit_note`, authored desktop `icon_6026`, mobile `icon_15275`, both naming `receipt`.

**Visual evidence:** `B\credit_note-1280-0.png`, `P\credit_note-390.png` show the same circled currency mark as payment pages.

**Expected/current:** `FinanceMockScreen.tsx:90` chooses the file icon only for IDs starting with `receipt`; `credit_note` consequently gets `credits`. The authored mark and the body's original-receipt doorway identify this as a document. Shared `Icon` already has `fileText` (`primitives/icons/registry.ts:217`).

**Smallest frontend fix:** make the shared screen presentation use the existing document mark for `credit_note`, preserving the shared header rather than adding a body icon. A semantic presentation mapping is preferable to another special substring rule. The existing money icon on actual payment/refund operations is acceptable; this review does not request new icon artwork.

**Verify:** open credit note from Receipts, inspect header icon at 1280/390, use Back and the original-receipt doorway, then open Help. Header icon/help/action geometry must remain shared.

**Scope:** frontend only.

## Every-page disposition

Evidence shorthand in every row expands to the exact paths above. `D B0` means the individual `B\<id>-1280-0.png` was viewed; every phone cell also includes an individual view of `B\<id>-390-0.png`. `M P` additionally identifies the complete older `P\<id>-390.png` viewed on the numbered sheet. Thus every row has full-scroll base evidence at both widths, plus the prior phone comparison. `A` is the still-pending copy-cleaned full-scroll evidence set, never implied by a prior image.

All rows inherit L16-003. Page/Not applicable means there is no create/edit operation on that surface; it is not a request to create a replacement form. Dialog choices below preserve their authored flow, records and consequences. No comparison or picker below needs a pager.

| ID / title | Desktop / phone evidence viewed | Current layout verdict | Owning pattern; create/edit decision | Exact principal nodes / findings |
| --- | --- | --- | --- | --- |
| `credit_note` / OfficeLab · credit note | D B0; M B0 + P sheet 01 | Readable document summary; receipt disclosure present. Keep page. | `ScreenHeader` + `PageBody`; shared record row; create/edit N/A. | `section_522`, `button_523`, `button_524`, `icon_6026` / `icon_15275`; L16-003, L16-005, L16-006. |
| `customer_refund` / Record refund · INV-014 | D B0; M B0 + P sheet 01 | Three fields plus existing-refund alternative; clear current purpose, excessive page surface. | `Dialog` + `FormField`/controls + `FormActions`; create in dialog. | `input_2426`, `input_2427`, `select_2428`, `button_2430`, `button_3309`; L16-001/002/003. |
| `customer_refund_done` / INV-014 · refund recorded | D B0; M B0 + P sheet 01 | Summary and history doorway fit; no structural change. | Existing outcome page; create/edit N/A. | `paragraph_2431`, `button_2432`; L16-003 only. |
| `customer_refund_existing` / Link existing Oak refund | D B0; M B0 + P sheet 01 | One transaction description and one commit; compact confirmation. | `ConfirmDialog`; link decision in dialog. | `paragraph_3310`, `button_3311`; recorded-state `paragraph_4030`/`button_4031`; L16-001/003. |
| `expense_correction` / Correct OfficeLab expense | D B0; M B0 + P sheet 02 | Three-field correction fits; original entry and dated consequence must stay visible. | `Dialog` with original summary and shared fields; edit in dialog. | `input_3227`–`input_3229`, `paragraph_3230`, `button_3231`; L16-001/002/003. |
| `expense_correction_done` / OfficeLab correction recorded | D B0; M B0 + P sheet 02 | Clear original/correction/net result and original-entry doorway; keep page. | Existing outcome page; create/edit N/A. | `paragraph_3235`, `button_3236`; L16-003 only. |
| `expense_correction_review` / Review OfficeLab correction | D B0; M B0 + P sheet 02 + individual | Desktop comparison is valid; phone records lack strong grouping. | Same correction `Dialog` review; shared comparison table/stacked records; confirm in dialog. | `table_3232`, mobile `paragraph_20876`–`paragraph_20882`, `button_3234`; L16-001/003/004. |
| `paid_invoice_credit` / Credit paid INV-014 | D B0; M B0 + P sheet 02 | One full-credit consequence and commit; keep true receipt/overage variants. | `ConfirmDialog`; credit decision in dialog. | `paragraph_3291`, `paragraph_3577`, `button_3292`; L16-001/003. |
| `paid_invoice_credited` / INV-014 · credit recorded | D B0; M B0 + P sheet 03 + individual | Credited status and history/return readable. Default screenshot lacks branch-specific refund action because it is a fresh-route state; no layout conclusion about its reachability. | Existing credited invoice/result page; create/edit N/A. | `badge_3979`, `paragraph_3980`–`paragraph_3987`, `button_3984`/`button_3985`, `button_3988`/`button_3989`; L16-003 only. |
| `paid_refund_done` / INV-014 · refund recorded | D B0; M B0 + P sheet 03 | Short, useful result with history doorway; keep page. | Existing outcome page; create/edit N/A. | `paragraph_3307`, `button_3308`; L16-003 only. |
| `paid_refund_link` / Review existing refund | D B0; M B0 + P sheet 03 | Single bounded allocation description and commit. | `ConfirmDialog`; link decision in dialog. | `paragraph_3303`, `paragraph_3815`, `button_3304`; recorded-state `paragraph_4022`/`button_4023`; L16-001/003. |
| `paid_refund_new` / Review new refund | D B0; M B0 + P sheet 03 | Single bounded new-record consequence and commit; no large editor here. | `ConfirmDialog`; create confirmation in dialog. | `paragraph_3305`, `paragraph_3814`, `button_3306`; recorded-state `paragraph_4018`/`button_4019`; L16-001/003. |
| `paid_refund_pick` / Refund paid INV-014 | D B0; M B0 + P sheet 04 | One refund candidate with disclosure and a new-refund alternative. | Bounded `Dialog` + `RowList`; selection, then link/create confirmation. | `paragraph_3295`, `section_3301`, `button_3302`; recorded-state `paragraph_4014`/`button_4015`; L16-001/003/005. |
| `payment_create` / Record incoming payment | D B0; M B0 + P sheet 04 | Three fields and existing-payment alternative fit a compact form. | `Dialog` + shared fields/actions; create in dialog. | `input_1890`, `input_1891`, `select_1892`, `button_1894`, `button_1895`; L16-001/002/003. |
| `payment_invalid` / Check payment amount | D B0; M B0 + P sheet 04 | Authored warning severity and two recovery choices are clear. Keep both choices. | Recovery state in payment `Dialog` using existing `Notice`; no new form. | `alert_3286`, `button_3287`, `button_3288`; L16-001/003. |
| `payment_link_013` / Link existing £300.00? | D B0; M B0 + P sheet 04 | Paragraph + commit is a confirmation, not a large editor. | `ConfirmDialog`; link decision in dialog. | `paragraph_3275`, `button_3276`; L16-001/003. |
| `payment_link_confirm` / Allocate £750.00 to INV-014? | D B0; M B0 + P sheet 05 + individual | Desktop facts are legible; phone repeats Item/Value labels. | `Dialog`/confirmation review + `KeyValueList`; link confirmation. | `table_1884`, mobile `paragraph_17954`–`paragraph_17961`, `button_1886`, `button_1887`; L16-001/003/004. |
| `payment_new` / Record invoice payment | D B0; M B0 + P sheet 05 | One existing/new choice and explanation; useful hierarchy, too little for full page. | Choice state in shared `Dialog`; create/link selection. | `paragraph_1870`, `button_1871`, `button_1872`, `paragraph_1874`; L16-001/003. |
| `payment_new_013` / Record payment · INV-013 | D B0; M B0 + P sheet 05 | Three-field form plus candidate inspection and review; keep all decisions. | `Dialog` + shared fields/actions; create in dialog. | `input_2770`, `input_2771`, `select_2772`, `button_2926`, `button_2774`; L16-001/002/003. |
| `payment_new_015` / Record payment · INV-015 | D B0; M B0 + P sheet 05 | Three-field form fits; no extra financial fields needed. | `Dialog` + shared fields/actions; create in dialog. | `input_1765`, `input_1766`, `select_1767`, `button_1769`; L16-001/002/003. |
| `payment_overage` / Allocate an £800.00 receipt | D B0; M B0 + P sheet 06 | One field, true-bank-amount explanation and review; compact. | Payment `Dialog` allocation state + shared field; edit allocation in dialog. | `paragraph_3277`, `input_3278`, `paragraph_3279`, `button_3280`; L16-001/002/003. |
| `payment_overage_done` / INV-014 paid · £50.00 unallocated | D B0; M B0 + P sheet 06 | Useful residual-credit outcome and return link; keep page. | Existing outcome page; create/edit N/A. | `paragraph_3284`, `button_3285`; L16-003 only. |
| `payment_overage_review` / Review £800.00 allocation | D B0; M B0 + P sheet 06 + individual | Correct desktop facts, repetitive phone schema labels. | Payment `Dialog` review + `KeyValueList`; allocation confirmation. | `table_3281`, mobile `paragraph_21110`–`paragraph_21117`, `button_3283`; L16-001/003/004. |
| `payment_pick` / Choose incoming transaction | D B0; M B0 + P sheet 06 | One candidate, full reference and chevron; no pager required. | Bounded payment `Dialog` + `RowList`; selection state. | `section_1881`, `text_1877`, `text_1879`, `icon_1880`; L16-001/003/005. |
| `payment_pick_013` / Existing payment · INV-013 | D B0; M B0 + P sheet 07 | One candidate plus new-payment alternative; no pager/filter needed. | Bounded payment `Dialog` + `RowList`; selection state. | `section_3273`, `button_3274`; L16-001/003/005. |
| `payment_review_013` / Review new payment · INV-013 | D B0; M B0 + P sheet 07 | Consequence, duplicate warning and return action fit a confirmation state. | Existing payment `Dialog` review; create confirmation, retain warning. | `paragraph_2927`, `alert_2928`, `button_2929`, `button_2930`; L16-001/003. |

## No-change decisions and boundaries

No page is an unconditional shared-control pass because L16-003 applies throughout. These six pages need no page-structure conversion: `credit_note`, `customer_refund_done`, `expense_correction_done`, `paid_invoice_credited`, `paid_refund_done`, `payment_overage_done`. Their current page ownership is legitimate; migrate only identified shared controls/record row/icon where listed. Do not fill their whitespace with statistics, redundant cards or another summary.

Verified layout passes in the viewed images: no clipped amount/reference, horizontal page overflow or nested card stack was observed in this tranche; labels and fields are vertically aligned; authored row disclosure is visible; the desktop header has one Back/icon/title/Help system, with status beneath it. Desktop comparison tables are legitimate non-interactive tables. Their lack of chevrons is correct. Phone warning/recovery choices remain visible and readable. Screenshot visibility does not prove keyboard behavior or financial correctness.

No added pagination, arbitrary filters, menus, financial inputs, calculations, provider operations or backend work is requested. Preserve the actual-vs-allocated receipt distinction, already-recorded guards, team/view-only boundaries, superuser rollout, shared assistant/WebMCP and authored Back. In particular, repeated-action and overage branches were read in source but not separately clicked or captured by this reviewer. Reuse existing shared labels in all seven locales for any new Nessie controls.

The source-parity inventory must remain intact: presentation adapters should own these fixes. Coordinate any need to change the authored inventory with the coordinator rather than dropping nodes. The assignment's excluded review-index routes remain excluded; none were used as product navigation.

## Final evidence checkpoint

At the 2026-11-07 21:01 UTC checkpoint, the base sweep was complete. Every assigned page at both widths had only segment `0`, and all 52 base PNGs had been individually inspected. The newer base phone captures confirmed the prior phone findings without adding a new layout issue.

Counts: **26 exact pages, 52 distinct desktop/phone layouts, 78 distinct source captures visually reviewed**: 52 base PNGs plus all 26 prior phone PNGs represented in seven labelled sheets. Four of those prior phone PNGs were additionally opened individually for dense details. That is 63 distinct displayed image artifacts (52 base files, seven sheets, four prior files); repeat views do not increase the 78-source-capture count. Generated prior desktop sheets were not reviewed and are not counted.

Copy-cleaned `after` screenshots were still unavailable for every assigned page/width at this checkpoint. Specifically, neither `A\<id>-1280-0.png` nor `A\<id>-390-0.png` had been visually verified for: `credit_note`, `customer_refund`, `customer_refund_done`, `customer_refund_existing`, `expense_correction`, `expense_correction_done`, `expense_correction_review`, `paid_invoice_credit`, `paid_invoice_credited`, `paid_refund_done`, `paid_refund_link`, `paid_refund_new`, `paid_refund_pick`, `payment_create`, `payment_invalid`, `payment_link_013`, `payment_link_confirm`, `payment_new`, `payment_new_013`, `payment_new_015`, `payment_overage`, `payment_overage_done`, `payment_overage_review`, `payment_pick`, `payment_pick_013`, `payment_review_013`. Here `A` expands to `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`. Their final segment counts were not yet available, so any additional final segments are also unverified. None of the 15 focused presentation-copy captures covered a page in this group.

This is a final-image gap of 52 page-widths, not a missing base-layout review. Current copy-cleaned source was reviewed at `28ae7f94…`; it is not substituted for viewing those final images. Conditional overage, already-recorded, partial/full credit and refund-completed branches were examined in authored source, not separately interaction-tested. No live/native/SSO flow, dark theme or final coordinator implementation was exercised by this reviewer. Main/recovery journeys above are the focused checks to run after the coordinator applies the fixes.

Report-only checks: assignment coverage and evidence inventory were reconciled, and `git diff --check` passed. No product tests/builds were run because no product change was made and this assignment forbids heavy verification work. The coordinator retains implementation and PR ownership.
