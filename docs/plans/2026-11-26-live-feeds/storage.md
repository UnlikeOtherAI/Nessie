# Live feeds: storage, trimming and deltas

Every stream of a feed lands in the team's Tables database, never in the main database. A feed's **policy**,
chosen when it is created, says how much is kept in full and for how long anything is kept. Past the full
window Nessie keeps changes instead of repeats and averages instead of samples, so a stream's size has a fixed
ceiling whether the producer sends a thousand events or ten billion. Back to the [overview](overview.md).

## Policy

```ts
// packages/schemas/src/feeds.ts
type FeedPolicy =
  | { mode: 'count'; keep: 100 | 1_000 | 10_000 | 100_000 }   // the last N events per stream, nothing else
  | { mode: 'time'; detail: 'PT1H' | 'P1D' | 'P7D';            // kept in full
      keep: 'P1D' | 'P7D' | 'P30D' | 'P90D' | 'P1Y' }          // kept at all; detail ≤ keep
```

The creation dialog offers presets and a custom choice:

| Preset | Policy |
| --- | --- |
| Last 100 entries | `count`, 100 |
| Last hour in full, a year of summaries | `time`, PT1H, P1Y |
| **Last day in full, 30 days of summaries** (default) | `time`, P1D, P30D |
| Last week in full, a year of summaries | `time`, P7D, P1Y |

A person can change the policy later. Shortening it trims at the next sweep; lengthening it keeps only what
still exists.

## Tiers (time mode)

| Tier | Holds | Kept for |
| --- | --- | --- |
| detail | every event (event streams) or every change (state streams) | `policy.detail`, and never more than the newest 100,000 rows |
| minute | one row per minute and group | 1 day |
| hour | one row per hour and group | 90 days |
| day | one row per day and group | `policy.keep` |

No tier outlives `policy.keep`. Rollups are built as buckets close, from the tier below (minute from detail,
hour from minute, day from hour), so deleting an aged tier loses nothing the next one has not already
summarised. Widgets read the finest tier that covers the window they show
([dashboards-and-agents.md](dashboards-and-agents.md#choosing-a-tier)).

A **group** is one combination of the stream's `dimension` and `status` values (for a state stream, also its
key). A bucket keeps at most 50 groups: the 49 with most events and one `other` that sums the rest.

## Tables per stream

| Stream kind | Tables (keys) |
| --- | --- |
| `event` | `feed_<feed>_<stream>` (detail), `feed_<feed>_<stream>_rollup` |
| `state` | `feed_<feed>_<stream>` (current: one row per key), `feed_<feed>_<stream>_changes` (detail), `feed_<feed>_<stream>_rollup` |

`<feed>` is a slug of the feed name, cut so keys stay within Tables' 63 characters. In `count` mode there is no
rollup table, and a state stream keeps its current table and the newest N changes.

### Columns

| Feedwire type | Tables kind |
| --- | --- |
| `string` with `values` | `enum` (Tables allows 200 choices; Feedwire allows 200 values) |
| `string` | `text` |
| `integer` | `integer` |
| `number` | `decimal` |
| `boolean` | `boolean` |
| `timestamp` | `instant` |
| `json` | `text`, serialized (Feedwire's 32 KiB cap equals Tables' cell limit) |

A field whose name Tables reserves (`id`, `created_at`, `updated_at`, `created_by`, `updated_by`) becomes column
`f_<name>`. The mapping is stored in `Feed.streams` and shown by `feed_schema_read`.

System columns: detail tables get `event_id` (text, unique, empty when the producer sent no `id`),
`event_time` and `received_at` (instant). Current tables get `since` (when this state began) and `seen_at` (last
time it was reported). Changes tables get `since`, `until` and `samples`. Rollup tables get `grain` (enum
`minute`, `hour`, `day`), `bucket_start` (instant), `events` (integer), the group's columns, and per measure
`<m>_count`, `<m>_sum`, `<m>_min`, `<m>_max`, `<m>_last` (and `<m>_increase` for counters). A unique index on
`(grain, bucket_start, group columns)` makes folding idempotent.

## Deltas

The schema tells Nessie what may be stored as a change instead of a sample:

* **State streams store changes, not repeats.** For each key Nessie compares the new state with the last one:
  `status` and `dimension` values exactly, measures within their `tolerance`. Equal: the open changes row's
  `until` and `samples` advance, nothing new is written (and `seen_at` is written at most once a minute).
  Different: the open row closes, a new one opens, the current row updates. A worker reporting every 5 s that
  stays `online` at 3 % CPU for a day is one row, not 17,280.
* **Measures are averaged, not sampled.** Every accepted state sample updates its minute's count, sum,
  min, max and last value in the team's Tables database in the same transaction as the state change.
  The writer upserts the minute rollup row under its unique bucket and group key. An API restart or a
  connection handover can resume from these rows. Averages stay exact at every tier.
* **Counters store increases.** A `counter` measure's buckets record the increase over the bucket (a value
  lower than the previous one counts as a reset: the increase is the new value).
