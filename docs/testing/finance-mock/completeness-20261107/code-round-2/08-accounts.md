# Accounts functional code comparison — round 2, group 08

Nine finding groups remain at the requested target: five newly identified groups and four residuals of existing findings. The largest gaps are account forms that save no account, card payments that create no retained transfer, mutable adjustment history, and a transfer draft that changes an existing Euro-account record. All 27 assigned pages and all 19 financial/settings fields were traced. No account page contains a checkbox.

Recommended fix order: **C08-001, C08-002, C08-003, C08-009, C08-004**, then **C08-008, C08-005, C08-007, C08-006**. The first five are P1; the remaining four are P2. Keep the IDs below stable when attaching them to the original delivery ledger.

This is a source audit with bounded execution of the pinned reducers and projections. It is not browser, visual, live SSO, native, provider, upstream-runtime or backend acceptance.

## Ownership, source and method

- Exact owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-ccfd67e5`.
- Starting branch: `t3/finance-code-comparison`; starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Delivery branch: `t3/finance-code-round2-08-accounts`.
- Exact product target: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`**, `UnlikeOtherAI/Nessie`, `fix/finance-completeness-20261107`.
- Product source was read with `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. No mutable coordinator source, newer-main product source, checkout switch, pull, reset or second checkout was used.
- RIO source: `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, read through `git show` in `C:\Users\ondre\Projects\receiptsinorder.com`. The older proposal pin was not substituted.
- ezBookkeeping source: `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read through `git --git-dir=<cache> show <pin>:<path>`, using the assigned read-only bare cache beneath the coordinator's `.artifacts/benchmarks` directory.
- Inputs included target AGENTS, Finance mock guide, delivery ledger, original four comparison reports, prior `layout/08-accounts.md`, proposal and journey audit. Prior findings below are reassessed only to the extent relevant to these account paths; reading their reports does not establish their execution at this revision.
- Fetched and read the [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md) before report prose. No ChatterBox tools were available.
- Host: **Maxis, Windows, Node v24.19.0**. No install, package suite, typecheck, build, dependency borrowing, server, DB, API, worker, browser or native workload was started. No subdelegation.
- Owned probe: `admin/e2e/finance-mock/code-round-2/08/audit.mjs`. It loads exact Git objects, strips TypeScript with Node's native API and executes pure modules in `vm.SourceTextModule`. It does not import product files or dependencies from either working tree. Desktop/mobile JSON is parsed selectively; image bytes are omitted from inspection output.
- Final external evidence: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\08-accounts\probe-results.json` and `probe-metadata.json`. **18 expectations: 4 pass, 14 fail; probe exit 1**, as expected for reproduced defects. These are expectations grouped into the findings below, not 14 independent defects.

Reproduce without installing dependencies:

```powershell
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/08/audit.mjs probe
```

`inventory` prints bounded node/field/action metadata, including authored YAML line numbers. The Node type-stripping and VM warnings concern experimental Node APIs; they are not product errors. The probe is opt-in and is not added to CI or a package test command.

## Approved comparison and execution boundary

The [journey audit, lines 11–26][journey] fixes the benchmark pins, names parent/child bookkeeping and currency-safe balances, and reserves identity/settings authority for existing Nessie. The [proposal, lines 36–43 and 75][proposal] separates source documents, ledger entries and payments and permits finite authored outcomes. The user's current brief additionally requires editable choices to have coherent frontend effects. A finite one-option replacement is valid; a free amount/name that is accepted and then ignored is a defect.

| Reference capability | Immutable implementation evidence | Application to this ownership |
| --- | --- | --- |
| Account field validation and child identity | [ez `AccountEditPageBase.ts:63–83,168–205`][ez-edit] checks required fields and creates/fills child account objects. | Account and child forms must produce or edit an identifiable local account, or expose only a finite reviewed choice. No account API is required here. |
| Save/cancel and list readback | [ez `EditDialog.vue:379–431`][ez-dialog] saves the actual account/subaccounts, retains the editor on error and cancels without saving; [account store:164–231][ez-list] updates the matching identity; [save:995–1045][ez-save] consumes the submitted account. | Compare local commit/checkpoint/readback behavior. RIO is not the bank-account CRUD reference. |
| Currency and linked transfer identity | [ez `TransactionEditPageBase.ts:276–309`][ez-currency] derives names/currencies from the transaction's account IDs; [transaction store:1214–1265][ez-transaction] saves the typed transaction and invalidates account/reconciliation/statistics readbacks. | A card payment is one linked transfer; an abandoned draft must not rewrite a different transfer. Full provider posting and server invalidation are excluded. |
| Active account choices | [ez account store:80–104][ez-visible] derives a visible single-account collection. | Nessie's stricter archive contract is authored in [archive confirmation:71–108][w-archive-confirm]: no new entries, history retained. ez hiding is not claimed equivalent to Nessie archival. |
| Reconciled time and later readback | [ez statement dialog:707–725][ez-reconcile] updates account reconciled time and publishes the result. | Nessie's manual match/lock design is its own authored extension. Its owning account cannot continue to advertise the completed six entries as unreconciled. |
| Evidence and payment remain separate | [RIO preview panel:23–41,72–77][rio-source] identifies the original by document/page IDs; [RIO invoice summary:47–60][rio-status] has separate document `status` and `paymentStatus`. | Account rows may lead to retained receipt/invoice evidence without adding cash. No RIO account ledger or transfer engine is inferred from these files. |

