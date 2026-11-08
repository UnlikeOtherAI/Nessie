# Filters and bulk integration checkpoint

All seven commits from `t3/finance-filters-bulk`, through
`81e859d3975b3d0a8ebfcfdbec9501d8202ba17f`, are integrated in merge
`4a6d01d244`. Collection initialization, fields, reducers, projections and seven
locale additions coexist with reports, compact tasks and shared controls.

The merge keeps one visibility-aware `financeRecordParts` adapter. It now
extracts checkbox selection separately from the amount/value lane; the existing
title/detail visibility behavior and every no-match list variant remain. A
regression checks that selection cannot become a monetary value. The reports
and collections record domains are both initialized before the default saved
analysis is built. Report refresh runs after bulk mutations, so changed cash
categories reach the active report snapshot.

Report-source entry now clears the canonical typed transaction query rather
than the obsolete presentation-state key. The report-route regression uses
the same public search interface and verifies the canonical query clears.
No second query or financial record authority is retained for compatibility.
Locale conflicts were resolved with the same strict semantic three-way union
used in the preceding integration.

Coordinator verification passes **173 focused Turbo unit cases**, with zero
failures/skips and no database coverage. Scoped Finance/session-test ESLint,
seven-language translations, navigation checks with seven tests and 547 desktop
plus 547 phone source parity pass.

Combined verification completed on Maxis at clean revision
`15e382fea1f8f52a85e82f2abe0cd19f4325bd45`, tree
`2ff93ea8981cec85d1d4b3f7e4791b03bf6e5fe3`. Strict UI types passed, followed
by **82 filters/bulk browser states** and **52 report receipts** at 1280/390.
Both receipts record an empty working status. The filters run records zero
page errors, console errors and network requests; report receipts also record
no Finance API requests or runtime errors. Owned services closed in finally.

Evidence remains outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107`, in
`integration-filters-filters-bulk/results.json` and
`integration-filters-financial-reports/receipt.json`. The coordinator inspected
phone filtered records, mixed receipt results, retained Eurotrain tags and the
desktop bulk confirmation with distinct reconciled/allocated refusals. The
worker's actual-base/final pairs remain indexed in
[filters and bulk](filters-bulk.md); the root replay is combined acceptance,
not a replacement claim for those paired base captures.

The integrated journey closes an active compact task through its real Close
control before using the underlying Finance menu. It neither force-clicks the
inert background nor reloads away financial state. No product behavior was
weakened for this test adaptation.

C10-001/002/003/006 and the C02-003/004 joins are verified within this scope.
The filtered-list summary still needs clearer field labels during page finishing;
these functional closures do not approve every page's presentation.
Supplier document membership, cash handoffs, home/agent consumers,
remaining page finishing, final source/Czech/UK accountant review and the
unified PR remain separate open work. No financial API/backend, provider,
native, live SSO or statutory-readiness coverage is claimed.