* **Status changes survive trimming.** In the rollups a status is a group, so "failed builds per project per
  hour" stays countable for the whole retention after the individual failures have aged out of detail.
* **Details go first.** `detail`-role and `json` fields exist only in the detail tier.

Event streams are facts, not states: every event is stored in detail (deduplicated by `id`) and summarised in
the rollups.

## Ceiling per stream

| Table | At most |
| --- | --- |
| detail (or changes) | 100,000 rows |
| rollup | minute 1,440 × 50 + hour 2,160 × 50 + day 365 × 50 = 198,250 rows |
| current (state) | one row per key; more than 10,000 keys answers 4006 |

Both stay under Tables' 250,000-row table limit. A feed counts against the team's `maxTables` (200),
`maxColumns` (300 per table) and `maxBytes` (2 GiB); when a new stream does not fit, the producer gets 4006 and
the feed shows "Out of room in Tables".

## Writing

* A feed writer in `packages/team-data/src/feeds/` (`createFeedTables`, `writeFeedEvents`, `foldFeedRollups`,
  `trimFeedTables`) writes the physical tables directly, under a system `TableViewer`. It does not go through
  `writeRows`: that appends a `td.changes` history row per call, which is never purged, and updates
  `td.tables.row_count` on every write. Feed tables have no per-write history; their row counts are refreshed
  by the sweep.
* A new Tables format version adds `td.tables.managed_by` (`feed:<id>` or null). Row, column, rename, delete
  and import paths, the table tools and the interface refuse writes to a managed table with `managed_table`;
  the interface shows "Fed by <feed name>". Reading, querying, views and export are unchanged.
* Pushes for one feed arriving within 200 ms share one transaction (up to 2,000 rows); each push is still
  answered only after the commit. Deduplication is `INSERT … ON CONFLICT (event_id) DO NOTHING`, and the
  number skipped is the push's `duplicates`.
* Feeds use their own connection budget (`NESSIE_FEEDS_POOL_MAX`, default 2 per process, a new
  `createTeamDataConnections` option) so a busy producer cannot take the 3 connections people's table edits
  use.
* After each commit: `table.changed` for the stream's tables and `dashboard.updated` for dashboards reading
  them, each at most once a second.

## The sweep

`worker/src/control/feed-rollup-sweep.ts`, modelled on `team-data-purge-sweep.ts`: every 60 s under
`withSweepLock(pool, 'feed-rollup', …)`, for each ready team database that has feeds, claiming `td.meta` key
`feed_rollup_at`. Per stream, in one transaction each:

1. fold closed event minutes from detail. State minutes are already saved by the writer. Upsert closed
   hours from minutes and closed days from hours, capping groups at 50. Serialize folding and writing for
   the same stream. If an accepted late sample changes a folded minute, recompute its retained parent
   buckets in the same transaction. Keep finer buckets until their parent has been committed;
2. delete detail rows older than `policy.detail` or beyond the newest 100,000, and tier rows past their
   horizon (`count` mode: detail rows beyond the newest N). Persist the detail eviction watermark with
   these deletes so readers can see which windows still have full detail;
3. refresh `td.tables.row_count`.

Every step is an idempotent upsert or a bounded delete, so a crashed or repeated sweep converges.

## Schema changes

* A new field adds a column (and its rollup columns); a new stream adds its tables, or answers 4006 when they
  do not fit.
* A removed field keeps its column; new rows leave it empty and `feed_schema_read` lists it as no longer sent.
  A removed stream's tables stay until the policy has trimmed them empty, then are dropped.
* A field whose `type` or `role` changes is refused with 4005, "rename the field": migrating stored values
  between types is not worth its risk.

## Deleting a feed

The token stops working at once (4401). The person chooses: keep the tables (they become ordinary tables,
`managed_by` cleared, editable) or delete them (to the Tables bin for 30 days, like any deleted table).
