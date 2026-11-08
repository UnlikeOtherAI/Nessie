# Settings integration verification

The settings foundation is integrated. Its four original commits are preserved
with cherry-pick references on `fix/finance-completeness-integration-20261107`.
Integration commit `16e8673bdb30107a52c061090003100e2ffddcc3` has exactly the same
Git tree as worker report commit `757db0720b3502eba3b1f810f79670bedc375b7d`.
The [worker report](settings.md) documents contracts, finding mappings and limits.

The coordinator additionally replaced the plain validation paragraph with the
shared danger Notice and removed the three authored Check invalid interval
shortcuts. Save now owns validation. Field-associated errors and compact task
dialogs remain part of the outstanding layout work; this does not close L18-001.

## Recheck

Host: Maxis, Windows, Node 24.19.0, own frozen pnpm installation and initialized
executor submodule. No dependencies were borrowed from another worktree.

- The focused Turbo `test:finance-session` gate passed **39 tests**, no failures
  or skips. Its exported dummy database URL supports unit-only execution; no
  database coverage is claimed.
- Finance-source ESLint, translation lint in all seven locales, and compiled
  inventory parity passed: **547 desktop and 547 phone screens**.
- The local headless settings journey passed at integration `16e8673bdb`, then
  passed again at final product revision
  `cbcbf60d879b04da4e63ee95a7495f0fa3bd5547`, with a clean source tree when started.
  The final run captured **42 states/images** across 1280/390 pixels, with zero
  page errors and zero Finance API requests. It asserts the obsolete error
  shortcut is absent. API port 6540 was not started; own Vite port 6541 closed.
- Flows enter the ordinary fixture Finance menu, save/pause/reopen/resume rent,
  review its missed entry, correct invalid recurrence, retain hidden end drafts,
  create/reopen a yearly schedule, recover search, change weekly days, repair and
  pause software, inspect a scheduled transfer, save/cancel/use templates,
  create/keep/archive categories, reject/correct/cancel rates, read converted
  amounts, retain preferences, save a named tag and complete the local mailbox
  connection check. The coordinator inspected representative desktop/phone
  captures, including invalid fields, archive subject and saved movement.

Final captures and execution metadata are outside Git at
`D:\BuildArtifacts\nessie\finance-completeness-20261107\integration-settings-final`.
Worker Before pairs remain under `implementation\settings\before` in the same
artifact root; the PR must pair them with the final integrated captures for
materially changed states. No screenshots are committed.

## Remaining work

The delivery ledger marks only the scoped implemented settings findings as
integration-verified. C18-009 historical generated movements, C19-003/004/006
reports and analysis, and C19-005/007 aggregation/preferences consumers remain
open or partial. Other domain branches must preserve `FinanceRecords.settings`,
seeded category IDs, optional movement metadata, settings field dispatch and
domain reducer/projection composition when combined.

This does not establish final cross-domain acceptance, live SSO, external
connections, financial backend behavior, native installation or Czech/UK
accountant readiness. Those follow the original brief and follow-up review scope.
