# Finance layout review 06 — scan, damaged and locked documents

The 30 assigned pages are readable at 1280 and 390 pixels, but their shared renderer still needs the normal Nessie control styling, compact action groups, proper phone records for captured pages, and task-sized dialogs. Three OfficeLab image surfaces still advertise the wireframe inside the document image. Keep the larger receipt editors as pages and preserve the authored outcomes and Back destinations.

## Ownership, revisions and evidence

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-660880c8`.
- Reviewer branch: `t3/finance-scan-layout-review` (initial T3 name `t3/660880c8`); initial HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product base requested: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Finance source reviewed: committed `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read through `git show` against the coordinator repository. No mutable coordinator files were used as final source.
- Both authored JSON variants were parsed for every assigned page, including node IDs, fields, image data, state bindings, context controls and navigation actions. Large image strings were decoded selectively, rather than printed as JSON inventories.
- Normal Nessie component examples below were read from this review worktree at `fb8e7bf…`. A comparison against `28ae7f94…` found no changes to the cited Contacts, table, field, page-body or CRM editor examples. Dialog/ConfirmDialog have newer pending/phone-action refinements at the reviewer base; their shared overlay architecture exists at both revisions.
- Environment: Windows Maxis; source and supplied-image review only. No dependency install, server, build, database, API/provider operation, native build, product edit or delegated work was run.

Evidence keys used in the per-page table:

| Key | Exact location and revision | What was inspected |
| --- | --- | --- |
| P | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<id>-<width>.png`, source `27f06782de29deee515d89f23780045abce49250` | All 60 supplied 1280/390 first-viewport images, using 30 labelled pairs at original resolution. This establishes the visible body, actual shared Help entry and older shell. It does not prove final shell pixels. |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<id>-<width>-<segment>.png`, requested base `edfd196…` | All 68 currently indexed full-scroll segments for these pages: 35 desktop and 33 phone. Every listed segment was visually inspected with `view_image`, individually for desktop and in nine labelled native-resolution phone sheets. |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after\<id>-<width>.png` | Four copy-cleaned captures for `damaged_manual` and `locked_manual`, both widths. The supplied description calls this `28ae7f94…`, but its actual `results.json` records `48d9b5669a80b4093166f7033f04d6483b493bee`. Their visible copy matches the cleanup, but I do not claim these are exact-commit proof for `28ae7f94…`. |
| A | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after\` | Not available at the initial review snapshot. The final evidence addendum records availability at handoff. |

Derived evidence and selective node analysis live only in `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\06-scan-damaged-locked`. The `*-prior-pair.png` files label each source image; `before-phone-01.png` through `before-phone-09.png` label all 33 phone segments. No screenshots were added to Git.

The B captures often show a loading sidebar in segment 0, and a settled sidebar in a later segment. They also lack the global assistant host visible in P. Those capture conditions are not evidence that the final product should lose Help, global assistant or navigation. This review concerns the Finance content. Removed mock notices, resets, catalog links and state shortcuts visible in P/B are already-owned cleanup, not findings asking for their restoration.

## Canonical patterns and legitimate exceptions

| Pattern | Actual source evidence | Application here |
| --- | --- | --- |
| Normal full-page list | `admin/src/pages/comms/CommsContactsPage.tsx:256` builds `ListToolbar`; `:371` opens `PageBody`; `:391` renders `ContactsTable`; `:408` puts `PaginationFooter` in sibling `PageFooter`. | Finance record lists should use the same composition when they are paged. This tranche has only one bounded two-row capture list; it needs no search toolbar or pager. |
| Shared records | `admin/src/components/shared/DataTable.tsx:23` makes record tables own their frame; `:98`/`:104` expose row opening and its labelled disclosure; `:124` defines `stackBelowSm`; `:306` and `:352` render opening behavior and the trailing action. `admin/src/components/shared/RowList.tsx:14` describes non-tabular records; `:160` exposes trailing controls. | Desktop `scan_pages` already uses DataTable, but its phone counterpart bypasses record semantics. Use shared rows or stacked DataTable cells, keep page actions with page 2, and show disclosure only for a real authored destination. Do not invent a dead chevron. |
| Scroll and section ownership | `admin/src/components/shared/PageBody.tsx:39` owns scrolling; `:50`/`:55` put PageFooter outside it; `:76`/`:93` make Section a heading and content without a frame. | Retain the shared gutter and one body scroller. Source inspection pages are document viewers, not tables. Their page sequence does not need a list paginator. No nested cards are needed. |
| Pagination only when useful | `admin/src/components/shared/PaginationFooter.tsx:53` through `:57` suppress a one-page strip at the normal size. | No paginator on the two captured pages, the one-page selection, a receipt detail, or an image. If a future real list becomes paged, its controls belong in PageFooter, never a final row inside MockNodes. |
| Field and error contract | `admin/src/components/shared/FormField.tsx:61`/`:73`/`:83` compose label, help and error IDs. `admin/src/components/shared/FormControls.tsx:55`, `:74`, `:90` supply Input, Select and Textarea with shared class and accessibility context. | Use these for all 19 editor fields and both file controls. Keep date semantics and existing entered values. Wire any existing authored field error to its field; this is not a request for new financial validation/computation. |
| Small creation/task dialog | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses Dialog and `:69` hosts the shared form; `admin/src/components/shared/Dialog.tsx:32` bounds phone height, `:81` supports a fixed footer, `:154` uses the common overlay controller. | A single replacement file and its confirm/cancel decision fit this owner. Three-way recovery choices use Dialog, rather than pretending they are a binary ConfirmDialog. |
| Confirmation | `admin/src/components/shared/ConfirmDialog.tsx:72` starts focus on Cancel and `:77` composes Dialog. | Appropriate for a genuinely destructive confirmation if one already exists. Do not add redundant confirmations to ordinary scan navigation or marking a reviewed document ready. |
| Larger detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147`/`:157` keep the shared header and page; `:214` hosts CrmRecordForm. `CrmRecordFields.tsx:79`/`:81` uses a responsive two-column field grid, with wide controls spanning columns. | The six/seven-field manual and extracted-document editors belong on pages. Use the field/grid composition without copying CRM APIs, autosave rules or identity data. Financial review keeps its authored explicit Save/Mark ready decisions. |
| Shared action treatment | `admin/src/components/shared/FormActions.tsx:29` right-aligns commit actions; `admin/src/components/shared/ConfirmDialog.tsx:92`/`:102` use `admin-button` variants. `docs/standards/design-system.md:669` names the single control system. | Body actions use `admin-button`, semantic variants and a wrapping action group. A full-width phone primary can be deliberate; every desktop secondary should not stretch across 1000 pixels. |
| One header/Help/navigation owner | `admin/src/components/shared/ScreenHeader.tsx:29` describes the one header, `:63` owns Back, `:73` provides the object mark. `docs/navigation/overlays.md` defines shared overlay Back/focus/portal ownership; `docs/navigation/native-shell.md` defines the shared screen descriptor. | Keep the existing Finance useOpenRoute, authored Back and shared Help/global assistant. Never add another header, custom overlay stack or body Help button. |

