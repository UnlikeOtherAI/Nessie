# Statement import layout review — group 11

The 26 statement-import pages need a shared record presentation on phones,
consistent form controls and action placement, and smaller surfaces for the
short mapping and correction tasks. Keep the main import, mapping and multi-row
review steps as pages. The authored outcomes and financial safeguards do not
need new computation or backend work.

## Ownership and revisions

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-7ed7ea3e`.
- Branch on arrival: `t3/7ed7ea3e`; delivery branch:
  `t3/finance-statement-import-review` (the worktree's current branch).
- Clean starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Requested product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Reviewed Finance source: committed `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`,
  read with `git show` against the coordinator repository. No mutable product
  file in that worktree was treated as the final source.
- Canonical normal Nessie sources were read in this worktree at the starting
  HEAD. The Contacts page, DataTable, PageBody and CRM detail source have no diff
  against the requested product baseline.
- Only this report is committed. No product, authored JSON, shared document,
  dependency, server, native build, PR, merge or watch was changed or started.

The UI design skill and Unslop were read. The explicit assignment prohibits
subdelegation, so the UI skill's separate Opus review step was not performed.

## Evidence and limits

Evidence roots used below:

- **B**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`.
  Completed `results.json` confirms sourceRevision
  `edfd19611e5fc4f5a8ca204300c59ac8f636d802` and capture-run revision
  `4ecd9d758e0b87b871e4961e3c43192e6f866401`. Files use
  `<id>-<width>-<segment>.png`; the manifest enumerates all scroll positions.
- **A**: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`.
  Source is `27f06782de29deee515d89f23780045abce49250`, with the renderer/data/
  sidebar/copy equivalence to the baseline supplied by the coordinator. Files
  use `<id>-390.png`. These establish the prior phone appearance, not the final
  shell or full scroll coverage.
- **C**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after`.
  Both `import_mapping-1280.png` and `import_mapping-390.png` were viewed.
  They visibly show the cleaned copy. However, `results.json` records
  `48d9b5669a80b4093166f7033f04d6483b493bee`, whereas the assignment attributes
  this capture set to `28ae7f94`. The two commits differ in Finance renderer and
  presentation-copy files. C is supplemental visual evidence; its exact final
  source revision is not independently established by that manifest.
- **R**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\11-statement-import`.
  Labelled contact sheets retain each desktop content area and its Help rail
  at native pixel scale, two per sheet; phone sheets retain four native-width
  captures. Every sheet was visually opened with `view_image`. Dense/long
  states also received individual image inspection. Images stay outside Git.
- **F**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`.
  The coordinator's copy-cleaned sweep was still running at handoff and had
  not reached this group. No assigned F segment existed at the final evidence
  check. Source attribution is intended to be `28ae7f94`; no final-image
  verification is claimed for any of the 26 pages at either width. The missing
  widths are identified in every page's evidence cell; segment counts are not
  yet published and are not assumed to be one.

Old mock banners, resets, catalog links and prototype-state shortcuts visible
in A/B are already-owned cleanup, not recommendations to restore them.
The committed presentation removes them. Sidebar skeletons in some captures
are fixture arrival states and were not reported as Finance layout defects.

This is a source and supplied-image review. No browser was driven by this
reviewer, and no click, keyboard, screen-reader, file-picker, Help recovery or
provider behavior is claimed as executed. Verification paths below are the
coordinator's acceptance work after implementation. Financial completeness is
owned by the four benchmark auditors.

## Canonical source comparison

All file paths in this section are relative to the repository root.

