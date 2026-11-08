# Cash and evidence integration checkpoint

The complete `t3/cash-evidence-joins` branch through
`6cec5e489bad43f7bb6eb342399e979c3fc4af18` is integrated in `c2abccfafd`.
Its canonical movement selection, receipt task handoffs, allocation guards,
import-undo guards and immutable expense corrections coexist with reports,
collections, compact tasks and home/Retail state.

Movement and schedule IDs now travel through the shared Finance address,
validated dialog origin, background identity and dismissal route alongside
receipt, report and Retail identities. Inactive retained backgrounds cannot
retire the foreground cash task. Search and pagination preserve these IDs.
The cash handoff reducer runs after domain reducers; report refresh runs last.

A correction retains the original purchase and creates one separately dated
adjustment by stable ID. It affects canonical account balances and activity.
Cash-basis report income/spending excludes adjustments and records that
exclusion explicitly. This behavior is covered by an integrated test, including
repeated confirmation; it is not a claim of statutory accounting support.

The combined focused Turbo gate passes 214 unit cases, zero failures/skips,
with a dummy database URL and no database coverage. Scoped Finance/test/page
ESLint passes. Combined strict UI types and home, cash and report browser
replays are pending. Child evidence and scoped dispositions remain indexed in
[cash joins](cash-joins.md); those isolated receipts do not replace integrated
rendered acceptance.

The cash replay inspects foreground tasks rather than inert page backgrounds
and dismisses a dialog through its real Close control before using the menu.
No forced clicks or state-reset shortcuts were introduced.

Cash finding closure, supplier/agent integration, page-family finishing and the
requested post-fix benchmark/Czech/UK accountant review remain open until
their respective checks pass. No API/backend/provider, live SSO or native
coverage is claimed.
