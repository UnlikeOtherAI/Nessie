# Receipt-review functional code comparison — round 2, group 02

Nine functional findings remain at the assigned target. The main repair is to
make the same local receipt and transaction identities drive editors, actions,
queues and readback. All **21 assigned pages** have a disposition below. A
bounded probe ran **25 expectations: 6 passed, 19 failed**, grouped into these
nine findings rather than counted as nineteen independent defects.

## Ownership, source and evidence limits

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-6fdb26ea`.
- Owned branch: `t3/6fdb26ea`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Exact product target: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`** on
  `fix/finance-completeness-20261107`. This is deliberately different from the
  report worktree base. Every product module, authored page and generated node
  inspected or executed here was read with `git show <target>:<path>` from
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`.
  No mutable coordinator working file was executed or treated as that pin.
- References: Receipts in Order (RIO)
  `8ab43b823902270d9e891396360b607b0309c3e1`, read from
  `C:\Users\ondre\Projects\receiptsinorder.com`; ezBookkeeping (EZ)
  `ec335702d633074e8963a9a7e81123c910d73992`, read from the supplied read-only
  `...\finance-completeness-20261107\.artifacts\benchmarks\ezbookkeeping.git`.
  The proposal's older RIO `6d946a…` pin was not used. **Neither upstream ran.**
- Host: Windows Maxis, Node `v24.19.0`. No dependency installation, package
  suite, compilation, Vite/API/worker/database service, native build, browser,
  screenshot sweep, provider operation, live SSO or model execution ran.
- Probe: [probe.mjs](../../../../../admin/e2e/finance-mock/code-round-2/02/probe.mjs).
  It loads pinned TS through Node's type stripper and VM modules, and pinned
  JSON through `git show`. It imports no worktree dependencies or built output.
  It executes the real pure reducers/projections, not React or DOM event delivery.
  `results.json` includes the source SHA-256 for every loaded product file.
- External output:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\02-receipt-review\results.json`.
  Exit 1 records failing product expectations, not a harness crash. There were
  no remaining helpers to stop.
- Read the target AGENTS, Finance guide, delivery ledger, original four
  completeness reports, prior `layout/02-receipt-review.md`, proposal,
  review-decisions, journey audit and relevant navigation/testing contracts.
  Fetched and applied the requested
  [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).
  No ChatterBox tools were available. No subdelegation was used.

**Static proof** below means inspected code; **probe** means executed pinned
reducers/projections. Neither is browser acceptance or visual approval. The
coordinator's earlier typecheck, 21 unit cases and 12 flows are not re-claimed
as this review's execution. The assignment's current frontend semantics take
precedence over older report wording that waived arbitrary inputs merely
because the implementation was a mock.

## Benchmark and authored capability mapping

| Capability | Immutable implementation evidence | Approved Finance mapping / boundary |
| --- | --- | --- |
| Edit a receipt and retain its values in list/detail | [RIO `ReceiptReviewPage.tsx:283–361`][rio-save] builds the document patch, updates the same document in detail/list caches, rolls back on failure and invalidates reads on success. | [Journey audit:17–20,129–144][journeys] and receipt review/edit YAML require coherent correction and reopening. A local reducer can supply this; no PATCH endpoint is requested. |
| Explicit Ready, with invalid-data recovery | [RIO `documents.js:631–662`][rio-ready] computes blocking problems before Ready; [numeric inputs:500–526][rio-numbers] are parsed. | The authored `receipt_invalid` explicitly describes 100 + 25 versus 120; Ready is distinct from payment or reconciliation. The minimum fix is local validation/recovery for offered fields, not a tax or OCR engine. |
| Receipt selection and scoped operations | [RIO `DocumentsTable.tsx:30–54`][rio-selection] uses document IDs and selected IDs. | Finance authors checkbox selection, category change, partial conflict and an agent request. RIO is not claimed to implement Finance's exact bulk-category operation. Its precise semantics come from `receipt_bulk`, `bulk_category`, `bulk_result`. |
| Search, status and paging | [RIO `InboxPage.tsx:21–50,98–109`][rio-list] passes search/status/cursor/limit and resets paging; [useDocuments:14–35][rio-query] includes filters and team in the query. | One Finance dataset should feed search, filtered rows, count, pages and ordinary reopening. Advanced supplier/date/source/category filters are authored Finance additions, not attributed wholesale to RIO. |
| Commit a supported filter and reject an invalid range | [EZ `AmountFilterPage.vue:172–208`][ez-filter] validates the chosen range, updates list filter state and invalidates it. | This demonstrates input-to-result semantics. It does not require importing EZ's extra predicates or a backend query service. |
| Evidence and cash remain distinct | [EZ desktop `EditDialog.vue:385–425`][ez-pictures] iterates the transaction's own pictures and gates edit/view by mode; [mobile actions:1365–1424][ez-picture-actions] add/remove the selected transaction's evidence and retain retry state. | Finance's Ready receipt can select an existing entry, create an entry or unlink evidence. The exact linked entry must stay the same; there must be no second cash movement merely from Ready or link. |
| Delete only the chosen receipt | [RIO `ReceiptReviewPage.tsx:424–455`][rio-delete] removes the selected document from list state and restores it on error. | The Finance delete confirmation promises original/field removal while cash survives. A local tombstone and retained cash entry are sufficient. |
| Preserve the actual original and page-specific download | [RIO `ReceiptPreviewPanel.tsx:13–62,72–130`][rio-original] derives the selected page URL and uses it for preview/download. | The authored SVG fixture can use the shared local attachment viewer; this is not a claim that filenames selected on the person's computer retain uploaded PDF bytes. |