| Pattern | Actual normal Nessie evidence | Application and legitimate exception |
| --- | --- | --- |
| List home and toolbar | `admin/src/pages/comms/CommsContactsPage.tsx:256` composes `ListToolbar`; `:371` owns its `PageBody`; `:391` renders `ContactsTable`. `admin/src/components/shared/ListToolbar.tsx:40` owns search/filter/count layout. | Import review needs one readable row representation. Do not invent search/filter UI for five or six entries merely to copy the Contacts screen. |
| Records and disclosure | `admin/src/components/shared/DataTable.tsx:35` defines alignment/width metadata; `:98` defines row opening; `:123` defines `stackBelowSm`; `:305` owns keyboard row activation; `:352` owns the trailing Open control. `admin/src/components/shared/RowList.tsx:49` owns non-tabular record lists. | Read-only comparison tables need no chevron. Only authored rows with a destination receive disclosure. A mapping interpretation example is bounded comparison content, not a record directory. |
| Footer and paging | Contacts `:407` ends the scroller, then `:408` opens `PageFooter` and `:410` renders `PaginationFooter`. `admin/src/components/shared/PageBody.tsx:39` owns scrolling; `:51` owns the separate footer. `admin/src/components/shared/PaginationFooter.tsx:53` hides a one-page pager. | None of these assigned sample lists needs paging. If future review lists genuinely paginate, place the pager outside the page scroller. Do not add Page 1 of 1 controls here. |
| Grouping and width | `admin/src/components/shared/PageBody.tsx:86` renders a frameless `Section`; `docs/standards/design-system.md:519` requires the shared full-width gutter. | Keep the existing full-width page and shared Help. Do not fix sparse pages with centered maximum-width page wrappers or nested cards. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:61` associates label, help and error; `:73` joins their IDs; `:89` renders field errors. `admin/src/components/shared/FormControls.tsx:34`, `:55`, `:74` own `.admin-input` and context-derived accessibility. | Preserve native date/file semantics. Show the authored invalid source date separately from the corrected date; never mark the valid correction invalid just because its source failed. |
| Compact creation | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses `Dialog size="lg"` around the existing record form and `:76` opens the resulting record. | The one-name mapping template, worksheet picker and one-row correction fit the same overlay shell. This does not imply that a whole statement or invoice editor belongs in a small dialog. |
| Substantial detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` owns `ScreenHeader`/Back, `:157` owns `PageBody`, `:187` starts the section tabs and `:214` renders `CrmRecordForm`. | Keep the six-field mapping editor and full row review as pages. Retain authored Back rather than creating a second navigation ledger. |
| Confirmation and actions | `admin/src/components/shared/ConfirmDialog.tsx:72` initially focuses Cancel and `:100` applies the destructive role. `admin/src/components/shared/FormActions.tsx:29` aligns form actions. `admin/src/components/shared/Dialog.tsx:154` owns overlays, `:168` portals them, `:227` keeps a supplied footer outside its body scroll. | Undo's short retained-entry explanation and removal decision fit a shared confirmation. Long multi-row confirmations retain their review page and a reachable action. |
| One header and Help | `admin/src/components/features/finance/FinanceMockScreen.tsx:88` uses `ScreenHeader`, `:92` uses `PageBody`; `FinanceHelpLayout.tsx:8` uses shared Help. `docs/navigation/native-shell.md:127` defines the one screen-bar descriptor; `:202` identifies the one publisher. | Preserve this ownership. Compact overlays must use the existing overlay owner, Back precedence, Help/global assistant and ordinary WebMCP controls. No second title, Help button, native publisher or Finance dispatcher is needed. |

## Ranked findings

### L11-001 — P2: phone transaction records flatten into paragraphs

**Current:** the phone ready-entry lists are repeated `Entry:`, `Date:` and
`Main account · GBP:` paragraphs with almost the same gap inside and between
records. Payee identity, amount and row boundaries are weak. Six entries and
their decision take most of a phone's height before other review information.
The phone preview repeats Studio Cleaners again after the ready-entry block.
This is visible, not an inference from JSON alone.

**Affected exact nodes:**

| Screen | Phone record section IDs |
| --- | --- |
| `import_confirm` | `section_16745`, `section_16749`, `section_16753`, `section_16757`, `section_16761` |
| `import_confirm_corrected` | `section_20953`, `section_20957`, `section_20961`, `section_20965`, `section_20969`, `section_20973` |
| `import_corrected` | `section_20915`, `section_20919`, `section_20923`, `section_20927`, `section_20931`, `section_20935` |
| `import_duplicate_included` | `section_21005`, `section_21009`, `section_21013`, `section_21017`, `section_21021`, `section_21025` |
| `import_excluded_confirm` | `section_21827`, `section_21831`, `section_21835`, `section_21839`, `section_21843` |
| `import_preview` | `section_16674`, `section_16678`, `section_16682`, `section_16686`, `section_16690`; duplicated ready row `section_2833` |
| `import_row_excluded` | `section_21793`, `section_21797`, `section_21801`, `section_21805`, `section_21809` |

