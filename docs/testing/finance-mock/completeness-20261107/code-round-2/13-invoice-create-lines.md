# Finance functional code review 13: invoice creation and lines

Seven finding groups remain at the requested target. The largest gaps are accepted invoice edits that never reach the invoice, validation that never gates issuing, and a two-line Save that can leave a draft hidden or reopen it as issued. The main list search, bounded footer paging, saved notes, scoped header-editor discard and confirmed draft removal have working code paths. None of those repairs establishes complete invoice editing.

## Ownership, source and method

- Owned report worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-b854aa04`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`; branch: `t3/finance-functional-review-2`.
- Exact product target inspected and probed: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`**, `fix/finance-completeness-20261107`.
- Product reads used `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. The report worktree base and mutable coordinator working files were never substituted for that target. No checkout was created, switched, pulled or reset.
- Read target `AGENTS.md`, the Finance mock guide, proposal, journey audit, delivery ledger, all four original benchmark reports and the prior `layout/13-invoice-create-lines.md`. Applied Unslop fetched from `UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` before writing. The new user instruction requiring useful local input behavior takes precedence over earlier reports' blanket acceptance of arbitrary-input placeholders.
- **Static proof** means inspection of pinned handlers, reducers, projections and authored/generated nodes. **Executed probe** means executing the target's pure TypeScript modules and immutable generated screen data in Node's VM after stripping types. It does not mean clicking a browser or executing upstream applications.
- Host: Windows, Node `v24.19.0`. No dependency installation, borrowed writable dependencies, build, typecheck, package suite, database, API/worker/Vite/native server, screenshot sweep, provider or SSO operation. No helper remains running. No ChatterBox tools were exposed.
- Owned probe: `admin/e2e/finance-mock/code-round-2/13/invoice-code-probe.mjs`. It imports no mutable product files: every target module and dataset comes from the target Git blob. Output: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\13-invoice-create-lines\results.json`.
- Final bounded probe: **19 observations: 4 expectations pass, 15 fail**, grouped below rather than counted as 15 defects. `node --check` passes. This is a source audit with a reducer/projection probe; no visual approval or live user-flow verification is claimed.

The [delivery ledger][delivery] still records 179 existing findings as open. This report supplies code dispositions for the relevant IDs; it does not close their required browser verification or edit the ledger.

## Benchmark and authored contract

Both upstreams were read locally through immutable Git objects and were **not executed**.

| Code | Actual implementation inspected | Supported comparison and limit |
| --- | --- | --- |
| R1 | RIO `8ab43b823902270d9e891396360b607b0309c3e1`, [CreateInvoicePage.tsx:14–65][rio-create], [fields:159–239][rio-fields] | Reference, dates, currency, amounts and notes are bound into a submitted payload. The frontend explicitly simulates its API call; this is not proof of an upstream working create journey. |
| R2 | Same pin, [API invoices.js:68–139][rio-list], [detail:142–197][rio-detail] | Status/search and team-scoped listing; detail reads the saved reference, dates, currency, amounts, notes and ordered lines. This is implemented API source, not upstream GUI execution and not a request to copy its backend. |
| R3 | Same pin, [create validation/storage:200–294][rio-save], [update:313–385][rio-update], [draft deletion:440–462][rio-delete] | Accepted values have a record and readback; invalid numeric payloads are rejected; only drafts may be deleted. Nessie's due-date/line-quantity rules come from its own authored journeys, not an invented claim that RIO enforces the same rules. |
| E1 | ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992`, [EditDialog.vue:893–960][ez-save] | Save consumes the edited transaction model, checks the input problem, tracks submission, and handles failure before dismissing. This is a useful edit/recovery invariant, not an invoice implementation. |
| E2 | Same pin, [transaction types:23–28][ez-types], [confirmed deletion:1082–1107][ez-delete] | Ledger movements and their deletion are separate from invoices. No equivalent invoice/line/receivables module is established by this source; do not invent ez invoice parity. |
| A1 | Target [proposal:24–46][proposal], [journey audit:38–53][journeys], [rounds 3–4:64–67][journey-retention] | Same records across screens; preserve lines/tax, the retained line, exact invoice variant, completed lifecycle and authored Back. An invoice obligation is not another cash movement. |

