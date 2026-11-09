# Supplier functional code review — round 2, group 17

All 23 assigned pages were traced at target `2b95de5b0118f879d9f94ef9ac20a95d52c14790`.
Ten finding groups remain. The highest risks are ignored payment inputs,
incorrect allocation recovery, deletion of an unrelated supplier's receipt,
and supplier create/edit actions that never commit a supplier. The default new
£140 payment now appears in the cash lists; that improvement does not establish
correct payment input, linking or recovery behavior.

## Ownership and evidence

- Exact owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-e8ecd852`.
- Branch: `t3/finance-code-review-2`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50` (clean).
- Reviewed product source: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`**, on the
  supplied integration branch `fix/finance-completeness-20261107`. The newer or
  different report-worktree base was never substituted for this target.
- Source reads used `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`.
  No coordinator files, dependencies, refs or checkouts were modified.
- Host: Maxis, Windows, Node `v24.19.0`. This review used source inspection and
  an in-memory execution of immutable source blobs. It did not run a browser,
  upstream application, install, build, typecheck, package test suite, API,
  worker, database, native app, provider or live SSO flow.
- Read the target AGENTS and Finance mock guide, delivery ledger, original
  four benchmark reports, proposal, journey audit and prior `layout/17-suppliers.md`.
  Unslop was fetched from `UnlikeOtherAI/nessie-skills` and applied to this report.
  No delegation occurred. No ChatterBox tools were available.
- Owned probe: `admin/e2e/finance-mock/code-round-2/17/probe.mjs`. It reads the
  target TypeScript and JSON with `git show`, strips types with Node's built-in
  API and links pure modules in a VM. It never imports mutable worktree product
  files or borrowed dependencies. Its entry and all linked product modules use
  the target SHA above. No server or background helper was started.
- External results: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\17-suppliers\probe-results.json`
  and `page-controls.json`. External `target/`, `rio/` and `ez/` files are pinned
  source text for inspection, not another checkout. No generated product data,
  screenshot or binary is committed.

The final probe recorded **30 expectations: 5 met, 25 unmet**. Several expectations
exercise the same defect with different values; these are **ten finding groups**,
not 25 defects. The script exits successfully after collecting observations;
`meetsExpectation` in the results determines the outcome. `node --check` and
`git diff --check` passed. This is reducer/projection execution, **not UI execution
or visual approval**. Node reports its VM and TypeScript-strip APIs as experimental.

## Comparison authority and scope

Both original applications were inspected at the requested immutable pins,
using their actual implementation. Neither application was executed.