**Root:** `MockNodes.tsx:67` and `:72` treat generic sections/rows as generic
grids/flex containers; `:41` renders every phone label/value as ordinary prose.
The authored phone records never reach the shared table's responsive row
contract (`DataTable.tsx:123`, `:346`).

**Evidence:** A phone images for every screen above, viewed in R
`prior-phone-00.png`, `-01.png`, `-02.png`, `-03.png`, `-04.png`; corresponding
B full-scroll segment coverage is recorded in the evidence inventory below.

**Smallest fix:** adapt these authored record groups into one shared Finance
record presentation using `DataTable`'s stacked cells or shared `RowList` rows.
Payee names lead; dates are secondary; amounts remain distinct; the table/list
owns separators. Use the same presentation for the ready rows and the extra
corrected/distinct row. Preserve all amounts, statuses and authored actions.
Do not put a card around each record or paginate this small set.

**Acceptance:** at 390 and 1280 inspect every listed record, the last record
and the action below it; correct row 8, exclude it, and include OL-1082-B in
separate journeys. Back must retain the correct scenario and its decisions.
Frontend-only. No financial computation, persistence or provider operation.

### L11-002 — P2: one reviewed dataset has multiple visual owners

**Current:** `import_corrected` shows five entries in `table_3241` and the
sixth in `table_3242`; `import_confirm_corrected` repeats this with
`table_3245`/`table_3246`; `import_duplicate_included` does so with
`table_3251`/`table_3252`. The second table repeats headers and changes the
amount heading to GBP. `import_preview` shows `table_3238` and repeats its
Studio Cleaners entry in interactive `section_2833`, followed by exceptional
rows `section_1240`/`section_1246`. These do not read as a single review set.

**Expected:** one table/list for a reviewed set, with an annotation on the
corrected or separately admitted entry; exceptional row decisions can remain
a clearly named subsection. A read-only row needs no destination just for
symmetry. The five normal rows must not be repeated as an extra fake record.

**Evidence:** B `import_corrected-1280-0.png`,
`import_confirm_corrected-1280-0.png`,
`import_duplicate_included-1280-0.png`,
`import_preview-1280-0.png` and `-1.png`; all phone counterparts in L11-001.
Root renderer: `MockNodes.tsx:81` maps every authored table independently.
Canonical ownership: `DataTable.tsx:23`, `PageBody.tsx:86` and Contacts `:391`.

**Smallest fix:** compose the exact known sibling table nodes as one shared
record set at presentation time, retaining their node/action mappings and
additional-entry meaning. Merge the duplicate Studio Cleaners presentation
into its matching table/list record, carrying `section_2833`'s existing ready
review action and disclosure onto that record. Keep the ready-set button and
both exception doorways. Do not edit compiled JSON or invent new rows.

**Acceptance:** count and visually inspect five normal plus one added entry
at both widths; distinguish corrected £18.00 and OL-1082-B £120.00; use each
exception doorway and return. Frontend-only; functional data audit is separate.

### L11-003 — P2: compact tasks occupy full pages

**Current/affected nodes:** `import_template` (`input_1222`, `row_1226`) is one
name and two actions; `import_saved_mapping` (`section_2239`) is one template;
`import_sheet` (`select_2249`, `select_2250`, `button_2252`) is two choices;
`import_errors` (`alert_1252`, `input_1253`, `input_1254`, `row_1258`) fixes one
date; `import_currency_error` (`alert_2253`, `row_2256`) is one warning and two
choices; `import_eur` (`paragraph_2257`, `button_2258`) confirms one row;
`import_undo` (`alert_1287`, `section_1293`, `row_1296`) removes four unchanged
entries while retaining one explained exception. Their shared nodes also
exist in mobile JSON under the same IDs. Each currently consumes a full page,
often with a wide empty area and stretched controls.

**Expected/owner:** shared `Dialog` for the bounded forms/pickers and
`ConfirmDialog` for the short import/undo decisions. Use `size="lg"` where
the existing choices need it. Keep Help/global assistant and route/action
bindings; the existing route may own a modal rather than being deleted.
`CreateCrmRecordDialog.tsx:60`, `Dialog.tsx:154`, `ConfirmDialog.tsx:72` are the
canonical implementations. `FinanceMockScreen.tsx:87` currently gives every
screen the same page frame, with no compact-task presentation metadata.