Both upstreams were **source-inspected only**. Their APIs, persistence, auth, imports, subscriptions, budgets, icon/customization controls, destructive account administration and other unapproved surfaces are not new Nessie requirements. Tax filing, payroll, real funds, provider calls and server persistence are deferred backend work, not findings here.

## Shared code path and recovery rules

These rules apply to **every row** of the coverage matrix:

1. **Field consumption.** [MockFields:11–34][fields] reads the local field value or authored default. `onChange` reaches [FinanceMockScreen:107–116][screen] and [setFinanceSearch:18–22][search]. Every assigned field is outside the search-ID map, so its only immediate mutation is `fields['<screen>:<node>'] = value`. No selected-team identity is stored in an account field.
2. **Commit/navigation.** [FinanceMockScreen:93–99][screen] invokes [applyFinanceCommand:9–33][transition]. Authored `set_state`/`toggle` mutations run before the receipt, ledger, business and report reducers. [FinanceRecords:13–31][records] has no account collection, balance-adjustment record or transfer collection. [form effects:5–32][form] has no save/discard checkpoint for any assigned account form. Thus unchanged form fields on re-entry do not establish saved record state.
3. **Readback.** [record projection:8–13][projection] applies the four named projectors; `boundProps`/`visibleNode` consume authored flags ([mock-types:42–57][types]). Account list rows use the same action callbacks through [FinanceRecordRows:19–50][rows]. Tabs use `runtime.navigate`; authored Back uses the actual header callback, not a guessed browser-history target ([MockNodes:108–113][nodes], [FinanceMockScreen:124–135][screen]).
4. **Normal reopening.** [FinancePage:16–24][page] resolves the route against the current session. The resolver has no account-lifecycle guard ([transition:36–39][transition], [ledger:54–62][ledger]). Draft fields survive ordinary route changes; completed flags persist until the admitted content context changes. See C08-007 for stale confirmations.
5. **Team reset, T.** [mock-store:12–21,29–36][store] recreates defaults, fields, savedFields and records and advances the epoch when the shared team's content generation changes. [team-content-context:20–48][team] includes API origin, person, organisation and team and retires the prior generation. **T applies to all 27 pages**, including the currently broken mutations. This is static proof of the local fence, not a live UOA/team-switch execution claim. Fictional Retail/view-only routes are separate authored scenario maps, not membership changes. No account route is advertised by the inspected read-only menu; direct-route authorization was not exercised.
6. **No irrelevant file/pager work.** None of these 27 pages owns a picker/download. Their links were followed to the correct record doors in source. The shared original viewer takes local blobs and closes on team retirement ([screen:75–84][screen], [AttachmentViewer:231–251][viewer]); the preview revokes object URLs ([LocalAttachmentPreview:14–25][local-preview]). File ownership beyond these account doors is not reapproved. Accounts/history/payment tables do not enter `financeListHome`, so no fake paging is introduced; generic list paging/search remains owned by [finance-search:6–31][search].

## Per-page functional coverage matrix

`S` = static source proof; `P` = pinned reducer/projection probe. `T` = the common selected-team reset above. Each linked page is the authored YAML at the **product target**, not the report worktree base. Desktop and phone field-ID sets match for all 27 pages; [finance-inventory:3–7][inventory] now uses the desktop financial body with phone context. This establishes code coverage, not responsive visual approval.

