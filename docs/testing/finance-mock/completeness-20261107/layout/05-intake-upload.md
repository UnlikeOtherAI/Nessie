# Finance layout review 05: intake and upload

The 21 assigned pages are readable at 1280 and 390 pixels. The remaining work is concentrated in six shared presentation concerns: an announcement baked into a retained document image, contradictory selected-file displays, small tasks presented as full pages, bespoke controls, bespoke record rows, and currency icons used for unrelated objects. This report proposes frontend changes; it implements none of them.

## Ownership and evidence

- Review worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-92e1d9ec`.
- Review branch: `t3/finance-layout-intake-upload` (the task initially opened as `t3/92e1d9ec`; the supplied branch was subsequently renamed).
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`; clean when the review began.
- Product baseline specified by the assignment: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Current Finance source inspected with read-only `git show`: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8` in `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`. No mutable product working files were used as final source.
- Exact desktop and mobile JSON objects for all 21 IDs were traversed, including nested nodes, actions, visibility, field values and the retained SVG. Mobile page IDs are `m_<id>`; the financial content node IDs cited below are shared by both variants.
- Only this report is committed. Image derivatives are exclusively under `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\05-intake-upload`.

Evidence shorthand used in the page ledger:

| Key | Exact directory and provenance | What was inspected |
| --- | --- | --- |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before` | All 44 assigned PNG segments: 22 desktop and 22 phone. The completed `results.json` confirms `sourceRevision: edfd19611e5fc4f5a8ca204300c59ac8f636d802`, harness `revision: 4ecd9d758e0b87b871e4961e3c43192e6f866401`, and 990 page-width results overall. |
| A | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after` | All 21 assigned phone PNGs, via seven labelled contact sheets, at the assignment's evidence revision `27f06782de29deee515d89f23780045abce49250`. These were initial evidence; B subsequently covered every assigned layout and segment. |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after` | `intake-1280.png`, `intake-390.png`, `upload-1280.png`, `upload-390.png`, individually. **The actual `results.json` says revision `48d9b5669a80b4093166f7033f04d6483b493bee`, rather than the `28ae7f…` stated in the brief.** These images support the observations below but are not relabelled as an exact final-revision sweep. |
| D | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after` | All 21 assigned desktop PNGs (`<id>-1280-0.png`), individually inspected as they arrived. The assignment identifies the source as `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; the live partial manifest records dimensions/segments but the final source-revision manifest was not yet available. No assigned phone images had arrived. |

The B desktop PNGs were viewed individually, including both `office_email_source` segments. B phone PNGs were viewed in eight labelled, unscaled contact sheets; the dense `internet_review`, `office_email_source` and `problems` phone pages were also inspected individually. The phone upload's second segment was inspected. Contact sheets are review aids, not PR screenshot pairs. Earlier cropped desktop sheets are supplementary only; the complete individual desktop frames are the coverage evidence.

Old banners, reset links, the All mock screens catalog and prototype-state selectors visible in A/B are **not new findings**. Committed `mock-presentation.ts:7–14` and `finance-presentation-copy.ts:17–36` remove/adapt these. Nothing here recommends restoring them. Shared-shell differences between revisions do not establish exact final pixels.

## Canonical source comparison

These references were read from actual Nessie source. Line numbers refer to the immutable product commit `28ae7f…` unless stated otherwise.

