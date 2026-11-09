# Ledger integrity recovery

The integration branch recovers the preserved ledger patch from
`t3/finance-ledger-integrity-transfers` at base
`dd698b89b23f20b625c31f68298fd201045b7304`. Its original worktree remains
untouched. Scheduled occurrences retain the newer canonical account/category
IDs while transfer occurrences use the paired transfer writer.

The canonical writer rejects isolated transfer-leg and fee changes. Linked
transfers are edited or retired together; a refused write rolls back the whole
composed command, including payment or occurrence success records. A completed
statement protects its period, including late entries. Reopening retains its
completion snapshot and reopens later completions in the same account. The next
opening comes from the preceding statement's retained close; older unmatched
entries remain candidates.

The owning doorways are Transactions/Reports → a transfer → Edit linked
transfer/Remove linked transfer, and Accounts → an account → Reconcile account.
A refused backdated write offers Review and reopen statement in context.
The existing statement surfaces show the opening anchor and chain-review
guidance. No backend, native, filing or statutory acceptance is claimed.

On Maxis, the combined Turbo unit gate passes 354 cases, with no failures or
skips and no database coverage. Strict types pass across the Finance UI and all
Finance session tests. Seven-language and scoped ESLint gates pass.

Rendered acceptance passed at `1a0b682438` on Maxis, 1280/390, with 34
capture/flow/WebMCP records, no runtime errors and no API requests. It covers
ordinary entry, report-owned transfer edit/invalid/Back/reopen/commit, paired
retirement and Keep, rejected backdating, Keep reconciled, empty-reason refusal,
explicit reopening, chronological repair and an ordinary November completion.
The browser found and prompted a fix for cash-task retirement on the reopening
doorway; a regression now enters through New transaction. A rejected entry asks
for its own reopening reason instead of prefilling an unrelated selected payee.
Desktop statement and phone reopening/validation screenshots were inspected.
The matching baseline loaded `dd698b89b23f20b625c31f68298fd201045b7304`
and recorded 20 characterization results at both widths, reproducing isolated
transfer editing and unreviewed backdated writes. Those observations are not
acceptance. Evidence remains outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-ledger-recovery/{before,after}`.

The local mutex-protected runner is
`admin/e2e/finance-mock/post-fix/ledger-integrity-verify.ps1 -Mode before|after`.
Its fixture reuses the shared immutable-source server rather than introducing
another baseline loader.