**Evidence:** every named B desktop image and A phone image, particularly R
`before-desktop-04.png`, `-09.png`, `-10.png`, `-11.png`, and
`prior-phone-02.png`, `-04.png`, `-05.png`.

**Smallest fix:** add bounded presentation metadata for these exact screens
to the coordinator's shared renderer, rendering their existing content in
the shared overlay shells. Keep the import upload, main mapping,
debit/credit mapping, duplicates comparison and multi-row confirmation pages.
Do not classify by strings in messages or infer user intent. Do not force six
transaction rows into a small confirmation.

**Acceptance:** open each task from its real parent; cancel, Escape and Back
return to that parent with its prior selections; submit returns the existing
authored outcome once. On phones, scroll with the keyboard visible and keep
the buttons reachable. Follow an authored retained-entry link from Undo and
return without a stale modal covering the pushed page. Frontend-only.

### L11-004 — P2: fields and actions bypass the normal shared contract

**Current:** all 26 pages render body actions through
`MockNodes.tsx:29`–`:38`, whose bespoke classes replace `.admin-button` role
styles. Fields in `MockFields.tsx:11`–`:27` bypass `FormField` and
`Input`/`Select`; hints are unassociated paragraphs and no shared field error
slot exists. Standalone buttons stretch across the desktop grid: this is
particularly visible on corrected review/confirmation, EUR review/result,
short result screens, worksheet choice, upload and the retained entry.
Undo's removal button `button_1294` has the ordinary primary appearance,
rather than the shared destructive confirmation role.

**Affected exact controls:** every rendered `button` in the 26-page matrix;
mapping `select_1209`, `select_1210`, `select_1212`, `select_1213`,
`select_1215`, `select_1216`; debit/credit `select_2241`–`select_2243`,
duplicates `select_1266`, correction `input_1253`/`input_1254`, worksheet
`select_2249`/`select_2250`, template `input_1222`, upload
`select_1204`/`select_1205`/`upload_1206`. These field IDs are shared by desktop
and mobile. Header actions already use the real header and should stay there.

**Evidence:** B desktop images across the matrix; A phone images; C mapping
at both widths confirms that removing mock banners does not consolidate the
field/control implementation. Canonical fields: `FormField.tsx:61`,
`FormControls.tsx:34`; actions: `FormActions.tsx:29`,
`ConfirmDialog.tsx:100`; shared CSS ownership:
`docs/standards/design-system.md:669`.

**Smallest fix:** keep native semantics and callbacks but use the shared field
components, shared role classes and form-action composition. Keep IDs needed
by WebMCP. Associate the authored source-date explanation with its source
control; a corrected valid date is not invalid. Render standalone desktop
actions at content width in a shared action row rather than as full-track
buttons. Phone full-width actions remain legitimate when needed for touch
and long labels. Do not add validation rules for arbitrary financial data.

**Acceptance:** inspect normal/focus/disabled/invalid-source states and label
associations; type in mapping/template/correction controls; open a real file
picker and cancel; verify actions, touch targets and ordinary WebMCP references
after the presentation refactor. Undo must clearly offer Keep all entries and
the destructive removal choice. No API or financial posting.

### L11-005 — P2: monetary columns do not use the table's numeric alignment

**Current:** the shared table is used, but `MockNodes.tsx:86` passes no column
alignment, so amounts are left aligned without the shared numeric treatment.
The visual amount column does not form a right-hand comparison edge.

**Affected desktop table/column IDs:** `import_confirm table_3239.c2`;
`import_confirm_corrected table_3245.c2/table_3246.c2`;
`import_corrected table_3241.c2/table_3242.c2`;
`import_duplicate_included table_3251.c2/table_3252.c2`;
`import_excluded_confirm table_3483.c2`; `import_preview table_3238.c2`;
`import_row_excluded table_3480.c2`; mapping `table_1218.c1`; debit/credit
`table_2244.c0/c1`. Phone counterparts use the record groups above, plus
mapping `section_16636` and debit/credit `section_18974`/`section_18977`.

**Evidence:** the named B desktop images, especially
`import_confirm-1280-0.png` and `import_corrected-1280-0.png`.
Canonical `DataTable.tsx:36`, `:238`, `:338` already supports right-aligned
tabular numbers. No shared component extension is needed.

**Smallest fix:** explicit schema/presentation metadata for these monetary
columns, with `align="right"` on desktop and a distinct amount value in the
phone record. Do not guess numeric semantics by parsing financial strings.
Dates, names, references and interpretation sentences stay text aligned.

