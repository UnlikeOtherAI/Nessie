# Finance layout review 10: transaction lists and calendar

All 42 assigned pages were reviewed at 1280 and 390 pixels. The main layout defects are filter actions halfway through the form, list paging without a page footer, and phone tables flattened into unrelated paragraphs. The existing financial amounts, links, selected-team boundary and sample outcomes should stay. This is a review for the coordinator's shared renderer work; this branch changes no product code or data.

## Ownership and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-698b86b3`.
- Branch: `t3/finance-calendar-layout-review`; base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Requested product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Final source examined: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read only with `git show` from `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`. No mutable integration files were used as final source. Both authored JSON variants, all assigned main-slot nodes, renderer, field adapter and presentation adapter were inspected selectively. The committed assignment index agrees with the 42-page brief.
- Normal Nessie examples below were read in this reviewer's base checkout. They are source comparisons, not claims that their live pages were exercised.
- `L` evidence: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<id>-<width>.png`, source `27f06782de29deee515d89f23780045abce49250`. All 84 images were visually inspected in 42 full-resolution, labelled desktop/phone pairs. The coordinator supplied the renderer/data parity check through `edfd196`; these older images do not establish final shell geometry.
- `B` evidence: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<id>-<width>-<segment>.png`. The completed `results.json` confirms source `edfd19611e5fc4f5a8ca204300c59ac8f636d802` and capture-harness revision `4ecd9d758e0b87b871e4961e3c43192e6f866401`. All 92 assigned images were visually inspected: 46 desktop and 46 phone, covering every segment for all 84 layouts. The manifest records each scroll offset. Some first desktop captures have a loading sidebar; shell readiness is not inferred from those frames.
- `A` evidence: the corresponding `layout\after` directory, coordinator-declared source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`. All 42 assigned desktop layouts and all 46 desktop segments were visually inspected after they arrived. The partial manifest does not yet carry source metadata; the final source attribution comes from the coordinator's brief. Phone availability and inspection are recorded below.
- Derived sheets, exact selected source extracts and analysis scripts live only in `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\10-transaction-lists-calendar`. No images are committed.

The removed mock banner, reset controls, All mock screens catalog and prototype state shortcuts in L/B images are excluded findings. Do not restore them. The Harbour image's embedded announcement is a separate remaining asset issue, L10-008.

## Canonical patterns and legitimate exceptions

| Decision | Actual normal Nessie source | Application here |
| --- | --- | --- |
| List shell and toolbar | `admin/src/pages/comms/CommsContactsPage.tsx:266` uses `ListToolbar`; `:327` uses `ScreenHeader`; `:371` owns `PageBody`; `:408` places `PageFooter` after the body, containing `PaginationFooter` at `:410`. `shared/ListToolbar.tsx:40` composes the shared Input. | Transactions should have one toolbar, one record collection and one footer if it actually pages. Its search hint should sit below the complete aligned control row. |
| Tabular records | `admin/src/components/shared/DataTable.tsx:164`; numeric alignment at `:338`, responsive labelled cells at `:346`, accessible row disclosure at `:355`. `features/comms/contacts/ContactsTable.tsx:160` declares columns and narrow folds, then uses DataTable at `:199`. | Keep the existing DataTable for real comparisons/selected-record tables. Right-align Amount explicitly. Use a responsive shared representation, not generated paragraph runs. A static comparison table need not acquire clickable rows. |
| Non-tabular records | `admin/src/components/shared/RowList.tsx:49` and `:211`; title/subtitle and trailing lane at `:270`. | A payee, date/account/category subtitle, amount and chevron is a RowList record. Retain the authored destination and disclosure. Do not put the list in another framed card. |
| Facts about one record | `admin/src/components/shared/KeyValueList.tsx:43`; actual consumers `features/apps/AppOverviewTab.tsx:77` and `features/audit/AuditEntryDetails.tsx:60`. | Account/date/amount/category/reference are five named facts, not five financial records. Use one KeyValueList for desktop and phone. |
| Paging | `shared/PageBody.tsx:51`; `shared/PaginationFooter.tsx:56` omits a single small page, and `:82` names Page X of Y. | Keep paging out of the content scroller. Do not add paging to the complete 1-, 3-, 5- or 8-record day/tag lists, two-row confirmation, or three-item history. |
| Controls and errors | `shared/FormField.tsx:61` associates the label/help/error; `shared/FormControls.tsx:55`, `:74`, `:90` inherit the accessible field context. `styles.css:8774` and `:8829` own input and primary-button styling. `shared/FormActions.tsx:29` owns end-of-form alignment. | Use those contracts rather than Finance-only input, select and button skins. Wire an authored rejection to FormField error metadata where one exists; do not invent financial validation or backend writes for this review. |
| Small tasks and confirms | `features/comms/crm-records/CreateCrmRecordDialog.tsx:59` hosts the existing form in shared Dialog; `shared/Dialog.tsx:154` uses the common overlay, `:227` separates scrolling body and fixed footer; `shared/ConfirmDialog.tsx:77` opens on Cancel. | Two refund choices fit a Dialog. A two-record apply confirmation fits a shared Dialog/ConfirmDialog body. Keep the real Help/assistant available through its existing owner. |
| Larger editors | `features/comms/crm-records/CrmRecordDetail.tsx:146` keeps the record page, `:157` its body and `:214` its detailed form; `CrmRecordFields.tsx:87` groups primary and additional fields. | The nine-input filter form and allocation/attachment editing are legitimate pages. A compact-looking first fold is not grounds to squeeze them into a tiny modal. |

`skills/ui-design/SKILL.md`, `docs/standards/design-system.md`, the source catalog, navigation overview, overlays, screen-header/deep-link guide, native screen-bar contract and Finance guide informed the review. The internal Unslop skill was fetched through GitHub and read. Existing generic timeline content is a legitimate ordered list. The seven-column calendar is a legitimate calendar grid, not a DataTable or RowList. Its cells must retain their current date/state actions. Native UI/builds are outside this browser-only review.

## Ranked findings

### L10-001 — P1: Filter actions precede three editable criteria

**Affected:** `transaction_filters`, both variants. Nodes `row_602` / `button_600` / `button_601` occur before `input_3312`, `input_3313`, `select_3314` in both authored JSON files. Visual evidence: B `transaction_filters-1280-0.png`, `-1280-1.png`, `-390-0.png`, `-390-1.png`; phone segment 1 shows Apply/Clear above Minimum amount, Maximum amount and Currency.

**Current / expected:** The apparent end of the form comes before its amount/currency controls; a person can apply without ever seeing them. The final action row should follow every criterion. This is actual visual evidence, not an inference from scroll height.

**Smallest fix:** In the shared presentation layer, place the existing action group after the last field. Group amount bounds and currency coherently, use shared FormField/controls and end with FormActions. Keep this substantial filter task on a page. Canonical placement: `shared/FormActions.tsx:29`; normal multi-field grouping: `CrmRecordFields.tsx:87`. `FinanceMockScreen.tsx:98` currently renders the supplied order unchanged.

**Verify:** Transactions → Filters; inspect and edit every criterion at both widths, reach the final actions, apply the authored filtered result; reopen and clear. Confirm focus order follows visible order and the final fields remain reachable above the phone keyboard. No backend dependency; no request to calculate arbitrary filter results.

### L10-002 — P1: Transactions' paging has no owning footer

**Affected:** `transactions` (`paragraph_2705`, the collection `section_2704`) and `transactions_page_2` (`button_2276`), both variants. Evidence: B `transactions-1280-1.png`, `transactions-390-1.png`, `transactions_page_2-1280-0.png`, `transactions_page_2-390-0.png`. Final source removes the prototype-only next-state doorway, correctly; this finding does not ask to put it back.

**Current / expected:** The list says “1–8 of 10” in the scrolling body. The second page has only a large Previous page button under two rows, without page position, range, page-size control or persistent footer. `FinanceMockScreen.tsx:92` through `:103` renders only PageBody. A genuine paged list uses PageFooter outside it, as `CommsContactsPage.tsx:407` through `:421` does.

**Smallest fix:** Resolve the existing bounded sample's paging coherently in the shared list adapter, then give any paged result the existing PaginationFooter in a sibling PageFooter. Do not invent more transactions or add a pager solely because a state is named page 2. The authored 8+2 split conflicts with the normal 10/25/50/100 sizes: this needs reconciliation with the coordinator's functional paging work, not a new shared-component mode. A complete ten-record view at a supported size needs no pager; if the two authored pages remain actual paging, their metadata and size choice must be truthful. Preserve both pages' records/destinations and the approved sample outcomes. Never recreate “Another list page” or another prototype switch.

**Verify:** From the ordinary Transactions entry point, reach all ten existing records and the older transfer/income records without a review shortcut. If paging remains, confirm Next/Previous, result range, Page X of Y and size choice remain visible as rows scroll; Back restores the correct list. Check both widths and single-page disappearance. Frontend-only; functional dataset/paging reconciliation is a coordinator dependency, not permission for an API.

### L10-003 — P2: Phone tables lose fact and record grouping

**Affected:** `calendar_transaction`, `filtered_transaction`, `tag_november_transaction`, `tag_studio_transaction`, `transaction` (`table_604`); `harbour_source` (`table_1985`); `transaction_bulk` (`table_3259`); `transaction_bulk_confirm` (`table_3260`); `eurotrain_conflict` (`table_3490`). The IDs are retained on mobile but their component becomes `stack`, with child paragraph runs. Evidence: every affected B phone segment 0; Harbour also segment 1. Desktop evidence is the corresponding B segment 0; Harbour's facts are in desktop segment 1.

**Current / expected:** Five transaction facts become ten equally styled paragraphs such as “Field: Account” / “Value: Main account · GBP.” The selected-record tables have no visible division between two records, and the conflict table repeats the field name as another paragraph. This wastes phone height and weakens label/value association. Desktop selected-record Amount columns are left-aligned because `MockNodes.tsx:86` drops column presentation metadata.

**Smallest fix:** Render the one-record facts through existing KeyValueList, retaining all values and reference IDs. For bulk and conflict comparisons, reuse DataTable with responsive labelled cells or clearly grouped RowList records as appropriate; right-align the explicit Amount column. Use desktop structured rows for both presentations rather than trying to infer table meaning from translated paragraph strings. KeyValueList's existing `<dl>` pairs and DataTable's `stackBelowSm` already own these semantics. Do not force the three-column conflict comparison into a one-record key/value list.

**Verify:** Open each of the nine named states at 1280/390; compare all values, currency signs and references; confirm the OfficeLab receipt/action area follows a compact fact block. Compare both selected records before applying and compare both versions before resolving Eurotrain. Screen-reader label/value relationships and keyboard order need the coordinator's rendered checks. No new backend or computation.

### L10-004 — P2: Transaction records bypass the shared row contract

**Affected nodes:** `calendar_invoice_payment/section_1011`; the five OfficeLab detail variants in L10-003 `/section_610`; `harbour_transaction` and `tag_november_harbour_transaction` `/section_1807`; `transactions/section_2661,2667,2673,2679,2685,2691,2697,2703`; `transactions_calendar_day/section_3673,3679,3685,3692,3698,3704`; `transactions_day/section_3330`; `transactions_filtered/section_3321`; `transactions_page_2/section_2717,2711`; `transactions_tag/section_3822,3828,3834,3840,3846`; `transactions_tag_november/section_3854,3860,3866,3872,3878,3884,3890,3896`; `transactions_tag_travel/section_3544,3550,3556`. Both variants.

**Evidence:** Corresponding B captures at both widths, including both segments of Transactions and November-tagged transactions. Payee/metadata/amount/disclosure are generally readable, but the title and subtitle have an oversized gap, long lists spend most of a screen on five rows, and the records have no shared list frame. This is a consistency/density defect, not a claim that every row currently clips.

**Cause / fix:** `MockNodes.tsx:61` implements a second clickable-row shell with a role-button div; `:73` unconditionally gives every stack a 16px gap, including authored 4px title/subtitle stacks. Route record groups through existing RowList/Row with title, subtitle, trailing amount and existing chevron/destination. Keep it one frame, not a table inside a card; use DataTable only where real column comparison benefits the desktop list. Canonical `RowList.tsx:49` and `:211` already handle native link/button semantics and tight title/subtitle spacing. Do not apply this conversion to `finance_calendar_days`.

**Verify:** Every named list/linked-record page, both widths; open a record with click, Enter and Space as appropriate, then authored Back. Exercise a long payee and the mixed-currency transfer's two amounts without hiding the amount or disclosure. Preserve selected-team/view-only restrictions, the ordinary Help/assistant and WebMCP's observed controls. No backend work.

### L10-005 — P2: Finance form controls and primary actions have a separate skin

**Affected:** form/search pages `calendar_refund`, `refund`, `office_split`, `transaction_bulk`, `transaction_filters`, `transactions`, `transactions_no_matches`; primary decision buttons also `eurotrain_conflict`, `transaction_bulk_confirm`, `transactions_empty`. Exact controls: `select_701,702`; `input_654,657/select_655,658`; `select_1936,1937`; `select_591,592,593,3314/input_594,595,596,3312,3313`; `input_559`; `input_2272`. Primary nodes `button_704,662,1939,600,3492,1943,2264,2274`.

**Evidence:** B segment 0 for each, plus filter segment 1 at both widths. Body primary actions are near-black, while the ordinary Transactions header action uses Nessie's blue accent. Native selects and handwritten field labels differ from the normal shared controls. The desktop refund form stretches two single-choice fields across approximately 1000px.

**Cause / fix:** `MockFields.tsx:10` through `:28` assembles bare fields and labels without FormField or `.admin-input`; `MockNodes.tsx:29` through `:38` defines a separate primary/button treatment. Adopt shared FormField, Input/Select/Textarea and `.admin-button` roles, with FormActions for commits. Use ListToolbar for the transaction search/filter row, keeping its hint below the aligned row. Preserve native date/file behavior and current local field callbacks. Render any existing authored error through FormField's invalid/described-by contract; no invented validation rules or speculative finance errors.

**Verify:** Type/select/date changes still reach the same local fields; focus rings, labels, current-value visibility and 44px phone targets remain usable. Apply/Clear and the existing save/confirmation paths retain their sample outcomes. Compare body and header primary accents in the same theme; confirm long labels and keyboard use. Shared-control refactoring can affect other Finance pages, so the coordinator owns its broader sweep.

### L10-006 — P2: Two small decisions should reuse a dialog

**Affected:** `refund` and `calendar_refund` (`select_701,702`, `button_704`); `transaction_bulk_confirm` (`paragraph_1942`, `table_3260`, `row_1945`, `button_1943,1944`). Evidence: corresponding B desktop/phone segment 0.

**Current / expected:** Link refund spends a whole full-width page on two choices and one commit. Apply transaction changes repeats a two-record summary on another route just to confirm. These tasks fit shared modal geometry while retaining the originating receipt/list context.

**Smallest fix:** One shared refund Dialog parameterized by origin, with shared fields and an explicit cancel/close path. Host the existing bulk summary in a shared Dialog or ConfirmDialog body; keep Apply/Cancel and the existing partial-conflict outcome. Use the common overlay/Back/focus owner and fixed action footer if the phone body scrolls. `CreateCrmRecordDialog.tsx:59`, `Dialog.tsx:154`, `:227` and `ConfirmDialog.tsx:77` are the canonical examples. Retain stable addresses through the navigation framework if these authored states still need direct entry; do not introduce a parallel route/overlay controller.

**Verify:** Open from the actual source, cancel with button/Escape/Back, restore focus to the trigger and retain input/selection. Reopen, submit and inspect the existing result; bulk partial success must still offer Review unchanged entry. At 390px and with a keyboard, all fields and the commit remain reachable. Keep `transaction_filters`, `office_split`, receipt/invoice editors and the broader bulk-edit task on a page: their full content or branching justifies it. No financial operation/API is added.

### L10-007 — P2: Dynamic sentences become disconnected blocks

**Affected:** `transaction_calendar/paragraph_3666`, `transactions_calendar_day/paragraph_3667`, `transactions_tag_travel/paragraph_3558`, `travel_train/paragraph_3504`, `travel_bus/paragraph_3506`, `travel_taxi/paragraph_3508`. Both variants. Evidence: corresponding B segment 0 at both widths; L pairs corroborate it.

**Current / expected:** The selected day appears as a bare “2” in its own paragraph, and the day results put “November 2026” on a third line. Travel metadata ends in “tag” and puts the value in another distant block. These are one sentence/value association, not independent sections. `MockNodes.tsx:73` ignores the authored 4px gap and paints a generic stack.

**Smallest fix:** Adapt these explicit bound-text nodes into one inline textual sentence using their existing structural binding/state, allowing ordinary wrapping. Do not infer meaning from arbitrary user text, regex a label or flatten all stacks. Keep the calendar grid and its date actions. Canonical fact pairing is `KeyValueList.tsx:43`; ordinary paragraphs need only preserve the complete sentence.

**Verify:** Select 1, 2, 3 and an empty calendar date, return to the calendar, and confirm the date is read as one complete value without breaking authored grouping. Follow travel tag → each of the three transactions → Back, preserving the selected tag and complete metadata. Source reveals the binding/state; these interactions were not run by this reviewer. Frontend-only.

### L10-008 — P2: Harbour's original image still announces the wireframe

**Affected:** `harbour_source`, `image_1983`, both variants. Evidence: B `harbour_source-1280-0.png`, `harbour_source-390-0.png` and `-390-1.png`; L pair. “FICTIONAL DOCUMENT · WIREFRAME” is inside the embedded image, above Harbour Cafe. The 28ae7f presentation-copy adapter cannot remove raster image text; `MockNodes.tsx:117` renders those bytes directly.

**Smallest fix:** Remove the announcement from the source image's generation and regenerate the retained receipt illustration through the coordinator's source-parity workflow. Preserve supplier, reference HC-018, dates, net/tax/total, legibility and useful receipt content. Do not crop off other evidence or add a replacement banner. This asset follow-up is already identified as coordinator-owned; it is not a request for this reviewer to edit generated data.

**Verify:** Inspect the exact Harbour image at desktop and phone, including the full original and return action; search its pixels visually for remaining announcement text. The facts must still read £20.50 + £4.10 = £24.60. No new computation, real document mutation or backend.

### L10-009 — P3: Receipt-related headers get a money icon

**Affected desktop / phone header nodes:** `harbour_source/icon_9152` / `icon_18301`; `harbour_history/icon_9176` / `icon_18331`; `eurotrain_conflict/icon_11380` / `icon_20307`; `eurotrain_latest/icon_12975` / `icon_21865`. Each authored header names a receipt icon. Evidence: the corresponding B segment 0 and L pairs show the money icon instead.

**Cause / fix:** `FinanceMockScreen.tsx:90` selects fileText only when the screen ID starts with `receipt`. Use the existing authored header icon through the shared registered Icon mapping, not a route-name prefix. Keep ScreenHeader, its Back and shared Help action as the sole header. Canonical normal usage is `CommsContactDetailPage.tsx:108`, with the record's own identity passed to ScreenHeader; the icon registry contract is documented in the design standard.

**Verify:** Follow Receipts → Harbour original/history and Eurotrain conflict/latest at both widths, confirming one correct header icon and unchanged Back/Help controls. No native build is warranted for this browser-renderer change.

## Per-page disposition

Each evidence cell names the segments actually viewed. `B0` means segment `0` in the B directory using that row's exact ID and the column's width; `B0,1` means both files. `L` means the corresponding legacy screenshot was also viewed. `A` uses the same exact filename/segment convention in the final directory. `A—` means final phone pixels were unavailable, not visually passed. Page facts and record collections below always retain authored financial content and actions.

| ID / current title | Desktop 1280 evidence | Phone 390 evidence | Final A evidence | Current verdict | Owning shared pattern | Create/edit decision | Disposition |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `calendar_invoice_payment` — Invoice payment · £450.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Clear linked invoice and account action; consolidate linked row | Section + RowList/Row | N/A; linked invoice editor stays a page | L10-004 |
| `calendar_main_refund` — Paper Depot refund · £24.60 | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: short refund facts and matching return fit both widths | PageBody + Section | N/A | Verified composition pass |
| `calendar_power_payment` — Studio Power · £100.00 payment | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: payment/reference/payable context and invoice action stay readable | PageBody + Section | N/A | Verified composition pass |
| `calendar_refund` — Link refund | L + B0 | L + B0 | 1280: A0; 390: A— | Two-choice form uses full-page width and a separate control skin | Dialog + FormField/Select + FormActions | Dialog; reuse refund task with calendar origin | L10-005, L10-006 |
| `calendar_rent_transaction` — Studio rent · £800.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: schedule origin and account return are clear | PageBody + Section | N/A | Verified composition pass |
| `calendar_transaction` — OfficeLab · £120.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Desktop facts readable; phone facts verbose; receipt row has its own shell | KeyValueList + RowList/Row | Page for transaction editor; small subordinate tasks decide by content | L10-003, L10-004 |
| `eur_cloud_transaction` — Euro cloud services · €29.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: original EUR value and missing-rate consequence are readable | PageBody + Section | N/A; existing exchange-rate page is a separate task | Verified composition pass |
| `eurotrain_conflict` — Eurotrain · ET-432 changed | L + B0 | L + B0 | 1280: A0; 390: A— | Comparison fits; phone loses grouping; primary skin and header icon drift | DataTable responsive comparison + Notice + shared actions | N/A create/edit; keep comparison page unless modal fits full comparison | L10-003, L10-005, L10-009 |
| `eurotrain_latest` — Eurotrain · latest version | L + B0 | L + B0 | 1280: A0; 390: A— | Compact retained-revision outcome is clear; wrong header mark | ScreenHeader + Pill + Section | N/A | L10-009 |
| `filtered_transaction` — OfficeLab · £120.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Same five-fact phone inflation and receipt-row fork | KeyValueList + RowList/Row | Page for transaction editor | L10-003, L10-004 |
| `harbour_history` — Harbour Cafe · history | L + B0 | L + B0 | 1280: A0; 390: A— | Two chronological facts fit; receipt header mark lost | ScreenHeader + simple ordered history | N/A; no pagination | L10-009 |
| `harbour_source` — Harbour Cafe · original | L + B0,1 | L + B0,1 | 1280: A0,1; 390: A— | Original readable through full scroll; embedded announcement, verbose phone facts and wrong icon | Image/attachment content + KeyValueList + ScreenHeader | N/A; retain dedicated original viewer | L10-003, L10-008, L10-009 |
| `harbour_transaction` — Harbour Cafe · £24.60 | L + B0 | L + B0 | 1280: A0; 390: A— | Short detail clear; linked receipt should use shared record shell | Section + RowList/Row | Page for category-allocation editor | L10-004 |
| `main_refund` — Paper Depot refund · £24.60 | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: short refund facts and matching return fit | PageBody + Section | N/A | Verified composition pass |
| `office_split` — Split OfficeLab transaction | L + B0 | L + B0 | 1280: A0; 390: A— | Useful two-line allocation hierarchy; handwritten fields and actions | Section + shared FormField/controls + FormActions | Keep page: allocations, remaining amount and attachment branch | L10-005 |
| `power_payment` — Studio Power · £100.00 payment | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: payment reference, linked payable and useful next action fit | PageBody + Section | N/A; conditional paid variant is source-only | Verified composition pass |
| `refund` — Link refund | L + B0 | L + B0 | 1280: A0; 390: A— | Same compact two-choice task as calendar refund | Dialog + FormField/Select + FormActions | Dialog, parameterized by origin | L10-005, L10-006 |
| `rent_transaction` — Studio rent · £800.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: schedule origin and account return remain clear | PageBody + Section | N/A | Verified composition pass |
| `tag_november_harbour_transaction` — Harbour Cafe · £24.60 | L + B0 | L + B0 | 1280: A0; 390: A— | Same readable short detail; shared linked-receipt row needed | Section + RowList/Row | Page for category-allocation editor | L10-004 |
| `tag_november_transaction` — OfficeLab · £120.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Same five facts and receipt; preserve November origin | KeyValueList + RowList/Row | Page for transaction editor | L10-003, L10-004 |
| `tag_studio_power_payment` — Studio Power · £100.00 payment | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: payment facts and payable action fit | PageBody + Section | N/A | Verified composition pass |
| `tag_studio_transaction` — OfficeLab · £120.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Same five facts and receipt; preserve Studio origin | KeyValueList + RowList/Row | Page for transaction editor | L10-003, L10-004 |
| `transaction` — OfficeLab · £120.00 | L + B0 | L + B0 | 1280: A0; 390: A— | Readable desktop; phone facts consume unnecessary height | KeyValueList + RowList/Row | Page for substantial editor; preserve current explicit commit outcomes | L10-003, L10-004 |
| `transaction_bulk` — Update selected transactions | L + B0 | L + B0 | 1280: A0; 390: A— | Selected records and two changes fit page; phone records need grouping | Responsive DataTable + shared fields + FormActions | Keep page: selection/change/review sequence | L10-003, L10-005 |
| `transaction_bulk_confirm` — Apply transaction changes? | L + B0 | L + B0 | 1280: A0; 390: A— | Two-record decision repeats page; phone record grouping weak | Dialog/ConfirmDialog + responsive DataTable | Dialog for confirmation, retain authored partial result | L10-003, L10-005, L10-006 |
| `transaction_bulk_done` — 1 transaction updated | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: partial-success warning and unchanged-entry recovery are useful | Notice + Section + shared actions | N/A; do not hide recovery as a transient toast | Verified composition pass |
| `transaction_calendar` — Transaction calendar | L + B0 | L + B0 | 1280: A0; 390: A— | Seven-column grid fits; selected-day sentence split into blocks | Existing calendar grid + inline bound text + shared TabBar | N/A; calendar is a legitimate grid | L10-007 |
| `transaction_filters` — Filter transactions | L + B0,1 | L + B0,1 | 1280: A0,1; 390: A— | Apply/Clear precede amount/currency; fields bypass shared system | PageBody + Sections + FormField/controls + final FormActions | Keep page: nine fields plus two checkboxes | L10-001, L10-005 |
| `transaction_history` — Transaction history | L + B0 | L + B0 | 1280: A0; 390: A— | Pass: three events have clear titles/times and import doorway | Existing ordered timeline + Section | N/A; three events need no pager | Verified composition pass |
| `transactions` — Transactions | L + B0,1 | L + B0,1 | 1280: A0,1; 390: A— | Records disclose clearly; row/toolbar forks and body range lack footer ownership | ListToolbar + DataTable or RowList + PageFooter when genuinely paged | New substantial transaction editor stays a page | L10-002, L10-004, L10-005 |
| `transactions_calendar_day` — Transactions by day | L + B0 | L + B0 | 1280: A0; 390: A— | Date split across three blocks; current-day records otherwise readable | Inline bound date + RowList/Row | N/A; no pager for these bounded day results | L10-004, L10-007 |
| `transactions_day` — 2 November · transactions | L + B0 | L + B0 | 1280: A0; 390: A— | One clear record and calendar return; use canonical row | Section + RowList/Row | N/A; no pager | L10-004 |
| `transactions_empty` — Transactions | L + B0 | L + B0 | 1280: A0; 390: A— | Useful first action and import recovery; primary skin differs | EmptyState + existing shared action roles | Substantial new transaction form stays a page | L10-005 |
| `transactions_filtered` — Transactions · £120.00 GBP | L + B0 | L + B0 | 1280: A0; 390: A— | One record and useful Change/Clear actions; shared row needed | ListToolbar/filter summary + RowList/Row | N/A; full filter form stays a page | L10-004 |
| `transactions_no_matches` — No matching transactions | L + B0 | L + B0 | 1280: A0; 390: A— | Search value and recovery visible; input/action skin differs | ListToolbar + EmptyState + shared Input/action roles | N/A | L10-005 |
| `transactions_page_2` — Transactions · next page | L + B0 | L + B0 | 1280: A0; 390: A— | Two readable records; bare body Previous lacks paging context | RowList/DataTable + PageFooter only after truthful paging reconciliation | N/A | L10-002, L10-004 |
| `transactions_tag` — Studio · tagged transactions | L + B0 | L + B0 | 1280: A0; 390: A— | Five complete matching rows; shared density/frame needed | RowList/Row; keep complete list, no pager | N/A | L10-004 |
| `transactions_tag_november` — November · tagged transactions | L + B0,1 | L + B0,1 | 1280: A0,1; 390: A— | Eight complete mixed-currency rows verified through bottom; shared row density needed | RowList/Row; keep currencies, no pager | N/A | L10-004 |
| `transactions_tag_travel` — Tagged travel transactions | L + B0 | L + B0 | 1280: A0; 390: A— | Three readable records; selected tag is detached from its label | Inline bound tag + RowList/Row | N/A; no pager | L10-004, L10-007 |
| `travel_bus` — Local transport · 18 Oct | L + B0 | L + B0 | 1280: A0; 390: A— | Expense metadata and tag split into separate blocks | Section + inline bound text | N/A | L10-007 |
| `travel_taxi` — Taxi · 22 Oct | L + B0 | L + B0 | 1280: A0; 390: A— | Same split metadata/tag association; value/account preserved | Section + inline bound text | N/A | L10-007 |
| `travel_train` — Train ticket · 5 Oct | L + B0 | L + B0 | 1280: A0; 390: A— | Same split metadata/tag association; value/account preserved | Section + inline bound text | N/A | L10-007 |


## No page-specific restructuring requested

Composition passes for `calendar_main_refund`, `calendar_power_payment`, `calendar_rent_transaction`, `eur_cloud_transaction`, `main_refund`, `power_payment`, `rent_transaction`, `tag_studio_power_payment`, `transaction_bulk_done` and `transaction_history`. Their metadata, useful status/recovery information and destinations fit both widths. The partial-success warning and Review unchanged entry remain useful. The three-event history needs no pager. Shared control styling may still change through the coordinator's renderer consolidation; this is not a pixel-perfect final-revision pass.

No arbitrary summaries, financial calculations, extra charts, row counts, nested panels or new API actions are requested. Keep the flat icon-bearing Finance menu, authored Back, shared global Help/assistant/WebMCP, superuser rollout, selected-team isolation and view-only scenarios. New Nessie chrome needs all seven translations; approved imported financial copy can remain English. No removed catalog or prototype-state shortcut belongs in the recovery path.

## Evidence limits and handoff

Reviewed on Windows Maxis. Coverage is 42 actual pages, 84 desktop/phone layouts, 222 source screenshots visually inspected (84 L + 92 B + 46 A desktop), with no missing B segment. Derived contact sheets are excluded from the screenshot count. In B, `harbour_source`, `transaction_filters`, `transactions` and `transactions_tag_november` each have segments 0 and 1 at both widths; every other assigned page has segment 0 at both widths. All of those files were viewed, including the lower record/action areas.

At the handoff evidence cutoff (2026-11-07T21:06:56.916Z), all assigned A desktop files were available and visually inspected: 42 pages, 46 images, with the same segment IDs as B desktop. They confirm that the banner, reset/catalog controls and prototype state shortcuts have gone, while the nine reported layout issues and Harbour image announcement remain where applicable. Final phone captures were still pending. Every exact ID in the matrix therefore lacks final `<id>-390-0.png` visual verification; further phone segments cannot yet be enumerated because those layouts have not been captured. All 42 phone rows are marked A—. This is a final-revision phone evidence gap, not a gap in B/legacy phone coverage. The 15-page focused copy-cleaned set contains no assigned page. Later coordinator layout fixes require their own follow-up captures.

Nine ranked findings are mapped to all affected page rows; ten pages need no page-specific restructuring. These findings are proposed work for the coordinator, not implemented fixes. Report-only checks: exact assignment-set/count audit, owned-file diff review and whitespace check. No product test pass is claimed. Delivery consists only of this report on the named reviewer branch; the final response records the pushed commit hash.

This reviewer did not start a server/browser sweep, install dependencies, compile, run API/DB/native work, perform live financial operations or click the flows. The assigned method was committed-source plus existing-image review. The main and recovery flows listed above are acceptance checks for the coordinator's implementation, not claimed interaction passes. Screenshot manifests' overflow flags supplement visual inspection; they do not prove behavior, permissions, keyboard focus or final shell readiness.

The Finance guide read at this checkout still describes a catalog/reset doorway; that documentation is superseded by the user's current cleanup instruction. The coordinator should reconcile it in the product change. This review intentionally edits only its exclusive report, so no shared guide, assignment index, product file or generated inventory was changed. ChatterBox tools were unavailable. There was no delegation, PR, merge or watch.