RIO's missing-value auto-calculation at
[ReceiptReviewPage.tsx:199–279][rio-calculate] is an upstream difference. A
general VAT calculator is not requested here. Accepting a contradictory Ready
decision or ignoring an editable amount is an existing-interface defect.
OCR, real upload/inbox delivery, database persistence, provider exports, bank
posting, real reconciliation locks and real server retry/revision enforcement
remain deferred backend work. EZ's login/settings, extra ledger predicates and
RIO's subscription/identity surfaces are not applicable to this assignment.

## Common control and state trace

All field changes reach [MockFields:13–34][fields] →
`runtime.field` → [setFinanceSearch:18–22][search]. Ordinary fields and
checkboxes are stored as `fields[screen:id]`; receipt search instead updates
`state.finance_search_receipts`. All ordinary buttons and row clicks reach
`runtime.act`, then [applyFinanceCommand:9–29][transition]. That applies
authored state/navigation and form effects, then receipt, ledger, business and
report reducers. No later reducer consumes the missing receipt/manual/bulk or
filter fields described below. Tabs use `runtime.navigate` directly, with
destination resolution but no dirty-form decision. Row controls call the same
callback through [FinanceRecordRows:23–43][rows]. These are the callbacks the
shared page observer sees; an assistant cannot repair these semantics merely
by pressing the same controls.

[FinanceMockScreen:61–65,100–115][screen] builds record projections before list
search/paging, and overlays draft fields **after** `receiptFieldValues`. Thus a
cancelled per-screen draft wins over the committed record on reopening.
[receipt-record:5–10,21–31][receipt] maps only `receipt_review` and
`receipt_edit_ready`, not the linked editor using the same visible field IDs.
Its readback projection updates four OfficeLab text-node families **only on
`receipts`**, not Ready tables, queues, history or match confirmation.

Common contextual Switch team goes to the authored `team_switch` scenario;
it does not mutate UOA membership or the real selected team. Its Save-and-switch
button has no receipt-save effect; see C02-007. The actual admitted-team boundary
is separate: [mock-store:12–31][store] replaces records, fields, saved fields,
state and menu when content generation changes, incrementing the epoch.
[team-content-context:20–48][team] includes API origin, person, organisation
and team, aborting the retired generation. This reset applies to **each of the
21 pages**; none owns a second record store. This is static proof, not an
executed sign-out/team-switch or live UOA claim.

Phone bodies use the desktop financial nodes via
[finance-inventory:3–7][inventory], retaining phone context. The inspected phone
review/manual/filter/bulk/edit/invalid fields use the same financial IDs. The
phone Compare original doorway has the desktop Open original equivalent.
Findings therefore concern the canonical body used at both widths; no final
phone rendering claim is made. Shared Help/global assistant, authored Back,
WebMCP and the superuser rollout remain the owners. The
[rollout predicate:3–10][rollout] requires `superAdmin`; this audit introduces
no permission or identity mechanism and makes no live access verdict.

## Per-page functional coverage matrix

Every row includes the canonical authored node IDs. **E** is the shared
admitted-team reset just traced. **S** is source inspection; **P** is a pinned
probe observation. The receipt-list tabs on `receipts`, `receipts_page_2`,
`review_queue`, `ready_queue`, `receipt_empty` route to All, Needs review,
Ready, Duplicates, Problems and To pay. The `receipt_review` tabs route to
Details, Line items and History. These tabs consume no form changes; their
dirty-exit behavior belongs to C02-007. Header Back and contextual controls are
included in each row's recovery disposition; shared Help is not a new financial
mutation.