The proposal's older RIO `6d946a…` pin was not used. Invoice line editing and the £600/£60/£540 variants are authored Nessie additions. Their smallest repairs are local state, validation and projection; no new tax service, ledger posting, provider call, CRM, login, catalogue or durable server store is needed.

## Shared execution path and reset disposition

For every assigned page the actual chain is [MockFields:13–34][fields] → [FinanceMockScreen:107–116][runtime-fields] → `setFinanceSearch` → [applyFinanceCommand:9–29][transition] → the four record reducers → `projectFinanceRecords` → `presentFinanceList` → `MockNodes`/`FinanceRecordRows`. Header actions use the same dispatcher. A non-search field is stored as `fields[screenId:nodeId]`; it is not automatically a financial record or an `appState` value. The invoice reducer reads only the newly added note and lifecycle/allocation commands; `FinanceRecords` contains no invoice header or invoice-line model ([record type:13–31][records], [business reducer:12–60][business]).

**Reset R applies to all 12 matrix rows:** actual admitted-team generation changes replace defaults, fields, checkpoints, notes and other local records and increment the epoch ([mock-store:12–22][store]); the generation changes on activate/retire ([team context:30–48][team]). This is static proof of the intended tab-local fence, not a live UOA/team-switch execution. Navigation within a generation retains local fields. Reload/sign-out/team retirement intentionally reset them; this report does not ask for durable persistence or per-team profile copies.

**Common controls G apply to every row:** shared Help/global assistant/WebMCP remain the existing owners. The presentation adapter removes template Help/chat controls and reviewer selectors ([presentation:5–35][presentation]); no removed catalogue/reset/disclaimer is requested back. Every page's context Switch team navigates to the same receipt-specific recovery; C13-007 traces that defect. No assigned page contains an authored checkbox, file picker or direct local-file download. Draft Preview/PDF doorways lead to other invoice surfaces; those surfaces' actual PDF/download behavior belongs to the adjacent ownership, so shared AttachmentViewer/LocalAttachmentPreview execution is not claimed here.

Phones use the desktop financial body and their own context controls ([inventory:3–7][inventory]). A bounded comparison found **no phone-only input/select/checkbox/textarea ID** among these 12 source pairs. The field/action conclusions below therefore apply to both canonical rendered bodies; no phone/browser operation was executed.

## Per-page functional code coverage matrix

All pages include G and Reset R above. “Retained” below means current-tab state, never server persistence. Each row names consumption, mutation, readback and recovery, including where the page has no editable fields.

