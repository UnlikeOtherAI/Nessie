# Finance layout review 03 — receipt currency and lines

The ten assigned pages are readable at 1280 and 390 pixels. The main changes are to use Nessie's field/error and action contracts, make the three small add/correction tasks dialogs, and present receipt lines as records with a clear edit doorway. The three Ready pages need no new sections or page restructuring. No backend work or financial calculation is requested.

## Ownership, revisions and evidence

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-88904bee`.
- Reviewer branch at handoff: `t3/receipt-currency-lines` (initial T3 label: `t3/88904bee`); initial HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. This supplied checkout is newer than the stated product base; it was not reset or switched by the reviewer.
- Product base: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Copy-cleaned Finance source reviewed: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read with `git show` from `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`. Mutable integration files were not used as product evidence.
- Both authored JSON variants of every assigned screen were parsed from that exact commit. Image payloads were omitted from text output. These ten screens have no main-content image nodes, so there is no embedded-image copy cleanup in this tranche.
- Canonical Nessie components were read from the review worktree at its initial HEAD. Their source locations below refer to that revision; Finance renderer locations refer to `28ae7f9`.
- Review host: Windows Maxis. No dependencies, compiler, server, database, browser sweep, native build or provider operation was started. This is source and supplied-image review, not an interaction-test pass.
- Only this report is intended for commit. Selective source summaries live outside Git at `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\03-receipt-currency-lines`.

Evidence prefixes used in the page matrix and findings:

| Prefix | Exact directory | Revision and use |
| --- | --- | --- |
| S | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after` | `27f06782de29deee515d89f23780045abce49250`; prior shared-Help capture. The coordinator reports Finance renderer/data/sidebar/en-GB copy unchanged through `edfd196`; shell geometry differs from the new capture set. |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before` | Coordinator-labelled source `edfd19611e5fc4f5a8ca204300c59ac8f636d802`; new full-scroll capture. |
| A | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after` | Intended source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; availability is recorded under limitations. |

Every image named in S and B below was opened individually with `view_image`; there was no representative-page sampling. B's partial manifest lists one segment, `scrollTop: 0`, for each assigned layout. Its measured body height equals total scroll height: 847 pixels for all twenty layouts except `receipt_precision_error` at 390, which is 839 pixels. Thus no lower B segment was skipped. Those measurements supplement the visual inspection; they are not its substitute. The partial manifest has no revision field in these records, so B's revision attribution comes from the coordinator's capture contract.

Old banners, reset/catalog links and prototype-state shortcuts visible in S/B are excluded from findings: the committed presentation removes them. They must stay removed. B's desktop sidebar is a fixture skeleton; it does not verify final menu rendering. S shows the prior flat icon menu, but this report does not claim that proves the final shell pixel for pixel.

## Canonical source comparison