| Page and authored reference | Fields / actions consumed | Local mutation and ordinary readback | Recovery, reset and verdict |
| --- | --- | --- | --- |
| [bulk_category][a-bulk-category] | `select_551` changes a local draft. Apply `button_552` sets fixed `office_category_saved=true`, `harbour_category='Office supplies'`; Cancel `553`/Back return to selection. | Neither selected category nor any receipt checkbox is read. OfficeLab's record category is not changed; fixed result claims two updated. **P C02-003**; RIO selection / authored partial bulk. | Cancel performs no record mutation but retains the category draft for reopening. Empty/repeated selection is not validated or consumed. E. **Broken.** |
| [bulk_result][a-bulk-result] | No fields. Review unchanged `556` → `eurotrain_conflict`; Return `557` and Back → receipts. | `alert_555` always claims two updates and unchanged Eurotrain regardless of the submitted set/category. No result snapshot is stored. **P C02-003.** | Conflict doorway is real authored navigation, not proof of the preceding operation. Back/reopening does not reconcile the result to records. E. **Broken result, reachable recovery.** |
| [ready_queue][a-ready-queue] | No fields. Harbour `section_213`; OfficeLab linked `4213` / unlinked `4219`; EUR `4256`, internet `4268`, damaged `4434`, unlocked/manual `4493/4499`; export request `221`. | Authored visibility consumes Ready/link/stage flags. OfficeLab completed status is retained, but supplier/date/category/amount stay fixed in `text_4208–4217`. **S/P C02-001.** Other named stage rows were traced as authored routes, not freely edited variants. | List tabs and menu retain session. Deletion removes OfficeLab row sections, but other aliases remain C02-008. Export only enters the fictional agent journey; no generated spreadsheet claim. E. **Partial.** |
| [receipt_bulk][a-receipt-bulk] | `checkbox_543/544/545` → three draft strings. Ask `546` → fixed agent-review context; Change category `547`; Clear `548`; Back → receipts. | No action reads selected IDs or count. Unchecking all still leads to “these 3” and two-updated category success. Clear leaves checkbox drafts in state. **P C02-003.** | Back/clear/reopen retains stale checkboxes; zero-selection and partial-selection recovery are absent. E. **Broken.** |
| [receipt_delete][a-receipt-delete] | No fields. Confirm `393` sets `office_deleted=true`, `evidence_linked=false`; Keep `394`/Back → unlinked `receipt_edit_ready`. | Main OfficeLab list/detail/source doorways retire and cash survives. Linked-editor alias and processing row remain. **P C02-008; prior 01-001 partial.** | Keep/Back from linked editing loses its linked editor origin, though it does not delete. **P C02-007.** E. **Partial deletion, broken linked cancellation.** |
| [receipt_deleted][a-receipt-deleted] | No fields. Back and `397` → receipts. | Success is now backed by a main-route tombstone, but it overstates complete retirement of fields/aliases. **P C02-008.** | Browser Back through delete into `linked_receipt_edit` is not tombstoned; no deletion retry/undo invented. E. **Partial.** |
| [receipt_edit_ready][a-receipt-edit] | `374` type, `375` supplier, `376` reference, `377` date, `378` currency, `380/381/382` net/tax/total, `383` category, `384` tags. Save `387` commits mapped fields and sets Needs review; Cancel `388`; Delete `389`. | All ten fields map to the OfficeLab record here; later review reads them. Ready summaries/queues still stale; no amount validation. **S/P C02-001, C02-005.** | Cancel/Back retains dirty screen fields, which win on reopening. The linked editor reached from `receipt_ready_linked` has no field map despite reusing these IDs. **P C02-001, C02-007.** E. **Partial.** |
| [receipt_empty][a-receipt-empty] | No fields. Add `224` → upload; intake `225` → intake; Back → `overview_empty`; shared receipt tabs. | These are actual authored doorways, not record creation. No action here mutates money or receipt data. **S**, RIO acquisition baseline. | Reopen is the fixed empty scenario; it is not derived from record count. Manual creation reached downstream fails C02-002. E. **Doorways supported; new-record readback not established.** |
| [receipt_filtered][a-receipt-filtered] | No fields. Change `77` → filters; Clear `78` removes `receipt_filters:*`; Back → receipts; receipt rows open their route. | `presentFinanceList` discards its authored scoped row set and uses both unfiltered receipt pages. Default OfficeLab filter yields nine rows including Harbour/Eurotrain/Studio Power, alongside “3 documents”. **P C02-004.** | Clearing draft filters works; it is not undoing an applied filter because none was committed. Query/search is separate. E. **Broken even with defaults.** |
| [receipt_filters][a-receipt-filters] | `input_65` supplier, `66/67` date bounds, `select_69` type, `70` source, `71` currency, `72` category. Apply `73` only navigates; Clear `74` removes their drafts; Back → receipts. | All seven values are accepted, none determines rows or scope summary. Reversed/empty ranges are not checked. **P C02-004**, EZ filter commit / authored filters. | Drafts survive Change filters/reopen; Clear removes them, exposing the authored initial OfficeLab/November values again. No committed filter snapshot exists. E. **Broken apply; clear implemented for fields.** |
| [receipt_invalid][a-receipt-invalid] | `input_2400/2401/2402` net/tax/total; Correct `1930` → review; Compare `1931` → original; Back → review. | Edits are isolated to this screen and ignored by Correct fields. Error is permanently assigned to `input_2401`; no recomputation. Ordinary Ready bypasses this screen. **P C02-005.** | Entering 200/40/240 then Correct returns 100/20/120; later reopening retains the separate error-form drafts. E. **Broken validation/recovery.** |
| [receipt_manual][a-receipt-manual] | `306` type, `307` supplier, `308` reference, `309` date, `310` currency, `312/313/314` amounts, `315` category, `316` tags, `319` reason. Save `320`; Attach original `321`; Back → upload. | No field map, save ID or local record exists for this form. Save only opens `receipt_saved`; Continue opens baseline OfficeLab. Reason/unknown-vs-zero choices never reach a receipt. **P C02-002.** | Draft values can reappear on this isolated form. Attach/Back opens upload with no originating manual record or evidence association. E. **Broken.** |
| [receipt_ready][a-receipt-ready] | No fields. Harbour linked entry `section_367` → `harbour_transaction`; original `370` → `harbour_source`; History `371` → `harbour_history`; Back → Ready queue. | Harbour identity, £24.60 and Company card are authored consistently; category consumes `harbour_category`. Source/status do not create cash. **S**, EZ evidence separation. | Dedicated Harbour routes do not use the imported movement selector in C02-006. Bulk may set the wrong Harbour category C02-003. E. **Supported fixed Harbour path; category mutation defective upstream.** |
| [receipt_ready_linked][a-ready-linked] | No fields. Linked entry `section_1794`; original `1796`; edit `1797` → `linked_receipt_edit`; History `1798`; Xero request `2512`; when unlinked, match `3733`; receipts `4221`; Back → queue. | Link visibility is stateful and no cash is added. Reviewed table `2414` stays fixed. The linked entry retains ambient `finance_movement`; linked edit ignores entered values. **P C02-001, C02-006.** | Evidence unlink hides the linked row and retains source by authored state; Xero is a fictional request, no provider claim. Delete/Keep via edit loses origin C02-007/008. E. **Partial, wrong-record risk.** |
| [receipt_ready_unlinked][a-ready-unlinked] | No fields. Match `352`; Create transaction `353`; original `356`; Edit `357`; History `358`; Xero request `2514`; receipts `4222`; Back → queue. | Ready is separate from cash; no movement is created on Ready. Reviewed table `2413` is fixed. Create/Save ignores new transaction values, returns baseline OfficeLab and leaves evidence unlinked. **P C02-001, C02-009.** | Match/link uses the same existing entry rather than adding movement, but can reopen a different ambient movement C02-006. Explicit editor Cancel fails C02-007. E. **Partial.** |
| [receipt_review][a-receipt-review] | `285` type, `286` supplier, `287` reference, `288` date, `289` currency, `291/292/293` amounts, `294` category, `295` tags. Original `283`; supplier `298`; defaults `299`; Save `301`; unlinked/linked Ready `302/4104`; Leave `303`; Details/Lines/History tabs. | Save/Ready consume all ten fields; Save-and-leave does too. Supplier picker returns its authored existing OfficeLab choice; defaults explicitly do not rewrite reviewed receipts. Ready commits unvalidated amounts. Only main list text families are projected; its amount uses GBP. **P C02-001/005.** | Leave opens explicit guard; Save/Discard/Keep paths exist. Header Back, tabs, source/supplier detours and contextual team leave do not register dirty-form handling. Draft retention through benign detours works but Cancel semantics need C02-007. E. **Partial.** |
| [receipt_saved][a-receipt-saved] | No fields. Continue `346` and Back → review; receipts `347`. | For review/edit Save, the record is committed before arriving. For manual Save the same success is false. Summary always says still Needs review. **P C02-001/002.** | Continue reads canonical values for mapped editors; it cannot recover manual or linked-editor inputs. E. **Caller-dependent, not proof of save.** |
| [receipts][a-receipts] | Search `input_2`; Filters `3`; Select `4`; Add header `5136`; all visible record rows and tabs; authored Previous `37` / Next `39` replaced by footer. | Search really filters visible rows across both pages; no-match clears rows. Saved OfficeLab supplier/date/category/total reach this list, but every changed amount is formatted GBP and row details omit link context. Fixed OfficeLab Processing also survives completion/deletion. **P C02-001/008; prior 04-004 core fixed.** | Footer updates `page`/`limit`; clear-search resets its state without resetting records. List row callbacks preserve their route, but generic transaction identity is a separate downstream hazard. E. **Partial; working search/paging.** |
| [receipts_page_2][a-receipts-2] | No editable fields. Credit note `section_47`; damaged Failed/Processing/Review/Ready `4398/4404/4410/4416`; internet Review/Ready `59/4262`; bill `2360`; tabs; Back and Previous `61`. | The list adapter combines visible records from both source pages, then slices the requested page (legacy route defaults to page index 1). Stage predicates prevent simultaneous damaged/internet variants. **S**, RIO paging. | Footer/size changes go to `/finance/receipts?page=…&limit=…`, and the second-page address is accepted. Normal details retain their authored route. Page is clamped if results shrink. E. **Supported paging mechanics; shared dataset limitations above.** |
| [review_queue][a-review-queue] | No fields. OfficeLab variants `4162/4168`; EUR `191`; internet `2366`; duplicate `2372`; separate email `4177`; damaged/locked `4428/4480/4486`; Review OfficeLab `4170`, EUR `4171`; agent `205`; tabs. | Ready/status flags remove completed rows. Saved OfficeLab corrections are not projected into the remaining queue row. Delete removes row sections but leaves the separate `Review OfficeLab` button when `office_ready=false`; it leads to deleted outcome. **S/P C02-001/008.** | Agent queue doorway retains authored scope flags, not a new live assistant. Ordinary reopening uses stale text where receipt is still reviewable. E. **Partial.** |
| [unsaved_receipt][a-unsaved] | No fields. Save-and-leave `442` commits review fields; Discard `443` removes review drafts; Keep `444` and Back return to review. | Those explicit paths read/restore the review record; they do not create cash. **S/P**; RIO save baseline plus authored leave decision. | Explicit Discard passed after editing. The guard is reached only through the explicit Leave button, not ordinary dirty Back/tabs; it cannot protect linked/manual drafts. E. **Supported explicit decision; incomplete entry coverage C02-007.** |

