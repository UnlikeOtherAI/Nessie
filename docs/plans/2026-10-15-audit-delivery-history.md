# Audit remediation delivery history

This preserves completed delivery evidence moved intact from the
[current delivery plan](2026-10-15-audit-delivery-batches.md).

## First delivery: workflow and continuation recovery

Base: `3dfeb83bcd9004f288f56a52ee5dca3c453eef5c` on Nessie main. Existing owners
confirmed that this server-only scope has no new Admin or unmerged UOA identity
prerequisite. Workflow and Boundaries are assembling source in their existing
owned trees on new delivery branches, preserving their original branches.
Parent assembled and pushed `826ba8af8507afc605962dce9140680ef5aaf675`, tree
`4b72f86fd56a24f5020128dcd1830e0a6ed520d8`, on the parent delivery branch:
Workflow `fd7ad9614` plus reviewed N42 `6af333c4c`, integrated as `826ba8af8`.
Only adjacent task additions conflicted; both tasks and their normal dependency
chains were retained. Source review confirmed all Workflow runtime blobs match
the already reviewed canonical implementation except the narrow entry-point
shutdown/export changes; tests and four migrations retain their reviewed blobs.
Main's publication/UOA/Admin behavior and the N42 pre-sweep implementation remain.
[PR #1335](https://github.com/UnlikeOtherAI/Nessie/pull/1335) merged at 12:44:08Z on 2026-10-15 as `843abfea0924d3cf21a8a89b2c0458ad6f6b61a2`, after all twelve required checks on `cc7f508d0741ea68dc3eb3fc5f68d4c1ad2ee61a` passed (CI38733668837 and Desktop38733668889). Main CI is pending; the initial Deploy wake-up skipped promotion, so production delivery is not yet claimed. The original ca866 CI failed three test fixtures; all eleven non-Test required names passed. Corrections b3803d8f6/123711d71/b62b652bb/61127d40a preserve production guards and original assertions while using selected-team and captured-starter fixtures. The minimal worker retry exposed an unsupported fixture context field; its rows/log remain retained. Correction f27ed36a7 constructs schema-valid authority, and all five affected cases then passed separately (worker1/API4), zero failures/skips/cancellations. Parent verified raw hashes and accepted evidence-only c577; its production/test source is identical to f27. Required CI at that earlier checkpoint was pending. Earlier same-source f27 CI38730586176 worker db2 failed447/448 because newsletter-send.test.ts required an exact10/20 claim split and observed14/16. The reviewed fdd3332f1 fixture correction preserves production and all23case names, with22unrelated case ASTs unchanged. One allocated PostgreSQL case then passed with0fail/skip/cancel, checking actual30recipientIDs, exclusive bounded ownership and matching sends once. Parent verified rawhash/totals and explicit child/55452release; evidencecc7f508d0 is pushed with sourceidenticalfdd. Required final-head CI subsequently passed and the PR merged; no broader local gate repeated. No full95-case repeat or issue closure is implied.

The frozen source passed Workflow 93/93 (API66, worker19, team-admin8), N42
2/2 including the real database case beyond 200 requests, and normal API
production-source typecheck36/36. Tests had zero failures/skips/cancellations.
Parent verified the actual totals and all five raw log hashes in the delivery
branch's scoped evidence document. The new isolated database applied all604
migrations; retained606 database and failed fixtures were preserved. Gates ran
sequentially on Maxis with Fedora PostgreSQL, concurrency one/max5GiB, after
explicit release and fresh combined load. Workflow explicitly released all
children and closed its owned55452 tunnel/listener. That allocation is released; the current document allocation is recorded below. The blocked UOA reservation remains unreassigned.

- Workflow branch: `fix/sol-audit-workflow-delivery-20261015`.
- Boundaries branch: `fix/sol-audit-continuation-delivery-20261015`.
- Planned parent branch: `fix/sol-audit-recovery-delivery-20261015`, assembled in
  the existing parent integration worktree; preserve the canonical integration
  branch and return to it for tracker updates.

Workflow owns admission, durable approval effects, maintenance retry and overlap
recovery. Its source donors are the Workflow portions of `9e7ecc595`,
`b76c92566`, `aa1dbd3c8`, `8b3c98cd4`, the approval-effect delivery/test portions
of `45bf4444a`, and the focused approval fixture/task correction `773d0fdce`.
Reconstruct scoped changes on current main, not whole historical snapshots.
Retain the four immutable migrations in order:

- `20261014211900_workflow_admission_context`
- `20261014212000_workflow_approval_effect_recovery`
- `20261014220000_workflow_authority_retry`
- `20261014223000_workflow_execution_admission`

Keep corresponding WorkflowRun/ApprovalRequest schema fields, runtime exports,
actual route/service regressions, worker consumers and documentation together.
Current main already supplies selected-team predicates, live entitlement
decisions and exact-version publication locks. Preserve them. Exclude historical
knowledge implementation changes, N39 route extraction, profile retirement and
unrelated request-log changes. Preserve main's existing app continuation sweep
when changing maintenance lifecycle wiring; apply the N42 contribution below
separately.

The Boundaries contribution is only N42: keyset traversal and per-item failure
isolation in `sweepAppConnectionContinuations`, plus the two focused regressions,
task and evidence. Preserve current `settleAppConnectionRequest` behavior and
original authority. Source donors: the sweep hunk of `c6d75b467`, fixtures
`2528df1db`/`b863a7e00`, and evidence `fe6264dd9`/`a816ab040`. Do not copy the
whole final continuation service or bring in unrelated OAuth/UI work.

Existing proof includes Workflow worker19/19, knowledge15/15, API92/93 with the
sole new backlog fixture omission corrected by approval12/12, and N42 real-PG
2/2 at `116227daca`. These are historical source checkpoints, not verification
of this new main-based tree. After source review, allocate one bounded owner for
the shipped Workflow/approval/migration and N42 cases plus affected compilation
through normal Turbo prerequisites. Required CI must pass before merge. There
is no UI/native change in this cut.

Historical DeepCRM decisions without actual presser identity and old runs
without captured starter authority stay intact and fail closed. Their lack of
trustworthy proof does not prevent valid newer work from recovering. Do not
claim those historical records were repaired or substitute another actor.

Return to the [current delivery queue](2026-10-15-audit-delivery-batches.md#delivery-priority-and-next-stage-plan).
