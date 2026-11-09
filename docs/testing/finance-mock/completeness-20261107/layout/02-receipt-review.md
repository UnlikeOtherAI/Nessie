# Receipt review layout audit — group 02

All 21 assigned pages need some shared-renderer work. The main fixes are the
receipt pager, compact confirmation surfaces, shared controls, and phone fact
summaries. Keep manual entry, reviewed-receipt editing and source comparison as
pages. Their content is too substantial for a small dialog.

This is a source and existing-image review, not a functional benchmark or a
claim that the final implementation has passed browser journeys. No product,
authored-data, API, backend, provider or native files were changed.

## Ownership and revisions

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-686b809d`.
- Branch: `t3/finance-receipt-layout-review` (T3 renamed the initial
  `t3/686b809d` branch in this same assigned worktree).
- Base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Assigned product base: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Current reviewed Finance source: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`,
  read with `git show` from the coordinator integration repository. No mutable
  integration working file was treated as the final source.
- Review host: Windows Maxis. Only source reads, image decoding/contact sheets,
  report writing and Git operations ran here. No installation, build, test suite,
  browser sweep or server was started.
- Read the requested AGENTS, UI design skill, design standard/catalog, navigation
  overview, page/scroll, overlays, header and native-shell contracts, Finance
  guide, and the fetched Unslop skill. The older local Finance guide mentions the
  retired catalog/reset; the explicit assignment and committed cleanup take
  precedence. Do not restore them.

## Evidence and limits

Evidence abbreviations below are absolute external directories, not Git assets:

- **B**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`.
  Final manifest source `edfd19611e5fc4f5a8ca204300c59ac8f636d802`;
  capture-harness revision `4ecd9d758e0b87b871e4961e3c43192e6f866401`.
  Viewed every available assigned segment: **24 desktop + 28 phone = 52 images**.
  Final `results.json` supplies scroll offsets/dimensions and those two distinct
  revisions. Harness revision is not the rendered product source revision.
- **H**: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`.
  Source `27f06782de29deee515d89f23780045abce49250`. Viewed all **21 assigned
  `-390.png` first-fold images**, paired with B desktop segment 0. These older
  images support initial layout comparison, not pixel-perfect current-shell
  claims. The coordinator reports Finance renderer/data/sidebar/en-GB parity
  through edfd; this review does not turn that into current-shell verification.
- **A**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`.
  Coordinator-attributed source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`.
  Viewed **all 22 available desktop segments**, individually with `view_image`:
  segment 0 for every assigned page and segment 1 for receipt_review. The
  copy-cleaned captures confirm the remaining desktop findings; banner/catalog/
  reset cleanup is present. No assigned phone images or final after manifest
  were available at the cutoff. Source attribution is from the assignment;
  the in-progress partial manifest has no per-record source revision.
