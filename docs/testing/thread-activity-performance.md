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
than using the optimized read model as its own oracle. A second exhaustive
JavaScript reference verifies all new rich metadata: readable previews and their
bodies, latest external body, counts, last reply, unread replies and participants.

There is one intentional correctness change from the frozen activity row:
its tuple comparison disagreed with the existing card badge's canonical read
semantics when a root marker's UUID sorts after a reply at the same timestamp.
The new row/summary preserve the old card's unread badge. Conversely a legacy
timestamp reads every reply at that timestamp. Fixed UUID/timestamp regressions
compare the actual old card count owner (`loadUnreadReplyCounts`) and retain the
frozen oracle's old activity disagreement explicitly; the frozen oracle is not
rewritten to agree with the candidate SQL.
The frozen full result is evaluated once per unchanged actor/state; pagination
assertions slice that independently ordered reference and check every cursor and
all rows. The DM badge cases also cover muted rooms, hidden-only unread history,
a granted older reply behind hidden newest replies, and grant revocation.

`packages/runtime/test/disclosure-predicate-sql.test.ts` compares the runtime's
SQL containment compiler with its ordinary predicate against PostgreSQL for
unrestricted, partially held and fully held bases, autonomous/agent viewers and
denied humans. Existing disclosure-grant tests retain ownership of private
lineage, expiry and granter revocation semantics.

Run package tests through the registered focused Turbo gate with `DATABASE_URL`
exported for the task's dedicated migrated database:

```sh
pnpm exec turbo run test:interface-performance --filter=@nessie/api --filter=@nessie/runtime --concurrency=1
```

The admin gate also includes PERF-01's startup tests and runs after that
predecessor is integrated. Shared script/Turbo wiring is owned by the integration
run. Do not run these tests against production or the shared development fixture.
Cleanup is scoped to the fixture organization. The signed-session route test
uses production token admission, active session/refresh rows and the real routes
and database; its actor is never supplied by the fixture.
The controlled UOA route regression runs the same real admission and real
database with a signed `/org/me` provider transport. Admission, directory and
canonical entitlements share exactly the same fetch/resolver references. It
checks a positive disclosed inbox, hidden newest replies, selected-team
isolation, scope retirement, and next-request UOA revocation/team retirement.
This is controlled provider proof, not a production UOA credential journey.
The contract leg also verifies that malformed caller input remains a 400 while
invalid server-produced output reaches the global 500 handler without exposing
the invalid value or its schema error in the response.

The local headless consumer scenarios are under
`admin/e2e/interface-performance/scenarios/perf-03/`. They reuse the common
HTTP fixture and measure 1/25 cards plus the full-history doorway on desktop
and phone. They prove rendering and attempted request counts, not database
latency. Set `PERF03_ASSERT_BOUNDED=1` for the candidate to enforce at most three
activity/summary GET attempts and zero per-card root/history GETs before
interaction. Leave it unset when capturing the frozen baseline's known budget.

The opt-in `perf-03-real-interactions` scenario has no HTTP interception. With
the same-revision real API and admin running at the assigned ports, export the
dedicated `DATABASE_URL`, the API's task-only `NESSIE_AUTH_SECRET` and
`PERF03_REAL_API=1`, then invoke the runner using `node --import tsx` and select
that scenario. It creates isolated product fixtures, issues an ordinary signed
local session with real registry/refresh rows, posts through the card composer,
marks read, opens the earlier history, observes explicit API follow changes in
the inbox, and reloads with another selected-team session. Run one sample with
zero warm-ups on desktop and phone; interaction duration is not latency evidence.
The fixture cleans up its own organization after each viewport. Positive UOA
authority is separately exercised in the real database route regression above.

Real database timing/work/plan evidence and browser screenshots are stored
outside worktrees under the integration run's durable `PERF-03` directory.
The real database runner is `api/scripts/measure-thread-activity.ts`, invoked
with `node --import tsx` and an absolute `--evidence` directory. It requires the
exact allocated database `nessie_interface_perf_20261016_03`. It records five
warm-ups and 30 alternating service-read samples at 1/25 inbox rows and 400
replies per root, plus one structural query/materialization comparison with
hidden replies and grants. The latter is explicitly not a latency sample.
Each fixture's dedicated tables are analyzed before warm-ups/counts so the SQL
plans use its actual scale rather than empty-database statistics.

The dedicated database exists. Migration, focused gates, real measurements and
desktop/phone screenshots remain pending the shared Maxis execution lane.
No timing claim is inferred from the controlled HTTP fixtures. Existing mock
consumers carry additive summary responses; index-consistency rows carry the
rich root and recent replies. The separately owned read-cache fixture requires
the same two summary responses in its integration change.
