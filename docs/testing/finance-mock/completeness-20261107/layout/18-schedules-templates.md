# Finance layout review 18: schedules and transaction templates

The shared page frame is already in place. The work belongs in the Finance presentation adapter: adopt the shared field/action and record-list patterns, put real paging outside the content scroller, keep invalid fields in their editor, and use a dialog for the two compact tasks identified below. Keep the larger schedule and transaction editors as pages.

This is a review report, not an implementation or a functional-completeness sign-off. No product, authored-data, API, provider, identity, native-build or shared-document changes were made.

## Ownership and source revisions

- Assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-16c8c62c`.
- Branch: `t3/review-finance-schedules-templates`.
- Worktree base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Assigned product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Reviewed Finance source: committed `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read with `git -C C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107 show <revision>:<file>`. Mutable integration-worktree files were not treated as product source.
- Normal Nessie component examples were read from this review worktree at `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. References below identify that revision separately from the Finance source.
- Exact desktop and mobile JSON for all 25 assigned screens was parsed from the copy-cleaned commit. Hidden `rent_replaced` branches were read as conditional alternatives, not mistaken for duplicate visible records.
- External analysis directory: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\18-schedules-templates`. Read-only source snapshots and selective node inventories live there; they are not committed.

Read: `AGENTS.md`, `skills/ui-design/SKILL.md`, the design-system standard and catalog, navigation overview, overlay contract, relevant Finance/native screen-bar contract, and Finance mock verification guide. The report follows [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), fetched through `gh api`. The explicit no-subdelegation assignment takes precedence over the UI skill's separate reviewer step.

## Evidence key

All paths below are outside Git. Each matrix entry identifies the actual file inspected; a screenshot file's existence alone was not counted as visual review.

- **A**: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<id>-390.png`. Prior shared-Help capture revision `27f06782de29deee515d89f23780045abce49250`. All 25 phone images were opened individually with `view_image`. These show first folds only for long forms; complete B phone segments were subsequently inspected. The assignment supplies the Finance-source equivalence to `edfd`; the shared shell can differ.
- **B**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<id>-<width>-<segment>.png`. The coordinator identifies the captured source as `edfd19611e5fc4f5a8ca204300c59ac8f636d802`. The results manifest records scroll positions and content dimensions. Every available assigned segment is inspected and enumerated in the final evidence addendum below.
- **C**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after\<id>-<width>-<segment>.png`. Copy-cleaned captures, when available. Availability and the manifest's exact revision are recorded in the final evidence addendum; no unviewed final capture is claimed.

The removed mock banner, Reset, All mock screens, and “Prototype only: show another state” sections in A/B are excluded from the findings. Their absence in committed `mock-presentation.ts:7–15` and `FinanceMockScreen.tsx:87–105` was checked. Do not restore them. The remaining “Check invalid interval” controls are a separate, precisely identified cleanup gap in L18-001.

## Canonical patterns actually compared

These references are source evidence at the worktree base revision, not recollections or claims that the normal pages were browser-tested in this assignment.

| Pattern | Current canonical source and line evidence | Application and exception |
| --- | --- | --- |
| Normal list page | `admin/src/pages/comms/CommsContactsPage.tsx:325–421`: shared header, body with toolbar and `ContactsTable`, then sibling `PageFooter` containing `PaginationFooter` | Use this composition for the schedules directory and its existing second-page state. Do not add paging to a tiny complete template list. |
| Scrolling body and stable footer | `admin/src/components/shared/PageBody.tsx:30–60` | Body owns scrolling; footer is a shrinking-resistant sibling. A pager in the source node stack is still inside the scroller. |
| Search/filter row | `admin/src/components/shared/ListToolbar.tsx:40–63`; contacts toolbar at `CommsContactsPage.tsx:260–315` | Own search/filter geometry once. The finite authored sample must remain local; this review does not demand the canonical production list's API query machinery. |
| Record table and disclosure | `admin/src/components/shared/DataTable.tsx:35–65,98–105,124–130,305–330` | Use meaningful columns and the shared trailing open action. `stackBelowSm` is for per-record decisions; horizontal scrolling remains legitimate for genuinely comparative tables. Do not invent columns to force a table. |
| Non-tabular record list | `admin/src/components/shared/RowList.tsx:15–27,49–77,211–357` | A legitimate shared alternative for the two/three short schedule/template records. Its native row action, title/description and trailing disclosure replace the bespoke interactive section. Do not wrap it in another card. |
| One record's facts | `admin/src/components/shared/KeyValueList.tsx:5–16,42–94`; normal trigger detail adopts it in `admin/src/components/features/triggers/TriggerDetail.tsx:75` | The five schedule settings are named facts, not a financial ledger. A definition list is appropriate; desktop `DataTable` is not intrinsically broken, but the compiled phone prose duplicates “Setting” and “Value”. |
| Shared fields and errors | `admin/src/components/shared/FormField.tsx:61–95`; `FormControls.tsx:55–85` | Label, help, invalid state and announced error remain associated. Existing shared `Checkbox` usage in Finance is already correct and should remain. |
| Action and field appearance | `admin/src/styles.css:8750–8841`, including `.admin-input` and semantic `.admin-button-*` roles | Adopt these contracts, including theme focus and disabled states. Retain shared coarse-pointer targets. Do not replace them with Finance-only sizes or colors. |
| Compact creation | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60–90` | Shared `Dialog` hosts the existing form. A compact task does not require a second independent renderer. |
| Overlay safety and footer | `admin/src/components/shared/Dialog.tsx:32–90,125–162,167–185`; `ConfirmDialog.tsx:74–110` | Dialog owns focus, Back/Escape, portal and viewport-limited scrolling. `ConfirmDialog` fits a two-action confirmation, not a form containing a missed-entry selector. |
| Larger detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:145–157,186–218`: Back/header, page body, sections and the real `CrmRecordForm`; project general editor uses shared fields/sections at `admin/src/pages/project/settings/ProjectGeneralSection.tsx:3–6,103` onward | The multi-field schedule and missed-transaction editors legitimately remain full pages. Borrow layout primitives, not CRM identity storage or its server/autosave behavior. Explicit authored Finance save outcomes remain in scope. |

Finance source references below are at `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; `data/desktop.json` and `data/mobile.json` are under `admin/src/components/features/finance/`. Those files are compact JSON, so exact screen/node IDs are the useful location evidence.