Supplier picker/default pages, line editors, sources, matching and transaction
creation were inspected only far enough to trace these assigned doorways and
their return/readback. This does not claim full coverage of another owner's
page set. In particular, the supplier picker exposes the existing OfficeLab
choice; no arbitrary supplier-create/default-policy behavior is claimed by this
review. That broader capability belongs to the supplier reviewer.

## Ranked findings

P1 blocks an advertised task, opens the wrong financial record, or claims a
completed inconsistent result. P2 loses a local decision/recovery context.
These are frontend-only defects, not reports of real financial loss.

| Repair priority | Finding | Severity |
| --- | --- | --- |
| 1 | C02-006 — wrong linked transaction identity | P1 |
| 2 | C02-001 — contradictory saved readback / ignored linked edit | P1 |
| 3 | C02-005 — invalid Ready and ineffective correction | P1 |
| 4 | C02-002 — manual Save has no record | P1 |
| 5 | C02-009 — receipt-driven transaction Save has no movement | P1 |
| 6 | C02-003 — bulk set/category ignored | P1 |
| 7 | C02-004 — default/custom receipt filters ignored | P1 |
| 8 | C02-008 — incomplete receipt retirement | P1 |
| 9 | C02-007 — Cancel/leave/context recovery | P2 |

### C02-001 — P1 — Saved receipt values do not drive all receipt surfaces