**Acceptance:** compare negative GBP, the additional GBP row and debit versus
credit examples at 1280; check readable names/amounts at 390. Preserve the
exact symbols and precision; no currency calculation.

### L11-006 — P2: interactive records retain a second row renderer

**Current/affected:** `import_duplicates section_1265/section_2843`,
`import_saved_mapping section_2239`, `import_preview section_2833/
section_1240/section_1246`, and `import_undo section_1293` use
`MockNodes.tsx:61`'s `div role="button"` with their own spacing/keyboard logic.
Their two-line names/details and trailing value/disclosure wrap independently.
The records do have authored chevrons and destinations; these must survive.

**Evidence:** B and A images for the four pages, notably
`import_duplicates-390.png`, `import_saved_mapping-390.png`,
`import_undo-390.png`, and B `import_preview-1280-1.png`.
Canonical ownership is `RowList.tsx:49` plus `Row`, or `DataTable.tsx:305`
and `:352` where records are tabular. The shared UI skill requires the
same record/disclosure treatment as normal Nessie.

**Smallest fix:** adapt these known clickable record sections to shared
record rows with a stable primary identity, secondary line and trailing
disclosure. Preserve every original target, including the saved-template
Apply action and retained-entry inspection. A noninteractive summary stays
noninteractive. This can share the L11-001 presentation owner.

**Acceptance:** activate the record and its disclosure with pointer and
keyboard at both widths; confirm the same destination, Back and long-reference
wrapping. Do not add detail pages or financial operations.

### L11-007 — P3: one implementation-description phrase remains after cleanup

`imported_cleaner_locked paragraph_2836` still says “after the illustrated
import” in both authored layouts. The exact phrase is absent from the
presentation-copy map at `finance-presentation-copy.ts:3`–`:37` in the
committed `28ae7f94` source, so it is not removed by that cleanup. A/B images
show it; this is not a request to restore the removed notices.

**Smallest fix:** presentation text “This entry was reconciled after the
import. Undo retains it and its original evidence.” Keep the financial
explanation and lock state. Use the existing exact authored-copy adapter,
without editing generated JSON. This is imported financial copy already
approved in English; any newly introduced Nessie control still needs all
seven languages.

**Acceptance:** inspect this exact entry at both widths after Undo → retained
entry, with the reconciled badge and return action intact. Frontend copy only.

## Every-page disposition

Evidence segment numbers and actual view coverage are included for each exact
screen ID below. “Shared controls” means L11-004 still applies;
it is not an unconditional pass. No page is omitted or represented by another.

