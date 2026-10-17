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

The independent admin gate is `test:thread-inbox-performance`; the combined
`test:interface-performance` admin gate also includes PERF-01's startup tests
and runs after that predecessor is integrated. Shared script/Turbo wiring is
owned by the integration run. Do not run these tests against production or the
shared development fixture.
Cleanup is scoped to the fixture organization. The signed-session route test
uses production token admission, active session/refresh rows and the real routes
and database; its actor is never supplied by the fixture.
The controlled UOA route regression runs the same real admission and real
database with a signed `/org/me` provider transport. Admission, directory and
canonical entitlements share exactly the same fetch/resolver references. It
checks a positive disclosed inbox, hidden newest replies, selected-team
isolation, scope retirement, and next-request UOA revocation/team retirement.
The accepted central admission guard refuses an active organization member whose
selected external team was retired. All three reads must return 403 with
`UOA_SELECTED_TEAM_REQUIRED`, no data envelope, bodies or root identifiers,
despite retained local membership rows. Every request must make one fresh signed
provider read. Restoring the team permits the next read; organization-wide UOA
revocation also returns 403. The earlier empty 200 fixture contract is superseded
by that shared admission correction, rather than a thread-specific policy.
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

At the earlier `0e30343ca` checkpoint on Maxis, the dedicated database had all
618 migrations and Prisma generation completed. Runtime's focused gate passed 20 tests, the independent admin gate
passed seven, and lint/typecheck for API, runtime, schemas, client-core and admin
passed all 80 Turbo tasks at `0e30343ca` (76 cache hits). These are correctness
and build checks, not latency measurements.

The API retry at that revision recorded 16 passes, five failures and one timeout
cancellation with no skipped tests. Four failures were teardown errors from the
fixture's newly explicit `Project.teamId` reference; teardown now clears that
reference before deleting its teams. The UOA case used the earlier retired-team
admission contract. The shared selected-team correction now requires 403 before
any inbox data is returned; this fixture follows that accepted guard. Both
failed logs remain in the durable evidence
directory. The exhaustive comparison hit its existing 180-second timeout; phase
diagnostics now distinguish seeding, independent references, candidate pages,
state changes and cleanup on its next run. Its fixture, assertions and frozen
oracle remain unchanged pending that diagnosis. A preceding connection-closure
failure has no established cause and is retained as failed evidence.

The repaired API gate's latest execution and remaining SQL diagnosis are recorded
below. Real SQL measurements/EXPLAIN, production browser comparisons,
desktop/phone screenshots and independent manual inspection remain pending.
No timing claim is inferred from the
controlled HTTP fixtures. Existing mock consumers carry additive summary
responses; index-consistency rows carry the
rich root and recent replies. The separately owned read-cache fixture requires
the same two summary responses in its integration change.

## Current-main execution and timeout diagnosis

The unchanged API/runtime gate ran on Maxis at `d0d213dbd7`, against the allocated
DB07 (620 migrations), after ordinary frozen dependency setup restored the
missing private package exports. Runtime passed 21/21. API passed 21/22, with
zero failures/skips and one cancellation: the original 180-second exhaustive
case timed out again. It still uses 35 selected roots and 240 replies per root,
plus two independent-team roots. No oracle, assertion, fixture dimension or
timeout was weakened. The positive signed-session and controlled UOA HTTP cases,
rich metadata/root-marker case, body-free badges and system-root control passed.

The phase receipt is descriptive, not a latency comparison. Seed finished at
3.202 s; member DM/reference work reached 55.957 s; four member candidate page
requests reached 105.844 s. Admin DM/reference work reached 120.888 s; its four
candidate page requests reached the 180 s deadline. The subsequent read/mute/
follow assertions had not completed. Each reference phase is one exhaustive
request, while each candidate phase contains four requests; those totals alone
do not establish a per-request regression. The full failure remains in
`PERF-07/inbox-oracle-maxis-d0d213dbd7-attempt2.{json,log}` outside the checkout.

The final selected-team gate at the same revision passed 67/67 with zero
failures/cancellations/skips, including main's membership-authentication
PostgreSQL fixture. Normal API/runtime owner lint/typecheck passed 72/72 Turbo
tasks (22 cached). These checks preserve normal prerequisites and do not turn
the cancelled inbox gate green.

`api/scripts/diagnose-thread-activity.ts` is a standalone descriptive evaluator
for DB07 only. After normal prerequisites, run it with `node --import tsx` and
an absolute durable `--evidence` directory. It preserves the same 35-by-240
fixture and frozen reference; each member/admin, limit-1/25 cell runs three
alternating pairs before and after explicit `ANALYZE`. A separate unrestricted
two-selected-root/eight-reply, member/limit-25 control measures fixed work.
Every frozen wire field, including real root/latest bodies and authors, must
match; new rich metadata has its separate exhaustive JavaScript check outside
the measured requests. Each result records actual marker-drained query counts,
query duration, materialized rows/bodies, content/response bytes and semantic
hashes. SQL is saved without bound values. The slowest statement groups and
aggregate/grant/preview statements get bound `EXPLAIN (ANALYZE, BUFFERS)` plans,
including JIT details, through a separate PostgreSQL connection. Synthetic
UUIDs are redacted from plan text. It changes no JIT, planner, timeout or
session execution settings. Partial progress survives a failure; fixture cleanup
remains scoped. Three descriptive pairs with overlapping host activity are not
the required five-warm-up/30-pair qualified performance evidence.

