# After-fix accounting workflows re-review

Five residuals reproduce at `01e9a757f839c0704876459045950e82ffa0ef3d`:
four P1 workflow/identity defects and one P2 accountant-handoff closure defect.
The paired-transfer and statement-anchor repairs are present and materially
address PF02-01/02. This review does not reopen the earlier twenty audits or
claim that their historical observations describe the current implementation.

| Residual | Priority | Existing contract / minimal owner |
| --- | --- | --- |
| AW-01: cash account selectors resolve duplicate labels to the first account | P1 | C08-002/C09-001, related identity requirement in PF02-06; ledger account/select owner |
| AW-02: transfer template loses its destination when invoked from New transaction | P1 | C18-007; template-to-ledger owner |
| AW-03: archive confirms rent replacement without changing the schedule | P1 | C08-004 and schedule/account join in C18-003/PF02-06; account archive/settings owner |
| AW-04: changing the report range can export the previous range | P1 | C19-003/PF02-07 and UK-04/CZ-PF-05 handoff; report/export transition owner |
| AW-05: handoff omits account/balance-source records referenced by its own report | P2 | PF02-07/B02, UK-04/CZ-PF-05; accountant-handoff closure owner |

These are local fictional-data severities, not claims of real money movement.
AW identifiers locate this report's residual paths; they do not add duplicate
historical finding counts. L08/L18/L19 presentation observations are not being
recounted as accounting findings.

## Revision, ownership and method

