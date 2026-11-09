# Supplier layouts — group 17

All 23 assigned pages were reviewed at 1280 and 390 px. The useful document and
payment context should stay. The main changes are shared controls and record
rows, compact dialogs for bounded tasks, readable phone summaries, and removal
of the announcement embedded in the supplier invoice image. No product change
was made by this reviewer.

## Ownership, revisions and method

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-29de21ed`.
- Branch: `t3/review-supplier-finance-layouts`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50` (clean).
- Product baseline supplied for this review: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Final source inspected: committed `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read
  with `git show` through the coordinator repository. Mutable integration files
  were not treated as final source. Both authored JSON variants were parsed for
  every assigned page, including conditional paid/unpaid branches.
- Instructions consulted: `AGENTS.md`, `skills/ui-design/SKILL.md`, the design
  standard and UI catalog, navigation overview, overlays, screen headers and
  native-shell contract, and `docs/testing/finance-mock.md`. Unslop was fetched
  from `UnlikeOtherAI/nessie-skills` as instructed. No delegation occurred.
- This is source and supplied-image review on Windows. No server, browser
  sweep, dependency installation, build, database, API or native task ran.

Evidence abbreviations below expand to these exact external paths:

| Key | Directory and revision | Files inspected |
| --- | --- | --- |
| A | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`; supplied revision `27f06782de29deee515d89f23780045abce49250` | `<id>-1280.png` and `<id>-390.png` for all 23 pages: 46 images, individual `view_image` inspections |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`; completed index confirms `sourceRevision: edfd19611e5fc4f5a8ca204300c59ac8f636d802` (capture harness revision `4ecd9d758e0b87b871e4961e3c43192e6f866401`) | `<id>-<width>-0.png` for all 46 layouts; also `supplier_bill_source-1280-1.png` and `supplier_bill_source-390-1.png`: 48 individual images |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after` | `payables-1280.png` and `payables-390.png`: 2 individual images |

Total: **23 pages, 46 distinct page/width layouts, 96 inspected images**. A and B
are overlapping evidence sets, not 94 distinct layouts. No contact sheet was
substituted for reading an individual page. B's scroll records show one segment
per layout except the source invoice: desktop content total 1182 px and phone
1021 px, each captured in segments 0 and 1 with an 847 px content viewport. All
available assigned B segments were inspected, including the image's bottom and
the final action. B records report no horizontal page overflow; visual inspection
also found no clipped amount or off-screen disclosure in these states.

C is described by the assignment as copy-cleaned source `28ae7f9`, but its
`results.json` records `revision: 48d9b5669a80b4093166f7033f04d6483b493bee`.
That commit predates the copy cleanup. The pictures visibly lack the removed
banner, but their metadata cannot prove an exact committed final tree. They
support a visual observation only. A likewise does not prove final shared-shell
pixels. Some B/C desktop captures contain a sidebar skeleton; this review does
not interpret that transient shell as a Finance layout defect.

The A/B banners, reset links, catalog and prototype-state shortcuts are already
owned by the coordinator's cleanup. They were ignored as defects in current
`28ae7f9`. Nothing here asks to restore them. The committed presentation adapter
removes the prototype state section at `mock-presentation.ts:8–13`; generated
JSON retaining that section is not proof it still renders.

## Canonical Nessie comparisons

File paths in this section are relative to `admin/src/`; line references are to
committed `28ae7f9`, not assumptions about a future shared renderer.