**Prior mapping:** **01-003 still broken, partially repaired**. This is one
cross-surface correction finding, including the linked-editor alias, not a new
count for every stale node.

**Code:** [receipt-record.ts:5–10,21–31,74–109][receipt],
[FinanceMockScreen.tsx:107–109][screen],
[finance-records.ts:87–89][records]. Authored
`receipt_review/select_285…input_295`,
`receipt_ready_unlinked/table_2413`,
`receipt_ready_linked/table_2414`,
`ready_queue/text_4208…4217`, `review_queue/text_4157…4166`.

**Failure:** set the ten review fields to Credit note / Changed supplier /
REV-02 / 2026-11-03 / EUR / 70 / 14 / 84 / Travel / Changed tag, then Mark ready.
The real reducer stores all ten. Main Receipts displays Changed supplier and
**£84.00**; Ready queue and Ready detail display OfficeLab, Office supplies,
**£120 GBP**, old date/tags. The list uses `financeMoney(total)` without the
saved currency. The linked editor is worse: [`linked_receipt_edit`][a-linked-edit] reuses
`input_375…384` but is absent from both field maps. Saving Linked correction /
126 / Software changes lifecycle flags and shows success without committing
those fields. Probe IDs: `save-consumes-ten-fields` (pass), `ready-readback`,
`queue-readback`, `currency-list`, `linked-edit-save` (fail).

**Expected / smallest fix:** normalise the linked editor to the same receipt
draft/record as both other editors. Derive Ready facts, review/Ready queues,
history and match readback from that record, and format using the saved currency
and its precision. Preserve the original source as historical evidence; do not
rewrite its scanned values or the linked cash entry. Reopening must show which
values were reviewed, including after re-review. No new server state is needed.

**Impact / limit:** the same OfficeLab appears inconsistent across these pages
and dependent match/supplier/report readbacks. Other teams are not affected
after real content retirement. Pinned reducer/projection proof, not browser
verification or an assertion that arbitrary credit-note accounting exists.

### C02-002 — P1 — Manual Save does not create or correct a receipt

**Prior mapping:** extends the manual-variant risk explicitly left unexecuted
under **01-003**; the new proof is the independent manual create/save path.

**Code:** [receipt-record.ts:5–11,21–31][receipt],
[finance-transition.ts:12–27][transition]; authored
[receipt_manual.yaml:92–201][a-receipt-manual], `button_320`.

**Failure:** enter Supplier invoice / Manual supplier / MAN-02 / 4 Nov / EUR /
unknown net / zero tax / 42 total / Travel / Manual tag / Paper original checked.
Save for review navigates to the saved success. Continue reviewing reads the
unchanged OfficeLab 100/20/120 record. `button_320` is not a save ID and no
reducer maps any of its eleven fields. Attaching an original merely opens
upload; no manual-receipt identity connects the two. Probe `manual-save` failed.

**Expected / smallest fix:** retain one team-local manual record/draft with all
supported fields and reason, preserve blank versus zero, and project it through
the same list/review/readback with its optional original association. Save must
validate rather than claim success for an uncommitted record. Keep Attach
original/Back bound to that draft. Do not bolt manual fields onto an unrelated
OfficeLab record or imply that selected filenames are retained original bytes.

**Impact / limit:** the person's work is stranded on one form; list/detail and
saved confirmation describe another receipt. No real upload, OCR or server
persistence was tested or requested. Static and pinned probe proof.

### C02-003 — P1 — Bulk operations ignore the selected receipts and category

**Prior mapping:** no equivalent existing numbered functional finding; related
surface ownership **L02-003/L02-005** does not cover this behavior. Same class
as **02-007** checkbox consumption, but a different selection/reducer.

**Code:** [MockFields.tsx:17–19][fields],
[finance-search.ts:18–22][search],
[finance-transition.ts:12–27][transition],
[bulk_category.yaml:75–107][a-bulk-category],
[receipt_bulk.yaml:75–129][a-receipt-bulk].

**Failure:** uncheck all three checkboxes, choose Travel, Apply category. The
command still sets OfficeLab's category-saved flag and Harbour's category to
Office supplies, opens `bulk_result` and says “2 receipts were updated”. With
all selected and Travel chosen, OfficeLab and Harbour still have Office supplies.
Only the fixed Harbour category assignment is an actual category change; the
OfficeLab record is not updated. Clear selection only navigates, leaving the
checkbox field overrides. Ask agent about these 3 does not consume selection
either. Probe `empty-bulk-selection`, `bulk-category-value`,
`clear-bulk-selection` failed.

**Expected / smallest fix:** use selected receipt identities and the chosen
category in one local command, guard an empty set, retain the authored Eurotrain
conflict only when that receipt was selected, and store the result's updated/
unchanged IDs. Derive the result count and agent context from that snapshot.
Clear selection and successful completion must retire the appropriate selection;
Back/Cancel must not apply anything. Reopening must show the completed choices.

**Impact / limit:** unselected records change; selected choices are ignored;
partial-result recovery describes an operation that did not occur. These are
local fictional changes, not a request for a concurrent bulk API. Probe proof
plus static downstream state bindings, including Harbour's category readback.

### C02-004 — P1 — Applying receipt filters returns the unfiltered dataset

**Prior mapping:** related to **04-004** search and **04-005/006** observations.
Search itself is now implemented. This is a separate structured-filter defect
and a regression of even the prescribed OfficeLab result, not an extra search
finding.

**Code:** [finance-search.ts:7–8,18–22,27–52][search],
[mock-form-state.ts:10–11,25–32][forms]; authored
`receipt_filters/input_65…select_72,button_73` and
`receipt_filtered/paragraph_76,paragraph_141`.

