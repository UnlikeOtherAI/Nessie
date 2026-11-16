# Browser request budget

Run `pnpm --filter @nessie/admin test:e2e:request-budget` on a local machine
with pnpm dependencies and Playwright Chromium installed. It refuses CI.
By default Docker supplies Postgres; an external local fixture is supported below.
For qualification set `NESSIE_API_PORT=5671` and `NESSIE_ADMIN_PORT=5672`;
both use the shared dev-port resolver, including its `.env` support and defaults.
Docker Postgres uses `REQUEST_BUDGET_POSTGRES_PORT` (default 55871) and container
`nessie-fast-g-pg`; occupied resources are an error, never adopted or deleted.
An external database's address and port come from `REQUEST_BUDGET_DATABASE_URL`.
The Postgres image comes from the existing
`nessie-agents-speed-pg` container. No existing database is read or changed.

The command generates a missing Prisma client, deploys migrations into its throwaway Postgres,
builds the worker with its dependencies and the production admin through Turbo
(`TURBO_CONCURRENCY=1`, required), starts the API with its embedded worker and Vite preview,
bootstraps a local owner, and seeds 300 named agents plus projects, rooms, people
and messages. It signs in through the bootstrap/session APIs and gives Chromium
that session in the admin's normal localStorage key. No browser request is mocked.
To do is enabled on the seeded ordinary agent so its list really loads.
The existing real-store HTTP model fixture supplies deterministic model metadata
and inference if the worker asks; API routes, database, queue and browser stay real.
Missing private dependency exports are prepared with the repository's audited
`scripts/prepare-private-git-packages.mjs` recipe, without enabling lifecycle hooks.

Its automatic production build step uses one task and the existing 5 GiB heap:

```powershell
pnpm exec turbo run build --filter=@nessie/worker --filter=@nessie/admin --concurrency=1 --no-daemon --env-mode=loose
```

Each walk includes a full 60-second idle window plus navigation and quiet waits;
three walks therefore take at least three minutes after setup. Build, migration,
seed and startup time depend on the host and its cache. A complete cold run has
not yet been timed; do not treat the idle minimum as an end-to-end estimate.
One headless Chromium browser runs all pages and walks sequentially.

The API and preview processes, browser, Postgres container and anonymous volumes,
and temporary uploaded bytes are removed in `finally`, including on failure.
JSON evidence and server logs remain in the printed OS temporary directory,
outside the checkout. Force-killing Node bypasses `finally`; inspect ownership
before removing any surviving resource. Do not use a shared developer database.

## External database and SSH tunnel

On a build host without Docker, set `REQUEST_BUDGET_DATABASE_URL` to the connection
URL of a dedicated local test server. The connection role must be able to create
databases. The suite creates a unique `request_budget_*` database, migrates and
seeds only that database, then drops it in `finally`. The supplied database and
server are left in place. No existing users or application data are changed.

For Maxis using the fixture server on Minis, keep this tunnel open on Maxis for
the complete command, including cleanup:

```powershell
ssh -N -L 55871:127.0.0.1:55871 ondre@Minis.local
```

In the shell running the suite, set `REQUEST_BUDGET_DATABASE_URL` to the same
loopback fixture connection URL used on Minis, and `TURBO_CONCURRENCY=1`.
Set `REQUEST_BUDGET_DATABASE_TRANSPORT` to describe that tunnel. The runner prints
and records this label with its host and revision and in every table's
`timings include` column. Use `SSH tunnel Maxis to Minis` for qualification.
API, preview and Chromium run
on Maxis; Postgres runs on Minis. Browser and `Server-Timing` durations include
the database tunnel's latency; the request and SQL counts retain the same meaning.
Without an explicit label an external fixture is recorded as external PostgreSQL.

## Read the result