| Need | Actual normal source inspected | Application and exception |
| --- | --- | --- |
| List home and toolbar | `pages/comms/CommsContactsPage.tsx:256–318`, `:325–362`, `:371–407`; `components/shared/ListToolbar.tsx:38–76` | One owning page, a body toolbar, one creation action, records below. Supplier search belongs here; it should not be a second full-width field style. |
| Record rows and disclosure | `components/shared/DataTable.tsx:35–69`, `:98–104`, `:306–382`; `components/features/comms/contacts/ContactsTable.tsx:112–155`, `:160–207` | Use a primary name cell with supporting data, responsive columns and a real trailing action. Preserve authored row destinations. A payment summary containing three facts is not a paginated record directory. |
| Body and footer | `components/shared/PageBody.tsx:31–67`; `pages/comms/CommsContactsPage.tsx:407–421` | `PageBody` owns content scrolling; `PageFooter` is its sibling. Paging belongs there, not among record actions. |
| Actual pagination | `components/shared/PaginationFooter.tsx:35–59`, `:74–139` | Shared position, range, size and previous/next controls. It returns nothing for a normal single page. Do not manufacture pages or record totals for the tiny supplied lists. |
| Field labels and errors | `components/shared/FormField.tsx:61–99`; `components/shared/FormControls.tsx:55–107` | Preserve native label association, shared focus/disabled/invalid styling and described errors. Existing Finance labels are associated, but they bypass these components. No new server validation is requested. |
| Small create task | `components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60–90` | A bounded record form uses the real `Dialog`, then returns to/open its record. The four-field supplier form is comparable. Reuse the shell, not the CRM data authority. |
| Dialog and confirm ownership | `components/shared/Dialog.tsx:30–90`, `:154–184`, `:225–229`; `components/shared/ConfirmDialog.tsx:66–115` | Shared portal, focus, Escape and Back. A footer can remain fixed above the keyboard while the body scrolls. A confirm over an open modal uses the sanctioned blocking layer; other steps replace the dialog's content. |
| Larger settings/editor page | `pages/project/BoardSettingsPage.tsx:89–123`, `:187–223`, `:246–349` | Real page with sections, multiple editing responsibilities, role gates and recovery. Keep a document reader/review or durable defaults tab on a page. Do not copy every older header slot from this example: the current title-row rule in the UI skill takes precedence. |
| Shared shell and Help | `components/features/finance/FinanceMockScreen.tsx:78–105`; `docs/standards/design-system.md:921–947` | Finance already composes one `ScreenHeader` and shared Help host. Keep those owners, global automatic assistant and WebMCP. A dialog conversion must retain their sanctioned doorway, not add body Help/chat controls. |

Page width and gutter are already shared. Blank space below a short page is not
a reason to add cards, metrics or filler. The flat Finance menu, selected-team
context, view-only boundaries, superuser rollout and authored Back remain in
scope to preserve, not redesign. No financial computation or provider behavior
is needed for these layout fixes.

## Ranked findings

### L17-001 — P1: the source invoice still announces the wireframe inside the image

**Affected:** `supplier_bill_source`, `image_2043`, desktop and phone. Evidence:
`B\supplier_bill_source-1280-0.png`, `-1280-1.png`, `-390-0.png`, `-390-1.png`;
also both A images. The image begins “FICTIONAL DOCUMENT · WIREFRAME”. This is
separate from the already removed shell banner.

`MockNodes.tsx:117–120` paints the authored data image unchanged;
`finance-presentation-copy.ts:39–47` adapts string props, not SVG bytes. The
`image_2043.props.src` string has SHA-256
`a83d51e66fcf517b92ae9c50561aee592d25ecb0480033ca51d9a1614cd5f3fe`
in both edfd and 28ae7f9, so the final source still contains this announcement.

**Smallest fix:** remove the implementation announcement in the source image
authoring path and regenerate its compiled data through the existing process.
Keep the original's supplier, invoice reference, dates, values and provenance
content. Do not hide the image, crop its financial content, or insert a new
disclaimer. This reviewer did not edit generated data. The coordinator owns
that follow-up. Canonical boundary: UI skill §2/§3 and the existing shared image
renderer; no new image-viewer system is needed.

**Verify:** Receipts → SP-224 → Original and reviewed fields; read the whole
image at both widths, then use View payment status and authored Back. Check
retained original/Ready status still read correctly. Frontend asset/copy scope;
no backend conflict.

### L17-002 — P2: bounded tasks use full pages instead of the shared dialog

**Affected exact task nodes (same financial IDs in both JSON variants):**

- `customer_picker`: `input_945`, `section_951`, `button_952`.
- `supplier_picker`: `input_1113`, `section_1119`, `button_1120`.
- `supplier_new`: `input_1106`–`input_1109`, `row_1112`.
- `supplier_merge`: `table_3262`, `select_1130`, `row_1134`;
  `supplier_merge_confirm`: `table_3263`, `row_1138`.
- `supplier_pay`: `section_2058`, `button_2059`;
  `supplier_pay_confirm`: `paragraph_2065`, `row_2068`.
- `supplier_pay_new`: `input_2060`, `input_2061`, `select_2062`, `button_2064`;
  `supplier_pay_new_confirm`: `paragraph_3264`, `button_3265`, `button_3266`.

