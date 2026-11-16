# Browser request budget

Run `pnpm --filter @nessie/admin test:e2e:request-budget` on a local machine
with Docker, pnpm dependencies and Playwright Chromium installed. It refuses CI.
It owns ports 5671/5672/55871 and container `nessie-fast-g-pg`; occupied resources
are an error, never adopted or deleted. The Postgres image comes from the existing
`nessie-agents-speed-pg` container. No existing database is read or changed.

The command generates Prisma, deploys migrations into its throwaway Postgres,
builds the worker with its dependencies and the production admin through Turbo
(two tasks maximum), starts the API with its embedded worker and Vite preview,
bootstraps a local owner, and seeds 300 named agents plus projects, rooms, people
and messages. It signs in through the bootstrap/session APIs and gives Chromium
that session in the admin's normal localStorage key. No browser request is mocked.
To do is enabled on the seeded ordinary agent so its list really loads.

The API and preview processes, browser, Postgres container and anonymous volumes,
and temporary uploaded bytes are removed in `finally`, including on failure.
JSON evidence and server logs remain in the printed OS temporary directory,
outside the checkout. Force-killing Node bypasses `finally`; inspect ownership
before removing any surviving resource. Do not use a shared developer database.

## Read the result

The table shows each cold page, first tab opening, return to that tab, and a
visible idle minute. API is the number of browser requests started during that
window, including failed or cancelled attempts. Budget comes from
`admin/e2e/request-budget/budgets.json`. Repeats list repeated method plus path
and sorted query parameters; distinct cursors are distinct requests. Repeats
fail cold/tab windows even below budget. Idle permits repeated polling within
its four-request allowance. Images and stream connections have separate columns;
admin static resources do not count. HTTP errors, unfinished calls and missing
`Server-Timing` also fail, so a broken page cannot pass by fetching less.

`result.json` preserves every request's key, resource classification, start time,
duration, HTTP status, failure and raw `Server-Timing`. Times use the runner's
monotonic clock in milliseconds. Counts, rather than wall time on a busy machine,
are the gate. A page is ready when its configured content is visible, followed
by a one-second quiet API window (15-second deadline); SSE is excluded from that
wait. Cold pages use new browser contexts. Tabs start from a warmed About page,
then click the actual strip and return via About. No navigation uses a dev build.

Set `REQUEST_BUDGET_RUNS=3` for three walks in one stack to reveal count spread.
The process exits 1 if any row fails, retaining all measured rows.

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

## Add a page

Add an entry to `budgets.json`: unique `id`, `kind: "cold"`, `path`, a Playwright
`ready` selector for loaded content, and `maxRequests`. `:id` expands to the seeded
ordinary agent. Tab entries name the URL tab value in `tab` and its accessible `label`, with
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