| Page / authored controls | Field/action consumption and local mutation | Ordinary readback, cancel/invalid/retry disposition | Comparison / finding |
| --- | --- | --- | --- |
| [account][w-account] | No inputs. `stat_737/738`, six rows `2567/2573/2579/2585/2591/2597`, tabs `740`; `766/767/768` open reconcile/import/edit. `main_archived` selects active `stack_4056` or retained `4061`; `4059/4060` open history/restore. | S: all six baseline rows reach their named records; imported/payment records can be prepended. P: balance stays £12,345.67 after adjustment/payment; completion still shows six unreconciled; report scope admits client income. Back → accounts. T. | ez ledger readback; C08-001/003/005/008. Existing 02-001, 02-005, 04-003. |
| [account_archive][w-archive] | No inputs. `809` reviews rent; `2304` opens replacement; `810` keeps active; none mutates archive flags. | S: Back → edit and Keep → account leave state unchanged. One dependent schedule is named. Existing-entry history is not moved. New-entry exclusion fails elsewhere. T. | Authored archive contract; C08-004. |
| [account_archive_confirm][w-archive-confirm] | `2310` atomically sets `main_archived=true`, `rent_replaced=true`; `2311` navigates without mutation. | P: active Main row disappears and rent detail becomes Reserve through authored conditions. S: Back → replacement; Keep → account; repeated accept just sets the same booleans. Cold/stale confirmation is not normalized. T. | ez active collection + authored replacement; C08-004/007. |
| [account_archive_replace][w-archive-replace] | `select_2306` has exactly one option, Reserve GBP. It is stored only as a field; `2308` opens confirmation. | S/P: the only offered selection agrees with the committed rent flag and review. Ignoring this singleton does not currently create a contradictory choice. Back → archive, no commit. T. | Finite authored outcome supported; no new finding for the singleton. |
| [account_archived_done][w-archived-done] | No inputs. `2315/2316/4048` open retained history/accounts/restore. Outcome text is unconditional. | S/P: follows valid archive correctly. After restore, reopening this same route still claims archived while active list shows Main. T. | Authored completed-state readback; C08-007. |
| [account_card][w-card] | No inputs. `stat_783/784` are fixed balance/limit; `section_792` opens Harbour expense; `793/794/795` open reconcile/payment/edit. | P: after payment, card remains −£685.20; after limit edit, still £5,000. Reopen/Back → accounts retains these contradictions. T. | ez card fields and transaction readback; C08-001/002. |
| [account_card_edit][w-card-edit] | Name `2908`, credit limit `2909` enter the field map; Save `2911` only navigates. Neither reducer nor projector consumes them. | P: Review card / 8000 saves to unchanged Company card / £5,000. S: Back is semantically identical to Save; unsaved values remain in the editor on reopen. No blank/invalid-limit gate. T. | ez save/cancel; C08-002. |
| [account_edit][w-edit] | Name `800`, parent `801` enter the field map; Save `803` only navigates. `804/805` open archive/adjustment. | P: renamed Main + parent None do not change detail/list/hierarchy. S: Back → account makes no checkpoint/discard; reopening retains the edited fields without a saved account. T. | ez account mutation/parent identity; C08-002. |
| [account_eur][w-eur] | No inputs. €2,300 stays original currency; cloud row `2327`, transfer row `778`, reconcile `779`, rates `780` have concrete doors. | S: baseline cloud/transfer retains EUR meaning. P: after abandoning a Company-card transfer review, the existing +€115 row opens a Company-card GBP detail. Back → accounts. T. | ez account-derived currency/record identity; C08-009, residual 02-008. |
| [account_history][w-history] | No inputs. Static chart `797` and four rows `table_2599`; `799`/Back → account. `balance_adjusted` prepends one row. | P: default adjustment row now exists. A later unsaved value changes it even after Cancel; reason/delta remain fixed and summary/chart remain baseline. T. | ez balance readback + authored dated correction; C08-003 / 02-005. |
| [account_locale][w-locale] | `select_1449` offers seven choices; only the field map changes. `1451` and Back → reporting preferences. | S: no i18n/UOA/existing settings mutation or formatting projection consumes selection. Reopen remembers only the select. Removed reviewer Czech-state shortcuts stay removed. T. | Existing Nessie settings authority; C08-006. |
| [account_new][w-new] | All six: name `727`, type `728`, parent `729`, currency `730`, opening balance `731`, date `732`. Create `735` only navigates to existing `account`; no account created. | P: Review USD is absent; blank name still opens Main. S: even untouched Cash/None/GBP/0 defaults reopen Bank/£12,345.67. Back → accounts leaves raw fields, no create/discard distinction. T. | ez add/readback/validation; C08-002. |
| [account_old_eur][w-old-eur] | No inputs. Archived/€0/history sentence; `2821` and Back → archived accounts. | S: no accidental mutation or restore control. Historical-entry readability has no supplied transaction doorway on this page and is not established by its sentence; no old-EUR transaction dataset was executed. T. | Archive readout supported; historical-content claim unverified, not counted as an invented ledger requirement. |
| [account_reserve][w-reserve] | No inputs. Fixed £0/no-transactions; `2818` and Back → accounts. | S/P: remains separate from Main; replacement changes future rent, not historical cash. No transaction is invented merely by replacing a schedule. Reserve availability for arbitrary new posting is incomplete. T. | Authored replacement readback; C08-004 eligibility boundary. |
| [account_restore][w-restore] | No inputs. `819` sets `old_cash_restored=true`; `820` and Back leave it unchanged. | P: restore adds active row, removes archived restore row; cancellation on an initially archived session has no mutation. S: generic transaction choices still cannot select restored Old cash. T. | ez active choices + authored restore; C08-004. |
| [accounts][w-accounts] | No fields. Parent `3359`, Main/card/EUR/Reserve rows; `6420` new, `724` archived, `725` rates. Conditions consume Main/Old-cash flags. | P: archive/restore list membership works. C08-002 creations/edits have no rows/readback; balances and unreconciled metadata are static. Account entry clears report scope, which is correct. T. | ez identity/list state; C08-001/002/003/005. |
| [accounts_archived][w-accounts-archived] | No fields. Old cash `817` conditional on not restored; Old EUR `2827`; Main `4046` conditional on archived. | P: correct row membership and retained history routes for Main/Old cash; restore notice changes. S: Back → accounts. No delete is fabricated. T. | Supported finite archive/restore state; C08-007 applies to stale destination routes. |
| [accounts_empty][w-empty] | No fields. `2262` opens new account; Back → `overview_empty`. | S: entry exists. P/S: Create cannot transition this empty scenario into a coherent newly configured account; it opens existing Studio Main instead. T. | ez account creation; C08-002. Empty-copy correctness is not creation behavior. |
| [balance_adjust][w-adjust] | Correct balance `823`, reason `824`; Record `826` sets only `balance_adjusted`; Cancel `827`/Back just navigate. | P: committed history changes from £12,340.67 to £12,000 after a later edit+Cancel. S: reason unused, delta always −£5, no money validation, repeat overwrites one projected row; account/list/report balance stays old. T. | Authored dated non-income correction; C08-003 / 02-005. |
| [business_accounts][w-business] | No fields. `child_created` swaps empty sentence/child `3352`; child balance is bound to `child_balance`. Add `3353` opens child form; Back → accounts. | P: default child flag shows a row. Name/opening edits never reach it; second create cannot add another identity. S: parent has no direct-posting action; currencies are not naively summed. T. | ez parent/child model; C08-002. |
| [card_payment][w-payment] | Amount `2913`, date `2914` stored only in fields; `2916` opens fixed review. | P: 50 or non-money input still reviews £100. S: date changes still become 4 Nov; Back → card retains unsaved fields. No invalid/retry state. T. | ez linked transfer semantics; C08-001. |
| [card_payment_recorded][w-payment-recorded] | No fields or mutations. `2925`/Back → card. Presentation removes implementation disclaimer and keeps claimed balances. | P: result has no backing transfer; card/list/report remain baseline. Reopening/repeating result cannot identify an already recorded decision. T. | One linked movement, not expense; C08-001. Copy-only part of 02-009 is fixed-by-code. |
| [card_payment_review][w-payment-review] | Fixed `table_2917`; Record `2919` only navigates; Edit `2920` and Back → payment. | P: amount choices ignored and movements remain empty. S: repeat accepts the same success again; no transfer ID or committed checkpoint. Edit retains input, but review does not use it. T. | ez transfer commit/readback; C08-001. |
| [child_account][w-child] | Bound `child_balance`; purchase `3366`, transactions `3367`, parent `3368`; Back → parent. | S: child-only doors exist. P: custom child name/opening not read back. Default authored purchase sets −£8 in shared child state; repeat/save behavior belongs to transaction ownership and is not generally validated here. T. | ez child-only posting; C08-002 for lost creation choices. |
| [child_account_new][w-child-new] | Name `3360`, singleton GBP `3362`, opening `3363`; Create `3364` only sets `child_created`. | P: Review child / 75 still becomes Studio cash / £0. S: blank/arbitrary amount passes; Back leaves fields; subsequent Create retains one existing child and prior balance instead of a distinct account. T. | ez child identity/opening value; C08-002. GBP-only choice itself is coherent. |
| [main_account_restore][w-main-restore] | `4050` sets only `main_archived=false`, retaining `rent_replaced`; Keep `4051`/Back → archived outcome without mutation. | P: valid restore keeps Reserve rent. On stale confirmation after restore, Keep archived shows archived result while the flag remains active. T. | Supported restore mutation, broken completed-step reopening; C08-007. |
| [old_cash_account][w-old-cash] | No fields. Restored £0 readout; `4055` and Back → accounts. | P: owning active row opens this route after restore. S: no new-posting door; Old cash not added to generic account selector. Historical-content access beyond this readout is unverified. T. | Authored restore eligibility; C08-004. No demand for invented historical entries. |

