# Finance layout review 01 — home and access

The 43 assigned pages need shared presentation fixes, not more financial functionality. Priorities are the remaining reviewer-facing copy and image watermark, readable overview charts, one menu implementation, shared controls, and dialogs for the small tasks. The short access and recovery pages do not need more content. No product, generated data, API, backend, native app, permission policy or identity store was changed by this review.

## Ownership and evidence

- Review worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-c62dabdd`.
- Branch: `t3/finance-home-access-review`; starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`. Current Finance source inspected with read-only `git show`: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, from coordinator integration `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`. Mutable integration files were not treated as the product revision.
- Canonical normal-page source was read in this review worktree at its starting HEAD. Finance renderer, presentation adapter, desktop/mobile JSON, context controls, conditional nodes, Help contributions and phone overlays were read at `28ae7f94…`. Both authored variants were parsed separately, without printing embedded image payloads.
- **A** = `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`, source `27f06782de29deee515d89f23780045abce49250`. Every assigned `<id>-1280.png` and `<id>-390.png` was visually inspected. These are first-fold images of the earlier shared-Help shell; they do not prove the final shell's pixels. Removed banners/catalog/reset links are ignored as completed coordinator work.
- **B−** = `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`, baseline `edfd19611…`. Every available assigned capture and every scroll segment was visually inspected. A table entry such as `B−0,1` means the exact files `<id>-<column width>-0.png` and `-1.png` under this absolute directory. Segment numbers describe captures, not document pages.
- **B+** = the sibling `layout\after` directory. Its final inspected coverage is recorded below.
- **C** = `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after`. Individually inspected `overview-1280.png`, `overview-390.png`, `retail_capture-1280.png`, `retail_capture-390.png`. Their `results.json` records revision `48d9b5669a80b4093166f7033f04d6483b493bee`, despite the brief attributing these images to `28ae7f94…`. They visibly show the copy cleanup; exact-SHA attribution is unresolved. Current-source claims below use committed `28ae7f94…`, not that metadata.
- Labelled, unscaled paired contact sheets and read-only analysis outputs live only in `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\01-home-access`. `view_image` was used to inspect the sheets, plus individual dense overview and focused copy-cleaned images. The report is the only committed artifact.

This is source and existing-image review on Windows Maxis. I did not start a server, install dependencies, run a browser sweep, build, typecheck, run a database, or exercise live SSO/provider/money operations. Paths in the verification sections are proposed acceptance journeys for the coordinator, not claimed clicks by this reviewer. A's populated sidebar and B's sidebar skeleton differ; the skeleton and absence of the full automatic Chat host in B are fixture limits, not evidence of a Finance permission or assistant regression.

## Canonical patterns actually inspected

Paths below are repository-relative. Line numbers for normal Nessie examples refer to `fb8e7bf570…`; Finance implementation references refer to `28ae7f94…`.

| Decision | Canonical source and evidence | Application and legitimate exception |
| --- | --- | --- |
| Full page, scrolling body, fixed closing row | `admin/src/pages/comms/CommsContactsPage.tsx:327` uses `ScreenHeader`, `:371` opens `PageBody`, `:408` places `PaginationFooter` inside sibling `PageFooter`. `admin/src/components/shared/PageBody.tsx:39` owns the scroller; `:51` defines the non-scrolling footer. | Use this for paged record lists. This tranche has no genuinely multi-page record list; do not add a pager to one customer, three invoices, one shared receipt or six rollout facts. Document page navigation is a viewer toolbar, not an Items per page selector. |
| Search, filters and tables | `admin/src/pages/comms/CommsContactsPage.tsx:266` composes `ListToolbar` with shared selects; `admin/src/components/shared/ListToolbar.tsx:40` owns wrapping/search/count. `admin/src/components/features/comms/contacts/ContactsTable.tsx:160` defines real columns, `:199` uses `DataTable`. `admin/src/components/shared/DataTable.tsx:98` exposes row opening and `:104` disclosure labels; `:266` and `:338` own the trailing opening control. | Financial rows should have named fields, an aligned value lane and a disclosure. `DataTable.stackBelowSm` (`:124`) is for row decisions; a table scanned across may scroll. The existing two-column rollout fact table is readable and needs no new sorting/paging. |
| Short record lists | `admin/src/components/shared/RowList.tsx:49` owns the list frame; `:211` defines `Row`, `:267` lays out primary/subtitle/trailing lanes, `:338` uses a real link/button. `admin/src/pages/comms/CommsContactDetailPage.tsx` uses this list family for identities and sections. | `RowList`/`Row` is a legitimate choice for one or three compact records. Use a shared chevron in its trailing lane. Do not replace these small sets with a sparse seven-column table. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:61` owns label/help/error IDs and `:83` publishes invalid/described-by context. `admin/src/components/shared/FormControls.tsx:55`, `:74`, `:90` consume it. `FormActions.tsx:27` owns the closing action row. | Keep valid labels and 44px coarse-pointer targets. Do not invent financial validation or calculations; associate any authored rejection with its actual control and keep whole-form retry separate. |
| Small creation task | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses `Dialog size="lg"`, keeps the same record body and closes before opening the created record (`:76`). `admin/src/components/shared/Dialog.tsx:154` owns overlay/Back/focus, `:168` portals, `:227` supports a scrolling body with fixed footer. | Retail's current three-field account creation and one-field setup fit this pattern. Cancel, Escape, Back and scrim dismissal must retain the originating list/context. |
| Confirmation and three-way decision | `admin/src/components/shared/ConfirmDialog.tsx:77` composes `Dialog`, initially focuses Cancel and places actions at `:87`. `docs/navigation/overlays.md:153` explicitly keeps `DocumentStreamLeaveConfirm` on `Dialog blocking` because three actions do not fit a two-button confirm. | The team switch has Keep editing / Discard and switch / Save and switch. Use `Dialog`, not a two-action `ConfirmDialog` that drops an authored outcome. |
| Large editor stays a page | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` draws one identity/header, `:157` a `PageBody`, `:186` body tabs and `:215` the details form. `CrmRecordForm.tsx:198` uses the field family and `:211` save feedback. | A receipt comparison/editor remains a route page with Back. Do not infer that Retail's sparse sample means a real document comparison belongs in a tiny popup. No autosave/backend change is requested here; retain the authored explicit review outcomes. |
| Menu and icons | Current `admin/src/layouts/admin-shell/FinanceSidebarContent.tsx:9` maps each destination to an icon and `:26` renders the flat `SidebarMenu` from admitted destination maps. `admin/src/components/shared/SettingsRows.tsx:56` provides `SettingsLinkRow` for page destinations. | Reuse the menu's model and drawing in authored menu pages. A navigation menu is a legitimate exception to record-table styling. Keep each Studio/Retail/view-only destination set. |
| Header and Help | `admin/src/components/shared/ScreenHeader.tsx:116` derives the shared Help/Chat action; `:161` resolves Back and publishes the screen bar. Current `FinanceMockScreen.tsx:88` already uses that header, `:105` uses `FinanceHelpLayout`. | Keep this owner and the global assistant/WebMCP. Change explicit identity/icon descriptors, not the header framework. Native descriptors stay compatible; no native build is justified. |
| File viewing | `admin/src/components/shared/AttachmentViewer.tsx:54` owns overlay/focus/Back, `:105` portals, `:142` names the file and `:170` presents download errors; `PdfPreview.tsx:210` separates fixed controls from the document scroller. | Its visual/interaction frame is canonical. Its authenticated byte loader must not be invoked with invented IDs or added as a financial backend. Extract/refactor a presentation seam if needed, then supply the existing authored preview/outcome locally. |
| Empty states | `admin/src/components/shared/EmptyState.tsx:50` composes title/body/action; `PageBody.tsx:86` defines unframed `Section`. | Existing short recovery/empty pages may stay short. Consolidate framing while retaining current authored actions. Do not add cards inside cards, an empty table, fake totals or speculative creation controls. |