**Failure:** apply the unchanged OfficeLab / November filter. The adapter
rebuilds `receipt_filtered` from `receipts` plus `receipts_page_2`; it never
reads filter fields. Its nine rows include Harbour Cafe, Eurotrain, Studio
internet and Studio Power, while the heading says OfficeLab receipts and the
body says 3 documents. Apply a nonmatching supplier / January 2027 / Credit
note / Scan / EUR / Uncategorised: the same nine rows and old scope return.
Probe `default-filter`, `all-filter-fields` failed; `clear-filter-fields` passed.

**Expected / smallest fix:** commit the seven-field applied scope; filter the
local record dataset **before** search/count/paging; project the actual summary
and no-match/recovery state. Retain supported record type/source/currency/date/
category metadata rather than filtering formatted prose. Separate pending filter
edits from the applied scope; validate date order and make Clear remove that
scope. Do not invent more filter modes or another list surface.

**Impact / limit:** any filtered selection or agent/export request can name a
different dataset from the rows shown. Returning from detail cannot retain a
scope that was never committed. Real API querying remains out of scope.

### C02-005 — P1 — Invalid amounts can be marked Ready; error edits are discarded

**Prior mapping:** **L02-005** invalid-state wiring is partly repaired visually
in code, but this functional error path remains. Coordinate precision variants
with group 03; do not count each currency/error input as another issue.

**Code:** [receipt-record.ts:21–31][receipt],
[finance-transition.ts:12–27][transition],
[MockFields.tsx:15–22,31–34][fields]; authored
[receipt_invalid.yaml:70–120][a-receipt-invalid],
[receipt_review.yaml:273–321][a-receipt-review].

**Failure:** type net 100, tax 25, total 120 in review and Mark ready. The
command unconditionally sets Ready and commits 100/25/120. The authored warning
screen is not selected by validation. Open that invalid scenario, change its
three fields to 200/40/240, then Correct fields: ordinary review returns to
100/20/120. `input_2401` has a permanent error key regardless of its value.
Probe `invalid-mark-ready`, `invalid-recovery-edit` failed.

**Expected / smallest fix:** validate supported local values before Ready,
preserve entered drafts in the owning receipt, and show dynamic field errors
and a useful corrected retry. Parse finite decimal values with currency minor
units; keep unknown distinct from zero. The offered mismatch needs no automatic
tax calculation. Saving an incomplete draft may remain allowed, but must not
approve it as Ready. Never alter linked cash silently.

**Impact / limit:** Ready/status lists declare that failed review checks passed;
fixed summaries hide the stored inconsistency. No financial backend validation,
tax filing or exchange-rate feed is required to fix this.

### C02-006 — P1 — A linked receipt can open an unrelated imported movement

**Prior mapping:** new cross-record identity defect introduced/exposed by the
new movement projections; dependency on the **02-003** imported-record repair.
Do not count as another report drill-down finding **04-003**.

**Code:** [ledger-record.ts:65–82,111–122][ledger],
[finance-records.ts:52–61][records],
[receipt_ready_linked.yaml:105–139][a-ready-linked].

**Failure:** import the authored corrected six entries, open Studio Cleaners
from Transactions (its generated row sets `finance_movement=import-cleaners`),
then return through Finance to an OfficeLab Ready linked receipt. Click its
“Linked transaction · OfficeLab” row. This row only navigates to `transaction`;
it does not select or clear an entry identity. `projectLedgerRecord` therefore
renders **Studio Cleaners / −£64 / NOV-cleaners** instead of OfficeLab / −£120.
The probe created the imports using the real `button_3247` reducer and selected
the actual generated row; it did not inject a fake movement.
`linked-transaction-identity` failed. The same selector is not cleared by
receipt-match confirmation's `button_539`.

**Expected / smallest fix:** bind linked entries to explicit stable movement
IDs and set that identity on every evidence/match doorway. At minimum, the
fixed OfficeLab doorway must select its OfficeLab context rather than reuse a
previous detail selection. Preserve the shared transaction component; do not
fork a receipt-only transaction detail or add another movement for a link.

**Impact / limit:** a person sees the wrong amount/source/category and may
continue into the wrong record's actions. This is within one selected team,
not an observed cross-team/authorization leak. Pure pinned probe, no browser.

### C02-007 — P2 — Cancel and ordinary leave paths do not apply receipt decisions

**Prior mapping:** functional recovery extension of **01-003** and the unsaved/
dialog work **L02-003**; these require shared draft lifecycle, not just a dialog.

**Code:** [mock-form-state.ts:5–19,21–32][forms],
[FinanceMockScreen.tsx:68–74,107–115,134–135][screen],
[MockNodes.tsx:108–113][nodes]; authored
`receipt_edit_ready/button_388`, `receipt_review/button_5428,tab_bar_281`,
`receipt_delete/button_394`, [`team_switch/button_2412`][a-team-switch].

**Failure:** change reviewed-editor Supplier to Cancelled supplier, Cancel,
then reopen Edit. The screen-specific draft remains and overrides the canonical
record, so an unrelated later Save commits the cancelled change. Dirty review
header Back immediately navigates to the queue; tabs also bypass the explicit
unsaved decision. From linked editor → Delete → Keep receipt, the fixed return
opens **unlinked** `receipt_edit_ready`; its Back/Cancel opens the page saying
no transaction linked even though `evidence_linked` remains true. Save and switch
to Retail (`button_2412`) only navigates; it does not commit the review record.
Probe `cancel-editor`, `ordinary-back-dirty`, `keep-linked-context` failed;
`explicit-discard` passed. Team-scenario Save is static proof only.

