# Finance functional code review 09 — transaction editors, round 2

Eight functional finding groups remain across all 12 assigned pages. The largest gaps are saves that do not change a transaction, transfer reviews that ignore entered amounts, and Harbour Cafe splits that change OfficeLab's state. The target partially repairs the previous deletion, split-readback and GBP-destination findings. Those repairs do not establish complete local record behavior.

## Ownership, immutable inputs and method

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-f2e2a568`.
- Owned branch: `t3/f2e2a568`; starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Exact reviewed product target: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`**, on the coordinator's `fix/finance-completeness-20261107` branch. All product reads use `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. The newer report-worktree base is not the audited implementation.
- RIO reference: `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, read only through `git show` in the supplied local repository. The older proposal pin was not used.
- ezBookkeeping reference: `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read only through `git --git-dir=<coordinator>/.artifacts/benchmarks/ezbookkeeping.git show`.
- Environment: Maxis, Windows, Node `v24.19.0`. No subdelegation, dependency installation, borrowed dependency directory, server, database, browser, native app, full build, typecheck or package test suite.
- Owned probe: `admin/e2e/finance-mock/code-round-2/09/pinned-review.cjs`. It reads the pinned TypeScript and generated data into memory, uses Node's TypeScript erasure and VM modules, and invokes the actual `applyFinanceCommand` and `projectFinanceRecords` exports. Ordinary field writes are supplied as the same `fields[screen:id]` assignments made by `setFinanceSearch` for these controls. This is **executed reducer/projection evidence**, not execution of React events, navigation history or upstream applications.
- External results: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\09-transaction-editors\results.json`; Node experimental-feature notices are retained in `probe-stderr.txt`. Fourteen observation groups were produced. An exit code of zero means the observation script completed; it does not mean the expected product behaviors passed.
- Read the target AGENTS, Finance mock guide, delivery ledger with 179 existing findings, original proposal/journey audit, four benchmark reports, prior `layout/09-transaction-editors.md`, focused source and tests. Applied [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), fetched with the prescribed `gh api` command, before composing this report.

Only this report and the owned probe are changed. No PR, merge or watch is requested. All findings below are frontend-local work; none requests financial APIs, provider operations, durable server data, money movement, another identity authority, native builds, tax filing or additional product scope.

## Reference implementation and approved mapping

These are implementation comparisons, not claims that either benchmark was executed.

| Reference | Exact immutable implementation | Applicable semantics |
| --- | --- | --- |
| EZ transaction editor | [EditDialog.vue:121–145][ez-amount], [893–969][ez-save-ui] | Amounts bind to the transaction model; source/destination currencies come from selected accounts. Save checks inputs, submits that model, handles errors and distinguishes add/edit. |
| EZ mutation/readback | [stores/transaction.ts:1214–1267][ez-save], [1516–1561][ez-delete] | New versus edited records have distinct requests; success refreshes affected lists/accounts/statistics; deletion identifies the same transaction and removes it. Nessie needs the analogous local mutation, not those API calls. |
| EZ currency and account linkage | [TransactionEditPageBase.ts:276–309][ez-currency], [stores/transaction.ts:686–729][ez-linked-amounts] | Source and destination account IDs determine currency; same-currency transfers have coherent amounts. Preserve explicit received amounts for different currencies. |
| EZ model and child scope | [models/transaction.ts:15–60][ez-model], [accounts/ListPage.vue:218–222][ez-child] | Type, date, account IDs, amounts, tags and comment belong to a transaction. A child list requests the selected subaccount ID, rather than using a display label as its only scope. |
| EZ optional location | [EditDialog.vue:1188–1199][ez-location] | Setting/removing location changes transaction-owned metadata. The approved Nessie Place input needs only a saved local place; geolocation/map-provider parity is not required. |
| RIO reviewed document versus cash | [ReceiptReviewPage.tsx:315–389][rio-review] | Corrected document fields and Ready status update document state separately. Ready is not cash posting, payment or reconciliation. |
| RIO evidence identity | [ReceiptPreviewPanel.tsx:13–41,72–76][rio-source] | Original viewing/downloading identifies a document and selected page. Deleting a cash entry must preserve separate source evidence. |
| Approved Nessie mapping | [proposal:32–45][proposal], [journey audit:38–54,129–145][journey] | Separate documents, movements, obligations and reconciliations; currency precision; account/child-only entries, transfers/fees, split categories, evidence and leave/reopen continuity. Splits are an authored Nessie capability, not an asserted identical EZ feature. |

The earlier reports allowed some curated outcomes. This review follows the current instruction: a finite authored outcome can be coherent, but an editable amount, payer, account or category cannot silently be discarded while Save/Record presents a different decision as completed. RIO's unfinished outbound-invoice GUI is not used as evidence of transaction-editor functionality. Extra upstream map services, account customization, login/subscription/settings and broad financial engines are not requirements here.

## Common field, state and navigation trace

The actual path is `MockFields` → `runtime.field` → `setFinanceSearch` → `session.fields[screen:id]`; a button calls `runtime.act` → `applyFinanceCommand` → form checkpoint plus the four record reducers → `resolveFinanceDestination`. Readback is a separate `projectFinanceRecords` pass before list presentation. Storing a field string is not a saved transaction. See [MockFields:13–34][fields], [FinanceMockScreen:68–117][screen], [transition:9–34][transition], [search:18–22][search] and [record projections:8–13][projection].

For **every row below**, actual selected-team retirement has the same static disposition: [mock-store.ts:12–21][store] replaces state, fields, checkpoints and records, and increments the epoch when the admitted team-content generation changes. [FinanceMockScreen:147][screen] remounts the field subtree. This is verified by code inspection, not a new live team/SSO test. Fictional Switch team navigation is not proof of actual team retirement. The section retains the [superuser flag][rollout]; no UOA-owned identity store is added by these reducers.

The probe confirmed all 12 phone financial bodies equal their desktop bodies after `financeInventory`; only authored phone context is substituted ([inventory:3–7][inventory]). Each functional finding therefore reaches both responsive presentations. This is a source/projection statement, not mobile render approval. Phone contextual navigation, shared Help/global assistant and WebMCP continue through their existing owners; no replacement dispatcher is proposed.

## Per-page functional coverage matrix

`F` means a field value is retained only in the screen field map. `S` means executed pinned reducer/projection evidence. `C` means static code proof. All IDs are the authored financial node IDs; phone uses the same body IDs. None of these pages has a financial checkbox. Every input/select and financial body action is covered below. Shared Back and Switch team are covered by each recovery column and the common trace above; removed template Ask agent/Chat controls are not counted as financial actions.

| Assigned page; home and doorway | Field/action consumption and local mutation | Ordinary readback, cancel/back, invalid/retry and verdict | Authored/reference coverage; findings |
| --- | --- | --- | --- |
| `child_transaction_new`; Accounts → Business accounts → Studio cash → Record cash purchase | Payee `input_3369` and amount `input_3370` are F. `button_3372` does not read either; it sets `child_recorded=true`, `child_balance=−£8.00`, then opens `child_transactions`. Account/category are fixed context, no select. | S: `Stationery Store`/`11.50` becomes Corner Shop/−£8.00. Reopening from child account retains typed editor strings while recorded row disagrees. Back `button_12427` goes to `child_account` without posting; no discard action. Malformed amounts also record the fixed expense. The child account still offers another purchase, but a repeated Record overwrites the same flags/balance. **Broken.** | [A-child-new:71–103][a-child-new]; EZ model/child scope. C09-004; related L09-002/003/005. |
| `child_transactions`; child account → View child transactions, or purchase result | No editable fields. `paragraph_3378` and create `button_3379` hide after `child_recorded`; `paragraph_3380` shows the fixed row. `paragraph_12455` binds to `child_balance`. `button_3382` opens `business_accounts`; Back `button_12444` opens child account. | C/S: default first £8 expense and shared child/parent balance survive ordinary navigation. The scope remains child-only and currency-specific. Custom/repeated purchases cannot produce their own row or amount. There is no row editor/delete doorway; the authored row has no action. No invented pager is needed. **Partial: fixed example works, useful entered choices fail.** | [A-child-list:71–137][a-child-list]; EZ child scope. C09-004; L09-005 remains presentation work. |
| `income_new`; Transactions → Templates → consulting-income template | Payer `input_2204`, amount `input_2205`, date `input_2206` are F. Account/category are fixed Main account/Client income. `button_2208` only navigates to `income_saved`; no reducer creates or updates a movement. | S: `New income payer`, `444.44`, 6 Nov returns the fixed Harbour Studio/£300/28 Oct readback. Back `button_9767` returns to Templates without committing; F survives reentry. Empty/malformed amount has the same success route; repeated Record changes no record. **Broken.** | [A-income-new:71–103][a-income-new]; EZ save/model. C09-005; related L09-002/003. |
| `income_saved`; income Record, or the existing older transaction-list row | No fields. `paragraph_2209` is literal Main-account income £300 on 28 Oct from Harbour Studio. `button_2210` and Back `button_9784` open Transactions. | C/S: the pre-existing authored summary can be reopened; it is not tied to a created income ID. Ordinary lists/accounts never receive the entered custom income because no mutation occurred. Returning to Templates and Record repeats the same summary. **Broken result for the editor; existing fixed readback is present.** | [A-income-saved:71–83][a-income-saved]; EZ save/readback. C09-005; prior L09-002 structural pass does not cover this behavior. |
| `transaction_delete`; Transactions → OfficeLab → Edit → Remove | No fields. `button_650` now sets `ledger_office_deleted=true`, `evidence_linked=false`; `button_651` keeps the entry. Ordinary `transactions`/`account` remove matching generic rows; generic detail/edit resolve to list. | S: Keep is safe; default removal hides main-list/account OfficeLab and preserves original image bytes. Tag/Studio still opens `tag_studio_transaction` with −£120; day rows remain. Back `button_6264` resolves the generic detail safely after deletion, but scoped aliases are unguarded. Repeated removal sets the same flags. New Save after deletion redirects to Transactions because it reuses the deleted generic route. **Partial, still broken across owning views.** | [A-delete:71–101][a-delete]; EZ delete; RIO source separation. C09-006, C09-001; 02-002 partly fixed, L09-001 separate. |
| `transaction_edit`; OfficeLab detail → Edit transaction | Amount `input_638`, date `639`, category `select_641`, account `select_642`, note `input_643`, tags `644` are F. Save `button_645` copies them to `savedFields` only. Cancel `646`, Remove doorway `647`, evidence `3409` navigate; no transaction mutation. | S: saved £135.25/6 Nov/Travel/Company card still reads as Main account/2 Nov/−£120/Office supplies. Reopening editor displays local strings, masking missing record mutation. Cancel after changing saved £135.25 to £999 retains £999. Back `button_6247` also retains draft; no explicit discard checkpoint is invoked. Evidence round trip preserves F. Invalid amount still saves. Reconciled generic editor redirect exists, C only. **Broken.** | [A-edit:77–170][a-edit]; EZ save/model/guard. C09-001, C09-007; L09-002/008. |
| `transaction_location`; OfficeLab detail → Add location | Place `input_665` is F. Save `button_668` and Remove `button_669` have identical navigation-only effects. No saved location field exists on `FinanceMovement` or another transaction record. | S: save Berlin office yields no location in transaction readback; Remove leaves Berlin office in reopened editor. Back `button_6298` returns to detail retaining F. Clearing Place/save cannot distinguish absent location from a saved value. No map provider is required to make the field useful. **Broken.** | [A-location:71–111][a-location]; EZ optional location. C09-008; related L09-007 is the separate placeholder issue. |
| `transaction_new`; Transactions → New transaction, or unlinked receipt → create transaction | Type `select_617`, payee/payer `input_618`, account `select_619`, amount `input_621`, date `622`, category `select_624`, reference `625`, note `626`, tags `627` are all F. Save `button_634` only opens generic `transaction`. Template `635` opens Templates; Split `636` opens fixed OfficeLab `office_split`; evidence `3408` opens `new_transaction_evidence`. | S/C: Income + Euro account + EUR99.25/new reference returns OfficeLab Main-account −£120. Account choice does not change GBP amount label, type choice does not configure transfer or balance-adjustment semantics. No movement is created. Back `button_6230` and auxiliary round trips retain F, but Split/evidence context remains fixed OL-1082/£120. Invalid Save succeeds. After OfficeLab deletion Save redirects to list. **Broken.** | [A-new:71–244][a-new]; EZ amount/currency/save/model. C09-001; C09-003 for fixed split; L09-002/004/008. |
| `transaction_split`; Transactions' Harbour Cafe row or Harbour detail → Split categories | First amount `input_654`/category `select_655`, second amount `input_657`/category `select_658` are F. Save `button_662` sets global `office_split_saved=true` regardless of screen, then opens Harbour detail. `paragraph_661` is fixed allocated/remaining text. Attach `button_663` opens the authored Harbour receipt `receipt_ready`; it does not mutate an evidence link. | S: 12 Travel +12.60 Tips produces no Harbour allocation, but OfficeLab now displays fallback £100/£20 allocation. Back `button_6281` returns Transactions retaining unsaved fields. Over-allocation and third decimal still report zero remaining and save. OfficeLab's same-ID editor shows live unsaved values as its saved result. **Broken; wrong-record state mutation.** | [A-split:71–155][a-split]; approved authored split/journey correction, not claimed EZ split parity. C09-003; 02-006 remains partial; L09-002. |
| `transfer_new`; Transactions → Transfer money, or transfer detail → Edit linked transfer | From `select_677` has one fixed option. To `select_678` is consumed only on Review `button_687` to set `transfer_card`. Sent `input_680` and fee `683` affect card projections; received `681` and date `684` are ignored by the reducer/readback. EUR branch ignores all four editable values. GBP receive label/default is adapted, but F overrides that default. | S: 200 GBP/220 EUR/3.25/6 Nov reviews 100/115/2.50 and later 31 Oct. Card received 99 is accepted but review credits 100. Malformed sent amount advances. Back `button_6351` goes to Transactions; there is no committed snapshot to restore, and unsaved card sent changes alter existing detail. **Broken; narrow destination repair present.** | [A-transfer-new:77–142][a-transfer-new]; EZ currency/linked amounts/save. C09-002; 02-008 narrowly fixed; L09-002. |
| `transfer_confirm`; transfer editor → Review transfer | No fields. `table_688` is fixed EUR example, except card branch dynamically reads current sent/fee strings. `button_690` only navigates to `transfer`; Edit amounts `691` and Back `button_6368` return editor. | S/C: review cannot establish that entered EUR values were reviewed. Record stores neither linked pair nor fee/date snapshot; duplicate Record produces the same navigation and no new identity. Back/reopen retain F and `transfer_card`, not a committed decision. **Broken.** | [A-transfer-confirm:71–114][a-transfer-confirm]; EZ save/linked model. C09-002; related L09-003/006. |
| `transfer`; older list/account row or transfer Record result | No fields. `table_694`, rate text `paragraph_695`, date `badge_693` are authored values; card branch reads live editor fields. Edit `button_696` opens `transfer_new`. View source `697` opens Main account; destination `698` correctly changes from Euro account to Company card in the card branch. | S: EUR result remains 100/115/£2.50/31 Oct for edited values. After recording a £100 card transfer, Edit → type £777 → Back → reopen shows £777 without Record. No new card-account row is produced; original EUR/Transactions rows remain fixed. Existing doorways work, but linked movements/readbacks disagree. **Broken.** | [A-transfer:71–130][a-transfer]; EZ save/readback/linked amounts. C09-002; L09-006 presentation separate. |

## Findings, ordered for implementation

P1 denotes a completed local financial decision that is missing, contradictory or applied to the wrong record. P2 denotes a broken cancellation/metadata capability. These severities do not claim production monetary loss.

### C09-001 — P1 — New and edited transactions never become the saved record

**Proof:** S cases `new-transaction`, `edit-transaction`, `invalid-inputs`, plus deletion's `saveNewAfterDeleteDestination`. Authored nodes: `transaction_new` `select_617`, `input_618`, `select_619`, `input_621/622`, `select_624`, `input_625/626/627`, `button_634`; `transaction_edit` `input_638/639`, `select_641/642`, `input_643/644`, `button_645`.

**Actual code:** [mock-form-state.ts:5–19,28–29][form] checkpoints only edit strings. [ledger-record.ts:21–51][ledger] has no create/edit case. [FinanceRecords:8–19,27–35][records] contains no saved original transaction object; its extra movement map is populated only by import/business reducers. [ledger-record.ts:111–134][ledger] projects added movements and split text, not the six saved editor fields. New Save just resolves the existing generic route through [transition:12–28][transition]. Its Type and Account selects also leave `input_621` labelled GBP and never configure the selected type.

**Deterministic failure:** enter Income, Probe payer, Euro account, 99.25, 6 Nov, Client income, PROBE-1, Probe note, ProbeTag; Save opens Main account/2 Nov/−£120/Office supplies/OL-1082. Edit that record to £135.25/Company card/Travel; Save leaves its detail unchanged while the editor remembers those strings. `not money` is also accepted. A prior `finance_movement` selection can select a different generic detail because New does not set its own identity; this last context risk is static, not separately executed.

**Smallest frontend fix:** create a transaction-owned committed model and draft/checkpoint, scoped by stable local ID, and consume every supported field. Use the selected account currency and configure the supported type, routing Transfer/adjustment to their existing owning editors where appropriate. Validate finite amounts, GBP/EUR precision, required dates and compatible type/category before committing. Derive lists, details, tags, account membership and subsequent edit defaults from that model. Receipt fields/status stay independent. This is a new functional finding beyond the prior layout-only IDs; related L09-002/008 do not count as additional functional defects.

**Impact:** all ordinary transaction lists/accounts and downstream record projections can contradict Save. Deletion currently blocks new Save by reusing OfficeLab's route. Team reset must retire the new model with the existing session, without server persistence.

### C09-002 — P1 — Transfer review/record ignores values and later reads unsaved edits

**Proof:** S cases `eur-transfer`, `card-transfer-ignored-received-and-unsaved-readback`, `invalid-inputs`. Authored nodes: `transfer_new` `select_677/678`, `input_680/681/683/684`, `paragraph_686`, `button_687`; confirm `table_688`, `button_690/691`; detail `badge_693`, `table_694`, `paragraph_695`, `button_696/697/698`.

**Actual code:** [ledger-record.ts:49–50][ledger] saves only the card boolean at Review. [75–105][ledger] reads live `transfer_new` fields for the card sent/fee projection, ignores typed received/date, and leaves the EUR branch literal. `button_690` has no record reducer or form commit. Both review and recorded detail therefore lack a stable transfer identity or committed pair/fee/date snapshot. [finance-records.ts:8–19][records] has no transfer linkage model.

**Deterministic failure:** EUR input 200 sent/220 received/3.25 fee/6 Nov reviews 100/115/2.50; recorded badge remains 31 Oct and rate text remains 1.15. Choose Company card, type received 99, Review credits 100. Record the card default, Edit, type sent 777, press authored Back to Transactions, then reopen transfer: the recorded summary is now 777 without Record. The chosen card destination repair itself works. Record changes no committed financial records, and there is no new Company-card counterpart row.

**Smallest frontend fix:** keep a transfer draft and committed record with source/destination IDs, original currencies, sent/received amounts, fee, date and linked cash-entry IDs. Review the draft; Record commits once; ordinary readback uses the committed version. For same-currency transfers derive a non-editable equal received amount or reject an inconsistent editable one. Validate amounts/precision/date, derive effective rate from valid different-currency inputs, and count only the fee as expense. Reuse the same cash entries in accounts/lists; do not add independent payment movements. This extends **02-008**, which is fixed only for the original default card-destination contradiction. L09-006 concerns presentation, not this missing state.

**Impact:** transfer, transaction-list and source/destination account histories disagree. No bank/provider work is needed. Preserve existing authored Back and reset all draft/committed transfer data on team retirement.

### C09-003 — P1 — Harbour split changes OfficeLab; saved allocation has no checkpoint or validation

**Proof:** S cases `harbour-split-wrong-record`, `split-unsaved-readback`, `invalid-split`. Authored `transaction_split`: amounts `input_654/657`, categories `select_655/658`, remaining `paragraph_661`, Save `button_662`. `office_split` reuses these node IDs with a different owning record.

**Actual code:** [ledger-record.ts:24–32][ledger] handles `button_662` without checking `command.screen`, always setting `office_split_saved`. Its readback [129–134][ledger] exists only on generic `transaction` and always reads the **`office_split`** field namespace. No saved allocations, target IDs or validation are stored. The two authored remaining-total paragraphs stay literal; [form:5–19][form] has no split save/discard checkpoint.

**Deterministic failure:** Harbour 12 Travel +12.60 Tips → Save returns Harbour detail without an allocation. Opening OfficeLab now shows “Saved category allocation: £100.00 … £20.00 …”, although it was untouched. Separately save OfficeLab's default 100/20, reopen and change first amount to 1, press Back: readback claims the saved allocation is 1/20. Enter 999.999 into Harbour; remaining still says zero and Save succeeds.

**Smallest frontend fix:** store committed splits by transaction ID; identify the owner from the screen/record context, not a globally reused node ID. Maintain a draft, calculate total/remaining in integer minor units, reject invalid precision/over- or under-allocation, commit on Save and project the same allocation into the owning detail/report classification. Unsaved edits must not change saved readback. Preserve source evidence independently. This is a residual/extension of **02-006**, not an additional count for each split row. The original default OfficeLab readback is now present by code; the complete capability remains broken.

**Impact:** a decision on one movement labels a different movement as split; summaries/reports cannot reliably use category allocations. Existing team-session reset remains the boundary.

### C09-004 — P1 — Child purchase ignores payee/amount and repeated posting overwrites one flag

**Proof:** S `child-purchase`, `invalid-inputs`; C repeated-entry doorway `child_account/button_3366`. [A-child-new:71–103][a-child-new] permits two editable fields but its action records fixed `child_recorded` and `child_balance`. [A-child-list:75–128][a-child-list] renders a fixed Corner Shop row, not saved transaction data. The record reducer has no child case ([ledger:21–51][ledger]).

**Deterministic failure:** after creating the authored Studio cash account, enter Stationery Store/11.50. Record produces Corner Shop/−£8.00; list and parent balance both use that fixed amount while reopening the form preserves 11.50. The child account still offers Record cash purchase after the first expense; recording again leaves one fixed row and −£8.00, rather than a distinct purchase or an explicit supported completed decision. Malformed amount also records £8.

**Smallest frontend fix:** retain payee, amount, fixed GBP/category/date and child-account ID as a local movement. Derive child-only list and grouped parent/child balance from committed movements; distinguish repeat of the same submission from a newly initiated purchase. Validate required payee/amount and minor units. A deliberately finite first-purchase flow may instead constrain the input to the supported choice and retire its completed action coherently; editable ignored fields are the defect.

**Impact:** incorrect child balance/readback across child list, child account and parent. No cross-currency sum, general account editor or backend is requested. Related **L09-005** is visual grouping, not a duplicate functional finding.

### C09-005 — P1 — Record income returns a pre-existing fixed record

**Proof:** S `income`, `invalid-inputs`; authored [income_new:71–103][a-income-new] and [income_saved:71–83][a-income-saved]. `button_2208` is navigation-only and none of the four reducers consumes payer/amount/date for this action ([transition:23–28][transition], [ledger:21–51][ledger]). The target's movement record can represent income, but this editor never creates one.

**Deterministic failure:** New income payer, 444.44, 6 Nov → Record → Harbour Studio, incoming £300, 28 Oct. New movement map remains empty; another Record leaves it empty. The older Harbour row already exists in Transactions page 2, so finding a £300 row does not prove the editor posted anything.

**Smallest frontend fix:** commit one local income with its own identity and all three accepted fields, reuse that identity for `income_saved` and account/list readbacks, preserve the template's fixed Main-account/Client-income scope, and validate amount/date. Reopening a result must not initiate another posting; starting another income must get a new draft. Keep the authored warning about linking an existing invoice payment to avoid duplicate cash. This is not a request for invoice allocation or providers.

**Impact:** entered income is lost, list/report/account readbacks remain unrelated. Related L09-003 is dialog composition only; no prior 01/02/03/04 functional ID covers this editor's missing mutation.

### C09-006 — P1 — Transaction removal misses tagged/day surfaces and scoped details

**Proof:** S `deletion-main-and-secondary-surfaces`. The exact old **02-002** main-list failure is repaired by [ledger-record.ts:25,60–61,71–82][ledger]. Removal still scopes row filtering to `transactions` and `account`, and destination filtering to generic `transaction`/`transaction_edit`. [finance-search.ts:7–15,30–31][search] does not include tag/day surfaces in its combined ordinary-list projection.

**Deterministic failure:** remove OfficeLab through Edit → Remove → confirm. Main list/account have zero generic OfficeLab rows and source image bytes remain. Preferences → Tags → Studio still has the OfficeLab row (`transactions_tag/section_3834`) and opens `tag_studio_transaction`, whose `table_604` still reports −£120/OL-1082. `transactions_day/section_3330` also remains but clicking its generic target redirects to Transactions. The probe records both survivors; it does not misclassify the now-replaced `transactions_filtered` list as an ordinary surviving filtered result.

**Smallest frontend fix:** associate every authored row/detail alias with the stable movement ID and apply retirement to all projections and route resolution. Preserve receipt-original access and unlinked state. Retire/derive associated counts and classifications instead of silently leaving stale financial rows. Verify Keep and all authored Back routes remain safe. Do not use deletion to cancel or destroy a real record outside this local session.

**Impact:** deletion is contradicted through normal tag navigation and leaves dead day-list rows. **02-002 remains partially broken**; this is its residual scope, not a ninth independent root finding. L09-001's confirmation styling/focus work remains separate.

### C09-007 — P2 — Cancel leaves discarded transaction edits in the next editor opening

**Proof:** S `cancel-edit`; authored [transaction_edit:125–151][a-edit]. [mock-form-state.ts:9,21–32][form] knows Save `button_645` but has no discard effect for Cancel `button_646`. [transition:23–28][transition] therefore returns unchanged fields on Cancel.

**Deterministic failure:** save amount 135.25, reopen editor and change it to 999.00, Cancel, then Edit again. Saved checkpoint still says 135.25, but actual editor field is 999.00. Repeated Cancel cannot restore the checkpoint. This is distinct from retaining a draft during an evidence or template round trip, which is useful and should stay.

**Smallest frontend fix:** Cancel restores this transaction draft from its committed record/checkpoint, including untouched/default values, and returns to its owning detail. Preserve drafts for auxiliary navigation. Implement this alongside C09-001 so saved record and checkpoint cannot diverge. No global reset or reviewer state selector is appropriate.

**Impact:** a person cannot reliably discard a mistaken amount/account/category/note/tag/date edit. Team changes already reset all fields; that is not a substitute for Cancel within one team. Related L09-002/008 acceptance criteria already mention preservation/discard; they do not establish a working callback.

### C09-008 — P2 — Save and Remove location have identical navigation-only behavior

**Proof:** S `location`; [transaction_location:71–111][a-location], [finance-records.ts:8–19][records] and [ledger-record.ts:21–51][ledger]. Both `button_668` and `button_669` navigate without consuming or clearing `input_665`; no transaction-owned place is stored or projected.

**Deterministic failure:** enter Berlin office → Save → transaction has no place. Reopen → Remove → reopen still shows Berlin office. No-field-change Save and Remove likewise leave no distinguishable saved decision.

**Smallest frontend fix:** keep a transaction-owned optional local place string, show it on its existing detail, initialize the editor from it, Save commits it and Remove clears committed plus draft state. Back should preserve or discard a draft consistently with the editor contract. A map, coordinates and device tracking are unnecessary. EZ's setter/remover is implementation evidence for metadata semantics, not a request to copy its geolocation/provider integration.

**Impact:** only local transaction metadata/readback. **L09-007** remains the separate empty-map presentation issue; resolving the map placeholder would not fix these handlers.

## Existing finding disposition and supported behavior

| Prior item | At this exact target | Evidence/limit |
| --- | --- | --- |
| 02-002 removal | **Partially fixed by code; still broken overall.** | Keep, generic detail redirect, main-list/account retirement and retained original pass pinned probes. Tagged/detail aliases and day rows remain, C09-006. No browser claim. |
| 02-006 split readback | **Partially fixed by code; still broken overall.** | Default OfficeLab save adds allocation text. It reads live draft fields; Harbour uses the same Save ID and marks OfficeLab. C09-003. |
| 02-008 GBP destination | **Original narrow failure fixed by code.** | Card choice updates received label/default, review/record account name and View Company card doorway. Existing typed received values, date, EUR values and committed lifecycle remain broken, C09-002. |
| 02-001 reconciled edit | **Generic editor gate fixed by code; wider reconciliation unverified here.** | `ledgerDestination` sends generic `transaction_edit` to `locked_transaction` when November is reconciled and no extra movement selected. No approval of the whole reconciliation journey or aliases. |
| 01-001 / 01-008 source retirement/download | **Outside owned page completion; relevant source retention inspected.** | Transaction removal preserves the authored receipt source. Shared viewer/local byte path exists; arbitrary picked-file ownership/download and all receipt routes were not executed here. Do not close either whole receipt finding from this review. |
| 03-006 / 03-008 payment/cash consistency | **Not reapproved.** | Business reducer now inserts stable-ID cash movements for some invoice/supplier actions. The transaction editors must reuse those identities, not create extra cash when linking. Their complete allocation/payment journeys belong to business ownership. |
| 04-004 search | **Source repair present, outside this page set.** | `setFinanceSearch` and combined list presentation exist. No full search/filter regression execution or closure is claimed. |
| L09-001 | **Partial code repair, confirmation unverified.** | Danger variant maps to shared danger CSS. Transaction removal still renders through generic page nodes, not the shared `ConfirmDialog`; focus/Escape behavior was not exercised. No additional functional finding count. |
| L09-002 | **Shared primitive/action wiring fixed by code; functional effects remain broken above.** | `MockFields` now uses `FormField`/`Input`/`Select`; `MockNodes` uses shared action classes/FormActions. No visual, invalid-feedback or complete accessibility approval. |
| L09-003 | **Still page composition by code; visuals unverified.** | The five bounded tasks still use `FinanceMockScreen`/PageBody. This round does not add a layout finding. |
| L09-004 | **Unverified visually.** | Row controls now use start alignment, but this amount/date pair is a grid. No render measurement was made. |
| L09-005 | **Still authored prose by code; functional input mismatch is C09-004.** | Child balance binding/default example works. List record/empty-state composition is outside this functional approval. |
| L09-006 | **Canonical desktop table used on phone by code; visuals unverified.** | Probe proves body reuse. Numeric/shared DataTable wiring exists; no render or wrapping approval. |
| L09-007 | **Still placeholder by code; no map requested.** | `image_666` has no bytes; generic missing-image rendering remains. Location handler failure is C09-008. |
| L09-008 | **Still authored order by code; return preserves strings.** | Evidence actions remain after Save/Cancel; this round found no draft clearing on auxiliary navigation. Layout/dialog work is not approved. |

Other supported behavior verified by code:

- Authored Back routes are retained: child tasks to child account; income editor to Templates and result to Transactions; transaction edit/location/delete to generic detail; split/new/transfer editor/detail to Transactions; transfer review to its editor. The reducer resolves generic deleted/locked destinations. This is static route/callback proof, not browser Back-stack testing.
- Child first-purchase flags toggle the empty/recorded views and propagate the same default −£8 balance to child/parent. No Main-account or other-child rows are included in that tiny authored list. Entered-value support is C09-004.
- Default transfer summary keeps source/destination currencies separate and its text excludes principal from income/spending. The card destination's account doorway is repaired. Arbitrary values and actual local linked cash entries are C09-002.
- Transaction delete does not delete the receipt record. The source still has authored image bytes, and the linked-row visibility follows `evidence_linked=false`. No source deletion, real file export or storage authority is inferred.
- Readback components do not perform financial provider calls. The shared local-source path [FinanceMockScreen:75–84][screen] supplies authored bytes to the shared viewer/download owner; [AttachmentViewer:89–99,182–183,235–239][viewer] handles local blobs and team retirement; [LocalAttachmentPreview:14–25][local-preview] revokes its object URL. These are static relevant-adapter checks, not proof that every file action is complete.
- None of the 12 pages is a paged owning list in `financeListHome`; their child row and transfer summaries do not need pagination. `FinanceMockScreen` publishes shared paging only for registered lists, and [PaginationFooter:53–57][pager] hides a dead single page. No pagination expansion is requested.

## Limits and replay

Run the small probe from the owned worktree:

```powershell
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/09/pinned-review.cjs probe
```

`inspect` lists compact authored nodes, `source <repo-path> <first-line> <last-line>` prints pinned target lines, and `ez`/`rio` read the corresponding immutable upstream lines. Images/base64 are omitted from inspection output. Source remains in memory and the loader never imports mutable product files or dependencies from any checkout.

Verification performed: the pinned reducer/projection probe, canonical-body comparison for **12/12 assigned IDs**, `node --check` on the owned probe, `git diff --check`, and owned-path Git inspection. No human browser flow, layout, keyboard/focus, live SSO/UOA, autonomous assistant/WebMCP, provider, native or upstream runtime acceptance is claimed. The coordinator's reported typecheck/21-case gate/copy/state smoke are background checkpoints and were not rerun or substituted for these findings. No helper server/process was started; the Node probe exited.

Implementation acceptance should replay each row's normal entry, altered fields, Save/Record, list/account/detail readback, leave/reopen, Cancel/Back, invalid correction/retry and actual selected-team retirement through the browser at the final integrated revision. Preserve the read-only scenario maps, rollout gates, authored Back, shared Help/global automatic assistant and WebMCP. New Nessie controls require all seven languages; imported financial English remains approved. Do not restore customer-visible mock announcements, global reset or review catalogs.

[ez-amount]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L121-L145
[ez-save-ui]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L893-L969
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214-L1267
[ez-delete]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1516-L1561
[ez-currency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L276-L309
[ez-linked-amounts]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L686-L729
[ez-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction.ts#L15-L60
[ez-child]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/ListPage.vue#L218-L222
[ez-location]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1188-L1199
[rio-review]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L315-L389
[rio-source]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L76
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L32-L45
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L38-L145
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[screen]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L68-L165
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L34
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L7-L69
[projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L36
[rollout]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/navigation/section-feature-flags.ts#L3-L10
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L21-L137
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L8-L35
[viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L89-L239
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[pager]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/PaginationFooter.tsx#L53-L57
[a-child-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/child_transaction_new.yaml#L71-L103
[a-child-list]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/child_transactions.yaml#L71-L137
[a-income-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/income_new.yaml#L71-L103
[a-income-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/income_saved.yaml#L71-L83
[a-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_delete.yaml#L71-L101
[a-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_edit.yaml#L77-L170
[a-location]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_location.yaml#L71-L111
[a-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_new.yaml#L71-L244
[a-split]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_split.yaml#L71-L155
[a-transfer-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transfer_new.yaml#L77-L142
[a-transfer-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transfer_confirm.yaml#L71-L114
[a-transfer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transfer.yaml#L71-L130