- **R**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\02-receipt-review`.
  The 21 `*-initial-pair.png` sheets retain the full 1280/390 source resolution.
  Seven `before-phones-0.png` through `before-phones-6.png` sheets retain each
  phone image at 390 px and label its filename. All were viewed with
  `view_image`. Dense form endings were also opened individually, as were all
  three extra desktop segments. The current embedded SVG was decoded/rendered
  without changing it and inspected separately.

Total distinct screenshots visually inspected: **95** (52 B + 21 H + 22 A), covering
**21 pages / 42 desktop-and-phone layouts**. Contact sheets and repeated
individual opens are not counted again. One decoded current source image is
additional asset evidence, not a screenshot. B reports no horizontal overflow
for the 42 assigned layouts; visual review found no clipped row amounts or
unreachable form endings in those captures. Keyboard focus, live clicks, soft
keyboard layout, theme variants and current phone after-state rendering were
not exercised by this review. Proposed checks below are handoff criteria, not
tests already performed.

Ignore the now-removed mock banner, reset, catalog link and prototype-state
shortcuts visible in B/H. Do not count their removal as a remaining fix. The
receipt-image wording in L02-004 is separate and persists in the committed source.

## Canonical source comparison

Line numbers below refer to committed source at **28ae7f94a73a8b2800e1033e348d0b7837ee99d8**.
Where local source differed (Dialog, ConfirmDialog, ProjectGeneralSection), the
committed version was read again. These are actual current consumers/contracts,
not recollections of how Nessie usually looks.

| Job | Canonical source and evidence | Use here / legitimate exception |
| --- | --- | --- |
| Normal list shell | `admin/src/pages/comms/CommsContactsPage.tsx:266` supplies `ListToolbar`; `:327` owns `ScreenHeader`; `:371` opens `PageBody`; `:408` opens sibling `PageFooter`, with `PaginationFooter` at `:410`. | Same shell for Receipts. Do not copy Contacts' CRM authority or API behavior. |
| Record table | `admin/src/components/shared/DataTable.tsx:164`; column descriptors start at `:32`; trailing disclosure contract at `:98` and button at `:355`. `admin/src/components/features/comms/contacts/ContactsTable.tsx:159` folds secondary fields when narrow and `:200` uses the shared table. | Master receipt lists may use DataTable with a main identity cell and folded secondary data. Existing authored receipt record rows can also remain list-shaped using RowList; no forced extra columns. |
| Non-tabular records | `admin/src/components/shared/RowList.tsx:49` owns the frame; `:211` defines `Row`; `:275` supplies its compact subtitle. | Small receipt queues and linked-transaction records suit RowList/Row with explicit chevron. Checkbox selection is not a disclosure and must not gain a fake chevron. |
| Scroll/footer | `admin/src/components/shared/PageBody.tsx:30` owns the body; `:51` defines `PageFooter`. `admin/src/components/shared/PaginationFooter.tsx:38`, `:57`, `:82`, `:107` own the pager, single-page suppression, page position and optional page-size control. | Page 1/2 receipt routes require the shared footer outside the scroller. Tiny queues, filtered three-row lists and four reviewed facts need no pager. Fixed authored sample pages must not get a size selector that promises unauthored results. |
| Inputs and errors | `admin/src/components/shared/FormField.tsx:61` associates label/help/error; `:83` supplies field context. `admin/src/components/shared/FormControls.tsx:55`, `:74`, `:90` supply Input/Select/Textarea and inherited invalid/described-by semantics. | Replace bespoke Finance field geometry with the actual shared controls. Keep current local values and authored outcomes; do not introduce arbitrary amount calculations. |
| Compact creation | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses Dialog, `:66` selects lg, `:69` reuses the one record body. | Bounded selection/category/filter tasks should reuse a dialog body, rather than duplicate a second screen implementation. |
| Confirmation / leave guard | `admin/src/components/shared/Dialog.tsx:154` uses the overlay owner; `:168` portals; `:177` supplies dialog semantics; `:226` splits scrolling body/fixed footer. `admin/src/components/shared/ConfirmDialog.tsx:66` initially focuses Cancel and `:93` applies destructive styling. | Receipt deletion fits ConfirmDialog. The three-choice unsaved guard needs Dialog, since ConfirmDialog has two actions. Preserve shared Back/Escape/focus ownership and the Help/assistant doorway. |
| Large editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` owns its header, `:157` body, `:186` detail tabs and `:214` form; `admin/src/pages/project/ProjectSettingsPage.tsx:63` uses PageBody and `:88` switches substantive sections. `admin/src/pages/project/settings/ProjectGeneralSection.tsx:108` uses Section/FormField/Input with explicit error at `:110`. | Receipt review and ten/eleven-field receipt editors belong on pages. Keep the source comparison, tabs and authored Save/Mark ready semantics; copying autosave from unrelated settings would change the requested flow. |
| Named facts | `admin/src/components/shared/KeyValueList.tsx:43` renders a real dl; `:47` supports label-over-value grid; `:65` owns rows. `admin/src/components/features/apps/AppOverviewTab.tsx:77` is a production consumer. | Four reviewed facts need a shared fact summary rather than repeated table-header prose. No nested Card and no pagination. |
| Actions / empty states | `admin/src/components/shared/FormActions.tsx:29` owns alignment/destructive separation; `:79` supplies successful form feedback. `admin/src/components/shared/EmptyState.tsx:50` owns title/copy/action composition. `docs/standards/design-system.md:683` names shared button colors. | Body and header buttons must use the same semantic classes. Empty-state actions belong with their prompt. Ordinary informational paragraphs and original-document imagery may retain feature composition. |

Finance already uses one `ScreenHeader`, `PageBody`, Section, TabBar, shared Help,
Notice, Pill and touch Checkbox. Preserve those owners. The defects are the
remaining bespoke button/field/record composition and ownership of small tasks;
they do not justify another header, rail, modal framework or financial backend.