| ID / title | Desktop/phone images viewed | Desktop and phone component/layout verdict | Owning shared pattern | Create/edit decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `import_confirm` / Import 5 transactions? | B: 1280 [0], 390 [0,1]; A: 390 first fold; F: 1280/390 unavailable | Desktop table readable; numeric alignment needs correction. Phone entries need row boundaries. | PageBody + one responsive DataTable and form actions | Page: meaningful five-row review; no small popup | L11-001, L11-004, L11-005 |
| `import_confirm_corrected` / Import 6 transactions? | B: 1280 [0], 390 [0,1]; A: 390 first fold; F: 1280/390 unavailable | Desktop five-plus-one tables and stretched primary; phone six prose records. | Same reviewed-set table as corrected review | Page | L11-001, L11-002, L11-004, L11-005 |
| `import_corrected` / Review corrected import | B: 1280 [0], 390 [0,1]; A: 390 first fold; F: 1280/390 unavailable | Corrected entry visually detached from five unchanged entries at both widths. | Shared reviewed-set table with correction annotation | Page | L11-001, L11-002, L11-004, L11-005 |
| `import_currency_error` / Check statement currency | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Warning and both recovery choices readable; whole page is larger than this decision. | Shared Dialog and Notice | Dialog: two bounded choices | L11-003, L11-004 |
| `import_debit_credit` / Map debit and credit columns | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Three labelled fields and two interpretation examples work; adopt normal fields/numeric columns. | Mapping page, FormField/Select and bounded example DataTable | Page: mapping substep with examples; no forced tiny popup | L11-004, L11-005 |
| `import_duplicate_done` / 6 reviewed rows imported | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Short truthful outcome; desktop return button stretches. | Existing result page + shared action row | Not applicable: terminal result | L11-004 only; no additional composition change |
| `import_duplicate_included` / Review separate duplicate candidate | B: 1280 [0], 390 [0,1]; A: 390 first fold; F: 1280/390 unavailable | Distinct-reference explanation is useful. Desktop splits one set; phone obscures its row grouping. | One shared reviewed-set table | Page: six-row review | L11-001, L11-002, L11-004, L11-005 |
| `import_duplicates` / Already imported entries | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Two useful record doorways; selection and buttons fit. Adopt normal row/control presentation. | RowList + FormField/Select | Page: compare two existing records before deciding | L11-004, L11-006 |
| `import_errors` / Fix import row | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Warning, source and corrected date readable; short task should preserve preview underneath. | Dialog + FormField/Input + shared actions | Dialog: one-row correction | L11-003, L11-004 |
| `import_eur` / Review Euro account import | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | One-source-row summary and single action; desktop action unnecessarily fills the track. | Shared confirmation Dialog | Dialog: one-row import confirmation | L11-003, L11-004 |
| `import_eur_done` / Euro statement imported | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Clear retained-currency result; desktop action fills the track. | Existing result page + shared action row | Not applicable | L11-004 only; no additional composition change |
| `import_excluded_confirm` / Import 5 selected transactions? | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Explicit exclusion useful; desktop monetary column and phone record structure need work. | Shared reviewed-set table | Page: five-row review | L11-001, L11-004, L11-005 |
| `import_excluded_done` / 5 transactions imported | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Clear success and exclusions; desktop action fills track. | Existing result page + shared action row | Not applicable | L11-004 only; no additional composition change |
| `import_mapping` / Map statement fields | B: 1280 [0], 390 [0,1]; A: 390 first fold; C: both first folds; F: 1280/390 unavailable | Six fields align on desktop and stack on phone. Keep full form; unify controls and example amount alignment. | PageBody + frameless sections + FormField/Select | Page: main mapping editor | L11-004, L11-005 |
| `import_preview` / Review statement import | B: 1280 [0,1], 390 [0,1]; A: 390 first fold; F: 1280/390 unavailable | Same ready entry appears twice; exception rows and last actions extend below first fold. | One reviewed-set table plus exception RowList | Page: mixed-row review | L11-001, L11-002, L11-004, L11-005, L11-006 |
| `import_result` / Statement imported | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Success Notice with nearby view/exclusion/undo choices works at both widths. | Keep result page/Notice; shared controls | Not applicable | L11-004 only; composition pass |
| `import_result_corrected` / 6 transactions imported | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Clear concise result; desktop return button stretches. | Existing result page + shared action row | Not applicable | L11-004 only; no additional composition change |
| `import_row_excluded` / Review import · row 8 excluded | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Exclusion summary useful; phone five records lack hierarchy; desktop amount column needs alignment. | Shared reviewed-set table | Page: five-row review | L11-001, L11-004, L11-005 |
| `import_saved_mapping` / Use a saved mapping | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | One named template, Apply disclosure and short explanation fit a picker. | Dialog + RowList | Dialog: bounded selection | L11-003, L11-004, L11-006 |
| `import_sheet` / Choose statement worksheet | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Two fields and one preview sentence fit a small task; wide standalone action drifts from normal forms. | Dialog + FormField/Select | Dialog: worksheet/header choice | L11-003, L11-004 |
| `import_template` / Save import mapping | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | One name and explicit scope sentence; full page unnecessary. | Dialog + FormField/Input + FormActions | Dialog: create named mapping | L11-003, L11-004 |
| `import_uncertain` / Checking import result | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Warning, same-reference explanation and two recovery choices form a useful status page. | Keep Notice/status page; shared actions | Not applicable: durable recovery state | L11-004 only; composition pass |
| `import_undo` / Undo statement import | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Removal and retained-entry explanation fit one confirmation; current removal uses ordinary primary styling. | ConfirmDialog + shared retained-entry row | Dialog: bounded destructive decision | L11-003, L11-004, L11-006 |
| `import_undo_result` / Import partly undone | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Clear retained-entry consequence and two nearby next steps. | Keep result page; shared actions | Not applicable | L11-004 only; composition pass |
| `import_upload` / Import transactions | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | File/account/format step works as a page; adopt shared fields/actions. Ignore removed prototype shortcut. | Wizard page + FormField/Select/native file input | Page: owning start of import | L11-004 |
| `imported_cleaner_locked` / Studio Cleaners · reconciled entry | B: 1280 [0], 390 [0]; A: 390 first fold; F: 1280/390 unavailable | Badge and short locked-entry summary work; action stretches and one implementation phrase remains. | Existing detail page + shared action | Not applicable: read-only retained record | L11-004, L11-007 |