## Ranked findings

### L18-001 — P1: invalid schedule fields are not shared field errors

**Affected:** `schedule_invalid`, nodes `alert_2190`, `input_2403`, `input_2404`, `input_2405`, `button_2191` in both authored layouts. Related author-only detours remain on `schedule_weekly/button_2153`, `schedule_yearly/button_2168`, and `schedule_custom/button_2183`.

**Current / expected:** Desktop C `schedule_invalid-1280-0.png` and phone A `schedule_invalid-390.png` show an orange summary, zero interval and an end date before the start. “Use 1 or more” and “Must follow the first occurrence” look like normal blue/gray help, not field errors. `MockFields.tsx:15–27` renders bare controls and ordinary paragraphs without `aria-invalid` or an error-description association. The route's one primary action leaves this editor for `schedule_custom`; the three editor actions named “Check invalid interval” are still authored scenario controls outside the removed prototype sections. A person should correct the field in the editor that explains the error.

**Smallest frontend fix:** Reuse the same schedule form for its invalid state. Map the two known invalid fields to `FormField.error`, keep genuine help separate, and retain the authored non-activation summary. Keep the invalid named route as the directly inspectable sample state, but expose it through form validation rather than a “show error” button. Remove the three “Check invalid interval” buttons from normal presentation. This requires no recurrence engine or arbitrary financial computation.

**Owner / canonical:** `MockFields.tsx:4–27`, Finance presentation adaptation, shared `FormField.tsx:73–94` and `FormControls.tsx:55–85`.

**Verify:** Open the editor from Schedules, submit the known invalid interval/end-date state, hear/see each field's error, correct it in place and reach the existing saved outcome. Back/Cancel must keep the authored origin; error focus must not disappear behind phone chrome. Reopen the invalid named route directly and confirm the same form/error layout. No backend dependency. Functional save/validation dispatch remains with the coordinator and benchmark auditors; this report did not execute it.

### L18-002 — P2: Finance body controls bypass the normal control system

**Affected:** All 25 assigned screens' visible body/context buttons; all fields on `schedule_new`, `schedule_custom`, `schedule_weekly`, `schedule_yearly`, `schedule_invalid`, `schedule_resume`, `schedules_no_matches`, `software_schedule_edit`, `software_missed_entry`, `template_edit`, `template_income`, and `template_transfer`. Exact affected field IDs are indexed below.

**Current / expected:** C `templates-1280-0.png` and `schedule_new-1280-0.png` show accent-blue header creation beside near-black body primary actions. A `template_edit-390.png` shows a different field/action family from the shared Nessie controls. `MockNodes.tsx:29–38` defines a bespoke minimum-height/radius/fill for every button; primary fill uses `--tx`, not the shared action role. `MockFields.tsx:11–27` likewise defines controls, labels and helper text independently. This loses the canonical select mark, label/error contract and normal focus styling; the custom focus behavior is a source finding, not a screenshot assertion.

**Smallest frontend fix:** Render input/select/textarea through `FormControls` inside `FormField` and buttons through `.admin-button` role classes. Keep authored values, action callbacks, node IDs/observed references and local checkpoints. Keep shared `Checkbox target="touch"` for weekday selection. Place the one form commit in the shared header action lane where appropriate, or the shared dialog footer for compact tasks; avoid a Finance-only full-width desktop action caused merely by grid stretching. Do not add a second Save or change the authored save model.

**Owner / canonical:** `MockFields.tsx:11–27`, `MockNodes.tsx:29–38`; `FormControls.tsx:34–85`, `FormField.tsx:78–94`, `styles.css:8750–8841`. This is one renderer correction, not 25 route implementations.