## Ranked findings

### L02-001 — P1: body controls lose the shared action hierarchy and destructive tone

**Affected:** all 21 assigned screens' authored body buttons, specifically
`receipt_delete/button_393`, `bulk_category/button_552`,
`receipt_manual/button_320`, `receipt_review/button_302`,
`receipt_edit_ready/button_387`, and the page-specific actions mapped below.
The financial body IDs are retained in both device inventories.

**Current / expected:** `MockNodes.tsx:29–37` derives a second button style from
primary-versus-everything-else. `variant: danger` on `button_393` becomes the same
neutral outline as Keep receipt. Primary body actions are dark, while the shared
Add receipts header action is accent blue in the same theme. This is visible in
`B\receipt_delete-390-0.png`, `B\receipt_manual-1280-0.png` and
`B\receipts-1280-0.png`. Normal controls share `.admin-button` semantic variants,
including danger, rather than translating every non-primary variant to neutral.

**Smallest fix:** map authored primary/secondary/ghost/danger to the existing
shared button classes in the renderer. Keep the same node IDs, callbacks,
visibility and target routes. Maintain coarse-pointer 44 px targets through the
shared CSS, not a parallel set of colors/radii.

**Verify main/recovery:** open receipts → review → save, then reviewed edit →
Delete. Compare header/body action styling at both widths. Keep receipt,
Escape/Back and reopening must return to the same editor without deletion.
Frontend-only; no provider or money operation is needed.

### L02-002 — P1: receipt pagination scrolls with content and has a different contract

**Affected:** `receipts/row_40` (`button_37`, `text_38`, `button_39`) and
`receipts_page_2/row_64` (`button_61`, `text_62`), desktop and phone.

**Current / expected:** `FinanceMockScreen.tsx:92–102` puts all nodes in PageBody.
The screenshots show a bare Previous/range/Next row after the records, not a
PageFooter. Phone page 1 needs segment 1 to reach it. Page 1's Previous is an
active self-navigation; page 2 lacks the symmetric disabled Next position.
See `B\receipts-390-0.png`, `B\receipts-390-1.png`,
`B\receipts_page_2-1280-0.png`. Canonical: Contacts `:408–421`, PageFooter `:51`,
PaginationFooter `:38–117`, design standard `:784`.

**Smallest fix:** recognize the explicit authored pager nodes and render one
shared PaginationFooter in a sibling PageFooter. Preserve the authored two-page
sample navigation and ranges. Expose Page 1 of 2 / Page 2 of 2 and disable ends.
For these fixed five-row sample pages, use the supported `showPageSize={false}`
until a real size choice has authored outcomes; do not invent a dead 10/25/50/100
control. Keep required viewport-fill/phone clearance in the existing route
framework. Do not add pagination to the tiny queues or filtered list.

**Verify main/recovery:** enter Receipts through Finance, scroll the rows while
the footer stays visible, Next → page 2 → Previous; test authored Back and reload
on page 2 at 1280/390. No duplicate native dock clearance or hidden last row.
No API pagination is requested.

### L02-003 — P1: compact decisions and outcomes occupy full pages

**Affected exact nodes:** `bulk_category/select_551,row_554`;
`receipt_bulk/checkbox_543,checkbox_544,checkbox_545,row_549`;
`receipt_filters/input_65,grid_68,select_69,select_70,select_71,select_72,row_75`;
`receipt_delete/paragraph_391,alert_392,row_395`;
`unsaved_receipt/paragraph_441,row_445`;
`bulk_result/alert_555,row_558`;
`receipt_saved/alert_345,row_348`;
`receipt_deleted/alert_396,button_397`.

**Current / expected:** each uses the universal full page at
`FinanceMockScreen.tsx:87–104`. One category choice or a two/three-way decision
sits above a mostly empty viewport, and leaving the editor to decide about
unsaved changes removes the visible context being protected. The result pages
also spend a full route on a notice and return action. Evidence: each matching
`B\<id>-1280-0.png` and `B\<id>-390-0.png`.