Evidence is every named page's A pair and B segment 0 pair. The desktop supplier
form is four fields spread across about 1000 px; payment confirmations are a
sentence and two controls on otherwise empty pages. The merge has two documents
and one choice. These are bounded decisions, unlike a full receipt editor.
Current owner: unconditional page composition in `FinanceMockScreen.tsx:87–105`.
Canonical examples: CreateCrmRecordDialog `:60–90`, Dialog `:154–184`, `:225–229`,
ConfirmDialog `:66–115`.

**Smallest fix:** host the existing content/actions in a shared Dialog from the
originating editor or detail. Use a readable large Dialog for the four-field
supplier form and merge review. Use shared confirmation presentation for the
two payment confirmations; use Dialog's footer when the existing alternative
to link a bank entry needs its own action. Replace a multi-step dialog's body
rather than stacking ordinary modals. Preserve every authored outcome and
route's direct-entry/Back behavior through the existing navigation framework.
Do not force the invoice/source reader or the Defaults tab into this treatment.

**Verify:** open from actual New supplier, Edit supplier, receipt supplier
picker, invoice customer picker, Merge duplicates and Record or link payment.
Exercise select/add, Save/Cancel, Keep separate, both payment branches and
confirm. On recovery, Escape, close, scrim and phone Back must return to the
origin with its current fields; the keyboard must not hide footer actions.
Retain Help/global assistant/WebMCP and selected-team/view-only gates. Frontend
only; preserving state/routing needs coordination with the functional auditors,
not an API or a new real money operation.

### L17-003 — P2: phone tables become verbose paragraphs and desktop amounts lose alignment

**Affected:** `supplier_bill` (`table_2030`, conditional `table_3925`),
`supplier_bill_paid` (`table_3931`), `supplier_bill_source` (`table_2042`),
`supplier_merge` (`table_3262`), `supplier_merge_confirm` (`table_3263`). Evidence:
their A pairs and complete B segments. Phone JSON reuses these IDs for stacks.
Their generated row sections are `section_18500/18503/18506`,
`section_18509/18512`, `section_18646/18649`,
`section_18536/18539/18542/18545`, `section_16390/16395` and
`section_16414/16419`, respectively.

Current phone output repeatedly reads “Amount: Invoice total / GBP: 240.00” or
“Field: Net / Value: £200.00”. The source review's four facts consume about
260 px before the document; merge repeats source and destination for every
document. Desktop uses DataTable but `MockNodes.tsx:81–88` passes no column
alignment, so GBP amounts sit left-aligned in a wide value column.

**Smallest fix:** render these nodes by semantic role in the shared Finance
adapter. Use a compact labelled definition list for invoice totals and reviewed
fields; use the actual shared responsive table/record pattern for payment and
merge records, with right-aligned tabular amounts. For the two-document merge,
state source → destination once and keep each document and amount together.
Retain document/payment statuses separately and preserve every value, credit
sign and currency. Do not infer numeric meaning from currency regexes or add
computation; explicit node/column roles suffice. Canonical source:
DataTable `:35–69`, `:125–131`, `:333–349`; BoardSettingsPage `:312–326` shows
ordinary read-only labelled facts without a fake record table.

**Verify:** scan total/paid/due, both payment rows, all four source facts and both
merge documents on 390 px. Open the source and return; go back from merge review
without losing the chosen supplier. Check default and paid supplier branches.
No pager is needed for two, three or four facts. Frontend only; no computation
or backend contract change.

### L17-004 — P2: record rows bypass the shared table/list presentation

**Affected exact rows:** `customer_picker:section_951`,
`payables:section_2338`, `supplier:section_1095/1101`,
`supplier_bill:section_2036`, `supplier_cafe:section_2888`,
`supplier_eurotrain:section_3224`, `supplier_pay:section_2058`,
`supplier_payment:section_2051`, `supplier_picker:section_1119`,
`supplier_power:section_2353`, `suppliers:section_1079/1085/2346` and conditional
`section_3952`, `suppliers_page_2:section_2882`. These IDs are shared across
desktop/phone data. Evidence: each affected page's A pair and B segment 0 pair.