| Reference | Inspected implementation and supported comparison |
| --- | --- |
| Receipts in Order `8ab43b823902270d9e891396360b607b0309c3e1` | [Supplier search, paging and reset][rio-list], [team-scoped search query][rio-query], [supplier-document query][rio-docs], [detail/list cache patch][rio-cache], [save payload, error rollback and refresh][rio-save], [VAT and billing choices][rio-defaults]. These support coherent supplier settings, document readback and search. |
| RIO supplier API at the same pin | [List search and team predicate][rio-list-api], [supplier-owned document predicate][rio-docs-api], [validation][rio-validation], [profile update/readback][rio-write]. These confirm actual semantics behind the frontend; copying the API, persistence or automatic document reprocessing is outside this task. |
| ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992` | [Income/expense/transfer types][ez-types], [integer amount, account, date and session request fields][ez-model], [confirmed transaction deletion and error recovery][ez-recovery]. It supplies cash-entry identity, amount/date integrity and correction comparisons, not a supplier-bill allocation subsystem. |
| Approved Nessie design | [Proposal integrity and ownership contract][proposal], [journey audit][journey]. Supplier merge, SP-224 allocation and supplier/customer pickers are authored Nessie capabilities. No upstream merge or invoice-allocation parity is invented. The journey audit explicitly distinguishes existing cash from a new movement and requires completed supplier-payment continuity. |

RIO's customer frontend is [placeholder data][rio-customers], so it is not proof
of an operational customer lifecycle. Existing Clients remain the owner of
customers; this review asks only that the authored picker consume its local
selection. RIO's wider strict-currency, classification, forwarding and custom
VAT policy engine is not an additional requirement. ez's passwords, native
clients, server persistence and unrelated transaction metadata are likewise not
copied. No budget, catalogue, payroll, tax filing, provider action, duplicate CRM,
login, subscription or identity authority is proposed.

Finite authored outcomes remain useful for asynchronous examples. They do not
justify accepting editable amount/date, supplier or default values and then
reviewing or saving different values. The fixes below are local data,
validation, state projection and navigation work.

## Shared execution and recovery path

[MockFields:13–34][fields] reads each editable value and calls `runtime.field`.
[FinanceMockScreen:107–116][runtime-fields] forwards it to `setFinanceSearch`.
Only four main-list IDs receive a search state key; every other field is stored
as `screen:id` without interpretation ([finance-search:16–23][search-write]).
There are **16 financial fields across these 23 pages**, with the same field
IDs in the authored phone data. There are no assigned financial checkboxes,
uploads or textareas. All field/select consumers are named in the matrix below.

Buttons and record rows reach [FinanceMockScreen:69–99][runtime-actions] and
[applyFinanceCommand:9–29][transition]. Authored state changes run first, form
effects second, then the receipt, ledger, business and report reducers. A
navigation action alone does not commit a record. [FinanceRecords:13–31][records]
contains no supplier, supplier-default, supplier-merge or allocation record
collection. [mock-form-state:5–32][form-state] has no supplier save/cancel effects.

Ordinary navigation preserves the same session; [FinancePage:19–24][page] and
[resolveFinanceDestination][transition] resolve readback routes. Authored Back
is supplied to the shared header ([FinanceMockScreen:123–139][header]), rather
than inferred from browser history. Several authored Back actions intentionally
return to a list, not the actual invoking record; table entries below distinguish
this authored destination from successful mutation or cancellation.

**Selected-team reset applies to every matrix row.** [mock-store:12–21][store]
replaces fields, saved fields, state and records when the real team-content
generation changes. This is static proof of local retirement, not a live UOA
test. The existing menu maps retain separate Retail and view-only destinations;
no ordinary supplier write doorway was found in the view-only menu. Direct-route
authorization and all real user permissions were not executed. Fixes must stay
within this same session and selected-team boundary. Shared Help, automatic
assistant and WebMCP callbacks remain the existing owners; this probe does not
claim to exercise them.

## Coverage matrix — all 23 assigned pages

`Code` means inspected source; `Probe` means the pinned pure transition or
projection was executed. No row claims browser operation. Every row inherits
the shared field/action dispatch and selected-team retirement described above.
The authored links point to this review's exact target, not the report base.

| Page / authored source | Field and action consumption | Local mutation and ordinary readback | Cancel, invalid, retry and reopening verdict / related IDs |
| --- | --- | --- | --- |
| [`customer_picker`][w-customer] | `input_945` only enters scoped fields. `section_951` returns to `invoice_new`; `button_952` opens existing Clients. | No customer selection is committed; only Oak is authored. Search never filters it. | Back also returns to `invoice_new`. A no-match query still offers Oak; Clients remains the existing owner. Code + Probe: **C17-009**. |
| [`payables`][w-payables] | `select_2332` stores All unpaid/Overdue/Due this week without a consumer. `section_2338` opens bill; tabs return to documents; `button_3934` opens paid bill. | `supplier_224_paid` correctly hides the unpaid row after the default allocation. Unlink recovery leaves the amount/status stale. | Back goes to Receipts. Overdue still shows the 15-Nov bill on 7-Nov; no invalid/filter-recovery logic. Code + Probe: **C17-002, C17-010**. |
| [`supplier`][w-supplier] | No fields. Receipt `section_1095`, credit `section_1101`, Defaults tab, Edit `button_1103`, Merge `button_1104` all dispatch their authored routes. | Document doors work for the default fixtures. Receipt amount, defaults and supplier identity are not derived from committed edits. | Back goes to Suppliers. Completed merge remains offered; corrected receipt total still shows £120. Code + Probe: **C17-004–007**, 01-003. |
| [`supplier_bill`][w-bill] | No fields. `section_2036` opens original £100 allocation; `button_2037` opens payment choices; `button_2038/3926` open source. | Authored unpaid/paid stacks read `supplier_224_paid`. Unlink changes `table_2030` only; other status/amount projections disagree. | Back goes to Receipts. Paid stack removes the payment-detail doorway; unlink then allocate incorrectly completes the bill. Code + Probe: **C17-001,002,008**, 03-006/008. |
| [`supplier_bill_paid`][w-paid] | No fields. `button_3932` opens source; Back returns to `supplier_bill`. | Fixed £100 + £140 table and Paid outcome. Default normal reopening of bill retains Paid, but amount/date edits never reach this table. | No current-allocation projection or payment-row correction actions. Readiness stays separate from cash status. Code + Probe: **C17-001,002,008**. |
| [`supplier_bill_source`][w-source] | No editable fields. `table_2042`, `image_2043`, `button_2044` and Back retain SP-224 identity and return to bill. | Source £200 net + £40 tax = £240 gross stays intact when allocation is removed. No payment action creates a second source document. | This page renders an inline authored image; it has no download/viewer action. The shared viewer's general download path is not a supplier-source UI execution claim. Code + Probe: supported source retention; L17-001 remains source-visible. |
| [`supplier_cafe`][w-cafe] | No fields. `section_2888` opens HC-018 through `receipt_ready`; Back returns to authored page 2. | Default HC-018 is £24.60 with Company-card context. OfficeLab deletion wrongly removes its row and redirects its detail to deleted OL-1082. | Normal Back retains the page-2 route, but unrelated deletion retires its document. Code + Probe: **C17-003**, regression in 01-001. |
| [`supplier_defaults`][w-defaults] | `select_1122/1123/1124` store category/currency/tax treatment. Save `button_1126` only navigates; `button_1127` opens Intake; tabs work. | Same-form values survive reopening as unsaved fields. No defaults record, supplier summary or receipt suggestion consumes them. | Back/Receipts tab do not discard; Save makes no checkpoint. Existing reviewed documents remain unchanged, which is correct, but there is no new-receipt effect. Code + Probe: **C17-007**. |
| [`supplier_eurotrain`][w-euro] | No fields. `section_3224` always opens `receipt_fx`; `button_3225` and Back return to Suppliers. | EUR amount is preserved for the default fixture. After `euro_ready=true`, supplier row still says needs review and reopens review. | Completed decision is lost at the supplier doorway, though Receipts has a Ready branch. Code + Probe: **C17-005**. |
| [`supplier_merge`][w-merge] | One-option `select_1130` stores only a field. `table_3262` lists both documents; `button_1132` opens confirmation; `button_1133` cancels. | Review names OL-1082 and CN-1082 and preserves amount/credit direction. No ownership or merge draft exists. | Back/Cancel go to OfficeLab. Single supported source needs no free-form engine, but completion must differ from cancelling. Code + Probe: **C17-006**. |
| [`supplier_merge_confirm`][w-merge-confirm] | `button_1136` navigates to OfficeLab; Keep separate `button_1137` goes to Suppliers; Back goes to merge review. | Confirm leaves the entire session unchanged. The same unfinished merge remains offered on ordinary reopening. | No retained decision, source-to-destination association or completed recovery. Code + Probe: **C17-006**. |
| [`supplier_new`][w-new] | All four fields `input_1106–1109` store name/tax number/billing email/address. Save `button_1110` and Cancel `button_1111` only navigate. | All create/edit/add entry points share an OfficeLab-prefilled form with no create/edit identity. Save always opens static OfficeLab. | Cancel and Back preserve unsaved values; blank/malformed inputs are not validated. Picker and empty-state origin are lost. Code + Probe: **C17-004**. |
| [`supplier_pay`][w-pay] | No fields. `section_2058` chooses authored SP224B; `button_2059` opens new-payment form; Back returns to bill. | Candidate says existing, Main account, unallocated −£140. It is not present in initial cash-list records. | Returning after a completed allocation still offers the same candidate if this route is revisited. Default repeated commit overwrites one movement ID rather than duplicating rows. Code + Probe: **C17-002,008**. |
| [`supplier_pay_confirm`][w-pay-confirm] | `button_2066` sets paid and navigates; `button_2067`/Back return to picker. | Reducer also writes fixed `power-sp224b`, exactly as the new-payment branch. Paid status is not derived from remaining allocations. | Unlink original £100 then confirm £140 incorrectly yields £240 paid/£0 due. Code + Probe: **C17-002,008**. |
| [`supplier_pay_new`][w-pay-new] | `input_2060` amount, `input_2061` date, `select_2062` account enter fields. Review `button_2064` only navigates. Account has one valid authored option. | Amount and date are not read by review or reducer. Review always promises £140 on 4-Nov; no validation consumes free input. | Back returns to existing-payment picker; returning retains even invalid drafts. Code + Probe: **C17-001**. |
| [`supplier_pay_new_confirm`][w-pay-new-confirm] | `button_3265` sets paid and writes fixed movement; `button_3266` returns to existing option; Back returns to form. | Default cash row now exists once in Transactions/Main account. £50/6-Nov edits still commit −£140/4-Nov. | Review/confirm remains actionable on revisit; repeated default writes are row-idempotent, but not protected by a completed allocation decision. Code + Probe: **C17-001,002,008**, 03-008 partial fix. |
| [`supplier_payment`][w-payment] | No fields. `section_2051` and `button_3941` open bill. Added `FinanceRecordActions` gives confirmed unlink/relink of original £100 only. | Unlink flag changes but detail still says Allocated to SP-224/£140 due. Genuine bank-entry/source bytes are not deleted. | Cancel in ConfirmDialog performs no command; confirm/relink toggles flags. Paid bill no longer offers this detail and new £140 has no correction equivalent. Code + Probe: **C17-002**, 03-006 partial fix. |
| [`supplier_picker`][w-picker] | `input_1113` stores a query without filtering. `section_1119` only returns to review; `button_1120` opens supplier form. | Selecting OfficeLab leaves an edited receipt supplier unchanged. No selection result or picker origin is retained. | Back returns to receipt review; add/save detours to static supplier detail. No-match query still offers OfficeLab. Code + Probe: **C17-004,009**. |
| [`supplier_power`][w-power] | No fields. `section_2353` opens bill; `button_2354` opens payables; paid `button_3937` opens bill. | Default paid flag switches to £0 due and retains £100/£140 text. Unlink restores a hardcoded £140 due even when actual due is £240 or £100. | Back returns to Suppliers. Readback works only for the default complete allocation combination. Code + Probe: **C17-002**. |
| [`suppliers`][w-suppliers] | `input_1073` is consumed as `finance_search_suppliers`; header New opens supplier form; four record routes include page-2 Cafe. | Local search, deduplication and pagination operate on four projected records; default Power Paid switches correctly. Office totals and supplier creation remain static. | Search clears through injected `finance-clear-search`; normal detail return keeps query. New/Edit cancellation is broken separately. Code + Probe: **C17-002,004,005,009**; 04-004 mostly fixed here. |
| [`suppliers_empty`][w-empty] | No fields. `button_2269` opens supplier form; Back returns to empty overview. | Save from this doorway opens OfficeLab but never changes the empty data or menu scenario. | Reopening remains No suppliers. No usable first-supplier completion. Code + Probe: **C17-004**. |
| [`suppliers_no_matches`][w-no-matches] | `input_2288` stores an unrelated field. `button_2290` clears old field namespaces, then navigates. | List adapter counts four baseline suppliers but has no row container to replace. It renders zero rows despite total 4. Main search state is not cleared. | Clear filters can return to the same zero matches; Back preserves the query. This accepted named route is distinct from the working injected clear action. Code + Probe: **C17-009**, 04-004/006. |
| [`suppliers_page_2`][w-page2] | No fields. Cafe row and authored `button_2292` Previous work; shared footer changes page/limit in route. | Probe confirms first page 3, second page 1, total 4 and Cafe reachable. `FinancePage` parses page/limit and adapter clamps out-of-range page. | Cafe's authored Back returns to page 2; chosen page size is not passed by that authored route. Search changes from a paged main route reset to page 1 by code. Code + Probe: supported bounded paging; Cafe deletion is **C17-003**. |

## Ranked findings

### C17-001 — P1 — payment review and commit ignore entered amount and date

**Target:** [MockFields:13–34][fields], [finance-search:18–23][search-write],
[business-record:26–31][business-pay]. Authored `supplier_pay_new`
`input_2060`, `input_2061`, `select_2062`, `button_2064`; confirmation
`paragraph_3264`, `button_3265` ([form][w-pay-new], [review][w-pay-new-confirm]).

**Expected → actual:** £50 paid on 6 November should review/record £50 on that
date and leave £90 due, or give an explicit supported local refusal. It instead
reviews and commits −£140 dated 4 November and marks SP-224 paid. The reducer
never reads either input. Executed cases `payment-input-*` also accepted `0`,
`-1`, `140.001`, `abc` and `999999.00` and produced the same £140 movement.
The one available Main-account choice is internally consistent; it does not
excuse the two ignored free fields. See [ez's actual typed request][ez-model]
for the benchmark's amount/account/time consumption boundary.

**Smallest frontend fix:** validate GBP minor units, positive amount, date and
supported allocation rules locally; carry one reviewed payment draft into
confirmation and movement/obligation projections. Keep cash receipt versus
allocation versus excess distinct. Use the existing field callback for human
and WebMCP parity. No payment-provider or server engine is needed.

**Impact/classification:** concrete frontend defect; affects bill, payables,
supplier summaries and cash detail in this team session. It extends 03-008's
payment result rather than reopening its already repaired missing-row symptom.
No actual money was moved. Backend settlement remains deferred.

### C17-002 — P1 — unlink recovery produces contradictory balances and false Paid

**Target:** [FinanceRecordActions:18–44][record-actions],
[business-record:55–59 and 108–111][business-recovery]. Authored `supplier_payment`
`section_2051`, `supplier_bill` `table_2030`, `stack_3921/3927`, `table_3925`,
`section_2036`, `supplier_bill_paid` `table_3931`, `payables` `text_2336`,
`supplier_power` `text_2351`, `suppliers` `text_2344`.

**Executed failure:** unlink the original £100 through the added command. The
bill table changes to paid £0/due £240; payment detail still says Allocated,
and supplier list, Power and payables still say £140 due. Then choose the
existing £140 candidate and confirm. The original remains unlinked, but
`supplier_224_paid=true`; bill switches to £240 paid/£0 due and lists the removed
£100 allocation as paid. Only £140 is allocated, so £100 remains due. These are
`unlink-stale-supplier-projections` and `allocate-after-unlink-overstates-paid`.

**Recovery doorway:** after ordinary full payment the bill has only Receipts
and Source navigation; both payment rows are plain table cells. Original
`supplier_payment` is no longer reachable from the bill. Ledger SP224A opens
`power_payment`, while `FinanceRecordActions` only attaches correction to
`supplier_payment`. The new £140 generic transaction has no allocation action.
The added confirm's Cancel correctly does not dispatch; that is insufficient
when ordinary paid-state correction cannot be reached.

**Smallest fix:** keep two identified allocations and derive paid/due/status and
every supplier/payment summary from them. Keep both payment detail doorways
after completion, with the same confirmed unlink/relink and source/cash retention.
Refuse or correctly handle allocations beyond remaining due. Resolve completed
routes to the current state, including direct named paid routes after a correction.

**Impact/classification:** existing **03-006 remains partially broken**, rather
than a second independent missing-reversal defect. This is local association
correction; [ez deletion recovery][ez-recovery] is a comparison, not permission
to delete real bank cash or implement a bank reversal. Source is retained by code.

### C17-003 — P1 — deleting OfficeLab retires Harbour Cafe's unrelated document

**Target:** [receipt-record:11–13, 33–34, 62–80][receipt-retirement]. Authored
`supplier_cafe` `section_2888` opens `receipt_ready`, which is Harbour Cafe
HC-018, not OL-1082 ([Cafe doorway][w-cafe]). The same authored receipt is used
by Receipts' Harbour row. `officeRoutes` nevertheless includes `receipt_ready`.

**Executed failure:** command `receipt_delete:button_393` deletes OfficeLab.
Then the Cafe supplier has no record row and `resolveFinanceDestination('receipt_ready')`
returns `receipt_deleted` for OfficeLab. This is probe
`office-deletion-retires-harbour`. It removes another supplier's useful evidence
from ordinary navigation. No physical source bytes were deleted by this probe.

**Smallest fix:** bind retirement to explicit receipt identity, remove Harbour's
route from OfficeLab's route set and test both supplier document doors before
and after deletion. Audit the same set's scan/deletion routing without renaming
or copying Harbour into the OfficeLab record.

**Impact/classification:** a new cross-record regression introduced while fixing
**01-001**; report it against that fix. It affects Cafe and shared receipt-list
links in the same team, not UOA membership. Upstream [supplier documents are
scoped to one supplier][rio-docs-api]; deleting one document cannot retire another
supplier's evidence. Backend deletion is outside scope.

### C17-004 — P1 — supplier creation and editing never create or update a supplier

**Target:** [authored four-field form/actions][w-new], [fields][fields],
[transition][transition], [record shape][records], [form effects][form-state],
[business reducer][business-pay]. Entry points: `suppliers:button_7124`,
`suppliers_empty:button_2269`, `supplier:button_1103`, `supplier_picker:button_1120`.

**Executed failure:** enter Paper House / GB123456789 / accounts@paper.example /
York and Save `button_1110`. Destination is `supplier`; records are unchanged,
detail still OfficeLab, and no Paper House row exists. All four inputs are
ignored beyond their isolated field scope. Tax number, email and address have
no supplier-record readback either. Empty-state creation leaves its owning
empty route unchanged. No mode or selected supplier distinguishes New from Edit.

Cancel `button_1111` also only navigates: reopening reuses all unsaved values.
The Add-from-picker save goes to OfficeLab detail instead of returning a new
selected supplier to the edited receipt. There is no local required-name or
email validation; empty or malformed values take the same success route.

**Smallest fix:** retain a team-local supplier record/draft and explicit create
or edit identity; seed New appropriately, commit all supported fields, project
list/detail/picker and empty completion, and restore the committed draft on
Cancel. Carry the actual picker origin. Existing Clients and UOA remain unchanged.

**Comparison/classification:** authored frontend capability; RIO's [saved
settings with cache update/rollback][rio-save] supports the coherence principle,
but its supplier list is document-derived, so this is not a claim that RIO has
Nessie's manual create/merge workflow. New gap, not a layout L17-002 duplicate.

### C17-005 — P2 — supplier document readback ignores current receipt state

**Target:** [receipt-record:74–109][receipt-project] only projects corrected
OfficeLab values into Receipts; [business projection:72–123][business-project]
does not project supplier document rows/totals or Eurotrain lifecycle.
Authored `supplier:section_1095/text_1093`, `suppliers:section_1079/text_1077`,
`supplier_eurotrain:section_3224/text_3220` ([OfficeLab][w-supplier],
[suppliers][w-suppliers], [Eurotrain][w-euro]).

**Executed failures:** save OL-1082 total £150. Receipt record stores `150.00`,
but supplier detail stays £120 and supplier net-after-credit stays £108 instead
of £138. Separately mark ET-432 Ready; `euro_ready=true` but Eurotrain still
says needs review and opens `receipt_fx`, not the reviewed record. No conversion
or financial backend is required to project these saved facts.

**Smallest fix:** derive supplier-owned rows, same-currency document totals and
destinations from the existing local receipt records/lifecycle. Preserve credit
direction, duplicate exclusions and original currency; changing a supplier
association must move its document membership rather than merely rename text.
Do not silently rewrite source documents or count document totals as cash.

**Impact/classification:** OfficeLab is an extension of **01-003**, not a second
count of its receipt-editor defect. Eurotrain is an additional completed-decision
doorway failure in this supplier ownership. RIO [queries current owned
documents][rio-docs] and [refreshes both list/detail][rio-save]. Other receipt
editors and reporting calculations were not independently replayed here.

### C17-006 — P2 — confirming merge is indistinguishable from leaving it unfinished

**Target:** authored [merge review][w-merge] (`select_1130`, `button_1132/1133`,
`table_3262`) and [confirmation][w-merge-confirm] (`button_1136/1137`, `table_3263`);
[transition/reducers][transition] contain no supplier-merge write.

**Executed failure:** confirm the single supported Office Lab Ltd. → OfficeLab
merge. The entire session before/after is identical; ordinary OfficeLab still
offers the unfinished merge. Both documents were already shown under OfficeLab
before confirmation. There is no ownership change or retained completed decision
to distinguish Merge from Keep separate. The confirmation does correctly show
both affected records and preserve £120 purchase/£12 credit figures.

**Smallest fix:** represent the finite source/destination ownership and retained
merge decision locally; confirm it atomically, keep extracted supplier text and
source history, and make subsequent entry show the completed outcome. Cancel
and Keep separate must retain their distinct result. No amounts or bank cash change.

**Classification:** authored frontend operation with a missing result; neither
upstream is asserted to supply a supplier merge API. L17-002/003 describe its
presentation, not this absent mutation. No backend merge is requested.

### C17-007 — P2 — saved supplier defaults are only unsaved field retention

**Target:** [supplier_defaults:81–139][w-defaults], [field store][search-write],
[form effects][form-state], [initial records][records]. `select_1122` category,
`select_1123` currency, `select_1124` tax all lack a committed consumer.

**Executed failure:** choose Travel / EUR / Exempt and Save `button_1126`.
Supplier summary remains Office supplies / GBP; records and saved checkpoint
remain unchanged. Reopening defaults displays the scoped edits regardless of
whether Save was pressed, so apparent persistence proves no saved decision.
No future receipt suggestion reads any of these keys.

**Smallest fix:** store all three defaults on the team-local supplier, use them
for new supported receipt drafts and supplier summary, and restore the last
commit on cancellation. Preserve the authored guarantee that existing reviewed
documents are not rewritten. Keep Intake as the existing intake doorway.

**Comparison/classification:** RIO [consumes changed VAT/currency settings in its
save payload and readback][rio-save]; its automatic reprocessing is excluded.
Nessie's finite tax choices still need a local effect. No extra tax-policy,
provider or settings engine is required. New functional gap; not L17-006 styling.

### C17-008 — P2 — existing and new payments lose cash/allocation identity

**Target:** [business-record:26–31][business-pay] treats both `button_2066` and
`button_3265` as the same paid-state action; [ledger-record:65–68, 111–140][ledger]
adds a generic cash row/detail without its bill association. Authored existing
candidate is `supplier_pay:section_2058/text_2053`; both [existing][w-pay-confirm]
and [new][w-pay-new-confirm] confirmations lead to the same fixed movement.

**Executed/static evidence:** before allocation SP224B is advertised as an
existing unallocated bank transaction but is absent from Transactions/Main
account. Both confirmations add the identical `power-sp224b` object. New cash
detail contains its reference and amount, but its only ordinary navigation is
Back to Transactions: no SP-224 bill link or retained allocation reference.
The paid bill's SP224B is a non-interactive table cell, not this same cash record.

The probe confirms one new default movement is readable in both cash lists.
Repeating the command leaves one object because the map overwrites its stable
key. **No duplicated cash row or real double posting was observed.** The defect
is that existing/new provenance and the reciprocal relationship are absent;
using one writer is not itself evidence of an observed second movement.

**Smallest fix:** model the existing candidate as the same identified cash
entry before allocation; link only its allocation. Create a distinct entry
only for the new branch, and retain bill ↔ allocation ↔ cash navigation for
both, with idempotent completion and the correction path in C17-002.

**Impact/classification:** **03-008 is partly fixed** (missing cash row), still
incomplete (promised reciprocal link and existing-entry reuse). The approved
[journey distinction][journey] and [ez transaction identity model][ez-model]
support this boundary. No real bank reconciliation or backend writer is proposed.

### C17-009 — P2 — picker search/selection and legacy no-match recovery stop at fields

**Target:** [finance-search:16–23, 27–69][search],
[finance-collections:28–40][collections], [mock-form-state:17, 25–32][form-state].
Authored `customer_picker:input_945/section_951`,
`supplier_picker:input_1113/section_1119`,
`suppliers_no_matches:input_2288/button_2290` ([customer][w-customer],
[supplier picker][w-picker], [no matches][w-no-matches]).

**Executed failures:** a `zz-no-match` picker query still offers Oak/OfficeLab.
Selecting OfficeLab after changing the receipt supplier to Other supplier
leaves Other supplier untouched. Customer selection likewise has only navigation,
although this finite fixture has just one customer. These controls never reach
the new main-list query logic or commit a selected identity.

The accepted `suppliers_no_matches` route reports pagination total 4 but renders
zero rows because its source has no record container for `replaceFinanceRecords`.
Its Search is disconnected. After main query `zz-no-match`, its Clear filters
removes old field namespaces but leaves `state.finance_search_suppliers`, so
the returned main list remains empty. The injected `finance-clear-search` on
the normal list correctly resets that state and is not the failing action.

**Smallest fix:** reuse a scoped local search/selection adapter for pickers and
their existing record owners; write the selected ID/value to the invoking draft.
Make no-match aliases resolve to the real list/search owner, and make their
recovery clear the active query. Preserve explicit team and caller context.

**Classification/dedup:** **04-004's main supplier search is fixed by code and
probe**; these are remaining picker/alias surfaces of the shared search and
readback problem. 04-006's former filter/search distinction does not excuse a
no-matches Clear action that cannot recover. Do not add a second Clients manager.
RIO [consumes search and resets paging][rio-list] rather than merely saving text.

### C17-010 — P2 — payables Due choices have no filtering semantics

**Target:** [payables:81–118][w-payables] `select_2332`; [field store][search-write]
only writes `payables:select_2332`. The [list adapter][search] has no payables
owner and [business projection][business-project] has no due-filter consumer.

**Executed failure:** select Overdue. SP-224, due 15 November 2026, still appears
in full on 7 November. No clock/date predicate consumes this select at all.
Due this week and All unpaid likewise share the same row set. This is a visible
discrete option, not an asynchronous or provider-dependent authored result.

**Smallest fix:** keep local due-date metadata and an explicit fixture/current
date basis, filter unpaid obligations by the selected option and show the
truthful empty/recovery state. Calculate remaining due from C17-002's shared
allocations. Returning from a bill should retain this deliberate filter.

**Impact/classification:** new frontend list-control gap. RIO's [list predicates
are actually consumed][rio-list-api] but it is not claimed to have this exact
payables selector. The exact capability is Nessie's authored Due filter; it
does not need a server clock, provider or payment API.

## Supported behavior and prior-finding disposition

| Capability / prior ID | Current target disposition and limit |
| --- | --- |
| Default SP-224 payment completion | **Verified by pinned code/probe:** both default confirmation branches retain `supplier_224_paid`, hide ordinary unpaid action/row, show paid Power/list/bill and keep Document Ready separate from payment. Recovery and edited values fail C17-001/002. |
| 03-008 new supplier cash row | **Fixed by code/probe for the missing-row symptom:** one −£140/4-Nov movement in Transactions and Main account, generic detail reads its date/account/amount. **Still incomplete:** C17-008 reciprocal link/provenance; C17-001 ignored edits. |
| 03-006 correction | **Partial only:** confirmed unlink/relink UI now exists on `supplier_payment`, and Cancel dispatches nothing. **Still broken:** C17-002 balances, status, paid-state doorway and second-payment correction. |
| SP-224 original/source | **Verified by pinned projection probe:** SP-224 and £200/£40/£240 remain after unlink; image remains; source/payment navigation retains the same bill. No authored download exists on this source page; no viewer/download execution claim. |
| 03-004 OfficeLab credit/refund | **Fixed by code in the inspected path:** `button_704` writes `supplier_refund_linked`; credit button becomes View linked refund; refund's repeated Link is hidden; shared paragraph names the existing +£12 and OL-1082. No new cash movement is added. Static inspection only; not a browser or refund-allocation execution claim. |
| 01-001 receipt retirement | **Partial/regressed:** OfficeLab retirement and evidence unlink were implemented, but the set captures Harbour's `receipt_ready`; C17-003. Do not mark the broad deletion fix complete from its existing unit alone. |
| 01-003 correction readback | **Partial:** review/editor/Receipts use the office record; supplier-owned amount, total and lifecycle readbacks still fail C17-005. |
| 04-004 main supplier search | **Fixed by code/probe for ordinary `suppliers`:** unmatched query returns no rows; state survives same-session navigation. Picker/legacy alias recovery remains C17-009. No general backend query claimed. |
| Supplier pagination / L17-005 | **Functionally verified by probe:** total 4, page 1 has 3, page 2 has Cafe; shared footer uses real counts. Authored Previous body button still exists; its placement is a prior layout matter. Browser rendering/page-size return state not approved here. |
| L17-001 source-image announcement | **Still broken by source inspection:** `MockNodes:135–136` uses raw `props.src`; `financeSourceImage` only cleans bytes for the download path. Supplier source has no such download action. This is not a new functional finding or a visual rerun. |
| L17-002 compact dialogs | **Still incomplete by source:** assigned forms use unconditional page composition; only added allocation/draft confirms use ConfirmDialog. No current visual approval or additional functional count. |
| L17-003/004/006/007 | **Fixed by code for the named shared-adapter substitutions:** desktop body on both widths, numeric/table handling, FinanceRecordRows/DataTable/RowList, shared FormField/controls and owner icons. Final rendered layout, focus and full phone usability remain **unverified** by this source-only assignment. These do not close the functional failures above. |
| Real selected-team retirement | **Static proof only:** generation reset clears local records, fields and checkpoint; no duplicate UOA store. No live SSO, cross-team authorization, role gate or native claim. |

Shared [AttachmentViewer local-blob handling][viewer], [viewer team retirement][viewer-reset]
and [LocalAttachmentPreview URL cleanup][local-preview] were inspected. The
supplier source renders its authored inline data image and never calls those
download/viewer actions; their general existence cannot prove supplier-source
download behavior. No local file or secret was opened or copied by this review.

## Reproduction and handoff

Run from this owned worktree, with Node available and the supplied target object
in the read-only coordinator repository:

```powershell
node --check admin/e2e/finance-mock/code-round-2/17/probe.mjs
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/17/probe.mjs
git diff --check
```

Inspect `probe-results.json` for each expected/observed record and
`page-controls.json` for the desktop/phone field and action inventory. The
canonical phone body is the desktop financial body with phone context
([finance-inventory:3–7][inventory]); all 16 authored phone field IDs were checked.
This establishes field/action trace coverage, not rendered control coverage.

Coordinator acceptance should exercise the actual Supplier entry, New/Edit,
Save/Cancel, Defaults, Merge/Keep separate, both payment branches, incorrect
allocation correction, source return, supplier receipt changes, search/empty
recovery and a real selected-team retirement at the final implementation SHA.
Recheck the appropriate changed desktop/phone states headlessly then. Existing
21 unit cases and the supplied 12-flow smoke do not cover these 25 unmet
expectations. This reviewer changed only this report and its owned probe; no
product implementation, shared doc, dependency, PR, merge or watch is included.

## Immutable source references

[rio-list]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SuppliersPage.tsx#L48-L103
[rio-query]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/hooks/useSuppliers.ts#L19-L39
[rio-docs]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/hooks/useSupplierDocuments.ts#L14-L19
[rio-cache]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L76-L99
[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L240-L325
[rio-defaults]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/SupplierDetailPage.tsx#L499-L639
[rio-list-api]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/suppliers.js#L186-L224
[rio-docs-api]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/suppliers.js#L290-L319
[rio-validation]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/suppliers.js#L359-L403
[rio-write]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/suppliers.js#L461-L500
[rio-customers]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L41-L94
[ez-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28
[ez-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L198
[ez-recovery]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1082-L1107
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L34-L54
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L35-L56
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[runtime-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L107-L116
[runtime-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L69-L99
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L35
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L35
[form-state]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[search-write]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L16-L23
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L6-L69
[collections]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-collections.ts#L28-L40
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L19-L24
[header]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L123-L139
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L21
[business-pay]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L12-L61
[business-recovery]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L55-L111
[business-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L72-L123
[record-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L18-L44
[receipt-retirement]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L11-L80
[receipt-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L74-L109
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L65-L140
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L72-L100
[viewer-reset]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L231-L250
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L7-L24
[w-customer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/customer_picker.yaml#L71-L122
[w-payables]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/payables.yaml#L71-L158
[w-supplier]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier.yaml#L71-L192
[w-bill]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_bill.yaml#L71-L214
[w-paid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_bill_paid.yaml#L71-L106
[w-source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_bill_source.yaml#L71-L112
[w-cafe]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_cafe.yaml#L71-L106
[w-defaults]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_defaults.yaml#L81-L139
[w-euro]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_eurotrain.yaml#L71-L120
[w-merge]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_merge.yaml#L71-L134
[w-merge-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_merge_confirm.yaml#L71-L122
[w-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_new.yaml#L71-L119
[w-pay]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_pay.yaml#L71-L120
[w-pay-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_pay_confirm.yaml#L71-L103
[w-pay-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_pay_new.yaml#L71-L104
[w-pay-new-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_pay_new_confirm.yaml#L71-L99
[w-payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_payment.yaml#L71-L142
[w-picker]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_picker.yaml#L71-L122
[w-power]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_power.yaml#L71-L151
[w-suppliers]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/suppliers.yaml#L71-L255
[w-empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/suppliers_empty.yaml#L71-L83
[w-no-matches]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/suppliers_no_matches.yaml#L71-L90
[w-page2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/suppliers_page_2.yaml#L71-L120
