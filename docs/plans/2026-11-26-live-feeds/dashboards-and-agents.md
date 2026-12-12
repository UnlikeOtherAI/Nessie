# Live feeds: dashboards, agents and the interface

How people and agents use a feed once data arrives. Back to the [overview](overview.md).

## The `table` dashboard source

A third `DashboardSourceKind`, next to `http` and `static`, reads Tables data at view time instead of
storing fetched datasets. It serves any table, not only feed tables.

```ts
// packages/schemas/src/dashboards.ts (new)
type TableSourceSpec =
  | { from: 'table'; tableId: string; query: TableQuery }                    // any table or view
  | { from: 'feed'; feedId: string; stream: string; window: FeedWindow;      // a feed stream, tier chosen
      query: Omit<TableQuery, 'from'> }
type FeedWindow = 'PT15M' | 'PT1H' | 'PT6H' | 'P1D' | 'P7D' | 'P30D' | 'P90D' | 'P1Y'
```

* Prisma: `DashboardSourceKind` gains `table`; `DashboardDataSource` gains `tableSpec Json?`. The worker refresh
  (`worker/src/control/dashboard-refresh.ts`) skips `table` sources; they have no datasets.
* Reading: `buildWidgetData` (`packages/dashboard/src/services/dashboard-widgets.ts`) runs `queryTable` with the
  viewer's own Tables access (`resolveTableViewerForUser`), maps the result to `DashboardOutputColumn[]`, and
  then binds, filters and states exactly as for a dataset. `DASHBOARD_MAX_ROWS` (2,000) caps the query's
  `take`. A viewer who cannot read the table sees the widget's existing "no access" state.
* Every branch that switches on `http | static` (listed in the research notes in [build.md](build.md#pr-ds))
  learns `table`. Admin types in `admin/src/facades/dashboards/hooks.ts` follow.

### Choosing a tier

For `from: 'feed'` the source picks the finest tier that still covers `window`, then a time bucket that keeps
the series under 2,000 points:

| Window | Event stream reads | State stream reads | Bucket |
| --- | --- | --- | --- |
| Full retained detail covers the window | detail | changes (as steps) or rollup minutes | minute (≤ 6 h), hour |
| ≤ 1 day | rollup `grain = minute` | rollup minute | minute or 5 minutes |
| ≤ 90 days | rollup `grain = hour` | rollup hour | hour or day |
| longer | rollup `grain = day` | rollup day | day or week |

Choose detail only if the requested start is inside the configured detail horizon and after the
stream's eviction watermark. The watermark includes rows trimmed by the row cap or count policy.
If detail covers only the end of the window, choose the finest rollup that covers the whole range.
Report any part of the range that has aged out of every tier.

Averages from rollups are `sum / count`, so they are exact at every tier. A widget showing a rollup says so in
its footer ("hourly averages"), so coarser resolution is visible, not hidden. Status boards read a state
stream's current table directly.

`TableQuery` gains time-bucket grains `minute` and `hour` (`packages/schemas/src/team-data/query.ts` and the
compiler in `packages/team-data/src/query/`); today the finest grain is a day.

## Live updates

The feed writer publishes `dashboard.updated` (`{dashboardId, revision}`) for every dashboard with a widget on
a written table, at most once a second per dashboard, and `table.changed` for the table. Admin already
invalidates `widgetDataAll` on `dashboard.updated` (`admin/src/facades/agents/realtime.ts`), so bound widgets
refetch through the normal access check. Embedded widgets keep their 60 s polling.

## Agent tools

One shared function per operation behind the worker tool, the MCP tool and the route, as in Tables.

| Tool | Effect | Notes |
| --- | --- | --- |
| `feed_list` | read | feeds the agent's person can see: name, state, streams, policy, last event |
| `feed_schema_read` | read | the current schema with every stream's fields, roles, units and descriptions, the column map, the tables and which tiers hold data, row counts, last event, and fields no longer sent |
| `feed_create` | write | name and policy. Answers the feed id and the link where a person reveals the token; never the token |
| `feed_schema_refresh` | write | asks the live producer for its schema again (or on its next connection) |
| `feed_update` | write | name, policy, pause or resume |
| `dashboard_source_create` | write, existing | accepts kind `table` with a `TableSourceSpec` |

Tables' own tools (`table_query` and the rest) read feed tables like any other and refuse writes with
`managed_table`. Schema text (names, descriptions) reaches agents as data in tool results, never as
instructions ([Feedwire §12](https://github.com/UnlikeOtherAI/feedwire/blob/main/SPEC.md#12-security-considerations)).

When an agent created the feed (`Feed.createdInThreadId`), the first valid schema posts a system message into
that conversation: "Builderella described 3 streams: workers, jobs, queue. Read them with feed_schema_read."
The person who created a feed gets a notification for the first schema and for state `full`.

The tool descriptions teach the method, not a fixed board: read the schema first; a state stream with a
`status` field is a status board; a measure with a `time` is a time series; a `dimension` is a bar or donut
split; event streams with a `status` give failure counts; pick the window first and let the tier follow.

## Interface

A **Live feeds** tab in the Tables section (`/tables/feeds`), shown when Tables is enabled. Seven locales.

* **List**: name, state chip (Waiting, Live, Last seen …, Paused, Out of room, Description has errors),
  streams, last event, policy in words ("Last day in full, 30 days of summaries"). Empty state explains feeds in
  one sentence and offers **New feed**.
* **New feed**: name, policy (the four presets, then Custom: full-detail window and keep-for). Creating shows
  the token once with Copy, the endpoint `wss://<host>/api/feeds/v1`, the header to send, and a link to the
  Feedwire spec. Closing asks "Copied the token? It will not be shown again."
* **Feed page**: state and last connection; each stream with its fields (name, type, role, unit,
  description), its tables (links into Tables) and row counts per tier; **Refresh description**; schema
  versions with what changed; policy (editable); **Rotate token**, **Pause**, **Delete** (asks: keep the
  tables as ordinary tables, or delete them).
* Phone: the list and feed page stack; the token panel keeps Copy within reach.

Exact layouts, copy and states are designed in PR UI's first step ([build.md](build.md#pr-ui)) before code.