**Verify:** Compare editor/default/invalid and success/detail states at 1280 and touch 390. Tab through fields and actions; check focus, disabled semantics, label association, 44px touch action targets, long labels and theme contrast. Save and Back must retain the existing authored destinations. No API or native build is needed.

### L18-003 — P2: schedule/template records recreate the shared list row

**Affected:** `schedules/section_1145,section_1151` and replacement-account alternatives `section_4074,section_4080`; `schedules_page_2/section_2553`; `templates/section_1193,section_2223,section_2229`. IDs are shared between desktop and phone data.

**Current / expected:** C `schedules-1280-0.png`, `schedules_page_2-1280-0.png`, `templates-1280-0.png` and their A phone counterparts are readable, and already display chevrons. They still render through the bespoke interactive `<div role="button">` in `MockNodes.tsx:60–66`. The large title-to-metadata gap and independent wrapping are products of nested generic stacks, not the ordinary shared record row. Do not describe this as missing disclosure: disclosure is visibly present.

**Smallest frontend fix:** Adapt these record sections to one `RowList`/`Row` presentation with title, supporting account/currency/recurrence text, and a trailing status/value plus shared disclosure. A genuine multi-column schedule index can use `DataTable` with `onRowClick` and `rowActionLabel`; do not invent extra columns for these tiny authored lists. Preserve Use-template versus Open-schedule destinations and the `rent_replaced` visibility branch. Keep all useful financial text.

**Owner / canonical:** `MockNodes.tsx:60–73`; `RowList.tsx:49–77,211–357`, or `DataTable.tsx:98–105,305–330` for a tabular composition.

**Verify:** Open every listed row with pointer, Enter and touch. On phone, account/recurrence wraps within its row while status/value and disclosure remain readable. Back restores the selected list. Exercise the replacement-account branch without displaying both alternatives. No new selection feature or backend list contract is requested.

### L18-004 — P2: the existing second-page control is in the content scroller

**Affected:** `schedules_page_2/button_2300` in both layouts; owning `schedules` directory composition.

**Current / expected:** C `schedules_page_2-1280-0.png` and A `schedules_page_2-390.png` show a stretched Previous page button directly under the record. `FinanceMockScreen.tsx:92–102` sends all body nodes into `PageBody` and provides no sibling footer. There is no page-position/range context. The current capture is short enough that the misplaced control remains visible; its scroll ownership is established by source, not by a claim that it was hidden in this capture.

**Smallest frontend fix:** Lift the existing paging descriptor out of the content nodes into `PageFooter` + `PaginationFooter`, using the finite authored scenario's actual page metadata. Preserve the existing second-page route/outcome. If range/total metadata needs an explicit presentation descriptor, supply it from the authored finite inventory; do not infer or fabricate a live dataset. Do not add a pager to `templates` or a one-page two-record list just for symmetry, and do not restore the removed “Another list page” prototype button.

**Owner / canonical:** `FinanceMockScreen.tsx:87–103`; `PageBody.tsx:50–60`, `PaginationFooter.tsx:51–57,70–118`, `CommsContactsPage.tsx:407–421`.

**Verify:** Reach the existing paged state through the coordinator's real list path, use Previous/Next and the supported page-size control, and inspect position/range text. At both widths the body scrolls independently and the footer stays above native/browser bottom chrome. Single-page complete lists omit dead controls. Pure frontend; live server pagination is outside scope.

### L18-005 — P2: inactive recurrence-limit fields compete with the chosen end rule

**Affected:** `schedule_weekly/select_2148,input_2149,input_2150`; `schedule_yearly/select_2163,input_2164,input_2165`; `schedule_custom/select_2178,input_2179,input_2180`, both layouts.

**Current / expected:** The C two-segment desktop captures for each of these forms and A phone first folds show Ends = Never while both “Number of entries when limited” and “End date when limited” remain editable. The parsed nodes have no visibility condition for those fields. A phone user must scroll past mutually irrelevant choices before seeing preview and Save.

**Smallest frontend fix:** Use the selected structural end-rule value to reveal only its associated count or date field; Never shows neither. Keep values locally when the choice changes, preserve the existing preview/sample outcome, and group the recurrence fields with a plain `Section`, not nested cards. This is presentation state, not new schedule calculation.

**Owner / canonical:** `MockFields.tsx:17–19` and the screen-specific Finance presentation descriptor; shared `Select`, `FormField`, `Section` (`PageBody.tsx:76–105`).

**Verify:** For each of the three named forms, select Never, count and date; only the relevant field appears, values survive switching, and keyboard focus does not fall into hidden controls. Inspect the final action and preview at 390. Preserve the already-shared weekday checkboxes and legitimate leap-day policy. No backend work.

### L18-006 — P2: two compact tasks deserve the shared dialog shell

**Affected:** `schedule_resume/select_1179,row_1182,button_1180,button_1181`; `template_transfer/input_2211,select_2212,select_2213,paragraph_2214,row_2217,button_2215,button_2216`, both layouts.