Read: AGENTS.md, `skills/ui-design/SKILL.md`, design-system standard/catalog, navigation overview plus overlays, page types, Back/layout and header/native contracts, and `docs/testing/finance-mock.md`. Unslop was fetched from `UnlikeOtherAI/nessie-skills` as instructed. The local Finance guide still describes some removed catalog/reset chrome; the user's explicit cleanup brief and committed presentation layer take precedence over that stale text.

## Ranked findings

### L06-001 — P1: remove wireframe announcements embedded in the OfficeLab image

Affected pages and exact nodes: `scan_check/image_252`, `scan_reordered_source/image_3599`, `scan_single_source/image_3586`, in both authored variants.

Current: the image itself begins “FICTIONAL DOCUMENT · WIREFRAME”. This survives the presentation text mapping because `MockNodes.tsx:117` renders the embedded data-image as bytes. The decoded SVG at committed `28ae7f94…` still contains that text. Expected: the supplied receipt remains useful financial evidence, without an implementation announcement.

Visual evidence: P `scan_check-1280.png` and `scan_check-390.png`; B `scan_check-1280-0.png`/`-1.png`, `scan_check-390-0.png`; B `scan_reordered_source-1280-0.png`/`-1.png`, `-390-0.png`; B `scan_single_source-1280-0.png`/`-1.png`, `-390-0.png`.

Smallest frontend fix: clean the authored SVG asset through its existing source/generator ownership, removing only the announcement line while retaining supplier, reference, date, line description, currency, net, VAT, total and existing source-history information. Do not crop off financial content or put the announcement in a replacement banner. The shared image renderer remains the owner of sizing. This is the image follow-up already identified in the task, not a request to restore or add disclosures.

Verify: Scan → Check → captured original at 1280/390; inspect the top and bottom of each image and the return action. Exercise the one-page and reordered source paths and confirm the order/count labels remain correct. No API/backend work.

### L06-002 — P2: use shared button styling and task-sized action groups

Affected: all 30 pages; exact visible body action IDs are listed in the node appendix. Context Switch team/Finance menu buttons pass through the same renderer and should inherit the same shared class contract.

