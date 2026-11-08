# Recovered page-family integration

All sixteen pushed page-family branch heads are ancestors of the integration
branch. Root checked each with `git merge-base --is-ancestor` after recovery.
No worker worktree or branch was deleted. Their reports and runners are retained;
unfinished worker verification is not counted as acceptance.

| Layout groups | Integrated branch |
| --- | --- |
| 01 | `t3/finance-home-access-finishing` |
| 02 | `t3/finance-receipt-review-finishing` |
| 03–04 | `t3/finance-receipt-decision-layout` |
| 05 | `t3/finance-intake-upload-finishing` |
| 06 | `t3/finance-scan-recovery-pages` |
| 07 | `t3/finance-source-evidence-layout` |
| 08 | `t3/finance-accounts-page-finishing` |
| 09–10 | `t3/finance-transactions-layout-finish` |
| 11–12 | `t3/finance-statements-import-reconciliation-layout` |
| 13–14 | `t3/finance-invoice-editors-finish` |
| 15 | `t3/finance-invoice-delivery-layout` |
| 16 | `t3/finance-payments-refunds-layout` |
| 17 | `t3/finance-suppliers-layout-finishing` |
| 18 | `t3/finance-schedules-templates-layout` |
| 19 | `t3/finance-reports-preferences-layout` |
| 20 | `t3/finance-agents-scenarios-finishing` |

Shared conflicts were resolved by composing the owning projections and retaining
their controls. The shared table supports both captured-page action cells and
statement row/control identities. Receipt lines retain exact decimal formatting;
the earlier invalid-upload Cancel fix and common EmptyState renderer remain.
Independent locale keys from every family are present in all seven catalogs.

On Maxis, the combined Turbo `test:finance-session` gate passes **336 cases**,
no failures or skips, with a dummy DATABASE_URL and no database coverage. Focused
Finance/session-test ESLint, translations, navigation with seven tests, and
source parity for 547 desktop/547 phone screens pass. Strict Finance UI types
pass at clean `16d7e79a48`; root corrected one recovered payment table-row type.

Combined browser acceptance of the newly integrated families remains open.
Earlier scoped receipts are in the [home/account checkpoint](integration-page-finishing-01-08.md),
[intake recovery](integration-intake-finishing.md) and
[receipt integrity](../post-fix/implementation/03-receipt-integrity.md).
They do not approve later changes to the same flow. The account baseline
recapture passed with the immutable-fixture watcher correction: 54 inspections,
32 captures and eight flows at base `ff358d2662a1e8be94da4d62e81eef4cea519e35`,
with no runtime errors, API calls or HMR events. The harness was `6a8a527ecb`;
evidence is recorded in the external `integration-account-baseline-stable.log`.

The preserved configuration, invoice-identity and ledger-integrity patches have
now been recovered, with focused types/units and ordinary desktop/phone browser
acceptance plus matching baseline evidence. Their scoped receipts are in the
[post-fix ledger](../post-fix/delivery.md). The original worker worktrees remain
untouched. Dependent tax/credit documents, joined exports and the final
integrated browser replay remain open.
No final PR, merge, backend, provider, native or statutory acceptance is claimed.

## Current accepted checkpoint

All 16 families now have accepted desktop/phone receipts. The [current integrated
acceptance](../post-fix/implementation/12-integration-acceptance.md) records exact revisions, flows, counts,
superseded failures and scope limits. Earlier pending statements in this report
describe its historical checkpoint. Final PR/CI delivery is tracked separately.
