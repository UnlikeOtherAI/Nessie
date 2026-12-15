# Live feeds: build

Eight pull requests, each its own branch from `main`, merged on green as soon as it is verified. Back to the
[overview](overview.md).

## Rules for every PR

* `AGENTS.md` applies: draft until local checks pass, a new release-notes entry, docs in the same PR (a
  standing rule `docs/standards/live-feeds.md` from PR RX on, with a one-sentence signpost in `AGENTS.md`;
  the nessie.works docs section with PR UI), seven locales for every user-visible string.
* Files stay under 500 lines. One shared function sits behind each route, worker tool and MCP tool.
* Feedwire wins over this plan, this plan wins over a brief, the code wins over the plan: report every
  deviation in the PR description.
* Tests run against real Postgres (the team-data and API database suites), never mocks of Tables.
* Every PR states what it did not verify.

## Order

```text
FW ──────────────┐
ST1 ──┬──────────┼──▶ RX ──┬──▶ AG ──┐
      └──▶ ST2   │         │         ├──▶ E2E
DQ ───────▶ DS ◀─┘(ST1)    └──▶ UI ──┘
```

FW, ST1 and DQ start together. Builderella's producer is built in its own repository in parallel, from the
Feedwire spec alone.

### PR FW

`packages/feedwire`: the vendored Feedwire schemas and examples at a pinned commit (byte-for-byte,
`feedwire.upstream.sha256`, `scripts/verify-feedwire-vendor.mjs` wired into `pnpm lint`, `.gitattributes`
`-text`), Ajv validators by direction, the event-schema derivation and the session replay.

Proof: the replay of `examples/session.jsonl` and every reference negative case pass; changing one vendored
byte fails lint (show it red, then green).

### PR ST1

`packages/team-data`: the Tables format version with `td.tables.managed_by`; `managed_table` refusals in rows,
columns, rename, delete, import, the table tools and the routes; `src/feeds/` with `createFeedTables` (column
mapping, reserved keys, system columns, unique indexes) and `writeFeedEvents` for detail tables (batch insert,
`ON CONFLICT (event_id) DO NOTHING`, duplicate count); the system `TableViewer`; the feeds connection budget.

Proof: a managed table refuses each write path; deduplication counts; 2,000-row batches in one transaction; a
feed write leaves `td.changes` untouched.

### PR DQ

`TableQuery` time-bucket grains `minute` and `hour`: schema, validator, compiler, the query interface's grain
picker. Independent of feeds.

Proof: bucket boundaries in the team's time zone and in UTC, including a DST change.

### PR ST2

Deltas and trimming: the state-stream writer (current row, changes rows extended within `tolerance`, `seen_at`
at most once a minute), transactional minute rollups, counters as increases, and
`worker/src/control/feed-rollup-sweep.ts` (folding, the 50-group cap with `other`, tier horizons, `count`
mode, row counts).

Proof, with a fake clock: 1,000,000 synthetic events over a simulated year stay within the
[ceiling](storage.md#ceiling-per-stream); averages from every tier equal averages computed from the raw input;
a state reported every 5 s for a day without change is one changes row. Restart the receiver after an
acknowledged push and before the minute closes. The completed minute retains every accepted sample.
Rerun the sweep and confirm that the completed rows and their totals are identical.

### PR RX

The receiver ([receiver.md](receiver.md)): Prisma `Feed`, `FeedSchemaVersion`, `FeedState`; tokens (create,
reveal once, rotate, revoke); `GET /api/feeds/v1` WebSocket and the HTTPS fallback; the `feed_control` NOTIFY
channel (claim, refresh, revoke); validation through `packages/feedwire`; the rate bucket; writes through ST1
and ST2; `table.changed` publishing; the standing rule `docs/standards/live-feeds.md`.

Proof with a real WebSocket client: every error and close code in Feedwire §8 is produced by the case that
should produce it; two API processes on one database hand a feed over with 4409; a refresh asked on one
process reaches the socket on the other; rotation closes the live socket with 4401; nothing is stored for a
push with one invalid event. Create a feed through the agent tool, issue its first token through either API
instance, and confirm that concurrent requests return the token only once.

### PR DS

The `table` dashboard source ([dashboards-and-agents.md](dashboards-and-agents.md#the-table-dashboard-source)):
Prisma enum and `tableSpec`; reading through `queryTable` in `buildWidgetData`; tier choice for feed streams;
throttled `dashboard.updated` from the feed writer. Branches to extend, from research on 26 November:
`api/src/services/dashboard-sources.ts` (kind switches around lines 119, 234, 319, 374),
`packages/dashboard/src/services/dashboard-widgets.ts` (~326), `dashboard-source-access.ts` (71, 104, 186),
`api/src/routes/dashboards.ts` (~348), `worker/src/control/dashboard-refresh.ts` (150, 363),
`admin/src/facades/dashboards/hooks.ts` (50, 75), `DashboardWorkspacePanel.tsx` (~101).

Proof: a widget on each tier returns the right rows; a viewer without table access sees "no access"; bound
widgets refetch within 2 s of a push and never more than once a second. Fill a stream beyond the detail
row cap while its configured horizon still covers a one-hour widget. Verify the widget reads the
full hour from rollups and shows the coarser grain.

### PR AG

The agent tools and their MCP mirrors ([dashboards-and-agents.md](dashboards-and-agents.md#agent-tools)), the
schema-arrival message into `createdInThreadId`, the creator's notifications.

Proof in a real conversation, not only unit tests: an agent creates a feed, a person reveals the token, a test
producer connects, the schema message arrives in the conversation, and the agent builds a working dashboard
from `feed_schema_read` alone.

### PR UI

The Live feeds tab ([dashboards-and-agents.md](dashboards-and-agents.md#interface)). First step: the screens
and copy designed and reviewed as a first-time user would see them; then the build. Screenshots desktop and
phone (new screens: the Before cell says so), the nessie.works docs section.

### E2E: Builderella

Builderella (its own repository, a Feedwire producer) streams `workers` (state), `jobs` (event) and `queue`
(state) to Nessie running on Maxis. An agent asked "build a build-farm dashboard from the Builderella feed"
builds a status board of workers, queue depth over time, job durations by project and recent failures; the
widgets move while builds run. Recorded with screenshots and the run's numbers (events per second, rows per
tier after the run).