Current: `MockNodes.tsx:29` through `:38` hand-builds button radius, colors, padding and focus behavior; `:73` stretches direct children of the generic stack. Most short detail pages become two or three 1000-pixel-wide button bars on desktop. Primary body actions use text color as their background rather than the normal accent action token. Expected: the same `admin-button` variants as the real Nessie examples above, actions grouped beside their decision, clear primary hierarchy and preserved phone touch targets.

Visual evidence: P/B `damaged_ready`, `damaged_review`, `locked_manual_review`, `locked_ready`, `scan_one_page`, `scan_reordered_processing`, `scan_single_review`, all at both widths; the per-page table maps every other affected screen. `locked_transaction` and `scan` already wrap their authored action row, so preserve that useful layout while replacing the custom control styling.

Smallest frontend fix: change the shared Finance button presentation to canonical `admin-button` semantic variants. Compose consecutive task actions into a wrapping, intrinsic-width group on desktop; editor commit actions use FormActions or the existing shared header Save slot. Preserve authored order/importance and use a deliberate phone stack where long labels need the width. Do not add a bespoke Button abstraction simply to rename CSS.

Verify: each listed body action remains present and its authored local transition still runs; keyboard focus remains visible; long `Confirm paper invoice and mark ready` wraps/fits at 390; no horizontal scrolling; coarse-pointer targets stay at least 44 pixels. Keep shared Help, automatic assistant/WebMCP observation and selected-team boundaries. No backend work.

### L06-003 — P2: keep the large editors as pages, with shared fields and a responsive form grid

Affected exact nodes: `damaged_manual/input_2977`–`input_2982`, `select_2983`, `button_2984`; `locked_manual/input_3064`–`input_3069`, `button_3070`, `button_3071`; `locked_review/input_3008`–`input_3013`, `button_3015` and `button_3061`. Both variants retain these body IDs.

Current: `MockFields.tsx:11` through `:26` implements raw field controls and a separate label/helper layout. Every field spans the desktop page in a one-column stack, even supplier/reference and net/tax/total. On `locked_review`, the Compare original action also comes before the status pill. Expected: standard labels, focus and error association, related fields aligned on desktop, one readable phone column, and status before the editor's comparison action.

Visual evidence: B all segments of `damaged_manual` and `locked_review` at both widths, B `locked_manual` desktop 0 and phone 0/1, plus C all four copy-cleaned editor captures. C confirms the cleanup removes substantial chrome, so a missing first-fold Save in older P/B is not proof of a final unreachable action. The remaining problem is inconsistent controls and unnecessary desktop form height.

Smallest frontend fix: use FormField and shared Input/Select, group these existing fields in a responsive two-column form section like CrmRecordFields, and retain the full-width page gutter. Group amounts coherently; keep field labels and any helper/error rows aligned. Put the status above Compare original in `locked_review`; preserve the comparison doorway and explicit review submit. Do not move these editors into a small popup, impose an arbitrary narrow page cap, invent extra required fields or replace authored sample outcomes with a computation engine.

Verify: enter/edit each field, navigate to review and back, inspect retained values, Save/Mark ready and the original-comparison doorway. Check date controls and the final action at 390 with a soft-keyboard-sized viewport. Where an existing authored error is shown, assert its shared field association. No new financial calculations/backend work.

### L06-004 — P2: compact tasks should use the shared dialog over their originating page

Affected: `damaged_replace` (`upload_2997`, `button_2999`), `locked_replace` (`upload_3001`, `button_3003`), `locked_transaction` (`alert_896`, `button_897`–`button_899`), `scan_denied` (`alert_3034`, `button_3035`, `button_3036`), `scan_retake` (`paragraph_3026`, `button_3027`). Both widths.

Current: one file/one decision or a short recovery choice opens an otherwise mostly empty full page. The replacement tasks repeat the same retention explanation twice and their raw multi-file input sits beside a fixed authored selected-file sentence. Expected: a Dialog sized to the task, shared controls and reachable actions, while keeping the original page visible and its state intact. The three-way reconciled-transaction choice needs Dialog, not a destructive yes/no ConfirmDialog.

Visual evidence: P/B pairs for all five named pages. Each entire task fits comfortably at both widths in the supplied sample state; there is no long financial editor hidden below the fold.

Smallest frontend fix: introduce a deliberate presentation mapping for these exact compact tasks using the existing Dialog/useOverlay/OverlayPortal owner. Retain the authored routes as direct-entry states and preserve the original Back destination on dismissal; return to the actual originating page when opened in-context. Place the replacement control and the authored retained-source summary in one dialog body and the existing action in its footer. A replacement is one file; present the human selection separately from the fixed authored outcome without adding mock/prototype announcements. `scan_retake` remains the current sample capture decision; this proposal does not request camera APIs or a live camera implementation.