The UI design skill, design-system standard/catalog, navigation overview, overlays, header/native-shell contracts and Finance mock guide informed these decisions. Unslop was fetched from `UnlikeOtherAI/nessie-skills` and applied to this report. The user explicitly prohibits subdelegation and supersedes the design skill's independent-review step. The old local Finance guide mentions the retired customer catalog/reset; the user's brief and committed cleanup supersede those passages.

## Ranked findings

All eight findings were rechecked against the B+ desktop and phone captures after the initial A/B− review. Exact B+ filenames and segments are in the per-page matrix; they resolve under `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`. Conditional populated Retail branches in L01-006 remain source-only evidence, as stated there.

### L01-001 — P1: remaining review copy and image watermark still reach the customer

**Affected nodes:** `readonly_source/image_2946`; `readonly_source_download/paragraph_2954`; `readonly_source_2_download/paragraph_2956`; `retail_switch/paragraph_3104`; `rollout_review/alert_2447`, `button_2449`, `button_2450`, and its title. IDs are shared across desktop/phone JSON. `clients/paragraph_1594` is lower-severity implementation-oriented copy ("Existing Clients section") and can simply become the existing customer guidance.

**Current versus expected:** the retained original visibly says “FICTIONAL DOCUMENT · WIREFRAME”; download outcome pages describe “The production shared attachment viewer”; the team selector says “in this recovery example”; availability is a “proposal” with a review-only banner and access-preview shortcuts. These are reviewer instructions rather than product state. This is separate from the main banner/catalog/reset cleanup, which must stay removed. Current `finance-presentation-copy.ts:3` has no mapping for these strings; `mock-presentation.ts:8` only removes the specifically named old prototype section/banner; `MockNodes.tsx:117` renders embedded image bytes without adapting their printed content.

**Visual evidence:** B+ `readonly_source-1280-0.png`, `readonly_source-1280-1.png`, `readonly_source-390-0.png`; both widths of `readonly_source_download`, `readonly_source_2_download`, `retail_switch`, `rollout_review` at segment 0. The same B− files and A independently show the artifacts. B+ resolves under the absolute After directory above.

**Smallest frontend fix:** finish exact authored-copy adaptation, remove the reviewer watermark from the presentation asset while preserving its financial facts, remove the availability preview shortcuts from customer presentation, and retain the actual rollout explanation/read-only facts. For download feedback, name `OfficeLab.pdf` and preserve its return action; do not claim an actual download happened. Do not touch generated inventory or restore a catalog/reset. Canonical copy/frame owners are `Notice`, `EmptyState`, `ScreenHeader` and the shared viewer; see `AttachmentViewer.tsx:142` and `:170`.

**Verify:** shared receipt → original page 1 → page 2 → both authored download outcomes → return; Retail team selector; direct availability page. At 1280/390 inspect all text and asset pixels. Verify the superuser rollout and selected-team/read-only gates remain unchanged. No real SSO setting, provider call or file transfer is requested. Functional availability/download implementation remains with the benchmark auditors.

### L01-002 — P2: overview labels and metric layout are hard to scan

**Affected nodes:** `overview/row_1034`, `stat_1031`, `stat_1032`, `stat_1033`, `stat_2340`, `grid_1037`, `chart_1035`, `chart_1036` in both variants.

**Current versus expected:** on the phone, three narrow metric boxes precede one full-width box; “4 receipts” and “6 entries” break into two lines and card heights differ. Desktop cards also differ in height when labels wrap. Chart titles, axes and legends are baked into a raster-sized presentation and shrink to very small text, including desktop beside Help. The charts contain useful authored information; removing them would lose it. `MockNodes.tsx:56` gives stats flexible widths, `:72` centres/wraps all rows, and `:117` scales every image with one generic rule.