Names, supporting text, amount and a drawn chevron are currently a custom
`div role="button"` at `MockNodes.tsx:60–70`. Most fit visually, but they have
no shared record columns, disclosure button or list-owner contract. On phones,
long supporting text squeezes next to the right value: for example the Cafe
card account label wraps while its amount remains on the first line.

**Smallest fix:** adapt these bounded authored rows into DataTable records (or
the existing shared RowList when the object is a single relationship rather
than a directory). Keep names and metadata together in the primary cell,
amount/currency together in a right-aligned value, and the shared disclosure at
the end. Keep full-row keyboard activation and exact navigation targets. Reuse
one adapter for supplier index and supplier-owned documents, parameterized by
record shape; do not create a second Finance row component per page. Canonical
examples: ContactsTable `:112–155`, `:160–207`, DataTable `:306–382`.

**Verify:** open each mapped record from the real supplier/receipt/payment
entry, use Back, then activate its disclosure with keyboard and touch. Confirm
amounts never become separate records and retained selection/team state does
not widen. Do not add inline expansion or pagination to these tiny lists.
Frontend presentation scope; no API or extra financial operation.

### L17-005 — P2: the authored second supplier page has a content button for paging

**Affected:** `suppliers_page_2:button_2292` and its list `section_2882`;
`suppliers:section_1086`, `section_2346`, conditional `section_3952`.
Evidence: `A\suppliers_page_2-1280.png`, `-390.png` and the matching B segment 0
pair. “Previous page” stretches across the body immediately below Harbour Cafe;
no list position/range is shown. `FinanceMockScreen.tsx:92–103` has no PageFooter.
The old first-page “Another list page” was a prototype-only shortcut and is
correctly removed by the committed presentation filter; it must not return.

**Smallest fix:** give the supplier list one shared owner and move any retained
real paging controls into `PageFooter` after `PageBody`, using PaginationFooter
and the existing route destinations. Do not blindly add a footer to the four
available supplier records: that bounded set fits one default page. If the
coordinator consolidates those records into one page, keep Harbour Cafe and its
detail route reachable and render no pager. If the authored two-page outcome
must remain, the functional auditor must supply its truthful paging metadata;
do not invent a large total or invalid page size merely to display a footer.
The fixed requirement is shared ownership and footer placement, not extra pages.
Canonical evidence: CommsContactsPage `:407–421`, PageBody `:54–67`,
PaginationFooter `:51–59` and design-system standard `:782–807`.

**Verify:** enter Suppliers from the flat menu; reach Harbour Cafe through the
actual list; open it and return. Exercise previous/next only if there are real
pages; check footer position while scrolling and on 390 px. No disabled
“Page 1 of 1” strip on other supplier pages. Frontend only; page metadata and
flow disposition require coordinator/functional-auditor agreement, not an API.

### L17-006 — P2: body fields and buttons use a separate control skin

**Affected:** all 23 pages' context buttons listed in the source map below, and
the following financial fields: `customer_picker:input_945`,
`payables:select_2332`, `supplier_defaults:select_1122/1123/1124`,
`supplier_merge:select_1130`, `supplier_new:input_1106/1107/1108/1109`,
`supplier_pay_new:input_2060/2061,select_2062`,
`supplier_picker:input_1113`, `suppliers:input_1073`,
`suppliers_no_matches:input_2288`. Main action examples:
`supplier_new:button_1110/1111`, `supplier_defaults:button_1126/1127`,
`supplier_pay_new:button_2064`, `supplier_pay_new_confirm:button_3265/3266`,
`suppliers_empty:button_2269`, `suppliers_no_matches:button_2290`.

Evidence: all A/B pairs, especially `B\supplier_new-1280-0.png`,
`B\supplier_pay_new_confirm-1280-0.png`, `B\suppliers_empty-1280-0.png` and
`B\supplier_defaults-390-0.png`. Body primary buttons are near-black while the
shared New supplier header action is blue; grid children often become 1000 px
wide action bars. Selects use the browser arrow and a separate field border.
Current source: `MockNodes.tsx:29–38` and `MockFields.tsx:11–27`. The associated
labels and 44 px heights are useful and should remain; their presence does not
make this the shared control system.