Verify: open each task through its real doorway, dismiss via Cancel/close/Escape/Back, reopen and complete the current local outcome. Verify focus return, phone scroll/footer reachability and no overlay that obscures shared Help. For replacement, retain the failed-document identity/history; for the correction choice, Keep unchanged returns without changing the sample record. Backend behavior belongs to the separate functional audit and is outside this layout fix.

### L06-005 — P2: captured pages need record grouping and actions attached to the affected page

Affected: `scan_pages/table_3021`, desktop table and mobile stack; mobile `section_20071`, `section_20075`, `paragraph_20068`–`paragraph_20074`; `button_3022`–`button_3025`. Related order/selection summaries: `scan_reordered/paragraph_3031`, `button_3032`/`button_3033`; `scan_one_page/paragraph_3028`, `button_3029`/`button_3030`.

Current: desktop has a shared two-row DataTable, but its “Action” column actually holds descriptive text; three separate full-width controls below it all act on page 2. Phone re-authors the table as six plain paragraphs, with no row boundary or disclosure. Reordered and one-page states collapse the same record concept into prose. Expected: a small, recognizable list of captured-page records with a visible order, description and the existing available actions attached to page 2.

Visual evidence: B `scan_pages-1280-0.png` and `scan_pages-390-0.png`, plus B/P `scan_reordered` and `scan_one_page` at both widths. No clipped text or horizontal overflow was observed; the issue is association and hierarchy.

Smallest frontend fix: keep one bounded capture-record presentation using DataTable with stacked phone cells or shared RowList/Row. Label the descriptive value as content/details rather than Action. Put the existing retake/remove/reorder actions in page 2's trailing action menu/group, with `Use these 2 pages` as the list's primary commit. Reuse the same record shape in the one-page and reordered states. Preserve the existing choices and outcomes; do not invent a new page editor. If a row opens an existing source view, use the standard trailing disclosure; if no authored row destination exists, keep a noninteractive record without a fake chevron. Two rows need no search or pagination.

Verify: identify page 2 and its available actions at both widths; remove it and inspect the one-page list; restore it; reorder and inspect the new ordered records; use that order, view the captured original, and return with the same page count/order. No backend/storage changes.

### L06-006 — P2: render the damaged-source sentence as a sentence

Affected: `damaged_processing/paragraph_3496`; desktop child nodes `paragraph_10927`, `paragraph_10928`, `paragraph_10929`; mobile child nodes `paragraph_19925`, `paragraph_19926`, `paragraph_19927`.

Current: “Current source:”, the bound filename, and a leading period plus history sentence render as three blocks separated by the stack's 16-pixel gaps. The final paragraph visibly begins with a stranded period. The authored `gap:4` is ignored by `MockNodes.tsx:73`. Expected: one coherent sentence with a bound filename, followed by the retained-history explanation at normal prose spacing.

Visual evidence: P `damaged_processing` pair and B `damaged_processing-1280-0.png`, `damaged_processing-390-0.png`.

Smallest frontend fix: present this exact split-text group as inline text within a paragraph, preserving the binding to `damaged_source`. Do not globally turn all stack children into inline spans; forms and scan source sections rely on real block layout.

Verify: open the damaged original, replace it, return to processing and confirm the new current filename forms one grammatical sentence while the historical original remains named. Recheck both widths and a long filename. No backend work.

### L06-007 — P3: map document headers to their authored object icon

Affected: all 30 screen headers. The appendix lists the exact desktop/mobile authored icon node IDs. All 29 damaged/locked-document/scan screens author `receipt`; `locked_transaction` authors `wallet`.

Current: `FinanceMockScreen.tsx:90` chooses fileText only when the screen ID begins `receipt`, so every assigned page gets the generic credits/currency icon. `MockNodes.tsx:44` through `:45` also maps every unrecognized authored icon to credits. Expected: one consistent mark for the actual object: shared fileText/receipt mark for retained documents, and the existing shared transaction/account mark for `locked_transaction`.

Visual evidence: every P pair shows the same currency circle beside unrelated document titles; B reproduces it. Canonical object identity belongs to the existing ScreenHeader leading slot, not another body heading or custom SVG.

Smallest frontend fix: map the authored header icon through one finite shared icon adapter and pass it to ScreenHeader; use the current shared icon family and size. Keep Back and the header's one Help/Chat action. Do not add badges or descriptions into the title row.