**Visual evidence:** `C\overview-1280.png`, `C\overview-390.png`; `B−\overview-390-0.png` and `-1.png`, plus the individually viewed `-1` original. C paths resolve under its absolute directory above; metadata caveat applies.

**Smallest frontend fix:** use a stat-group layout with equal-height tracks and an intentional two-by-two phone arrangement; preserve all four existing links. Give chart headings and legends readable HTML/SVG typography instead of shrinking them with image pixels. `admin/src/components/features/dashboards/WidgetCharts.tsx:43`, `:96` demonstrate token-coloured responsive charts with fixed text sizes. Refactor a presentation seam before reusing that feature renderer; do not feed Finance into dashboard services. A bounded larger chart inspection is an acceptable smaller first fix if all values remain readable and reachable on a phone. Keep the exact current sample values; request no computation or API.

**Verify:** Overview with Help open/closed at 1280, phone top and lower scroll segments, each metric doorway, missing-rate recovery doorway, and the empty Overview. Labels, amounts and hit targets must stay intact.

### L01-003 — P2: authored Finance menus fork the existing flat icon menu

**Affected nodes:** `finance_menu/section_5121` and rows `section_5072`, `5078`, `5084`, `5090`, `5096`, `5102`, `5108`, `5114`, `5120`; `readonly_menu/button_3194`, `3195`; `retail_menu/button_3108` through `3115`. Phone context controls `button_23281`, `button_20755`, `button_20442` offer Finance menu while already on the menu task.

**Current versus expected:** Studio uses tall two-line rows repeating “Open overview”/“Open”, without destination marks. Retail and view-only menus use centred outline buttons. The ordinary sidebar already draws one flat icon family correctly. The nine-row Studio body needs a scroll even before doing any work. Current `MockNodes.tsx:60` and `:36` provide the two inconsistent drawings; `FinanceSidebarContent.tsx:9` and `:26` already own the desired model/icons/flat rendering.

**Visual evidence:** B− `finance_menu` both widths, segments 0 and 1; B− `retail_menu` and `readonly_menu`, both widths segment 0. A's sidebar supplies the direct visual comparison with the ordinary flat Finance menu.

**Smallest frontend fix:** derive each authored menu from the same scoped destination model and shared `SidebarMenu` (or its contextual root rendering), with its existing labels/icons. Remove redundant Open prose and the menu's own self-doorway. Preserve every destination, authored Back, and restricted Clients return. Do not add a grouped Finance heading, nested categories, a catalog, or permission shortcuts.

**Verify:** desktop/sidebar and phone contextual root → each admitted destination, including bottom Preferences; Retail/view-only menus retain only their authored maps; return/Back restores the right map. No permission or backend changes.

### L01-004 — P2: small tasks consume a whole route instead of a shared dialog

**Affected nodes and decisions:** `overview_customise/checkbox_1062`–`1069`, `button_1070`, `1071` → `Dialog lg` with a scrollable checklist; `retail_account_new/input_3614`, `select_3615`, `input_3616`, `button_3617` → short creation dialog; `retail_setup/select_1921`, `button_1923` → setup dialog; `retail_capture/upload_3621`, `button_3622` → bounded upload dialog; `readonly_teams/paragraph_3196`, `button_3197` and `retail_switch/paragraph_3104`, `button_3105` → contextual team/access dialog; `team_switch/paragraph_1745`, `button_1746`, `1747`, `2412` → three-action `Dialog` decision. This is not a recommendation to shrink receipt editors or access-loss recovery pages.

**Current versus expected:** these pages show a handful of controls across a full desktop width, lose the originating object's visual context, and repeat a team/menu strip. The unsaved switch page even contains Switch team again. Source `FinanceMockScreen.tsx:87`–`:103` always builds a page shell. Canonical `CreateCrmRecordDialog.tsx:60` supplies the small-task pattern; `Dialog.tsx:227` keeps long checklist actions reachable; `ConfirmDialog.tsx:77` is suitable only for two-action decisions.

**Visual evidence:** B− segment 0 at both widths for all seven pages above, plus C's two `retail_capture` images after copy cleanup.

**Smallest frontend fix:** add a presentation-level route-to-dialog host over the existing page through Nessie's overlay/navigation framework. Preserve stable authored addresses, local fields/actions and all three team-switch outcomes; no fresh routing or state engine. Keep `Restore default` for overview choices: it is a real authored preference action, distinct from removed Reset mock data. No requirement to add a new live settings/autosave API.

**Verify:** open each task from its current doorway, submit its existing sample outcome, reopen/cancel, use Escape, scrim, header/hardware Back and keyboard focus restoration; phone keyboard and checklist end actions remain reachable. During team switch, Keep editing returns to the receipt with its current edit; Save/Discard still follow their authored outcomes. Access loss/permitted-team recovery must remain usable without the inaccessible underlying page.

### L01-005 — P2: body actions and fields bypass the normal control system

**Affected scope:** all rendered body/context `button` nodes listed in the appendix, and fields `offline/input_2407`, `select_2408`; `retail_account_new/input_3614`, `select_3615`, `input_3616`; `retail_capture/upload_3621`; `retail_setup/select_1921`. Main field IDs are identical at both widths. Header actions already use the shared header owner and are excluded.

**Current versus expected:** Add receipt in the header is the normal accent button; body primary buttons are dark text-token fills, secondary/link controls get another border/radius, standalone buttons stretch across the whole grid, and form controls draw the browser select arrow. Labels are correctly associated by `htmlFor`; this is not a claim that every field is unlabelled. `MockNodes.tsx:29` builds another button class system; `MockFields.tsx:11` builds another input class system and `:17` hand-wires controls. They bypass shared focus/invalid/error appearance and `FormActions` alignment.

**Visual evidence:** C `retail_capture` at both widths and C `overview-1280.png` show header/body action mismatch; B− `offline`, `retail_account_new`, `retail_setup`, both widths segment 0. Other affected pages are mapped individually below.

