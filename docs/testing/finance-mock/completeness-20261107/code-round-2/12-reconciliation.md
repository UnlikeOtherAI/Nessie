# Reconciliation functional code review — round 2, group 12

Seven functional findings remain at the requested target. The default Main-account
finish/list/edit-lock path is repaired, and matching totals now consume the six
checkboxes. The remaining failures concern ignored setup, editable completed
decisions, wrong linked records, stale ledger inputs, forgotten card/EUR completion,
contradictory progress readback and missing reopen history. These are local frontend
semantics; none requires a financial backend.

## Ownership and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-50762682`.
- Branch: `t3/finance-code-comparison-review`.
- Starting/report base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Exact product target: `2b95de5b0118f879d9f94ef9ac20a95d52c14790`, branch
  `fix/finance-completeness-20261107`. All product reads used immutable
  `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`.
  The report worktree's product files and newer coordinator working files were not
  substituted for that target. No checkout was created, switched, reset or pulled.
- Upstream pins: RIO `8ab43b823902270d9e891396360b607b0309c3e1` from the supplied
  read-only local repository; ezBookkeeping
  `ec335702d633074e8963a9a7e81123c910d73992` from the supplied read-only bare cache.
  Neither upstream was executed. The proposal's older RIO pin was not used.
- Consulted target AGENTS, Finance mock guide, delivery ledger, the four original
  benchmark reports, group-12's prior layout report, original proposal/journey audit,
  authored desktop/phone sources, navigation guidance and testing standard. Fetched
  and applied the internal Unslop skill before composing this report.
- **Static proof** means traced source/handler/projection. **Executed probe** means
  Node `v24.19.0` on Windows Maxis executed pure reducers/projections exported with
  `git show` from the exact target. Neither label means browser operation.
- Owned probe: `admin/e2e/finance-mock/code-round-2/12/probe.mjs`. It reads the pin,
  exports only its small source dependency closure outside Git, uses Node's built-in
  TypeScript support and loads no repository dependencies. It never imports mutable
  coordinator files. It records 27 observations: 7 supported expectations and 20
  contradictory observations grouped into the seven findings below. These are not
  20 independent defects or a browser-test pass count. Exit 0 means the observations
  were collected; the JSON explicitly retains each failed expectation.