**Expected / smallest fix:** use an explicit shared receipt draft/checkpoint
and origin. Cancel discards only that draft, non-destructive detours retain it,
and normal dirty exits use the existing navigation draft/overlay contract.
Delete Keep/Back restores its linked/unlinked origin. Save and switch must
perform the same receipt save as Save and leave; do not make it a UOA/team
mutation. Keep the working explicit Save/Discard/Keep behavior.

**Impact / limit:** cancellation becomes a latent future edit and Back can
describe an existing link as absent. No real team switch was exercised; actual
admitted-team retirement still resets the financial store.

### C02-008 — P1 — Receipt deletion leaves an editable alias and processing entry

**Prior mapping:** **01-001 partially fixed, still broken**. Main list/detail/
original retirement now works; do not repeat the old “all deletion is no-op”
claim.

**Code:** [receipt-record.ts:12–13,33–34,62–80][receipt]; authored
`receipt_delete/button_393`, `receipts/section_29`,
`review_queue/button_4170`, dependent `linked_receipt_edit`.

**Failure:** confirm Delete. `office_deleted` retires mapped main receipt/source
routes, removes mapped row sections and clears evidence_linked. However,
`linked_receipt_edit` is absent from `officeRoutes`: browser Back through the
confirmation to this previously opened editor resolves to the editor and exposes
the removed receipt fields. The OfficeLab.pdf Processing row remains in the
ordinary receipts list because its route is `receipt_processing`. In a
Needs-review deletion, the separate Review OfficeLab queue button also survives
and opens the deleted outcome. Probes `deleted-main-doorway` passed;
`deleted-alias`, `deleted-processing-row` failed. Browser Back is a static path
inference using the probed resolver, not a clicked-browser claim.

**Expected / smallest fix:** tombstone the receipt identity across all its
aliases, editors, stages, rows and action doorways; clear its receipt drafts and
prevent stale edits on normal Back. Retain the transaction and show removed
evidence accurately. Do not delete the separate email copy, credit-note record
or cash entry merely because they reference this receipt.

**Impact / limit:** the success overstates deletion and a normal revisit exposes
fields promised removed. Bundled authored artwork is not itself a storage leak;
this is runtime record access and retirement. No storage deletion is claimed.

### C02-009 — P1 — Create transaction from a Ready receipt saves nothing new

**Prior mapping:** new receipt-doorway finding; reconcile with transaction-editor
review ownership. Related **03-008** concerned a different supplier-payment
creation path; its repair does not consume `transaction_new` fields.

**Code:** [receipt_ready_unlinked.yaml:117–134][a-ready-unlinked],
[`transaction_new/button_634`][a-transaction-new], [ledger-record.ts:21–51][ledger],
[finance-transition.ts:12–27][transition].

**Failure:** Ready unlinked receipt → Create transaction; enter New Paper Shop,
Company card, £84, 4 November, Travel, NEW-02; Save transaction. `button_634` only
navigates. No reducer reads those inputs or adds a movement; the destination
shows the pre-existing **OfficeLab / Main account / −£120 / OL-1082**, and
`evidence_linked` remains false. Probe `create-transaction-from-receipt` failed.

**Expected / smallest fix:** create the supported local movement from its
validated fields, retain its own ID, associate the originating receipt when
that is the submitted choice, and derive list/detail from the same record.
Save/retry must not add another movement on an ordinary repeat. Cancel must
retain the reviewed receipt without pretending cash was posted. Reuse the
shared transaction editor and distinguish creating from matching the existing
OfficeLab entry.

**Impact / limit:** an advertised receipt action returns an unrelated fixed
result and provides no useful saved choice. This requires a frontend reducer,
not a financial API or real-money posting.

## Existing findings: disposition at this target

| Existing IDs | Current disposition and evidence |
| --- | --- |
| **01-001** | **Partially fixed / still broken:** main source/review redirect and cash retention pass; alias/processing retirement fail. C02-008. |
| **01-003** | **Partially fixed / still broken:** mapped review and unlinked edit now share committed values; Ready facts/queues, saved currency and linked editor do not. C02-001. Manual path is newly demonstrated C02-002; cancellation C02-007. |
| **01-002, 01-005** | **Fixed at the narrow reducer decision by code, broader journey unverified here:** canonical choice is read at `receipt-record:35–37`, conflict selected/latest total at `:38–43`. No claim that every duplicate/source/history projection or conflict subsequent save is complete. Owned by other reviewers. |
| **01-004** | **Partial fix by code, full flow unverified:** `receipt-record:54–69,80` retains capture variant/Ready state and resolves ordinary original routes. Not rerun here and not closed for all scan/review controls. |
| **01-007** | **Narrow append fixed by code, full editor unverified:** `receipt-record:45–52,106–108` appends an entered line. No claim of line totals/tax/update completeness; group 03 owns those. |
| **01-008** | **Shared local download mechanism fixed by code; UI unverified here:** `FinanceMockScreen:75–84` uses authored image Blob, shared viewer and `saveDownloadBlob`. It downloads an SVG page, not a person's filename-only selected PDF. |
| **01-009 / L02-004** | **Review-only image-label removal implemented by code:** `finance-source-assets:3–18` removes it from presented SVG data. No new copy/layout finding, no visual approval. |
| **04-004** | **Core receipt search fixed by code and probe:** no-match query yields zero rows and clear recovery, combining both pages before pagination. Does not fix seven structured filters C02-004. |
| **L02-001 / L02-005** | **Shared actions/fields wired by code:** `MockNodes:32–42` uses semantic button classes; `MockFields:20–34` uses FormField and shared controls. Dynamic amount error/recovery remains C02-005. Visual geometry, keyboard and focus not approved. |
| **L02-002** | **Paging contract fixed by code:** `FinanceMockScreen:154–163` supplies sibling PageFooter/PaginationFooter; `finance-search:49–60` slices rows/removes source pager; `FinancePage:10–24` parses query state. No footer position screenshot or mobile acceptance claim. |
| **L02-003 / L02-006…011** | **Visual/presentation status unverified in this functional review.** Shared rows/footer are now present; compact-dialog ownership and final layouts still require the coordinator's scoped visual work. C02-007 identifies a functional recovery issue independent of dialog size. |
| **02-003** | The new imported-row functionality supplies the actual precondition for C02-006. Its wider import/undo matrix is not re-audited here. |
| Other **02-/03-/04-/Lxx** findings | Read for overlap; not reassigned or closed outside this page set. In particular, no claim that original report 04's broader filter observations or any of 179 ledger entries are resolved by this probe. |