**Smallest frontend fix:** keep callbacks and local state, render actions with `.admin-button` semantic variants and link roles, wrap form controls in `FormField`, and use `Input`/`Select`/`Textarea` plus the existing accessible file-control treatment. Group submission actions in `FormActions` rather than turning each into a page-wide band. Keep the 44px coarse-pointer target. Associate authored field errors when present; keep the offline retry as a form-level notice. Do not invent validation, money calculations or extra errors.

**Canonical evidence:** `FormField.tsx:61`, `FormControls.tsx:55`, `:74`, `FormActions.tsx:27`; `styles.css:8774`, `:8829` own current control geometry/semantic colours. The one-class CSS contract is valid reuse; no new Button component is required.

**Verify:** label activation, keyboard focus, Enter/Space/submit, file picker cancel/selection, authored submit/retry outcomes and recovery notice at 1280/390. Confirm WebMCP still observes the ordinary controls/callbacks. No live request is introduced.

### L01-006 — P2: record lists use ad hoc sections or navigation buttons

**Affected nodes:** `clients/section_1600`; `clients_customer/section_1610`, `2783`, `2789`; `overview/section_1047`, `1053`; `readonly_receipts/section_3191`. Source-only configured branches: `retail_accounts/button_3631`, `retail_empty/button_3629`, `retail_receipts/button_3634` describe the existing record rather than creating a new one.

**Current versus expected:** the first four lists are mostly readable, including phone wrapping, but a generic `div role="button"` draws a loose row with a separate text action and chevron. The 4px authored primary/subtitle gap is expanded to 16px by every stack. Configured Retail records are plain centred buttons rather than named rows; their populated states were not present in the default captures and this part is source inference. `MockNodes.tsx:60`–`:73` ignore record semantics and authored stack gap. A real shared record row supplies stable primary/secondary/value lanes and native keyboard semantics.

**Visual evidence:** B− `clients`, `clients_customer`, `readonly_receipts`, both widths segment 0; `overview-1280-0.png` and `overview-390-1.png`. No visual claim is made for the conditional configured Retail rows.

**Smallest frontend fix:** adapt the structural record nodes to `RowList`/`Row` with one shared trailing chevron, or a correctly defined shared `DataTable` where column comparison is useful. Use named title/subtitle/value slots, stable IDs and the existing navigation callback. Preserve all amounts, status words, current sample records and permission limits. Do not add pagination for these tiny lists or hide supporting data on phones. Keep creation actions separate from record navigation.

**Canonical evidence:** `RowList.tsx:211`, `:267`, `:338`; `DataTable.tsx:98`, `:104`, `:338`; `ContactsTable.tsx:160`, `:199`. These are a table/list choice, not a mandate to force a table into every subsection.

**Verify:** mouse and keyboard open each record; the chevron opens the same destination; Back returns to the owning list; primary/secondary/value text stays readable at 390. Coordinator should additionally enter the configured Retail branches after setup/account/receipt creation. No list API or new records are requested.

### L01-007 — P2: the page header loses the owning destination's mark

**Affected nodes:** the header icon IDs in the appendix for the explicitly mapped pages. Main examples are Clients, Oak & Co, OfficeLab, shared receipts/originals, Retail receipt pages, Transactions, Invoices, Suppliers, Schedules, Reports and Preferences.

**Current versus expected:** `FinanceMockScreen.tsx:90` chooses `fileText` only when the screen ID starts with `receipt`, otherwise `credits`. Consequently `readonly_receipts`, every `retail_receipt*`, a PDF, Clients and Reports all get the account/currency mark. The sidebar's corresponding marks are already distinct. `MockNodes.tsx:44` also collapses authored icon names to receipt/chevron/credits. A Finance home may legitimately keep the Finance mark, and account pages may keep the credits mark; those are excluded from this finding.

**Visual evidence:** B− segment 0 of `readonly_receipts`, `readonly_source`, `retail_receipt_review`, `retail_invoices`, `retail_reports`, `retail_preferences`, `clients_customer`, both widths; C `retail_capture` confirms the same header mark after copy cleanup.

**Smallest frontend fix:** use an explicit presentation descriptor for the owning destination/entity, reusing the shared icon registry and existing Finance menu marks (`FinanceSidebarContent.tsx:9`). Use the existing customer identity adapter where a customer is the object. Keep `ScreenHeader`, one Help/Chat action, screen-bar publication and authored Back. Do not create another header or native renderer.

**Verify:** list → detail → original → Back across desktop/phone; corresponding menu/header marks agree, the header still wraps long titles and its actions remain reachable. No native build or identity lookup/storage is requested.

### L01-008 — P2: original-document controls and feedback need the shared viewer frame

**Affected nodes:** `readonly_source/image_2946`, `paragraph_2945`, `button_2947`, `2948`, `2949`; `readonly_source_2/image_451`, `button_452`, `453`, `2958`, `2959`; both download-outcome routes and their return buttons `2955`/`2957`.

**Current versus expected:** page 1's document pushes Download and Return below the desktop fold. Page 2 is a dashed text placeholder, followed by two separate Return-to-the-same-receipt controls and Download. File outcomes consume another almost-empty page and explain the future viewer. The image rule in `MockNodes.tsx:117` has no document toolbar/zoom; `FinanceMockScreen.tsx:92` puts every control inside the body scroller. Document navigation is different from record-list pagination: do not add an Items per page strip.

**Visual evidence:** all B− `readonly_source` segments (desktop 0/1, phone 0), `readonly_source_2`, `readonly_source_download`, `readonly_source_2_download` both widths segment 0; individually reviewed A originals agree.

**Smallest frontend fix:** use the shared viewer's presentation frame with filename, accessible page position, reachable page controls/download action and one return/close path. For the missing page-2 artwork, display existing authored metadata with the shared unavailable-preview state if no original asset exists; do not dress an alt-text template box as a rendered document or invent line items. Keep the page target and the current sample outcome. Show bounded download feedback within that viewer (status/dialog), preserve Return to original and remove the implementation sentence under L01-001. Extract a presentation seam before reuse; never pass fabricated upload IDs into `AttachmentViewer`'s real byte loader.

