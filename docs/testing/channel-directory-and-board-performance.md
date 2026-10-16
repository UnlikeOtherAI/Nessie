# Channel directory and board read performance

The owning surfaces are the existing Channels directory, channel detail and
project board. Their navigation entries remain the doorways. No product UI or
response contract is added by PERF-05.

Channel recency reads one newest indexed message per thread, then folds those
timestamps per channel. Directory and detail both use
`loadLastMessageAtByChannel(..., { includeDeleted: true })`; tombstones and
system activity retain recency. The agent conversation room chooser keeps its
existing live-message-only default. Neither path groups full message history.

Unread counts apply two disjoint scans: messages newer than the container
watermark whose root has no override, and messages newer than each explicit
root watermark. A root override may be older than the container watermark.
Equal timestamps retain the root-id sentinel and reply-id tie rules. Own,
deleted and hidden system messages are excluded; rendered ticket work events
are included. Existing raw migrations already supply thread/time/id and
root/time message indexes, so no additional message index is proposed.

Run-derived task reads use one request-owned canonical authorization reader.
It fetches at most 256 distinct runs per batch, including their run and trigger
bases, and resolves the viewer and grantors for those collections. Board cards,
epics, progress children, task lists and agent child progress share that path.
Native cards perform no run/identity lookup. Grant decisions never persist
beyond the read, and nullable message identity prevents a run ledger receiving
a reply's message grant.
The reader belongs to `@nessie/runtime`; API consumers import its public
export directly, without an API service that merely re-exports the domain.

Run the parent-owned `test:directory-board-performance` Turbo task with filters
for `@nessie/api`, `@nessie/runtime` and `@nessie/team-admin`, concurrency 1,
an exported dedicated migrated `DATABASE_URL`, `TZ=UTC`,
`TURBO_FORCE=true`, and the standard test encryption ring where required:

- API: `test/channel-directory-performance.test.ts`,
  `test/directory-board-performance.test.ts`, `test/directory-board-performance-fixture.test.ts`,
  `test/channel-last-message.test.ts`,
  `test/unread-badges.test.ts`, `test/run-derived-records.test.ts` and the
  existing task epic route tests.
- Runtime: `test/run-derived-record-access.test.ts` and
  `test/disclosure-access.test.ts`.
- Team administration: `test/task-hierarchy-reads-db.test.ts` and
  `test/board-placement.test.ts`.

The database matrix seeds ordinary members and admins in two independent
teams, private lineage, exact-destination standing grants, revoked grants,
trigger-message grants and foreign-team run references on local cards. The
independent oracle declares expected visible kinds before invoking the reader;
epic progress counts only those kinds. Unread regression compares every row
against an exhaustive in-memory cursor oracle, including legacy cursors.

Fixture construction owns its organization and user IDs before issuing writes.
Failure recovery and normal cleanup clear only that organization's circular
project/owning-team links, then delete its root and exact tracked users in one
transaction. Cleanup is idempotent. The real-Postgres recovery regression
injects faults after committed base-user, admin-user and independent-team
binding writes and verifies a separate fixture survives unchanged. Earlier
failed setup remains preserved: the SQL evaluator records a read-only inventory
of preexisting fixture organizations and the actual task-table row count.
The base disclosure seed keeps its existing two-argument call boundary and
returned IDs for disclosure, history, unread and run-derived test callers.
Its new optional scope lets the larger board fixture own all users together.
The performance fixture also calls the ordinary canonical organization-policy
bootstrap. It is created after API startup, so relying on startup reconciliation
left its organization without any policies. The retained browser fixture then
correctly refused task Documents with `NO_MATCHING_ALLOW` (403) for both roles.
This is corrected in fixture construction, without changing product policy or
hand-editing the failed organization. The browser now requires a real 200 from
the epic's Documents GET before accepting a role's journey.

The 2026-10-16 Maxis checkpoint at `b7a162032` used the freshly migrated
`nessie_interface_perf_20261016_05` database. The focused Turbo gate passed
20 API, 24 runtime and 25 team-admin cases, with no failures or skips. Its
first attempt exposed the synthetic board's missing required position; the
fixture was corrected and both logs retained. The normal prerequisite
typecheck chain also passed all 36 tasks. These are behavior/type results,
not latency measurements. Evidence is under `verification-20261016` below.

