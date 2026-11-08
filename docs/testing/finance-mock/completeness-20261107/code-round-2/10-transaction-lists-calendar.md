# Finance functional code review 10: transaction lists and calendar

Eleven finding groups remain at the requested target. The largest gaps are ignored filters, transaction edits and bulk changes; invalid or unsaved splits; and different answers for the same movement through ordinary list, calendar and tag routes. Several earlier defects have partial repairs, so this report distinguishes the working canonical path from its broken alternate paths.

## Revision and method

- Report worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-cc59f733`.
- Report branch: `t3/finance-functional-review-1`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- **Only product revision reviewed/executed:** `2b95de5b0118f879d9f94ef9ac20a95d52c14790`, on the coordinator's `fix/finance-completeness-20261107` branch. Every product read uses `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. The newer report-worktree base is not the product under review.
- Benchmarks: Receipts in Order (RIO) `8ab43b823902270d9e891396360b607b0309c3e1`, read from its supplied local repository; ezBookkeeping (ez) `ec335702d633074e8963a9a7e81123c910d73992`, read from the supplied bare cache. Neither upstream was executed, edited or switched.
- Read the target AGENTS, Finance guide, delivery ledger, all four original comparison reports, ownership-10 layout report, approved proposal/journey audit and relevant authored desktop/phone nodes. Read the internal [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md) through the prescribed GitHub API before report composition.
- Executed on **Maxis, Windows, Node 24.19.0**. The small probe loads the pinned TypeScript modules through a custom `financepin:` loader, transpiles them in memory with Node's built-in `stripTypeScriptTypes`, and reads the pinned JSON. It uses no workspace dependency directory, browser, API, database, provider or native app.
- Probe: `admin/e2e/finance-mock/code-round-2/10/probe.mjs`; inspection aid: `audit.cjs` in that same exclusive directory. Run `node admin/e2e/finance-mock/code-round-2/10/probe.mjs`. Exit **1** records reproduced defects; exit **0** would mean all expectations passed. A loader error is an unsuccessful probe, not a product finding.
- Final probe: **25 expectations, 7 passed, 18 failed**, grouped below into eleven findings. Results, 42-page action/field inventory, source revision and SHA-256 of each executed module: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\10-transaction-lists-calendar\probe-results.json`.
- An initial probe stopped on an incorrect supplier action ID before writing a result. Inspection established `button_3265`; the final completed run uses that actual ID. This harness correction is not a product failure.

**Evidence terms:** “probe” means execution of the pinned reducer/projection interface, including real authored node interactions, rather than React or browser operation. “Static” means inspected source. UI-only confirmation state is not executed: for the new unlink control the probe invokes exactly the command that its confirmed callback issues. No visual approval, live SSO/UOA, WebMCP operation, native install, upstream execution, actual file download or financial-service claim is made.

## Benchmark and authored mapping

| Supported job | Immutable implementation inspected | Approved Finance expectation and boundary |
| --- | --- | --- |
| Amount/currency/account/category/date/tag filtering | [ez mobile amount confirmation][E-amount] validates an inverted range and updates the list filter; [desktop account/tag/keyword handlers][E-filters] update filter state; [monthly loading][E-query] consumes those values. | [Journey audit lines 20–22][A-audit] explicitly maps amount/currency filters and affected-row inspection. Local predicates over the finite Finance dataset suffice; no upstream API or extra predicate catalogue is required. |
| Shared list, paging and calendar/day readback | [ez list/day derivation][E-calendar] slices the same transaction data for paging and selects by transaction date for calendar. | Finance authors Main-account GBP calendar scope, 30 date actions, day/tag entry variants and origin-specific Back. Additions/deletions must affect the same local movements. Do not include the separate EUR account in the Main-account calendar. |
| Save and remove a transaction | [ez save][E-save] updates the modified list record or invalidates creation, then invalidates dependent views; [ez delete][E-delete] removes the same transaction. | Finance's browser-local version must consume supported fields and update its own readback. This comparison does not request upstream networking, persistence, locking or money posting. |
| Retained receipt evidence and readiness | [RIO save/Ready][R-save] patches/invalidate detail and list separately from Ready; [RIO original selection/download][R-original] identifies the document and page. | Receipt status, cash movement, evidence association and reconciliation remain distinct. Harbour HC-018 and OfficeLab OL-1082 are different documents. Preserve originals after unlinking the association. |
| Category splits | [Approved proposal integrity/edge cases][A-proposal]; [OfficeLab authored split][a-office_split] | Explicit Nessie addition; ez is **not** asserted to offer this exact split editor. Validate and save the offered local allocation, then inspect it on the correct transaction. |
| Bulk conflict, invoice allocations, supplier refunds and retained cash | [Journey audit lines 44–54, 64–73][A-audit]; authored bulk/payment/refund nodes in the matrix | Nessie-authored extensions. Neither upstream is claimed to implement this allocation/conflict UI. A fixed partial failure is acceptable when the chosen change and successful row actually persist. An allocation never creates a second cash movement. |
| Dated EUR conversion | [ez rate save][E-rate]; Finance `eur_cloud_transaction` and [report reducer][T-report] | Save and reuse the applicable EUR→GBP rate locally; keep the original EUR amount and rate provenance. No feed/provider or tax filing is needed. |

Upstream sign-in, subscriptions, CRM/settings, parser engines, arbitrary server datasets, payroll, tax filing, budgets, provider export and real money operations are not applicable to this frontend review. The older documents' allowance for fixed outcomes does not excuse editable criteria or confirmed decisions that contradict their own readback under the current brief.

## Shared code trace and invariants

All 42 pages were inspected individually. The canonical body is desktop financial nodes at both widths: [financeInventory][T-inventory] retains mobile context only. A structural comparison found **no mobile-only field IDs** among these 42 source bodies. This does not prove responsive rendering or mobile interaction.

Fields enter `MockFields` → `runtime.field` → `setFinanceSearch`. Nine filter criteria plus two checkboxes, bulk choices and split controls all accept input. Only canonical search ID `input_559` updates shared search state; other fields are stored under `screen:id`. Checkbox callbacks also call `runtime.act` with their empty authored actions. [Field adapter][T-fields], [runtime][T-runtime], [search][T-search].

Buttons and record rows use the actual `runtime.act` callback; tabs use `runtime.navigate`. [Row disclosure][T-rows] preserves the node's interactions. [applyFinanceCommand][T-transition] applies authored state actions, form effects and all four reducers, then resolves the destination. `FinancePage` also resolves direct/reopened destinations. There is no hidden second save layer after these reducers. [Route admission][T-page].

For every matrix row, selected-team reset has the same **static** result: [mock-store lines 16–22][T-store] replaces fields, saved fields, records and authored state when the admitted content generation changes. This intentionally loses local edits at a real team change, reload/sign-out context retirement; it does not persist Finance or UOA identities. No cross-team leak was reproduced. In-team cross-record mistakes are identified separately below. No backend authorization conclusion follows from this source inspection.

Header Back is the authored target, not an inferred history pop. Original ordinary links and Help are still routed through the shared framework. The presentation removes template help controls and reviewer-state strips; it does not add an assistant or privileged tool. The probe does not claim runtime permission, actor or native bridge verification.

## Ranked findings

P1 denotes a contradictory saved financial decision, wrong record identity, or ordinary route that still exposes removed data. P2 denotes a narrower recovery/provenance/metadata gap. These are frontend severities, not production money-loss claims.

Fix order below is ranked by impact; the detailed sections retain stable IDs for deduplication.

| Rank | Finding | Severity | Decision affected |
| --- | --- | --- | --- |
| 1 | C10-011 | P1 | Deleting OfficeLab also retires Harbour's receipt doorway |
| 2 | C10-010 | P1 | Saved/new transaction values never reach the transaction |
| 3 | C10-004 | P1 | Invalid splits, unsaved readback and wrong-record split ownership |
| 4 | C10-005 | P1 | Removed rows remain reachable; imported movements disappear from day views |
| 5 | C10-007 | P1 | Alternate payment routes contradict completed allocation/payable decisions |
| 6 | C10-001 | P1 | Even the default advanced filter shows the unfiltered collection |
| 7 | C10-003 | P1 | Bulk review ignores choices and reports an update it never applies |
| 8 | C10-008 | P2 | Imported transaction shows OfficeLab's unrelated history/batch |
| 9 | C10-002 | P2 | Authored no-match input/Clear do not use the active search state |
| 10 | C10-006 | P2 | Accepting latest Eurotrain tags records no decision |
| 11 | C10-009 | P2 | Source transaction still says missing rate after the rate is saved |

### C10-001 — P1: Apply filters renders the unfiltered collection, even for the authored default

**Pages/nodes:** `transaction_filters`: Account `select_591`, Type `select_592`, Category `select_593`, Tags `input_594`, From/To `input_595/596`, Missing receipt `checkbox_598`, Not reconciled `checkbox_599`, minimum/maximum `input_3312/3313`, currency `select_3314`, Apply `button_600`; result `transactions_filtered/paragraph_3315`, original `section_3321`.

**Code:** [finance-search.ts lines 18–22, 27–52][T-search] stores these criteria as fields but reads only `finance_search_transactions`. It combines `transactions` and `transactions_page_2` and replaces the filtered page's authored row with that combined dataset. [finance-collections.ts lines 28–40][T-collections] performs the replacement. No reducer consumes the filter fields. [Authored fields/actions][a-transaction_filters] put all eleven controls before the static result contract.

**Probe:** `C10-001-default-filter` → `/transactions_filtered`, title “£120.00 GBP,” summary “EUR amounts are excluded,” but total **10**, eight first-page rows including −€29 Euro cloud, −£800 rent and +£450 invoice payment. The intended default result is one OfficeLab −£120 row. `C10-001-custom-filter`: choose Euro account/EUR/min=max 29; all ten remain, while the GBP £120 summary remains. An inverted range, invalid amount or date order has no gate either; this is static proof from the same unconsumed fields.

**Smallest frontend fix:** retain a typed local filter snapshot, validate dates/finite currency-precision amounts and range order, apply all offered predicates to the same movement collection before paging, and derive the summary from it. Apply must reset page; Change must restore the applied fields; Clear must clear filter and search state coherently. This is deterministic record filtering, not natural-language intent detection. **Impact:** list, count, pagination, filtered detail origin and any downstream selection currently disagree. Team reset is shared and does not repair in-team filtering. **Mapping:** related `04-004` and `L10-001/002`; this is a new functional regression beyond the old layout issue. Benchmark: [E-amount][E-amount], [E-query][E-query].

### C10-002 — P2: The authored no-match input and Clear recovery use a different search store

**Pages/nodes:** `transactions/input_559`; `transactions_no_matches/input_2272`, Clear `button_2274`; `transactions_filtered/button_3323`.

**Code:** [finance-search.ts lines 16–22][T-search] recognizes only `input_559` for Transactions. `input_2272` is ordinary field storage, and `presentFinanceList` only rewrites inputs whose type is `search`; that authored field is `text`. [mock-form-state.ts lines 12–14, 25–32][T-form] clears fields, not `state.finance_search_transactions`. An empty page with no record insertion anchor also cannot show the computed matching rows: [replaceFinanceRecords][T-collections].

**Probe:** unknown canonical query produces **0**, correctly. Invoke authored Clear `button_2274`: query remains `missing-nothing`, destination Transactions still has **0**. Type OfficeLab into `input_2272` in a fresh session: the field is retained, computed pagination total is **10**, rendered rows are **0**, and the screen still says no records. The generated `finance-clear-search` on the ordinary search path does clear the state by explicit action; it is not the broken authored control.

**Smallest fix:** give every Transactions search/recovery control the same state identity and projection, derive no-match status from results, and clear the actual state in every Clear action. Preserve filters unless the action explicitly clears them. **Impact:** false empty/recovery states within the team; no real records are deleted. **Mapping:** remaining part of `04-004`, whose canonical input is now fixed by code/probe. Benchmark: [E-filters][E-filters].

### C10-003 — P1: Bulk review ignores Change/New category and Apply never updates Studio Power

**Pages/nodes:** `transaction_bulk/select_1936` offers Category, Tags and Move to another GBP account; `select_1937` offers Office supplies/Other expenses; review `button_1939`; confirmation `paragraph_1942`, `table_3260`, Apply `button_1943`, Cancel `button_1944`; done `paragraph_3261`, `alert_1946`, recovery `button_1947`.

**Code:** [ledger reducer lines 21–51][T-ledger] contains no bulk action/selection/update; [form effects][T-form] contain no bulk checkpoint; [transition lines 12–29][T-transition] therefore only navigates. The authored “selected” records are fixed table rows without selection controls. [Authored bulk editor][a-transaction_bulk], [confirmation][a-transaction_bulk_confirm], [result][a-transaction_bulk_done].

**Probe:** choose Other expenses; confirmation still says Office supplies. Apply reports “Updated: Studio Power SP224A” and “one category was updated,” but `records` is unchanged and reopening Power still shows Utilities. Tags/Move do not reveal a tag/account editor or alter the category-only review, static. Cancel/Clear selection only navigate; reopening retains the fields and the same purported two selected rows. Repeated Apply always reopens the same finished result; there is no saved completion/revision decision.

**Smallest fix:** keep a local selected-record set and pending change, supply the appropriate category/tag/same-currency account value control, derive review from that draft, commit the successful Power row and retain the unchanged OfficeLab conflict. Clear/Cancel must retire the pending selection; retry must target only unchanged rows. If only Category is supported, remove unsupported modes rather than accepting them. **Impact:** all Power list/detail/tag/calendar categories, completion state and conflict recovery. No amounts or cash entries need change. **Mapping:** no prior numbered functional finding; overlaps `L10-003/005/006` only in its surfaces. The [authored journey][A-audit] is the direct authority; no unsupported ez bulk claim is made.

### C10-004 — P1: Split totals are unchecked, unsaved edits replace saved readback, and Harbour saves OfficeLab's flag

**Pages/nodes:** assigned `office_split/input_654`, `select_655`, `input_657`, `select_658`, total `paragraph_661`, Save `button_662`, Attach `button_663`, Back `button_8598`; reachable Harbour `transaction_split` reuses those financial IDs. Readback: `transaction`, `harbour_transaction`, `tag_november_harbour_transaction`.

**Code:** [ledger-record.ts line 30][T-ledger] sets `office_split_saved` for **any** `button_662`, regardless of record/screen. [Lines 129–134][T-split] append a paragraph only to `transaction`, reading live `office_split` fields rather than a committed allocation. [Form effects][T-form] have no split save/cancel checkpoint. The [authored editor][a-office_split] has two free amount fields and a fixed “Remaining £0.00.”

**Probe:** £200+£200 saves for the £120 purchase, displays “Remaining £0.00” and then “Saved category allocation: £200.00; £200.00.” Save defaults, reopen, change first line to £999 and use Back: ordinary transaction detail now calls £999+£20 saved without another Save. Save the Harbour £20/£4.60 editor: Harbour has no saved breakdown, while OfficeLab gains the default £100/£20 allocation despite no OfficeLab save. Invalid text/negative/extra decimal inputs have no validation branch, static.

**Smallest fix:** commit allocations under the movement ID; validate finite nonnegative GBP minor units and exact equality to its total; derive allocated/remaining from the draft; keep draft and saved state separate. Read back the committed lines on every origin variant and preserve drafts through evidence navigation without committing them. **Impact:** both purchases and report/category readback; saved allocation must not depend on another record's editor. Shared team reset still works. **Mapping:** `02-006` default OfficeLab breakdown is **fixed by code/probe**, but correctness and Harbour remain broken; not a second count of that old absent-detail symptom. Related `L10-005`. Split requirement is [authored][A-proposal], not an asserted ez feature.

### C10-005 — P1: Day/tag routes retain deleted entries and omit newly imported movements

**Pages/nodes:** `transactions_calendar_day/section_3692`; `transactions_day/section_3330`; `transactions_tag/section_3834`; `transactions_tag_november/section_3878`; aliases `calendar_transaction`, `filtered_transaction`, `tag_studio_transaction`, `tag_november_transaction`.

**Code:** [ledger-record.ts lines 54–62][T-destination] blocks deleted OfficeLab only for `transaction`/`transaction_edit`; [lines 71–83, 126–128][T-ledger] remove/add rows only for `transactions` and `account`. The aliases bypass that identity map; tag/day bodies remain authored rows. [Calendar day authored state groups][a-transactions_calendar_day] select static sections, not current movements.

**Probe:** delete OfficeLab. Canonical list removes it and canonical detail resolves to Transactions, correctly. Calendar day 2 and Studio/November tags still show OL-1082 and open their full detail aliases. `transactions_day` still displays its stale row although its canonical target now redirects. Import the six corrected GBP entries: canonical total becomes **16**, correctly; select day 3 and the day list still has only refund/Power, omitting Studio Cleaners, Window Care and Unknown payee. The same static day-4 group says empty after a new 4 November supplier payment, static. EUR cloud is correctly excluded from the Main-account scope and is not part of this finding.

**Smallest fix:** identify the movement independently of its origin route, use shared scoped queries for list/day/tag records, and apply deletion/destination guards to every alias. Keep origin as navigation metadata, not a second data owner. **Impact:** stale removed data and incomplete date/tag results; evidence must remain separately available after transaction removal. **Mapping:** remaining alternate-route portion of `02-002/003`; canonical portions pass. Related `L10-004/007`. Benchmark: [E-calendar][E-calendar], [E-delete][E-delete].

### C10-006 — P2: Accepting latest Eurotrain tags records no decision

**Pages/nodes:** `eurotrain_conflict/table_3490`, Keep `button_3491`, Use latest `button_3492`; `eurotrain_latest/paragraph_3494`, Continue `button_3495`.

**Code:** latest/keep are navigation-only authored actions; [receipt reducer lines 38–43][T-receipt] handles the different OfficeLab conflict buttons `438/439`, not Eurotrain `3491/3492`. No Finance record stores Eurotrain tags. [Latest authored outcome][a-eurotrain_latest] promises “Travel, Client visit” retained, then returns to `receipt_fx`.

**Probe:** Use latest → Continue produces `receipt_fx`, fields unchanged, no Client visit tag or retained latest-revision state. Reopening conflict offers the same unresolved decision; Mark ready retains only `euro_ready`, while Ready readback has no accepted tags, static. Keep is indistinguishable in state from accepting latest. EUR 49 remains EUR; no false GBP substitution was found.

**Smallest fix:** retain a record-scoped accepted tag/revision decision, bind review/Ready/history to it, and retire the resolved conflict through ordinary reopening. No general conflict server is needed. **Impact:** Eurotrain provenance and tag lookup; no evidence/cash mutation. **Mapping:** same defect class as `01-005`, but its newly fixed OfficeLab branch does not fix Eurotrain. Layout `L10-003/005/009` is not functional evidence. Benchmark continuity: [R-save][R-save]; exact tag conflict is [authored][A-audit].

### C10-007 — P1: Alternate payment routes show obsolete allocation and payable decisions

**Pages/nodes:** `calendar_invoice_payment/text_1006/1007/1009`, `paragraph_1012`, linked invoice `section_1011`; `calendar_power_payment` and `tag_studio_power_payment/paragraph_2560`; `calendar_refund/button_704` versus `refund/button_704`.

**Code:** [business-record.ts lines 96–106][T-business] projects removed invoice allocation only when `id === 'invoice_payment'`; [FinanceRecordActions lines 18, 33–44][T-actions] exposes correction only on canonical payment IDs. The calendar invoice page uses the same financial node IDs but is excluded. Canonical `power_payment` has authored `supplier_224_paid` visibility variants; calendar/tag copies have unconditional old `paragraph_2560`. Refund completion hides `704` only for `id === 'refund'`, [business-record.ts lines 91–117][T-business].

**Probe:** confirm canonical unlink: ordinary payment is Unallocated and invoice now £1,200 remaining; Calendar → day 1 → same £450 payment still says Partially paid / £750 remaining / linked. Pay the additional £140: ordinary Power says £240 paid/£0 due, while calendar and Studio tag detail still say £140 payable. Static: linking the existing +£12 refund sets one boolean and canonical refund hides Link; calendar refund still offers Link on reopening. Repeating that action sets the same flag; the code does **not** create a second cash entry.

**Smallest fix:** share payment/allocation projections and correction controls across origin variants, and parameterize Back. Derive supplier obligation balance from the same local state; show completed refund linkage consistently. **Impact:** invoice/payment/credit-note/supplier balance trust. Retain the original £450/£100/+£12 cash identities and source evidence. **Mapping:** partial repairs of `03-004/006/008`; do not count each alias as another defect. Exact behavior comes from [authored payment][a-calendar_invoice_payment], [supplier detail][a-calendar_power_payment] and the [integrity contract][A-proposal].

### C10-008 — P2: Imported transaction History displays OfficeLab's unrelated audit trail

**Page/nodes:** assigned `transaction/tab_bar_611`, `transaction_history/list_671`, `button_672` Open import batch.

**Code:** [ledger-record.ts lines 111–123][T-ledger] projects imported payee/amount and hides OfficeLab edit/evidence actions, but leaves `tab_bar_611` and its History target intact. There is no imported-movement projection for `transaction_history`; [authored history][a-transaction_history] is always the OL-1082 trail and default import result.

**Probe:** import corrected set → open Studio Cleaners → History. Selected movement is `import-cleaners`; history says “You linked OfficeLab.pdf,” categorisation to Office supplies and bank reference OL-1082, dated 2 Nov. The real selected fixture movement is Studio Cleaners/Other expenses/3 Nov/NOV-cleaners. Open import batch goes to the default five-row result, not the corrected six-row provenance.

**Smallest fix:** bind a movement's history/import-batch reference to its stable local ID; supply the finite import event and its correct batch recovery, or omit unrelated history until it is available. **Impact:** false source attribution and incorrect recovery; no real audit log corruption is claimed. **Mapping:** readback/provenance remainder of `02-003`; source evidence must stay distinct per [R-original][R-original].

### C10-009 — P2: Supplying the dated EUR rate leaves its source transaction claiming the rate is missing

**Page/nodes:** `eur_cloud_transaction/paragraph_2329`, Supply rate `button_2330` → exchange rates → `exchange_rate_edit/button_1471`.

**Code:** [report-record.ts lines 17–26, 55–57, 78–89][T-report] stores the applicable EUR→GBP/2 Nov rate and calculates £25.23 for report income/spending. It never projects `eur_cloud_transaction`; [authored paragraph][a-eur_cloud_transaction] remains unconditional.

**Probe:** save defaults 0.87 for 2 Nov. `records.rates` has the exact applicable entry; revisit the transaction, which still says “rate is missing” and “excluded from converted GBP totals.” Report projection has meanwhile included it. This is not a request to convert the original transaction to GBP.

**Smallest fix:** use one applicable-rate lookup for transaction and report readback, show the saved date/source and keep EUR 29 original. For a wrong pair/date, continue showing the honest missing-rate state. **Impact:** report/source reconciliation and an unnecessary repeated recovery. **Mapping:** `04-002` report calculation is fixed by code; source explanation remains broken. Benchmark: [E-rate][E-rate].

### C10-010 — P1: Transaction saves checkpoint input but do not change the transaction shown to the person

**Pages/nodes:** assigned `transaction`, `calendar_transaction`, `filtered_transaction`, `tag_studio_transaction`, `tag_november_transaction` → Edit `button_612`; `transactions/button_6170`, `transactions_empty/button_2264` → New. Downstream editor: Amount `input_638`, Date `639`, Category `select_641`, Account `642`, Note `input_643`, Tags `644`, Save `button_645`, Cancel `646`. New record fields `617/618/619/621/622/624/625/626/627`, Save `634`.

**Code:** [mock-form-state.ts line 9, 28–29][T-form] checkpoints `transaction_edit` fields on Save. Neither [ledger reducer][T-ledger] nor any other reducer consumes them into the original movement, list/category/date/tag readback or a new movement. [ledger projection lines 111–123][T-ledger] only updates imported/newly added movement details from `records.movements`. Cancel has no discard effect. Original `table_604` remains authored.

**Probe:** set amount 75, Travel, Company card; Save retains those saved fields but detail still reads **−£120 / Office supplies / Main account**. The same is statically true for date/note/tags. Cancel then reopen retains uncommitted values because fields were never restored. New Save only navigates to existing OfficeLab and creates no local record; no validation handles invalid amount/date or selected account currency. These downstream editor defects affect the assigned list/detail actions and should be deduplicated with ownership 09's report.

**Smallest fix:** store a local draft/checkpoint keyed by transaction identity; validate and commit the supported fields, update every list/detail/filter/day/tag consumer, and restore the checkpoint on Cancel. New Save must create one local movement with its chosen values and open that identity, rather than reuse the existing OfficeLab. **Impact:** amount/account/category/date/tag/search/history and repeated creation semantics within the team. **Mapping:** new functional gap; same architectural class as `01-003`, but a separate transaction record, not receipt editing. Benchmark: [E-save][E-save].

The same static missing-consumption trace reaches the assigned details' Add location (`665`, Save `668`, Remove `669`) and Create template (`2192`, `1195–1199`, Save `1200`, Use `1201`) doorways: their field values have no reducer or readback, and Save/Remove/Use only navigate. Treat these as cross-owner extensions of this finding for ownerships 09/18, not additional counts. Optional location must be inspectable/removable, and a saved template's values must populate Use; neither requires a map service or backend. These extra paths were inspected, not included in the 25 executed expectations.

### C10-011 — P1: Deleting OfficeLab's receipt also removes Harbour's unrelated receipt doorway

**Pages/nodes:** `harbour_transaction` / `tag_november_harbour_transaction/section_1807` → `receipt_ready` (Harbour HC-018); `harbour_history/button_9175` and `harbour_source/button_9151`, Return `button_1986` → that same Harbour receipt. Trigger is OfficeLab `receipt_delete/button_393`.

**Code:** [receipt-record.ts lines 12–13][T-receipt] includes **`receipt_ready`**, which is the Harbour receipt, in `officeRoutes`. [Lines 33–34, 62–64, 79][T-receipt] use OfficeLab's deleted flag to redirect that route to `receipt_deleted` and remove any linked record section pointing at it. This is a route-to-object identity error, not physical deletion of source bytes.

**Probe:** confirm OfficeLab receipt deletion. `office_deleted === true`; resolving Harbour `receipt_ready` returns `receipt_deleted`, and Harbour's receipt section disappears. Harbour original/history pages still have their own correct HC-018 content, but ordinary Return/Back now opens the OfficeLab deletion outcome. Deleting only the OfficeLab transaction, separately tested, correctly retains Harbour evidence; that passing control distinguishes the two operations.

**Smallest fix:** remove Harbour's route from OfficeLab's record alias set and base tombstones/links on document identity; apply the right record's status to history/original return routes. **Impact:** unrelated Harbour evidence becomes unreachable through its owning detail after another document's decision. Team reset masks the problem but is not recovery. **Mapping:** wrong-object regression in the repair for `01-001`; not another count of its former canonical deletion problem. Benchmark identity: [R-original][R-original].

## Per-page functional code coverage matrix

Every row below is a distinct assigned page. “None” means no editable financial field on that page, not missing field coverage. All rows inherit the shared field/action and selected-team reset trace above. Authored links pin the exact target; financial node IDs identify the contract even where a header has a separate generated ID. All verdicts are code dispositions, not visual passes.

| Assigned page / authored evidence | Fields and action consumption / local mutation | Ordinary readback, cancel/reopen and recovery verdict | Benchmark / finding mapping |
| --- | --- | --- | --- |
| [calendar_invoice_payment][a-calendar_invoice_payment] | None. `section_1011` opens invoice; `1013` account; header Back → day list. No movement creation. | Initial £450 context correct. Reopen after unlink still shows old allocation; no alias correction control. | Authored allocation; C10-007; 03-006 |
| [calendar_main_refund][a-calendar_main_refund] | None. `1832` → reconcile_match; header → day list. No cash mutation. | +£24.60 Paper Depot/date/account/category distinct from OfficeLab +£12 and Harbour −£24.60; finite navigation statically coherent. | Authored refund; no independent defect found; shared list C10-005 |
| [calendar_power_payment][a-calendar_power_payment] | None. `2561` → supplier_bill; Back → day list. | Correct original £100/SP224A; remains £140 due after paying it. | Authored payable; C10-003/007; 03-008 |
| [calendar_refund][a-calendar_refund] | Single-option `701/702` select original OL-1082/existing +£12. `704` sets shared supplier_refund_linked, then credit_note. Back → day list does not link. | Shared flag persists; canonical result identifies existing refund once. This alias keeps offering completed Link on return. No free alternative selection is silently ignored; none is offered. | Authored link; C10-007; 03-004 |
| [calendar_rent_transaction][a-calendar_rent_transaction] | None. `2557` → schedule (resolver retains paused state); `2558` → Main account; Back → day list. | Original historical −£800 remains the movement after schedule pause. No new cash is created by opening schedule. | Authored schedule origin; no independent defect found |
| [calendar_transaction][a-calendar_transaction] | None in detail. `612/613/614/615` → edit/split/location/template; `610` receipt; tabs → canonical Details/History. | Header Back keeps day initially; subordinate tabs/edit return canonical origin. Saved edit ignored; deleted alias remains; split readback only canonical. | E-save/E-calendar; C10-004/005/008/010; 02-002/006 |
| [eur_cloud_transaction][a-eur_cloud_transaction] | None. `2330` → exchange_rates; Back → EUR account. Rate editor downstream actually writes records.rates. | Original EUR 29/account/date retained. Reopen after applicable rate still says excluded/missing. | E-rate; C10-009; 04-002 |
| [eurotrain_conflict][a-eurotrain_conflict] | No free field. `3491` Keep → receipt_fx; `3492` latest → eurotrain_latest. Neither writes tags/revision. Back → receipt_fx. | Comparison keeps EUR 49; accepting latest has no durable in-tab effect; repeat/reopen unresolved. | R-save + authored conflict; C10-006; 01-005 |
| [eurotrain_latest][a-eurotrain_latest] | None. `3495` Continue → receipt_fx; Back → unresolved conflict. | Claims latest tags retained, but no record state supports that claim or ordinary readback. | Authored retained revision; C10-006 |
| [filtered_transaction][a-filtered_transaction] | Same OfficeLab actions `610–615` and tabs; Back → transactions_filtered. | Base detail present; no applied predicate source, deleted alias still open, downstream save ignored; subtask return loses origin. | E-filters/E-save; C10-001/004/005/010 |
| [harbour_history][a-harbour_history] | None. `1989` → harbour_transaction; Back → Harbour receipt_ready. Static two-event HC-018 trail. | Initial source/payment identity correct. OfficeLab receipt deletion hijacks Back; split doesn't add a real saved allocation event. | R-original; C10-004/011; 01-001 |
| [harbour_source][a-harbour_source] | None. `image_1983` retained SVG + `table_1985`; Return `1986`/Back → Harbour receipt. No authored download action on this page. | Original HC-018 £20.50+£4.10=£24.60 retained. Return resolves to wrong deletion after OfficeLab receipt removal. Shared attachment download capability elsewhere is not falsely credited to this image-only page. | R-original; C10-011; L10-008 remains visual/unverified |
| [harbour_transaction][a-harbour_transaction] | None. `1807` → Harbour receipt; `1808` → transaction_split; `1809` → card account; Back → transactions. | Correct −£24.60 card identity. Harbour split not read back; OfficeLab deletion removes unrelated receipt link. | Authored split/R-original; C10-004/011 |
| [main_refund][a-main_refund] | None. `1832` → reconcile_match; Back → account. | Retains +£24.60 Paper Depot and its distinct category/date; no repeated posting action. Navigating is not a match mutation. | Authored incoming refund; no independent defect found |
| [office_split][a-office_split] | `654/657` amount + `655/658` category drafts stored. `662` sets global Office split flag; `663` visits retained evidence; Back navigates. | Default canonical paragraph now exists; invalid totals accepted, unsaved edits replace it, no scoped discard; attachment branch must not imply Save. | Authored split; C10-004; 02-006 partial |
| [power_payment][a-power_payment] | None. `2561/3945` open supplier invoice; authored state chooses unpaid/paid presentation. Back → account. | Baseline and completed £100+£140 total statically coherent. Bulk category never changes it; unlinking original supplier allocation is also not projected here. | Authored payment; C10-003/007; 03-006/008 partial |
| [refund][a-refund] | Single-option `701/702`; `704` writes link flag. Back → credit_note without applying it. | Linked paragraph and renamed credit-note action persist; repeat Link hidden only on canonical refund. No second cash movement created. | Authored link; canonical 03-004 fixed-by-code; C10-007 alias remainder |
| [rent_transaction][a-rent_transaction] | None. `2557` opens resolver-backed schedule; `2558` Main account; header Back → account. | Fixed historical £800/date/account remains separate from future schedule state; pause reopening resolves to paused schedule. | Authored schedule origin; no independent defect found |
| [tag_november_harbour_transaction][a-tag_november_harbour_transaction] | Same Harbour actions `1807–1809`; Back → November tags. | Initial tag origin correct. Shared Harbour split wrong; unrelated receipt deletion removes link/return. | Authored tag/split; C10-004/011 |
| [tag_november_transaction][a-tag_november_transaction] | OfficeLab `610–615`/tabs; Back → November tag list. | Saved edit ignored, deletion doesn't retire alias; split paragraph absent on alias; subactions return canonical detail. | E-save/E-filters; C10-004/005/010 |
| [tag_studio_power_payment][a-tag_studio_power_payment] | None. `2561` opens bill; header Back → Studio tag list. | Correct original payment; unconditional £140 due survives completed payment; category never reflects bulk choice. | Authored payable; C10-003/007 |
| [tag_studio_transaction][a-tag_studio_transaction] | OfficeLab `610–615`/tabs; Back → Studio tag list. | Same stale saved/deleted/split state as November alias. | E-save/E-filters; C10-004/005/010 |
| [transaction][a-transaction] | None in detail. Receipt `610`, edit/split/location/template `612–615`, Details/History tabs. Imported selection is set_state finance_movement from generated row. | Original delete guard and imported detail work; edit ignored; split draft leak; imported History wrong. Reconciled badge/normal editor gate repaired by code for the original. | E-save/E-delete; C10-004/008/010; 02-001/002/003/006 partial |
| [transaction_bulk][a-transaction_bulk] | `1936/1937` fields stored only. `1939` review; `1940` Clear selection → list; header Back → list. Fixed selected table has no selection state. | Change mode/value ignored. Back/reopen retains uncommitted fields and two fixed rows; no real cleared selection. | Authored affected-row review; C10-003 |
| [transaction_bulk_confirm][a-transaction_bulk_confirm] | None. `1943` Apply navigates only; `1944` Cancel → list; Back → editor. | Review ignores choice; no commit; Cancel/Back lack scoped lifecycle or durable completion. | Authored bulk; C10-003 |
| [transaction_bulk_done][a-transaction_bulk_done] | None. `1947` unchanged-entry → canonical transaction; `1948`/Back → list. | Named partial-success feedback is useful but false for Power mutation. No retained result or retry selection. Existing finance_movement pointer can also make canonical recovery the wrong movement after an import, static. | Authored partial result; C10-003/008 |
| [transaction_calendar][a-transaction_calendar] | No editable financial field. Date sections `3635–3664` set finance_day and finance_day_group, then day list. List/Calendar/Templates use navigation; Back → list. | Probe baseline day 1/2/3/4 yields 3/1/2/0. Selection retained through authored Back. Static groups fail after imports/deletion/new payment. | E-calendar; C10-005; L10-007 is separate |
| [transaction_filters][a-transaction_filters] | All eleven controls enumerated in C10-001; fields stored; Apply `600` only navigation, Clear `601` removes scoped fields. Back → list retains draft. | Values reopen, but none governs result. No apply checkpoint/range/date/precision gate; Clear doesn't clear canonical search. | E-amount/E-query; C10-001/002; L10-001 |
| [transaction_history][a-transaction_history] | None. `list_671` is fixed timeline; `672` opens import_result; Back → canonical transaction. | Correct baseline OfficeLab trail only. Imported movement retains its pointer but displays unrelated OfficeLab history/batch. | R-original/E-save; C10-008; 02-003 |
| [transactions][a-transactions] | `input_559` consumes canonical search. Rows disclose actual routes. New `6170`, Filters `560`, Import `588`, Transfer `589`, Select `1950`; tabs navigate. | Search, 8+2 footer and imported-row identity work by code. New/Edit/Bulk/filter effects fail as detailed; all native/provider side effects remain excluded. Existing unfiltered order is finite newest-first baseline. | E-calendar/E-save/E-filters; C10-001/002/003/005/008/010 |
| [transactions_calendar_day][a-transactions_calendar_day] | None. finance_day_group chooses one of 3 static groups/empty; `3673/3679/3685/3692/3698/3704` disclose rent/payment/refund/OfficeLab/refund/Power. `3707`/Back → calendar. | Correct baseline currency/account scope and selected-day binding. Mutations missing and removed OfficeLab still navigable; payment aliases stale. | E-calendar; C10-005/007 |
| [transactions_day][a-transactions_day] | None. `3330` opens canonical OfficeLab; `3337`/Back → calendar. Fixed 2 Nov result. | No current-movement query. Deleted row remains although canonical destination refuses it; imports/date edits absent. | E-calendar; C10-005/010 |
| [transactions_empty][a-transactions_empty] | None. `2264` Record → transaction_new; `2265` Import → upload; Back → overview_empty. | Honest initial finite empty state, no direct write. New Save doesn't create a local movement; import path does add finite records to canonical list. Empty page itself is static, not recomputed on revisit. | E-save; C10-010; canonical 02-003 partial repair |
| [transactions_filtered][a-transactions_filtered] | None. `3322` changes filters; `3323` clears scoped fields; header Back → filter form. Record collection replaced by shared list adapter. | Even default summary contradicts ten computed results; custom criteria ignored; clear-search state separate. Original filtered detail route is replaced by canonical row routes. | E-amount/E-query; C10-001/002 |
| [transactions_no_matches][a-transactions_no_matches] | `2272` stores separate field, not shared search. `2274` clears fields, Back → canonical list. | False empty screen with computed 10/zero rendered rows in fresh session; Clear fails active canonical query. | E-filters; C10-002; 04-004 partial |
| [transactions_page_2][a-transactions_page_2] | None. Shared adapter uses requested page or implicit second page, footer changes `page/limit`; transfer `2717`, income `2711`; body Previous `2276` also navigates. | Two older rows on baseline correct. Query filtering clamps page; individual detail Back doesn't carry page/limit. Old body Previous remains in addition to footer (layout closure incomplete). | E-calendar; L10-002 partial; no separate financial defect count |
| [transactions_tag][a-transactions_tag] | None. Five fixed Studio GBP rows; `3822/3828/3834/3840/3846`; `3847`/Back → tags. | Complete baseline five rows, distinct +refund/−purchase; removed/edited/tag-changed OfficeLab still present; Power alias stale. | E-filters; C10-005/007/010 |
| [transactions_tag_november][a-transactions_tag_november] | None. Eight fixed rows `3854/3860/3866/3872/3878/3884/3890/3896`; `3897`/Back → tags. | All eight baseline records retained with separate EUR amount. Does not derive tag membership/edits/removal; aliases stale. Imports have no tags in FinanceMovement, so this review does not assume imported rows should gain November automatically. | E-filters; C10-005/007/010 |
| [transactions_tag_travel][a-transactions_tag_travel] | None. Selected travel_tag binds text; `3544/3550/3556` open train/bus/taxi; `3557`/Back → tags. | Probe retains selected tag on all three details. Three distinct October movements stay separate from unlinked EUR receipt. Finite list, no false arbitrary tagging claim. | E-filters + authored rename; no independent defect found |
| [travel_bus][a-travel_bus] | None. `3507`/Back → travel list. Bound travel_tag; no financial mutation. | Correct 18 Oct/Main/Travel/£15 expense, tag retained in probe. No cancel/retry operation exists. | Authored scoped drilldown; supported-by-code |
| [travel_taxi][a-travel_taxi] | None. `3509`/Back → travel list. Bound travel_tag. | Correct 22 Oct/card/Travel/£14 expense, tag retained in probe; no duplicate cash/evidence action. | Authored scoped drilldown; supported-by-code |
| [travel_train][a-travel_train] | None. `3505`/Back → travel list. Bound travel_tag. | Correct 5 Oct/Main/Travel/£28 expense, tag retained in probe. | Authored scoped drilldown; supported-by-code |

## Existing finding dispositions and supported capabilities

| Prior ID | Target code disposition in this ownership |
| --- | --- |
| 01-001 | Canonical OfficeLab receipt tombstone/redirect added, static. **Still broken** for unrelated Harbour through erroneous route ownership: C10-011. Do not close globally from the canonical deletion path. |
| 01-003 | Receipt correction work outside this ownership not reapproved. Transaction-field save/readback is separately **still broken**, C10-010. |
| 01-005 | OfficeLab latest-total branch now consumes the offered value, static. Eurotrain tag counterpart **still broken**, C10-006. |
| 01-008 | Generic source download now opens shared AttachmentViewer and saves local blob, static `FinanceMockScreen:75–85`; not executed here. Harbour original has no download action, so no download pass is claimed for it. |
| 02-001 | Original badge and ordinary edit destination use november_reconciled, **fixed-by-code** for that path. Complete matching/reopen/correction journey unverified here; alias/selected-movement caveats remain. |
| 02-002 | Canonical list removal/detail guard **fixed-by-code and probe**. Day/tag aliases **still broken**, C10-005. Evidence retained after transaction-only deletion passed the probe. |
| 02-003 | Corrected six-row import → canonical Transactions/detail **fixed-by-code and probe**, total 16. Calendar and per-record history **still broken**, C10-005/008. Other import/undo branches not reapproved. |
| 02-006 | Default OfficeLab breakdown **fixed-by-code and probe**. Save validation/checkpoint, record identity and alternate details **still broken**, C10-004. |
| 03-004 | Canonical refund now retains a visible link, suppresses commit and does not create cash, **fixed-by-code**. Calendar completed link **still broken**, C10-007. |
| 03-006 | Canonical payment correction control and unlink state added, **fixed-by-code**, callback executed by probe; confirmation UI not exercised. Calendar payment **still broken**, C10-007. |
| 03-008 | Additional supplier movement keyed `power-sp224b` is locally retained once, **fixed-by-code**; probe exercises creation callback. Alternate payable text **still broken**, C10-007. |
| 04-002 | Applicable rate/report calculation **fixed-by-code**, rate save exercised. Transaction missing-rate explanation **still broken**, C10-009. |
| 04-004 | Ordinary Transactions search **fixed-by-code and probe**. No-match field/clear and all advanced predicates **still broken**, C10-001/002. Other owners' searches not approved here. |
| L10-001 | **Still broken statically:** authored Apply/Clear row precedes three criteria; renderer preserves node order. No visual pass claimed. |
| L10-002 | **Partly fixed by code:** real PageFooter/PaginationFooter and route page/limit added; numeric range removed. `Previous page` body action does not match the adapter's removal of row children labelled exactly Previous/Next. Final visual/accessibility check unverified. |
| L10-003 | **Changed, unverified:** shared DataTable and responsive canonical body added; no new pixel/browser evidence. |
| L10-004 | **Fixed-by-code for shared row ownership:** FinanceRecordRows uses RowList/DataTable. Functional identity/query gaps remain C10-005/007/008. Visual state unverified. |
| L10-005 | **Fixed-by-code for shared control imports:** FormField/Input/Select/Checkbox/FormActions and button classes replace custom skin. Financial consumption/validation remain broken as above; rendering unverified. |
| L10-006 | **Unverified / not implemented in inspected code:** bulk/refund remain route bodies without a scoped Dialog; no visual approval. |
| L10-007 | **Still separate authored bound paragraphs** in inspected canonical body; selected-day/tag state itself works in baseline probe. Inline visual composition unverified. |
| L10-008 | **Unverified visually; code still problematic:** financeSourceImage cleans download bytes, but MockNodes image case renders `props.src` directly; no call cleans Harbour's displayed original. Existing asset finding retained, no new copy count. |
| L10-009 | **Changed, unverified:** financePageIcon now uses menu ownership rather than only a receipt prefix. That does not prove the right receipt object icon on every alias. |

Other items among the delivery ledger's 179 findings are **unverified by this ownership**, not implicitly fixed or waived. New codes above group related manifestations and explicitly map old IDs; they are not 18 new defects merely because 18 probe expectations fail.

Supported-by-code capabilities include ordinary canonical text search and its generated clear action; footer pagination over the finite 8+2 set; the six corrected imported movement records and their distinct detail identity; canonical transaction deletion retaining evidence; default OfficeLab split readback; baseline calendar date selection and Main-account currency boundary; three travel details retaining the selected tag; single existing-refund linkage without a second movement; canonical supplier payment completion; and a valid local dated rate/report conversion. Only the seven explicitly passing controls are executed passes; the rest of this paragraph is source inspection unless a finding describes the corresponding callback probe.

Source/download lifecycle inspected: the shared AttachmentViewer accepts localBlob, downloads with its captured team context, and closes on team retirement; LocalAttachmentPreview revokes its object URL. Those mechanisms are not invoked by Harbour's inline image. No local user file bytes were read or saved by this review, and no upload/download/clipboard claim is made.

## Handoff and limits

The coordinator should fix record identity and projection reuse first, then commit/query/save lifecycle and validation, then rerun the affected real browser journeys on desktop and phone. Acceptance must include edited amount/account/category/date/tags; invalid/range/split recovery; cancel/reopen; bulk partial retry; deletion via day/tag routes; payment completion/unlink through calendar; imported History; source return after deleting a different receipt; and actual selected-team retirement. These are requested next checks, **not completed browser tests**.

This branch changes only the exclusive report and two owned probe/inspection files. No product code, shared docs, generated data, benchmark cache or another worktree was changed. No install, full build/typecheck/package suite, Vite/server, database, API/worker, screenshots, native work, PR, merge, watch or delegation was started. No helper service needs cleanup. ChatterBox is unavailable under the supplied brief. Remaining backend/production work stays deferred; all proposed fixes are useful local frontend behavior.

[T-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L7-L34
[T-runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L68-L116
[T-search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L16-L69
[T-collections]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-collections.ts#L28-L40
[T-transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L34
[T-page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L7-L24
[T-store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L30
[T-inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L8
[T-rows]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordRows.tsx#L19-L50
[T-ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L21-L137
[T-destination]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L54-L62
[T-split]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L129-L134
[T-form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[T-business]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L91-L117
[T-receipt]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L12-L79
[T-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L15-L44
[T-report]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L17-L89
[E-amount]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/AmountFilterPage.vue#L172-L208
[E-filters]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/ListPage.vue#L1534-L1577
[E-query]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1064-L1077
[E-calendar]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/ListPage.vue#L979-L1029
[E-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214-L1265
[E-delete]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1516-L1545
[E-rate]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/exchangerates/list/dialogs/UpdateDialog.vue#L125-L143
[R-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L315-L389
[R-original]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L130
[A-audit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L10-L73
[A-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L36-L58
[a-calendar_invoice_payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_invoice_payment.yaml#L71
[a-calendar_main_refund]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_main_refund.yaml#L71
[a-calendar_power_payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_power_payment.yaml#L71
[a-calendar_refund]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_refund.yaml#L71
[a-calendar_rent_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_rent_transaction.yaml#L71
[a-calendar_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/calendar_transaction.yaml#L76
[a-eur_cloud_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/eur_cloud_transaction.yaml#L71
[a-eurotrain_conflict]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/eurotrain_conflict.yaml#L78
[a-eurotrain_latest]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/eurotrain_latest.yaml#L76
[a-filtered_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/filtered_transaction.yaml#L76
[a-harbour_history]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/harbour_history.yaml#L71
[a-harbour_source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/harbour_source.yaml#L80
[a-harbour_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/harbour_transaction.yaml#L76
[a-main_refund]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/main_refund.yaml#L71
[a-office_split]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/office_split.yaml#L71
[a-power_payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/power_payment.yaml#L76
[a-refund]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/refund.yaml#L71
[a-rent_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/rent_transaction.yaml#L71
[a-tag_november_harbour_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/tag_november_harbour_transaction.yaml#L76
[a-tag_november_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/tag_november_transaction.yaml#L76
[a-tag_studio_power_payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/tag_studio_power_payment.yaml#L71
[a-tag_studio_transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/tag_studio_transaction.yaml#L76
[a-transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction.yaml#L76
[a-transaction_bulk]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_bulk.yaml#L71
[a-transaction_bulk_confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_bulk_confirm.yaml#L71
[a-transaction_bulk_done]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_bulk_done.yaml#L71
[a-transaction_calendar]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_calendar.yaml#L84
[a-transaction_filters]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_filters.yaml#L71
[a-transaction_history]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_history.yaml#L71
[a-transactions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions.yaml#L78
[a-transactions_calendar_day]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_calendar_day.yaml#L71
[a-transactions_day]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_day.yaml#L71
[a-transactions_empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_empty.yaml#L71
[a-transactions_filtered]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_filtered.yaml#L71
[a-transactions_no_matches]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_no_matches.yaml#L71
[a-transactions_page_2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_page_2.yaml#L71
[a-transactions_tag]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_tag.yaml#L71
[a-transactions_tag_november]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_tag_november.yaml#L71
[a-transactions_tag_travel]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transactions_tag_travel.yaml#L71
[a-travel_bus]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/travel_bus.yaml#L71
[a-travel_taxi]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/travel_taxi.yaml#L71
[a-travel_train]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/travel_train.yaml#L71
