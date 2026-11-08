# Compact task integration checkpoint

All 17 commits from `t3/finance-compact-tasks`, through
`a0985868007f015f893963020440a76dc1dfac60`, are integrated in merge
`414cf88c34`. The 87 dialog classifications and 408 retained pages cover the
495 financial routes. Financial C-series behavior remains with its domain owner.

Conflicts in FinancePage and FinanceMockScreen were resolved by preserving both
the report query contract and the shared task presentation. The route component
keeps its persistent presentation owner, while reportSourceId remains an input
to the scoped session, command, pagination and navigation paths. Task origin
addresses now retain and validate reportSourceId as well as receipt, page and
page-size identity. The reconstructed background and dismissal address preserve
that view. Blocking original-file viewing and the shared Help/assistant remain.

The combined focused Turbo gate passes **149 unit cases**, with zero failures
or skips and no database coverage. The origin regression includes report source
identity and rejects malformed values. Changed-source ESLint, seven-locale
translations, navigation checks and all 547 desktop/547 phone source parity
checks pass.

The later shared-control integration completed the previously queued strict UI
type graph and passed 40 combined compact browser receipts plus 52 report
receipts at 1280/390. See [combined acceptance](integration-shared-controls.md)
for revisions, the corrected confirmation journey, artifacts and remaining
scope. The earlier occupied verification slot did not start a compiler/browser
and remains unclaimed; it is superseded by those actual runs.

The worker's isolated 118 browser receipts and 54 Before/After screenshot pairs
are recorded in [compact tasks](compact-tasks.md). They establish that branch's
scope, not approval of the newly combined report/dialog implementation. The
existing compact base fixture overrides only three product files; unified base
captures must extend that override set for the full combined product diff.

L13-005 inline feedback and L19-004 tag creation remain partial. Other explicitly
listed domain adoption/layout work and final per-page inspection remain open.
Do not close those findings from this shared adapter alone. No financial API,
provider, native, live SSO or accountant-readiness coverage is claimed.