## Ranked findings

P1 indicates a completed or reviewed financial state contradicts the same local record or input. P2 indicates a narrower decision, summary or recovery gap. These are frontend severities; no production money loss is claimed.

### C08-001 — P1 — Card payment ignores amount/date and records no linked transfer

**New functional finding.** Related 02-009 covered the result's implementation copy, not the missing mutation.

- **Exact target path:** [card payment YAML:75–101][w-payment], `input_2913/2914`, `button_2916`; [review:71–116][w-payment-review], `table_2917`, `button_2919`; [result:76–94][w-payment-recorded], `paragraph_2923/2924`. `MockFields.tsx:13–34` writes fields, but neither [transition:9–33][transition] nor [ledger reducer:21–51][ledger] reads these IDs. `FinanceRecords:13–31` stores no card transfer. Card balance/limit are authored at [account_card:83–92][w-card].
- **Expected versus actual:** amount/date must determine the reviewed local linked payment, and accepting must retain that same transfer once. Setting £50 and a different date still reviews/records £100 on 4 November. Even default accept only navigates; no movement exists, Main stays £12,345.67 and card −£685.20 despite result claiming £12,245.67/−£585.20.
- **Executed probes:** `card-payment-consumes-amount`, `card-payment-commits-once`, `card-payment-invalid-input-stays-in-editor` fail. The latter accepts `not money` into the same success path. Date consumption and lack of committed checkpoint/repeat guard are static proof. A repeat currently repeats a false success; it does **not** currently duplicate money, because it records nothing.
- **Smallest frontend fix:** validate amount/date locally; checkpoint the reviewed values; commit one identified transfer with both account legs and derive account/list/report/result readbacks from it. Reopening a completed payment must identify the retained result. Keep principal out of expense and preserve the existing no-bank-instruction semantics.
- **Impact/limits:** Main, Company card, account balances report and transaction readback disagree in the same team. T resets all state; no cross-team/server/provider defect is asserted. No bank call is needed to fix this.

