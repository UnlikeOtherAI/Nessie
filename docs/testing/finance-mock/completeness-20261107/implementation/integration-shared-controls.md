# Shared control integration

All three `t3/finance-shared-controls` commits, through
`3fdea5cee2d1c35cfa628ca0bd15b924f11902ba`, are integrated in merge
`5bb824abcfd6f274b5035f6d9ec8c4aa0c111d33`. Typed fact/table/calendar and
record presentation, accessible fields, shared Checkbox props and scoped
responsive geometry coexist with report charts and compact task presentation.

The merge retained both reportChart and FinanceTable rendering. Finance locale
conflicts were combined with a strict recursive three-way union: unrelated
report keys and the new weekday validation key survive in every locale; a
conflicting value would have stopped integration. The fixture server now uses
one options object for plugins/cache name, and the compact caller uses that
contract. Dialogs and pages share the same field-error/whole-form-notice rule,
so precise field errors do not gain a second form notice.

Coordinator verification on Maxis:

- **154 focused Turbo unit cases**, zero failures/skips, no database coverage.
- Focused Finance, Checkbox, route page and session-test ESLint passed.
- Strict no-emit UI graph rooted at FinanceMockScreen/FinancePage passed with
  this worktree's own protocol source aliases and a bounded 5 GiB heap.
- All seven locales, navigation checks with seven tests and source parity for
  547 desktop/547 phone screens passed.
- Combined compact replay: **40 receipts**, clean product revision
  `5bb824abcfd6f274b5035f6d9ec8c4aa0c111d33`, including ordinary entry,
  invalid/corrected/canceled tasks, reviewed payment, short viewport actions,
  retained stack, shared Help/WebMCP controls and team retirement.
- Combined report replay: **52 receipts** at the subsequent test-only commit
  recorded in `integration-controls-reports-replay/receipt.json`. That commit's
  product code matches the compact replay. It exercises report queries,
  analyses, source paging/Back, cash/split/delete/import/payment/refund effects,
  exact rates, preferences and team retirement at 1280/390. Runtime errors and
  Finance API requests are empty.

The report journey initially expected Keep transaction to leave the editor.
The shared confirmation correctly returned to its actual editor origin. The
journey now verifies that path before reopening the deletion confirmation;
no product behavior was weakened for the test.

Artifacts remain outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107`, in
`integration-controls-compact-tasks` and `integration-controls-reports-replay`.
The coordinator inspected phone account validation and payment review, desktop
analysis/chart tables and category split sources. The worker's broader 86-state,
multi-theme/locale/viewport control-pattern evidence and 145 L-series
dispositions remain in [shared controls](shared-controls.md).

These are shared-pattern repairs, not approval of every page. Remaining family
composition, compact-task adoption, inline feedback/tag tasks, final changed-state
pairs and source/accountant comparison stay open. Analysis with no series still
has a redundant None column/empty legend; include that in report page finishing.
No backend, provider, native, live SSO or statutory readiness is claimed.