The table shows each cold page, first tab opening, return to that tab, and a
visible idle minute. API is the number of browser requests started during that
window, including failed or cancelled attempts. Budget comes from
`admin/e2e/request-budget/budgets.json`. Repeats list repeated method plus path
and sorted query parameters; distinct cursors are distinct requests. Repeats
fail cold/tab windows even below budget. Idle permits repeated polling within
its four-request allowance. Images and stream connections have separate columns;
admin static resources do not count. API HTTP errors, unfinished calls and missing
`Server-Timing` also fail, so a broken page cannot pass by fetching less.
Fetch-based avatar relays, including normal no-picture 404s, count as images;
avatar mutations remain API calls. API traffic is scoped to this stack's two origins.
`dbOperations` sums the Prisma-operation counts reported by the API; `maxRequestMs`
is the slowest browser API request in the window. These are diagnostic columns,
not replacements for the server's per-endpoint query assertions.

`result.json` preserves every request's key, resource classification, Chromium
network timing fields, duration, HTTP status, failure and raw `Server-Timing`.
Runner event timestamps use a monotonic millisecond clock; durations use Chromium's
`responseEnd` where available. Counts, rather than wall time on a busy machine,
are the gate. A page is ready when its configured content is visible, followed
by a one-second quiet API window (15-second deadline); SSE is excluded from that
wait. Cold pages use new browser contexts. Tabs start from a warmed About page,
then click the actual strip and return via About. No navigation uses a dev build.

Set `REQUEST_BUDGET_RUNS=3` for three walks in one stack to reveal count spread.
The process exits 1 if any row fails, retaining all measured rows.
Idle counts starts within exactly 60 seconds; response draining does not extend
that window. Counter checks run with `node admin/e2e/request-budget/check.mjs`.

## Identity-provider limitation

**UOA round trips are not measured.** The table explicitly labels this local
install as having no IdP; zero would incorrectly claim the admission budget passed.
`api/test/uoa-billing-statement-fixtures.ts` supplies signing keys and response data,
billing suites inject `fetchImpl`, and `api/test/uoa-identity-directory.test.ts`
injects `loadPage`. They are in-process doubles, not an HTTP provider usable by
the running API. A counting stand-in needs the signed login/assurance and refresh
contracts, bound subject/org/team fixtures, roster, billing capabilities, provider
configuration and an egress-approved test transport. It must count outbound
attempts by path (including retries and shared calls), take snapshots per window,
and distinguish cold process admission from warm reuse. This tranche changes no
product transport or authentication to make a fake reachable.

Provider counts also have a server-side home in the HTTP burst assertions in
`api/test/uoa-request-read.test.ts`. Selected-team boot uses reusable admission;
org-only recovery routes retain their per-request `/org/me` read under
[session assurance](../standards/uoa-session-assurance.md). A warm-boot target
must not be interpreted as permission to cache those recovery reads.

## Add a page

Add an entry to `budgets.json`: unique `id`, `kind: "cold"`, `path`, a Playwright
`ready` selector for loaded content, and `maxRequests`. `:id` expands to the seeded
ordinary agent. Tab entries name the URL tab value in `tab`, its accessible `label`,
and a `ready` selector for mounted content, with
`maxRequests` and `maxReturnRequests`; idle entries supply `durationMs`.
For sign-in or team switching, add a new explicit action kind to the runner,
seed its prerequisite outside the measurement window, then observe before the
person's first click. Unknown kinds fail. Never increase budgets to hide traffic.

## Server assertions

`api/test/support/query-count.ts` reuses production request instrumentation.
`requestQueryCount(response.headers['server-timing'])` returns `{ queries,
uoaCalls }` after `app.inject()`, including admission, and rejects missing spans.
`countRequestQueries(async () => operation(), uoaOrigin)` wraps a domain operation;
use an observed Prisma client and normal `safeFetch` as its inline documentation
describes. Prisma operations are counted, not individual SQL statements generated
inside one operation. Separate scopes remain independent under concurrency.

For an actual SQL-statement budget, construct one `createPrismaQueryCounter(prisma)`
per isolated Prisma client with query-event logging enabled. It serializes its
measurements and drains events with excluded marker queries before/after each
operation, so delayed relation statements are counted. Never share that client
with unrelated requests or background workers. It also returns the operation's
request-scoped UOA count. Disconnect the client when the test finishes.
When wrapping `app.inject()`, take UOA calls from `requestQueryCount` on its
response header instead: Fastify creates a child request scope of its own.