**Smallest fix:** introduce explicit presentation metadata in the shared adapter,
not label/intent heuristics. Use ConfirmDialog for deletion; Dialog for the
three-action unsaved decision; one lg Dialog body for selection, category and
the bounded seven-field filter task. Filters may scroll on phones with their
actions in Dialog's footer. Keep category and result as successive dialog
states, not competing nested modals. Show saved/deleted/partial-bulk outcomes in
the owning editor/list with Notice and the existing continuation choices, or as
the dialog's result state. Preserve all authored outcomes and direct addresses
through the existing route/overlay framework; do not silently drop pages or
their actions. Keep authored Back, global assistant/WebMCP and Help access.

**Exception:** `receipt_manual`, `receipt_edit_ready` and `receipt_review` stay
pages. Ten/eleven fields, source comparison and review tabs are not small tasks.
`receipt_invalid` remains the editor's error/recovery surface, not a tiny alert
that hides the values being compared.

**Verify main/recovery:** selection → category → partial result → unchanged
receipt; filter → apply → clear; edit → delete → Keep/confirm; review → leave →
Keep editing / Save and leave / Discard. At each width check focus trap/restore,
Escape and Back precedence, no covered overlay leaking onto a new route, and
reachable action footer when the phone keyboard is present. No backend work.

### L02-004 — P1: the source receipt image still announces a wireframe

**Affected:** desktop `receipt_review/section_284/image_282`. Phone uses its
compact original-file summary and Compare original control, not this inline
image, so no phone inline-image defect is asserted.

**Current / expected:** `B\receipt_review-1280-0.png` and segment 1 visibly show
“FICTIONAL DOCUMENT · WIREFRAME” in the source receipt. At committed 28ae, its SVG
is byte-for-byte unchanged from edfd (decoded SHA-256
`974d3240e1642dd4adc46b9d5337f232314f844df1d898a7aa63f0d2473063df`). The exact asset
was decoded to `R\receipt-review-current-source.svg`, rendered to
`R\receipt-review-current-source.png`, and visually inspected. Text-copy cleanup
cannot remove text embedded in the image. `MockNodes.tsx:117–119` displays it.

**Smallest fix:** coordinator removes the announcement from the presentation
image while retaining OfficeLab, reference, date, category, net/tax/total and
source access. Keep source-inventory lineage intact under the existing compile
contract; do not restore a banner to explain the asset. This is an image/copy
fix, not a request to change the financial values or introduce a real document
provider.

**Verify main/recovery:** review → original → authored Back at both widths;
inspect the actual rendered receipt and every original-page image used by that
path, preserving legible financial content. Source viewer pages beyond this
assignment are a dependency for the coordinator/owning reviewer, not claimed as
visually reviewed here.

### L02-005 — P2: fields bypass shared geometry and accessible invalid-state wiring

**Affected:** `bulk_category/select_551`; `receipts/input_2`;
`receipt_filters/input_65,input_66,input_67,select_69,select_70,select_71,select_72`;
`receipt_manual/select_306,input_307,input_308,input_309,select_310,input_312,input_313,input_314,select_315,input_316,input_319`;
`receipt_edit_ready/select_374,input_375,input_376,input_377,select_378,input_380,input_381,input_382,select_383,input_384`;
`receipt_review/select_285,input_286,input_287,input_288,select_289,input_291,input_292,input_293,select_294,input_295`;
`receipt_invalid/input_2400,input_2401,input_2402`, both inventories.

**Current / expected:** `MockFields.tsx:11–27` restates input/select styles and
plain label/help markup. The controls have associated labels, but help has no
described-by ID and the authored invalid tax case has no field error/invalid
association. The visible invalid state is only a warning above three ordinary
fields (`B\receipt_invalid-390-0.png`); native select arrows differ from the
shared select treatment. The accessibility absence is a source finding, not a
screen-reader test. Canonical: FormField `:61–106`, FormControls `:55–108` and
ProjectGeneralSection `:108–139`.

**Smallest fix:** use FormField + Input/Select/Textarea with existing runtime
field values and IDs. For the authored invalid amount state, associate the
existing correction information with the tax field and expose the invalid
state through the shared error contract. Do not infer arbitrary financial
validation, calculate tax or change sample outcomes. Search can use ListToolbar
with the existing helper below the whole toolbar so controls share a baseline.

**Verify main/recovery:** tab labels to controls, inspect help/error associations,
open the authored invalid state, correct through its existing action, and use
Clear filters. Check desktop focus styling and phone date/select/touch geometry.
No API validation is required.

