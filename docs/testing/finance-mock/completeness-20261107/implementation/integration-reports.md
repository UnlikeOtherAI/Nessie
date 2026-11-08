# Report and analysis integration

The complete `t3/finance-report-analysis` branch is integrated by fast-forward
through `cda4ecae30744bd75493c987606648c3aa84bf7e`. No shared-file change was
discarded. Its product source is identical to browser-tested
`effa6a145a8a743a7966eb71100c4d6385ee0de9`; the only subsequent difference is
the worker's handoff document.

The coordinator reran the focused Turbo suite: **146 unit cases passed**, with
zero skips and no database coverage. Seven-language translations, navigation
surface checks and their seven tests, and parity for 547 desktop plus 547 phone
source screens pass. The worker's focused lint/type checks and 52 final browser
receipts therefore apply to the integrated product source. Actual-base/final
screenshots, flows, byte hashes and scope limits are indexed in
[the handoff](financial-reports.md).

The coordinator inspected desktop category sources and phone income/analysis
captures: actual source amounts, scope, exclusions, chart labels and saved
analysis values remain visible. A separate root replay did not start because
another worker held the shared verification mutex; no duplicate heavy browser
job was launched. That attempted replay is not claimed as a pass.

`selectFinanceReportSnapshot(session, query?)` is now the shared read contract
for home and agent/export consumers. It retains original currency, movement
identity, exact dated conversion provenance, exclusions, category allocations,
balances and activity. Those consumers must not reconstruct a second ledger or
use raw `records.movements` as the complete cash dataset.

Scoped report fixes are C19-003–007, C10-009 and original 04-003. Home, agent and
export behavior, remaining shared presentation work, full integration checks,
the final benchmark/Czech/UK accountant review and the unified PR remain open.
No financial API/backend, live provider, native or statutory-readiness claim is
added.