**Smallest fix:** use Input/Select/Textarea inside FormField, ListToolbar for
search/filter rows, and the existing `admin-button` role classes/FormActions.
Keep normal desktop actions intrinsic-width and group them near the decision;
phone full-width actions remain legitimate where they aid a bounded form.
Keep native date input, current local field bindings and authored callbacks.
Use described shared errors if an existing authored error is rendered; do not
invent a supplier validation backend. Canonical evidence: FormControls
`:55–107`, FormField `:61–99`, ListToolbar `:38–76`, ConfirmDialog `:82–111`, and
`docs/standards/design-system.md:669–692`.

**Verify:** type/search, change every select, use date input, Save/Cancel and
Clear filters; compare field/button focus, disabled and coarse-pointer target
states with the existing components. Recheck new controls in all seven Nessie
locales; imported financial copy remains the approved English. Keep the page
full-width rather than solving stretched buttons with a page width cap.
Frontend only. No new validation outcome, account store or API is required.

### L17-007 — P3: every assigned header uses a money glyph instead of the owning mark

**Affected:** all 23 pages, exact authored desktop/phone header icon IDs in the
source map below. Evidence: all A and B first segments, especially Suppliers
beside the menu's organisation icon and SP-224 beside Receipts' document icon.
`FinanceMockScreen.tsx:88–90` ignores the authored mark and maps only IDs that
start with `receipt` to `fileText`; all supplier bills and suppliers therefore
receive `credits`. The fallback in `MockNodes.tsx:44–45` is similarly broad.

**Smallest fix:** use the existing Finance/sidebar icon identity mapping in the
shared screen descriptor: supplier directory/record uses its supplier mark,
bill/source uses the document mark, payment uses the existing transaction mark.
Do not add emoji, another header or another Help action. Canonical ownership:
`layouts/admin-shell/FinanceSidebarContent.tsx:8–12`, ScreenHeader as composed
at FinanceMockScreen `:88–91`, UI skill §4 and native-shell's one descriptor.

**Verify:** list → supplier → document → payment, then authored Back at both
widths. Check web title/action spacing and the descriptor output, without
building an unchanged native wrapper. Frontend identity/presentation scope;
no entitlement or API change.

## Every-page disposition

For every row, **A D/P** means both `<id>-1280.png` and `<id>-390.png` were
viewed. **B D0/P0** names the desktop/phone segment-zero files. **D1/P1** adds
the complete second source-image segment. This notation expands using the
exact ID and directory table above. All rows inherit L17-006 and L17-007;
their finding cells repeat those IDs to avoid an implicit exception.