### L02-006 — P2: receipt records reimplement the shared list geometry

**Affected containers/records (same financial IDs in desktop and phone):**

- `receipts/section_36`, plus conditional record groups `stack_4448,stack_4461,stack_4474`.
- `receipts_page_2/section_60`.
- `receipt_filtered/section_2907`.
- `ready_queue/section_220,section_4256,section_4268,section_4434,stack_4500`.
- `review_queue/section_204,section_2366,section_2372,stack_4178,section_4428,stack_4487`.
- Linked transaction records: `receipt_ready/section_367` and
  `receipt_ready_linked/section_1794`.

**Current / expected:** `MockNodes.tsx:60–73` renders interactive sections as
role-button flex divs and identity stacks with a fixed gap-4. The disclosure is
present and the values are readable, but title/subtitle spacing and long mobile
record heights differ from RowList/DataTable. The Receipts toolbar also wraps
Select receipts below a helper tied only to the search input. See
`B\receipts-390-0.png`, `B\receipt_filtered-390-0.png`,
`B\review_queue-1280-0.png`, `B\receipt_ready-390-0.png`.

**Smallest fix:** adapt these explicit authored record shapes to one shared
RowList/Row pattern, with identity/subtitle, amount/status trailing lane and
chevron; use DataTable for any list intentionally given comparable columns.
Keep every conditional row and destination. Do not wrap a shared record frame
in another card. Reuse ListToolbar for search/filter/selection controls; put
help below the complete control row. Preserve fully readable status and amount
when the identity wraps at 390. A single linked transaction remains a single
record, not a paginated table.

**Verify main/recovery:** open every row in each assigned list state, then Back
to its original filter/page. Repeat after the existing sample category/ready/
duplicate transitions so conditional rows are not lost. Check keyboard
disclosure and amount/status visibility at both widths. Existing screenshots
show initial states only; those transitions remain coordinator verification.

### L02-007 — P2: phone reviewed facts repeat column headings as prose

**Affected:** `receipt_ready_linked/table_2414` on desktop corresponds to phone
`section_17750,section_17753,section_17756,section_17759` with paragraphs
`17748–17758`. `receipt_ready_unlinked/table_2413` corresponds to phone
`section_14854,section_14857,section_14860,section_14863` with paragraphs
`14852–14862`. These are four facts, not four independent editable records.

**Current / expected:** each phone fact repeats “Field:” and “Reviewed value:”,
with large equal gaps and no semantic label/value pairing. This delays the
linked/unlinked decision below generic table narration. Desktop is readable,
using the actual shared DataTable, and is not a broken financial table.
Evidence: `B\receipt_ready_linked-390-0.png`, `-390-1.png`,
`B\receipt_ready_unlinked-390-0.png`, `-390-1.png`.

**Smallest fix:** one KeyValueList body for Supplier/reference, Category,
Net/tax/total and Tags in both variants; retain all values and the transaction
section below it. Use its wrapping fact layout when narrow, with no nested
frame. Do not invent a second table or pager. Canonical: KeyValueList `:44–94`,
AppOverviewTab `:77`.

**Verify main/recovery:** inspect both ready variants at 1280/390, open linked
transaction and Back, or find a match and return. Ready and the current link
state must remain distinct. No matching logic or backend change is requested.

### L02-008 — P2: form actions and secondary row actions need one composed home

**Affected:** `receipt_manual/row_322`; `receipt_edit_ready/row_390`;
`receipt_review/row_300,row_304`; `receipt_invalid/row_1932`;
`receipt_filters/row_75`; `bulk_category/row_554`;
`review_queue/button_205,button_4170,button_4171`; ready detail actions
`receipt_ready_linked/row_1799,button_2512,button_4221` and
`receipt_ready_unlinked/row_359,button_2514,button_4222`.

**Current / expected:** generic wrapping rows put the primary first/left and
destructive or leave actions beside the submit action. On phone reviewed edit,
Delete becomes a separate ungrouped third line. Review queue repeats its row
doorways as full-width Review OfficeLab/Review Eurotrain buttons after the
list. Ready details stretch standalone secondary actions to the grid width.
See `B\receipt_edit_ready-390-1.png`, `B\receipt_review-390-1.png`,
`B\review_queue-390-1.png`, `B\receipt_ready_linked-1280-1.png`.