**Canonical evidence:** `AttachmentViewer.tsx:54`, `:105`, `:142`, `:170`; `PdfPreview.tsx:210`; `Dialog.tsx:227`. A document viewer is a legitimate full-size overlay/page exception to compact-task dialogs.

**Verify:** view both pages; go forward/back; inspect the original at a usable scale on 390; reach download feedback and close/return; hardware/header/browser Back must preserve the original page. If preview is unavailable, recovery controls remain visible. Access loss still stops the flow. Actual file bytes/provider access are outside this layout review.

## Per-page dispositions

All 43 IDs below were reviewed independently at desktop 1280 and phone 390; none is representative sampling. `A` in a width column means that width's exact A image. B− indices enumerate every viewed baseline scroll segment. B+ coverage is appended after the capture checkpoint. `N/A` means this page is not a create/edit task; it is not a recommendation to remove the route. L01-005 is a common control-style fix, not a claim the body needs more content.

<!-- PAGE_MATRIX -->
| ID / authored title | Desktop 1280 evidence | Phone 390 evidence | Current component/layout verdict | Owning shared pattern | Create/edit decision | Issues / pass |
| --- | --- | --- | --- | --- | --- | --- |
| `access_lost` — Your access changed | A; B−0; B+0 | A; B−0; B+0 | Notice + recovery CTA; readable at both widths. Keep the durable access-loss surface. | ScreenHeader / PageBody / Notice | N/A; recovery page | L01-005 |
| `clients` — Clients | A; B−0; B+0 | A; B−0; B+0 | One customer row is readable; loose record drawing and implementation-oriented introduction. | RowList / Row; normal Clients identity | N/A; list, invoice creation opens its page | L01-001, L01-005, L01-006, L01-007 |
| `clients_customer` — Oak & Co | A; B−0; B+0 | A; B−0; B+0 | Three invoice records fit; correct amounts remain visible. Shared row structure and customer mark needed. | Customer identity + Section + RowList | N/A; invoice edit stays page | L01-005, L01-006, L01-007 |
| `clients_finance_off` — Clients | A; B−0; B+0 | A; B−0; B+0 | Short access explanation; body-layout verified-pass. Do not add financial doorways. | ScreenHeader / PageBody / Notice | N/A | L01-007 |
| `finance_menu` — Finance menu | A; B−0,1; B+0,1 | A; B−0,1; B+0,1 | Nine repeated Open rows, no destination icons; Preferences needs lower segment. | Same flat SidebarMenu model as section root | N/A; navigation | L01-003, L01-005 |
| `finance_off` — Finance is unavailable | A; B−0; B+0 | A; B−0; B+0 | Notice and Clients return are readable; no additional content needed. | PageBody / Notice + shared return action | N/A; recovery page | L01-005 |
| `offline` — OfficeLab · changes not saved | A; B−0; B+0 | A; B−0; B+0 | Two retained fields and retry are readable; use normal form controls and file identity. | FormField / Input / Select / form-level Notice | Page recovery on receipt editor; do not replace editor with modal | L01-005, L01-007 |
| `overview` — Finance | A; B−0; B+0; C | A; B−0,1; B+0,1; C | Four unequal stat tiles; tiny chart text; continuation rows readable below fold. | Stat group / responsive charts / RowList | N/A; overview; customise opens dialog | L01-002, L01-005, L01-006 |
| `overview_customise` — Choose your overview | A; B−0; B+0 | A; B−0; B+0 | Eight clear options fit a bounded checklist; full route adds little context. | Dialog lg / Checkbox / FormActions | Dialog for overview choices | L01-004, L01-005, L01-007 |
| `overview_empty` — Finance | A; B−0; B+0 | A; B−0; B+0 | Clear first-use next steps; body-layout verified-pass after shared framing/control reuse. | EmptyState with existing action slots | N/A; account creation is separate small task | L01-005 |
| `permission_readonly` — OfficeLab · OL-1082 · view only | A; B−0; B+0 | A; B−0; B+0 | Ready and read-only explanation are clear; both available actions fit/wrap. | Receipt detail Section / Notice / shared actions | N/A; view-only page, no editor | L01-005, L01-007 |
| `permitted_teams` — Choose an available team | A; B−0; B+0 | A; B−0; B+0 | Single available team and recovery action are clear; preserve full-page recovery. | PageBody / Notice or EmptyState + action | N/A; recovery page, not forced overlay | L01-005 |
| `readonly_agent` — CFO · explain OL-1082 | A; B−0; B+0 | A; B−0; B+0 | Short explanation is readable; keep separate authored CFO outcome, not a second page assistant. | Section + existing agent identity / shared return action | N/A; explanation | L01-005, L01-007 |
| `readonly_finance` — Finance · shared access | A; B−0; B+0 | A; B−0; B+0 | Restricted home explains exactly the one available receipt; body-layout verified-pass. | Section / Notice + shared link/action | N/A; restricted home | L01-005 |
| `readonly_menu` — Finance · shared access menu | A; B−0; B+0 | A; B−0; B+0 | Two centred outline destination buttons fork the ordinary menu. | Scoped flat SidebarMenu / contextual root | N/A; navigation | L01-003, L01-005 |
| `readonly_receipts` — Shared receipts | A; B−0; B+0 | A; B−0; B+0 | Single receipt row fits and discloses; use shared row and receipt icon. | RowList / Row + trailing disclosure | N/A; read-only list | L01-005, L01-006, L01-007 |
| `readonly_source` — OL-1082 · original · view only | A; B−0,1; B+0,1 | A; B−0; B+0 | Readable original values; template watermark remains; desktop return below fold. | Shared viewer presentation / file toolbar | N/A; full-size viewer page or overlay | L01-001, L01-005, L01-007, L01-008 |
| `readonly_source_2` — OL-1082 · original · page 2 | A; B−0; B+0 | A; B−0; B+0 | Alt-text dashed placeholder; duplicate return actions; readable labels, no source rendering. | Shared viewer + existing unavailable-preview treatment | N/A; full-size viewer page or overlay | L01-005, L01-007, L01-008 |
| `readonly_source_2_download` — OfficeLab.pdf | A; B−0; B+0 | A; B−0; B+0 | Almost-empty file outcome route describes future implementation. | Viewer-owned status or Dialog feedback | N/A; bounded status/dialog | L01-001, L01-005, L01-007, L01-008 |
| `readonly_source_download` — OfficeLab.pdf | A; B−0; B+0 | A; B−0; B+0 | Same issue as page-2 download, with distinct correct return target. | Same viewer-owned feedback, preserve page-1 origin | N/A; bounded status/dialog | L01-001, L01-005, L01-007, L01-008 |
| `readonly_teams` — Current shared team | A; B−0; B+0 | A; B−0; B+0 | One read-only team, no alternative; contextual access popup is enough. | Dialog / existing team selection presentation | Dialog; no new membership controls | L01-004, L01-005, L01-007 |
| `retail_account` — Retail till | A; B−0; B+0 | A; B−0; B+0 | Zero balance/currency and empty state readable; no extra table or chart needed. | Section / shared account detail facts | N/A; account detail page | L01-005 |
| `retail_account_new` — New Retail account | A; B−0; B+0 | A; B−0; B+0 | Three wide controls and full-width submit; bounded creation task. | Dialog lg / FormField / FormControls / FormActions | Dialog for current three-field account creation | L01-004, L01-005 |
| `retail_accounts` — Accounts · Retail | A; B−0; B+0 | A; B−0; B+0 | Default setup-empty state readable. Configured record button is source-only review. | EmptyState; configured RowList / separate Add action | N/A; list; Add opens account dialog | L01-005, L01-006 |
| `retail_capture` — Add Retail receipt | A; B−0; B+0; C | A; B−0; B+0; C | One file picker/submit fits a dialog. Sample wording is already cleaned in committed adapter/C. | Dialog / shared file field / FormActions | Dialog; receipt review that follows remains page | L01-004, L01-005, L01-007 |
| `retail_clients` — Clients · Retail | A; B−0; B+0 | A; B−0; B+0 | Short scoped empty state is readable; do not add Studio customers. | EmptyState / shared return action / Clients mark | N/A; list empty state | L01-005, L01-007 |
| `retail_configured` — Finance · Retail ready | A; B−0; B+0 | A; B−0; B+0 | Two first-use next actions are clear; preserve them without adding another dashboard. | EmptyState or Section with shared actions | N/A; configured home | L01-005 |
| `retail_empty` — Finance · Retail team | A; B−0; B+0 | A; B−0; B+0 | Default setup state fits; team name repeats. Configured record control is source-only. | EmptyState / HelpRail; configured shared Row | N/A; home; setup opens small dialog | L01-005, L01-006 |
| `retail_invoices` — Invoices · Retail | A; B−0; B+0 | A; B−0; B+0 | Default setup-empty state readable; configured-only message is source-checked. | EmptyState / scoped Section / invoice mark | N/A; invoice list; complex invoice editor stays page | L01-005, L01-007 |
| `retail_menu` — Finance menu · Retail | A; B−0; B+0 | A; B−0; B+0 | Eight centred outline buttons; lacks the existing destination icons/disclosure rows. | Scoped flat SidebarMenu / contextual root | N/A; navigation | L01-003, L01-005 |
| `retail_preferences` — Preferences · Retail | A; B−0; B+0 | A; B−0; B+0 | Default setup state readable; do not fabricate missing preference fields. | EmptyState / scoped Section / settings mark | N/A; setup action opens dialog | L01-005, L01-007 |
| `retail_receipt_ready` — Retail parking · ready | A; B−0; B+0 | A; B−0; B+0 | Ready + amount/source/link facts fit; body-layout verified-pass, receipt mark differs. | Receipt detail Section / Pill / shared return action | N/A; receipt detail page | L01-005, L01-007 |
| `retail_receipt_review` — Retail parking · review | A; B−0; B+0 | A; B−0; B+0 | Status and combined facts readable; source-comparison access is a benchmark concern. | Same receipt review page with shared fact/preview sections | Page: document comparison; do not force tiny confirmation | L01-005, L01-007 |
| `retail_receipts` — Receipts · Retail | A; B−0; B+0 | A; B−0; B+0 | Default setup-empty state readable. Existing reviewed receipt is a button in configured source branch. | EmptyState; configured RowList / separate Add action | N/A; list; upload dialog then review page | L01-005, L01-006, L01-007 |
| `retail_reports` — Reports · Retail | A; B−0; B+0 | A; B−0; B+0 | Short scoped setup-empty state readable; no invented totals or report needed. | EmptyState / Section / reports mark | N/A | L01-005, L01-007 |
| `retail_schedules` — Scheduled entries · Retail | A; B−0; B+0 | A; B−0; B+0 | Short scoped setup-empty state readable; no arbitrary table/pager needed. | EmptyState / Section / schedules mark | N/A; schedule editor not altered here | L01-005, L01-007 |
| `retail_setup` — Set up Retail Finance | A; B−0; B+0 | A; B−0; B+0 | One currency select + explanatory text; clear small setup decision. | Dialog / FormField / Select / FormActions | Dialog; preserve authored setup outcome | L01-004, L01-005, L01-007 |
| `retail_suppliers` — Suppliers · Retail | A; B−0; B+0 | A; B−0; B+0 | Short scoped setup-empty state readable; no added supplier data needed. | EmptyState / Section / suppliers mark | N/A | L01-005, L01-007 |
| `retail_switch` — Available team | A; B−0; B+0 | A; B−0; B+0 | Single available team; self Switch team control and recovery-example wording. | Contextual Dialog / shared team selection presentation | Dialog; keep separate permitted-team recovery page | L01-001, L01-004, L01-005, L01-007 |
| `retail_transactions` — Transactions · Retail | A; B−0; B+0 | A; B−0; B+0 | Short scoped setup-empty state readable; do not add empty accounting columns. | EmptyState / Section / transactions mark | N/A | L01-005, L01-007 |
| `rollout_review` — Finance availability · proposal | A; B−0; B+0 | A; B−0; B+0 | Six facts readable on desktop and phone; review banner/preview buttons are customer clutter. | Read-only Section or existing DataTable; scoped availability copy | N/A; no live setting editor | L01-001, L01-005 |
| `team_other` — Finance · Retail team | A; B−0; B+0 | A; B−0; B+0 | Clear team-empty headline and two next steps; body-layout verified-pass. | EmptyState with existing authored actions | N/A; selected-team empty home | L01-005 |
| `team_switch` — Switch team | A; B−0; B+0 | A; B−0; B+0 | Three-way unsaved decision fits one dialog; keep/discard/save outcomes must all remain. | Dialog with shared action row and cancellation focus | Dialog, not two-action ConfirmDialog | L01-004, L01-005, L01-007 |
<!-- END_PAGE_MATRIX -->

