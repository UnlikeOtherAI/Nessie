# Finance implementation ownership

The twenty code comparisons are complete at `2b95de5b`. Their 169 finding
groups are tracked in the delivery ledger, including overlap with earlier
reports. Implementation starts from the fully integrated `cfbcb9df` checkpoint.

Four prerequisite record domains are repaired first. Dependent page work starts
from their integrated contracts rather than inventing competing copies of the
same receipt, movement or invoice. The target for the later independent bulk
work remains twenty concurrent tranches; this prerequisite wave has four.

| Domain | Ownership | Foundation acceptance |
| --- | --- | --- |
| Receipts | Receipt records, review, currency/lines, duplicates, conflict and capture recovery | Explicit document identity; validated saved values and coherent ordinary readback; draft/confirm/cancel boundaries; deletion retires its own source edges. |
| Ledger | Accounts, transaction records, imports and reconciliation | Explicit movement/account identity; validated commits, scoped correction/deletion, import/undo snapshots and retained reconciliations; derived summaries use committed records. |
| Business | Invoice, supplier, payment, credit and refund records | Headers/lines commit; totals and allocations agree; cash entries are retained once; cancellation/credit/send history and ordinary reopen agree. |
| Scheduling/settings | Recurrence, templates, categories, rates and reporting settings | Explicit entity identity; validated saved settings and previews, stable recovery/history, finite currency rates and committed template defaults. |

Each domain owns its model/reducer/projection modules, focused tests named
`admin/test/finance-session-<domain>.test.ts`, a local-only browser journey,
and a report under `implementation/`. The focused Turbo `test:finance-session`
gate discovers those test files. Ordinary admin tests remain unit-only.

Shared `FinanceRecords` additions are typed and initialized independently by
domain. Small shared wiring changes must be listed in the worker's report for
coordinator integration. Do not replace one authority with mirrored mutable
copies, or add a second renderer, router, Help rail or overlay framework.

Cross-domain facts keep stable references: receipt evidence links to a movement
identity; invoice allocations link to retained cash movements; schedules retain
their generated movement identities. Public selectors and mutations must be
documented before dependent workers start. Snapshot committed fields separately
from editor drafts; an unsaved input must not rewrite history or a saved result.

The coordinator owns the delivery ledger and final integration. Worker reports
name fixed IDs, remaining IDs and cross-domain dependencies without claiming
browser checks they did not run. Evidence remains outside Git. Full required
checks, final changed-state screenshot pairs, source follow-up comparisons and
the Czech/UK accountant-readiness review remain required before the final PR.