**Smallest fix:** use FormActions for form commitments, secondary/cancel before
primary and destructive action in its separate slot. Keep Choose supplier /
View supplier defaults beside the supplier decision rather than among final
save controls. Preserve the explicit queue-review callbacks in the owning row
action slot; do not simply delete authored financial controls. Keep the agent
request with the queue/Xero decision, styled as a secondary shared action.
Back to all receipts has a distinct destination from authored Back to Ready
queue: preserve both, without treating every standalone action as full-width
content. Dialog conversions use their footer rather than a second action bar.

**Verify main/recovery:** keyboard and touch through save/mark-ready/cancel/
delete, explicit per-row review and agent request; inspect long labels wrapping
without changing tab order or overlapping controls. Check discard leaves only
the authored unsaved edits behind. Frontend layout only.

### L02-009 — P2: receipt siblings change icon because their IDs have different prefixes

**Affected:** `bulk_category` (`icon_6122`, phone `icon_15365`), `bulk_result`
(`icon_6146`, phone `icon_15386`), `ready_queue` (`icon_5254`, phone `icon_14577`),
`review_queue` (`icon_5231`, phone `icon_14557`), `unsaved_receipt`
(`icon_5770`, phone `icon_15048`).

**Current / expected:** all author a receipt icon, but
`FinanceMockScreen.tsx:90` chooses fileText only when the route starts with
`receipt`, otherwise credits. The same receipt task therefore changes to a
currency mark on these pages. Visible in each matching B desktop/phone image.
The shared header itself is the correct owner; it should render the authored
entity mark consistently.

**Smallest fix:** resolve the explicit authored header icon through the same
Icon family, rather than route-name prefix. Do not add icons/help/title chrome
inside the body. Identity exceptions remain identities, not generic actions.

**Verify main/recovery:** Receipts → review queue → review → unsaved/Back;
selection → category → result. Check one receipt mark per header on desktop and
phone and unchanged Help/More ownership. No native rebuild.

### L02-010 — P2: first-receipt actions are detached from the empty-state prompt

**Affected:** `receipt_empty/empty_state_223,row_226,button_224,button_225`, both
inventories.

**Current / expected:** `MockNodes.tsx:113–114` draws centered text, followed by a
separate left-aligned action row. The next step is spatially disconnected from
the prompt (`B\receipt_empty-1280-0.png`, `B\receipt_empty-390-0.png`). The
copy and both actions are useful; they need no extra explanatory text.

**Smallest fix:** use shared EmptyState with its action slot containing Add
receipt and Set up email intake. Keep the existing tab/filter position, gutters
and action destinations; no pager, duplicate heading, card nesting or new UI.

**Verify main/recovery:** first receipt → upload / email intake → authored Back
to the same empty state at both widths. No inbox/provider configuration is
claimed or required by this layout fix.

### L02-011 — P2: desktop source comparison stretches its short section vertically

**Affected:** `receipt_review/grid_2321/section_284`, desktop. The phone's
compact Compare original summary is an appropriate separate presentation.

**Current / expected:** in `A\receipt_review-1280-0.png`, the source heading is
near y=287 but the receipt's first printed line starts near y=534. The decoded
source SVG prints its first line at y=35 within a 560-high image, so this is not
all authored white space in the document. The short Section is stretched beside
the much taller Document/Amounts form, leaving a large blank interval above the
source and delaying comparison. Segment 1 confirms the original action and form
endings remain below the fold; this is wasted comparison space, not a claim
that those controls are inaccessible.

**Smallest fix:** give this explicit comparison grid start alignment so the
source Section keeps natural height. `MockNodes.tsx:77–80` currently omits
`items-start` for two-column grids; the split layout immediately above at
`:74–76` already demonstrates that alignment. Retain shared Section
(`PageBody.tsx:93`) and the image's aspect/legibility. Scope the change to
comparison/editor grids, preserving equal-height summary-card grids where
intentional. Do not move the whole editor into a popup.

**Verify main/recovery:** visually compare original totals beside the form at
1280, scroll to Open original and return with authored Back; confirm 390 still
leads with its compact source summary and preserves the form order. No API or
new document-viewer behavior is required.

## Every-page disposition