**Current / expected:** C `schedule_resume-1280-0.png` spends a full route on one choice and two actions. C `template_transfer-1280-0.png` has three short fields, one useful currency explanation and two actions; A phone captures confirm the content is bounded. These decisions fit the shared dialog pattern. The six-field expense template, five-field income template, recurrence editors and full missed-transaction editor remain pages; this is not a rule that every form is a modal.

**Smallest frontend fix:** Open the existing task content in `Dialog` from its owning paused schedule or Templates surface. Keep the named routes/deep-link and authored Back semantics through the navigation/overlay framework; dismissal returns to the authored owner. Reuse the same field body rather than creating a second form. Resume needs `Dialog` with a select, not a two-button `ConfirmDialog`. Use the dialog footer and the existing Help/global assistant ownership; no second body Help control.

**Owner / canonical:** `FinanceMockScreen.tsx:87–105`; `CreateCrmRecordDialog.tsx:60–90`; `Dialog.tsx:32–90,125–162` and `docs/navigation/overlays.md`.

**Verify:** Open each task from its real row/action, save/apply and inspect the authored result. Escape, close, scrim, browser/hardware Back and Cancel close the dialog consistently and restore the opener. At 390 with the keyboard, title/close and final actions remain reachable. Direct named routes must still render a usable task. No provider or money operation.

### L18-007 — P2: the missed-entry amount/date controls do not share a baseline

**Affected:** `software_missed_entry/grid_623,input_621,input_622` (desktop); phone uses the same fields in a single column.

**Current / expected:** C `software_missed_entry-1280-0.png` shows labels aligned but Date's input starts lower than Amount's input. Amount has the helper “Use the account currency”; Date has none. The renderer's equal-height grid children distribute their internal rows differently (`MockNodes.tsx:77–80`, `MockFields.tsx:15–27`). The phone stack is readable and does not need a new two-column layout.

**Smallest frontend fix:** Top-align shared `FormField` children and move common helper text below the row, or reserve the same label/control/helper grid tracks. Keep the date/amount controls the same height; preserve the currency help. Do not add meaningless helper copy to fill the empty cell.

**Owner / canonical:** Generic Finance grid/field composition; shared `FormField` and the UI design skill's “controls that share a row” rule.

**Verify:** Compare amount/date and payee/account rows at 1280, including wrapped errors and a longer field label. At 390 they stack in logical reading order and the final Save remains reachable. No calculation or backend change.

### L18-008 — P2: template editors contribute the wrong Help guidance

**Affected:** Desktop `template_edit/paragraph_7400`, `template_income/paragraph_9751`, `template_transfer/paragraph_9805`; phone `m_template_edit/paragraph_16589`, `m_template_income/paragraph_18886`, `m_template_transfer/paragraph_18931` in the `page_help` overlay source.

**Current / expected:** C screenshots of all three desktop editors show Help about schedules, pausing and missed entries. Templates do not create entries on a schedule: the list already says so correctly in `templates/paragraph_7380`. The shared Help frame is correct; the contributed guidance is not. The phone drawer text is source-verified only; no image here claims its open state was inspected.

**Smallest frontend fix:** Reuse the existing template guidance for these template forms, adding only the task-relevant default-amount/transfer-currency point already present in their content. Keep `FinanceHelpLayout` and the shared automatic assistant. Do not add an independent help panel or any mock/prototype notice.

**Owner / canonical:** Finance presentation contribution and `FinanceHelpLayout.tsx:8–13`; existing `templates/paragraph_7380` is the matching source example.

**Verify:** Open Help from Templates, each editor and the transfer dialog at both widths; guidance describes templates, fields and the actual next action. Close/reopen it and check focus/Back ownership. Browser-local help copy only; no backend work. Newly added Nessie control copy needs all seven locales; imported financial copy retains the approved English policy.

### L18-009 — P3: schedule page marks disagree with their menu owner

**Affected:** The 21 assigned schedule/software screens, excluding `templates`, `template_edit`, `template_income`, `template_transfer`; their extracted header icon nodes are listed below. The four template screens inherit the same generic financial mark, but this finding does not prescribe a speculative new template icon.

**Current / expected:** C schedule/editor screenshots show the generic currency glyph, while the Scheduled entries menu uses `calendarClock`. `FinanceMockScreen.tsx:90` uses `credits` for every screen not beginning with receipt. The menu's existing owner mapping is in committed `admin/src/layouts/admin-shell/FinanceSidebarContent.tsx:9–13`.

**Smallest frontend fix:** Refactor the existing Finance owner/icon map into one shared source before reusing it for page-header leading icons. The schedule family uses its menu's registered `calendarClock`; keep one `ScreenHeader`, shared Help action and authored Back. Do not create another sidebar or icon set.

**Verify:** Compare Schedules list, detail, invalid/resume task and software recovery pages with the selected menu mark at desktop/phone widths. Back and header overflow remain unchanged. Source and static visual finding; native rendering was not tested and no native build is warranted.

### L18-010 — P3: schedule facts become repetitive column-label prose on phone

**Affected:** `schedule/table_1154` and replacement-account alternative `table_4064`. Desktop contains five Setting/Value rows. Mobile expands them into `section_16460,section_16463,section_16466,section_16469,section_16472` with paragraphs `16458–16471`; the alternative uses `section_16475,16478,16481,16484,16487` and paragraphs `16473–16486`.

