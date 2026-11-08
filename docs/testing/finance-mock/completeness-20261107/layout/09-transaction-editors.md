# Finance layout review 09 — transaction editors

The 12 assigned pages retain their authored financial choices, but the renderer needs shared form controls, compact dialogs for five bounded tasks, a destructive confirmation, and clearer transaction summaries. Keep the larger transaction and transfer editors as pages. Do not add pagination to these tiny lists.

## Ownership and evidence

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-bac1d3e3`.
- Branch: `t3/review-transaction-editors` (initial T3 branch name `t3/bac1d3e3`); starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product baseline supplied for this review: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Copy-cleaned product source reviewed with `git show`: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`. Both authored JSON variants, renderer, presentation adapter and the committed assignment inventory were read. No mutable coordinator product files were used as final source.
- Initial visual evidence: `27f06782de29deee515d89f23780045abce49250`. The coordinator supplied renderer/data/sidebar/en-GB parity with `edfd`; this does not establish identical shared-shell pixels.
- New full-scroll **Before** evidence is supplied as `edfd`; capture metadata and availability are recorded below. No browser, server, build, install, API or financial operation was run by this reviewer.
- Writes are limited to this report. No product, generated data, screenshots, shared documentation or other reviewer files were changed. No subdelegation, PR, merge or watch.

Evidence abbreviations below expand to absolute paths:

| Key | Exact path pattern |
| --- | --- |
| S(id, width) | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<id>-<width>.png` |
| B(id, width, segment) | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<id>-<width>-<segment>.png` |
| A(id, width, segment) | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after\<id>-<width>-<segment>.png` |

Every image claimed below was opened individually with `view_image`. The old announcement/reset/catalog chrome in S/B is excluded from findings: its removal is already owned by `28ae7f94…`. Several B desktop segment-0 captures show the sidebar loading skeleton; those images establish the Finance body, not settled navigation appearance.

## Canonical Nessie patterns actually read

Unless stated otherwise, these sources are unchanged between the reviewer base and `28ae7f94…`. `Dialog` and `ConfirmDialog` citations explicitly use the product's `28ae7f94…` versions; the reviewer's newer versions were not substituted.

| Pattern | Source evidence and implication |
| --- | --- |
| Normal list composition | `admin/src/pages/comms/CommsContactsPage.tsx:256` composes `ListToolbar` with shared `Select`; `:327` owns the `ScreenHeader`; `:371` places the table inside `PageBody`; `:408` places `PaginationFooter` in sibling `PageFooter`. Copy the composition, not CRM's unrelated filtering/authority rules. |
| Proper records and disclosure | `admin/src/components/shared/DataTable.tsx:98` exposes row opening; `:103` exposes the accessible disclosure label; `:306`–`:373` render the keyboard-openable row and trailing chevron. `:124`–`:130` provide `stackBelowSm` for record-shaped rows. Non-openable rows are legitimate (`:99`); a movement summary with no authored destination must not acquire a fake chevron. |
| Footer ownership and exceptions | `admin/src/components/shared/PageBody.tsx:39` owns the content scroller; `:50`–`:60` define its non-scrolling sibling footer. `PaginationFooter.tsx:53`–`:57` intentionally hide single-page controls. `docs/standards/design-system.md:784`–`:800` allow subsection/picker footers and prohibit a dead one-page strip. None of this tranche's one/three-row summaries needs a pager. |
| Lists and empty states | `admin/src/components/shared/ListToolbar.tsx:40`–`:63` owns wrapping search/filter/count geometry. Contacts' `PeopleEmpty` is passed through its table at `CommsContactsPage.tsx:391`–`:404`. A fixed child-account scope needs a short scope description, not invented search/filter controls. |
| Fields and accessible feedback | `admin/src/components/shared/FormField.tsx:61`–`:95` connects label, help and error IDs; `FormControls.tsx:55`–`:85` lets `Input`/`Select` inherit that wiring. `admin/src/styles.css:8774`–`:8808` owns field radius, hover/focus, invalid state and select arrow. Finance's labelled native inputs have some basic semantics, but do not use this complete contract. |
| Buttons | `admin/src/styles.css:8818`–`:8853` owns shared action geometry, secondary treatment and focus. `ConfirmDialog.tsx:92`–`:103` at `28ae7f94…` supplies `admin-button-danger`/primary semantic choice. Using shared CSS is sufficient; do not introduce a new generic Button abstraction. |
| Compact create/edit | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60`–`:89` uses one `Dialog` around the shared create body. `Dialog.tsx:32`–`:64` at `28ae7f94…` bounds the panel to dynamic viewport height; `:154`–`:162` uses `useOverlay`; `:225`–`:229` supports a fixed footer and scrolling body. Dialog content must not add a second padding shell. |
| Confirmation | `admin/src/components/shared/ConfirmDialog.tsx:66`–`:105` at `28ae7f94…` focuses Cancel, uses the shared overlay, and separates safe/destructive actions. Keep the transaction-specific consequence sentence. |
| Larger detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147`–`:157` owns header/Back/body and `:209`–`:218` mounts its full record form. `CrmRecordFields.tsx:79`–`:95` groups responsive primary/additional fields. This is evidence for a page containing substantial editing, not a reason to force every editor into a dialog. |
| Legitimate differences | CRM's `CrmRecordForm.tsx:149`–`:165` autosaves normal record fields. Finance's authored Save/Cancel/checkpoints are an explicit task requirement and should stay. A split allocation is an editable grouped form, not a read-only DataTable. The transfer's three movements are one record's summary, not a paged index. |
| Header, Help and navigation | `FinanceMockScreen.tsx:87`–`:105` already composes `ScreenHeader`, authored Back, `PageBody` and shared Help. `docs/navigation/overlays.md` requires the overlay owner/Back/focus framework; `docs/navigation/native-shell.md:130` onward describes the shared screen-bar descriptor. Keep one header/icon/Help system, including when a compact task becomes a dialog. |

The UI design skill, design-system standard/catalog, navigation overview, overlay/native-shell contracts, Finance mock guide and fetched `UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` were consulted. The Finance guide was also read at `28ae7f94…`, where it explicitly removes the product catalog/reset/banner controls. None is proposed for restoration.

## Per-page disposition

S covers both 1280×900 and 390×900 for every page. B segments and any later A evidence are listed in the capture addendum. “Pass” below applies to the named structural decision, not untested interaction behavior.

| ID / title | Desktop evidence and verdict | Phone evidence and verdict | Owning shared pattern; create/edit decision | Findings |
| --- | --- | --- | --- | --- |
| `child_transaction_new` / Studio cash · new purchase | S(1280), B(1280,0): two fields and one primary action stretch across the whole page. Too much frame for this bounded task. | S(390): all fields/action fit; existing touch-sized geometry is useful. | Child account/transactions opens shared `Dialog` + `FormField`/`Input`, account/category context and one submit. **Dialog**. Preserve `input_3369`, `input_3370`, `paragraph_3371`, `button_3372`. | L09-002, L09-003 |
| `child_transactions` / Studio cash · transactions | S(1280), B(1280,0): empty sentence, page-wide create/parent buttons and a balance split across three vertical fragments. | S(390): readable but the three-part balance and scope sentence consume disproportionate space. | `PageBody`, shared empty state or one read-only `DataTable`/`RowList` record, concise balance; parent doorway stays. **List; create opens dialog**, no pagination. | L09-002, L09-005 |
| `income_new` / Record consulting income | S(1280), B(1280,0): three short fields and fixed account/category context are unnecessarily full-screen. | S(390): sensible field order, readable warning and reachable action. | Template/transaction doorway opens shared `Dialog` + shared fields. **Dialog**; preserve authored invoice-duplication warning and `income_saved` outcome. | L09-002, L09-003 |
| `income_saved` / Consulting income · £300.00 | S(1280), B(1280,0): sparse but understandable readback; no reason to add charts/cards. Return button is unnecessarily page-wide. | S(390): full summary wraps legibly and Back remains apparent. | Lightweight existing record readback under `ScreenHeader`/`PageBody`; standard secondary return action. **Read-only page; creation not applicable here**. Keep the stable result route. | L09-002; structural pass |
| `transaction_delete` / Remove transaction? | S(1280), B(1280,0): one consequence and two equal neutral buttons consume an entire route. Destructive styling is lost. | S(390): sentence and actions fit, but Remove/Keep have equal emphasis. | Transaction detail/edit owns `ConfirmDialog destructive`, safe initial focus and named consequence. **Confirmation dialog**. | L09-001, L09-002, L09-003 |
| `transaction_edit` / Edit OfficeLab transaction | S(1280), B(1280,0): six fields fit a full editor; receipt management comes after Save/Cancel/Remove. | S(390): linear fields are readable; actions wrap into Save/Cancel, Remove, then evidence. Keep full-page room. | Existing editor page with shared fields, evidence section before final decision, header Save and lower-priority removal doorway. **Page**. | L09-002, L09-008 |
| `transaction_location` / Transaction location | S(1280), B(1280,0): one Place field, an empty dashed “map” rectangle and two actions. | S(390): the same placeholder takes 160px while conveying no map information. | Transaction owns shared location `Dialog`; keep Place, optional-location explanation and Save/Remove. **Dialog**; no map service. | L09-002, L09-003, L09-007 |
| `transaction_new` / New transaction | S(1280), B(1280,0–1): appropriate full editor, but Date is lower/taller than Amount and actions/evidence require the lower segment. | S(390) stops at Note; B(390,0–1) additionally shows Tags, receipt Review and the wrapped Save/template/split/evidence controls. They fit within the page width. | Full `ScreenHeader`/`PageBody` editor with shared fields, receipt section before decisions, one Save owner and authored auxiliary actions nearby. **Page**. | L09-002, L09-004, L09-008 |
| `transaction_split` / Split transaction | S(1280), B(1280,0): two unframed line groups have clear hierarchy, aligned controls and an allocation readout beside the decision. | S(390): lines stack in order; allocation and both actions fit. | Preserve `Section` groups and allocation readout; migrate controls only. **Page**: this is allocation plus receipt context, not a two-choice confirm. | L09-002; grouping pass |
| `transfer` / Main → Euro account | S(1280), B(1280,0): existing shared two-column table is readable; movement amounts could use shared numeric alignment. | S(390): mobile JSON replaces three table records with six separate prose lines; grouping is weak. | One semantic movement summary using shared `DataTable` with `stackBelowSm` or shared record rows; preserve separate account doorways. **Read-only detail page**, no pagination/disclosure without row destinations. | L09-002, L09-006 |
| `transfer_confirm` / Record this transfer? | S(1280), B(1280,0): a three-row summary, one consequence and two actions fit a shared review dialog. | S(390): six prose lines weaken movement grouping; choices still fit. | Transfer editor owns shared `Dialog` with compact three-row review, Record transfer and Edit amounts. **Dialog**; keep non-bank-instruction explanation. | L09-002, L09-003, L09-006 |
| `transfer_new` / Transfer between accounts | S(1280), B(1280,0): six interdependent inputs in three paired rows are appropriate for a page; Review is a page-wide custom button. | S(390): sensible From/To/sent/received/fee/date order; Review fits at bottom in S. | Keep paired full-page form and end-of-form Review using shared fields/actions. **Page**, used for authored new/edit-linked-transfer entry. | L09-002; page structure pass |

## Ranked findings

### L09-001 — P1: destructive transaction removal loses its semantic treatment

- **Affected:** `transaction_delete` / `m_transaction_delete`: `paragraph_649`, `row_652`, `button_650` (authored `variant: danger`) and `button_651`.
- **Current / expected:** both actions look secondary. The destructive action should be distinguishable, with the existing transaction/amount/receipt consequence visible and safe focus on Keep.
- **Cause:** `admin/src/components/features/finance/MockNodes.tsx:29`–`:38` handles primary versus everything else, discarding danger. `FinanceMockScreen.tsx:87` renders confirmations as whole pages.
- **Visual:** S(transaction_delete,1280), S(transaction_delete,390), B(transaction_delete,1280,0).
- **Smallest fix:** map the existing danger variant to `admin-button-danger`, and host this exact confirmation in shared `ConfirmDialog` (`ConfirmDialog.tsx:66`–`:105`, product revision above). Preserve the two authored callbacks and receipt-unlink sentence.
- **Verify:** detail → Remove → Keep/Escape/Back returns without removal; reopen → Remove follows the authored transactions outcome; Tab opens on Keep and restores focus on dismissal. Test both widths and long translated controls. No real deletion/API is requested.

### L09-002 — P2: Finance bypasses the shared field and action contract

- **Affected:** all 12 pages' context/body buttons; seven form pages: `child_transaction_new` (`input_3369`–`3370`), `income_new` (`input_2204`–`2206`), `transaction_edit` (`input_638`–`639`, `select_641`–`642`, `input_643`–`644`), `transaction_location` (`input_665`), `transaction_new` (`select_617`, `input_618`, `select_619`, `input_621`–`622`, `select_624`, `input_625`–`627`), `transaction_split` (`input_654`, `select_655`, `input_657`, `select_658`), `transfer_new` (`select_677`–`678`, `input_680`–`681`, `input_683`–`684`). These field IDs are shared by desktop/mobile data.
- **Exact body action IDs:** `button_3372`, `3379`, `3382`, `2208`, `2210`, `650`–`651`, `645`–`647`, `3409`, `668`–`669`, `634`–`636`, `3408`, `662`–`663`, `696`–`698`, `690`–`691`, `687` (all with the `button_` prefix).
- **Current / expected:** custom fields/select arrows and black primary actions resemble another UI family. The label association exists, but helper text is an unassociated paragraph, and shared invalid/focus treatment is unavailable. Standalone grid buttons also stretch to page width. Normal Nessie supplies shared field context and semantic action classes, while phone controls remain at least 44px.
- **Cause:** `MockFields.tsx:12`–`:32` hand-styles native inputs and helper paragraphs; `MockNodes.tsx:29`–`:38` hand-styles actions. Canonical sources: `FormField.tsx:61`–`:95`, `FormControls.tsx:55`–`:85`, `styles.css:8774`–`:8853`.
- **Visual:** every S pair and every available B pair in the per-page table; especially S(income_new,1280), S(transaction_edit,390), B(transfer_new,1280,0).
- **Smallest fix:** use shared `FormField` with pinned existing `finance-<nodeId>` IDs and `Input`/`Select`/`Textarea`; retain values, callbacks, native date types and state checkpoints. Use `.admin-button` variants and content-sized action containers on desktop, allowing natural wrapping/phone width. Do not extract another Button abstraction. Structural amount metadata may supply decimal `inputMode`; do not infer money fields from natural-language labels.
- **Verify:** type and select in all seven forms; labels focus their inputs, amount help is described by the field, Save/Cancel retains the current authored checkpoint behavior, and focus/select arrows match ordinary Nessie at both widths. If an authored error exists, render it through `FormField.error`; do not invent financial validation or arbitrary calculations. Preserve WebMCP callback reachability and all seven languages for new Nessie controls.

### L09-003 — P2: five compact tasks are routed as oversized full pages

- **Affected:** `child_transaction_new` (`input_3369`–`3370`, `button_3372`), `income_new` (`input_2204`–`2206`, `button_2208`), `transaction_location` (`input_665`, `image_666`, `row_670`), `transaction_delete` (`paragraph_649`, `row_652`), `transfer_confirm` (`table_688`, `paragraph_689`, `row_692`), plus their `m_` screens.
- **Current / expected:** these are bounded entry/review decisions, yet each occupies a full-screen editor scaffold. Use the existing shared popup/dialog with enough width and scrolling for its content; full editors remain pages.
- **Cause:** `FinanceMockScreen.tsx:87`–`:103` uses one unconditional page composition. Canonical compact owner: `CreateCrmRecordDialog.tsx:60`–`:89`; overlay behavior: `Dialog.tsx:154`–`:162`, `:225`–`:229` at `28ae7f94…`.
- **Visual:** the five S desktop/phone pairs, and their B(1280,0) captures. They show two/three fields or one summary, with extensive unused desktop space.
- **Smallest fix:** introduce explicit screen presentation metadata in the shared renderer; retain stable routes by rendering dialog-owned tasks over their logical parent when opened/deep-linked. Keep exact authored Back destinations and callbacks, using the existing navigation/overlay framework rather than custom history or fixed-position panels. Cash purchase/income/location use shared form dialogs; deletion uses `ConfirmDialog`; transfer review uses a shared `Dialog` large enough for three movement rows.
- **Verify:** open each task from its current parent, submit the prescribed outcome, reopen then dismiss via Cancel/close/Escape/Back, and deep-link/reload without orphaning the overlay. At 390px with the keyboard visible, fields and decisions must scroll into view. Help/Chat stays in the shared dialog/header owner and WebMCP sees the active controls. This requires frontend composition only, no backend.

### L09-004 — P2: the Amount helper stretches and lowers Date

- **Affected:** desktop `transaction_new`: `grid_623`, `input_621` and `input_622`. Phone uses an authored one-column grid and does not show the paired-row defect.
- **Current / expected:** Amount and Date labels align, but Date's control begins lower and becomes taller. Paired controls should have one height and baseline; the amount hint must not redistribute the neighbour's rows.
- **Cause:** `MockNodes.tsx:77`–`:80` uses a stretching grid; `MockFields.tsx:15` lays each field out as a grid with no start alignment while only Amount has a third helper row (`:29`).
- **Visual:** S(transaction_new,1280), B(transaction_new,1280,0) and B(transaction_new,1280,1). Date's top is visibly below Amount's and its bottom extends into the helper line.
- **Smallest fix:** shared fields with start-aligned control groups; place the currency help below the paired row, or reserve equivalent helper space without stretching the input. Do not fix this with per-field pixel offsets.
- **Verify:** desktop Amount/Date top/bottom bounds match before and after typing; the helper stays readable; 390px stacking remains Amount → help → Date. No new calculation or API work.

### L09-005 — P2: the child account list is prose rather than records and a balance

- **Affected:** `child_transactions` / `m_child_transactions`: `paragraph_3377`–`3381`, `button_3379`, `button_3382`. Balance fragments are desktop `paragraph_12454`–`12456` and phone `paragraph_21345`–`21347`; recorded-state row is `paragraph_3380`.
- **Current / expected:** “Current child balance”, the value and “GBP…” are three distant paragraphs. Empty state is a bare sentence; the recorded transaction is another undifferentiated sentence. The balance should read as one label/value, and the transaction as one proper list record.
- **Cause:** authored `paragraph_3381` becomes a `stack`; `MockNodes.tsx:73` forces `gap-4`. Generic paragraph rendering (`:41`) cannot express record identity/value hierarchy. Canonical `DataTable.tsx:124`–`:130`, `PageBody.tsx:86`–`:105`, and Contacts' empty-state composition apply.
- **Visual:** S(child_transactions,1280), S(child_transactions,390), B(child_transactions,1280,0) show the empty state and broken balance. **Recorded-state appearance is source inference only**: no claim that a recorded-state screenshot was viewed.
- **Smallest fix:** render the fixed child scope as a concise description, the balance as one semantic label/value, and the current empty state through shared `EmptyState` with its create action. When `child_recorded` is true, use one shared read-only record with payee, date, category and amount. The JSON supplies no row destination: do not invent a generic transaction link or misleading chevron. Keep View parent as a normal secondary doorway. No pagination or synthetic filters.
- **Verify:** empty → Record first purchase → authored recorded state; only the selected child entry appears; balance reads on one logical line/group at 1280/390; View parent and Back keep their authored destinations. This verifies presentation of current sample outcomes, not bookkeeping.

### L09-006 — P2: phone transfer summaries discard shared record grouping

- **Affected:** `transfer` `table_694`; phone `table_694` with `section_15620`, `15623`, `15626` and `paragraph_15618`–`15625`. `transfer_confirm` `table_688`; phone `table_688` with `section_15597`, `15600`, `15603` and `paragraph_15595`–`15602`.
- **Current / expected:** desktop has three clear table rows; phone renders six similarly styled sentences with no separators. Group each account/movement and its currency amount as one record; keep amount columns consistently aligned where columns are shown.
- **Cause:** authored mobile table nodes are `stack`/untitled `section` nodes. `MockNodes.tsx:69`–`:73` yields generic gaps; desktop `:84`–`:88` omits column alignment metadata. Shared `DataTable.tsx:124`–`:130` already supplies stacked record rendering; `:338` supplies numeric alignment.
- **Visual:** S(transfer,390), S(transfer_confirm,390), their S desktop pairs, B(transfer,1280,0), B(transfer_confirm,1280,0).
- **Smallest fix:** explicitly adapt these two authored summaries to one shared `DataTable` semantic model with account/movement identity and amount, `stackBelowSm`, right-aligned numeric columns and no row opening. The transfer-confirm summary can be embedded in its dialog. Preserve all three movements, effective-rate/principal text and the authored account/edit doorways. Do not add cards around individual paragraphs or add a pager.
- **Verify:** 1280/390 show exactly three coherent movements, all currency signs/amounts remain visible, and account/edit links retain destinations. Dismiss transfer review and reopen it without losing the editor checkpoint. No exchange-rate/provider integration is in scope.

### L09-007 — P3: the location editor reserves a map-sized hole without a map

- **Affected:** `transaction_location` / `m_transaction_location`, `image_666` (`kind: map`, alt text, no `src`).
- **Current / expected:** a 160px dashed rectangle says “Map showing…” but shows no geography. It consumes the largest area of a one-field editor without helping choose or confirm a place.
- **Cause:** `MockNodes.tsx:117`–`:120` renders every absent image as a large placeholder figure. This is distinct from a missing/failed image URL: the authored node has no source bytes.
- **Visual:** S(transaction_location,1280), S(transaction_location,390), B(transaction_location,1280,0).
- **Smallest fix:** in this compact dialog's presentation, keep the authored place value and explanatory text and replace the empty map-sized presentation with a compact place summary. Preserve node traceability. Do not invent coordinates or add a map provider. If an actual authored local illustration is supplied by the coordinator's image follow-up, use it without changing the location flow.
- **Verify:** edit/save/remove still follow the authored outcomes; the dialog contains no blank map promise; no network map request occurs. Image follow-up ownership overlaps the coordinator's known cleanup, so coordinate there instead of duplicating an asset implementation.

### L09-008 — P2: receipt evidence appears after the editor's final decision

- **Affected:** `transaction_edit`: `row_648`, `button_645`–`647`, `button_3409`, `paragraph_3710`; `transaction_new`: `section_633`, `row_637`, `button_634`–`636`, `button_3408`, `paragraph_3711`; both mobile variants.
- **Current / expected:** Save/Cancel/Remove appear before a page-wide Manage receipt evidence control. Phone edit wraps Remove into a separate line, then offers another visually equal full-width action. A person should encounter the evidence state and its action together before the final save decision.
- **Cause:** authored order is rendered literally by `MockNodes`; `FinanceMockScreen.tsx:79`–`:85` only lifts buttons in the first authored header row, so body Save is never owned by the shared header. Canonical header/save guidance: `docs/standards/design-system.md:730`; record detail/form composition: `CrmRecordDetail.tsx:147`–`:157`, `:209`–`:218`.
- **Visual:** S(transaction_edit,390), B(transaction_edit,1280,0), B(transaction_edit,390,0–1), B(transaction_new,1280,1), B(transaction_new,390,0–1). The lower phone controls were inspected in the new full-scroll captures, not inferred from the first fold.
- **Smallest fix:** use an explicit editor presentation descriptor to group linked/unlinked receipt state with Review/Manage before action decisions; publish the existing Save callback once through the shared header, retaining accessible Cancel and the lower-priority Remove doorway. Keep Use template/Split amount attached to form context. Do not delete authored controls or add a second sticky action system.
- **Verify:** new/edit → evidence management → return preserves form values, linked/unlinked summary is adjacent to its action, Save remains reachable after scrolling and by the shared header on both widths, and Cancel restores the authored checkpoint. Opening Remove still uses L09-001. Shared Help/global assistant and view-only/team/rollout boundaries must be unchanged. No backend is required.

## Explicit passes and scope limits

- No whole page is marked unchanged: the shared action contract in L09-002 reaches all 12. Structural no-redesign decisions are `income_saved` (small readback), `transaction_split` (unframed allocation groups), `transfer` desktop (shared table), and `transfer_new` (paired editor/page). Keep them simple.
- `transaction_new` and `transaction_edit` warrant separate pages; do not compress their fields, evidence and auxiliary actions into tiny dialogs. `transaction_split` and `transfer_new` retain enough page space for their related financial decisions.
- All reviewed S layouts preserve one header with Back, an icon, title and shared Help/Chat doorway. No duplicate Help button or nested-card problem was observed in these 12 screenshots. Retain the flat Finance menu and authored Back routes. The B sidebar loading captures cannot prove settled menu rendering.
- A three-row transfer summary and the child's one-row/empty list have nothing to paginate. If a future authored list genuinely pages, its `PaginationFooter` belongs in sibling `PageFooter`, never inside Finance's body scroller. This review does not request one now.
- Keep the transfer explanation that recording does not instruct a bank: it explains a financial decision, unlike a removed mock/prototype disclaimer. Keep selected-team, child-account, view-only and superuser boundaries, authored samples/financial controls, shared Help/global automatic assistant and WebMCP.
- English imported financial text remains approved. New Nessie dialog/navigation/control strings require `en-GB`, `en-US`, `cs`, `de`, `fr`, `it`, `es`. No new customer-facing prototype announcement, reset, state shortcut or All mock screens catalog is proposed.
- This is source plus supplied-image review, not manual interaction verification. Submit/recovery paths above are acceptance checks for the coordinator's fixes. No runtime behavior, keyboard/focus behavior, network isolation, financial arithmetic or API correctness is claimed as tested here. Functional completeness remains with the four benchmark auditors.

## Capture coverage addendum

Final availability audit: **2026-11-07 20:57 UTC**. **12/12 pages and 24/24 desktop/phone layouts were visually inspected, using 51 individual images**: all 24 S images and all 27 available B segments. B's `results.partial.json` recorded all 24 assigned page-widths. Its content viewport is 847px high. Segment scroll offsets below are metadata, while the visual verdicts come from opening each image.

| Page ID | B desktop segments viewed / scrollTop | B phone segments viewed / scrollTop | Copy-cleaned A evidence |
| --- | --- | --- | --- |
| `child_transaction_new` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `child_transactions` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `income_new` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `income_saved` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transaction_delete` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transaction_edit` | 0 / 0 | 0, 1 / 0, 18 | Neither width published; all segments unavailable |
| `transaction_location` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transaction_new` | 0, 1 / 0, 143 | 0, 1 / 0, 391 | Neither width published; all segments unavailable |
| `transaction_split` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transfer` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transfer_confirm` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |
| `transfer_new` | 0 / 0 | 0 / 0 | Neither width published; all segments unavailable |

The full B content was covered: `transaction_new` is 990px tall on desktop and 1238px on phone; phone `transaction_edit` is 865px; the remaining assigned B layouts fit 847px. All listed B segments were inspected, including the final Save/evidence controls on phone. No assigned B gap remains.

The `layout\after` directory did not exist at the audit. For **each of the 12 IDs above**, both `A(id,1280,*)` and `A(id,390,*)` remain unverified; no segment count or after-dimensions manifest was yet available. None of the focused `presentation-copy\after` captures is one of these 12 pages. Consequently, **24/24 copy-cleaned page-widths have no after-image verification** in this report. The coordinator must inspect those captures when generated and must not treat this source/image review as final implementation acceptance or a pixel-perfect proof of `28ae7f94…`.

No live interaction, recorded-child-state screenshot, alternate theme, native shell or keyboard-visible dialog was exercised. No heavy check was run. The report's own checks are assignment-ID coverage, whitespace validation and an owned-file-only Git diff. The starting worktree was clean; all product findings are recommendations for the coordinator's shared renderer work.