Verify: inspect each assigned header at 1280/390, including long `RR-023 · review manual details` and `Captured original · OfficeLab`, with Help open/closed through the existing host. No navigation, permissions or backend change.

## Per-page dispositions

`P both` means both exact first-viewport source images were visually inspected. `B D0,1 / M0` means desktop segments 0 and 1 and phone segment 0 under the B path above. Every row has source review for both variants. The common L06-002 and L06-007 findings apply even where the page's own composition is otherwise a pass.

| ID / title | Desktop evidence | Phone evidence | Current layout verdict | Proposed shared owner | Create/edit/task decision | Findings |
| --- | --- | --- | --- | --- | --- | --- |
| `damaged_manual` — Enter receipt details | P; B 0,1; C | P; B 0,1; C | Seven readable labelled fields; excessive desktop stack; phone fits after copy cleanup. | PageBody + Section + FormField/Input/Select + FormActions | **Page**: substantial receipt editor. | L06-002,003,007 |
| `damaged_original` — Retained original | P; B 0 | P; B 0 | Clear unavailable-original explanation and two returns; oversized actions. | PageBody + plain explanatory section + shared action group | N/A: source inspection, keep page. | L06-002,007 |
| `damaged_processing` — Processing receipt | P; B 0 | P; B 0 | Status and recoveries readable; source/history sentence split incorrectly. | PageBody + Pill + coherent paragraph + shared actions | N/A: processing/recovery state. | L06-002,006,007 |
| `damaged_ready` — Paper Depot · PD-493 | P; B 0 | P; B 0 | Compact ready summary is sufficient; full-width desktop navigation bars. | PageBody + Pill + shared action group | N/A: result detail, keep page. | L06-002,007 |
| `damaged_replace` — Replace receipt original | P; B 0 | P; B 0 | One file/task; repeated explanation; raw input and oversized confirm. | Shared Dialog + FormField/file control + footer | **Dialog**: one replacement decision. | L06-002,004,007 |
| `damaged_review` — Review receipt | P; B 0 | P; B 0 | Review summary and correct/ready actions wrap legibly. | PageBody + Pill + shared action group | N/A; larger correction editor stays `damaged_manual` page. | L06-002,007 |
| `damaged_saved` — Receipt saved | P; B 0 | P; B 0 | Saved values and next doorways are readable; no extra widgets needed. | PageBody + Pill + shared action group | N/A: authored result state. | L06-002,007 |
| `locked_manual` — Enter invoice details | P; B 0; C | P; B 0,1; C | Six fields; one-column desktop waste; phone values and actions readable. | PageBody + responsive FormField grid + FormActions | **Page**: substantial invoice editor. | L06-002,003,007 |
| `locked_manual_ready` — RR-023 · manually reviewed | P; B 0 | P; B 0 | Ready state correctly retains encrypted-source warning; no clipping. | PageBody + Pill + shared action group | N/A: result detail, keep page. | L06-002,007 |
| `locked_manual_review` — RR-023 · review manual details | P; B 0 | P; B 0 | Status and paper-confirmation decision fit; long primary fits at 390. | PageBody + Pill + shared action group | N/A; correction remains full editor page. | L06-002,007 |
| `locked_processing` — Invoice processing | P; B 0 | P; B 0 | Clear replacement/source state with one next action. | PageBody + Pill + intrinsic shared action | N/A: processing state. | L06-002,007 |
| `locked_ready` — Riverside Repairs · RR-023 | P; B 0 | P; B 0 | Amount/due/unpaid/source summary and view-original doorway readable. | PageBody + Pill + shared action group | N/A: receipt detail. | L06-002,007 |
| `locked_ready_source` — Original · RR-023 | P; B 0 | P; B 0 | Plain retained-source summary, intentionally no fabricated document preview. | PageBody + source section + shared return action | N/A: source inspection page. | L06-002,007 |
| `locked_replace` — Replace locked invoice | P; B 0 | P; B 0 | One-file replacement repeats context; plenty of unused page. | Shared Dialog + FormField/file control + footer | **Dialog**: one replacement decision. | L06-002,004,007 |
| `locked_review` — Locked_invoice · review | P; B 0,1 | P; B 0,1 | Six-field editor is readable; Compare precedes status; long desktop stack. | PageBody + Pill + responsive FormField grid + FormActions | **Page**: substantial extracted-document editor. | L06-002,003,007 |
| `locked_source` — Original · RR-023 | P; B 0 | P; B 0 | Same readable source-summary pattern as ready source; different correct return. | Reuse one source section parameterized by return | N/A: source inspection page. | L06-002,007 |
| `locked_transaction` — Correct reconciled transaction | P; B 0 | P; B 0 | Warning is clear; three choices wrap well, but task does not need a blank page. | Shared Dialog + Notice + wrapping shared choices | **Dialog**, not binary ConfirmDialog. | L06-002,004,007 |
| `scan` — Scan receipt | P; B 0 | P; B 0 | Sample camera placeholder/instruction/actions fit. Preserve authored recovery without restoring removed state shortcuts. | PageBody + bounded capture surface + shared actions + existing Help | N/A: capture flow page; no live camera/API requested. | L06-002,007 |
| `scan_check` — Check your scan | P; B 0,1 | P; B 0 | Receipt is legible; desktop final doorway needs scroll in B; image carries wireframe announcement. | PageBody + shared image sizing + wrapping actions | N/A: image inspection page. | L06-001,002,007 |
| `scan_denied` — Camera unavailable | P; B 0 | P; B 0 | Notice and recovery fit; one sparse page for two choices. | Shared Dialog + Notice + shared recovery actions | **Dialog** over scan; direct-entry dismissal retains authored Back. | L06-002,004,007 |
| `scan_one_page` — Review captured page | P; B 0 | P; B 0 | Selection is explained, but loses record shape used by two-page state. | Same bounded capture RowList/DataTable composition | N/A: capture review page, no tiny edit dialog needed. | L06-002,005,007 |
| `scan_pages` — Review captured pages | P; B 0 | P; B 0 | Desktop table readable; phone has six loose paragraphs; actions detached from page 2. | DataTable/RowList with per-record controls; no pager | N/A: capture review page. | L06-002,005,007 |
| `scan_reordered` — Review page order | P; B 0 | P; B 0 | New order readable as prose; use the same capture records for confidence. | Same bounded capture records + shared commit actions | N/A: order review page. | L06-002,005,007 |
| `scan_reordered_processing` — OfficeLab scan · 2 pages | P; B 0 | P; B 0 | Count/order/status and next action fit. | PageBody + Pill + shared action | N/A: processing state. | L06-002,007 |
| `scan_reordered_review` — OfficeLab · captured receipt | P; B 0 | P; B 0 | Amount, selected order and review status readable; source doorway preserved. | PageBody + Pill + shared action group | N/A: review state, no new form. | L06-002,007 |
| `scan_reordered_source` — Captured original · OfficeLab | P; B 0,1 | P; B 0 | Page 1 text and page 2 image sequence readable; image announcement remains. | PageBody + two plain Sections + shared image/return | N/A: multi-page evidence inspection page. | L06-001,002,007 |
| `scan_retake` — Retake page 2 | P; B 0 | P; B 0 | Only retention sentence and one capture action; compact decision. | Shared Dialog + existing sample capture action | **Dialog** for current content; a future real camera can require a flow page. | L06-002,004,007 |
| `scan_single_processing` — OfficeLab scan · 1 page | P; B 0 | P; B 0 | Single-page source count, status and next action fit. | PageBody + Pill + shared action | N/A: processing state. | L06-002,007 |
| `scan_single_review` — OfficeLab · captured receipt | P; B 0 | P; B 0 | Net/tax/total and one-page scope readable; source/ready actions fit. | PageBody + Pill + shared action group | N/A: review state, no new editor. | L06-002,007 |
| `scan_single_source` — Captured original · OfficeLab | P; B 0,1 | P; B 0 | One-page evidence image readable; full return inspected; announcement remains. | PageBody + Section + shared image/return | N/A: evidence inspection page. | L06-001,002,007 |

