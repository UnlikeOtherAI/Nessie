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

Combined strict UI types, the filters/bulk browser journey and report replay
are queued in the root's mutex-protected verification command. The command
waits in bounded 50-second intervals behind another active worker; the latest
observed state had not started a compiler/browser. Do not claim these checks
passed until their actual results arrive. The successful worker's isolated
82-state evidence is indexed in [filters and bulk](filters-bulk.md), with its
own exact revision and limits; it does not approve this combined presentation.

The integrated journey closes an active compact task through its real Close
control before using the underlying Finance menu. It neither force-clicks the
inert background nor reloads away financial state. No product behavior was
weakened for this test adaptation.

C10-001/002/003/006 and the C02-003/004 joins await that final integration
acceptance. Supplier document membership, cash handoffs, home/agent consumers,
remaining page finishing, final source/Czech/UK accountant review and the
unified PR remain separate open work. No financial API/backend, provider,
native, live SSO or statutory-readiness coverage is claimed.