### C08-002 — P1 — Account and child forms save raw fields without creating or editing an account

**One new shared functional group**, covering create, edit and child variants rather than counting every dead field separately.

- **Exact target fields/actions:** [account_new:71–141][w-new] `727/728/729/730/731/732 → 735`; [account_edit:71–122][w-edit] `800/801 → 803`; [account_card_edit:71–95][w-card-edit] `2908/2909 → 2911`; [child_account_new:71–106][w-child-new] `3360/3362/3363 → 3364`. [Form effects:5–32][form] have no relevant save/discard entries; [records:13–31][records] has no account identity/state. The receipt/business/report reducers likewise have no consumers for these field/action IDs.
- **Expected versus actual:** name/type/parent/currency/opening/date need coherent local create/readback; edited name/parent/limit need a saved record; child creation needs a child identity. Actual Create account simply opens existing Main. Even untouched defaults Cash/None/£0 become existing Bank/£12,345.67. USD, type and balance-date selections have no effect. Renaming Main or choosing None leaves name/hierarchy untouched; card limit 8000 still reads £5,000. Child Review child/75 becomes Studio cash/£0. `child_created=true` gives a finite default row, but does not consume free name/opening choices or create a second child.
- **Executed probes:** `new-account-consumes-name`, `new-account-blank-name-rejected`, `account-edit-readback`, `card-account-edit-readback`, `child-account-consumes-fields` fail. Other fields' non-consumption follows the complete shared handler/reducer trace. An empty name succeeds; no monetary precision/date validation or field error path exists for these forms.
- **Recovery:** Save and Back have the same record effect: none. Both leave edited field text in memory, so reopening the editor misleadingly looks saved while the ordinary list/detail remains old. No account checkpoint is restored. Repeated child Create leaves one old child and its prior balance.
- **Smallest frontend fix:** one local account record model keyed by identity, with draft/checkpoint semantics shared by these forms and the list/detail/selectors. Consume the supported fields, validate only local required/money/date constraints, retain opening balance as opening balance rather than income, and commit/discard explicitly. A deliberately finite authored branch is acceptable only if the free inputs no longer promise unsupported results.
- **Impact/limits:** empty-team setup, parent/child readback, card limits, posting selectors and balances are affected. Do not add a new settings/backend/identity service or invent mixed-currency totals. T remains the state boundary.

### C08-003 — P1 — A cancelled adjustment edit rewrites recorded history

**Residual of 02-005, not a new independent count.** Its original missing-row symptom is fixed-by-code, but the new row is not a saved record.

- **Exact target:** [balance_adjust:75–117][w-adjust], `input_823/824`, Record `826`, Cancel `827`; [ledger:24–32,92–95][ledger]. Record sets a boolean; projection reads `financeField(session, 'balance_adjust', 'input_823', ...)` every render. The date/reason/delta string is always `4 Nov 2026 · opening cash discrepancy adjustment −£5.00`. Reason `824` is never read; [account:88–98][w-account] and balances report remain fixed.
- **Deterministic path:** record default £12,340.67 → history shows a new −£5 row → reopen adjustment → enter 12000 → Cancel → history now says £12,000, still labelled −£5. No second Record is needed. `balance-adjustment-checkpoint` reproduces this against the target modules.
- **Expected:** committed history survives cancel; the reason, signed change, balance and owning summaries agree. Actual history derives from a mutable draft, and repeated Records can only replace that same projected row. Invalid text can also become the closing-balance string without rejection; this last path is static proof.
- **Smallest frontend fix:** commit an immutable local dated adjustment containing before/after balances, signed delta and reason; derive summary/history/report values from that record. Keep an independent draft that Cancel restores. Use currency-appropriate decimal arithmetic/validation. Keep adjustment separate from income/spending.
- **Impact/limits:** Main account, history and balance report contradict one another. Static chart remains the old four-point series; no chart-generation or tax backend is requested. Severity rises from the earlier P2 missing-row issue because cancelling now mutates the apparent committed history.