| Pattern | Canonical evidence | Application and legitimate exceptions |
| --- | --- | --- |
| List page structure | `admin/src/pages/comms/CommsContactsPage.tsx:256–315,327–421`: `ScreenHeader`, `ListToolbar`, `PageBody`, real record table, then sibling `PageFooter` containing `PaginationFooter`. | A Finance list belongs to one page with the same content/scroll ownership. An upload task is not a directory requiring search/filter controls. |
| Record table and phone folding | `admin/src/components/shared/DataTable.tsx:305–374`: row keyboard handling and a trailing Open disclosure; `features/comms/contacts/ContactsTable.tsx:116–151,158–208`: supporting values fold into the name cell instead of crowding fixed columns. | Use a table when columns support comparison. Do not force these one-to-three-file/task lists into a wide financial grid. |
| Small record lists | `admin/src/components/shared/RowList.tsx:15–26,49–75,147–182,205–210`: `RowList` and `Row` own record frames, title/subtitle, trailing lane and interaction semantics. | The intake rule, selected uploads, upload status and problems are suitable short record lists. Preserve their existing disclosure destination and complete error reason. |
| Footer ownership | `admin/src/components/shared/PageBody.tsx:39–46,50–60`; `PaginationFooter.tsx:53–57,70–118`. | Pagination belongs outside the body scroller. All assigned lists fit one page, so **add no pager**. There is no pagination-placement defect in this tranche simply because `FinanceMockScreen` has no footer. |
| Grouping and whitespace | `admin/src/components/shared/PageBody.tsx:76–105`: unframed `Section`; `docs/standards/design-system.md:669–704`: one control system. | Finance already uses unframed sections in its noninteractive section branch. Preserve this and avoid nested card/table frames. Empty space alone is not a defect on a persistent status page. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:70–95`; `FormControls.tsx:55–85,90–105`. | Shared controls inherit label, help, invalid and described-by associations. Preserve existing authored field types/values and any existing validation; do not invent financial validation or calculations. |
| Small creation/editing | `features/comms/crm-records/CreateCrmRecordDialog.tsx:22–26,60–89`: shared `Dialog size="lg"` hosts one reusable form; `shared/Dialog.tsx:30–91,154–184,225–229`: viewport-bounded shell, overlay ownership, scrolling body and fixed footer. | A three-field forwarding rule fits this pattern. Dialog content must still scroll with keyboard open and actions reachable. Do not create a second overlay implementation. |
| Substantial record editor | `features/comms/crm-records/CrmRecordDetail.tsx:147–157,186–215`; `CrmRecordFields.tsx:52–91`: a real detail page hosts its form and responsive field groups. | `internet_review` has six financial fields plus review context: keep it a page. The CRM example's server autosave is not a requirement for this frontend-only Finance flow. |
| Action alignment and confirmation | `shared/FormActions.tsx:4–15,29–41`; `ConfirmDialog.tsx:58–113`. | Shared action classes/row for form submission; `ConfirmDialog` only for an actual confirm/cancel decision. A receipt's persistent failed state or three-way recovery choice is not automatically a two-button confirm. |
| Header, icons, help | `shared/ScreenHeader.tsx`; `primitives/icons/registry.ts:202,217,230,238,296`; `docs/navigation/deep-links-and-headers.md` §9; `docs/navigation/overlays.md` §7; `docs/navigation/native-shell.md` §10. | Preserve the existing one header/Back resolver and one Help/automatic assistant system. Native screen-bar semantics are shared contracts; this browser review requests no native build. |

The UI design skill, design-system standard/catalog, navigation overview and overlay/native contracts, Finance guide, and fetched Unslop skill were read. No delegation, server, dependency installation, build, DB, API or native work was started.

## Ranked findings

### L05-001 — P1: the retained original still announces itself as a wireframe

**Affected:** `office_email_source` / `m_office_email_source`, `image_4309`. The decoded `data:image/svg+xml;base64` contains the exact text `FICTIONAL DOCUMENT · WIREFRAME` in both JSON variants. `MockNodes.tsx:117–118` renders that image unchanged; the text adaptation in `mock-presentation.ts:12` / `finance-presentation-copy.ts:42–46` cannot rewrite text encoded inside an image.

**Visual evidence:** D `office_email_source-1280-0.png` confirms the announcement remains after copy cleanup; B `office_email_source-1280-0.png`, `office_email_source-1280-1.png`, `office_email_source-390-0.png`; A `office_email_source-390.png`. The announcement appears above OfficeLab's name. Invoice number, date, net, VAT, total and retained-original note are legible at both widths.

**Expected/current:** the document should look like the financial source being reviewed; it currently exposes implementation commentary inside the document pixels. This is the remaining image cleanup called out by the brief, separate from the removed page banners.

**Smallest fix:** adapt this known authored SVG at the presentation/asset boundary, removing just the announcement and its unnecessary top gap. Keep OfficeLab, OL-1082, 2 November 2026 and all financial values intact. Do not conceal the entire source or add a replacement disclaimer. The shared file family in `docs/design-system/catalog.md` owns viewer behavior; this is not a request to implement a download backend.

**Verify after implementation:** open the retained original from `office_email_review`, return, mark ready, reopen from `office_email_ready`, and return again. Inspect all resulting segments at 1280/390; ensure the image still supplies its meaningful alternative text and that conditional Back (`button_4315`/`button_4316`) and return (`button_4317`/`button_4318`) keep their authored destinations. Scope: frontend image presentation, no backend conflict.

### L05-002 — P1: the picker and “Selected files” disagree

**Affected:** `upload` / `m_upload`, picker `upload_2844`, list `section_2862` / `section_2861`, records `section_2854` and `section_2860`, submit `button_2863`.

**Visual evidence:** D `upload-1280-0.png` initially shows no file chosen in the picker beside two “Selected files”. C `upload-1280.png` and `upload-390.png` show `receipt.pdf` in the picker and again below it, while “Selected files” lists OfficeLab.pdf and Locked_invoice.pdf and the action says “Upload 2 files”. This is a visible contradiction in the cleaned presentation, not a request to restore the “Sample files” heading. C's manifest-revision limitation is recorded above.

**Source evidence:** `MockFields.tsx:23–29` displays local selected names; the file records and count remain authored constants in desktop/mobile JSON. `finance-presentation-copy.ts:36` changes their heading to “Selected files”. The current committed renderer retains these separate sources of display values.

**Smallest fix:** give the picker summary, visible file rows and upload count one local presentation owner, so a selection never claims two different sets of files. Keep the current authored outcome scenarios and their actions. Remove duplicated standalone filename text if the actual selection is already shown as records. Do not add provider/file processing, arbitrary extraction or an implementation disclaimer. `RowList.tsx:15–26` is the record owner; the picker remains a real human file input.

**Verify after implementation:** visit Add receipts from Receipts, inspect the initial authored selection, choose one local file, choose two, cancel the picker, then revisit from the authored invalid/partial flows. Names and the displayed count should agree in each local state, and the supported authored outcome remains reachable. Runtime outcome semantics belong to the functional auditors; this finding covers the display inconsistency only. Scope: frontend state/presentation, no financial API.

### L05-003 — P2: small intake tasks should stay with their owner

**Affected exact content nodes:**

| Screen | Nodes and current shape | Proposed owner |
| --- | --- | --- |
| `intake_rule` | `select_1550`, `input_1551`, `input_1552`, `checkbox_1553`, action row `row_1557` | Shared `Dialog size="lg"` over intake, using the same form for Add and Review rule. Three fields plus one checkbox fit; this is not a complex financial editor. |
| `intake_rule_saved` | `alert_1558`, `row_1561`, `button_1559`, `button_1560` | Result step in that same dialog, or success status on the intake owner; retain the older-mail agent doorway. |
| `intake_copied` | `alert_1547`, `input_1548`, `button_1549` | Selection/copy feedback beside the address on intake; an existing direct route can resolve to a small shared dialog over that owner. |
| `intake_accepted` | `alert_3046`, `button_3047`, `button_3048` | Compact intake result/dialog with the existing Continue destination. |
| `intake_rejected` | `alert_3049`, `button_3050`, `button_3051` | Compact intake recovery/dialog, preserving replacement and Back paths. |
| `upload_invalid` | `alert_3052`, `button_3038`, `button_3039` | Shared dialog over upload: show rejected filenames/reasons and the retained valid selection beside the existing decision. |

**Visual evidence:** each B `<id>-1280-0.png` and `<id>-390-0.png` listed above; C intake views establish that the owner remains compact after cleanup. The current result pages repeat full navigation/context for a short notice and one or two choices. The rule editor stretches its three controls across the entire desktop content width.

**Canonical evidence:** `CreateCrmRecordDialog.tsx:60–89`, `Dialog.tsx:154–184,225–229`, `ConfirmDialog.tsx:77–113`. Use `Dialog`, not `ConfirmDialog`, for forms or the agent follow-up; preserve the existing route framework and authored Back. Closing an overlay returns focus to its originating rule/file action. Keep stable direct routes meaningful; do not delete authored scenarios to obtain the simpler presentation.

**Verify after implementation:** Preferences → intake → Add rule; edit; close with Cancel/Escape/Back; reopen through the rule row; review/save; open the older-mail agent action. Open the copy and accepted/rejected states; return to intake. From Add receipts, open invalid files and continue to the valid-subset state or go back. Repeat with phone keyboard and long labels; the dialog body scrolls and actions remain reachable. Check a cold direct link and Help/global assistant ownership while a dialog is open. Scope: frontend composition only; mailbox creation/sending and backend rules remain outside scope.

**Exceptions:** `internet_review` remains a page; `receipt_processing`, `processing_delayed`, `receipt_failed`, `upload_progress`, `upload_interrupted` and `upload_valid_subset` may remain persistent task/status pages because they must be revisitable while an operation is unresolved. `upload_partial` offers three recovery destinations and can remain the upload result page. Sparse content is not, by itself, a reason to force these into modals.

### L05-004 — P2: use the shared field and action contracts

**Affected:** all 21 pages for body/context buttons. Field-specific pages/nodes: `intake:input_1532`; `intake_copied:input_1548`; `intake_rule:select_1550,input_1551,input_1552`; `internet_review:input_2374,input_2375,input_2376,input_2377,input_2379,select_2380`; `upload:upload_2844`. Exact action examples are `intake:button_1534`, `intake_rule:button_1555`, `internet_review:button_2381`, `office_email_review:button_4307`, `receipt_failed:button_410`, `upload:button_2863`, `upload_progress:button_272` and the outcome buttons listed under L05-003.

**Source/current:** `MockFields.tsx:11–27` hand-builds controls instead of `FormField` / `Input` / `Select`; helper text has no described-by linkage. `MockNodes.tsx:29–38` hand-builds every body button and uses `--tx`/`--main` for primary fill/text instead of `.admin-button-primary`. Buttons directly inside the grid stretch to the content width, producing very wide Copy/Back/Continue bars on desktop. `internet_review`'s primary submit has the same full-width treatment even on desktop. The generic input branch provides no read-only treatment for the team receipt address.

**Visual evidence:** B intake, intake_rule, internet_review, office_email_review and upload views at both widths; C `intake-1280.png` still has a content-width Copy bar. At phone width the financial fields stack legibly; preserve that. No field-validation state or screen-reader behavior was exercised in this image-only review.

**Expected/minimum fix:** adapt the existing renderer onto `FormField.tsx:70–95`, `FormControls.tsx:55–85`, shared `.admin-button` semantic classes, and the existing action-row contract (`FormActions.tsx:29–41`) where the node represents form submission. Keep natural-width desktop actions and suitable phone targets; do not globally make every action a stretched banner. Keep the fixed inbox address selectable but read-only. Preserve input types, current values, authored buttons/outcomes, touch checkbox, and existing Help/WebMCP callbacks. Wire existing help/errors through the shared accessible contract; do not invent missing financial validation rules.

**Verify after implementation:** tab through rule fields and the receipt review at both widths; inspect label/help associations and focus ring; use the date control and category select; inspect the fixed address's selection without allowing it to become a fake editable inbox. Check each page's existing body actions still navigate identically, and primary/secondary controls retain readable theme tokens and 44px coarse-pointer targets. Recover via authored Back/reopen paths, preserving the current local form checkpoints. Scope: frontend shared renderer, no API or autosave expansion.

### L05-005 — P2: short records should use `RowList`, not interactive layout sections

**Affected exact rows:** `intake:section_1541`; `problems:section_4422,section_427,section_433`; `upload:section_2854,section_2860`; `upload_progress:section_264,section_270`. IDs are the same in mobile content.

**Current/source:** `MockNodes.tsx:60–65` makes an interactive `section` a wrapping flex `div role="button"`, and its children independently supply the title stack, trailing text and icon. Its contract does not own list semantics or stable main/trailing lanes. The current screenshots remain readable, but problems' OfficeLab reason wraps alongside “Compare changes” rather than a shared record layout; the three problem rows also put unrelated meanings in the trailing lane (Failed, an amount, and an action).

**Visual evidence:** B `problems-1280-0.png` / `problems-390-0.png`; intake and upload/progress pairs. The phone Problems tab correctly collapses to the shared selector; keep it. Chevrons are already visible; this is an adoption/alignment correction, not a claim they are missing.

**Smallest fix:** translate these known record structures onto `RowList` / `Row` (`RowList.tsx:49–75,147–182,205–210`), with filename/name and explanatory subtitle in the main lane, one concise status/value in the trailing lane and the existing disclosure destination. Preserve full failure reasons and keyboard activation. If the coordinator uses `DataTable` for an actual comparison list elsewhere, use its shared Open affordance (`DataTable.tsx:305–374`), not a second row shell. No search box, nested cards or pager is needed for these tiny lists.

**Verify after implementation:** from intake open the rule; from Problems open damaged scan, Eurotrain and OfficeLab; from upload/progress open each file state. Check keyboard and touch activation, complete wrapped subtitles and visible disclosure at 1280/390 with Help open/closed. Return with authored Back and confirm the intended list/tab remains selected. Scope: frontend list semantics/layout only; the destination's financial behavior is owned separately.

### L05-006 — P3: the page icon should identify the object

**Affected:** the 19 assigned screens other than `receipt_failed` and `receipt_processing`. The owning rendered node is `FinanceMockScreen`'s `ScreenHeader.leading` (there is no financial content-node ID for this substituted mark).

**Current/source:** `FinanceMockScreen.tsx:88–91` picks `fileText` only for IDs starting with `receipt`, and `credits` for everything else. Thus Studio internet, the retained original, the receipt-problems list, intake and upload all show a currency coin. `MockNodes.tsx:44–45` similarly reduces authored icons to a very small mapping. This is source-confirmed and visible throughout B/C; receipt_failed/processing already show the document mark.

**Smallest fix:** make the Finance presentation descriptor supply the owning surface's existing registry icon: `inbox`/`mail` for intake, `upload` for upload tasks, `fileText` for receipt details and retained source, and the existing Receipts destination mark for its lists. Canonical registry entries exist at `primitives/icons/registry.ts:217,230,238,296`. Keep exactly one `ScreenHeader` and its current Back/Help publishers; do not add another body heading or navigation framework.

**Verify after implementation:** inspect the 19 mapped headers at both widths, including title wrapping and Help overflow. Check that a title/icon adjustment leaves authored Back and native descriptor identity unchanged. Scope: browser presentation/descriptor only; no native build.

## Per-page disposition

Every row below covers its own desktop and phone layout. `B 1280:0 / 390:0` means the exact files `<id>-1280-0.png` and `<id>-390-0.png` in B. All listed segments were viewed. Every row also has its A phone image and D desktop segment 0 viewed; C additions are explicit. D phone captures remained unavailable for every row. “Page” and “Dialog” are the recommended create/edit presentation, not claims that a new implementation was tested.

| ID / title | Desktop and phone evidence viewed | Current layout verdict | Owning shared pattern / create-edit decision | Findings |
| --- | --- | --- | --- | --- |
| `intake` — Receipt intake | D 1280:0; B 1280:0 / 390:0; C 1280 / 390 | Compact sections and rule doorway readable; copy bar and custom rule row drift. | Intake home from Preferences; `Section` + shared read-only field/copy control + `RowList`; rule creation/edit in Dialog. | L05-004, L05-005, L05-006; child tasks L05-003 |
| `intake_accepted` — Email attachment accepted | D 1280:0; B 1280:0 / 390:0 | Short result uses a full page and wide Continue/Back bars. | Intake-owned `Notice`/Dialog result; no editor. Preserve Continue to processing. | L05-003, L05-004, L05-006 |
| `intake_copied` — Team receipt address | D 1280:0; B 1280:0 / 390:0 | Copy selection/feedback occupies a separate full page; address looks editable. | Inline address feedback; Dialog for direct-route fallback; no editor. | L05-003, L05-004, L05-006 |
| `intake_rejected` — Email attachment needs attention | D 1280:0; B 1280:0 / 390:0 | Reason wraps legibly; short decision unnecessarily detached from intake. | Intake recovery Dialog; keep replacement destination and Back; no editor here. | L05-003, L05-004, L05-006 |
| `intake_rule` — Receipt forwarding rule | D 1280:0; B 1280:0 / 390:0 | Three fields and checkbox fit; desktop form is over-wide and uses bespoke controls. | One shared `Dialog size="lg"` form for creation and editing, opened by Add/review row. | L05-003, L05-004, L05-006 |
| `intake_rule_saved` — Forwarding rule saved | D 1280:0; B 1280:0 / 390:0 | Success and agent follow-up readable; independent full page adds navigation for a tiny result. | Same Dialog result step or intake success status; no editor. | L05-003, L05-004, L05-006 |
| `internet_ready` — Studio internet · SI-028 | D 1280:0; B 1280:0 / 390:0 | Page composition passes: Ready, amounts/category and no-linked-transaction statement are readable. | Persistent receipt detail `PageBody` + status/facts; no creation/edit here. | Common L05-004, L05-006; no page-specific redesign |
| `internet_review` — Studio internet · SI-028 | D 1280:0; B 1280:0 / 390:0; phone also individual | Financial form has useful hierarchy; desktop net/tax align and phone fields stack. | Keep substantial review editor as a Page, shared fields/action contract. | L05-004, L05-006; page-vs-dialog decision passes |
| `office_email_ready` — OfficeLab · email purchase ready | D 1280:0; B 1280:0 / 390:0 | Readable status, amount/category and retained-source doorway. | Persistent receipt detail Page shared with its review state; no editor here. | Common L05-004, L05-006; source target L05-001 |
| `office_email_review` — OfficeLab · separate email purchase | D 1280:0; B 1280:0 / 390:0 | Review context and all three decisions visible; secondary actions stretch like page-wide bars. | Keep record review Page with shared actions, history/source doorways and explicit Mark ready. | L05-004, L05-006; source target L05-001 |
| `office_email_source` — Email purchase · retained original | D 1280:0; B 1280:0,1 / 390:0; phone also individual | Source values readable; embedded wireframe announcement remains. | Retained-file inspection Page using existing viewer/presentation family; no editor. | L05-001, L05-004, L05-006 |
| `problems` — Receipt problems | D 1280:0; B 1280:0 / 390:0; phone also individual | Three readable records, correct phone tab collapse; bespoke row lanes need canonical structure. | Receipt list home/tab; `RowList` or shared record table only if genuinely tabular; no editor/pager. | L05-004, L05-005, L05-006 |
| `processing_delayed` — OfficeLab.pdf · still processing | D 1280:0; B 1280:0 / 390:0 | Delay/retry guidance wraps; sparse persistent status is legitimate. | Same processing-task Page state, shared `Notice` and actions; no editor. | L05-004, L05-006; no modal requirement |
| `receipt_failed` — Receipt processing failed | D 1280:0; B 1280:0 / 390:0 | Page structure passes: document, Failed, reason, three recovery actions and retained original are clear. | Persistent receipt Page, shared Notice/action primitives; no editor on this state. | Common L05-004 only; no page-specific redesign |
| `receipt_processing` — OfficeLab.pdf | D 1280:0; B 1280:0 / 390:0 | Page structure passes: Processing, progress, saved-original explanation and exit/source actions. | Persistent processing Page; retain original/progress; no editor. | Common L05-004 only; ignore removed state selectors |
| `upload` — Add receipts | D 1280:0; B 1280:0 / 390:0,1; C 1280 / 390 | Useful entry alternatives and file rows; cleaned selection/count conflict is visible. | Multi-file task Page with human picker, one local selection presentation and shared record list. | L05-002, L05-004, L05-005, L05-006 |
| `upload_interrupted` — Checking upload result | D 1280:0; B 1280:0 / 390:0 | Interruption explanation and existing continuation readable; keep revisitable uncertainty state. | Upload task Page state; shared Notice/actions; no editor or real status polling requested. | L05-004, L05-006 |
| `upload_invalid` — Some files cannot be uploaded | D 1280:0; B 1280:0 / 390:0 | File reasons and retained selection fit a compact decision; detached full-page result is excessive. | Upload-owned Dialog; no financial editor. Preserve Continue and Back outcomes. | L05-003, L05-004, L05-006 |
| `upload_partial` — One file needs attention | D 1280:0; B 1280:0 / 390:0 | Page composition passes: successful/failed file distinction and all three recovery choices are readable. | Upload result Page with shared Notice/actions; replacement/manual editors remain separate destinations. | Common L05-004, L05-006; no page-specific redesign |
| `upload_progress` — Uploading receipts | D 1280:0; B 1280:0 / 390:0 | Progress and two per-file states legible; record rows/action styling remain bespoke. | Persistent task Page + shared progress/status and `RowList`; no editor/pager. | L05-004, L05-005, L05-006 |
| `upload_valid_subset` — Uploading valid file | D 1280:0; B 1280:0 / 390:0 | Single valid-file outcome and rejected-file exclusion are readable. | Upload task Page state, shared action; no editor, arbitrary calculation or new progress machinery. | Common L05-004, L05-006; no page-specific redesign |

## No-change decisions and boundaries

There are no wholly untouched pages if the shared action-style correction L05-004 is applied. These pages need **no page-specific restructuring or extra controls**: `internet_ready`, `office_email_ready`, `processing_delayed`, `receipt_failed`, `receipt_processing`, `upload_interrupted`, `upload_partial`, `upload_valid_subset`. Their sparse status/detail composition is legitimate. `internet_review` also passes the page-versus-dialog decision and responsive field arrangement.

Keep the shared `ScreenHeader`, authored Back actions, Finance menu and its icons, selected-team/view-only boundaries, superuser rollout, global automatic assistant, Help rail and WebMCP. Team context is not a reason to add a new filter or duplicate identity store. Do not change the current sample financial outcomes, add money calculations, wire a provider, or introduce a real backend upload/rule engine. English imported financial copy remains approved; newly introduced Nessie shell/dialog controls require all seven translations.

No assigned list warrants pagination: the largest is three problem records, and selected/uploading lists hold two files. If a later larger list genuinely pages, its owning shared `PaginationFooter` goes in `PageFooter` outside the content scroller. No extra totals, metrics, screens or catalog links are requested.

## Verification limits and handoff

- Reviewed **21 pages / 42 layouts**, with exact desktop/mobile JSON source for every page.
- Visually inspected **90 distinct input PNGs**: 44 B full-scroll segments, 21 A phone images, 4 C cleaned images, and 21 D cleaned desktop images. Contact sheets and repeated individual views are not additional input coverage.
- B coverage is complete for every assigned page and available segment: desktop `office_email_source` has segments 0/1; phone `upload` has segments 0/1; every other assigned page/width has segment 0.
- D cleaned desktop coverage is complete for all 21 assigned pages, each with segment 0 only in the available manifest. The cleaned full-scroll phone captures `<each of the 21 ledger IDs>-390-*.png` were unavailable and **not visually verified**. Their exact final segment counts cannot be claimed before those manifest rows exist. Intake/upload additionally have C cleaned phone images, with the manifest revision discrepancy stated above.
- No final implementation, live regular-user interaction, focus trap, screen reader, keyboard-open dialog, provider behavior, automated test pass, native build or final-branch screenshot match is claimed. Main/recovery journeys above are concrete acceptance work for the implementing coordinator, not completed tests.
- Layout review only: no functional benchmark was duplicated. L05-002 is a visible file-selection inconsistency; functional auditors retain ownership of action/outcome correctness.
- No PR, merge, watch, product/data edits, other-worktree writes or dependency changes were made. ChatterBox registration/inbox tools were not available in this review environment.

The coordinator owns implementation, later exact-revision capture verification, integration and delivery. This report is ready to integrate independently of those fixes.
