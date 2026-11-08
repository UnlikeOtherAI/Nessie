# Finance completeness review 02 — accounts and ledger

Nine findings need coordinator review. The largest gaps are contradictory
reconciliation, removal, import and schedule outcomes after ordinary navigation.
These are frontend continuity defects; none requires a financial API or provider.
This report also records the user's later removal of all user-facing mock,
prototype and sample disclaimers. Removed review controls are not requirements.

## Revision, ownership and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-33b044f1`.
- Branch: `t3/finance-ledger-audit`.
- Product HEAD and base exercised: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
  The coordinator's integration branch is `fix/finance-completeness-20261107`;
  its later copy removal and other repairs are not present in this checkout.
- Scope: audit, source inspection and opt-in local reproduction assets only.
  No product/generated JSON changes, PR, merge, watch or subdelegation.
- Sources: the authored Finance proposal, journey audit and desktop/phone YAML;
  the actual React renderer and browser-local state, not just generated parity.
- Primary RIO pin: `8ab43b823902270d9e891396360b607b0309c3e1`, read with
  `git -C C:\Users\ondre\Projects\receiptsinorder.com show <pin>:<path>`.
  The older proposal's `6d946a...` pin was not used for the comparison.
- ezBookkeeping pin: `ec335702d633074e8963a9a7e81123c910d73992`, read using
  `git "--git-dir=$benchRepo" show <pin>:<path>`, where `$benchRepo` is
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107\.artifacts\benchmarks\ezbookkeeping.git`.
  Both upstream checkouts/caches stayed read-only.
- Environment: Maxis, Windows 11, Node 24.19.0, pnpm 10.22.0, installed Chrome
  in headless mode, en-GB, desktop 1280×900 and phone 390×844. Reserved Vite
  port 6533; API placeholder 6532. No API/worker, DB, native work or production
  build. Dependencies belong to this worktree.
- Initial load: CPU 34%, about 12.5 GiB free RAM; ports 6532/6533 unused.
  ChatterBox tools were unavailable, so no board reservation/inbox was possible.
- Engineering guidance read: AGENTS, testing/focused gates, Finance mock,
  navigation, UI design and the fetched `nessie-skills` Unslop skill.
- Evidence root: `D:\BuildArtifacts\nessie\finance-completeness-20261107\02-ledger`.
  Screenshots and accessibility snapshots live outside Git. `summary.json` maps
  every completed check to its exact run and screenshot filenames. Its inputs
  are `run-3/results.json` plus focused repaired `run-4/results.json`; preceding
  harness attempts remain separate.

## Classification and comparison

**Executed** below means a local headless user journey, not a production,
SSO or financial-service claim. **Source** means inspected but not executed.
The mock contract permits prescribed example outcomes and browser-local form
edits; arbitrary record creation, file parsing, exchange-rate calculations and
durable server persistence are not demanded by this review.

| Capability | Exact benchmark evidence | Authored home / doorway and assessment |
| --- | --- | --- |
| Account categories, currency and opening balance | [ez account validation][ez-account-edit] | Accounts → New account (`account_new`). Cash/bank/card/debt/receivable/investment/savings/asset/other and GBP/EUR/USD/CZK/KWD are present, source. Arbitrary account creation remains a curated outcome. |
| Parent and child accounts | [ez nested account controls][ez-accounts] | Accounts → Business accounts → Add child account. Executed creation of Studio cash, first £8 purchase and return to grouped parent balance. Parent has no direct posting action. |
| Currency-safe grouped balances | [ez account currency handling][ez-accounts] | `business_accounts`, `child_account`, EUR account. Source and executed GBP child outcome preserve currency; no mixed GBP/EUR total is invented. Live conversion is excluded. |
| Archive and restore with dependent schedules | [ez visibility controls][ez-accounts] | Main account → Edit → Archive → replacement Reserve bank → archived accounts → restore. Executed hide/restore. Nessie uses archive/restore rather than copying upstream destructive account management. |
| Credit-card statement, due date and payment | [ez card fields][ez-card-fields] | Accounts → Company card → Record card payment. Reviewed linked transfer example and payment result executed. No bank instruction; leftover implementation copy is 02-009. |
| Account history and balance correction | [ez balance/transaction refresh][ez-save] | Main account → Edit → Adjust recorded balance. Executed, broken result: 02-005. |
| Transaction list/detail, date order, pagination | [ez mutation/list state][ez-save] | Transactions → record row; List/Calendar/Templates and next-page example exist. Ordinary list/detail executed. Search and pagination variants inspected, source only; fixed examples are allowed. |
| Expense/income/balance-adjustment forms | [ez type handling][ez-save] | Transactions → New transaction, account correction and income template. Present, source. Arbitrary values are not persisted by contract. |
| Transfers, received currency and fee | [ez account-derived currency][ez-currency] | Transactions → Transfer money between accounts → review. Executed GBP-to-EUR example controls; changing destination exposes 02-008. Principal/fee separation copy is present. |
| Split categories | [approved Finance split scope][proposal] | OfficeLab / Harbour transaction → Split categories. OfficeLab default £100/£20 save executed; missing resulting detail is 02-006. This is an authored Nessie addition, not a claim that ez has the same split UI. |
| Amount/currency/account/type/date/category/tag filters | [ez amount filter][ez-amount] | Transactions → Filters. The default £120 GBP candidate list, Change filters and Clear filters are reachable. Default apply/clear exercised; general filtering remains a prescribed outcome. |
| Calendar/day and scoped Back | [ez day/list state][ez-save] | Transactions → Calendar → day → entry → Back. Authored `finance_day` state, account-scoped day lists and special detail routes exist. Focused execution is recorded below. |
| Templates and optional location | [ez transaction/template model][ez-template] | Transactions → Templates, and transaction → Create template / Add location. Expense/income/transfer templates and no continuous tracking copy exist, source. |
| Bulk changes and revision-conflict recovery | [ez selected valid import processing][ez-import] | Transactions → Select transactions → review all two records → partial result → unchanged OfficeLab. Source: names the updated Studio Power and unchanged OfficeLab. Not executed in this review; no bulk backend claim. |
| Link/select/upload/unlink original evidence | [RIO original download][rio-preview] | Transaction → Edit → Manage receipt evidence. Existing/source picker, extra original and unlink steps exist. Local evidence doorway exercised; source retained and unlink semantics checked where the final run completed. |
| Receipt readiness versus posting/payment | [RIO review and Ready][rio-review], [RIO Ready export selection][rio-export] | `receipt_ready_unlinked` explicitly says no cash movement; transaction and receipt remain linked records. Source reviewed. No receipt status is treated as a bank payment. |
| Import format and worksheet selection | [ez format catalogue][ez-formats] | Transactions / account → Import → file format, worksheet and header-row example. CSV/TSV/Excel, OFX/QFX/QIF, CAMT/MT940 and external application formats appear, source. Actual parsers are excluded. |
| Mapping, locale/date/decimal and debit/credit | [ez preview table][ez-import-table] | Import → Map statement fields → saved mapping / separate debit and credit. Source reviewed; mapping-to-review executed. File content is not parsed. |
| Preview every affected candidate | [ez selectable check-data table][ez-import-table] | Preview and final confirmation show all five/six ready rows, the invalid row and the duplicate-review doorway. Six-row correction confirmation executed on desktop and phone. |
| Invalid-row correction versus exclusion | [ez selected-row validity gate][ez-import] | Preview → Fix invalid row → correction six-row preview or exclude five-row preview. Correction executed; exclusion source reviewed. Distinct counts and named rows are present. |
| Duplicate references and distinct payment | [RIO duplicate decision][rio-review], [ez import selection][ez-import] | Preview → Review duplicates → exclude both, or review OL-1082-B separately. Both candidates are listed. Exclusion doorway executed; distinct-reference variant source reviewed. RIO document duplicates and bank-reference duplicates remain different decisions. |
| Import currency mismatch | [ez currency derivation][ez-currency] | Debit/credit mapping → Check currency mismatch → restart EUR preview or exclude. Source reviewed; explicit refusal to relabel EUR as GBP exists. |
| Import success and later inspection | [ez import request/results][ez-import] | Corrected six-row result → View transactions. Executed broken result: 02-003. |
| Uncertain completion and partial undo | [ez import session/result processing][ez-import] | `import_uncertain` → original import result → Undo → remove four unchanged → retained reconciled cleaner. Executed prescribed recovery. Does not prove retry idempotency against a server. |
| Reconciliation balances, match and finish | [ez statement/mark reconciled][ez-reconcile] | Accounts → Main account → Reconcile → match → investigate refund → finish. Executed contradictions: 02-001 and 02-007. |
| Save progress, reopen, later correction | [ez reconciliation state][ez-reconcile] | Reconcile → Save and finish later; statement → Correct → Reopen or later dated expense correction. All authored, source. Reconciled edit gate from ordinary detail is broken in 02-001. |
| Account-specific EUR/card reconciliation | [ez account-scoped statement][ez-accounts] | EUR/card account → their reconcile and statement variants. Source preserves the account, sign and currency; not executed. |
| Monthly/weekly/yearly/custom recurrence | [ez recurrence types][ez-frequency] | Scheduled entries → New schedule → dedicated weekly/yearly/custom configuration. All authored; focused configuration/save checks recorded below. |
| Recurrence end count/date, timezone and missing day | [ez schedule dates/model][ez-template] | Weekly/yearly/custom have Never/count/date ends; monthly missing-day policy, yearly leap-day policy and custom first occurrence exist. Source verified. No general scheduler or clock execution claimed. |
| Pause/resume, archived-account repair and missed entry | [ez disabled recurrence][ez-frequency] | Scheduled entries → rent pause/resume; failed software → active account / missed entry / pause. Executed pause and recovery regressions: 02-004. Missed-entry distinctness from 2 Nov Euro cloud is present, source. |
| Team/read-only and superuser boundaries | [Nessie rollout contract][mock-contract] | Existing Finance shell and scenario menus own access. Team/read-only source inspected; fixtures are not UOA membership or SSO proof. No new authority is proposed. |

### Explicit upstream differences that are not new requirements

- ez's account icon/colour/order/hide and move-all/clear-all controls exist in
  [the account list][ez-accounts]. The approved Finance design uses Nessie
  shared presentation, archive/restore and transaction-level review. Copying
  upstream customization or destructive account administration is not an
  approved mock capability. No new account settings surface is requested.
- ez exposes [additional amount predicates][ez-amount-types] beyond the
  approved min/max and original-currency example. Not-equal/outside-range
  predicates are an upstream difference, not silently claimed as supported.
  Adding new predicate modes requires a scope decision; this report does not
  convert them into a blocker for the approved example.
- ez's full import formats, custom scripts, image recognition and presets go
  beyond the authored mapping examples. Actual parser engines, custom script
  execution, provider recognition and unlimited arbitrary import datasets are
  outside frontend-only delivery. The visible options must still remain
  coherent with their reviewed example; 02-003 concerns that example's output.
- RIO Ready-document exports and original download are source/document jobs,
  not ledger posting or reconciliation. Real upload/download, export creation,
  storage, accounting-provider delivery and idempotent server processing are
  excluded. Existing attachment/conversation/provider homes remain the owners.
- Native builds, upstream login/subscriptions/identity, payroll, budgets, tax
  filing, catalogue/CRM and invoice issuing/allocation are excluded here.
  Invoice capability belongs to reviewer 03, not this ownership area.

## Findings

P1 means the ordinary path contradicts its completed financial state or selected
record/currency. P2 means a control/detail or copy gap. Severity describes this
interface review, not a claim about production financial corruption.
All screenshot stems below have `-1280.png` and `-390.png` counterparts where
the final run reached that step; corresponding `.txt` files give full results.

### 02-001 — P1 — reconciliation completion is forgotten and ordinary edit bypasses correction

- **Home and doorway:** Accounts → Main account → Reconcile account; November
  statement list and the OfficeLab row in the same account.
- **Benchmark:** [ez mark reconciled updates the account and emits the new
  reconciled time][ez-reconcile]. This supports continuity, not a claim that
  ez has Nessie's locked-period correction design.
- **Authored evidence:** [`reconcile_ready.yaml` L107–112][wf-finish] completes;
  [`statement.yaml` L74–79][wf-statement] says Reconciled;
  [`statements.yaml` L107–112][wf-statements] instead hard-codes in-progress;
  [`transaction.yaml` L74][wf-transaction] hard-codes not reconciled.
- **Reproduce:** open Main account, Reconcile, Start matching, Investigate
  difference, Match this refund, Finish reconciliation. Use authored Back to
  statements, then Back to account; open OfficeLab and Edit transaction.
- **Expected / observed:** completed November remains reconciled, its six
  entries use the reopen/later-correction path. Observed statement success
  followed by £24.60 unmatched / In progress; OfficeLab is not reconciled and
  opens the normal amount editor.
- **Receipts:** `reconcile-finished`, `reconcile-list-regressed`,
  `reconciled-edit-bypasses-lock`; result IDs `02-001` and `02-001-lock`.
- **Frontend fix:** one local reconciliation state shared by statement list,
  account counters, transaction badges and correction doorways; retain the
  existing curated six-entry result. **Classification:** concrete in-scope
  mock gap; no real locking API is requested.

### 02-002 — P1 — confirmed removal leaves the transaction in the ordinary list

- **Home and doorway:** Transactions → OfficeLab → Edit → Remove transaction.
- **Benchmark:** [ez delete removes the same transaction from list state][ez-delete].
  [RIO original evidence remains separately addressable][rio-preview].
- **Authored evidence:** [`transaction_delete.yaml` L75–94][wf-delete] promises
  removal and an unlinked retained receipt; its action only navigates.
- **Reproduce:** accept that default removal, then inspect Transactions and
  reopen OfficeLab from the unchanged row.
- **Expected / observed:** movement disappears and evidence remains available
  as unlinked. Observed −£120 OfficeLab remains in the list. The action changes
  neither local record visibility nor the shared evidence-link state.
- **Receipts:** `delete-confirm`, `delete-result`, result `02-002`.
- **Frontend fix:** local removed state must update lists, detail access and
  receipt association together, retaining the source. **Classification:**
  concrete in-scope mock gap; no durable database deletion is requested.

### 02-003 — P1 — imported transactions cannot be inspected from the import result

- **Home and doorway:** Transactions → Import a statement → preview/correct row
  → six-row approval → View transactions.
- **Benchmark:** [ez builds the valid selected set, confirms its count and
  processes the import][ez-import]; [check-data has actual candidate rows][ez-import-table].
- **Authored evidence:** [`import_result_corrected.yaml` L75–85][wf-import-done]
  says six rows imported once and decisions retained; the doorway opens the
  baseline `transactions` screen. Default, EUR, duplicate-included and
  exclusion variants also return to that unchanged list, source inspected.
- **Reproduce:** import → Preview file → Continue to review → Fix invalid row
  → Apply correction → Review 6 → Import 6 → View transactions.
- **Expected / observed:** see the six reviewed records or a scoped imported
  result list. Observed the original ten-entry list, with none of Studio
  Cleaners, Window Care, Desk Repairs, Printer Supplies, Studio Insurance or
  corrected Unknown payee. No batch result/filter is carried into the list.
- **Receipts:** `import-corrected-confirm`, `import-corrected-done`,
  `import-missing-rows`, result `02-003`.
- **Frontend fix:** retain the prescribed imported set in local state and open
  its scoped list/detail; share it with undo and history. **Classification:**
  concrete in-scope mock gap, not a request to parse the selected local file.

### 02-004 — P1 — paused and repaired schedules revert through their owning list

- **Home and doorway:** Scheduled entries → Studio rent / Software subscription.
- **Benchmark:** [ez disabled/monthly/weekly/yearly recurrence types][ez-frequency]
  and [schedule model's retained account/frequency/date fields][ez-template].
- **Authored evidence:** [`schedule_paused.yaml` L74–104][wf-paused] says no
  future entries; [`software_schedule_fixed.yaml` L74–106][wf-fixed] confirms
  active Euro account. [`schedules.yaml` L153–158][wf-schedules] hard-codes the
  old archived account, and ordinary rows return to active rent / failed software.
- **Reproduce:** rent → Pause → Back to schedules → rent. Separately software
  → Choose active account → choose Euro account → Save → Back → software.
- **Expected / observed:** rent remains paused with Resume; repaired software
  remains active on Euro account. Observed rent becomes Active immediately;
  software returns to Old Euro account / no entry recorded.
- **Receipts:** `schedule-paused`, `schedule-reopened-active`, `software-fixed`,
  `software-regressed`, results `02-004`, `02-004-recovery`.
- **Frontend fix:** shared local schedule status/account and list destinations;
  keep missed-entry decision separate. **Classification:** concrete in-scope
  mock gap; no scheduler or bank execution is requested.

### 02-005 — P2 — balance adjustment promises history but writes no illustrated history

- **Home and doorway:** Accounts → Main account → Edit → Adjust recorded balance.
- **Benchmark:** [ez mutation refreshes account and reconciliation state][ez-save].
  Nessie's dated adjustment semantics are its own approved design.
- **Authored evidence:** [`balance_adjust.yaml` L74–108][wf-adjust] previews
  £12,340.67 / −£5 and promises history; [`account_history.yaml` L83–95][wf-history]
  retains the original £12,345.67 series.
- **Reproduce:** leave the default corrected balance/reason, Record adjustment.
- **Expected / observed:** inspect the dated −£5 correction and new balance.
  Observed unchanged chart/history ending 3 November at £12,345.67, no adjustment.
- **Receipts:** `adjust-confirm`, `adjust-history`, result `02-005`.
- **Frontend fix:** retain one prescribed dated adjustment and expose it in
  account history/detail, separate from income/spending. **Classification:**
  concrete in-scope mock gap; no arbitrary financial calculation is required.

### 02-006 — P2 — saved split has no resulting breakdown in transaction detail

- **Home and doorway:** Transactions → OfficeLab → Split categories.
- **Benchmark:** [ez exposes typed transaction amounts/accounts][ez-currency];
  this split design is an [explicit approved Nessie capability][proposal],
  not an invented requirement copied from an unsupported upstream split claim.
- **Authored evidence:** [`office_split.yaml` L74–149][wf-split] allocates
  £100 and £20, but Save goes to [`transaction.yaml` L74–100][wf-transaction],
  whose detail contains one category and total only.
- **Reproduce:** open Split categories; keep £100/£20; Save split.
- **Expected / observed:** resulting transaction shows or links to its retained
  allocation. Observed baseline detail without £100/£20 or a saved-split state.
  Reopening the generic split form shows its defaults, which does not prove a
  saved breakdown.
- **Receipts:** `split-before-save`, `split-saved-detail`, result `02-006`.
- **Frontend fix:** store the example split and render its inspectable breakdown
  in the existing detail, with the same editor doorway. **Classification:**
  concrete in-scope detail gap; arbitrary split arithmetic remains excluded.

### 02-007 — P2 — matching checkboxes do not affect the reviewed match result

- **Home and doorway:** Main account → Reconcile → Start matching.
- **Benchmark:** [ez reconciliation uses account-specific statement totals][ez-reconcile];
  manual per-entry matching is Nessie's authored extension.
- **Authored evidence:** [`reconcile_match.yaml` L82–147][wf-match] has editable
  selection and fixed totals; [`reconcile_ready.yaml` L98–112][wf-finish] always
  reports six matched entries.
- **Reproduce:** tick the remaining refund; uncheck Studio rent; investigate
  the difference and Match this refund.
- **Expected / observed:** the selected set and reviewed result agree, or only
  the supported curated selection is actionable. Observed checkbox edits leave
  the old totals and the completion route still claims all six entries.
- **Receipts:** `reconcile-refund-ticked`, `reconcile-rent-unselected`,
  `reconcile-unselected-still-six`, results `02-007`, `02-007-selection`.
- **Frontend fix:** bind the supported selection to totals/readiness and saved
  progress; prevent completion of a contradictory selection. **Classification:**
  concrete in-scope misleading-control gap; no bank matching service is required.

### 02-008 — P1 — selecting a GBP transfer destination still asks for EUR and reviews another account

- **Home and doorway:** Transactions → Transfer money between accounts.
- **Benchmark:** [ez derives source and destination currency from selected
  account IDs][ez-currency], with the matching received-amount control.
- **Authored evidence:** [`transfer_new.yaml` L85–110][wf-transfer] offers
  Company card · GBP beside a fixed EUR amount field; [`transfer_confirm.yaml`
  L74–92][wf-transfer-review] always lists Euro account.
- **Reproduce:** choose Company card · GBP under To; inspect Amount received;
  Review transfer. No arbitrary amount edit is needed.
- **Expected / observed:** GBP destination uses GBP, and review names Company
  card. Observed EUR 115 field, then Euro account +€115 review despite the GBP
  selection. This is contradictory input/review, independent of fixed outcomes.
- **Receipts:** `transfer-gbp-destination-eur-field`,
  `transfer-review-wrong-destination`, result `02-008`.
- **Frontend fix:** route each offered destination through its existing
  currency-safe transfer/card-payment example, or constrain the available
  destination to the supported example. **Classification:** concrete in-scope
  control gap; no real exchange rate or transfer is requested.

### 02-009 — P2 — ledger-specific implementation copy remains after the removal instruction

- **Home and doorway:** Company card → record payment → result; transaction
  → Edit → receipt evidence → Attach another original.
- **Benchmark:** [RIO original-file action][rio-preview] and [ez transaction
  form][ez-currency] describe the person's financial action. The controlling
  requirement here is the user's 7 November steering message.
- **Authored evidence:** [`card_payment_recorded.yaml` L84–85][wf-card-copy] and
  its [phone counterpart L76–77][wf-card-copy-phone] describe a baseline sample;
  [`transaction_evidence_attach.yaml` L85][wf-evidence-copy] says Attach reviewed sample;
  [`imported_cleaner_locked.yaml` L84][wf-cleaner-copy] says illustrated import.
- **Reproduce:** record the existing £100 card-payment example; read the result.
  Open Attach another original from OfficeLab evidence.
- **Expected / observed:** product action/result copy without implementation
  explanations. Observed baseline-sample sentence, sample-labelled action and
  illustrated-import wording in the retained-entry recovery result.
- **Receipts:** `card-payment-implementation-copy`,
  `evidence-implementation-copy`, `import-undo-retained`, result `02-009`.
- **Frontend fix:** remove the implementation explanation and use the reviewed
  action's name. Coordinate with the root's copy-removal work rather than
  duplicating its edits. **Classification:** in-scope copy correction. Existing
  banners/reset/catalogue in baseline captures are not additional findings or
  required controls; internal fixture names/docs may continue to explain scope.

## Local replay and limits

```powershell
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:NAV_E2E_ADMIN_PORT = '6533'
$env:NAV_E2E_API_PORT = '6532'
$env:NESSIE_ADMIN_PORT = '6533'
$env:NESSIE_API_PORT = '6532'
$env:FINANCE_EVIDENCE_DIR = 'D:\BuildArtifacts\nessie\finance-completeness-20261107\02-ledger\replay'
node admin/e2e/finance-mock/completeness-20261107/02-ledger/run.mjs
```

The script uses the existing entry and Finance fixtures, shared React components,
source Vite configuration and navigation, plus exact source aliases for the
cold worktree's unbuilt workspace packages. It starts no API. It checks HTTP 200
and `@vite/client`, captures both sizes, records expected/observed results, and
closes its Chrome/server in `finally`. Exit 1 means reproduced review findings;
exit 2 means a harness/runtime error. It is not wired into CI or package tests.
`inspect-source.mjs <screen ids...>` is a source-review aid, not an execution test.

Final evidence: `summary.json` contains 40 distinct completed desktop/phone
checks: 16 supported-outcome checks and 24 failed expectations grouped into the
nine findings above. Each finding has receipts at both viewports. Both health
checks returned HTTP 200 with `@vite/client`; both runs recorded zero page errors
and zero `/api/` requests. `run-4` finished with exit 1 for reproduced findings
and zero harness errors. Port 6533 was no longer listening after cleanup.

The initial setup attempt lacked executor-subpath aliases and was stopped as an
unsuccessful fixture setup. `run-2` used an incorrect accessible Back name;
`run-3` completed the import/reconciliation cases but had four harness failures
from an incorrectly expected evidence Back destination and a calendar row label.
`run-4` reran only accounts/ledger and schedule/filter/calendar with those exact
harness corrections and completed them. `summary.json` selects completed cases
from the latest applicable run; it retains the earlier four failures in its
attempt metadata rather than describing the whole of `run-3` as passed.

`FINANCE_LEDGER_AREAS=accounts-ledger,schedule-filter-calendar` selects that
focused replay. `summarize.mjs <external-root> run-3 run-4` produces the combined
index without deleting or rewriting raw run evidence. The reviewer visually
inspected desktop deletion, adjustment, transfer, payment, reconciliation and
schedule results, plus phone import, transfer, split and evidence examples and
the calendar day result. Full accessibility snapshots supplement screenshots
where a phone's content continues below the viewport.

No full 1,094-layout sweep, full tests, build, typecheck, live SSO, autonomous agent,
production, provider or native behavior is claimed. Seven-language shell copy was
not reaudited here; imported authored English financial copy is approved.

[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/README.md#edge-cases-represented
[mock-contract]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/testing/finance-mock.md#scope-and-data
[ez-account-edit]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/AccountEditPageBase.ts#L42-L78
[ez-card-fields]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/EditDialog.vue#L110-L142
[ez-accounts]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/ListPage.vue#L185-L286
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214-L1265
[ez-delete]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1516-L1545
[ez-currency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L276-L309
[ez-amount]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/AmountFilterPage.vue#L11-L59
[ez-amount-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/core/numeral.ts#L484-L523
[ez-template]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction_template.ts#L7-L86
[ez-frequency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/core/template.ts#L34-L39
[ez-import]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/import/ImportDialog.vue#L1340-L1408
[ez-import-table]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/import/tabs/ImportTransactionCheckDataTab.vue#L1-L40
[ez-formats]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/consts/import_transaction.ts#L15-L100
[ez-reconcile]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L707-L726
[rio-preview]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L23-L41
[rio-review]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Docs/public/tutorials/review-documents.md#L18-L32
[rio-export]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Docs/public/tutorials/export-documents.md#L18-L24
[wf-finish]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_ready.yaml#L98-L112
[wf-statement]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/statement.yaml#L74-L79
[wf-statements]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/statements.yaml#L107-L112
[wf-transaction]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transaction.yaml#L74-L100
[wf-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transaction_delete.yaml#L75-L94
[wf-import-done]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/import_result_corrected.yaml#L75-L85
[wf-paused]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/schedule_paused.yaml#L74-L104
[wf-fixed]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/software_schedule_fixed.yaml#L74-L106
[wf-schedules]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/schedules.yaml#L153-L158
[wf-adjust]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/balance_adjust.yaml#L74-L108
[wf-history]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/account_history.yaml#L83-L95
[wf-split]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/office_split.yaml#L74-L149
[wf-match]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_match.yaml#L82-L147
[wf-transfer]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transfer_new.yaml#L85-L110
[wf-transfer-review]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transfer_confirm.yaml#L74-L92
[wf-card-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/card_payment_recorded.yaml#L84-L85
[wf-card-copy-phone]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/m_card_payment_recorded.yaml#L76-L77
[wf-evidence-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transaction_evidence_attach.yaml#L85
[wf-cleaner-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/imported_cleaner_locked.yaml#L84