## No-change decisions and limits

No page is an unconditional pass because every assigned header shares L06-007 and every assigned body shares L06-002. No further page-specific layout change is needed for: `damaged_original`, `damaged_ready`, `damaged_review`, `damaged_saved`, `locked_manual_ready`, `locked_manual_review`, `locked_processing`, `locked_ready`, `locked_ready_source`, `locked_source`, `scan`, `scan_reordered_processing`, `scan_reordered_review`, `scan_single_processing`, `scan_single_review`. Keep these compositions short; do not add metrics, ornamental cards, pagination or extra confirmation steps.

The source summaries on `damaged_original`, `locked_source` and `locked_ready_source` accurately describe the supplied sample outcome. A new original-file renderer, real file bytes/download, OCR, camera permission implementation, ledger posting and financial computations are outside this layout review. No absent backend is classified as a layout defect.

No new parallel Help system, assistant, WebMCP dispatcher, team switcher, identity store or permission model is proposed. Small dialogs must still use the existing global assistant/overlay integration. English imported financial copy is approved; any new Nessie control labels introduced by the implementation need all seven locales. The coordinator owns implementation and subsequent actual-user interaction/recovery verification; supplied screenshots establish appearance, not a successful click journey run by this reviewer.

Initial visual review totals: **30 pages, 60 distinct desktop/phone layouts, 132 source screenshots/segments inspected** (60 P + 68 B + 4 C). This is 78 `view_image` presentations, including the 39 labelled contact sheets; contact-sheet derivatives are not counted as extra source captures. No code tests were run for this report-only change.