## No-change decisions and scope boundaries

No assigned page is wholly exempt from the shared control adoption in
L11-004. After that common change, preserve the existing composition of
`import_duplicate_done`, `import_eur_done`, `import_excluded_done`,
`import_result`, `import_result_corrected`, `import_uncertain` and
`import_undo_result`. Do not add summary cards, charts, pagination or more
explanatory banners to these short outcomes. The locked entry's status and
financial explanation also need no additional fields or editable controls.

The import home is the existing Transactions import doorway; mapping,
preview, correction, duplicates and result actions are its in-context
doorways. Preserve the flat Finance menu, its icons, selected-team/view-only
boundaries, superuser rollout and authored Back. No new API, provider import,
money posting, identity store or native work is proposed. No frontend finding
requires a backend exception. Functional reachability beyond source-declared
doorways remains the benchmark auditors' work.

## Capture coverage and handoff

The evidence inventory above records each page and width separately.
It distinguishes actual image inspection from source inference and missing
captures. The coordinator owns implementation and subsequent live-flow
verification. This review does not mark the Finance capability complete.

Actual visual coverage is **26 pages / 52 baseline layouts / 59 B source
captures**: 27 desktop images and 32 phone images, including every segment
enumerated for this assignment. An additional 26 A phone captures and two C
mapping captures were viewed, for **87 distinct source images** in total.
Those images were inspected through 27 labelled contact sheets and 12
individual image opens; repeated images are counted once in the source total.
There are no missing baseline page/width/segment checks. All 52 F page/width
checks remain unavailable, with segment counts unknown. No screenshot is
claimed to establish the coordinator's later layout implementation.

The completed B manifest reports no horizontal overflow for any assigned
page/width. Visual inspection found readable text and visible final actions
in the supplied full-scroll segments; that does not establish click behavior,
focus order or absence of clipping in an installed native shell. No automated
product tests were run for this report-only change. Report coverage, exact
node references, the 26-page inventory and Git whitespace were checked locally.

### Exact body-action node index

L11-004 applies to the following desktop/mobile shared action IDs; header
Back and Help remain owned by ScreenHeader. Context team/menu controls retain
their existing callbacks and translated labels. Fields are enumerated in the
finding. This index excludes removed prototype shortcuts and Help-pane actions.

| Screen | Existing body action node IDs |
| --- | --- |
| `import_confirm` | `button_1273`, `button_1274` |
| `import_confirm_corrected` | `button_3247` |
| `import_corrected` | `button_3243` |
| `import_currency_error` | `button_2254`, `button_2255` |
| `import_debit_credit` | `button_2246`, `button_2247` |
| `import_duplicate_done` | `button_3257` |
| `import_duplicate_included` | `button_3254`, `button_3255` |
| `import_duplicates` | `button_1267`, `button_1268`, `button_3258` |
| `import_errors` | `button_1255`, `button_1256`, `button_1257` |
| `import_eur` | `button_2258` |
| `import_eur_done` | `button_2260` |
| `import_excluded_confirm` | `button_3484` |
| `import_excluded_done` | `button_3486` |
| `import_mapping` | `button_1219`, `button_1220`, `button_2230`, `button_2231` |
| `import_preview` | `button_1248`, `button_1249`, `button_1250` |
| `import_result` | `button_1277`, `button_1278`, `button_1279` |
| `import_result_corrected` | `button_3249` |
| `import_row_excluded` | `button_3481` |
| `import_saved_mapping` | None; the authored `section_2239` Apply record is covered by L11-006. |
| `import_sheet` | `button_2252` |
| `import_template` | `button_1224`, `button_1225` |
| `import_uncertain` | `button_1284`, `button_1285` |
| `import_undo` | `button_1294`, `button_1295` |
| `import_undo_result` | `button_1298`, `button_1299` |
| `import_upload` | `button_1207` |
| `imported_cleaner_locked` | `button_2837` |