The recovery checkpoint at `8c7d722fa` passed 24 API, 24 runtime and 25
team-admin cases on Maxis, with zero failures/skips, plus all 36 normal
prerequisite typecheck tasks. Test tasks executed against the dedicated database;
four unchanged prerequisite tasks were replayed. Full owner ESLint passed after
the final inherited whitespace fixes at `3b369608d`. Both the original lint
failure and successful repeat remain in `recovery-20261016`.

Store durable evidence outside worktrees at
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-05/`.

The structural SQL evaluation passed on clean Maxis source `3b369608d`, tree
`15364baab70b63e33e8d736a8545d6c9884fda3c`, against PostgreSQL 16.15 on
Minis. `sql-20261016-01/database.json` has SHA-256
`95ee8b79c27ee768f9d75a3e8af076d9930c8c585b03921c0c2e21d4a97caac5`.
Frozen `95fa` source blobs and their hashes are recorded inside that result.
The historical metadata/basis algorithm keeps current canonical authority
imports; it establishes query-shape work, not historical product HTTP latency.

| Fixture cards | Compared own cards | Distinct runs | Frozen metadata SQL | Current scalar SQL | Batch SQL |
| --- | --- | --- | --- | --- | --- |
| 50 | 45 | 40 | 890 | 890 | 30 |
| 500 | 450 | 400 | 8,900 | 8,904 | 58 |

Native cards are included in the own-card comparison. The remaining five/fifty
foreign-team references are a separately declared correctness correction:
the frozen reader admitted all of them; the candidate admitted none. Own-card
booleans matched the independent fixture oracle, with identical 251/2,501-byte
decision arrays. Those arrays are not HTTP response sizes. Five alternating
four-connection pool probes per path include transaction BEGIN transport and
remain descriptive, not accepted pool-wait or API-latency estimates.

Unread/recency equality passed at 1,000, 10,000 and 100,000 generated replies,
100 roots and ten explicit root watermarks, including an override older than
the container watermark. The fixture also contains ten trigger messages.
Last-plan shared block hits for unread were 28 to 91, 201 to 98 and 1,931 to
240; recency was 24 to 4, 197 to 4 and 1,927 to 5. The smallest unread fixture
pays the fixed split/cursor lookup cost; larger histories avoid full scans.
Recency uses the existing thread/time/id keyset index. Five warmups and thirty
alternating server EXPLAIN samples per pair were retained, but elapsed results
are unreviewed because physical Minis/PG and Maxis load was not continuously
qualified. Stalled telemetry probes are preserved without assigning a cause.

All three proposed task indexes are explicitly deferred (F20). At 20,552
actual task-table rows, existing indexes bounded default/explicit/sprint/no-sprint
reads to 38/7/4/6 shared blocks. Project recency used 23/8/6/7 blocks and
1,236,992 bytes; board recency used 39/8/6/7 and 1,040,384 bytes; board plus
iteration recency used 39/8/13/7 and 1,040,384 bytes. Most reads kept their
existing board/iteration index, and project recency still sorted. No consistent
read-work improvement justifies the additional index and write maintenance.

The rolled-back fifty-row timestamp update produced 75,024 WAL bytes and
1,780 block hits with existing indexes, versus 90,836/2,612, 107,578/2,290 and
93,668/2,241 for the three candidates. These are single sequential probes with
different page/buffer states, not isolated causal ratios. Every concurrent
build held an observed granted `ShareUpdateExclusiveLock`; an exact fixture
update completed while an old snapshot was held. Build elapsed includes that
artificial barrier and is not a production migration estimate. Every candidate
was dropped in `finally`; no production index or migration was added, so no
new migration upgrade test applies. The 20,552 rows include the retained
51-task first fixture, the 501-task owning board and 20,000 independent-team
background tasks. Two earlier failed fixture organizations were inventoried
and preserved; no global purge or live-content mutation was performed.

The corrected fixture at `29503912b` passed the scoped API gate again: 24 real
database cases, zero failures/skips, fixture ESLint and all 36 prerequisite
typecheck tasks. The API typecheck executed; 35 unchanged dependency tasks were
replayed. Failed browser attempts remain alongside successful repeats, including
the initial detail-envelope assertion, cold Vite timeouts, incorrect non-member
composer assertion, loading-child capture and missing fixture-policy refusal.

The real API/Vite journey at clean `29503912b`, tree
`64672576b44097553529db3f4a9720f1be374233`, passed eight 50/500-card,
member/admin, desktop/phone cells. All 32 captures were inspected. Loaded first
epic pages contained ten entitled children at 50 cards and 25 at 500; full
20/200-child equality remains the API oracle's proof. Actual decoded HTTP body
sizes were 18,487/173,314 bytes for the 50/500 board reads, 1,986/1,979 bytes
for member/admin channel lists, 1,004/1,005 bytes for detail, and 1,137 bytes
for each successful task Documents read. These are candidate observations,
not historical transfer reductions. Navigation-aborted streams and one thinking
request remain counted in the request ledger. Vite source transfer is not a
production-bundle result.

The lead then personally drove four 500-card member/admin desktop/phone cells
on that same retained API. Each reached 25 entitled children and 150/200 epic
progress, real Documents 200, the member composer/admin Join state, with no
overflow or page errors. All 20 lead captures were individually inspected;
the final child captures, rather than earlier loading frames, establish loaded
content. The earlier lead refusal/transition evidence remains in
`root-20261016-review-r1`. This is scoped real-API local-bootstrap correctness,
not live external UOA, production transfer or latency acceptance.

Final automated manifest: `browser-20261016-06/browser.json`, SHA-256
`12eb45ff348abc485af188c68082960baa9342863f7f8292558b79ad1680ce69`.
Lead manifest: `root-20261016-review-r2/root-review.json`, SHA-256
`1b6694f940b006cc4c2f9f99f79bc3785ec25c5f4b42d7961b2224412d8af259`.
Both live below the durable PERF-05 directory; environment, inspection and
screenshot-hash companions record Chrome 155.0.8059.40 and the declared
1280/390 px profiles. After explicit lead release, ordinary fixture cleanup
exited zero, both 6024/6025 listeners closed and the exact retained organization
was absent. Earlier failed organizations remain preserved.

Quiet SQL timing qualification is queued, not waived. Retained elapsed SQL and
pool samples remain unaccepted until continuous physical Minis/PG and Maxis
load can qualify a reserved repeat. Final integrated performance acceptance is
also separate from these pinned structural and correctness checkpoints.

The local-only evaluators under
`admin/e2e/interface-performance/scenarios/perf-05/` run with
`node --import tsx <path> --evidence <absolute directory>`:
`database.js` executes the frozen `95fa` channel and run metadata algorithms
from verified Git blobs, keeping canonical authority imports current. Historical
query-shape evidence, current scalar-versus-batch counts and HTTP timing are
distinct proofs; this driver makes no historical HTTP timing claim. It probes
pool acquisition with four connections and temporarily compares three task
indexes against 500 owning cards and 20,000 independent-team background tasks,
including storage size, timestamp-update WAL/buffer work and concurrent-write
availability during an observed index-build lock. `browser.js` starts this worktree's real
API/admin on 6024/6025, validates health and Vite HMR, then uses admitted local
sessions to open Channels, a channel, the board List view and an epic's dialog
at 1280 and 390 px, including one constrained CPU/network interaction case.
That case boots the Vite source graph unthrottled before each full-page
navigation, then applies 4x CPU, 80 ms latency and 200 kB/s download constraints
to the channel and board/epic interactions. It is not cold-start evidence.
The earlier cold Vite attempts timed out at channel boot and board boot and
remain preserved, including the completed channel interaction in the latter.
Members must reach the composer; an admin managing a room without joining must
read its messages with no composer. The evaluator checks both dispositions.
Epic capture waits for loaded child rows, checks their IDs against the independent
visible-kind oracle and scrolls them into view on phone. A section shell or
loading placeholder alone is insufficient rendered evidence.
It rejects an
existing server. Both executables assert the allocated database name before
writing a fixture; neither is invoked by CI.

Pass `--manual-review` to the browser evaluator to retain its final 500-card
fixture and healthy servers after the automated journeys. It prints only
resource/user IDs and the release-marker path, never a bearer token. A reviewer
can issue an in-memory synthetic session using the same local session helper,
drive the owning routes, then create the named `review-complete` marker. The
evaluator cleans its exact fixture and stops both servers only after that
explicit release. The marker records release, not visual acceptance.