## No-change decisions and limits

<!-- LIMITS -->
No page-specific body expansion/redesign is recommended for these 19 pages: `access_lost`, `clients_finance_off`, `finance_off`, `overview_empty`, `permission_readonly`, `permitted_teams`, `readonly_agent`, `readonly_finance`, `retail_account`, `retail_clients`, `retail_configured`, `retail_invoices`, `retail_preferences`, `retail_receipt_ready`, `retail_reports`, `retail_schedules`, `retail_suppliers`, `retail_transactions`, `team_other`. Their current visible information and next actions are sufficient. The matrix retains common control/icon fixes where applicable; these are body-layout passes, not claims the whole rendered page already meets every design-system rule. No wholly unchanged page is signed off because each has at least a common control or identity-mark issue.

No record-list pagination is required in this tranche. All visible lists are small bounded sets; the existing six-row availability table is readable. Shared `PaginationFooter` must remain inside `PageFooter` outside the content scroller if the coordinator introduces actual record paging elsewhere. Original document pages keep the viewer's page controls instead. No nested card/table framing problem was observed in these assigned layouts. Keep the correct shared header/Help owner and the already-flat ordinary Finance sidebar.

The configured branches of `retail_accounts`, `retail_empty`, `retail_receipts`, `retail_transactions`, `retail_invoices`, `retail_suppliers`, `retail_schedules`, `retail_reports` and `retail_preferences` were source-reviewed for `retail_setup_done=true`, `retail_account_created=true` and/or `retail_receipt_created=true` where those nodes exist. The supplied per-page default captures do not prove those post-action combinations. They need the coordinator's focused journeys, not another uncoordinated full sweep. Receipt comparison content, actual downloads, financial computation, SSO/entitlement correctness and provider outcomes remain with the four functional auditors.