## Supported behavior and remaining acceptance work

The pinned probe supports six narrow capabilities: all ten review fields enter
the canonical record; Ready alone creates no cash movement; filter Clear removes
its seven draft fields; explicit unsaved Discard restores committed review;
main deleted original/review routes retire while cash survives; receipt search
produces a recoverable no-match result. These passing expectations do not close
their surrounding findings.

Static inspection additionally supports flag-based queue membership, mapped
unlinked-editor save/readback, authored Harbour evidence routes, ordinary
page/limit slicing, local-source Blob download, and real selected-team content
retirement. [AttachmentViewer:231–239][viewer] closes on content retirement;
[LocalAttachmentPreview:14–25][local-preview] revokes its object URL;
[saveDownloadBlob:125–138][download] fences the original team before native or
browser download. No new file-ownership leak was demonstrated in these assigned
pages. Real local-file byte selection, rendering errors, keyboard behavior,
download delivery/native wrappers and stale asynchronous UI callbacks were not
executed here.

After repair, the coordinator should exercise the real Finance doorway and each
reported path at desktop and phone widths, including valid save/reopen, invalid
Ready/correct/retry, zero/partial bulk selection, default and custom filters,
Cancel/Back/Keep, linked transaction after inspecting an import, and receipt
creation into a transaction. Include a real content-retirement reset of dirty
drafts and an open source viewer. Keep this local and scoped; no full build,
unchanged native app, live SSO, provider call or new backend is necessary.

Reproduce the bounded source probe from this owned worktree:

```powershell
node --check admin/e2e/finance-mock/code-round-2/02/probe.mjs
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/02/probe.mjs
```

Only this report and the owned probe are deliverables. Product source, generated
data, benchmark caches, dependencies, shared docs and other worktrees remain
untouched. No PR, merge or watch is requested or created.

[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L283-L361
[rio-ready]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/documents.js#L631-L662
[rio-numbers]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/documents.js#L500-L526
[rio-selection]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/DocumentsTable/DocumentsTable.tsx#L30-L54
[rio-list]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/InboxPage.tsx#L21-L109
[rio-query]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/hooks/useDocuments.ts#L14-L35
[rio-delete]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L424-L455
[rio-original]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L130
[rio-calculate]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L199-L279
[ez-filter]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/AmountFilterPage.vue#L172-L208
[ez-pictures]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L385-L425
[ez-picture-actions]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L1365-L1424
[journeys]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L15-L26
[receipt]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L5-L109
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L27-L89
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L35
[screen]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L61-L163
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L37
[forms]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L6-L69
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L21-L136
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L36
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L20-L48
[rows]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordRows.tsx#L23-L43
[nodes]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockNodes.tsx#L108-L113
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[rollout]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/navigation/section-feature-flags.ts#L3-L10
[viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L231-L239
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/uploads.ts#L125-L138
[a-bulk-category]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/bulk_category.yaml#L70-L116
[a-bulk-result]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/bulk_result.yaml#L70-L109
[a-ready-queue]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/ready_queue.yaml#L62-L239
[a-receipt-bulk]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_bulk.yaml#L70-L129
[a-receipt-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_delete.yaml#L73-L107
[a-receipt-deleted]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_deleted.yaml#L70-L84
[a-receipt-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_edit_ready.yaml#L73-L212
[a-receipt-empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_empty.yaml#L71-L121
[a-receipt-filtered]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_filtered.yaml#L70-L99
[a-receipt-filters]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_filters.yaml#L71-L157
[a-receipt-invalid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_invalid.yaml#L70-L120
[a-receipt-manual]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_manual.yaml#L73-L201
[a-receipt-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_ready.yaml#L70-L165
[a-ready-linked]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_ready_linked.yaml#L70-L224
[a-ready-unlinked]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_ready_unlinked.yaml#L70-L190
[a-receipt-review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_review.yaml#L95-L331
[a-receipt-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_saved.yaml#L70-L100
[a-receipts]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipts.yaml#L71-L326
[a-receipts-2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipts_page_2.yaml#L71-L448
[a-review-queue]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/review_queue.yaml#L62-L425
[a-unsaved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/unsaved_receipt.yaml#L73-L110
[a-linked-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/linked_receipt_edit.yaml#L93-L218
[a-team-switch]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/team_switch.yaml#L70-L113
[a-transaction-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_new.yaml#L73-L231