| ID / title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict → owning shared pattern | Create/edit decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `customer_picker` / Choose customer | A D; B D0 | A P; B P0 | One readable result, oversized separate route → Dialog, ListToolbar and shared selectable record | Dialog; retain Clients add doorway and invoice return | L17-002, L17-004, L17-006, L17-007 |
| `payables` / Supplier invoices to pay | A D; B D0; C D | A P; B P0; C P | Tabs and due filter fit; one readable row → existing page, toolbar + shared record | Not applicable; payment task opens from document | L17-004, L17-006, L17-007 |
| `supplier` / OfficeLab | A D; B D0 | A P; B P0 | Receipts/defaults hierarchy and two distinct credit/receipt rows are useful → shared detail + record table | Page for history/defaults; Edit opens bounded Dialog | L17-004, L17-006, L17-007 |
| `supplier_bill` / Studio Power · SP-224 | A D; B D0 | A P; B P0 | Separate document/payment statuses are correct; totals need compact facts and payment record reuse | Page; do not compress document review into popup | L17-003, L17-004, L17-006, L17-007 |
| `supplier_bill_paid` / Studio Power · SP-224 | A D; B D0 | A P; B P0 | Paid outcome is clear; two payment rows need responsive record structure/alignment | Page/read-only outcome | L17-003, L17-006, L17-007 |
| `supplier_bill_source` / Studio Power · reviewed invoice | A D; B D0,D1 | A P; B P0,P1 | Whole image and final action verified; verbose facts and image announcement remain → compact facts + document page | Page/reader; preserve source and Back | L17-001, L17-003, L17-006, L17-007 |
| `supplier_cafe` / Harbour Cafe | A D; B D0 | A P; B P0 | One receipt is legible; metadata wraps naturally → same scoped shared document list | Not applicable; page remains | L17-004, L17-006, L17-007 |
| `supplier_defaults` / OfficeLab · defaults | A D; B D0 | A P; B P0 | Labels, tabs and explanatory sentence fit; three fields need shared controls → durable defaults page/tab | Page/tab; Save and email-intake link retained | L17-006, L17-007 |
| `supplier_eurotrain` / Eurotrain | A D; B D0 | A P; B P0 | EUR and needs-review context fit; shared receipt row should own display | Not applicable; page remains | L17-004, L17-006, L17-007 |
| `supplier_merge` / Merge supplier records | A D; B D0 | A P; B P0 | Two records plus one selector are bounded; phone repeats labels heavily → large Dialog + shared document review | Dialog with review step | L17-002, L17-003, L17-006, L17-007 |
| `supplier_merge_confirm` / Confirm supplier merge | A D; B D0 | A P; B P0 | Consequence sentence is useful; duplicate full-page table is excessive → same Dialog review/confirm state | Dialog/confirmation; retain Keep separate | L17-002, L17-003, L17-006, L17-007 |
| `supplier_new` / Supplier details | A D; B D0 | A P; B P0 | Four associated, readable fields; sparse wide route → shared FormField form in Dialog | Dialog for both bounded create and edit | L17-002, L17-006, L17-007 |
| `supplier_pay` / Link payment · SP-224 | A D; B D0 | A P; B P0 | Remaining due and existing/new choice are useful; task is compact → Dialog + selectable shared record | Dialog task; preserve both branches | L17-002, L17-004, L17-006, L17-007 |
| `supplier_pay_confirm` / Apply £140.00 to SP-224? | A D; B D0 | A P; B P0 | One consequence and two actions → shared confirmation | ConfirmDialog/dialog step | L17-002, L17-006, L17-007 |
| `supplier_pay_new` / Record supplier payment | A D; B D0 | A P; B P0 | Three fields and a duplicate-entry warning fit → shared form Dialog | Dialog; keep review before allocation | L17-002, L17-006, L17-007 |
| `supplier_pay_new_confirm` / Review new supplier payment | A D; B D0 | A P; B P0 | Clear amount/account/date/consequence, but desktop actions span page → Dialog review footer | Dialog confirmation; preserve existing-entry alternative | L17-002, L17-006, L17-007 |
| `supplier_payment` / Studio Power · payment | A D; B D0 | A P; B P0 | Payment context and invoice return fit → detail + shared relationship record | Not applicable; page remains | L17-004, L17-006, L17-007 |
| `supplier_picker` / Choose supplier | A D; B D0 | A P; B P0 | Search and one result fit comfortably → shared picker Dialog, record and add action | Dialog; retain receipt origin | L17-002, L17-004, L17-006, L17-007 |
| `supplier_power` / Studio Power | A D; B D0 | A P; B P0 | Default currency/category, invoice and unpaid-list entry are useful → supplier detail + scoped records | Not applicable; page remains | L17-004, L17-006, L17-007 |
| `suppliers` / Suppliers | A D; B D0 | A P; B P0 | Three visible records, conditional paid variant; search width/record structure need shared owner | New supplier Dialog; list stays page | L17-004, L17-005, L17-006, L17-007 |
| `suppliers_empty` / Suppliers | A D; B D0 | A P; B P0 | Short message and immediate add action are sufficient; desktop CTA should use normal intrinsic control | Creation opens Dialog; no separate empty-state form | L17-006, L17-007 |
| `suppliers_no_matches` / No matching suppliers | A D; B D0 | A P; B P0 | Search, explanation and Clear filters fit; keep recovery on list owner with shared toolbar/control | Not applicable; no create/edit | L17-006, L17-007 |
| `suppliers_page_2` / Suppliers · next page | A D; B D0 | A P; B P0 | Harbour row fits; content Previous page is not shared paging → same owning supplier list; footer only if justified | Not applicable; no create/edit | L17-004, L17-005, L17-006, L17-007 |

## Exact common-node map

The money-glyph finding maps to the following authored header IDs. Context
buttons map L17-006 without treating their fictional team context as removable.
In the phone context column the first button is Switch team and the second is
Finance menu. Data IDs otherwise shared between desktop and phone are listed
in the individual findings above.