**Current / expected:** A `schedule-390.png` repeats “Setting: Amount / Value: …”, “Setting: Account / Value: …” and so on. It spends ten prose lines on five simple facts and loses the shared fact-row grouping. B desktop's table is legible and does not need extra cards or pagination.

**Smallest frontend fix:** Present these pairs through the existing `KeyValueList` on both widths: Amount → £800.00 GBP, Account → Main account, and the remaining authored facts. Preserve the alternative account state and source-node references. This is a legitimate named-facts exception to DataTable, not a new general Finance table renderer.

**Owner / canonical:** Finance presentation adapter; `KeyValueList.tsx:42–94`, already used by normal trigger detail at `components/features/triggers/TriggerDetail.tsx:75`.

**Verify:** Inspect all five facts at 1280/390, including a wrapped timezone/recurrence and the Reserve-bank alternative. The label remains associated with its complete value, and Edit/Pause/View generated entries stay close to the facts. No backend dependency.

## Per-page disposition

Every assigned page has its own row. **B1280 0,1** means both named desktop segments were individually viewed. **A390** means the individual prior phone image was viewed; full-scroll B/C additions and final coverage are specified in the evidence addendum. All pages inherit L18-002 for visible body/context buttons; the table records additional page-specific findings and what should stay.

| ID / displayed title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict and owning shared pattern | Create/edit decision | Findings / retained pass |
| --- | --- | --- | --- | --- | --- |
| `schedule` / Studio rent | B1280 0; C1280 0 | A390; B390 0 | Readable five-fact desktop detail; repetitive phone prose. Shared `KeyValueList`, existing status/actions and Back. | Page for detail; edit opens full schedule page. | L18-002, L18-009, L18-010. No nested-card problem. |
| `schedule_custom` / Custom interval | B1280 0,1; C1280 0,1 | A390; B390 0,1 | Long recurrence form is a valid page. Shared fields, plain recurrence section, conditional limit and one commit. | Page. | L18-001 detour, L18-002, L18-005, L18-009. |
| `schedule_custom_saved` / Custom interval · active | B1280 0; C1280 0 | A390; B390 0 | Status, amount/account and next dates wrap legibly. Keep sparse result; shared action styling only. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `schedule_failed` / Software subscription · needs attention | B1280 0; C1280 0 | A390; B390 0 | Clear cause with useful repair/review/pause actions. Shared Notice and existing action grouping. | Status detail page; opens full repair editor. | L18-002, L18-009. Preserve warning and all three decisions. |
| `schedule_invalid` / Check schedule interval | B1280 0; C1280 0 | A390; B390 0 | Summary and helper paragraphs do not identify invalid controls accessibly. Reuse editor with `FormField.error`. | Same full editor/error state, not a new modal. | L18-001, L18-002, L18-009. |
| `schedule_new` / Scheduled entry | B1280 0,1; C1280 0 | A390; B390 0,1 | Nine fields plus preview merit a page. Shared field grid and commit; retain missing-day/timezone controls. | Page for create/edit. | L18-002, L18-009. Removed scenario shortcuts stay removed. |
| `schedule_paused` / Studio rent · paused | B1280 0; C1280 0 | A390; B390 0 | Paused meaning and next action are clear; keep the sparse result/detail state. | Not applicable; Resume is the compact task below. | L18-002, L18-009; no page-specific re-layout. |
| `schedule_resume` / Resume Studio rent | B1280 0; C1280 0 | A390; B390 0 | One missed-entry select plus Resume/Keep paused fits `Dialog`; it is not a two-button-only confirm. | Dialog. | L18-002, L18-006, L18-009. Keep the explicit missed-entry decision. |
| `schedule_weekly` / Weekly entry | B1280 0,1; C1280 0,1 | A390; B390 0,1 | Full form justified; weekday checkboxes already shared. Limit choices and field/action presentation need consolidation. | Page. | L18-001 detour, L18-002, L18-005, L18-009. |
| `schedule_weekly_saved` / Weekly entry · active | B1280 0; C1280 0 | A390; B390 0 | Amount/account and next occurrences remain readable; no extra success dashboard is needed. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `schedule_yearly` / Yearly entry | B1280 0,1; C1280 0,1 | A390; B390 0,1 | Full form justified; retain month/day and leap-day choice. Reveal only chosen end-rule input. | Page. | L18-001 detour, L18-002, L18-005, L18-009. |
| `schedule_yearly_saved` / Yearly entry · active | B1280 0; C1280 0 | A390; B390 0 | Long occurrence dates wrap without clipping. Keep status and two useful actions. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `schedules` / Scheduled entries | B1280 0; C1280 0 | A390; B390 0 | Readable two-record directory with disclosure; replace bespoke interactive sections with shared record rows. | List page; New schedule opens full page. | L18-002, L18-003, L18-009. No artificial one-page pager. |
| `schedules_empty` / Scheduled entries | B1280 0; C1280 0 | A390; B390 0 | Empty explanation and Create action are sufficient; shared `EmptyState`/action appearance, no statistic cards. | Not applicable; Create opens full page. | L18-002, L18-009. Structure is otherwise sufficient. |
| `schedules_no_matches` / No matching scheduled entries | B1280 0; C1280 0 | A390; B390 0 | Search and Clear filters are understandable. Reuse `ListToolbar` + shared empty result within the same directory. | Not applicable. | L18-002, L18-009. Preserve recovery; do not add a pager. |
| `schedules_page_2` / Scheduled entries · next page | B1280 0; C1280 0 | A390; B390 0 | Record is readable; bare Previous is in body. Shared record row plus footer-owned real paging. | List page. | L18-002, L18-003, L18-004, L18-009. |
| `software_missed_entry` / Software subscription · missed entry | B1280 0; C1280 0 | A390; B390 0,1 | Full transaction form needs its own page; amount/date alignment is visibly off on desktop. | Page. | L18-002, L18-007, L18-009. Keep currency/date/reference/note/tags and template doorway. |
| `software_missed_saved` / Software subscription · entry recorded | B1280 0; C1280 0 | A390; B390 0 | Recorded status, exact entry summary and next-schedule consequence wrap legibly. Keep the compact result. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `software_schedule_edit` / Software subscription | B1280 0; C1280 0 | A390; B390 0,1 | Substantial schedule repair form; account/date/recurrence choices need the same shared full-page form as create. | Page. | L18-002, L18-009. No forced popup for the full repair form. |
| `software_schedule_fixed` / Software subscription · active | B1280 0; C1280 0 | A390; B390 0 | Clear active result and separate missed-entry review. Keep both decisions and the non-automatic catch-up explanation. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `software_schedule_paused` / Software subscription · paused | B1280 0; C1280 0 | A390; B390 0 | Same concise paused state; full repair editor is the meaningful resume destination for this failed-account case. | Not applicable. | L18-002, L18-009; no page-specific re-layout. |
| `template_edit` / Transaction template | B1280 0; C1280 0 | A390; B390 0 | Six-field type/default editor and secondary Use action justify a page. Shared fields/actions; correct template Help. | Page for this larger editor. | L18-002, L18-008. Do not restore prototype-state switching; retain authored type options. |
| `template_income` / Income template | B1280 0; C1280 0 | A390; B390 0 | Five default fields and Save/Use are readable; keep a coherent editor page and correct Help. | Page. | L18-002, L18-008. Blank default amount remains intentional. |
| `template_transfer` / Transfer template | B1280 0; C1280 0 | A390; B390 0 | Three bounded fields and currency explanation fit shared `Dialog`; current page wastes the owner context. | Dialog for this compact create/edit task. | L18-002, L18-006, L18-008. Keep per-transfer amount/fee explanation. |
| `templates` / Transaction templates | B1280 0; C1280 0 | A390; B390 0 | Three readable records, shared TabBar and correct Help. Use shared record-list presentation, retain Use destinations. | List page; larger New template editor remains a page. | L18-002, L18-003. Verified: no paging is needed for three complete records. |