The evaluator completed at `8260b90b7a`: 60 requests, 30 matching pairs and ten
separate rich-oracle checks. Each table row has three samples per variant before
and three after explicit `ANALYZE`; bodies, content bytes and response bytes were
identical across those samples. The full fixture has 37 total roots and 8,880
replies; the tiny fixture has four total roots and 32 replies, of which two roots
belong to the selected team.

| Actor / page | Query events, frozen → candidate | Materialized message bodies | Content bytes | Activity response bytes |
| --- | --- | --- | --- | --- |
| Member / 1 | 2,608 (+ 0 or 4 unmarked `SELECT 1`) → 49 | 7,630 → 4 | 2,046,650 → 1,071 | 1,328 → 4,576 |
| Member / 25 | 2,608 (+ 4 unmarked `SELECT 1`) → 49 | 7,630 → 100 | 2,046,650 → 26,775 | 29,432 → 110,632 |
| Admin / 1 | 19 → 21 | 7,630 → 5 | 2,046,650 → 1,340 | 1,322 → 4,769 |
| Admin / 25 | 19 → 21 | 7,630 → 125 | 2,046,650 → 33,500 | 29,282 → 115,457 |
| Tiny member / 25 (2 rows) | 19 → 20 | 18 → 8 | 4,782 → 2,122 | 2,427 → 8,819 |

Actual totals retain every query event, including four exact unmarked `SELECT 1`
events in eleven of the twelve long frozen member reads; their origin is not
assumed. The measurement helper's marked drain queries are excluded separately.
The admin adds two queries and the tiny case adds one; the richer activity GET
also has a larger response because it now includes the card data. These service
counts do not include the old client's per-card reads and do not establish
end-to-end HTTP transfer savings. The report separately retains top-level
Prisma result rows, nested content-bearing records and all SQL fingerprints.

All 84 bound `EXPLAIN (ANALYZE, BUFFERS)` plans used cached buffers (zero shared
read blocks). None emitted a JIT section: JIT remained enabled with its normal
100,000 cost threshold, while maximum captured cost was 72,836.96. Maximum plan
execution was 46.950 ms and maximum planning was 87.183 ms. Thus this run does
not reproduce a JIT explanation or a candidate SQL regression for the earlier
timeout; it does not prove the earlier run's plans or load caused that timeout.

Descriptive service medians before/after `ANALYZE` in milliseconds were member
limit 1: frozen 15,481/10,410 and candidate 641/509; member limit 25:
13,502/15,196 and 501/440; admin limit 1: 605/662 and 193/289; admin limit 25:
622/683 and 248/311. Tiny medians were 217/188 and 244/168. Each has only three
samples, no warm-up and overlapping external work. Maxis admission was 19.98 GiB
free/25% CPU, Fedora 0%; the separate PostgreSQL host had 35.81 GiB free/100% CPU.
These are descriptive diagnosis, not accepted latency improvements.

The complete raw results, SQL, 84 plans and analysis are retained on Maxis and
Minis under `PERF-07/thread-sql-diagnosis-8260b90b7a/`; the adjacent `.json`/`.log`
retain launch and phase receipts. Both fixture cleanups completed before the
SQL lane was released. The original combined 180-second failure remains intact.
The [root SQL review](../evidence/2026-10-16-interface-performance/root-thread-sql-review.json)
checks all thirty matching semantic-hash pairs and eighty-four plan metadata
records, plus the operators in three named representative plans. It preserves
the extra admin/tiny queries and remaining history-wide metadata work.

The admitted test repair separates member pagination, admin pagination and the
read/mute/follow/team sequence into three independently owned 180-second cases.
Every case still seeds the complete 35 + 2 roots × 240 replies and owns its
cleanup. The same actor assertion block runs for each identity; state assertions
retain their original order. AST accounting finds the exact same multiset of 22
static assertion expressions; the frozen oracle and fixture source hashes are
unchanged. Body-free badge, rich sentinel, system-root and HTTP cases are untouched.
This repairs test ownership, not a reproduced production query regression.

At immutable `938df74f4a`, the normal Maxis Turbo rerun passed API 24/24 and
runtime 21/21, with zero failures, cancellations or skips. All 38 normal tasks
passed, with 36 prerequisite cache hits. Member, admin and state cases completed
with their independent cleanups in 27,248.5 ms, 20,589.3 ms and 23,744.7 ms. The
same full fixtures, frozen reference and original assertion accounting remain
unchanged. Signed-session and fresh controlled-UOA request-proof cases also
passed, including the next-request selected-team refusal.

`inbox-oracle-maxis-938df74f4a-attempt1.{json,log}` and its sanitized `-plan.json`
are retained on Maxis and Minis. The gate's 2m6.226s elapsed time is descriptive;
it is neither a qualified production latency sample nor evidence that the
earlier combined timeout was a production query regression. That failed run and
the sixty-read/eighty-four-plan diagnosis above remain retained independently.
The adjacent `gap-and-original-inbox-938df74f4a-manifest.json` records byte counts
and SHA-256 hashes for the raw original/rich gap REDs, their three rendered
GREENs and this actual inbox gate, on both hosts.