- External evidence:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\12-reconciliation\probe\results.json`.
  Source extracts and the selective authored inventory are under the same group-12
  external root. Only this report and its owned probe are committed.
- No install, package suite, build/typecheck, database, API/worker/native process,
  browser/server, screenshot sweep, provider, live SSO or model was run. No helper
  remains running. No product/generated data, shared documentation or upstream cache
  was changed. No delegation, PR, merge or watch was started.

## Comparison contract and shared execution path

The approved [proposal, lines 18–43][proposal] separates original evidence,
transactions, invoice allocations and reconciliation. The [journey audit,
lines 10–28 and 35–54][journey] maps ezBookkeeping's ledger/reconciliation and
RIO's evidence to Nessie's authored surfaces, including locked-period correction.
The finite default examples remain valid. Freely editable statement dates, balances
and selections still need truthful local results or an explicit local refusal.

| Reference capability | Immutable implementation evidence, inspected rather than executed | Relevance and limit |
| --- | --- | --- |
| Account, date range and currency scope | ez `ReconciliationStatementDialog.vue:527–560` passes the chosen account/start/end into the statement read and handles failure; `ReconciliationStatementPageBase.ts:78–96,124–176` derives account currency, cutoff and balances. [Dialog][ez-open], [base][ez-base] | Setup must identify the account and statement being reviewed. Nessie need not copy server reads or charts. |
| Statement rows refer to the actual transaction; changes refresh results | ez `ReconciliationStatementDialog.vue:595–608,686–704` opens add/edit with account or transaction ID and reloads afterward. [Implementation][ez-edit] | Reconciliation must consume the same locally edited/deleted record. A static second financial copy is insufficient. |
| Finish updates account reconciliation state | ez `ReconciliationStatementDialog.vue:707–726` updates that account's last-reconciled time, emits the result and handles failure. [Implementation][ez-finish] | Supports retained completion and account readback. It does not establish Nessie's exact per-entry selection, reopen-reason or locked-period design; those are authored additions. |
| Monetary calculations and liability signs | ez `ReconciliationStatementPageBase.ts:140–176` uses decimal add/subtract and liability sign handling; dialog `:611–673` validates and derives a chosen closing-balance adjustment. [Base][ez-base], [adjustment][ez-adjust] | Nessie can calculate local minor-unit totals. This review does not request ez's automatic balance-adjustment transaction or a posting API. |
| Exact original evidence | RIO `ReceiptPreviewPanel.tsx:13–41,72–85,110–130` selects document/page URLs and downloads that page. [Implementation][rio-evidence] | RIO provides the evidence benchmark, not bank reconciliation. No RIO reconciliation screen or bank-matching engine is claimed. |

The target call chain is [FinancePage.tsx:16–24][page] →
[FinanceMockScreen.tsx:61–68,92–115][screen] →
[finance-transition.ts:9–34][transition] → the four record reducers, then
[finance-record-presentation.ts:8–13][presentation]. Fields use
[MockFields.tsx:13–34][fields] → `setFinanceSearch`, whose non-search branch
stores `${screen}:${id}` ([finance-search.ts:18–22][search]). That is immediate
draft retention, not a committed financial record. `applyMockFormAction` has no
reconciliation save/discard scope ([mock-form-state.ts:5–32][forms]).
The reconciliation arithmetic, flags, route guards and projections cited below
are all in [ledger-record.ts:14–136][ledger]; local record shape is
[finance-records.ts:13–35][records].

Desktop financial bodies are also the phone bodies; only the authored phone context
is substituted ([finance-inventory.ts:3–7][inventory]). All 15 desktop/phone pairs
have the same financial field IDs, confirmed by the probe. The table below therefore
covers each assigned page on both widths without treating a phone label as a second
implementation. Header Back is the actual authored action, passed to ScreenHeader
at `FinanceMockScreen.tsx:124–139`; contextual Switch team and Finance menu retain
the shared navigation adapters. No new or competing navigation is proposed.

**Team reset, applicable to every row:** `mock-store.ts:12–21,24–31` recreates
fields, saved fields, records and state when admitted content generation changes;
the epoch changes too. [Store][store] and [team-content-context.ts:30–48][team]
provide static proof of reset on actual selected-team retirement. This was not
executed as a live UOA/team operation. Fictional scenario routes are not proof of
real membership. Section rollout still requires superuser through
`section-feature-flags.ts:4–10`; no access rule or identity authority is changed.
Read-only scenario deep links and shared assistant/WebMCP were not browser-tested.

## Every assigned page: functional code coverage

**Verdicts:** supported means the specified code path works within local scope;
partial means a working action has contradictory consumers; broken means the
advertised mutation or recovery is absent. Every row inherits the team-reset
disposition above. None is visual approval. Authored references are pinned to the
target; body IDs also identify the corresponding `m_` page's canonical controls.

| Page / authored capability | Fields and actions actually consumed | Local mutation and ordinary readback | Cancel, Back, invalid/retry and disposition | Findings |
| --- | --- | --- | --- | --- |
| `reconcile` — [setup YAML:77–124][wf-setup]; ez account/date scope | `input_829` date and `input_830` GBP balance only enter `fields`; `upload_832` stores selected filenames. `button_834` navigates to matching; `button_835` to import. | No statement object, date cutoff, closing balance or original relation is committed. Matching still uses £12,345.67; returning to setup retains draft strings. | Back → account; no separate Discard. Empty date and `not-a-number` still proceed. Import is a real doorway but does not bind its later result to a new reconciliation. **Broken setup semantics.** Filename-only upload is a stated limitation below. | C12-001, C12-004 |
| `reconcile_card` — [YAML:75–95][wf-card]; ez currency/liability scope | `input_1854` date, `input_1855` signed GBP balance only stored; `button_1856` only navigates. | Review always reads −685.20 GBP and zero difference irrespective of input. | Back → Company card; re-entry retains draft. Invalid/empty input has no rejection. **Broken.** | C12-001, C12-005 |
| `reconcile_card_ready` — [YAML:71–83][wf-card-ready]; ez retained finish | No fields; `button_1858` opens `statement_card`. | Session before/after finish is byte-for-byte equal in the probe. No card completion or selected date/balance is recorded. | Back → card setup. Finish can repeat; account's Reconcile statement restarts setup and has no completed-statement doorway. **Broken completion retention.** | C12-001, C12-005 |
| `reconcile_difference` — [YAML:71–166][wf-difference]; authored mismatch recovery | Candidate `section_1839` opens `main_refund`; `button_1840` forces refund checkbox true, checks remaining difference and either opens ready or returns to matching. `button_1841` opens setup; `button_1842` opens New transaction. | Matching guard works. Investigation title/warning/candidate remain £24.60 even for other unchecked entries. Correct balance cannot change its consumer; Save transaction does not create a missing entry. | Back → matching; refund's Back to matching preserves selections. Nonzero guarded retry returns with no error explaining refusal. **Partial default refund path; other offered repairs broken.** | C12-001, C12-004, C12-006 |
| `reconcile_eur` — [YAML:75–95][wf-eur]; ez account currency scope | `input_1845` date, `input_1846` EUR balance only stored; `button_1847` only navigates. | Review always says 2300.00 EUR and zero difference. Original currency label is preserved, but edited values are ignored. | Back → Euro account. Invalid/empty setup proceeds; re-entry retains the unused draft. **Broken.** | C12-001, C12-005 |
| `reconcile_eur_ready` — [YAML:71–83][wf-eur-ready]; ez retained finish | No fields; `button_1849` opens `statement_eur`. | No session mutation; no durable-in-tab completed Euro statement or cutoff. | Back → EUR setup; after finish account's Reconcile reopens setup. Repeat is navigation, not a second recorded statement. **Broken retention.** | C12-001, C12-005 |
| `reconcile_match` — [YAML:78–166][wf-match]; authored per-entry extension | All six IDs consumed: `checkbox_2646` rent −800, `_2647` invoice cash +450, `_2648` refund +24.60, `_2649` OfficeLab −120, `_2650` refund +12, `_2651` Power −100. Each stores a boolean string. `button_2652` selects `_2648` then checks net difference; `_2653` opens paused; `_2654` opens investigation. | `matchDifference` recomputes totals from the booleans and fixed amount array. Pause/resume retains choices. Neither record changes nor completed/read-only status affect available inputs; other readers remain static. | Back → setup. Invalid completion is blocked but returns without feedback. Completed statement review reopens this writable editor without a confirmed reopen. **Partial.** | C12-002, C12-004, C12-006; residual 02-007 |
| `reconcile_paused` — [YAML:71–99][wf-paused]; authored saved-progress extension | No fields. `_861` continues matching; `_862` and header Back return account. Save was immediate field retention; no extra checkpoint is written. | In-tab selection does survive Continue, account navigation and normal revisit. It does not make the owning statement summary reflect that selection. | Continue after a changed selection works; no discard/revert affordance exists or is invented here. After completed-review Save later it falsely says not yet reconciled while the list remains Reconciled. **Partial.** | C12-002, C12-006 |
| `reconcile_ready` — [YAML:78–121][wf-ready]; ez finish + authored six-entry confirmation | No fields. `_869` sets `november_reconciled` true unless fixed-array difference is nonzero, then resets false/returns matching. `_870` and Back review matching. | Default completion updates November list route/status and OfficeLab edit lock. Repeated finish creates no extra movement. Values/date/count are authored constants, independent of setup and ledger mutations. | Guard/refusal works for unchecked rent; review is writable even after completion. Another-statement flow reuses this same decision. **Partial.** | C12-001, C12-002, C12-004, C12-006; partially fixes 02-001/007 |
| `reconcile_reopen` — [YAML:71–116][wf-reopen]; authored locked-period/history extension | `input_902` only stores a draft reason. `_903` clears November flag/opens matching; `_3237` clears flag/opens OfficeLab edit; `_904` leaves flag/opens statement. | Explicit unlock works; Keep preserves completion. No event records previous close, actor, time or reason. All prior selections remain true after reopening, but list returns to £24.60 unmatched. | Header Back → locked transaction. Keep does not commit the reason, correctly; neither confirmed branch commits it either. No local reason/history validation or recovery output. **Partial unlock; broken history.** | C12-004, C12-006, C12-007 |
| `statement` — [YAML:71–335][wf-statement]; ez statement transaction identity | No fields. All six rows route: rent → `rent_transaction`; Oak → `invoice_payment`; Paper Depot → `main_refund`; OfficeLab → `transaction`; OfficeLab refund → `refund`; Power → `power_payment`. `_2639` reviews matching; `_2640` opens locked correction. | Baseline values/signs agree with the authored six-entry ledger. OfficeLab row does not clear ambient movement ID; amounts/membership remain static after edit/delete. Badge always says Reconciled, even if a caller reaches it after a reopened statement. | Header Back → statements. Linked pages retain their authored Back destinations; Paper Depot's Back to matching also reaches the writable completed step. Correction doorway exists. **Partial; entry identity and completed-review safety broken.** | C12-002, C12-003, C12-004, C12-006 |
| `statement_card` — [YAML:71–89][wf-statement-card]; ez account-specific completion | No fields; `_1861`/header Back return Company card. | Fixed Reconciled/−685.20 GBP/3 Nov summary, irrespective of completion/setup. No ordinary account link reopens it after leaving. | No extra entries or correction controls are authored here; their absence is not a new demand. Existing summary must at least retain its actual decision. **Broken retention; currency/sign preserved.** | C12-001, C12-005 |
| `statement_eur` — [YAML:71–89][wf-statement-eur]; ez account-specific completion | No fields; `_1852`/header Back return Euro account. | Fixed Reconciled/2300.00 EUR/3 Nov; no retained decision or normal reopen doorway. | Same finite summary boundary as card. **Broken retention; original currency preserved.** | C12-001, C12-005 |
| `statement_october` — [YAML:71–159][wf-october]; ez historical transaction IDs | No fields. `section_2726` opens `income_saved`; `section_2732` opens `transfer`. Header Back → statements. | Recent +£300 income and −£102.50 transfer/fee slice explains that earlier October entries also contribute to £12,879.07. Income is a static finite detail. Transfer readback can be replaced by unrelated mutable transfer-form state. | Original authored Back from both details goes Transactions; this review does not replace it. Existing transfer edit/review state must not alter a historical row without saving that record. **Partial.** | C12-003 |
| `statements` — [YAML:48–153][wf-statements]; ez completion/account readback | No fields. `section_2937` resumes matching before finish and is projected to statement after finish; `section_2738` opens October. Header `_6713` opens another setup; Back → account. | Default finish updates November status and destination. Paused/reopened summaries remain fixed; another setup shares November fields/selections/flag instead of identifying a distinct statement. | Resume preserves checkbox drafts. New statement has no fresh/cancellable statement scope. No paging/filter controls are authored or needed for these two records. **Partial.** | C12-001, C12-006; partial fix of 02-001 |

## Ranked findings

### C12-001 — P1 — Statement setup accepts values it never reviews or reconciles

**Static proof and executed probe.** `MockFields.tsx:13–14,31–34` accepts values;
`finance-search.ts:18–22` stores them. `ledger-record.ts:14–19,21–51,106–109`
never reads any of the six setup field IDs. Its baseline £12,345.67 remains fixed.
Ready/card/EUR/statement date and balance strings remain authored constants. The
authored fields/actions are [Main setup][wf-setup], [card setup][wf-card] and
[EUR setup][wf-eur]. This is not a limitation inherited from ez's account/date
scope; [ez passes those choices into its actual statement read][ez-open].

**Failure:** enter `2026-11-04` and `1.00` in each setup, then Continue. Main
reviews £12,345.67; card says both balances −685.20 GBP/difference zero; Euro
says both 2300.00 EUR/difference zero. Empty date plus `not-a-number` also advances.
Probe observations `*-setup-consumption` and `*-invalid-setup` pin all three paths.
Correct statement balance from investigation cannot repair a difference.

The same missing statement identity affects Statements → Reconcile another
statement: after finishing November, matching reopens with all six selected,
zero difference and `november_reconciled=true`; edited setup cannot create a
different statement. Probe `another-statement-reuses-completed-scope`.

**Smallest frontend fix:** commit an account/currency/date/balance draft into one
local statement, validate a real date and finite currency-precision amount, and
derive cutoff, review and result from it. A finite authored outcome may instead
refuse unsupported setup values explicitly. Give “another” a separate draft or
explicitly resume the existing statement; preserve the old completed record until
confirmation. Use shared field errors and scope cancel/back to the draft.

**Impact/scope:** all three accounts and their review/results, plus mismatch repair
and Statements creation. Local data only; no statement parser, FX/provider or
backend is needed. New functional finding; related L12-003 covered shared fields,
not their consumption. Do not count the three account instances as three findings.

### C12-002 — P1 — Reviewing a completed statement permits edits without reopening

**Static proof and executed probe.** `statement` `button_2639`
([YAML:318–325][wf-statement]) and the refund's Back to matching open the same
editor. `ledgerDestination`, `ledger-record.ts:54–62`, only gates
`transaction_edit`; it does not protect matching. `MockFields.tsx:17–19` has no
completed/read-only mode; `button_2653` has no reducer mutation.

**Failure:** finish November → Review matched entries → uncheck rent → Save and
finish later. Difference becomes −£800, paused says the statement is not yet
reconciled, but `november_reconciled` stays true and Statements still says
Reconciled. Returning to account or reopening the statement preserves that
contradiction. Probe `completed-review-bypasses-reopen`.

**Expected/fix:** completed selection is a snapshot. Reuse the matching surface in
read-only mode for review, or send attempted changes through the existing reopen
confirmation before allowing mutation. The confirmed reopen must retain its old
snapshot and history. Do not merely clear the flag on the first checkbox click:
that silently bypasses the person's explicit Keep/Reopen decision.

**Impact/scope:** Main statement/list, account status and correction lock. Local
frontend lifecycle, not backend locking. Residual/extension of **02-001**; no
additional layout finding. Ez's retained completion is the comparison, while this
specific correction policy comes from [Nessie's reopen contract][wf-reopen].

### C12-003 — P1 — Statement rows can open a different locally selected record

**Static proof and two executed probes.** `ledger-record.ts:76,79–82` clears
`finance_movement` only on `account`/`transactions` OfficeLab rows. The statement's
`section_2625` only navigates to `transaction` ([YAML:200–236][wf-statement]).
`ledger-record.ts:111–122` then projects the ambient imported movement into that
detail. `ledgerDestination:57–61` also lets that ambient ID bypass OfficeLab's
completed/deleted guards.

**Failure A:** import corrected six-row batch → open Studio Cleaners → navigate
through Accounts/Statements → finish November → select OfficeLab −£120 in its
statement. Detail is Studio Cleaners −£64/NOV-cleaners. Probe
`statement-entry-context`. No coordinator working data is involved.

**Failure B:** edit a separate transfer's destination to Company card and amount
to 200 → Review transfer → navigate to October statement → Main → Euro row.
The title remains Main → Euro, but `table_694` shows Main −£200 and Company card
+£200. `ledger-record.ts:49–50,72–75,98–105` applies the ambient `transfer_card`
and live `transfer_new` fields to historical transfer detail. The historical row
is [section_2732][wf-october]; its −£102.50 no longer agrees with its detail. Probe
`october-transfer-context`. Reviewing the unrelated draft was enough; no save of
the historical record occurred. [Ez opens the selected transaction ID][ez-edit].

**Smallest frontend fix:** bind each entry navigation to a stable local record ID
and resolve its detail from that ID. Clear incompatible movement context at every
existing-record doorway. Keep transfer draft fields separate from saved historical
transfer state; only a confirmed edit of that record may replace its movements.

**Impact/scope:** November/October statement entry inspection, OfficeLab correction
guards and any shared transaction doorway with the same omission. New functional
finding, related to **02-008**'s transfer identity work but not proof that its new
currency projection is safe. No real posting or identity change is requested.

### C12-004 — P1 — Reconciliation does not consume local ledger changes or repairs

**Static proof and executed probes.** `ledger-record.ts:14–19` hard-codes six
amounts/membership. `projectLedgerRecord:79–82` removes deleted OfficeLab only from
account/transactions; the matching checkbox and statement row stay. Transaction
Save only checkpoints fields (`mock-form-state.ts:9,28–29`); no record reducer
consumes `input_638`, or New transaction `button_634`. The resulting statement
remains a second static ledger, unlike [ez's edit/add then reload][ez-edit].

**Failures:**

1. Finish → Reopen and edit OfficeLab → set amount 125 → Save. Editor stores
   `125.00`; detail, statement and matching remain −£120. Reconciliation still
   shows zero and can finish. Probe `corrected-entry-reconciliation-amount`.
2. Delete OfficeLab before matching → match/finish. Its checkbox and all-six
   completion survive. Statement still lists it, but opening it resolves to
   Transactions because the deletion guard finally runs. Probe
   `deleted-entry-statement-ghost`.
3. Investigate difference → Add missing transaction → Income, Bank interest,
   £1.00 → Save transaction. No movement is added; detail opens the old OfficeLab
   expense. Probe `add-missing-transaction-does-not-repair`. The doorway itself is
   not a working repair. Authored `transaction_new.yaml:199–207` is `button_634`.

The adjacent correction Cancel is also navigation only: `transaction_edit`
`button_646` returns to detail without restoring `savedFields`. A canceled amount
therefore reappears when that editor is reopened; it is neither a saved ledger
value nor a discarded draft. This is static proof from the same form-effect table,
not an additional executed observation or separate finding.

**Smallest frontend fix:** coordinate with the transaction owner on one local
movement create/edit/delete reducer and a stable candidate set. Derive matching
and unfinished statement entries from it. Preserve completed snapshots; require
the existing explicit reopen or later-correction route before changes can affect
them. Recalculate readiness and prune/refuse removed references rather than
finishing a ghost entry. Receipt evidence survives cash unlink/removal.

**Impact/scope:** correction, deletion, new-entry repair, statement amounts and
account counts. Residual **02-001/02-002**; the original owning-list deletion is
fixed by code, but its reconciliation consumer is not. This report does not count
generic transaction editor defects again. All requested repair work is frontend
only; actual accounting locks and durable posting remain deferred.

### C12-005 — P1 — Card and EUR Finish have no retained result or account doorway

**Static proof and executed probe.** Card/EUR finish actions are navigation only
([card YAML:75–83][wf-card-ready], [EUR YAML:75–83][wf-eur-ready]).
`ledger-record.ts:24–48` has only November's completion flag; destination and
projection code have no card/EUR completion records. Both result badges are
unconditional. The probe confirms their sessions are exactly unchanged by Finish.

**Failure:** Company card → Reconcile statement → Finish → Back to account →
Reconcile statement. It restarts setup; there is no ordinary link to the completed
result. Euro account behaves identically. `reconcile_*_ready-completion-retention`
records both. Fixed result routes can be deep-linked before completion as well.

**Expected/fix:** retain an account-scoped local completed statement containing
the accepted date/balance and expose it from that account's existing reconciliation
doorway or existing statement surface. Normal revisit must inspect/resume the
current statement before offering a distinct new one. Do not invent entries,
provider calls or new settings to fill these concise summaries.

**Impact/scope:** four ready/result pages plus their two account entry points.
Account-specific residual of **02-001**; one shared fix should cover the three
account lifecycles. [Ez's finish updates the chosen account][ez-finish].

### C12-006 — P2 — Progress, investigation and account readback disagree

**Static proof and executed probes.** `projectLedgerRecord`,
`ledger-record.ts:84–109`, patches only completed November list strings and two
matching stats. It does not project paused/reopened difference/count, the
investigation title/warning, or `account` `stat_738`. Relevant authored nodes:
matching `stat_2644`, investigation `alert_1833`, Statements `text_2933`, account
`stat_738` (`account.yaml:93–100`).

**Failures:** uncheck rent with the initial refund unchecked: matching says
−£775.40, while investigation still says an unmatched £24.60 refund and the list
still says £24.60 unmatched. Save/resume retains the actual selection, so those
readbacks are demonstrably stale. After finish, account still says Not reconciled
6. After explicit reopen with all six still selected, matching says £0.00 but
Statements reverts to £24.60 unmatched. Probe names:
`difference-candidate-scope`, `paused-owning-list-readback`,
`completed-account-count`, `reopened-list-readback`.

**Smallest frontend fix:** derive unmatched count, signed difference, candidate
investigation and account state from the same statement/selection. Show the refund
action only when that refund is the actual unresolved candidate; otherwise expose
the relevant existing entries and explain failed readiness. Reuse the current
surfaces. Do not create an adjustment automatically.

**Impact/scope:** match, paused, investigation, list and account confidence.
Residual **02-007** and account-reader portion of **02-001**, not five separate
findings. Local arithmetic/projection; no matching service is required.

### C12-007 — P2 — Reopen accepts a reason but retains no decision history

**Static proof and executed probe.** [reconcile_reopen.yaml:71–116][wf-reopen]
promises previous closing balance and actor remain in history, offers `input_902`
and two confirmed reopen actions. `ledger-record.ts:26–27,32` only toggles a
boolean. `FinanceRecords`, `finance-records.ts:13–20`, has no statement/history
record. No reducer consumes the reason; no statement history doorway/readback is
projected. `applyMockFormAction` also has no reason checkpoint.

**Failure:** complete November → type “Bank corrected OfficeLab to 125.00” →
Reopen and edit. The reason exists only in the last draft field. Different reasons
produce identical records and state; the statement exposes no history. A second
reopen overwrites the one draft instead of retaining either decision. Probe
`reopen-reason-not-in-record` demonstrates the missing record/readback. Explicit
unlock itself works; Keep reconciled correctly does not clear the flag.

**Smallest frontend fix:** append one local reopen event on confirmed reopen,
including statement identity, old close/date, current actor reference/display,
reason and local timestamp, and expose it on the existing statement detail. Keep
and Back commit no event. Preserve completed snapshots and subsequent events;
there is no requirement for a server audit service or duplicate identity store.

**Impact/scope:** correction provenance and subsequent reopen/readback. New
authored-capability finding adjacent to **02-001**. Ez is cited for retained
completion only; it is not claimed to implement Nessie's reason/history workflow.

## Existing finding disposition and supported behavior

| Prior ID | Disposition at the exact target |
| --- | --- |
| **02-001** | **Partly fixed by code/probe:** default Main completion survives Statements and ordinary OfficeLab Edit resolves to locked correction. Still broken across account counter, completed matching review, ledger mutation and card/EUR result retention (C12-002/004/005/006). Do not close wholesale. |
| **02-007** | **Core fix verified by probe:** all six checkbox strings affect matching arithmetic; selecting the refund and unselecting rent cannot falsely finish. Still broken investigation/list/account consumers and completed selection editing (C12-002/006). |
| **02-002** | **Owning-list removal fixed by code:** flag removes the ordinary row and guards detail. Reconciliation still counts/renders the deleted entry (C12-004). Receipt deletion is not inferred. |
| **02-008** | Not reclosed by this review. The new card projection consumes selected destination but leaks into October's unrelated saved transfer (C12-003). Generic transfer validation belongs to the transaction owner. |
| **01-008 / 04-009** | Shared authored-original viewer/download path exists by code at `FinanceMockScreen.tsx:75–85`, but none of the 15 assigned pages has an image/download node. No browser/download revalidation or blanket closure here. |
| **03-006** | Source supports allocation unlink/relink separately from bank cash (`business-record.ts:48–58,96–111`); reconciliation does not create another £450 movement. No full invoice/allocation reopening claim here. |
| **L12-001** | **Unverified visually:** header now supplies a compact phone icon (`FinanceMockScreen.tsx:127–130`). Source change is relevant; title fit requires the separate rendered check. |
| **L12-002** | **Partly fixed by code:** statement/difference records use shared RowList through `FinanceRecordRows.tsx:44–51`. Matching still renders independent checkboxes, not the proposed table. No new layout finding or visual approval. |
| **L12-003** | **Shared-control fix present by code:** FormField/Input own label/help (`MockFields.tsx:20–34`). This does not fix C12-001 consumption/validation. |
| **L12-004** | **Shared-style fix present by code:** `MockNodes.tsx:32–41,75–81` uses admin button roles, width fit and FormActions. Visual/interaction acceptance remains unverified. |
| **L12-005** | **Still structurally open:** assigned tasks remain routed pages; FinanceMockScreen has no setup/reopen/finish dialog owner. Coordinator's separate final dialog work is not judged complete here. |

Supported, bounded capabilities at this pin:

- **Executed probes:** checkbox arithmetic; rejection of inconsistent Main finish;
  selection retention through Save later/Continue; default Main finish's list and
  correction lock; repeated Main finish creates no extra cash entry; explicit
  Reopen-and-edit unlocks; all 15 phone financial-field sets match their desktop
  counterparts. These seven observations support specific behavior, not all UI.
- **Static proof:** statement rows preserve the six baseline signed movements;
  October correctly labels its rows as a recent subset rather than the whole
  opening-balance calculation; card debt stays signed GBP and EUR stays EUR.
- **Static proof:** reconciliation finish changes no receipt status, payment
  allocation or cash movement. Receipt Ready and reconciliation remain distinct.
  The invoice-payment doorway refers to the existing £450 cash entry; selection
  or finishing does not create a second movement. Unlinking allocation is separate
  from removing cash. No arbitrary-money posting is claimed.
- **Static proof:** actual selected-team generation retires the local state rather
  than retaining another team's drafts. Shared attachment viewer closes on team
  retirement (`AttachmentViewer.tsx:235–249`); its local download uses the captured
  team context (`:72,89–99`). `LocalAttachmentPreview.tsx:14–25` revokes blob URLs.
  No live identity/access, device export or provider operation was exercised.

## Limits and implementation handoff

The Main optional file picker currently retains only filenames, including after
normal form return; it does not retain a PDF Blob or create a statement-original
doorway. `MockFields.tsx:29–36` makes that explicit in source, and the Finance
guide documents filename-only acquisition. No statement download action is authored
on these 15 pages. This is a scoped limitation, not proof that a selected PDF was
attached or downloaded, and not a demand for upload/storage services. If the final
frontend contract promises retained statement-original access, use the existing
localBlob/shared-viewer seam and retire those bytes with the team; do not substitute
an unrelated authored receipt SVG for the selected file.

Upstream account charts, CSV/PDF statement exports, real storage, bank feeds,
matching engines, server audit/locking, durable persistence and permissions are
not implementation requirements introduced by this report. Payroll/tax filing,
budgets, CRM/login/subscription/settings duplication and native work remain outside
scope. Shared Help/global assistant/WebMCP and authored Back must be preserved.
No removed banner, reviewer selector, global reset or catalogue should return.

The coordinator should integrate shared fixes against these findings and then
exercise the ordinary account/list/statement entry points, matching edits,
pause/resume, finish/review, Keep/Reopen-and-edit, ledger repair, unrelated-record
navigation and actual team retirement at the implementation revision. This review
does not replace that headless browser/manual user-flow verification.

Replay the bounded observation probe with:

```powershell
node admin/e2e/finance-mock/code-round-2/12/probe.mjs
```

It always reads the target pin; `FINANCE_REVIEW_REPO` may name another read-only Git
store containing that object, and `FINANCE_REVIEW_OUTPUT` may select another external
artifact directory. It starts no service and borrows no dependency directory.

[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L18-L43
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L10-L54
[ez-open]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L527-L560
[ez-base]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L78-L176
[ez-edit]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L595-L704
[ez-finish]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L707-L726
[ez-adjust]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/ReconciliationStatementDialog.vue#L611-L673
[rio-evidence]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L130
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L16-L24
[screen]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L61-L151
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L34
[presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L36
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L22
[forms]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L14-L136
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L35
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L31
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L30-L48
[wf-setup]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile.yaml#L77-L124
[wf-card]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_card.yaml#L75-L95
[wf-card-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_card_ready.yaml#L71-L83
[wf-difference]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_difference.yaml#L71-L166
[wf-eur]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_eur.yaml#L75-L95
[wf-eur-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_eur_ready.yaml#L71-L83
[wf-match]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_match.yaml#L78-L166
[wf-paused]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_paused.yaml#L71-L99
[wf-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_ready.yaml#L78-L121
[wf-reopen]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reconcile_reopen.yaml#L71-L116
[wf-statement]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/statement.yaml#L71-L335
[wf-statement-card]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/statement_card.yaml#L71-L89
[wf-statement-eur]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/statement_eur.yaml#L71-L89
[wf-october]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/statement_october.yaml#L71-L159
[wf-statements]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/statements.yaml#L48-L153