| Page / authored evidence | Fields and actions traced | Mutation, ordinary readback and recovery disposition | Reference / findings |
| --- | --- | --- | --- |
| `invoice_draft` — [table_3410; buttons_956–958][a-draft] | No authored fields. Back→Invoices; Edit→`invoice_new`; Preview→`invoice_preview`; Issue→`invoice_issue`. Added Delete opens ConfirmDialog; Cancel only closes; Confirm dispatches `finance-delete-draft-confirm`. | **Partial.** Default two-line table is internally £510 net + £90 VAT = £600. Saved notes append to this page. Confirmed deletion hides INV-015 in the main list and resolves ordinary `invoice_draft` reopening to Invoices; probe passes. Header edits never reach its table/title/readback. Issue ignores invalid saved due date/lines. Normal Back drops chosen list page/limit. Delete/recreate through the alternate two-line save fails. R/G apply. | R1–R3/A1. C13-001/002/003/004/006; 03-005/009; L13-001/002. |
| `invoice_filters` — [select_923–925; buttons_926/927][a-filters] | Status: All/Draft/Issued/Partially paid/Paid/Overdue/Cancelled; Customer: All/Oak; Currency: All/GBP/EUR. Each writes a screen field. Apply only navigates. Clear invokes scoped field clearing then navigates. Back navigates with no discard. | **Broken application.** No reducer/list predicate reads any of the three selects. Paid+EUR still shows the four GBP fixture records. Reopening retains un-applied choices; Back does not distinguish pending from applied. Clear resets the three fields but does not affect the active search state. No checkbox. R/G apply. | R2/A1; C13-005/006; 04-004 and qualified 04-005/006; L13-005. |
| `invoice_invalid` — [alert_1933; button_1934][a-invalid] | No fields. Return to draft and header Back both navigate to `invoice_new`, preserving its screen fields. | **Broken guard; correction route exists.** Error says choose customer/valid due date and retain draft. There is no ordinary inbound invalid transition: generated incoming link is only `review_invoices_3/button_4778`, whose review catalogue is gated. Clearing due date and confirming Issue produces `invoice_issued`/status issued. Direct error return retains the invalid field but neither validates nor identifies it locally. R/G apply. | Authored rule; R3/E1 are validation comparisons. C13-003; L13-002. |
| `invoice_line_invalid` — [alert_2104; button_2105][a-line-invalid] | No fields. Correct line 2 and Back navigate to `invoice_lines`; no line update occurs. | **Broken guard; correction route exists.** Missing quantity remains in `fields`, but Save→two-line draft→Issue succeeds. Only inbound generated link is review-only `review_invoices_3/button_4783`. Direct correction does retain the existing line-editor field; its summary remains fixed and no invoice field error is mapped. R/G apply. | A1/E1; C13-002/003; L13-002. |
| `invoice_line_removed` — [paragraph_3419; buttons_3420–3422][a-removed] | No fields. Edit remaining→remainder editor. Review remaining sets view/variant/status/summary to the £60 draft. Restore Design and Back both navigate to two-line editor without mutation. | **Partial finite variant; broken continuity.** £60 Review selects the authored remaining-line draft and its list variant. The initiating Remove changes no session at all; Back silently restores both lines just like Restore. After reviewing £60, Back→Restore→Save two-line leaves `Draft · £60.00` against the £600 draft. No local deleted-line state/checkpoint. R/G apply. | A1, no upstream invoice-removal equivalence claimed. C13-004; L13-005. |
| `invoice_lines` — [fields_2076–2087; removal_2081/2088; save_2091][a-lines] | Line 1 description/quantity/price and one-choice 20% tax; Line 2 description/quantity/price plus Zero rated/20%/Exempt. Eight fields each write only this screen scope. Both Remove actions navigate to fixed variants. Save sets view, sent=false and variant only. Back→`invoice_new`. | **Broken edits/commit.** Fields survive reopening this editor but never affect its total, the multiline table, the inline first-line editor, issue or list. Save does not checkpoint lines or set status/summary/clear deletion. Blank quantity is issued. No added Discard here. One-choice Line 1 tax is an authored constraint, not a dead extra choice. R/G apply. | R2/A1/E1; C13-002/003/004; 03-005; L13-002/005/007. |
| `invoice_multiline_draft` — [table_2095; buttons_2097/2098][a-multiline] | No fields. Edit lines→`invoice_lines`; Issue→`invoice_issue`; Back→Invoices. Added record actions do **not** classify this screen as a draft. | **Broken saved result.** Fixed £600 table ignores accepted edits. After Save from a previously issued/deleted invoice it can say Draft while the ordinary list reopens issued or hides it. No Delete action here, although Delete exists on the same invoice's `invoice_draft` surface. No line checkpoint/discard recovery. R/G apply. | R2/R3/A1; C13-002/003/004/006; 03-005. |
| `invoice_new` — [customer_2319, fields_930–939, buttons_2075/942/943][a-new] | Change customer→existing `customer_picker`; sole Oak row returns with no selection mutation, consistent with the only supported customer. Reference, issue/due dates, currency, inline description/quantity/price/tax write screen fields. Add invoice line opens existing two-line editor. Added notes write a screen field; Discard restores only this screen's saved fields. | **Partial.** Save sets complete standard-draft flags, checkpoints this screen and records notes. Same-form Save/Edit/Discard preserves those values. All other header/line values are ignored by financial readback; Add does not consume inline edits. Preview before Save reads old/missing saved notes. No date/quantity validation. Back retains edits rather than cancelling; no dirty prompt. Customer picker has a dead search, noted under C13-005 rather than proposing new CRM. R/G apply. | R1/R3/A1; C13-001/002/003/004/005/006; 03-005/009; L13-007. |
| `invoices` — [input_906, filter_907, record sections, new_6764, Clients_1970][a-invoices] | Search uses `state.finance_search_invoices`; New opens editor; Filters opens three selects; row actions dispatch authored route/state; Clients uses its existing doorway. Generated Clear search sets query empty. Footer changes route page/limit. | **Partial; main search/paging verified by probe.** Case-insensitive `inv-014` finds only INV-014; generated Clear search restores four records. Visible lifecycle variants are collected and paged; draft deletion removes INV-015. Structured filters are ignored; metadata/totals remain fixed; two-line saves can contradict summary/status. Rows do not carry return page/limit. R/G apply. | R2/A1; C13-001/002/004/005/006; 04-004 partly fixed; L13-001. |
| `invoices_empty` — [paragraph_2266; create_2267][a-empty] | No fields. Create→`invoice_new`; Back→`overview_empty`. | **Finite screen only; ordinary empty-state reachability unverified.** Not in `financeListHome`; no dataset emptiness projection. Only inbound generated screen action is review-only `review_invoices_3/button_4784`; `overview_empty` menu points to populated `invoices`. Create reaches the default editor; default Save reaches the existing fixture draft, not an empty-list-owned record set. Do not restore a reviewer selector to fix this: derive this accepted state from the owning list if an empty dataset is supported. No extra finding count for the absence of an all-invoices deletion capability. R/G apply. | R2/A1; C13-001/004; L13-004; finite dataset/reachability limit. |
| `invoices_no_matches` — [input_2280; clear_2282][a-no-matches] | Recovery Search writes only `invoices_no_matches:input_2280`; Clear clears form scopes; Back navigates to `invoices`. List presenter nevertheless computes main-list matches. | **Broken recovery.** `input_2280` is not a registered search input, so editing it never searches. This authored screen has no record insertion slot: with empty active query its computed footer says total 4 while zero rows render. Clear cannot clear `state.finance_search_invoices`; its no-match query survives. Ordinary main-search no-match shows a working generated Clear search, but does not make this accepted route work. R/G apply. | R2/A1; C13-005; 04-004/006; L13-004. |
| `invoices_page_2` — [section_2873; previous_2284][a-page2] | No authored search/filter fields. INV-012 row→detail. Body Previous and header Back→Invoices. Presenter collects both pages, clamps page and supplies the footer. | **Partial.** Default second page correctly exposes INV-012; its detail Back returns to `invoices_page_2`. Active query is retained in shared state, but this page has no ordinary field or Filter doorway to change it. Canonical footer route `invoices?page=…&limit=…` works, yet detail Back cannot retain a chosen size or general page context. Old standalone Previous remains alongside the footer. R/G apply. | R2/A1; C13-005/006; L13-001/004. |

