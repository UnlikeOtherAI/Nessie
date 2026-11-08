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

Combined verification at `2376bde45a` passed 68 unit cases and both local headless
journeys: 40 receipt and 42 settings desktop/phone states. Translation lint,
source parity and focused ESLint passed; the navigation declaration gate also
passed after adding receipt query state. Evidence is outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107\integration-receipts`
and `integration-receipts-settings`. The coordinator inspected dirty Back,
validation, line totals, canonical history, captured Ready and Harbour after
OfficeLab deletion. These fixture checks make no backend, SSO or native claims.

Visual inspection found a clipped phone receipt total inside a table. Receipt
and schedule named facts now use the existing KeyValueList. Final reruns at
`353edbd6cb4811b9137317b52ad90c9d2aeee646` passed both journeys again: **40 receipt
and 42 settings states**, no page errors, Finance API requests or document
overflow. Both recorded clean source. The coordinator inspected the corrected
phone receipt totals and schedule facts. Final receipts are in the external
`integration-receipts-final` and `integration-receipts-settings-final` directories.
The owned fixture server stopped. Transaction creation/picking,
ledger corrections, intake/files/source bytes and the existing layout backlog
remain open as documented in the worker report. No final PR or merge is claimed.
