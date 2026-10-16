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

The 2026-10-16 Maxis checkpoint at `b7a162032` used the freshly migrated
`nessie_interface_perf_20261016_05` database. The focused Turbo gate passed
20 API, 24 runtime and 25 team-admin cases, with no failures or skips. Its
first attempt exposed the synthetic board's missing required position; the
fixture was corrected and both logs retained. The normal prerequisite
typecheck chain also passed all 36 tasks. These are behavior/type results,
not latency measurements. Evidence is under `verification-20261016` below.

SQL measurement, conditional task-index investigation, write/locking costs and
headless rendered-flow evidence remain required before adoption. Store them
outside worktrees at
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-05/`.
No performance gain or index admission is claimed until those measurements run.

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
at 1280 and 390 px, including one constrained CPU/network case. It rejects an
existing server. Both executables assert the allocated database name before
writing a fixture; neither is invoked by CI.

Pass `--manual-review` to the browser evaluator to retain its final 500-card
fixture and healthy servers after the automated journeys. It prints only
resource/user IDs and the release-marker path, never a bearer token. A reviewer
can issue an in-memory synthetic session using the same local session helper,
drive the owning routes, then create the named `review-complete` marker. The
evaluator cleans its exact fixture and stops both servers only after that
explicit release. The marker records release, not visual acceptance.