All assigned B+ phone captures and their available scroll segments were visually inspected. No live keyboard, focus, Back, failure/recovery, network or signed-in journey is claimed by this report. All proposed fixes stay frontend-only, preserve current sample outcomes, selected-team/view-only boundaries, platform superuser rollout, authored Back and global assistant/WebMCP. Imported financial English is approved; new Nessie dialog/menu/error controls must use all seven supported locales.
<!-- END_LIMITS -->

## Exact common-node mapping

The lists below map L01-005 to existing body/context control IDs and L01-007 to authored header icon IDs. Header controls consumed by `ScreenHeader` and prototype Help chrome are excluded from the body-control list. The desktop/phone main financial node IDs are generally shared; context/header IDs differ and are enumerated separately. Some conditional nodes need the state noted in the matrix. This mapping is source evidence, not additional visual state coverage.

<!-- NODE_MAP -->
| Page | L01-005 desktop body/context buttons | L01-005 phone body/context buttons | L01-007 authored header icons, desktop / phone |
| --- | --- | --- | --- |
| `access_lost` | button_1742 | button_1742 | not flagged; Finance/account mark legitimate |
| `clients` | button_8188, button_1601, button_1602 | button_17355, button_17356, button_1601, button_1602 | icon_8178 / icon_17347 |
| `clients_customer` | button_8205, button_1611 | button_17369, button_17370, button_1611 | icon_8195 / icon_17361 |
| `clients_finance_off` | none | none | icon_11479 / icon_20404 |
| `finance_menu` | button_14467 | button_23280, button_23281 | not flagged; Finance/account mark legitimate |
| `finance_off` | button_1739 | button_1739 | not flagged; Finance/account mark legitimate |
| `offline` | button_8471, button_2409, button_2410 | button_17646, button_17647, button_2409, button_2410 | icon_8465 / icon_17640 |
| `overview` | button_7081, button_1039, button_1040 | button_16269, button_16270, button_1039, button_1040 | not flagged; Finance/account mark legitimate |
| `overview_customise` | button_7117, button_1070, button_1071 | button_16299, button_16300, button_1070, button_1071 | icon_7107 / icon_16291 |
| `overview_empty` | button_7100, button_1057, button_1058, button_1060 | button_16285, button_16286, button_1057, button_1058, button_1060 | not flagged; Finance/account mark legitimate |
| `permission_readonly` | button_8488, button_1761, button_1762 | button_17660, button_17661, button_1761, button_1762 | icon_8478 / icon_17652 |
| `permitted_teams` | button_1916 | button_1916 | not flagged; Finance/account mark legitimate |
| `readonly_agent` | button_10813, button_2963 | button_19818, button_19819, button_2963 | icon_10807 / icon_19812 |
| `readonly_finance` | button_11833, button_3193 | button_20742, button_20743, button_3193 | not flagged; Finance/account mark legitimate |
| `readonly_menu` | button_11846, button_3194, button_3195 | button_20754, button_20755, button_3194, button_3195 | not flagged; Finance/account mark legitimate |
| `readonly_receipts` | button_11821 | button_20731, button_20732 | icon_11811 / icon_20723 |
| `readonly_source` | button_10761, button_2947, button_2948, button_2949 | button_19770, button_19771, button_2947, button_2948, button_2949 | icon_10755 / icon_19764 |
| `readonly_source_2` | button_10774, button_452, button_453, button_2958, button_2959 | button_19782, button_19783, button_452, button_453, button_2958, button_2959 | icon_10768 / icon_19776 |
| `readonly_source_2_download` | button_10800, button_2957 | button_19806, button_19807, button_2957 | icon_10794 / icon_19800 |
| `readonly_source_download` | button_10787, button_2955 | button_19794, button_19795, button_2955 | icon_10781 / icon_19788 |
| `readonly_teams` | button_11858, button_3197 | button_20765, button_20766, button_3197 | icon_11852 / icon_20759 |
| `retail_account` | button_13228, button_3619 | button_22081, button_22082, button_3619 | not flagged; Finance/account mark legitimate |
| `retail_account_new` | button_13215, button_3617 | button_22069, button_22070, button_3617 | not flagged; Finance/account mark legitimate |
| `retail_accounts` | button_11557, button_3121, button_3631, button_3632 | button_20477, button_20478, button_3121, button_3631, button_3632 | not flagged; Finance/account mark legitimate |
| `retail_capture` | button_13241, button_3622 | button_22093, button_22094, button_3622 | icon_13235 / icon_22087 |
| `retail_clients` | button_11505, button_3107 | button_20429, button_20430, button_3107 | icon_11499 / icon_20423 |
| `retail_configured` | button_13202, button_3612, button_3613 | button_22057, button_22058, button_3612, button_3613 | not flagged; Finance/account mark legitimate |
| `retail_empty` | button_8923, button_1919, button_3629, button_3630 | button_18051, button_18052, button_1919, button_3629, button_3630 | not flagged; Finance/account mark legitimate |
| `retail_invoices` | button_11570, button_3123 | button_20489, button_20490, button_3123 | icon_11564 / icon_20483 |
| `retail_menu` | button_11518, button_3108, button_3109, button_3110, button_3111, button_3112, button_3113, button_3114, button_3115 | button_20441, button_20442, button_3108, button_3109, button_3110, button_3111, button_3112, button_3113, button_3114, button_3115 | not flagged; Finance/account mark legitimate |
| `retail_preferences` | button_11622, button_3131 | button_20537, button_20538, button_3131 | icon_11616 / icon_20531 |
| `retail_receipt_ready` | button_13267, button_3628 | button_22117, button_22118, button_3628 | icon_13261 / icon_22111 |
| `retail_receipt_review` | button_13254, button_3625 | button_22105, button_22106, button_3625 | icon_13248 / icon_22099 |
| `retail_receipts` | button_11531, button_3117, button_3633, button_3634 | button_20453, button_20454, button_3117, button_3633, button_3634 | icon_11525 / icon_20447 |
| `retail_reports` | button_11609, button_3129 | button_20525, button_20526, button_3129 | icon_11603 / icon_20519 |
| `retail_schedules` | button_11596, button_3127 | button_20513, button_20514, button_3127 | icon_11590 / icon_20507 |
| `retail_setup` | button_8936, button_1923 | button_18063, button_18064, button_1923 | icon_8930 / icon_18057 |
| `retail_suppliers` | button_11583, button_3125 | button_20501, button_20502, button_3125 | icon_11577 / icon_20495 |
| `retail_switch` | button_11493, button_3105 | button_20418, button_20419, button_3105 | icon_11487 / icon_20412 |
| `retail_transactions` | button_11544, button_3119 | button_20465, button_20466, button_3119 | icon_11538 / icon_20459 |
| `rollout_review` | button_2449, button_2450 | button_2449, button_2450 | not flagged; Finance/account mark legitimate |
| `team_other` | button_8458, button_1750, button_1751 | button_17634, button_17635, button_1750, button_1751 | not flagged; Finance/account mark legitimate |
| `team_switch` | button_8446, button_1746, button_1747, button_2412 | button_17623, button_17624, button_1746, button_1747, button_2412 | icon_8440 / icon_17617 |
<!-- END_NODE_MAP -->