## Ranked findings

Severity describes the frontend contract: P1 is a false saved/issued financial result or an unusable core commit; P2 is lost scope, search or recovery. No actual monetary loss, server mutation or production security exploit was demonstrated.

### C13-001 — P1 — Saved header/currency choices never become invoice data

**Path and evidence.** Invoices→New invoice, edit `input_930` reference, `input_931/932` dates and `select_934` currency, Save draft→Preview→Back to list→Edit draft. [Field writes][runtime-fields] enter a screen field. [Save's business reduction][business-save] commits only `invoiceNotes` plus screen checkpoints; [projection][business-project] has no header projection. Authored [invoice_new:128–160][a-new-fields] and [Save:224–261][a-new-save] expose free edits, while [draft table:76–96][a-draft] and invoice preview remain fixed. RIO's [payload][rio-create] and [detail response][rio-detail] show the missing consumption/readback relationship, despite its unfinished frontend submission.

**Executed failure.** `header-save`: saved checkpoint contains `INV-999`, but draft and preview contain no `INV-999`; list still says INV-015 / £600 GBP / due 18 Nov after setting EUR and 31 December. Reopening the editor merely shows the stranded values again. `notes-preview-before-save` also proves that the offered Preview action ignores the current note until Save; after an earlier save it can preview the older note.

**Smallest frontend fix.** Keep one local INV-015 header/draft record with a saved checkpoint. Save and preview must consume reference, dates, customer reference and selected currency, and project them into draft, list and document review. Preview should deliberately use the current draft or clearly require Save; it must not silently review stale content. Maintain the existing sole-customer reference/Clients doorway. No customer table, API, server numbering or currency conversion service is needed.

**Impact and deduplication.** Affects `invoice_draft`, preview/issue/send/payment summaries, Clients and search identity; changing the label currency must never silently relabel unchanged amounts. Same-generation only; Reset R retires edits. New semantic gap beyond L13-007's layout recommendation; 03-009 is partly repaired for saved notes, with current-preview consumption still incomplete.

### C13-002 — P1 — The two line editors accept different unsaved truths and save neither

**Path and evidence.** Edit the inline first line in New invoice→Add invoice line, or edit both lines in `invoice_lines`→Save two-line draft→Edit lines/Issue/Preview. [Authored fields and save][a-lines], [shared field storage][fields] and [record type][records] establish that no invoice line collection is read or written. The [business reducer/projection][business] has no consumer for `input_935–937`, `select_939`, `input_2076–2078`, `select_2080`, `input_2083–2085` or `select_2087`. This is not a missing backend calculator: supported editable choices are disconnected from the local result.

**Executed failure.** `editor-cross-read`: inline “Consulting corrected” becomes “Design services” in the manager. `line-save`: line 1 becomes quantity 2 × £100 and line 2 becomes quantity 3 × £20 with 20% VAT. Saved draft still shows the original Design £450/£90 and Handbook £60/£0, total £600. A useful local calculation for those choices is net £260 + VAT £52 = £312; alternatively the UI must constrain the offered decision to an honest finite authored choice. No line fields are checkpointed (`savedKeys: []`).

**Expected/fix.** Share one line draft between inline editing, line management and retained-line variants. Save/checkpoint it once; derive summary/preview net, tax and total using supported currency precision, without binary-float display drift. Restore/discard must act on that same line draft. A single-option 20% treatment for Line 1 is acceptable; the offered Line 2 choices must have distinct effects.

**Impact and deduplication.** Affects all four draft/editor pages and downstream invoice amounts, due balances and document review. It must not create a cash movement. This expands L13-006/007 into a functional failure; it is not 01-007 (receipt lines are a different record and now have an explicit reducer). Reset R applies.

### C13-003 — P1 — Invalid inputs can be issued; error pages are disconnected examples

**Path and evidence.** Clear `invoice_new/input_932`→Save→Issue→confirm; or clear `invoice_lines/input_2084`→Save two-line draft→Issue→confirm. [MockFields:15–34][fields] maps no invoice errors, uses ordinary text inputs for quantity/price and adds no submit validation. [applyFinanceCommand][transition] applies authored actions before reducers, with no invoice validation reducer. The authored [due-date error][a-invalid] and [missing-quantity error][a-line-invalid] cannot be selected from either commit path. Their only incoming actions are review-index controls; removing those controls was approved and is not the defect.

**Executed failure.** Both `missing-due-date` and `missing-quantity` reach `invoice_issued` with `invoice_015_status === 'issued'`, while the empty field remains stored. The error page's promise “draft retained and not issued” therefore has no relation to the actual invalid field. Correct buttons merely navigate back to the unvalidated editor. Static inspection also finds no finite/nonnegative/precision checks for line values; those broader cases were not separately executed.

**Expected/fix.** Validate the supported draft before the local issue transition, and line values before accepting a saved/calculated line result. Keep draft fields and the original unissued status on rejection; show the authored error at the corresponding field with retry after correction. Use the existing error content/route if useful; do not restore scenario selectors. RIO validates its own [required/numeric payloads][rio-save]; ez [blocks Save on a reported input problem][ez-save]. Nessie's exact due-date and quantity requirements remain authored A1 rules.

**Impact and deduplication.** Both standard and multiline paths can falsely review/issue values; downstream payment/send pages inherit a fixed successful invoice. All frontend only. This is the functional part of **L13-002, still broken**, not a second count for each error screen. Reset R applies.

### C13-004 — P1 — Save two-line draft leaves status, deletion and amount history inconsistent

**Root.** [invoice_lines/button_2091:182–202][a-lines-save] sets `invoice_015_view`, sent=false and variant, but omits status, summary and deletion reset. [business-record:40–46][business-save] recognizes a save only when actions set status to draft. This action therefore skips the new saved-fields/notes/deletion lifecycle entirely. [businessDestination:65–68][business-destination] later resolves the visible draft row using the stale status/deletion. This is a failure even without changing any free-form financial value.

**Executed failures, one commit-state defect.**

1. Remove Design→Review remaining-line draft (£60)→authored Back→Restore Design→Save two-line draft. `restore-save-summary` observes a £600 table and £600 list metadata, but the same row says `Draft · £60.00`.
2. Save default draft→confirm Delete→New invoice→Add invoice line→Save two-line draft. `save-after-delete` displays the multiline draft result but leaves `draft_deleted: true`; ordinary list omits INV-015 and normal `invoice_draft` resolves back to Invoices.
3. Issue the fixture→New invoice→Add invoice line→Save two-line draft. `save-after-issue` gets view `standard_draft`, status `issued`, summary `Issued · £600.00 outstanding`; clicking the apparent draft row resolves to `invoice_015_current`.
4. `remove-back` shows Remove Design itself changes no session. Its result Back and Restore both reopen both lines. Even if removal is intentionally staged until Review, that distinction must be explicit and both editors must share the chosen lines; the confirmed £60→restore contradiction above is independent of that interpretation.

**Recovery scope.** [FinanceRecordActions:16–18,31–39][record-actions] offers Delete on `invoice_draft` and two retained-line drafts but omits `invoice_multiline_draft`. Discard is only offered on the three header editors; `finance-discard-invoice` restores just the current screen prefix, not the separate line editor. Dialog Cancel itself is safe: it only closes the confirmation. These are partial repairs of **03-005**, not a request for another global reset.

**Smallest frontend fix.** Route all supported draft save/restore/remove actions through one local invoice transition that commits lines, header, notes, status, variant, summary and the saved checkpoint together. Make a new save after deletion reachable as a new valid draft or explicitly refuse it; do not silently keep a successful draft hidden. Reuse the same draft-owned Delete/Discard actions on both detail projections. Preserve the authored Back routes while making their record state truthful.

**Impact/deduplication.** Invoices and Clients, standard/remaining/design variants, issue/send/payment amount basis and ordinary reopen. No ledger mutation or backend work. Grouped with 03-005 and the functional part of L13-005; C13-002 separately owns consumption/calculation of edited line values. Reset R applies.

### C13-005 — P2 — Applied filters and no-match recovery have different, disconnected state

**Root/evidence.** [setFinanceSearch:16–22][search-write] registers only `input_906` for invoices. [presentFinanceList:30–48][search-read] filters only the free-text query; none of `select_923/924/925` is consumed. [Apply/Clear][a-filters] navigate; [form effects:15–17,21–32][form] clear fields, not `state.finance_search_invoices`. [replaceFinanceRecords:28–40][collections] cannot insert computed rows into a screen with no record slot such as `invoices_no_matches`.

**Executed failures.** `filters`: Paid + Oak + EUR leaves all four GBP records. `no-match-editor`: typing INV-014 in `input_2280` writes an isolated field, while the active query stays empty and the footer computes four matches with zero rows rendered. `clear-filters-search`: after a real no-match search, the authored no-match Clear leaves `NO-SUCH-INVOICE` in active state and still finds zero rows. The generated main-list Clear search **does** work; the failure is the second recovery implementation. Static extension: customer-picker search `input_945` likewise has no consumer, although sole Oak selection itself is a coherent finite choice.

**Expected/fix.** Own pending/applied structured filters and search in one list state, evaluate them over the finite local invoice records and derive counts, pages and empty/no-match output from it. Clear-search and clear-structured-filter behavior may be distinct if the UI makes that distinction usable. The no-match recovery labelled Search must edit the active query, and its complete Clear recovery must restore a reachable result. Reuse the list body for accepted empty/no-match aliases; do not restore the removed review catalogue.

**Impact/deduplication.** Invoices, filters, accepted no-match route, page 2 and the customer picker. RIO [really applies status/search predicates][rio-list], whereas this code only retains select strings. **04-004 is fixed by code for the ordinary invoice search, still broken for the recovery/picker fields.** Earlier 04-005/006 were qualified observations; this round's explicit local-choice contract and contradictory recovery supply the concrete failure, not an inflated retroactive duplicate. L13-004/005 overlap. Reset R applies.

### C13-006 — P2 — Authored Back discards the chosen invoice list page and size

**Path/evidence.** Footer→choose size 1→Next (INV-015)→open draft→header Back. [FinancePage:10–24][page] parses page/limit and [footer:154–162][footer] writes them to the route. [Row opening][row-actions] dispatches only the authored detail route; [draft Back:29–37][a-draft-back] opens bare `invoices`. Neither session nor route state stores the originating list location. `useOpenRoute` dispatches the explicit destination; it does not restore omitted Finance query parameters.

**Executed failure.** `page-readback`: before opening, page index 1/size 1 contains only INV-015. Back yields page index 0/size 3 and the first three records. The default older-record alias **does** return to page 2 via `invoice_012`'s authored `invoices_page_2` destination; that passing special case does not retain arbitrary chosen page/size. Main search state survives, which narrows the defect to the lost route context.

**Smallest frontend fix.** Preserve the originating invoice-list route/query as supported navigation state and use it for authored list return; keep the legacy page-2 alias accepted. The list footer, record entry, Filter Back/Apply and Clear must agree on the same state. No backend pagination is needed. Avoid adding meaningless paging to two invoice lines or empty results.

**Impact/deduplication.** All invoice details reached from a paged/filtered list and filter return paths. L13-001's shared footer is **fixed by code in placement and bounded paging**, but its context-retention acceptance remains broken. No browser/scroll/focus check is claimed. Reset R applies.

### C13-007 — P2 — Invoice Switch team recovery returns to a receipt

**Path/evidence.** Edit invoice reference→context Switch team (`invoice_new/button_6821`; equivalent context controls on all 12 pages)→Keep editing in Studio. [team_switch:29–88][a-team-switch] hardcodes both Back and Keep editing to `receipt_review`, and Save and switch only navigates. [Transition][transition] has no origin-record capture; [form-state:21–22][form] implements Discard and switch as restoring **all** saved field scopes, not the active invoice scope.

**Executed failure.** `team-switch-keep-editing`: the invoice reference is still retained in its field, but Keep editing opens `receipt_review`. This is a wrong-record recovery outcome rather than a copy complaint. Static proof: Save and switch cannot commit the current invoice note/header checkpoint, and the global discard can also discard another page's pending fields. Those branches were not separately executed.

**Expected/fix.** Carry the source screen/object and dirty scope into this existing local recovery. Keep editing/Back must return to that invoice; any Save/Discard branch must use the invoice's shared commit/checkpoint transition before selecting the fictional destination. Do not turn this scenario screen into a second UOA team manager or claim a real membership change. Actual admitted-team retirement must keep Reset R.

**Impact/deduplication.** Every assigned page exposes the same context action; active invoice edits and unrelated pending receipt fields can be affected within the tab. Coordinate the shared origin fix with the home/access owner. This is related to 03-005's scoped recovery and authored journey continuity, not an additional identity authority or proof of cross-team server access.

## Existing-finding dispositions and verified capabilities

| Existing ID / capability | Disposition at target | Evidence and limit |
| --- | --- | --- |
| 03-005 draft discard/delete | **Partly fixed by code; still broken overall.** | Header Save checkpoints and scoped discard work; Cancel only closes; confirmed default deletion removes the ordinary row and retires default draft reopening. Alternate two-line save and missing multiline Delete remain C13-004. |
| 03-009 notes | **Fixed by code for save/edit/discard/saved preview; current-preview gap remains.** | Notes control is in `FinanceRecordActions`; reducer commits `invoiceNotes`; projection appends it. Probe passes saved preview/discard. Unsaved Preview ignores it (C13-001). No issued PDF byte generation claim. |
| 04-004 search | **Fixed by code on ordinary Invoices; still broken on recovery/picker fields.** | `inv-014` yields exactly one invoice; generated Clear search restores four. C13-005 covers the accepted alternate route. |
| L13-001 footer | **Fixed by code for shared footer and bounded record paging; return context still broken.** | Four records split 3+1; page size slices the actual records; page is clamped and one-page footer hides via shared `PaginationFooter`. C13-006. No viewport/layout approval. |
| L13-002 errors | **Still broken functionally.** | No invoice validation/error binding; authored error routes do not guard commits. C13-003. |
| L13-003 shared controls | **Fixed by code at component adoption level.** | `MockFields` uses FormField/Input/Select/Textarea; buttons use shared classes and FormActions. Does not prove semantic consumption, focus, keyboard or final layout. |
| L13-004 list states | **Partly fixed by code.** | Main and older invoice rows use FinanceRecordRows/DataTable. Accepted no-match/empty screens do not share a derived record owner; C13-005 and matrix limits. |
| L13-005 filters/removal | **Still broken functionally; presentation unverified.** | Selects do not filter; removal has no editor mutation and variant save can contradict. C13-004/005. No new visual finding counted. |
| L13-006 money alignment | **Fixed by code for numeric table alignment; functionally edited amounts remain broken.** | MockNodes table detects and right-aligns authored numeric columns. C13-002; no screenshot approval. |
| L13-007 editor sequence | **Unverified as layout; functional gaps confirmed.** | Canonical source still places static included-line table before the editable header/first line. C13-001/002, not a text/layout duplication count. |
| L13-008 owning icon | **Fixed by code.** | All 12 navigation owners are invoices; financePageIcon maps them to fileSpreadsheet. No native/header rendering claim. |
| 01-/02- findings; 03-001/002/003/004/006/008; 04-001/002/003/007/008/009 | **Unverified here outside assigned capability.** | Their reports were read and shared reducers inspected for interactions; this review does not independently close receipt, ledger, supplier, delivery, allocation, report or agent findings. |
| Default finite line variants | **Supported by code with the save caveats above.** | Standard £600 = £450+£90+£60; remaining handbook £60/zero tax; retained design £540/20% tax. Variant actions choose their authored list destinations. Arbitrary edits fail C13-002 and standard re-save fails C13-004. |
| Cash separation | **Supported by code in assigned create/save/issue paths.** | These commands do not add a ledger movement. No payment/link/refund correctness is inferred. Receipt status and account reconciliation are not changed by invoice draft creation. |
| Real team retirement | **Supported by static code, not executed here.** | Generation change rebuilds Finance session and epoch; no duplicate UOA profile/membership server store is introduced by these modules. C13-007 is fictional recovery origin, not a real authority bypass. |

## Probe reproduction and limits

From the owned worktree:

```powershell
node --check admin/e2e/finance-mock/code-round-2/13/invoice-code-probe.mjs
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/13/invoice-code-probe.mjs
```

The probe reads the immutable target's transition, records, form-state, receipt/ledger/business/report reducers, search, collections, presentation projection and types, plus desktop data/defaults. It writes only the stated external results path. Experimental Node VM/type-stripping notices are runtime notices, not product errors. The recorded expectations are observations of failures and supported paths, not CI results or browser tests. It must not be added to the ordinary package/CI test command.

No upstream app was launched. No authored YAML, generated data, product code, shared documentation, credentials or other worktree was written. No screenshot evidence or before/after visual claim is made. The coordinator still needs focused headless user flows at the implemented revision, including real entry, field correction, Save/Discard/Delete/Cancel, variant restoration, paging/filters and team retirement. Backend persistence, provider delivery, invoice numbering concurrency, legal tax computation, native builds and real money movement remain deferred backend/production work; none is needed to repair these local contradictions.

## Immutable source links

[delivery]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/delivery.md#L3-L32
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L24-L46
[journeys]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L38-L53
[journey-retention]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L64-L67
[rio-create]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L14-L65
[rio-fields]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L159-L239
[rio-list]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L68-L139
[rio-detail]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L142-L197
[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L200-L294
[rio-update]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L313-L385
[rio-delete]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L440-L462
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L893-L960
[ez-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28
[ez-delete]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1082-L1107
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[runtime-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L107-L116
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L29
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L35
[business]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L12-L60
[business-save]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L33-L46
[business-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L72-L122
[business-destination]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L63-L69
[record-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L16-L39
[form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L15-L32
[search-write]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L16-L22
[search-read]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L27-L69
[collections]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-collections.ts#L28-L40
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-presentation.ts#L5-L35
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L32
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L30-L48
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L10-L24
[footer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L154-L162
[row-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordRows.tsx#L25-L43
[a-draft]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_draft.yaml#L76-L140
[a-draft-back]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_draft.yaml#L29-L37
[a-filters]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_filters.yaml#L71-L125
[a-invalid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_invalid.yaml#L71-L84
[a-line-invalid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_line_invalid.yaml#L71-L86
[a-removed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_line_removed.yaml#L71-L117
[a-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_lines.yaml#L80-L202
[a-lines-save]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_lines.yaml#L182-L202
[a-multiline]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_multiline_draft.yaml#L76-L125
[a-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L115-L261
[a-new-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L128-L160
[a-new-save]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_new.yaml#L224-L261
[a-invoices]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoices.yaml#L78-L677
[a-empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoices_empty.yaml#L71-L83
[a-no-matches]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoices_no_matches.yaml#L71-L89
[a-page2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoices_page_2.yaml#L71-L120
[a-team-switch]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/team_switch.yaml#L29-L88
