# Loading stability

`pnpm --filter @nessie/admin test:e2e:loading-stability` checks that a screen
does not move while its reads arrive. It is a local, headless browser suite and
never runs in CI ([testing standard](../standards/testing.md)). The rule it
guards is [a screen arrives once](../navigation/content-and-drafts.md#prewarming-and-placeholder-surfaces).

## What it does

It starts this worktree's API and admin, or adopts ones already listening on
`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`. It seeds a team with agents,
projects, tickets, documents and message history (`admin/e2e/loading-stability/seed.mjs`)
so that every list arrives as a list. An empty database shows empty states,
and those hide the jumps this suite looks for.

Every API read is held for its own delay, between 150 and 1300 ms and fixed
per path. The reads on one screen therefore land one after another, as they
do on a slow connection. The live event stream is not held.

For each route, in a fresh browser context, the suite records two things:

- **Chrome's layout-shift score** for elements that stayed on screen and moved.
  In the default `navigate` mode, only shifts inside the screen being opened
  count. The sidebar has its own menu-loading gates, and the screen being left
  is torn down by the stack.
- **Landmark jumps.** A heading, tab strip, table head, page footer or
  `data-testid` element is followed by what it says. If it is painted at one
  height and later at another, it has jumped, even when React unmounted one
  node and mounted another. Chrome's score misses that case. Elements laid
  out but not painted (`visibility: hidden`) are ignored.

A route fails when its score is above `LOADING_E2E_MAX_SCORE` (default 0.01)
or any landmark jumps. It also fails if it never drew a heading or made a read,
because a screen that did not load is not a zero.

## Modes and options

- `LOADING_E2E_MODE=navigate` (default) loads the app at
  `/admin/personal/appearance` with undelayed reads. It then pushes the route
  client-side, the way a person moves around a running app.
- `LOADING_E2E_MODE=cold` loads the whole app at the route with nothing saved.
  The shell's own boot is included.
- `LOADING_E2E_VIEWPORT=desktop|phone` uses 1280×800 or 390×844.
- `LOADING_E2E_ROUTES=agents,people` measures only routes containing one of
  the substrings. Leave out the leading `/`, because Git Bash rewrites it into
  a Windows path.
- `LOADING_E2E_MIN_MS` / `LOADING_E2E_MAX_MS` set the read delay range.
- `LOADING_E2E_OUTPUT` sets the report directory (default: the OS temporary
  directory). The report is `report-<mode>-<viewport>.json`. It lists each
  shift with the elements Chrome says moved and by how much, and each landmark
  track with its time and position.

Export `DATABASE_URL` for a migrated database, as for the other real-stack
suites. Build the admin's workspace dependencies first
(`pnpm exec turbo run build --filter="@nessie/admin^..."`). Without them Vite
shows an error overlay, and the suite fails with "never drew a heading".

Channels and Docs restore from the device's saved reads. Their loading is
covered by `test:e2e:read-cache` and `test:e2e:channel-menu-loading`, not here.

## Unit and component checks

`admin/test/page-arrival.test.ts` runs in the admin's unit `test` command, and
therefore in CI. It checks what holds a screen:

- A first read in flight holds it. A refresh of data already shown does not,
  and neither does a disabled read.
- A cached body shows on its first frame.
- A prewarmed read still holds the body that opens it.
- A canonical read drawn from a saved projection never holds it.
- A placeholder hands over only within its own commit, and only after 100 ms
  on screen.

`admin/test/page-arrival-render.test.ts` renders the wrapper. It runs only in
the local `test:ui` command, like every rendering test.

## Results, 7 November 2026

The suite ran on Windows Maxis against a disposable PostgreSQL 16 cluster,
first on `main` at `8893ce8f51` and then with `PageArrival`. It used
`navigate` mode, reads delayed 150–1300 ms, and the seeded team above.

Each cell is the layout-shift score, then the number of landmark jumps if any. Rows are the screens that moved on either side; the suite fails a screen above 0.01 or with any jump.

| Screen | 1280 px before | 1280 px after | 390 px before | 390 px after |
| --- | --- | --- | --- | --- |
| `/projects` | 0.002 | 0.002 | 0.011 | 0.000 |
| `/admin/people` | 0.061 · 1 jump | 0.001 | 0.122 · 1 jump | 0.003 |
| `/admin/models` | 0.001 | 0.001 | 0.012 · 2 jumps | 0.002 |
| `/admin/agents/:id` | 0.000 · 2 jumps | 0.000 | 0.018 | 0.000 |
| `/admin/agent-store` | 0.001 | 0.000 | 0.000 · 2 jumps | 0.000 |
| `/admin/computers` | 0.019 | 0.000 | 0.099 | 0.000 |
| `/admin/connections` | 0.110 · 1 jump | 0.000 | 0.273 · 1 jump | 0.000 |
| `/admin/usage` | 0.018 · 1 jump | 0.000 | 0.031 · 1 jump | 0.000 |
| `/admin/security` | 0.017 | 0.000 | 0.004 | 0.000 |
| `/admin/personal/profile` | 0.040 | 0.000 | 0.053 | 0.000 |
| `/dev` | 0.008 | 0.000 | 0.011 | 0.000 |
| `/alerts` | 0.000 | 0.000 | 0.005 | 0.000 |
| `/search` | 0.000 | 0.000 | 0.011 | 0.000 |

The other 19 screens measured still both before and after: a score of 0.005
or less and no jumps. Of the 32 screens, 7 at 1280 px and 11 at 390 px failed
the suite on `main`. None fail with `PageArrival`, the header measured before
its first paint, and the AI models and Agent Store bodies wrapped.

The Channels message feed scored 0.099 at 1280 px. It is measured and fixed
in the read-cache work, so it is not in this suite's route list.