For B, `1280:0,1` means both exact files `<id>-1280-0.png` and
`<id>-1280-1.png` were viewed; likewise for 390. H means `<id>-390.png` was
also inspected. **Each row additionally has A 1280:0; receipt_review has A
1280:0,1. Each row's A 390 is unavailable at the cutoff.** The table's desktop
verdict was reconfirmed in A, rather than inferred from B. Titles come from the
authored screens; the IDs are exact assignment IDs.

| ID / title | Desktop / phone evidence viewed | Current component/layout verdict → proposed owning pattern | Create/edit presentation | Findings |
| --- | --- | --- | --- | --- |
| `bulk_category` / Change category | B 1280:0; B 390:0; H | One select on a full page; readable at both widths → Dialog + FormField/Select + footer | Dialog; compact batch edit | L02-001,003,005,008,009 |
| `bulk_result` / 2 receipts updated | B 1280:0; B 390:0; H | Clear partial-result warning, oversized route → same dialog result/owning-list Notice with both existing paths | Dialog result / not an editor | L02-001,003,009 |
| `ready_queue` / Ready receipts | B 1280:0; B 390:0; H | Readable one-row initial queue; no pager needed → shared RowList and compact secondary agent action | Not applicable; list page | L02-001,006,009 |
| `receipt_bulk` / Selected receipts | B 1280:0; B 390:0; H | Touch checkboxes fit, but three choices need no dedicated page → bounded selection Dialog preserving all three actions | Dialog; not a large editor | L02-001,003 |
| `receipt_delete` / Delete this receipt? | B 1280:0; B 390:0; H | Accurate consequence, Delete visually neutral, context replaced → destructive ConfirmDialog over editor | Dialog; confirmation | L02-001,003 |
| `receipt_deleted` / Receipt deleted | B 1280:0; B 390:0; H | Useful success notice and return, no page-sized job → owning-list Notice/result state | Not applicable; result | L02-001,003 |
| `receipt_edit_ready` / Edit reviewed receipt | B 1280:0; B 390:0,1; H | Two desktop sections and one-column phone form work; keep warning → page + shared fields/FormActions, separate destructive slot | **Page**; ten-field edit | L02-001,005,008 |
| `receipt_empty` / Receipts | B 1280:0; B 390:0; H | Useful first-step content; actions detached → shared EmptyState action slot inside existing list page | Not applicable; empty list | L02-001,010 |
| `receipt_filtered` / OfficeLab receipts | B 1280:0; B 390:0; H | Three records and current filter readable; no paging problem → RowList with shared filter actions | Not applicable; filtered list | L02-001,006 |
| `receipt_filters` / Filter receipts | B 1280:0; B 390:0; H | Bounded supplier/date/type/source/currency/category form, no record editor → lg Dialog, scrollable body and fixed actions | Dialog; transient query task | L02-001,003,005,008 |
| `receipt_invalid` / OfficeLab · check amounts | B 1280:0; B 390:0; H | Mismatch warning and all amounts readable, no field invalid semantics → editor error surface with FormField error/recovery controls | **Page/editor state**; preserve comparison | L02-001,005,008 |
| `receipt_manual` / Enter receipt details | B 1280:0; B 390:0,1; H | Document/Amounts hierarchy fits desktop and stacks correctly; reason/save reachable below fold → same page, shared field/action contracts | **Page**; eleven-field creation | L02-001,005,008 |
| `receipt_ready` / Harbour Cafe · HC-018 | B 1280:0; B 390:0; H | Status and linked transaction are readable, no need for extra cards/tabs → keep detail page; shared transaction Row and shared actions | Not applicable; detail, not create | L02-001,006 |
| `receipt_ready_linked` / OfficeLab · OL-1082 | B 1280:0,1; B 390:0,1; H | Desktop facts readable; phone repeats header prose, several grid-wide secondary buttons → KeyValueList + linked Row + composed actions | Page; edit doorway continues to large editor | L02-001,006,007,008 |
| `receipt_ready_unlinked` / OfficeLab · OL-1082 | B 1280:0; B 390:0,1; H | Unlinked decision visible and correct; phone facts verbose → same detail page, shared KeyValueList and grouped actions | Page; edit doorway continues to large editor | L02-001,007,008 |
| `receipt_review` / OfficeLab · OL-1082 | B 1280:0,1; B 390:0,1; H | Desktop source beside form needs start alignment; phone correctly offers Compare original before fields; keep page/tabs, fix asset/controls/actions | **Page**; substantial review/editor | L02-001,004,005,008,011 |
| `receipt_saved` / OfficeLab · OL-1082 saved | B 1280:0; B 390:0; H | Useful saved-but-needs-review feedback and two continuation choices; whole page unnecessary → editor Notice/result Dialog | Not applicable; result | L02-001,003 |
| `receipts` / Receipts | B 1280:0,1; B 390:0,1; H | Recognizable list, all amounts readable; toolbar/records bespoke and pager inside scroll → ListToolbar + shared records + PageFooter | List page; Add opens existing upload flow | L02-001,002,005,006 |
| `receipts_page_2` / Receipts | B 1280:0; B 390:0; H | Four rows readable; independent page-2 pager shape → same list owner and shared footer | Not applicable; same paged list | L02-001,002,006 |
| `review_queue` / Needs review | B 1280:0; B 390:0,1; H | Useful flagged-row list; repeated full-width individual review buttons below it → shared records with in-row review actions, one queue agent action | Not applicable; real queue page, included | L02-001,006,008,009 |
| `unsaved_receipt` / Keep your OfficeLab changes? | B 1280:0; B 390:0; H | Three clear decisions fit, but the editor disappears → Dialog with all three choices, safe dismissal keeps editing | Dialog; leave guard | L02-001,003,009 |