### C08-004 — P1 — Archive/restore membership does not control new-entry eligibility

**New functional finding; the fixed archive/restore flags are credited separately.**

- **Exact contract:** [archive:71–84][w-archive] and [confirmation:71–108][w-archive-confirm] promise no new entries; [restore:71–103][w-restore] promises acceptance again. `main_archived` drives account visibility, but [record projection][projection] contains no account-option projection. [transaction_new.yaml:93–107][w-transaction-new], `select_619`, always offers/defaults Main GBP; [transfer_new.yaml:77–92][w-transfer-new], `select_677`, always offers Main as source. The action/reducer has no archived-account guard.
- **Executed path:** archive through `2310` → enter Transactions → New transaction. `archived-account-unavailable-for-new-posting` fails: `select_619.options` still includes `Main account · GBP`. Static continuation through Save goes to an ordinary Main-account transaction while archive result says new entries disabled.
- **Recovery gap:** restoring Old cash changes list membership, but no transaction/account picker gains Old cash and its detail offers only Back. Reserve has the same generic-selector omission. This is a reachability/choice issue, not permission to invent historical cash or a server posting API.
- **Smallest frontend fix:** derive eligible posting account choices from the same local account identities/status as archive/restore, with selected-account fallback and commit validation. Retain existing historical record/account references. Keep Reserve rent replacement and restore's retained-history semantics.
- **Impact/limits:** transaction, transfer and other new-entry forms need the shared eligibility boundary. The existing rent detail/new-schedule replacement branch already uses Reserve and must be preserved; it is not another missing-schedule finding. No UOA authority is changed.

### C08-005 — P2 — Completed November still counts as six unreconciled entries on Accounts

**Residual of 02-001, not a duplicate reconciliation finding.**

- **Exact target:** [account:88–103][w-account] `stat_738`, and [accounts:117–159][w-accounts] `text_2791` remain hard-coded six. [ledger:24–47,84–90][ledger] sets `november_reconciled` and projects a reconciled badge/list state, but never updates these owning account summaries. [ledger:57–59][ledger] now gates the ordinary expense editor, which is fixed-by-code for that prior symptom.
- **Probe:** select the remaining refund, run real `reconcile_ready:button_869`, inspect Account. `reconciliation-account-summary` fails: the completed account still displays six not reconciled. This does not inject a fake completion flag; it executes the reducer action after a valid selected set.
- **Smallest frontend fix:** derive the account count and list metadata from the same completed local match set, and reverse them when reconciliation is explicitly reopened. Clicking the count should reopen a consistent statement/match state.
- **Impact/limits:** account home and account list contradict completed November. Other reconciliation pages/edge selections remain the reconciliation reviewer's scope; no real bank statement or server lock was tested.

### C08-006 — P2 — The language selector has no language or formatting effect

**New functional finding about the dead control, not a demand for another settings store.**

- **Exact target:** Reporting preferences `button_1446` opens [account_locale:71–105][w-locale]. `select_1449` offers seven languages; `paragraph_2436` says the choice changes Nessie labels and number formats. [MockFields:23–25][fields] and [setFinanceSearch:18–22][search] write only the local field. `button_1451` navigates; no consumer calls the existing locale owner. [financeMoney:87–89][records] always formats en-GB, and shell labels use the existing i18n context, not this field.
- **Deterministic static path:** choose Čeština → Return to Finance → revisit. Only the select remembers Čeština; neither the account/report formatting nor the actual Nessie language follows. This path was source-traced, not browser-executed.
- **Smallest frontend fix:** make Open account language reach the existing Nessie language owner and return through the shared navigation framework. If a finite authored preview is deliberately retained, constrain and project it honestly without creating a parallel identity/settings authority. Do not restore removed reviewer-state controls or change the approved imported English financial copy.
- **Impact/limits:** misleading personal-setting choice inside Finance. Existing UOA language mutation/SSO and all seven rendered locales remain unverified.

### C08-007 — P2 — A completed restore can reopen an archived result for an active account

**New functional recovery finding, related to L08-003's requested dialog/Back lifecycle.**