- Exact assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-a3ae60e1`.
- Branch: `t3/finance-workflow-review`.
- Required source/starting HEAD: `01e9a757f839c0704876459045950e82ffa0ef3d`.
- Required tree: `03697eae645d44dbaf7554191985093060927432`.
- Environment: Maxis, Windows, Node `v24.19.0`, 8 November 2026.
- Initial worktree was clean. Only this report and its matching probe are
  changed. Historical reports and both reference stores remain untouched.
- Read `docs/testing/finance-mock.md`, `post-fix/delivery.md`, all eight
  `post-fix/implementation/01..08` reports, the previous PF02 report/probe and
  relevant original ledger, account, transaction, import, reconciliation,
  schedule/template and report findings. Country reports were used to map the
  overlapping IDs, not to make new legal conclusions.
- Applied the fetched internal [Unslop skill][unslop]. ChatterBox tools were
  unavailable; this report goes only to the T3 coordinator.

The [bounded probe](02-accounting-workflows.probe.mjs) runs with Node's built-in
TypeScript erasure and module hooks. It imports this worktree's pure source;
it installs or borrows no dependencies. It verifies the pinned tree and refuses
Finance product-source drift. For the five findings it finds visibility-aware
projected controls, checks offered select values, fills through the public
field dispatcher and invokes composed `applyFinanceCommand` handlers. It then
inspects committed records and, for exports, actual generated Blob text.
The last two checks directly exercise machine-level writer/selector contracts;
the older-unmatched candidate check uses an explicitly constructed fixture.

Seven checks complete. Five deliberately assert defects. This is reproduction
evidence, not a seven-flow acceptance pass. No browser, server, build, install,
package suite, typecheck, API, database, provider or native work ran. Dialog
focus, Back-stack behavior, browser download callbacks and visual rendering
remain unverified here. No screenshot or changed UI is delivered by this task.
The coordinator reports 376 focused units and clean desktop/phone credit-lines
and handoff acceptance; those are its receipts, not this review's execution.
Its final combined replay remains open.

## Broken authored and local contracts

### AW-01 · P1 · Duplicate account labels can post to another retained account

**Exact reproduction:** Accounts → New account → name `Reserve bank`, currency
GBP, opening `0.00`, date `2026-11-01` → Create. This creates
`ledger-account_new-1` alongside seeded account `reserve`. Transactions → New
transaction offers `Reserve bank · GBP` twice with the same option value.
Choose that value, payee `New reserve purchase`, amount `10.00`, date
`2026-11-08` → Save.

**Expected:** the person can select either retained account distinctly, and
the selected ID owns the movement. **Observed:** Save always writes
`accountId=reserve`; its balance falls by 1,000 GBP minor units. The newly
created account remains zero. The UI cannot address that second account through
this selector. No validation tells the person that the name is ambiguous.

`reduceLedgerAccounts` permits the new name and retains a distinct ID
([ledger-accounts.ts:31][accounts]). However,
`ledgerAccountOption`/`ledgerAccountFromOption`
([ledger-transactions.ts:12][account-options]) encode name/currency strings and
resolve with `find`. `projectLedgerMovements`
([ledger-movement-presentation.ts:145][account-projection]) uses those strings
as option values. Transfer selectors share this resolver; that additional path
is source-traced, not separately executed. Settings account selectors already
have ID-valued options, so a second account authority is unnecessary.

**Minimal repair:** the ledger selector owner should carry account IDs as
values, derive labels separately and disambiguate repeated labels using the
existing account facts. Audit new/edit/transfer and settlement consumers of
display-string resolution together. Do not silently rename posted history.
This is a remaining C08-002/C09-001 identity join, not a claim account creation
still only navigates or PF02-06's repaired schedule rename still fails.

### AW-02 · P1 · A transfer template can commit to Company card instead of Reserve

**Exact reproduction:** Transactions → New transaction → Use template →
Top up Euro account → change To to Reserve bank (`select_2213=reserve`) → Use
now (`button_2216`). Back in New transaction, enter `100.00`, date
`2026-11-08` → Save → Review transfer → Record transfer.

**Expected:** the reviewed template's destination `reserve` survives into
the transfer editor and retained pair. **Observed:** the transfer draft and
committed record target `card`. Both committed leg IDs belong to that wrong
Main→Company-card transfer; Reserve stays zero. Merely reviewing creates no
transfer, which the probe separately checks.

`applyFinanceTemplate` ([template-record.ts:67][templates]) preserves the
originating `transaction_new` screen. Its non-transfer-screen branch copies
kind/from/amount but omits destination. The subsequent Transfer branch in
`reduceLedgerTransactions` ([ledger-transactions.ts:87][transfer-redirect])
chooses the first other active account, which is `card`, and constructs a new
`transferReview`. The paired writer correctly commits the pair it receives;
this is a lost input before that writer, not a recurrence of isolated-leg
corruption under PF02-01.

**Minimal repair:** the template/ledger join must retain the selected
destination ID when switching the originating draft to a transfer. Reuse the
existing transfer owner and task-origin contract. Cover both New transaction
and missed-occurrence origins; the latter is source-inspected only here.
Keep this under C18-007 rather than reopening its repaired expense/income paths.

### AW-03 · P1 · Main-account archive does not perform its confirmed rent replacement

**Exact reproduction:** Accounts → Main → Edit → Archive → Choose replacement
for Studio rent → Reserve bank → Review archive → Archive account.

**Expected:** confirmation archives Main and changes the future rent
schedule's account ID to `reserve`, preserving historical rent cash on Main.
**Observed:** Main is archived and `state.rent_replaced=true`, while
`settings.schedules.rent.accountId` remains `main`. The ordinary completion
readback says “Studio rent now uses Reserve bank.” Choosing Keep active instead
leaves Main active, so the non-mutating alternative is working.

`reduceLedgerAccounts` ([ledger-accounts.ts:77][archive]) changes account status
and the compatibility flag only. `projectLedgerAccounts`
([ledger-account-presentation.ts:39][archive-projection]) promises the
replacement independently of the canonical schedule. There is no corresponding
typed schedule update in `reduceScheduleRecord`; active-account validation
therefore regards the archived retained schedule account as invalid. No future
scheduler/provider was run or is needed to establish this contradiction.

**Minimal repair:** the archive/settings owner should validate and commit the
selected active replacement ID and account archive in the same local command.
Derive completion from the retained schedule; retain past occurrence account
IDs. This is the remaining C08-004/C18-003 account/schedule dependency, related
to PF02-06's identity seam, not a request for automatic execution.

## Accepted accountant addition: joined handoff

The numbered credit documents, reviewed per-line signed reductions,
credit-specific tax evidence and structured CSV/JSON handoff are now real local
record contracts. Their previous absence is not carried forward as a defect.
`captureAccountantHandoff` closes invoice/credit/allocation/receipt/correction/
transfer/statement links, and includes preceding statement anchors. The
serializer retains nested details, purchase-credit `documentSign=-1`, entered
positive magnitudes and `sourceBytes=not-included`. It does not imply cash
refunds, a source-byte archive, a vendor import adapter or statutory readiness.
Two residuals remain within this accepted addition.

### AW-04 · P1 · Export captures the prior report period after a range change

**Exact reproduction:** Reports → View activity heatmap, creating the current
November report → return to Reports → From `2026-12-01`, To `2026-12-31` → Ask
agent for a report or export → Records = Accountant handoff for this period →
JSON → Create file.

**Expected:** the file's scope and records use the selected December dates.
**Observed:** `reports.current.scope.from` becomes `2026-12-01`, but the new
export draft retains `report.scope.from=2026-11-01`. The generated 40,952-byte
JSON declares November and contains November movements. The probe reads the
actual Blob, not just the preview label. Opening the export directly with no
previous report avoids this specific failure.

`reduceAgentRecord` ([agent-record.ts:161][export-entry]) captures the existing
`reports.current` before `reduceReportRecord` refreshes it; the composition
order is [finance-transition.ts:55][transition-order].
`captureFinanceExport` ([agent-export-model.ts:99][export-scope]) prefers
`draft.report.scope` over the refreshed current scope. The same stale snapshot
also feeds Current report export by source inspection; that format/scope
variant was not separately replayed.

**Minimal repair:** the report/export transition owner must capture the newly
committed selected scope before constructing the export draft. Preserve saved
file immutability and report-filter stripping for Accountant handoff. Add a
regression that first has a current report, changes the range, then inspects
JSON/CSV bytes. This is C19-003/PF02-07's remaining range-to-export join, also
UK-04/CZ-PF-05; ordinary report range calculation itself now works.

### AW-05 · P2 · Handoff does not close its report-balance references

**Exact reproduction:** in a fresh local session, Reports → From
`2026-12-01`, To `2026-12-31` → export Accountant handoff, JSON. Freshness avoids
AW-04, so this file really is December. It has six `report.balances` entries,
but `accounts=[]`. All six account IDs lack their canonical account record.
Separately, the normal November handoff's Company-card balance refers to
`travel-taxi`, while no matching record exists in `movements`.

**Expected:** account and cash IDs used to substantiate exported balances are
included in the existing closure, or clearly designated as intentionally
summarized external context. **Observed:** these references are omitted without
an exclusion. The balance subobject does carry opening/amount facts, so this is
incomplete classification/account lineage, not evidence that the arithmetic
itself is wrong or that the bytes are empty.

`captureAccountantHandoff` ([accountant-handoff.ts:19][handoff]) seeds cash from
in-period dates and closes the named business/statement relationships. Its
account set at line 71 comes only from that cash and statements. The report is
then captured independently at line 83. `selectFinanceReportSnapshot`
([report-model.ts:141][balance-sources]) includes all eligible account balances
and their earlier cash IDs, so those references never join the closure seeds.
CSV has the same omission: its complete report JSON is present but it emits no
corresponding account rows in the December case.

The probe generated December JSON of 6,326 UTF-8 bytes, SHA-256
`761d9366c1cf1246256ec8f6fa83733158b7f755e325a0a7d4e5e842fc4fabef`, and
4,202-byte CSV from that snapshot. It checks the actual JSON Blob and CSV
serializer; it does not claim an OS-saved download.

**Minimal repair:** the handoff owner should capture the canonical report once,
then seed account IDs and necessary balance-source movement IDs into the same
finite relationship closure, retaining explicit exclusions for unavailable
records. Do not create another dataset or change cash-basis totals. Deduplicate
under PF02-07/B02/UK-04/CZ-PF-05, rather than counting each missing ID as a bug.

## Repaired contracts and source trace coverage

| Area / ordinary home | Current traced result and boundary |
| --- | --- |
| Transactions/Reports → transfer → linked edit/remove | `commitLedgerTransferRecord`, `retireLedgerTransfer` and `finalizeLedgerMutation` validate composed writes and roll back refused commands. The probe commits a three-leg transfer including fee, retires all legs, rejects isolated mutation, and rejects a backdated pair without a partial transfer. PF02-01 is not repeated; AW-02 is an upstream destination-input problem. |
| Account → Reconcile / completed statement → Reopen | `completedPeriod` guards late rows by account/cutoff; setup refuses a covered date. `statementOpeningMinor` uses the retained prior close; `statementCandidates` removes previously matched IDs while carrying older unmatched rows. Reopen retains original snapshots and reopens later completions; chronological completion refuses incomplete predecessors. The probe checks the 1,287,907-minor-unit anchor, older outstanding fixture, reopen history and continuity guard. PF02-02/CZ-PF-01/UK-07's old recalculated-opening failure is not repeated. |
| Transactions → expense correction; Reports → activity/income/spending | `reduceCashCorrection` retains original snapshot, reason, dated delta and `correctionOf`; `cashMutationBlocked` protects financial values/deletion of the corrected original and adjustment. Reports explicitly exclude transfers and adjustments from income/spending, while balances/activity include them. `cashJoins.correctionHelp` and the handoff preserve that boundary. UK-05 is a disclosed cashbook scope decision, not a demand to turn the report into accrual accounts. These correction paths were source-inspected, not replayed here. |
| Accounts → create/edit/archive/restore | Canonical account records, archive status and active-account admission exist. The creation and archive probes exercise actual records; AW-01/03 are remaining dependent joins. Restoring does not move historical cash. Other archive/restore permutations were inspected, not replayed. |
| Transactions → Import → mapping/review/commit/undo | `reviewedLedgerImport` retains the finite curated rows, mapping and batch IDs; `reduceLedgerImports` commits via the guarded writer. Undo protects changed/evidence/allocation/correction/matched records and tombstones eligible cash; a final writer refusal rolls back the command. Arbitrary CSV/workbook bytes are still not parsed. This is historical B01 benchmark breadth, not a new defect against the fictional curated-import contract. No import UI acceptance is claimed here. |
| Scheduled entries / Templates | Schedule/template account/category IDs survive renames; category resolution follows active replacement IDs. Recurrence preview consumes stored interval/end decisions, and manual authored occurrences retain movement IDs; transfers now use the paired writer. The fixed November missed-occurrence example is not an unattended scheduler. AW-02/03 concern the remaining template/archive joins. |
| Categories, rates, preferences and Reports | Cash categories use canonical IDs; report categories preserve posted labels. Dated rates key exact from/to/date and record source; no currency or rate implicitly chooses tax policy. `convertReportMinor` uses integer ratios; the probe checks 1.001 KWD at 0.5 converts to 50 GBP minor units. Annual start day and explicit From/To are separate; a 6 April boundary is checked without inferring country policy. PF02-05/06, CZ-PF-06 and UK-06's earlier missing capability claims are not repeated. |
| Invoices / credits / accountant files | Fresh invoice IDs, duplicate-reference admission, paid partial-credit doorway and numbered immutable credit documents now exist. Credit lines retain original line IDs and signed net/tax differences; independent tax review is retained. The eight implementation receipts cover their rendered acceptance at their stated revisions; this reviewer does not re-claim them or replace the coordinator's final combined replay. |

## Comparison with both pinned references

Read-only Git object inspection used the supplied exact revisions. Neither
application was executed; neither checkout/cache was modified.

| Workflow | Receipts in Order, `8ab43b823902270d9e891396360b607b0309c3e1` | ezBookkeeping, `ec335702d633074e8963a9a7e81123c910d73992` | Relevance to current Nessie |
| --- | --- | --- | --- |
| Ledger/accounts/transfers | RIO's reviewed export code is a receipt/document handoff, not evidence of a complete account ledger or transfer workflow. | [`Transaction`/create request][ez-transactions] retains integer amounts, account/category IDs and related transfer IDs. [`ModifyTransaction`][ez-pair] updates the related transfer record. | Nessie's paired local writer now supplies the relevant invariant. AW-01/02 are remaining selection-to-record defects; no upstream backend is required to repair them. |
| Import | No claim that RIO supplies bank-statement parsing follows from its document exporter. | [`ParseImportedData`][ez-converter] consumes supplied bytes; converter/export columns include both accounts/currencies/amounts, category, tags and description. | Nessie's finite seed import is real local record mutation, but not arbitrary file intake. B01 remains a separate browser-local expansion; provider feeds/OCR are outside scope. |
| Reconciliation | Receipt manifests do not establish a bank-statement period lock. | [`ReconciliationStatementPageBase`][ez-reconciliation] displays opening/closing balances; [`getExportedData`][ez-statement-export] emits each transaction's account closing balance. | Nessie's retained completion/anchor/reopen chain is its own authored contract, now represented in structured export. No statutory locking requirement is inferred from ezBookkeeping. |
| Schedules/templates | No recurrence engine is credited from RIO's receipt code. | [`TransactionTemplate`][ez-templates] retains source/destination IDs, amounts, dates, frequency and timezone. | Stable local IDs and recurrence decisions exist in Nessie. AW-02/03 are broken joins within the authored flows, not missing backend scheduling. |
| Reports and handoff | [`buildExportRows`/`generateExportFile`][rio-export] retain document IDs, money/tax fields, status/problems, source and filename. [`buildManifestRows`][rio-manifest] links document IDs with filenames/hashes; [`buildCzechExportPackage` body][rio-package] assembles manifest/universal/vendor files and evidence. | The converter carries typed transaction context and statement export includes account balances. | Nessie's CSV/JSON now carries typed joined records, credits, corrections and retained statements. Original bytes are separately reachable, explicitly omitted. AW-04/05 concern selected scope and closure, not a wish to copy every upstream format. |

Reference locations: `C:/Users/ondre/Projects/receiptsinorder.com` and the
read-only bare cache
`C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107/.artifacts/benchmarks/ezbookkeeping.git`.
Named vendor outputs in RIO are code evidence only; no successful vendor import
or current legal compliance was independently established.

The accepted tax-document/credit/handoff additions are distinct from broader
general-ledger journals, trial balance, accrual accounts, as-of ageing, automatic
execution, durable storage, bank/provider integration and tax filing. Those
capabilities are not claimed by this fictional browser-local implementation.
This review makes no country-law assertion, independently rechecks no official
legal citations and relies on no previously checked citation for a new legal
conclusion. It does not assert statutory readiness.

## Coordinator handoff

Run the bounded reproduction from this assigned checkout:

```powershell
node docs/testing/finance-mock/completeness-20261107/final-acceptance/02-accounting-workflows.probe.mjs
```

Expected exit is zero when all seven documented observations reproduce,
including the five defects. Output is JSON lines; no durable artifacts or
dependencies are generated. A future repair should invert the defect
expectations and add ordinary rendered flows/byte checks under the existing
serialized Maxis browser owner. This report authorizes no product edits and
opens no PR, merge, watch, child task or financial/backend/native scope.

[unslop]: https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md
[accounts]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-accounts.ts#L31
[account-options]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-transactions.ts#L12
[account-projection]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-movement-presentation.ts#L145
[templates]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/template-record.ts#L67
[transfer-redirect]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-transactions.ts#L87
[archive]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-accounts.ts#L77
[archive-projection]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/ledger-account-presentation.ts#L39
[export-entry]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/agent-record.ts#L161
[transition-order]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/finance-transition.ts#L55
[export-scope]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/agent-export-model.ts#L99
[handoff]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/accountant-handoff.ts#L19
[balance-sources]: https://github.com/UnlikeOtherAI/Nessie/blob/01e9a757f839c0704876459045950e82ffa0ef3d/admin/src/components/features/finance/report-model.ts#L141
[ez-transactions]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L126
[ez-pair]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/services/transactions.go#L1150
[ez-converter]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/converters/default/default_transaction_data_plain_text_converter.go#L89
[ez-reconciliation]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L148
[ez-statement-export]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/accounts/ReconciliationStatementPageBase.ts#L307
[ez-templates]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction_template.go#L32
[rio-export]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/exports.js#L53
[rio-manifest]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js#L62
[rio-package]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js#L422
