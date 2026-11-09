# Integrated home, Retail and account finishing

Root recovered all pushed commits from `t3/finance-home-access-finishing`
through `d6404ad138` and `t3/finance-accounts-page-finishing` through
`a22f9acd73`. They landed in the integration branch as `0ac013e621` and
`c9a044a4db`. Independent locale additions were merged without dropping either
family's keys. The other page-family branches and unfinished domain work remain
open; this checkpoint does not approve all 495 financial pages.

The combined Turbo `test:finance-session` gate passes 274 cases, no failures or
skips, with an exported dummy DATABASE_URL and no database coverage. Scoped
ESLint and all seven locale catalogs pass. Strict Finance UI types pass at
`c9a044a4db9e55ef0ed578ea5dc63e47060fd302`, including the earlier retained-original
doorway repair.

At clean `291f838a5575d7fd0e407250ccfa44285f216021` on Maxis, headless Chrome
passed both page-family replays at 1280/390:

- Home/access/Retail: 86 route inspections, 22 changed-state captures and 18
  flow receipts. The normal Nessie navigation entry, overview metric doorways,
  customization, Retail setup, account validation/Cancel/save/Back/reopen,
  receipt review/original viewer/exact-byte download, empty lists, preference
  cancellation, real team retirement, read-only recovery and shared Help/WebMCP
  controls all pass. The after runner also captures the actual immutable base
  `ff358d2662a1e8be94da4d62e81eef4cea519e35` in the same verification slot.
- Accounts: 54 route inspections, 31 captures and 12 flow receipts. Account
  creation/editing, saved USD currency, field-level errors, card credit limit,
  balance adjustment/history, child-account facts and currency-separated parent
  balances, archived-account Cancel/reopen/restore and shared Help/WebMCP pass.
  Phone dialog actions remain reachable at a 500-pixel viewport height.

Both receipts record no runtime errors or API requests. Root inspected the saved
Retail account/receipt facts on desktop and phone, USD editing and the short
phone card-limit error. Evidence stays outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing`, in
`01-home-access` and `08-accounts`. The first separate account baseline received
HMR events during integration and is not accepted. The corrected immutable
fixture disables watching in Vite's resolved configuration. Its clean stable
recapture at harness `6a8a527ecb` and loaded base `ff358d2662` passes 54
inspections, 32 captures and eight flows, with no runtime errors, API requests
or HMR events. Ordinary development and final-source verification retain hot
reload.

Recovered test runners needed the real shared RowList button, explicit task
dialog names alongside the page assistant, and the actual post-restore account
list doorway. Fresh Retail detail addresses correctly recover to setup or an
empty owning list; their populated details are exercised through the ordinary
creation flows. No force clicks, injected financial records or substitute
renderers were added. No backend, provider, live SSO, native or statutory
acceptance is claimed.

The interrupted configuration, invoice-identity and ledger-integrity worktrees
still contain uncommitted work. Root has read-only snapshots of their tracked
patches and new source/test files under its ignored `.artifacts/recovery` while
preserving all originals. Those snapshots are recovery inputs, not integrated
or verified implementation.