- **Exact target:** [main_account_restore:77–98][w-main-restore], `4050/4051`; [account_archived_done:71–113][w-archived-done] has unconditional archived text. [FinancePage:19–24][page] and [transition:36–39][transition] pass both routes through unchanged regardless of `main_archived`.
- **Path:** archive Main → Restore → accept → Main is active. Re-enter the previous restore confirmation through retained navigation/direct supported URL → Keep archived. The action only navigates to `account_archived_done`; it does not archive. That screen says archived while `main_archived=false` and Accounts lists Main as active. `completed-restore-normalizes-old-confirmation` executes this stale-confirmation path; actual browser Back was not driven.
- **Smallest frontend fix:** normalize account lifecycle routes against the saved account status, including cold/stale confirmation and success routes. A completed restore should reopen its active account, while a genuinely pending Keep archived remains non-mutating. Preserve authored Back and the one navigation framework.
- **Impact/limits:** restore/archive outcomes can disagree after reopening finished steps. Repeated booleans alone do not lose history; the defect is the presented status and recovery decision. No new server logic is needed.

### C08-008 — P2 — Office supplies scope admits new client income

**Residual of 04-003, reported once under that existing ID.**

- **Exact target:** [business-record:15–20][business-code] adds `oak013`, category Client income; [ledger:65–68,126–127][ledger] prepends it to Account; [report-record:94–103][report-code] excludes authored rows by route whitelist `transaction/refund/main_refund`, not by record category/date/account. Synthetic movements all use `transaction`, so client income passes. Authored source doorway is [report_categories:164, section_2756][w-category-sources]; owning readback is `account`.
- **Executed path:** `payment_review_013:button_2929` creates the new £300 client payment → category report → Office supplies. `category-scope-excludes-new-client-income` fails: account shows Oak & Co / Client income / £300 beside the £83.40 Office supplies scope caption.
- **Smallest frontend fix:** apply the actual scope predicate to local movement identities, not generic destination routes; keep the same shared account/transaction presentation and clear scope at ordinary Accounts entry. Do not create a second report/list implementation.
- **Impact/limits:** every newly retained movement using the generic transaction detail can contaminate this source list. The static three-row default scope is improved; arbitrary report calculations/backend analysis are not demanded.

### C08-009 — P1 — An abandoned card-transfer draft rewrites an existing Euro-account transfer

**Residual of 02-008, not another count for the already repaired GBP destination label.**

- **Exact target:** [ledger:49–50,72–75,96–105][ledger] writes session-global `transfer_card` at Review and uses it for all subsequent `transfer` projections. It also reads amount/fee from the live `transfer_new` draft. [account_eur:124–160][w-eur], `section_778`, remains the existing 31 October +€115 linked-transfer door; [transfer:76–130][w-transfer], `table_694` and `button_698`, are rewritten to Company card when the global flag is true.
- **Executed path:** new transfer → choose Company card GBP → Review → Edit amounts → authored Back to Transactions, abandoning the draft → Accounts → Euro account → existing Transfer from Main account. `transfer-card-review-uses-card` passes, crediting the narrow 02-008 repair. `abandoned-card-transfer-does-not-rewrite-euro-record` fails: Euro row still says +€115 but detail now says Company card +£100 and its destination button opens Company card. No transfer was recorded.
- **Expected:** a draft's destination/amount must not become the identity of an existing record. Cancelling/reopening must preserve the original transfer's EUR legs and date.
- **Smallest frontend fix:** separate the transfer draft/review from identified committed transfer records; use the selected row's transfer ID for detail and account doors. Commit/discard at the explicit action, with local validation and the same-currency amount constraint. Retain the correct Company-card review already implemented.
- **Impact/limits:** Euro-account history, generic transfer detail and account-return actions are affected within the current team. T resets the leak; this is not a cross-team or provider transfer claim. Other transfer-editor semantics belong to the transaction review.

## Existing findings disposition and supported code