| Screen | Header icon D / P | Context buttons D / P |
| --- | --- | --- |
| customer_picker | icon_6828 / icon_16009 | button_6841 / button_16020, button_16021 |
| payables | icon_10234 / icon_19294 | button_10247 / button_19305, button_19306 |
| supplier | icon_7145 / icon_16323 | button_7155 / button_16331, button_16332 |
| supplier_bill | icon_9350 / icon_18484 | button_9367 / button_18514, button_18515 |
| supplier_bill_paid | icon_9487 / icon_18630 | button_9504 / button_18651, button_18652 |
| supplier_bill_source | icon_9374 / icon_18520 | button_9391 / button_18547, button_18548 |
| supplier_cafe | icon_10636 / icon_19658 | button_10646 / button_19666, button_19667 |
| supplier_defaults | icon_7196 / icon_16365 | button_7206 / button_16373, button_16374 |
| supplier_eurotrain | icon_11950 / icon_20841 | button_11960 / button_20849, button_20850 |
| supplier_merge | icon_7213 / icon_16379 | button_7223 / button_16397, button_16398 |
| supplier_merge_confirm | icon_7230 / icon_16403 | button_7240 / button_16421, button_16422 |
| supplier_new | icon_7162 / icon_16337 | button_7172 / button_16345, button_16346 |
| supplier_pay | icon_9415 / icon_18567 | button_9432 / button_18582, button_18583 |
| supplier_pay_confirm | icon_9463 / icon_18609 | button_9480 / button_18624, button_18625 |
| supplier_pay_new | icon_9439 / icon_18588 | button_9456 / button_18603, button_18604 |
| supplier_pay_new_confirm | icon_12103 / icon_21047 | button_12113 / button_21055, button_21056 |
| supplier_payment | icon_9398 / icon_18553 | button_9408 / button_18561, button_18562 |
| supplier_picker | icon_7179 / icon_16351 | button_7189 / button_16359, button_16360 |
| supplier_power | icon_10254 / icon_19311 | button_10264 / button_19319, button_19320 |
| suppliers | icon_7123 / icon_16304 | button_7138 / button_16317, button_16318 |
| suppliers_empty | icon_9996 / icon_19098 | button_10006 / button_19106, button_19107 |
| suppliers_no_matches | icon_10098 / icon_19182 | button_10108 / button_19190, button_19191 |
| suppliers_page_2 | icon_10115 / icon_19196 | button_10125 / button_19204, button_19205 |

## No-change decisions and limits

No assigned page receives an unconditional current-renderer pass: the common
control and header-icon findings apply to all 23. No additional page-specific
composition change is requested for `supplier_defaults`, `suppliers_empty` and
`suppliers_no_matches` beyond the named shared-control/header corrections.
The content order and sparse detail composition of `supplier_cafe`,
`supplier_eurotrain`, `supplier_payment` and `supplier_power` can also stay while
their rows adopt the shared renderer. The bill's separate document/payment
statuses, mixed-currency supplier values, credit record, due-date information,
and existing/new payment choice all pass the layout relevance check.

Do not add pagination to payables, the supplier's two receipts, payment pairs,
merge pairs, pickers, facts, empty state or no-match state. Do not add nested
cards, dashboard counters, duplicate Help, catalog links or prototype shortcuts.
Do not replace sample outcomes with a financial engine. No API/backend,
provider operation, posting, local identity store or native change is proposed.

At review completion, the new `layout/after` directory had no available
assigned captures. Consequently **all 23 IDs in the disposition table at both
1280 and 390 remain unverified against the new full-scroll final-source set**;
its segment counts cannot be asserted before its index exists. No B or A segment
was missing for an assigned layout. The focused C Payables pair is supplementary
with the revision discrepancy described above. The review therefore establishes
baseline layout findings and current-source causes, not pixel-perfect final
implementation approval.

Conditional fully-paid alternatives in `supplier_bill`,
`supplier_payment`, `supplier_power`, `suppliers` and `payables` were read in
source; their interactive transitions were not replayed by this source/image
assignment. Dedicated `supplier_bill_paid` images were inspected. The main and
recovery paths above are acceptance work for the coordinator's implementation,
not claimed passing browser tests. Final viewport/keyboard/dialog/translation
and navigation checks must run after that implementation.

The optional read-only script is
`admin/e2e/finance-mock/layout-review/17/inventory.mjs`. It parses committed
source, records available evidence and writes only to the assigned external
directory. `authored-nodes.json` and `available-evidence.json` there retain the
node and capture index; availability alone is not an inspection claim. No
screenshots or generated product data are committed. This report and script
are the entire owned change; no PR, merge or watch belongs to this reviewer.
