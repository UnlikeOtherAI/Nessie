# Threads performance verification

The owning surface is Threads (`/threads`), reached from the shell's Threads
entry. Open thread and the earlier-replies control remain the full-history
doorways. This change adds no product UI.

The API regression is `api/test/thread-activity-performance.test.ts`. Its
synthetic isolated organization has two independent teams, a member and admin,
long followed histories, hidden/deleted roots, hidden newest replies, self
replies, timestamp ties and more than 200 grant-bearing exceptions. It compares
counts, order, cursors, read markers and follow changes with the frozen exhaustive
reference from product commit `95fa0a3860ed4042a13acb3bb8db8541eb920fee`, rather
than using the optimized read model as its own oracle. Its UOA-bound case proves
that absent live identity fails closed; a successful live UOA-provider journey
requires the independent common fixture and is reported separately.

`packages/runtime/test/disclosure-predicate-sql.test.ts` compares the runtime's
SQL containment compiler with its ordinary predicate against PostgreSQL for
unrestricted, partially held and fully held bases, autonomous/agent viewers and
denied humans. Existing disclosure-grant tests retain ownership of private
lineage, expiry and granter revocation semantics.

Run package tests through the registered focused Turbo gate with `DATABASE_URL`
exported for the task's dedicated migrated database. Shared script/Turbo wiring
is owned by the integration run. Do not run these tests against production or
the shared development fixture. Cleanup is scoped to the fixture organization.

The local headless consumer scenarios are under
`admin/e2e/interface-performance/scenarios/perf-03/`. They reuse the common
HTTP fixture and measure 1/25 cards plus the full-history doorway on desktop
and phone. They prove rendering and attempted request counts, not database
latency. Set `PERF03_ASSERT_BOUNDED=1` for the candidate to enforce at most three
activity/summary GET attempts and zero per-card root/history GETs before
interaction. Leave it unset when capturing the frozen baseline's known budget.

Real database timing/work/plan evidence and browser screenshots are stored
outside worktrees under the integration run's durable `PERF-03` directory.
Measurements remain pending until the shared Maxis lane and dedicated database
are allocated. No timing claim is inferred from these controlled HTTP fixtures.