| Concern | Actual Nessie example and contract | Application and legitimate exception |
| --- | --- | --- |
| List composition | `admin/src/pages/comms/CommsContactsPage.tsx:256` builds `ListToolbar`; `:325` owns a flex page and `ScreenHeader`; `:371` owns `PageBody`; `:408` places `PaginationFooter` in the sibling `PageFooter`. `admin/src/components/shared/ListToolbar.tsx:40` owns the wrapping search/filter/count row. | Use this for a record list. None of these ten pages needs a search bar or pager merely for consistency. |
| Table records and disclosure | `admin/src/components/shared/DataTable.tsx:35` defines column alignment; `:98`/`:103` expose row opening and its labelled disclosure; `:306`–`:375` implement opening, keyboard behavior and the trailing chevron; `:338` right-aligns numeric columns with tabular figures. `stackBelowSm` is documented at `:123`–`:130`. | The `receipt_lines` collection should have a compact record representation. A single existing row still needs no paging. A fixed known line editor is a legitimate form; it should be the edit surface rather than the entire collection presentation. Do not turn source documents, charts or financial editors into generic tables. |
| Body, sections and footer | `admin/src/components/shared/PageBody.tsx:30`–`:46` owns the scroller and gutter; `:51`–`:60` owns the non-scrolling footer; `:86`–`:106` owns frameless `Section`. | Finance already uses the body and frameless sections correctly. Keep these; do not add card wrappers. If a future list really pages, its pager goes outside this scroller. |
| Pagination | `admin/src/components/shared/PaginationFooter.tsx:53`–`:57` suppresses a one-page default-sized pager. `docs/standards/design-system.md:782` defines footer ownership. | No pagination change is warranted in this tranche, including the one Paper line. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:71`–`:94` composes `FieldLabel`, deterministic descriptions and `FormFieldError`; `FormControls.tsx:55`–`:85` carries the shared class and accessibility context into inputs/selects; `FormFieldError.tsx:50`–`:59` renders the small announced error. | Reuse these for the sixteen distinct editable fields/selects in this tranche. `type="text"` remains legitimate for authored currency strings; adoption must not introduce rounding or arbitrary financial calculation. |
| Actions | `admin/src/styles.css:8774`–`:8856` owns shared field, select, button and focus treatment. `admin/src/components/shared/FormActions.tsx:5`–`:14` and `:33`–`:44` put Cancel before the rightmost primary submit. | Finance's raw field/button classes bypass this contract. Changing classes is enough; no new Button abstraction is needed. Authored review/Save decisions remain explicit, rather than being converted to settings autosave. |
| Compact add/edit task | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60`–`:89` hosts the existing record form in shared `Dialog`, with dismissal tied to pending state. `Dialog.tsx:154`–`:185` owns the overlay, portal and labelled dialog; `:227`–`:230` offers scrolling body/fixed footer. | Four fields for one receipt line, or one amount correction, fit this pattern. They need a form dialog, not a confirmation-only prompt. Retain their authored outcomes and route/back contracts. |
| Confirmation | `admin/src/components/shared/ConfirmDialog.tsx:72`–`:113` focuses Cancel and uses shared cancel/confirm actions. | Suitable for an irreversible yes/no decision, not these editable precision-correction forms. No new confirmation step is requested. |
| Larger detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147`–`:157` owns header and body; `:186`–`:214` keeps tabbed context and the existing `CrmRecordForm` on a full page. `CrmRecordForm.tsx:190`–`:217` owns its fields and save feedback. | Keep the receipt's owning detail and Line items tab as pages. Full receipt/invoice editors with source comparison, multiple sections and context are not candidates for a tiny popup. |
| Header and Help | Finance `FinanceMockScreen.tsx:87`–`:105` uses one `ScreenHeader`, authored Back and `PageBody`; `FinanceHelpLayout.tsx:8`–`:12` contributes to the shared rail. `docs/navigation/deep-links-and-headers.md:134` and `docs/navigation/overlays.md` define the shared owners. | This is already the right framework. Keep the one Help/global automatic assistant/WebMCP system. A dialog uses the existing overlay owner and shared Help integration; do not create a Finance help panel or dispatcher. |

Read standards: `AGENTS.md`, `skills/ui-design/SKILL.md`, `docs/standards/design-system.md`, `docs/design-system/catalog.md`, `docs/navigation/overview.md`, its header/overlay chapters, `docs/navigation/native-shell.md`, and both the review checkout and copy-cleaned `docs/testing/finance-mock.md`. Unslop was fetched from `UnlikeOtherAI/nessie-skills` through `gh api` and applied to this report. No subdelegation was used.

## Page-by-page disposition

`S id-1280.png / id-390.png` and `B id-1280-0.png / id-390-0.png` below identify exact files under their prefixes. Each row covers its own desktop and phone layout. Main-content IDs are identical between authored variants unless a separate phone ID is given.

| ID / title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict and proposed owner | Create/edit decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `kwd_precision_error` — Kuwait supplies · check amount | S `kwd_precision_error-1280.png`; B `kwd_precision_error-1280-0.png`, only segment 0 | S `kwd_precision_error-390.png`; B `kwd_precision_error-390-0.png`, only segment 0 | One warning, one neutral-looking field and a stretched recovery action. All content fits. Use `FormField` + `Input`, a compact `Dialog`, canonical action treatment and the receipt icon. | Dialog: one amount and one correction decision. | L03-001, L03-002, L03-003, L03-005 |
| `receipt_fx` — Eurotrain · ET-432 | S `receipt_fx-1280.png`; B `receipt_fx-1280-0.png`, only segment 0 | S `receipt_fx-390.png`; B `receipt_fx-390-0.png`, only segment 0 | Status, date, EUR total, category, missing-rate warning and two actions are readable. Warning belongs next to the decision; keep it. Adopt shared fields/actions, preserve the independent rate-review doorway. | Page: existing document review with a separate reporting-rate decision. | L03-002; composition passes |
| `receipt_fx_ready` — Eurotrain · ET-432 | S `receipt_fx_ready-1280.png`; B `receipt_fx_ready-1280-0.png`, only segment 0 | S `receipt_fx_ready-390.png`; B `receipt_fx_ready-390-0.png`, only segment 0 | Ready badge, amount/category/link state and conversion explanation form a short readable result. Keep this composition and the authored return. Canonical styling of its button follows the shared adapter fix. | Not applicable: readback/result, no editor. | L03-002 only; no page-specific restructuring |
| `receipt_jpy` — Tokyo Stationery · amount review | S `receipt_jpy-1280.png`; B `receipt_jpy-1280-0.png`, only segment 0 | S `receipt_jpy-390.png`; B `receipt_jpy-390-0.png`, only segment 0 | Status and two labelled fields align, and prose wraps. Use shared fields with currency guidance attached to Total. Copy-cleaned source removes the prototype-state section but leaves its preceding divider. | Page: owning document review; precision recovery is the small dialog. | L03-002, L03-006 |
| `receipt_jpy_ready` — Tokyo Stationery · ready | S `receipt_jpy_ready-1280.png`; B `receipt_jpy_ready-1280-0.png`, only segment 0 | S `receipt_jpy_ready-390.png`; B `receipt_jpy_ready-390-0.png`, only segment 0 | Clear short Ready result; 1200 JPY and unlinked state wrap cleanly. Keep status/readback/return; no additional card, table or metrics. | Not applicable: readback/result. | L03-002 only; no page-specific restructuring |
| `receipt_kwd` — Kuwait Supplies · amount review | S `receipt_kwd-1280.png`; B `receipt_kwd-1280-0.png`, only segment 0 | S `receipt_kwd-390.png`; B `receipt_kwd-390-0.png`, only segment 0 | Same sound review hierarchy as JPY; three decimal places stay readable. Use shared fields and attach guidance to Total. Removed prototype section has a source-inferred orphan divider. | Page: owning document review; precision recovery is the small dialog. | L03-002, L03-006 |
| `receipt_kwd_ready` — Kuwait Supplies · ready | S `receipt_kwd_ready-1280.png`; B `receipt_kwd_ready-1280-0.png`, only segment 0 | S `receipt_kwd_ready-390.png`; B `receipt_kwd_ready-390-0.png`, only segment 0 | Clear short Ready result; 12.345 KWD retains precision and fits. Keep the existing composition and authored return. | Not applicable: readback/result. | L03-002 only; no page-specific restructuring |
| `receipt_line_new` — Add receipt line | S `receipt_line_new-1280.png`; B `receipt_line_new-1280-0.png`, only segment 0 | S `receipt_line_new-390.png`; B `receipt_line_new-390-0.png`, only segment 0 | Four controls and one consequence sentence fit, but opening a separate full page replaces the receipt context for a small task. Use the shared line form in `Dialog`, with canonical fields and footer actions. | Dialog: description, quantity, unit price, tax treatment. | L03-002, L03-003 |
| `receipt_lines` — OfficeLab · line items | S `receipt_lines-1280.png`; B `receipt_lines-1280-0.png`, only segment 0 | S `receipt_lines-390.png`; B `receipt_lines-390-0.png`, only segment 0 | Shared tabs and frameless section are sound. Collection currently opens as the Paper edit form; four stacked fields separate the item identity from its totals on phone. Use one shared record row/list with disclosure to the existing line form; retain page, totals and source comparison. | Page for the tab/collection; dialog for one line's add/edit. | L03-002, L03-004 |
| `receipt_precision_error` — Tokyo Stationery · check JPY amount | S `receipt_precision_error-1280.png`; B `receipt_precision_error-1280-0.png`, only segment 0 | S `receipt_precision_error-390.png`; B `receipt_precision_error-390-0.png`, only segment 0 | Title wraps fully on phone. One warning, one neutral-looking invalid field and a stretched correction action fit without clipping. Use the shared field error and a compact correction dialog. | Dialog: one amount and one correction decision. | L03-001, L03-002, L03-003 |

## Ranked findings

### L03-001 — Precision errors do not identify their invalid field

Priority: high. Affects both widths of `kwd_precision_error` (`alert_3497`, `input_3498`, recovery `button_3499`) and `receipt_precision_error` (`alert_2444`, `input_2445`, recovery `button_2446`).

The screenshots show a general amber warning above an ordinary neutral field. The input itself has no error treatment. This is confirmed in `MockFields.tsx:15`–`:26`: labels are associated, but no `aria-invalid` or error description is supplied. `MockNodes.tsx:47`–`:51` correctly renders the general Notice, which is useful context but does not establish field ownership. Expected: the shared invalid field treatment and a small error immediately below the amount, announced and associated with that control, as in `FormField.tsx:73`–`:89` and `FormControls.tsx:59`–`:64`.

Evidence: `B\kwd_precision_error-1280-0.png`, `B\kwd_precision_error-390-0.png`, `B\receipt_precision_error-1280-0.png`, `B\receipt_precision_error-390-0.png`; S equivalents agree.

Smallest frontend fix: map these exact authored error states to `FormField error` in the presentation adapter, keeping the original text value and contextual original-amount explanation. Do not infer errors by regex over financial prose. Possible short field messages are “Enter no more than three decimal places.” and “Enter a whole number of yen.” The existing sample correction must not silently round. This needs no API, precision engine or new money behavior.

Verify: reach each authored precision-error state through the supported ordinary flow once available, inspect its error association, use the existing correction, inspect the valid review and its Ready result. Also leave without correction and reopen; ensure no successful correction is claimed. Do not reinstate an “Invalid precision” prototype shortcut to make this test reachable. Interaction behavior was not exercised by this review.

### L03-002 — Fields and actions bypass the shared control contract

Priority: medium. The root is `MockFields.tsx:11`–`:27` and `MockNodes.tsx:29`–`:38`, rather than ten separate page implementations. All ten pages contain bespoke body/context buttons. Seven pages also contain editable fields. This is actual duplication of control behavior and styling, not merely repeated use of canonical CSS.

Exact financial fields/actions affected in both variants:

| Screen | Field IDs | Main action IDs |
| --- | --- | --- |
| `kwd_precision_error` | `input_3498` | `button_3499` |
| `receipt_fx` | `input_1992`, `select_1993` | `button_1995`, `button_1996` |
| `receipt_fx_ready` | None | `button_2001` |
| `receipt_jpy` | `input_2013`, `input_2014` | `button_2016` |
| `receipt_jpy_ready` | None | `button_2021` |
| `receipt_kwd` | `input_2003`, `input_2004` | `button_2006` |
| `receipt_kwd_ready` | None | `button_2011` |
| `receipt_line_new` | `input_336`, `input_337`, `input_338`, `select_340` | `button_342`, `button_343` |
| `receipt_lines` | `input_324`, `input_325`, `input_327`, `input_328` | `button_332`, `button_333`, `button_334` |
| `receipt_precision_error` | `input_2445` | `button_2446` |

The context buttons affected are desktop/phone respectively: `button_11421` / `button_20351`,`button_20352`; `button_6019` / `button_15269`,`button_15270`; `button_9217` / `button_18367`,`button_18368`; `button_9295` / `button_18436`,`button_18437`; `button_9319` / `button_18457`,`button_18458`; `button_9244` / `button_18391`,`button_18392`; `button_9268` / `button_18412`,`button_18413`; `button_5518` / `button_14811`,`button_14812`; `button_5494` / `button_14790`,`button_14791`; `button_9343` / `button_18478`,`button_18479`, in the same screen order as the table above. These contextual navigation actions retain their destinations.

Visible current differences include native select arrows, larger hand-styled labels/fields on desktop, dark primary body buttons instead of the shared accent role, and full-width standalone Return/correction buttons where the same action inside an authored row is content-sized. `receipt_line_new` also places Save before Cancel (`row_344`), opposite `FormActions`. These controls fit the captured phone, but their focus/invalid styles, density and action order come from a second system.

Evidence: all twenty B images in the matrix; `B\receipt_line_new-1280-0.png` and `B\receipt_fx-1280-0.png` are especially clear. Canonical owner: `FormField.tsx:61`, `FormControls.tsx:55`/`:74`, `FormActions.tsx:33`, `styles.css:8774`–`:8856`.

Smallest frontend fix: render existing values/callbacks through `FormField`, `Input` and `Select`, retaining `finance-${node.id}` and the SDK's observed controls. Apply `.admin-button` and its existing role modifiers; use `FormActions` for actual form commits with Cancel before the primary action. Keep contextual navigation beside the data it acts on. Use content-sized standalone actions on desktop, while retaining coarse-pointer 44px targets and sensible phone wrapping. Keep the EUR missing-rate Notice and authored explicit review/Save outcomes. Attach `paragraph_2005` / `paragraph_2015` currency guidance to their Total fields; no storage explanation is needed to enter an amount.

Verify: focus and edit all sixteen distinct controls at both widths; inspect select menus, keyboard focus, touch targets and wrapped labels. Save/Cancel the line form; check amount review and rate-review actions still lead to their prescribed outcomes. Recheck Help and WebMCP observed references after primitive adoption. This is frontend-only; no backend blocker.

### L03-003 — Three compact tasks use full-page editing surfaces

Priority: medium. Affects `receipt_line_new` / `m_receipt_line_new` (`input_336`–`input_338`, `select_340`, `paragraph_341`, `row_344`, `button_342`, `button_343`) and the two precision states named in L03-001. Header rows are `row_5502` / `row_14797`, `row_11405` / `row_20337`, and `row_9327` / `row_18464`.

The screenshots show four controls for adding one line, or one control for correcting one amount, occupying a full route with the receipt context gone. These tasks each have one small, bounded decision. Expected: the shared dialog over the receipt/Line items context, as in `CreateCrmRecordDialog.tsx:60`–`:89`, with `Dialog.tsx:227`–`:230` keeping actions reachable if the phone body scrolls. An amount field makes this `Dialog`, not `ConfirmDialog`.

Evidence: `B\receipt_line_new-{1280,390}-0.png`, `B\kwd_precision_error-{1280,390}-0.png`, `B\receipt_precision_error-{1280,390}-0.png`; S equivalents agree. These brace expressions name each of the two files, not extra captures.

Smallest frontend fix: reuse one line form in a shared Dialog for add/edit, and one compact correction form for the authored precision states. Preserve the source control IDs, fixed sample outcomes, ordinary authored routes and Back destinations. Closing/Cancel/Escape should use the navigation/overlay owner and restore the caller; a cold route needs an explicit supported parent, not a bespoke history guess. Keep one shared Help/automatic assistant doorway with modal ownership. New Nessie shell labels must use all seven locales; imported approved financial copy can stay English.

Verify: `receipt_review` → Line items → Add line; Save returns to the authored line result, Cancel and Escape return without losing the existing receipt context, and reopening has the supported state. Check both correction dialogs' recovery actions, Back, direct-route opening and a short phone viewport with the keyboard. Do not convert the owning receipt or invoice editor to a tiny popup. No API or financial behavior is added.

### L03-004 — The Line items collection is presented only as an expanded edit form

Priority: medium. Affects `receipt_lines` / `m_receipt_lines`: `tab_bar_323`, `section_330`, `grid_326`, `grid_329`, fields `input_324`, `input_325`, `input_327`, `input_328`, totals `paragraph_331`, actions `row_335` / `button_332`–`button_334`.

Current: the tab immediately displays Paper's four editable controls, then totals, Save, Add and Compare original. The phone stacks all four fields, so reviewing one record and editing it are the same large surface. There is no record row or disclosure to distinguish that task. The tab strip itself fits and the frameless Section avoids nesting; those aspects pass.

Expected: a compact shared `DataTable` or `RowList` record naming Paper, its authored quantity/amount/tax information and a trailing disclosure, opening the same line editor. `DataTable.tsx:98`–`:104`, `:306`–`:375` supplies the row-open contract; `PageBody.tsx:86` supplies the surrounding unframed section. For one line, no search, filtering, sorting, count dashboard or pagination is justified. Numeric table cells should use the shared right alignment, and the phone must retain labels instead of squeezing financial columns.

Evidence: `B\receipt_lines-1280-0.png` and `B\receipt_lines-390-0.png`, with all content visible; S equivalents agree. The generic authored `section` path at `MockNodes.tsx:60`–`:70` cannot infer a record model. This requires an explicit receipt-line presentation, not a global rule that turns every Section into a table.

Smallest frontend fix: adapt this one known Paper record to shared row presentation, retaining its existing four editable fields in the line dialog, current totals, Add line, Compare original and explicit Save line items outcome. Keep the Line items tab as a full page; source comparison remains its existing viewer route. Do not add arbitrary line persistence or recalculate totals as part of this layout work.

Verify: reach the tab from receipt review, open Paper by pointer and keyboard, edit/recover through the existing form, add/cancel a line, compare the original and return, then use the authored Save line items action. Confirm the one-row collection has no pager and remains legible at 390. Frontend-only; any arbitrary financial editing/persistence requirement would be outside this review.

### L03-005 — KWD correction changes the receipt's icon to a generic money mark

Priority: low. Affects `kwd_precision_error` / `m_kwd_precision_error`, authored icon `icon_11404` / `icon_20336`.

Current screenshots show a circled money mark in the header, while `receipt_kwd` uses the receipt/document mark. `FinanceMockScreen.tsx:90` chooses the icon by `screenId.startsWith('receipt')`; this receipt state does not share that prefix. The authored node still says `name: 'receipt'`. Expected: one receipt identity throughout review/correction, rendered through the existing `Icon` library, not another header or icon system.

Evidence: `B\kwd_precision_error-1280-0.png`, `B\kwd_precision_error-390-0.png` compared with `B\receipt_kwd-1280-0.png`, `B\receipt_kwd-390-0.png`; S agrees.

Smallest frontend fix: choose the existing receipt glyph from explicit screen/owning-surface metadata or the structural authored header icon rather than this prefix default. If L03-003 turns correction into a Dialog, retain receipt identity on its owning page and do not introduce an extra page header inside it. Verify valid review → correction → recovered review at both widths. No scope conflict or backend work.

### L03-006 — Removed prototype selectors leave their separator in the presentation

Priority: low; source-inferred until copy-cleaned images are available. Affects `receipt_kwd` / `m_receipt_kwd`, `divider_9240` / `divider_18387` immediately before removed `section_9242` / `section_18389`, and `receipt_jpy` / `m_receipt_jpy`, `divider_9291` / `divider_18432` immediately before removed `section_9293` / `section_18434`.

`mock-presentation.ts:7`–`:13` removes the exact prototype-only section but retains its preceding divider. The B captures show the rule as the boundary to that former group; the committed cleaned tree would leave a bottom rule without a following section. The cleanup itself is correct and the selector must not return.

Smallest frontend fix: remove the explicitly owned separator together with each excluded template group, or prune the resulting empty trailing group in the presentation adapter. Do not strip meaningful financial dividers globally and do not mutate generated JSON. Verify copy-cleaned `receipt_jpy` and `receipt_kwd` at both widths: Mark ready should end the review content with no empty reviewer section/rule. This is a minor frontend cleanup, not a blocker to the actual currency review.

## Passes, boundaries and remaining verification

- No page-specific restructuring is requested for `receipt_fx_ready`, `receipt_jpy_ready` or `receipt_kwd_ready`. Their status/readback/return composition passes at both widths; shared button adoption is the only mapped finding. Because L03-002 affects every page through the common renderer, no page is entirely exempt from that shared change.
- `receipt_fx`'s warning and two paths remain useful: missing reporting conversion must not remove the ability to finish the EUR document review. This is a presentation observation, not a claim that the financial flow was executed.
- Across all twenty inspected layouts, titles and labels remain readable; the long JPY correction title wraps, fields align, actions are visible, no nested card framing was found, and no horizontal clipping was observed. Existing desktop two-column input groups and the phone's stacked controls are legitimate responsive variants.
- Keep the shared one-header/Help/global assistant/WebMCP owners, authored Back, selected-team/view-only boundaries and superuser rollout. No duplicate identity storage, API, backend, real provider operation, money posting or native work is proposed. Permission enforcement and full financial completeness remain with the benchmark auditors.
- No pagination is warranted on any assigned page. A later genuinely paged collection must use `PaginationFooter` in `PageFooter` outside `PageBody`; tiny lists do not get dead paging controls.
- Removed mock announcements, resets, catalog links and prototype-state doorways are not unresolved defects in this report and must not be restored. No new speculative UI or arbitrary financial computation is requested.

At this report's evidence checkpoint, **10 actual pages / 20 authored layouts / 40 individual images** were visually inspected: 20 S images and all 20 available B segments. No lower B segments were absent or skipped. All ten copy-cleaned A desktop/phone layouts were not yet available, so this review does not claim final-current visual approval. The missing set is `kwd_precision_error`, `receipt_fx`, `receipt_fx_ready`, `receipt_jpy`, `receipt_jpy_ready`, `receipt_kwd`, `receipt_kwd_ready`, `receipt_line_new`, `receipt_lines`, `receipt_precision_error`, each at 1280 and 390; expected segment `0`, with any further segments unknown until that capture manifest is published. None of the focused presentation-copy images covers these ten pages.

The final handoff must state the report commit and remote push result. No product files, generated data, shared documentation, other review files, PRs, merges or watches belong to this tranche. The coordinator owns implementation, interactive recovery checks, current rendered verification and integration.