## Exact common-control node index

The desktop and phone variants reuse the field IDs below. L18-002 applies to the listed text/select fields and each visible authored body/context button, not the shared `ScreenHeader`'s own control renderer. Weekday checkbox IDs are included for preservation: those already use the shared Checkbox and are exempt from replacement. Header icons for L18-009 are the desktop/mobile extracted header nodes; the final generic glyph is selected by `FinanceMockScreen.tsx:90`.

| Screen ID | Field node IDs (both variants) | Body/context button IDs (conditional alternatives included) | Desktop / mobile header icon |
| --- | --- | --- | --- |
| `schedule` | — | `button_1155`, `button_1156`, `button_1157`, `button_4066`, `button_4067`, `button_4068`, `button_7284`, `button_16489`, `button_16490` | `icon_7271` / `icon_16448` |
| `schedule_custom` | `input_2175`, `input_2176`, `select_2177`, `input_2142`, `select_2143`, `input_2144`, `select_2178`, `input_2179`, `input_2180` | `button_2182`, `button_2183`, `button_9701`, `button_18843`, `button_18844` | `icon_9688` / `icon_18832` |
| `schedule_custom_saved` | — | `button_2187`, `button_2188`, `button_9721`, `button_18860`, `button_18861` | `icon_9708` / `icon_18849` |
| `schedule_failed` | — | `button_1184`, `button_1185`, `button_1186`, `button_7369`, `button_16562`, `button_16563` | `icon_7356` / `icon_16551` |
| `schedule_invalid` | `input_2403`, `input_2404`, `input_2405` | `button_2191`, `button_9741`, `button_18877`, `button_18878` | `icon_9728` / `icon_18866` |
| `schedule_new` | `input_1160`, `input_1161`, `select_1162`, `select_1164`, `select_1165`, `input_1166`, `input_1167`, `select_1169`, `select_1170`, `input_4088`, `input_4090`, `select_4091`, `select_4092`, `select_4093`, `input_4095`, `input_4096`, `select_4097`, `select_4098` | `button_1172`, `button_4100`, `button_7309`, `button_16511`, `button_16512` | `icon_7291` / `icon_16495` |
| `schedule_paused` | — | `button_1175`, `button_1176`, `button_7329`, `button_16528`, `button_16529` | `icon_7316` / `icon_16517` |
| `schedule_resume` | `select_1179` | `button_1180`, `button_1181`, `button_7349`, `button_16545`, `button_16546` | `icon_7336` / `icon_16534` |
| `schedule_weekly` | `input_2145`, `input_2146`, `select_2147`, `checkbox_2136`, `checkbox_2137`, `input_2138`, `select_2148`, `input_2149`, `input_2150` | `button_2152`, `button_2153`, `button_9621`, `button_18775`, `button_18776` | `icon_9608` / `icon_18764` |
| `schedule_weekly_saved` | — | `button_2157`, `button_2158`, `button_9641`, `button_18792`, `button_18793` | `icon_9628` / `icon_18781` |
| `schedule_yearly` | `input_2160`, `input_2161`, `select_2162`, `input_2139`, `input_2140`, `select_2141`, `select_2163`, `input_2164`, `input_2165` | `button_2167`, `button_2168`, `button_9661`, `button_18809`, `button_18810` | `icon_9648` / `icon_18798` |
| `schedule_yearly_saved` | — | `button_2172`, `button_2173`, `button_9681`, `button_18826`, `button_18827` | `icon_9668` / `icon_18815` |
| `schedules` | — | `button_7264`, `button_16442`, `button_16443` | `icon_7246` / `icon_16426` |
| `schedules_empty` | — | `button_2271`, `button_10023`, `button_19120`, `button_19121` | `icon_10013` / `icon_19112` |
| `schedules_no_matches` | `input_2296` | `button_2298`, `button_10142`, `button_19218`, `button_19219` | `icon_10132` / `icon_19210` |
| `schedules_page_2` | — | `button_2300`, `button_10159`, `button_19232`, `button_19233` | `icon_10149` / `icon_19224` |
| `software_missed_entry` | `select_617`, `input_618`, `select_619`, `input_621`, `input_622`, `select_624`, `input_625`, `input_626`, `input_627` | `button_634`, `button_635`, `button_8993`, `button_18111`, `button_18112` | `icon_8983` / `icon_18103` |
| `software_missed_saved` | — | `button_2943`, `button_10748`, `button_19758`, `button_19759` | `icon_10738` / `icon_19750` |
| `software_schedule_edit` | `input_1160`, `input_1161`, `select_1162`, `select_1164`, `select_1165`, `input_1166`, `input_1167`, `select_1169`, `select_1170` | `button_1172`, `button_8956`, `button_18080`, `button_18081` | `icon_8943` / `icon_18069` |
| `software_schedule_fixed` | — | `button_1926`, `button_1927`, `button_9013`, `button_18128`, `button_18129` | `icon_9000` / `icon_18117` |
| `software_schedule_paused` | — | `button_1175`, `button_1176`, `button_8976`, `button_18097`, `button_18098` | `icon_8963` / `icon_18086` |
| `template_edit` | `select_2192`, `input_1195`, `input_1196`, `select_1197`, `select_1198`, `input_1199` | `button_1200`, `button_1201`, `button_2193`, `button_2194`, `button_7410`, `button_16597`, `button_16598` | `icon_7397` / `icon_16586` |
| `template_income` | `input_2196`, `input_2197`, `select_2198`, `select_2199`, `input_2200` | `button_2201`, `button_2202`, `button_9761`, `button_18894`, `button_18895` | `icon_9748` / `icon_18883` |
| `template_transfer` | `input_2211`, `select_2212`, `select_2213` | `button_2215`, `button_2216`, `button_9815`, `button_18939`, `button_18940` | `icon_9802` / `icon_18928` |
| `templates` | — | `button_7390`, `button_16580`, `button_16581` | `icon_7376` / `icon_16568` |

