# Live feeds

Status, 26 November 2026: plan. Nothing is built.

A live feed lets any system stream its data into a team. The system (a **producer**) connects to Nessie over a
WebSocket, Nessie asks it for its schema, and from then on every event it sends is validated and stored in the
team's [Tables](../2026-11-17-team-databases/overview.md) database, compacted to a retention the person chose
when they created the feed. Agents read the schema and build dashboards, designs or anything else their tools
reach; widgets bound to a feed update live.

Nessie speaks [Feedwire](https://github.com/UnlikeOtherAI/feedwire), an open protocol (MIT) published for
this, so producers such as the public [Builderella](https://github.com/UnlikeOtherAI/builderella) build fleet
never depend on anything private to Nessie. Builderella is the first producer and the end-to-end test.

## Table of Contents

| Page | What it fixes |
| --- | --- |
| This page | Why, what exists, the rulings, the decisions, what is not in this round |
| [Receiver](receiver.md) | Nessie's Feedwire endpoint: tokens, sessions across API instances, validation, limits, errors |
| [Storage](storage.md) | Where each stream lands in Tables, trimming policies, deltas, rollups, bounds, schema changes |
| [Dashboards and agents](dashboards-and-agents.md) | The `table` dashboard source, live updates, agent tools, the interface |
| [Build](build.md) | Pull requests in order, file ownership, verification, the Builderella check |

## Why

Dashboards today read an HTTP API Nessie polls or a file someone uploaded. Systems that know when something
happens, a build farm finishing a job or a worker going offline, have no way to tell Nessie, and polling them
is late and costly. A team that wants a build-farm board, a deploy log or a sensor wall needs data pushed in,
kept for weeks or a year without filling the database, and described well enough that an agent can build the
board from it without being told what each field means.

## What exists today

| Piece | Where | Used for |
| --- | --- | --- |
| Dashboards, 8 widget kinds, versions, grants | `packages/dashboard`, `packages/schemas/src/dashboards.ts`, Prisma `Dashboard*` | the boards themselves |
| Dashboard sources `http` and `static` | `DashboardSourceKind` (Prisma), `api/src/services/dashboard-sources.ts`, `worker/src/control/dashboard-refresh.ts` | a third kind, `table` |
| `dashboard.updated` live event | `packages/schemas/src/realtime-ws-payloads.ts`, `admin/src/facades/agents/realtime.ts` | refreshing widgets |
| 17 dashboard agent tools | `worker/src/run/pa-tools/dashboards.ts`, `dashboard-edit.ts` | agents building boards |
| Tables: a Postgres database per team | `packages/team-data` | storing the streams |
| Table queries with aggregates and time buckets | `packages/team-data/src/query/` | reading streams and rollups |
| Public WebSocket routes with their own auth | `api/src/routes/executor-daemon-socket-route.ts`, `api/src/routes/kelpie.ts` | the feed socket |
| Secret shown once, hash stored | `ChannelWebhook` (`api/src/services/channel-webhook-intake.ts`) | feed tokens |
| Cross-instance realtime | `api/src/realtime/hub.ts` (`PgRealtimeTransport`, LISTEN/NOTIFY) | reaching the instance that holds a socket |
| Per-database sweeps with claims | `worker/src/control/team-data-purge-sweep.ts`, `withSweepLock` | trimming and rollups |
| A protocol vendored byte-for-byte with a hash gate | `packages/billing-statement-protocol`, `scripts/verify-billing-protocol-vendor.mjs` | the Feedwire schemas and examples |

## Rulings (Ondrej, 26 November 2026)

1. An incoming WebSocket, "a callback for a WebSocket that can just receive any information", for dashboards
   built from the data and updated live. Builderella is the test scenario.
2. A protocol on the socket: on connect Nessie requests the schema, the agent builds an interface from it
   (dashboard, designer, whatever its tools reach). The schema is explored when the feed's token is first used
   and can be refreshed; any agent can build on it.
3. Data goes into Tables, so the main database does not fill up.
4. Each token carries its retention: the last N entries, or a time from a day up to a year. Past 100,000 items
   Nessie must not keep everything: it tracks changes and compacts.
5. Trimming strategies: keep a recent window (the last hour, day or week) in full, then prune and average.
   Where the schema shows a value did not change, store only deltas.
6. The protocol lives in its own public repository, MIT, because the coordinator is public: done,
   [UnlikeOtherAI/feedwire](https://github.com/UnlikeOtherAI/feedwire).
7. The protocol is a safety net: nothing that is not valid against it is accepted, and anything invalid is
   answered with an error. Feedwire v1 makes this normative (validation of every message and event,
   all-or-nothing pushes, no data before a schema).

## Decisions for Ondrej to overturn

| Decision | Why |
| --- | --- |
| Called **Live feeds**, a tab of the Tables section (`/tables/feeds`) | the data lives in Tables; "feed" is the protocol's word |
| "Keep the first week or day, or the last hour" read as the most recent hour, day or week in full | detail matters most for what just happened; rollups keep the older picture |
| Default policy: the last day in full, kept 30 days | covers a week-over-week board without filling anything |
| Anyone who can create tables can create a feed; any agent can too, but only a person ever sees a token | a token is a write credential; the person pastes it into the producer |
| Feed tables are read-only for people and agents | the producer is their only writer; edits would be overwritten or break rollups |
| One rollup table per stream, with a `grain` column (minute, hour, day) | three tiers in one table keep a 20-stream feed inside the 200-table team limit |
| At most 50 dimension combinations per rollup bucket, the rest as "other" | keeps every rollup table under the 250,000-row table limit |
| Feedwire's JSON Schemas and examples vendored byte-for-byte at a pinned tag, with a hash gate | the same pattern as the billing-statement protocol; Nessie tests run the spec's own vectors |
| When an agent creates a feed, the first schema is posted into that conversation | the agent that set the feed up carries on without polling |

## Not in this round

* Nessie connecting out to producers (pull). Feedwire is producer-initiated.
* Percentiles over rollups (they need stored sketches); percentiles work over the detail window only.
* Editing or deleting individual feed rows; exporting feeds other than through Tables' export.
* Feeds shared across teams, and public (unauthenticated) feeds.
* A Feedwire client library published by Nessie. Builderella writes its own producer from the spec.