| Prior item | Target disposition for this ownership |
| --- | --- |
| 02-001 | **Partly fixed-by-code, still broken:** badge, statement-list projection and ordinary locked-editor destination now use `november_reconciled`; account count/list metadata do not. C08-005. Browser recovery beyond the probe remains unverified. |
| 02-005 | **Original missing row fixed-by-code, still broken:** default dated row now projects; cancelled edits mutate it, reason/delta and owning balance disagree. C08-003. Do not close on row presence alone. |
| 02-008 | **Narrow GBP destination fixed-by-code and probe; still broken:** Company-card review now uses GBP/card, but its session-global draft contaminates existing EUR transfer readback. C08-009. |
| 02-009 | **Account-result copy fixed-by-code:** presentation replaces the baseline-sample disclaimer. This provides no functional closure for C08-001. Broader evidence/import copy was not re-executed. |
| 03-008 | **Local movement insertion fixed-by-code for the named new supplier payment:** `power-sp224b` is retained/prepended. Full supplier/allocation completion remains the business reviewer's scope. Its account-summary side still shares the static balance limitation; no extra independent finding is counted. |
| 04-003 | **Default route filtering improved; still broken after local mutations:** route-based scope admits synthetic client income. C08-008. |
| L08-001 | **Fixed-by-code:** `MockNodes:32–35` maps danger to `admin-button-danger`. Shared confirmation/dialog execution and visual treatment remain unverified. |
| L08-002 | **Fixed-by-code:** `finance-navigation:10–14` assigns both restored-account routes to Accounts; sidebar consumes it. No rendered selected-state approval. |
| L08-003 | **Still unimplemented in the inspected account renderer:** all account steps remain pages. Layout migration is outside this functional review; C08-007 identifies a concrete lifecycle issue it must preserve/fix. |
| L08-004 | **Shared controls adopted by code:** FormField/Input/Select and semantic action classes/FormActions are present. Financial validation and save semantics are not established by that adoption; C08-001/002/003. Rendered geometry/focus unverified. |
| L08-005 | **Partly fixed-by-code:** canonical desktop tables, numeric alignment and shared narrow stacking now render through DataTable. No visual approval and no claim that static table numbers are functional results. |
| L08-006 | **Record renderer consolidation fixed-by-code:** account groups route through FinanceRecordRows/RowList. Financial projections still have the findings above; keyboard/touch browser operation unverified. |
| L08-007 | **Still open by code:** chart uses the same `max-h-[600px] w-full object-contain` image rendering at `MockNodes:135–136`. No layout-only finding is re-counted here. |

Verified-by-code support includes the real Accounts/new/edit/history/reconcile/payment/parent/child doorways; initial original-currency balances; separate receipt/payment links; no naive GBP/EUR parent total; archive's Main-row retirement and Reserve rent replacement; restore's retained replacement and Old-cash active/archived row change; danger styling; shared fields/rows/Help and superuser feature flag wiring. Four executed positive expectations cover Reserve replacement, restore retaining it, Old-cash membership and Company-card review identity. They do not establish the broken form/record semantics.

The selected-team reset, superuser rollout and read-only scenario menu were source-traced without altering them. No new UOA identity authority, global reset, review selector, mock disclaimer, catalog, duplicated CRM/login/subscription/settings surface or provider behavior is proposed. Only this report and its owned probe are changed. The coordinator owns fixes, relevant headless user-flow verification, integration and delivery.

## Immutable source references

[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L11-L26
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L36-L75
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L11-L34
[screen]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L62-L151
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L6-L31
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L39
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L89
[form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[types]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-types.ts#L42-L57
[rows]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordRows.tsx#L19-L50
[nodes]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockNodes.tsx#L32-L136
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L16-L24
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L21-L140
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L36
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L20-L48
[viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L231-L251
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[business-code]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L15-L20
[report-code]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L94-L103
[ez-edit]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/AccountEditPageBase.ts#L63-L205
[ez-dialog]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/EditDialog.vue#L379-L431
[ez-list]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/account.ts#L164-L231
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/account.ts#L995-L1045
[ez-currency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L276-L309
[ez-transaction]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214-L1265
[ez-visible]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/account.ts#L80-L104
[ez-reconcile]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L707-L725
[rio-source]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L23-L77
[rio-status]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L47-L60
[w-account]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account.yaml#L71-L418
[w-archive]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_archive.yaml#L71-L115
[w-archive-confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_archive_confirm.yaml#L71-L108
[w-archive-replace]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_archive_replace.yaml#L71-L94
[w-archived-done]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_archived_done.yaml#L71-L113
[w-card]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_card.yaml#L71-L167
[w-card-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_card_edit.yaml#L71-L95
[w-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_edit.yaml#L71-L122
[w-eur]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_eur.yaml#L71-L185
[w-history]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_history.yaml#L71-L102
[w-locale]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_locale.yaml#L71-L105
[w-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_new.yaml#L71-L141
[w-old-eur]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_old_eur.yaml#L71-L88
[w-reserve]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_reserve.yaml#L71-L93
[w-restore]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/account_restore.yaml#L71-L103
[w-accounts]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/accounts.yaml#L71-L338
[w-accounts-archived]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/accounts_archived.yaml#L71-L202
[w-empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/accounts_empty.yaml#L71-L83
[w-adjust]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/balance_adjust.yaml#L71-L117
[w-business]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/business_accounts.yaml#L71-L138
[w-payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/card_payment.yaml#L71-L101
[w-payment-recorded]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/card_payment_recorded.yaml#L71-L94
[w-payment-review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/card_payment_review.yaml#L71-L116
[w-child]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/child_account.yaml#L71-L112
[w-child-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/child_account_new.yaml#L71-L106
[w-main-restore]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/main_account_restore.yaml#L71-L98
[w-old-cash]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/old_cash_account.yaml#L71-L92
[w-transaction-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transaction_new.yaml#L93-L107
[w-transfer-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transfer_new.yaml#L77-L92
[w-transfer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/transfer.yaml#L76-L130
[w-category-sources]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/report_categories.yaml#L164-L200