## Retained structure and limits

No assigned page is entirely exempt from the shared body/control change. The eight result/detail states needing **no page-specific re-layout** are `schedule_custom_saved`, `schedule_paused`, `schedule_weekly_saved`, `schedule_yearly_saved`, `software_missed_saved`, `software_schedule_fixed`, `software_schedule_paused`, and `schedule_failed`. Their sparse layouts answer the relevant question; empty space is not a reason to add cards, numbers or duplicate actions. They inherit L18-002, and the schedule icon correction, only.

`schedules_empty` is also structurally sufficient; adopting the existing EmptyState is shared presentation work. `templates` needs no pager. `schedule_new`, all three recurrence editors, `software_schedule_edit`, `software_missed_entry`, `template_edit` and `template_income` remain full-page forms. The two compact-dialog recommendations are explicitly bounded in L18-006.

The reviewed renderer already uses one `ScreenHeader`, `PageBody`, shared `TabBar`, Notice, Pill, Checkbox and Help rail. The flat Finance sidebar, shared Help/global automatic assistant/WebMCP, selected-team/view-only boundaries, superuser rollout and authored Back must remain. This report proposes no second framework, no catalog or reset, no provider operation, no financial API, no money posting and no duplicate identity authority.

No live browser, server, dependency installation, build, typecheck, database, native app or provider action was run. Visual review used the coordinator's existing captures and `view_image`; source review used exact committed files. Focus/keyboard, actual save/recovery behavior, open phone Help, deep-link modal behavior, themes other than those captured, and installed-shell behavior remain proposed verification, not claimed passes. Four benchmark auditors own functional completeness separately.

