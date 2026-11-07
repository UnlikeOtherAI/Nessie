# Receipt integration

The three commits from the [receipt implementation](receipts.md) are integrated
after the settings foundation. Shared conflicts were resolved by keeping both
typed record domains, seeded categories, settings and receipt field dispatch,
receipt filters before shared pagination, and both sets of translated controls.
There is one canonical receipt store; the old OfficeLab/line stores remain removed.

Route-derived visibility now uses the same receipt query as field values and
commands. Recurrence field navigation keeps the settings destination through the
shared route-path adapter. The settings regression test reads historical receipt
classification from the canonical record instead of the removed `records.office`.

The coordinator is rerunning combined unit checks and both domains' local
headless journeys. Until that recheck is recorded, the worker's receipt evidence
does not establish acceptance of the combined tree. Transaction creation/picking,
ledger corrections, intake/files/source bytes and the existing layout backlog
remain open as documented in the worker report. No final PR or merge is claimed.