## No-change decisions and scope boundaries

There are **no whole-page unconditional passes**: every assigned page still
uses body buttons from the noncanonical renderer in L02-001. This does not mean
every page needs a structural redesign. Keep these reviewed decisions:

- `receipt_edit_ready` and `receipt_manual`: retain the two desktop sections and
  stacked phone fields. All field endings/actions were seen, not inferred from
  the first fold. Do not shrink them into dialogs or invent financial fields.
- `receipt_review`: retain the desktop comparison and phone Compare original
  doorway, Details/Line items/History navigation and explicit Save/Mark ready.
- `receipt_ready`: retain the short status/linked-transaction/detail structure.
  Do not add a summary dashboard, redundant cards or a pager.
- `ready_queue`, `review_queue`, `receipt_filtered`, `receipt_bulk` and
  `receipt_empty`: no artificial one-page pagination. The authored page-1/page-2
  receipt routes are the only paging change proposed in this tranche.
- All 21: preserve one header/icon/help system, selected-team and view-only
  boundaries, flat Finance sidebar, authored Back, global automatic assistant
  and WebMCP. Existing shared TabBar phone collapse is useful, not a defect.
- Keep the approved English financial copy. Any new Nessie-owned control uses
  existing shared translations or accurate copy in all seven supported locales.
  A dialog conversion is not a reason to introduce new disclaimers.
- Do not restore banners, mock resets, review-index routes, catalog links or
  prototype shortcuts. `review_queue` is a real receipt queue and stays.
- All findings are frontend presentation work. No API, durable identity store,
  provider integration, real posting, payment operation or native build is
  necessary. No functional-completeness finding was added from guesswork.

## Handoff and remaining visual verification

Implement the shared primitives once, map every affected row above, then capture
matching final desktop/phone states. Preserve direct sample routes while making
compact tasks contextual. Recheck main and recovery paths listed with each
finding; do not substitute a screenshot count for actual navigation testing.

Evidence cutoff: **2026-11-07 21:06 UTC**, Windows Maxis. B had all 52 assigned
segments. A had 22 assigned desktop segments, all inspected. Missing current
visual evidence is exactly all 21 IDs in the disposition table at **390**:
`A\<id>-390-*.png` (21 page-width sets). No phone segment enumeration or final A
`results.json` was available, so their unknown segment counts are not fabricated.
None of the 15 focused presentation-copy pages belongs to this group. The
current source image was separately inspected as described in L02-004; it does
not stand in for a full current phone page capture.

Report checks: all 21 disposition rows present; all 133 explicit authored node
references found in the committed assigned inventories; contact-sheet script
passed `node --check`; `git diff --check` passed. These are report-integrity
checks, not product or accessibility tests. No product contract or goal changed,
so no shared documentation outside this owned report was edited.

Owned output: this report and the optional read-only contact-sheet script at
`admin/e2e/finance-mock/layout-review/02/evidence.mjs`. All image/analysis outputs
stay under R. No PR, merge or watch is owned by this reviewer. The coordinator
must integrate this branch and deliver the shared-renderer fixes.
