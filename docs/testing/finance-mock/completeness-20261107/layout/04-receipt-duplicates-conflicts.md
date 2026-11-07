# Finance layout review 04: receipt duplicates and conflicts

The comparison and receipt/history surfaces can keep their page layouts. Four compact decisions should use the existing dialog family. The shared Finance renderer also needs canonical controls, record rows and receipt icons. The comparison images still contain a wireframe announcement after the committed text cleanup.

## Ownership and revisions

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-7f307d62`.
- Reviewer branch at delivery: `t3/review-receipt-duplicates-conflicts` (initial inspection reported `t3/7f307d62`; T3 renamed the assigned branch during the review).
- Reviewer starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50` (the supplied worktree's actual HEAD, not the product baseline).
- Product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Current product source reviewed: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read exclusively with `git show` from the coordinator integration repository. Mutable integration files were not treated as product evidence.
- Older screenshot source: `27f06782de29deee515d89f23780045abce49250`.
- Scope: 11 exact pages, both 1280 and 390 widths; frontend layout only. No product/generated-data edits, running application, dependencies, builds, backend/provider work, PR or merge.

Instructions reviewed: local `AGENTS.md`, `skills/ui-design/SKILL.md`, the design-system standard and source catalog, navigation overview, overlays and relevant native screen-bar contract, and Finance mock documentation. Unslop was fetched through the required GitHub contents API and applied to this report. No delegation was used.

## Evidence notation and method

These roots are outside Git:

- **B** = `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before` (coordinator identifies the source as `edfd19611e5fc4f5a8ca204300c59ac8f636d802`).
- **A** = `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after` (intended copy-cleaned source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; not yet available at the evidence checkpoint below).
- **H** = `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after` (source `27f06782de29deee515d89f23780045abce49250`).

Every image named as viewed below was individually opened with `view_image`; no count-only or text-only visual pass. All 23 available B segments were viewed, including `duplicate_compare-390-1.png`. The 11 H phone images were also viewed before B phone captures arrived: **34 images, 11 pages, 22 width-specific layouts**. No contact sheet or image output was created.

`B/results.partial.json` lists each assigned page at each width. All desktop bodies are 847 px high with 847 px content. All phone bodies are also 847 px high; comparison content is 1322 px, captured at scroll positions 0 and 475. Every other assigned phone page has one complete segment. The index reports no horizontal overflow, consistent with the inspected images. This index is an array without a revision field at this checkpoint; revision provenance comes from the coordinator's capture brief, not a fabricated index property.

The banners, Reset mock data and All mock screens visible in B/H are owned by the already committed cleanup. They are excluded from new recommendations. These images prove the identified baseline render, not pixel-perfect final copy-cleaned rendering or an authenticated live application journey.

## Canonical source comparison

All source line references in this section and the findings refer to committed `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`.

| Concern | Actual normal Nessie example and contract | Application here / legitimate exception |
| --- | --- | --- |
| Page and list composition | `admin/src/pages/comms/CommsContactsPage.tsx:256` builds `ListToolbar`; `:327` uses `ScreenHeader`; `:371` owns `PageBody`; `:391` renders `ContactsTable`; `:408` places `PaginationFooter` in a sibling `PageFooter`. | Keep one header and one content scroller. Duplicate and candidate records use the shared record family. There is no need to add search/filter controls to a one-row sample solely for consistency. |
| Scroll and footer ownership | `admin/src/components/shared/PageBody.tsx:39` owns the scroller and shared page gutter; `:51` defines the non-scrolling footer. `PaginationFooter.tsx:53` suppresses the pager for a small single page. | No assigned list needs a pager: one duplicate pair, one match candidate, four history events, one conflict row and two comparison rows. If these later become paged, put the pager outside `PageBody`, not inside the node stack. |
| Tables | `admin/src/components/shared/DataTable.tsx:164` owns record tables; `:305` handles row interaction; `:352` renders labelled disclosure; `:346` supplies stacked phone labels. | The read-only conflict/link comparison cells are facts, not navigable records. They need neither disclosure nor pagination. Keep `expandable={false}` in Finance; do not add fullscreen inspection. |
| Non-tabular records | `admin/src/components/shared/RowList.tsx:49` supplies the list frame; `:211` defines `Row`; `:268` separates title/details from `:281` trailing content; `:336` renders native link/button records. | `duplicates` and `receipt_match` are compact records with one disclosure. Use this family with readable wrapped details. A four-event audit timeline can remain an ordered timeline rather than becoming a table. |
| Inputs and errors | `admin/src/components/shared/FormField.tsx:61` supplies `FieldLabel`, help and announced errors; `FormControls.tsx:55`, `:74`, `:90` supply Input, Select and Textarea. | Adapt the three authored controls without changing their values or introducing financial validation rules. No invalid-submit screenshot was supplied for this tranche; error behavior was not manually exercised. |
| Compact creation/decisions | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses a shared `Dialog` around the existing form, `size="lg"`, pending dismissal and the normal navigation callback. `Dialog.tsx:154` uses `useOverlay`; `:168` portals; `:178` names its modal; `:226` supports fixed footer/body separation. `ConfirmDialog.tsx:71` supplies a two-action confirmation. | A single choice, one reason field or the existing short comparison fits a dialog. Preserve the authored decision and return path. Use a shared dialog body, not a new Finance modal implementation. |
| Larger detail editors | `admin/src/pages/comms/CommsBusinessDetailPage.tsx:3` uses `CrmRecordDetail`. That component's `:147` header, `:157` body, `:186` sections and `:214` full `CrmRecordForm` form one detail page. `CrmRecordForm.tsx:198` hosts its field set with `:210` status. | Keep the document comparison and transaction-search branching on pages. Do not force complete receipt/invoice editors into these proposed compact dialogs. CRM autosave is not a reason to change authored Finance financial review/confirmation semantics. |
| Controls and chrome | `docs/standards/design-system.md` → One control system names `.admin-button`, `.admin-input` and coarse-pointer targets. `ScreenHeader.tsx:120` owns the single shared Help/Chat action and `:176` publishes the native descriptor. | Reuse the existing action classes, header, icons and Help contribution. Brand/identity marks and document images are legitimate exceptions to generic action icons; receipt pages are not money destinations merely because an ID starts with `duplicate`. |

## Page-by-page disposition

`B/<id>-1280-0.png` and `B/<id>-390-0.png` below are full exact filenames under B. H evidence is always `H/<id>-390.png`. A was unavailable for every row at this checkpoint; this is a current-render limitation for all 22 layouts, not an omitted assignment.

| ID / title | Desktop evidence viewed | Phone evidence / segments viewed | Current layout verdict and owning shared pattern | Create/edit decision | Findings / pass |
| --- | --- | --- | --- | --- | --- |
| `duplicate_compare` / Compare duplicate receipts | `B/duplicate_compare-1280-0.png` | `B/duplicate_compare-390-0.png`, `B/duplicate_compare-390-1.png`; `H/duplicate_compare-390.png` | Two `Section`s correctly show documents side by side on desktop and in order on phone; captions identify the uploads. Keep `PageBody` and sections; replace custom select/actions. The lower phone segment exposes the second total, select and both actions without horizontal overflow. | **Page** for document inspection; follow-on decisions are dialogs. | L04-001, L04-003, L04-005. Comparison geometry passes; do not shrink both documents into a tiny modal. |
| `duplicate_confirm` / Keep the first upload? | `B/duplicate_confirm-1280-0.png` | `B/duplicate_confirm-390-0.png`; `H/duplicate_confirm-390.png` | One consequence paragraph and two actions consume a route page. Own it from comparison with `ConfirmDialog`; retain the supplied consequence and change-selection return. | **Dialog**, no editor. | L04-002, L04-003, L04-005. |
| `duplicate_history` / Duplicate decisions | `B/duplicate_history-1280-0.png` | `B/duplicate_history-390-0.png`; `H/duplicate_history-390.png` | The empty decision state is compact and readable. Keep a history page with an empty-state sentence; recorded decisions are conditional, not three simultaneous contradictory paragraphs. Standardize its return action. | **Not applicable**; history page. | L04-003, L04-005; L04-006 observed phone crop. No paging or new history fields requested. |
| `duplicate_separate` / Keep both receipts | `B/duplicate_separate-1280-0.png` | `B/duplicate_separate-390-0.png`; `H/duplicate_separate-390.png` | One reason field, one consequence and two actions fit the existing `Dialog` form pattern. Current full-width page and custom Input add no necessary context. | **Dialog** for this one-field decision. | L04-002, L04-003, L04-005; L04-006 observed phone crop. |
| `duplicates` / Duplicate receipts | `B/duplicates-1280-0.png` | `B/duplicates-390-0.png`; `H/duplicates-390.png` | Shared `TabBar` correctly becomes a dropdown on phone. The single candidate has useful summary, status and chevron, but a hand-built section row owns its layout. Use `RowList`/`Row`, retaining pending/decided visibility. | **Not applicable**; list → comparison page. | L04-003, L04-004, L04-005. No pager/search needed for one candidate. |
| `receipt_conflict` / OfficeLab · OL-1082 changed | `B/receipt_conflict-1280-0.png` | `B/receipt_conflict-390-0.png`; `H/receipt_conflict-390.png` | Warning remains appropriately distinct. A one-row desktop comparison and readable labelled phone facts precede one select and two actions. Use a shared, scroll-safe `Dialog` for this bounded decision, with `FormField`/`Select`. | **Dialog** for this one-field conflict; keep the full receipt editor as a page. | L04-002, L04-003. Facts need no record disclosure or pager. |
| `receipt_duplicate` / OfficeLab · email copy | `B/receipt_duplicate-1280-0.png` | `B/receipt_duplicate-390-0.png`; `H/receipt_duplicate-390.png` | Duplicate pill, exclusion consequence, kept-receipt doorway and secondary comparison/history actions are a coherent detail/status page. Keep that hierarchy and conditional kept-receipt destination. Standard action styling needs shared correction. | **Not applicable**; receipt detail/status page. | L04-003. **Page-specific structure passes.** |
| `receipt_history` / Receipt history | `B/receipt_history-1280-0.png` | `B/receipt_history-390-0.png`; `H/receipt_history-390.png` | Four ordered events retain actor/action, time and context; spacing is readable at both widths. Original-source action follows the timeline. Keep this ordered history instead of forcing a management table. | **Not applicable**; history page. | L04-003. **Page-specific structure passes.** No pager for four events. |
| `receipt_match` / Match receipt to transaction | `B/receipt_match-1280-0.png` | `B/receipt_match-390-0.png`; `H/receipt_match-390.png` | Receipt summary, one candidate and alternate search/create doors form a useful page. On phone, candidate details approach the trailing amount with little separation. Use shared record layout and a reserved amount/disclosure lane. | **Page** for candidate inspection and alternate-route branching; confirmation is a dialog. | L04-003, L04-004. Preserve both alternate routes; do not add an unrequested search form. |
| `receipt_match_confirm` / Link this transaction? | `B/receipt_match_confirm-1280-0.png` | `B/receipt_match_confirm-390-0.png`; `H/receipt_match_confirm-390.png` | The compact receipt/transaction facts and consequence fit a `Dialog`/`ConfirmDialog` body. Phone facts remain readable. Preserve amount signs and both dates; no new expense/calculation UI. | **Dialog** for this linking confirmation. | L04-002, L04-003. Comparison facts are not paged records. |
| `receipt_xero_sent` / OfficeLab · Xero draft created | `B/receipt_xero_sent-1280-0.png` | `B/receipt_xero_sent-390-0.png`; `H/receipt_xero_sent-390.png` | Receipt status, draft reference/amount, unchanged-payment explanation and two return doors are readable with no extra boxes. Keep this result page's authored semantics and clear action grouping. | **Not applicable**; result/detail page. | L04-003. **Page-specific structure passes.** No provider integration requested. |

## Ranked findings

### L04-001 — P1: wireframe announcement remains inside both receipt images

**Affected:** `duplicate_compare`, desktop and phone, `image_468` and `image_472` under `grid_476` (`section_471`, `section_475`). Both compiled JSON files are one line: `admin/src/components/features/finance/data/desktop.json:1` and `mobile.json:1`; use those node IDs rather than a giant textual JSON diff.

**Evidence:** `B/duplicate_compare-1280-0.png`; `B/duplicate_compare-390-0.png`; `B/duplicate_compare-390-1.png`. The top of each document says **FICTIONAL DOCUMENT · WIREFRAME**. The same exact text is present in the base64 SVGs read at `28ae7f9`, so this finding survives the text-only cleanup by source inspection. It is not a request to restore any banner.

**Expected/current:** the supplied financial document and its upload provenance should support comparison. A customer-facing implementation announcement is still baked into the pixels. `MockNodes.tsx:117` passes a data image straight through; `finance-presentation-copy.ts:39` adapts strings but does not alter those image bytes.

**Smallest fix:** clean the known authored fixture artwork through its owned generation or presentation path, removing only the announcement. Preserve supplier/reference/date/net/VAT/total, source captions, aspect ratio and accessible image descriptions. Do not alter uploaded customer documents or replace the receipt with a generic icon. No generated-data change is made by this reviewer.

**Verify:** open Duplicates → Compare at both widths; inspect both complete document images, then scroll phone to the select and actions. Navigate away/back and recheck the same content; ensure image cleaning does not blank the SVG or change its financial facts. Frontend-only; no scope conflict.

### L04-002 — P2: four short decisions use full pages instead of the existing dialog family

**Affected exact nodes:**

- `duplicate_confirm`: `paragraph_480`, `row_483`, `button_481`, `button_482` (header desktop `row_5907`, phone `row_15171`).
- `duplicate_separate`: `input_484`, `paragraph_485`, `row_488`, `button_486`, `button_487` (header `row_5931` / `row_15192`).
- `receipt_conflict`: `alert_435`, `table_436`, `select_437`, `row_440`, `button_438`, `button_439` (phone facts `paragraph_15037`–`paragraph_15039`).
- `receipt_match_confirm`: `table_537`, `paragraph_538`, `row_541`, `button_539`, `button_540` (phone facts `paragraph_15331`, `paragraph_15332`, `paragraph_15334`, `paragraph_15335`).

**Evidence:** the eight B images for these four IDs at 1280/390, all segment 0, listed in the disposition table. Each shows one compact decision with large unused page space. Whitespace alone is not the defect: the task is a local confirmation or one-field decision whose owning comparison/editor already exists.

**Expected/current:** current `FinanceMockScreen.tsx:87` routes every screen through the same full-page wrapper. Normal Nessie uses `CreateCrmRecordDialog.tsx:60` and the shared `Dialog.tsx:154`/`ConfirmDialog.tsx:71` for bounded decisions.

**Smallest fix:** add an explicit presentation classification for these exact screen IDs, preserving their authored content, state changes and routes. Use `ConfirmDialog` for the simple duplicate confirmation; use `Dialog` with the shared form/comparison content for the one reason, conflict and link comparison as needed. Reuse the existing overlay registry/portal and dialog-owned Help/Chat entry. Preserve deep-link and authored Back behavior through the existing navigation framework. Keep large document comparison and receipt editors as pages.

**Verify:** from each real owning action, open the decision, inspect all facts, confirm and inspect the existing sample outcome. Reopen and cancel/change selection; Escape, scrim, close, header/hardware Back must return to the owner with prior selection/edits intact. At 390 px, open the keyboard for Reason and ensure actions remain reachable. Check Help opens above the dialog and returns without a competing rail. This is presentation work; do not add financial saving, validation policy or server conflict handling.

### L04-003 — P2: Finance controls bypass the shared control contract

**Affected:** all 11 pages' body/context buttons. Authored body actions: comparison `477/478`; confirmation `481/482`; decision history `4274`; separate `486/487`; duplicates `467/4270`; conflict `438/439`; duplicate receipt `4275/4276/4277/492/493`; receipt history `457`; match `534/535`; match confirmation `539/540`; Xero result `2523/2524` (all IDs have the `button_` prefix). Field nodes: `select_2386`, `input_484`, `select_437`. Desktop and mobile share these content IDs.

**Evidence:** all B images in the disposition table. Inputs use the native select arrow and Finance-specific rounding; actions use dark text-colour fill. Standalone actions stretch across the desktop content grid (`View past decisions`, `Back to duplicate receipts`, `View original`, `Open kept receipt`) because their grid placement does not retain the normal intrinsic button shape.

**Expected/current:** `MockNodes.tsx:29` builds its own radius, border, palette and min-height rules; `:36` uses them for buttons. `MockFields.tsx:11` and `:15` build another input/label family. Canonical owners are `.admin-button` semantic variants, `FormField.tsx:61` and `FormControls.tsx:55`/`:74`. `CommsContactsPage.tsx:310` and `CrmRecordDetail.tsx:258` demonstrate shared action classes; the latter explicitly retains intrinsic width with `justify-self-start`.

**Smallest fix:** map authored button variants to existing `.admin-button` roles and use an intrinsic-width wrapper or `justify-self-start` where a standalone action is not a record row. Preserve deliberate phone stacking and 44 px coarse-pointer targets. Render authored inputs/selects through `FormField` and `Input`/`Select` with stable IDs and current values. Keep any actual authored help/error association; do not invent required fields or validation outcomes for these samples.

**Verify:** compare the same action/field states to normal Nessie at both widths and a non-default palette; inspect focus, selected option and text wrapping. Click every retained action, choose both document options and both conflict values, type a reason, leave/reopen the owning decision and inspect existing recovery behavior. No API or arbitrary financial calculations. Any new Nessie control wording uses all seven supported languages; approved imported financial copy stays English.

### L04-004 — P2: duplicate and match candidates hand-build record rows

**Affected:** `duplicates`: `section_466` → interactive `section_465`, `stack_462`, `text_460/461/463`, `icon_464`. `receipt_match`: `section_533` → `section_532`, `stack_529`, `text_527/528/530`, `icon_531`. Same IDs in both data files.

**Evidence:** `B/duplicates-1280-0.png`, `B/duplicates-390-0.png`, `B/receipt_match-1280-0.png`, `B/receipt_match-390-0.png`. The match phone row leaves little room between the long receipt-reference description and the amount; duplicate text uses a comparable custom lane.

**Expected/current:** `MockNodes.tsx:61` implements a clickable `div`, keyboard handler and flex wrapping; `:73` gives stacks a fixed `gap-4`, disregarding authored compact record gaps. This is independent row interaction/layout logic. The shared owners are `RowList.tsx:49` and its `Row` export at `:211`, with title/details and trailing lanes at `:268`/`:281` and native button/link semantics at `:336`. The canonical table alternative is `DataTable.tsx:352` disclosure.

**Smallest fix:** translate these known navigable records into `RowList`/`Row` with the same callbacks and explicit trailing chevron. Reserve amount/status/disclosure width, use tabular numeric styling for the amount, and keep the complete reference and reason readable on phone. Do not turn their parent into another framed card. Keep existing conditions; a dismissed pair must not leave an empty interactive row.

**Verify:** click the record and its chevron; Enter/Space and touch must open the same authored target once. On phone inspect two-line details plus amount/status and the focus target. Return from comparison/confirmation and inspect the pending/decided list states. One candidate needs no pagination, new filter, backend search or extra table columns. Frontend-only.

### L04-005 — P3: duplicate pages lose their authored receipt icon

**Affected:** `duplicate_compare`, `duplicate_confirm`, `duplicate_history`, `duplicate_separate`, `duplicates`. Authored desktop icons `icon_5882`, `icon_5906`, `icon_5978`, `icon_5930`, `icon_5858`; phone `icon_15149`, `icon_15170`, `icon_15233`, `icon_15191`, `icon_15128`. Every authored icon is `receipt`.

**Evidence:** all ten B images for these five page/width pairs show the circled money mark. `receipt_duplicate` and the other `receipt_*` pages show the document mark, making the family inconsistent.

**Expected/current:** one receipt identity across this journey. `FinanceMockScreen.tsx:90` chooses `credits` from the screen ID prefix, although the authored header names the receipt. `MockNodes.tsx:44` already maps a receipt node to shared `Icon name="fileText"`. Normal headers take their meaningful leading mark through `ScreenHeader.tsx:73` and the shared icon registry.

**Smallest fix:** resolve the header mark from explicit authored/header presentation metadata, mapping receipt to `fileText` consistently. Do not add a second icon, body icon or Help control; retain Back/title/actions and the shared native descriptor.

**Verify:** enter Duplicates → Compare → each decision → History and back at 1280/390, with Help open/closed. There should be one receipt mark in each web header, no extra chrome and unchanged authored navigation. Native source/build work is outside scope.

### L04-006 — P2, reproduction required: phone title beginnings are cropped in supplied captures

**Affected observed baseline images:** `duplicate_separate` (`heading_15189`, `row_15192`) and `duplicate_history` (`heading_15231`, `row_15234`). `B/duplicate_separate-390-0.png` visibly starts at “eep both receipts”; `B/duplicate_history-390-0.png` starts at “cate decisions”. Their desktop images show complete titles. Older H captures crop a different subset: `duplicate_history` is complete there, while `duplicates` is cropped. Do not count the older `duplicates` crop as a reproduced final issue.

**Source boundary:** `FinanceMockScreen.tsx:88` requests `wrapTitle`; `ScreenHeader.tsx:294` composes Back plus icon through the shared leading lane. `ResponsivePageHeader.tsx:340`/`:346`/`:387` own header geometry and title painting. A Git comparison of `ScreenHeader.tsx`, `ResponsivePageHeader.tsx` and `styles.css` between `27f0678` and `28ae7f9` returned no changes, but the inconsistent crops still do not establish whether this is transient capture/settling or a persistent product defect.

**Expected/current:** full title begins after the leading lane. The screenshots demonstrate lost leading letters; they do not justify a speculative Finance-specific header fork.

**Smallest next step:** reproduce these two exact routes on the coordinator's already running fixture after fonts and navigation settle; capture the header and measure the title/leading bounds. If it persists, correct the shared layout/settling owner, retaining `wrapTitle` and existing overflow behavior. If final settled captures are clean, close this finding as a capture artifact rather than changing unrelated normal pages.

**Verify:** cold-link, enter from comparison/list, Back, open/close Help, then recheck at 390 px. Confirm title starts and full text as well as Help/Back targets. This is an evidence-limited frontend finding; no backend or native changes.

## No-change decisions and boundaries

- **No page-specific structural change recommended:** `receipt_duplicate`, `receipt_history`, `receipt_xero_sent`. They still inherit L04-003's shared control correction; no page is claimed wholly free of shared renderer findings.
- **Keep these owning page surfaces:** `duplicate_compare`, `duplicate_history`, `duplicates`, `receipt_match`, the three receipt/result/history pages above. Short content is allowed; do not add metrics, cards or artificial density to fill whitespace.
- Keep the two-document comparison's desktop columns and phone stack. Keep the four-event timeline. Keep the existing warning, status pills, conditional Back/kept-receipt destinations and negative transaction sign.
- Do not add pagination to the tiny lists/comparisons in this tranche. Existing Finance tables already use `DataTable`; these read-only fact comparisons are legitimate exceptions to navigable record disclosure.
- Shared Help/global automatic assistant/WebMCP, selected-team/view-only boundaries, superuser rollout, the flat icon menu and authored financial outcomes remain owned contracts. The review requests no extra capability, permission, provider connection or money posting.
- The already removed mock/prototype banner, reset controls and catalog must stay removed. Only the surviving embedded image announcement is flagged here. No review-index route is part of this assignment.

## Verification limits and coordinator follow-up

This was source plus existing-image review on Windows. It did not launch a browser, click controls, authenticate, run providers, or exercise a modified product revision. The verification paths above are acceptance work for the coordinator after implementation, not claims that this reviewer ran them. No tests/builds/typechecks or native work ran, as requested for this bounded review.

Source inspection covers every assigned desktop and phone node tree, including conditional decision-history/kept-receipt/Back branches. Images cover the supplied initial state only: recorded duplicate vs separate decisions, ready/linked alternate destinations, actual invalid submissions, keyboard-open dialog states and recovery after actions were not visually exercised. Their source visibility must be preserved, and functional auditors retain outcome ownership.

At the evidence inventory on **2026-11-07 at 20:58:24 UTC**, **A did not exist**. Consequently copy-cleaned final full-scroll visual verification remains missing for **all 11 IDs at both widths** (all intended `A/<id>-1280-*.png` and `A/<id>-390-*.png` segments; the final segment count is unknown until A's results index exists). No assigned B segment was missing. The focused presentation-copy results list none of this tranche's IDs and cannot fill that gap; its on-disk `revision` was `48d9b5669a80b4093166f7033f04d6483b493bee`, so it was not relabelled as 28ae evidence.

Recheck the available A index before integrating this report and inspect any newly available assigned segments. The coordinator should verify final controls/dialogs and the two cropped headers with matched base/final desktop and phone evidence. This report alone does not satisfy implementation or final rendered-flow completion.