## Final evidence addendum

Evidence inventory checked at **2026-11-07T21:09:21.816Z** on **Windows Maxis**, using PowerShell/Node for read-only source inspection and `view_image` for screenshots. All images below were opened individually with `view_image`; no contact-sheet inference or screenshot-count-only pass was used.

- **25 pages, all 50 required page/width layouts visually reviewed against the full baseline.** B contributes **29 desktop + 31 phone = 60 full-scroll images**. There are no baseline segment gaps.
- **25 additional prior phone images** from A were inspected during the initial pass.
- **28 copy-cleaned desktop images covering all 25 pages** were also individually inspected. Total actual unique image paths reviewed: **113**. These are multiple evidence revisions of the same 25 pages, not extra assigned pages.
- B manifest: capture-wrapper `revision` = `4ecd9d758e0b87b871e4961e3c43192e6f866401`; actual `sourceRevision` = `edfd19611e5fc4f5a8ca204300c59ac8f636d802`. The wrapper SHA is not substituted for the product source SHA.
- C manifest at handoff is `results.partial.json`, currently 590 page/width records. Its partial array has no top-level revision fields. The coordinator specifies C product source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`; that is independently the exact committed source reviewed above. Final manifest revision confirmation is not claimed while the sweep is incomplete.
- **Remaining current-copy visual gap: all 25 C phone layouts below.** Their baseline phone segment sets are fully reviewed in the per-page matrix. Current-copy phone pixels, any additional segment count, and open Help/dialog states are not claimed. No available assigned C desktop segment was left uninspected.
- Some desktop captures retain the lazy sidebar skeleton. Those frames verify the Finance content, not a pixel-perfect settled sidebar; other captured frames show the normal flat menu. This was not classified as a Finance layout regression.
- No assigned page contains an image node in its main task content. The separate document-image copy follow-up does not create an unreviewed image asset in this tranche.

| Page | C desktop files individually viewed | C phone files not generated at this checkpoint |
| --- | --- | --- |
| `schedule` | `schedule-1280-0.png` | `schedule-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_custom` | `schedule_custom-1280-0.png`, `schedule_custom-1280-1.png` | `schedule_custom-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_custom_saved` | `schedule_custom_saved-1280-0.png` | `schedule_custom_saved-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_failed` | `schedule_failed-1280-0.png` | `schedule_failed-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_invalid` | `schedule_invalid-1280-0.png` | `schedule_invalid-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_new` | `schedule_new-1280-0.png` | `schedule_new-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_paused` | `schedule_paused-1280-0.png` | `schedule_paused-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_resume` | `schedule_resume-1280-0.png` | `schedule_resume-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_weekly` | `schedule_weekly-1280-0.png`, `schedule_weekly-1280-1.png` | `schedule_weekly-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_weekly_saved` | `schedule_weekly_saved-1280-0.png` | `schedule_weekly_saved-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_yearly` | `schedule_yearly-1280-0.png`, `schedule_yearly-1280-1.png` | `schedule_yearly-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedule_yearly_saved` | `schedule_yearly_saved-1280-0.png` | `schedule_yearly_saved-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedules` | `schedules-1280-0.png` | `schedules-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedules_empty` | `schedules_empty-1280-0.png` | `schedules_empty-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedules_no_matches` | `schedules_no_matches-1280-0.png` | `schedules_no_matches-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `schedules_page_2` | `schedules_page_2-1280-0.png` | `schedules_page_2-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `software_missed_entry` | `software_missed_entry-1280-0.png` | `software_missed_entry-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `software_missed_saved` | `software_missed_saved-1280-0.png` | `software_missed_saved-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `software_schedule_edit` | `software_schedule_edit-1280-0.png` | `software_schedule_edit-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `software_schedule_fixed` | `software_schedule_fixed-1280-0.png` | `software_schedule_fixed-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `software_schedule_paused` | `software_schedule_paused-1280-0.png` | `software_schedule_paused-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `template_edit` | `template_edit-1280-0.png` | `template_edit-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `template_income` | `template_income-1280-0.png` | `template_income-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `template_transfer` | `template_transfer-1280-0.png` | `template_transfer-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |
| `templates` | `templates-1280-0.png` | `templates-390-0.png` and every subsequent segment unavailable; segment count not yet enumerated. |

Review result: **10 ranked findings**, with exact affected nodes, canonical owners, frontend fixes, and proposed main/recovery verification. No product implementation, tests, PR, merge or watch was performed.

Report commit and push are recorded in the coordinator handoff; the commit cannot contain its own hash.
