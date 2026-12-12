# Where request time goes

Chapter of [deployment.md](../deployment.md). Four instruments answer "why is
this page slow": the `Server-Timing` header on every API response, the API
slow-request log, the API and worker slow-query log, and Postgres's own
statement statistics. The first three ship with the code; the fourth is a
manual, one-time change on the database host, described at the end.

## `Server-Timing` on every API response

Every response the API sends through Fastify carries four spans:

```
Server-Timing: admission;dur=1104.2, uoa;dur=1071.9;desc="3 calls", db;dur=18.4;desc="7 queries", total;dur=1131.0
```

| Span | What it measures |
|------|------------------|
| `admission` | The auth gate (`registerGlobalAuthHook`'s `preHandler`): session, voice or agent credential verification, including the UOA and database work it does. About 0 on a public route. |
| `uoa` | Every outbound HTTP call to the UOA origin (`UOA_BASE_URL`) made while serving the request, summed, with the count in `desc`. Measured in `safeFetch`, the one egress chokepoint, to the response headers; a retried read counts each attempt. Admission's `/org/me` and `/org/assurance/validate` reads land here, as do avatar, directory and billing calls. |
| `db` | Every Prisma operation the request ran (model calls, raw queries, operations inside a transaction), summed, with the count in `desc`. Each is wall time including any wait for a pooled connection. |
| `total` | Fastify's `reply.elapsedTime` when the response is sent: the whole request on this replica. |

`uoa` and `db` are sums, so calls made concurrently can add up to more than
`total`. `uoa` is part of `admission` when admission made the calls. The
remainder, `total − admission − (handler's uoa + db)`, is the handler's own
CPU, other egress (Ledger, MinIO) and serialisation.

Streams the API hijacks (SSE, WebSocket upgrades) write their own headers and
carry no `Server-Timing`.

**How it is built.** `@nessie/runtime`'s `request-timing.ts` holds a
request-scoped store in `AsyncLocalStorage`; `api/src/lib/request-timing.ts`
roots each request in it at `onRequest`, before the rate limiter, and writes
the header at `onSend`. `safeFetch` and the Prisma observer add to whatever
store is current; work outside a request — the worker, boot, sweeps — has no
store and adds nothing. Nothing is module state, so replicas and concurrent
requests never share a counter.

### Reading it

- **Browser devtools:** Network → select a request → Timing. The spans appear
  under "Server Timing".
- **From a page's console** on a tenant host such as
  `https://acme.nessie.works`:

  ```js
  performance.getEntriesByType('resource')
    .filter(entry => entry.name.startsWith('https://api.nessie.works/'))
    .map(entry => [entry.name, entry.duration, entry.serverTiming])
  ```

  The API sends `Timing-Allow-Origin: <origin>` for exactly the origins its
  CORS check admits (`isOriginAllowed`: `NESSIE_CORS_ORIGINS`, team and
  organisation hosts under `NESSIE_TEAM_HOST_BASE_DOMAIN`, the desktop shell,
  and local dev origins in local mode). Without it a browser hides
  `serverTiming` from cross-origin pages; any other origin gets no
  `Timing-Allow-Origin`.
- **curl:** `curl -s -o /dev/null -D - https://api.nessie.works/api/health | grep -i server-timing`.

### What the numbers point at

- `admission` close to `total` and `uoa` close to `admission`: the request is
  waiting on UOA during sign-in checks, not on Nessie.
- A high `db` with a high count: an N+1 read. Find the route in the slow-query
  log or `pg_stat_statements` below.
- A high `db` with a low count, while `pg_stat_statements` shows the same
  statements as fast: the time is spent waiting for a pooled connection. See
  the pool arithmetic below before raising anything.

## Slow-query log

`NESSIE_DB_SLOW_QUERY_MS` (default `250`; `0` turns it off) sets the
threshold. The API and the worker log each Prisma operation at or over it to
stderr as one line:

```
[db.slow-query] {"model":"Message","operation":"findMany","durationMs":412,"route":"/api/channels/:channelId/messages","method":"GET"}
```

`route` is the Fastify route pattern, never the concrete URL, and is `null` in
the worker and outside a request. Raw queries log `model: null` and an
operation such as `$queryRaw`. **Arguments, SQL parameter values and result
rows are never logged**: the observer is handed only model, operation and
duration. For the SQL text itself, use `pg_stat_statements`.

Read it on the host with
`docker compose -f infrastructure/compose/docker-compose.prod.yml logs nessie-api nessie-worker | grep db.slow-query`.

## Slow-request log

`NESSIE_SLOW_REQUEST_MS` (default `500`; `0` turns it off) sets the threshold.
The API logs each request at or over it, once it has been answered, as one
line:

```
[request.slow] {"route":"/api/auth/session","method":"POST","status":200,"totalMs":3043,"admissionMs":0,"uoa":{"count":9,"ms":2811,"calls":[{"path":"/auth/token","atMs":12,"durationMs":470,"status":200},{"path":"/org/me","atMs":498,"durationMs":655,"status":200,"upstream":{"queue":210.4,"total":640.1}}]},"db":{"count":41,"ms":88,"top":[{"op":"User.findUnique","count":6,"ms":14}]}}
```

It is the request's `Server-Timing` with the detail a header has no room for:

- `uoa.calls`: every UOA call in the order it finished, up to 64. `path` is the
  UOA path with identifiers replaced (`/org/organisations/:id/teams/:id`),
  `atMs` the offset from the start of the request, `status` the HTTP status
  (absent when the call failed before UOA answered). `upstream` is UOA's own
  `Server-Timing` for the call: `queue` is how long it waited for one of UOA's
  two product-API slots, `total` how long UOA spent on it. Calls whose offsets
  overlap ran together; calls that follow each other ran in series.
- `db.top`: the eight `Model.operation` pairs that took the most time, with how
  often each ran. A raw query is `raw.$queryRaw`.

It carries route patterns, path shapes, counts and durations only: **no URL,
query string, argument, body or identifier**. A stream or socket the handler
took over is never logged, however long it stays open.

Read it on the host with
`docker compose -f infrastructure/compose/docker-compose.prod.yml logs nessie-api | grep request.slow`.
To see what a sign-in costs, filter for `/api/auth/session`, `/api/auth/refresh`
and `/api/auth/uoa/team`; a route with many `/org/me` calls in series is asking UOA
the same question more than once.

## Connection pool size

`NESSIE_DB_POOL_MAX` (default `10`, set explicitly on the API and worker in
`docker-compose.prod.yml`) bounds each pool in each process; the Prisma pool
gets it as `connection_limit`. Per process:

| Process | Connections at most |
|---------|---------------------|
| API replica | `poolMax` Prisma + `poolMax` shared `pg.Pool` (realtime, memory capture, thought search) + 1 realtime `LISTEN` + 1 local-inference `LISTEN` = `2 × poolMax + 2` = **22** |
| Worker | `poolMax` Prisma + `poolMax` `pg.Pool` + 1 `LISTEN` (queue and local-inference wake-ups) = `2 × poolMax + 1` = **21** |

Production peak, during a deploy's blue-green swap: 2 API replicas (44) + 1
worker (21) = **65**, plus the one-shot `migrate`/`reconcile` containers
(Prisma opens connections lazily; these run sequentially and hold a few),
Infisical's own pool when the `secrets` profile runs, and your `psql`
sessions. The `pgvector/pgvector:pg17` image keeps Postgres's default
`max_connections = 100`, so the margin is about 20.

Team databases add a third term. Each process opens at most
`NESSIE_TEAM_DATA_POOL_MAX` (default `3`) connections to team databases,
across every team, because a connection belongs to one database and teams
cannot share a pool ([team tables](../standards/team-tables.md)). In local
mode the API runs the worker embedded and each builds its own, so 6. At the
deploy peak that is 2 API replicas + 1 worker = 3 × 3 = **9** more, **74** in
all, which leaves a margin of about 11. Each team role also carries
`CONNECTION LIMIT 8`. Raise `max_connections` to 200 before heavy use of
Tables, in the manual window described below, then redo this sum.

That is why the setting stays at 10. At 12 the swap alone needs
`2 × 26 + 25 = 77` and the margin all but disappears. If `Server-Timing`
shows pool waits (high `db`, fast statements), raise `max_connections` on the
database first — a restart, so the same manual window as below — or put a
pooler in front of it; then raise `NESSIE_DB_POOL_MAX` and redo this sum. Check
the live ceiling with `SHOW max_connections;` and the live count with
`SELECT count(*) FROM pg_stat_activity;`.

## Postgres statement statistics (manual runbook)

Production Postgres runs the stock `pgvector/pgvector:pg17` image with no
`pg_stat_statements`, no slow-statement log and no I/O timing. These are
**not** set in `docker-compose.prod.yml`, on purpose: `redeploy.sh` runs
`docker compose up -d nessie-postgres` on every deploy, and a changed
`command:` on that service makes Compose recreate the database container in
the middle of an automatic deploy, while the old API is still serving. The
settings are applied by hand instead, and persist in the data volume
(`postgresql.auto.conf` under `PGDATA`), so later deploys neither undo them nor
restart the database.

Run from `/srv/nessie` on the host, outside a deploy (the deploy lock is free:
no Deploy workflow running).

1. **Reloadable settings — no restart:**

   ```sh
   docker compose -f infrastructure/compose/docker-compose.prod.yml exec -T nessie-postgres \
     psql -U nessie -d nessie -v ON_ERROR_STOP=1 <<'SQL'
   ALTER SYSTEM SET log_min_duration_statement = '250ms';
   ALTER SYSTEM SET log_parameter_max_length = 0;
   ALTER SYSTEM SET log_parameter_max_length_on_error = 0;
   ALTER SYSTEM SET log_lock_waits = on;
   ALTER SYSTEM SET track_io_timing = on;
   SELECT pg_reload_conf();
   SQL
   ```

   `log_parameter_max_length = 0` keeps bind values — user data — out of the
   Postgres log; the statement text Prisma sends carries `$1` placeholders.

2. **`pg_stat_statements` — one restart:**

   ```sh
   docker compose -f infrastructure/compose/docker-compose.prod.yml exec -T nessie-postgres \
     psql -U nessie -d nessie -c "ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements';"
   docker restart nessie-postgres
   docker compose -f infrastructure/compose/docker-compose.prod.yml exec -T nessie-postgres \
     psql -U nessie -d nessie -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements;"
   ```

   `docker restart` keeps the container and its configuration, so it is not a
   recreate. The API and worker drop their connections for the few seconds the
   database is down and reconnect; choose a quiet moment. The extension is
   created by hand and not by a migration, because `CREATE EXTENSION` fails on
   any database started without the preload, which would park every deploy
   and every developer's local database behind it.

3. **Verify:** `SHOW shared_preload_libraries;`, `SHOW log_min_duration_statement;`,
   then:

   ```sql
   SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time, 1) AS mean_ms,
          rows, left(query, 120) AS query
   FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20;
   ```

   `SELECT pg_stat_statements_reset();` starts a fresh measurement window.
   Slow statements appear in `docker logs nessie-postgres`.

**Undo:** `ALTER SYSTEM RESET <setting>;` for each, `SELECT pg_reload_conf();`,
and for the preload a `docker restart nessie-postgres` after
`ALTER SYSTEM RESET shared_preload_libraries;` (drop the extension first).