## Exact node map for shared findings

Body IDs are the same in desktop/mobile JSON unless a row explicitly names mobile nodes in the findings. Context controls differ by variant. Header icon IDs below refer to the authored node that the current header adapter ignores. These are structural identifiers, not content heuristics.

| Page | Visible body action IDs (L06-002) | Context button IDs, desktop / phone (L06-002) | Authored header icon, desktop / phone (L06-007) |
| --- | --- | --- | --- |
| `damaged_manual` | `button_2984` | button_10948 / button_19943, button_19944 | icon_10938 / icon_19935 |
| `damaged_original` | `button_3084`, `button_3085` | button_11373 / button_20301, button_20302 | icon_11363 / icon_20293 |
| `damaged_processing` | `button_2973`, `button_2974`, `button_2975` | button_10931 / button_19929, button_19930 | icon_10918 / icon_19918 |
| `damaged_ready` | `button_2995`, `button_4501` | button_10999 / button_19985, button_19986 | icon_10989 / icon_19977 |
| `damaged_replace` | `button_2999` | button_11016 / button_19999, button_20000 | icon_11006 / icon_19991 |
| `damaged_review` | `button_2991`, `button_2992` | button_10982 / button_19971, button_19972 | icon_10972 / icon_19963 |
| `damaged_saved` | `button_2987`, `button_2988` | button_10965 / button_19957, button_19958 | icon_10955 / icon_19949 |
| `locked_manual` | `button_3070`, `button_3071` | button_11322 / button_20259, button_20260 | icon_11312 / icon_20251 |
| `locked_manual_ready` | `button_3079`, `button_3080` | button_11356 / button_20287, button_20288 | icon_11346 / icon_20279 |
| `locked_manual_review` | `button_3074`, `button_3075`, `button_3076` | button_11339 / button_20273, button_20274 | icon_11329 / icon_20265 |
| `locked_processing` | `button_3006` | button_11050 / button_20027, button_20028 | icon_11040 / icon_20019 |
| `locked_ready` | `button_3018`, `button_3062` | button_11084 / button_20055, button_20056 | icon_11074 / icon_20047 |
| `locked_ready_source` | `button_3060` | button_11305 / button_20245, button_20246 | icon_11295 / icon_20237 |
| `locked_replace` | `button_3003` | button_11033 / button_20013, button_20014 | icon_11023 / icon_20005 |
| `locked_review` | `button_3061`, `button_3015` | button_11067 / button_20041, button_20042 | icon_11057 / icon_20033 |
| `locked_source` | `button_3057` | button_11288 / button_20231, button_20232 | icon_11278 / icon_20223 |
| `locked_transaction` | `button_897`, `button_898`, `button_899` | button_6740 / button_15924, button_15925 | icon_6730 / icon_15916 |
| `scan` | `button_249`, `button_250` | button_5350 / button_14662, button_14663 | icon_5330 / icon_14644 |
| `scan_check` | `button_253`, `button_254`, `button_255`, `button_3019` | button_5374 / button_14683, button_14684 | icon_5357 / icon_14668 |
| `scan_denied` | `button_3035`, `button_3036` | button_11169 / button_20133, button_20134 | icon_11159 / icon_20125 |
| `scan_one_page` | `button_3029`, `button_3030` | button_11135 / button_20105, button_20106 | icon_11125 / icon_20097 |
| `scan_pages` | `button_3022`, `button_3023`, `button_3024`, `button_3025` | button_11101 / button_20077, button_20078 | icon_11091 / icon_20061 |
| `scan_reordered` | `button_3032`, `button_3033` | button_11152 / button_20119, button_20120 | icon_11142 / icon_20111 |
| `scan_reordered_processing` | `button_3591` | button_13159 / button_22019, button_22020 | icon_13149 / icon_22011 |
| `scan_reordered_review` | `button_3594`, `button_3595` | button_13176 / button_22033, button_22034 | icon_13166 / icon_22025 |
| `scan_reordered_source` | `button_3601` | button_13189 / button_22045, button_22046 | icon_13183 / icon_22039 |
| `scan_retake` | `button_3027` | button_11118 / button_20091, button_20092 | icon_11108 / icon_20083 |
| `scan_single_processing` | `button_3580` | button_13112 / button_21979, button_21980 | icon_13102 / icon_21971 |
| `scan_single_review` | `button_3583`, `button_3584` | button_13129 / button_21993, button_21994 | icon_13119 / icon_21985 |
| `scan_single_source` | `button_3588` | button_13142 / button_22005, button_22006 | icon_13136 / icon_21999 |