## Delivery checkpoint

<!-- DELIVERY -->
- Scope: **43 pages, 86 desktop/phone authored layouts**, each with its own disposition; eight ranked findings.
- Visually reviewed distinct source PNGs: **270** = A 86 + B− 90 + B+ 90 + focused C 4. Duplicate views and derived sheets are not counted again.
- B− metadata: sourceRevision `edfd19611e5fc4f5a8ca204300c59ac8f636d802`, capture checkout revision `4ecd9d758e0b87b871e4961e3c43192e6f866401`; all 86 assigned layout records and 90 segments inspected.
- B+ is still a partial manifest; declared product source is `28ae7f94a73a8b2800e1033e348d0b7837ee99d8` from the coordinated job brief, final sourceRevision metadata not yet available. Visually inspected 86 assigned layout records / 90 segments.
- B+ gaps: none for the 43 assigned pages at either width; every listed segment was viewed.
- Other limits: C revision metadata discrepancy; default-only coverage of conditional Retail branches; no live flows/SSO/backend/provider/native checks.
- Owned artifact: `docs/testing/finance-mock/completeness-20261107/layout/01-home-access.md`; no product/generated/shared-doc edits, PR, merge or watch.
- Branch `t3/finance-home-access-review`, base `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. The pushed report commit is supplied in the coordinator handoff (a commit cannot include its own hash).
<!-- END_DELIVERY -->