## Final evidence availability

Handoff snapshot: 2026-11-07T21:00:54.590Z. The full-scroll `layout/after` directory is still absent. All available B segments for all 30 pages and both widths were inspected. Exact final `28ae7f94…` full-scroll visual verification is **unclaimed for all 60 page/width combinations below**; no segment count/dimensions can be asserted before an after result index exists. The renderer/source findings are against committed `28ae7f94…`, not an assertion that earlier screenshots are pixel-identical to it.

Missing after captures, all segments under `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`:

| Page | Desktop not visually verified at final revision | Phone not visually verified at final revision |
| --- | --- | --- |
| `damaged_manual` | `damaged_manual-1280-*.png` | `damaged_manual-390-*.png` |
| `damaged_original` | `damaged_original-1280-*.png` | `damaged_original-390-*.png` |
| `damaged_processing` | `damaged_processing-1280-*.png` | `damaged_processing-390-*.png` |
| `damaged_ready` | `damaged_ready-1280-*.png` | `damaged_ready-390-*.png` |
| `damaged_replace` | `damaged_replace-1280-*.png` | `damaged_replace-390-*.png` |
| `damaged_review` | `damaged_review-1280-*.png` | `damaged_review-390-*.png` |
| `damaged_saved` | `damaged_saved-1280-*.png` | `damaged_saved-390-*.png` |
| `locked_manual` | `locked_manual-1280-*.png` | `locked_manual-390-*.png` |
| `locked_manual_ready` | `locked_manual_ready-1280-*.png` | `locked_manual_ready-390-*.png` |
| `locked_manual_review` | `locked_manual_review-1280-*.png` | `locked_manual_review-390-*.png` |
| `locked_processing` | `locked_processing-1280-*.png` | `locked_processing-390-*.png` |
| `locked_ready` | `locked_ready-1280-*.png` | `locked_ready-390-*.png` |
| `locked_ready_source` | `locked_ready_source-1280-*.png` | `locked_ready_source-390-*.png` |
| `locked_replace` | `locked_replace-1280-*.png` | `locked_replace-390-*.png` |
| `locked_review` | `locked_review-1280-*.png` | `locked_review-390-*.png` |
| `locked_source` | `locked_source-1280-*.png` | `locked_source-390-*.png` |
| `locked_transaction` | `locked_transaction-1280-*.png` | `locked_transaction-390-*.png` |
| `scan` | `scan-1280-*.png` | `scan-390-*.png` |
| `scan_check` | `scan_check-1280-*.png` | `scan_check-390-*.png` |
| `scan_denied` | `scan_denied-1280-*.png` | `scan_denied-390-*.png` |
| `scan_one_page` | `scan_one_page-1280-*.png` | `scan_one_page-390-*.png` |
| `scan_pages` | `scan_pages-1280-*.png` | `scan_pages-390-*.png` |
| `scan_reordered` | `scan_reordered-1280-*.png` | `scan_reordered-390-*.png` |
| `scan_reordered_processing` | `scan_reordered_processing-1280-*.png` | `scan_reordered_processing-390-*.png` |
| `scan_reordered_review` | `scan_reordered_review-1280-*.png` | `scan_reordered_review-390-*.png` |
| `scan_reordered_source` | `scan_reordered_source-1280-*.png` | `scan_reordered_source-390-*.png` |
| `scan_retake` | `scan_retake-1280-*.png` | `scan_retake-390-*.png` |
| `scan_single_processing` | `scan_single_processing-1280-*.png` | `scan_single_processing-390-*.png` |
| `scan_single_review` | `scan_single_review-1280-*.png` | `scan_single_review-390-*.png` |
| `scan_single_source` | `scan_single_source-1280-*.png` | `scan_single_source-390-*.png` |

The four C captures provide visible copy-cleaned editor evidence with the metadata caveat above; they do not fill this exact-revision after-sweep gap. A final post-push check found that the after directory had started, with 50 unrelated layouts indexed and **no assigned-page files or results yet**. All 60 assigned after layouts therefore remain unverified. The coordinator must inspect the eventual after captures and run the changed user/recovery flows after implementing these findings. This report does not claim that any finding is fixed.
