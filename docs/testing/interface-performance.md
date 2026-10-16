# Interface performance evaluations

The local headless harness is `admin/e2e/interface-performance/run.mjs`.
It measures the production admin running unchanged behind controlled HTTP
fixtures, or a scenario's authenticated real API fixture. `fixtureMode` is
recorded on every run. A controlled response proves client requests and
rendering; it supplies no SQL or server latency evidence.

The admitted frozen product baseline is
`95fa0a3860ed4042a13acb3bb8db8541eb920fee`. Evaluator commits add tests only.
Each result records both product SHA/tree and evaluator SHA/tree, dirty state,
build mode, browser version, host memory/load, viewport and throttle settings.
Keep the frozen product build for final alternating comparison. Never rebuild
it from the candidate tree and call it a baseline.

## Run locally

Use the worktree's normal `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`, assigned
before startup. PERF-00 owns API/admin 5964/5965 for this run. Probe both ports
before starting; an existing server is rejected unless `--reuse` explicitly
adopts a verified same-revision server. `--no-server --base-url URL` measures a
server the operator already verified. The runner checks dev/preview mode.
It always launches Chromium headless using the existing navigation browser
launcher and `CHROMIUM_PATH` discovery. No browser installation occurs.

From the repository root, after the parent registers the package command:

```powershell
$env:NESSIE_API_PORT='5964'
$env:NESSIE_ADMIN_PORT='5965'
$env:NAV_E2E_ADMIN_MODE='dev'
pnpm --filter @nessie/admin test:e2e:interface-performance --ticket PERF-00 --mode capture --samples 1 --warmups 0 --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-00/dev-smoke
```

The direct equivalent from `admin/` is `node e2e/interface-performance/run.mjs`.
A one-sample run is a smoke check, never a latency acceptance result.
Use `--scenario perf-00-threads-25` to narrow a run. `--viewport desktop`,
`phone` or `all` selects 1280×800 and 390×844 at scale factor 2. `--profile
constrained` uses CPU rate 4, 80 ms latency, 200,000 download bytes/sec and
93,750 upload bytes/sec; `standard` disables throttles.

The lead-owned F41 `perf-00-avatar-pending-sharing` scenario mounts fifty real
channel message avatars while their one synthetic user-image response is held.
It records actual authenticated reads before release, verifies all fifty blob
images decode, keeps the composer usable and asserts no repeat image request
after input. Run the same scenario on the frozen baseline and candidate at
both widths, compare counts and inspect the original screenshots. Expected
candidate work is one pending read per current path/MIME/generation/token;
never count a legitimate new scope/token as a duplicate. This controlled HTTP
probe supplies no real UOA throughput or latency evidence. Its execution is
separate from the mounted unmount/MIME/retirement regressions in the focused
gate and remains open until the browser evidence is recorded.
The first baseline probe omitted the canonical embedded `author` identity, so
the real rows correctly rendered initials and never requested message avatars.
Its strict decode assertion timed out; that failed fixture/log/screenshot is
retained. The corrected fixture includes the ordinary `MessageAuthor` projection
before either side's counts can be accepted.

For transfer/parse comparisons build a production candidate through the normal
lint-gated build path, set `NAV_E2E_ADMIN_MODE=preview`, and measure its preview.
`node e2e/interface-performance/bundle.mjs --revision SHA --evidence ABSOLUTE_DIR`
records all JS/CSS files, SHA-256, decoded bytes and deterministic gzip level 9.
Those totals are the output inventory, not startup transfer. The browser
request records identify the chunks actually loaded before usable content.
Preview may serve uncompressed bytes; deterministic gzip is labeled separately.
Visual verification uses the normal hot-reload server.

Use five warm-ups and at least 30 samples per main comparison. The runner can
alternate two verified servers with `--baseline-url URL --baseline-revision SHA
--base-url URL --product-revision SHA --mode compare --no-server`. It changes
the order each pair and creates a fresh context per sample. Run both on the
same host/profile. `--baseline result.json` compares a saved capture but cannot
turn sequential captures into an alternating experiment. Near-threshold tail
results require a repeat and 100 samples. Latency reports include median,
nearest-rank p95 and n; a repeated increase exceeding both 5% and 50 ms needs
investigation. The runner reports the trigger rather than changing the target.

## Add a ticket scenario

Each owner adds `.mjs` modules only within `scenarios/perf-NN/`. Export an array
named `scenarios`; other module files can export fixture builders without an
array. The runner discovers these modules without a central registration file.
It imports only the requested ticket's directory, or all directories for
`--ticket all`. Standalone database/build drivers use `.js`; they are not
scenario modules and must not load backend dependencies into browser-only runs.

```js
export const scenarios = [{
  id: 'perf-03-inbox-25', ticket: 'PERF-03',
  description: 'All 25 entitled inbox cards and their controls are usable',
  fixtureMode: 'mock-http', // or real-api
  prepare: async ({ page, context, baseURL, profile, viewport }) => fixture,
  run: async ({ page, context, baseURL, fixture, profile, viewport }) => {
    await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Synthetic last reply', { exact: true }).waitFor()
  },
  settleMs: 300, // observation after exact readiness, not network-idle
  // idleMs: 60_000,
  // finalize: async ({ page, fixture, result }) => { /* named assertions */ },
}]
```

`prepare` installs existing fixtures and preconditions before measurement. Use
it to populate saved reads or warm navigation; describe that condition in the
scenario. `run` includes the action/navigation and exact readiness assertions.
A delayed required response must delay that assertion. Polling pages never
use generic network-idle as readiness. `finalize` may add assertions and domain
counts. Keep credentials only in memory and do not attach token-bearing
fixture objects to the result.

Repeated warm interaction cycles retire their request/socket observers and CDP
sessions after each measurement. The Playwright socket observer covers sockets
created during that cycle; it cannot retrospectively observe a socket opened
in `prepare`. Such warm profiles must state that coverage limit and cannot
interpret zero captured frames as zero realtime activity.

`fixture.evidence`, when present, is the explicitly sanitized fixture manifest
saved on that run: generated IDs, row counts, role, selected team and identity
proof kind. It must contain no credentials or document/message bodies.

The shared fixture contract names the scale and authorization matrix. PERF-00's
frozen and candidate HTTP adapters preserve the same agents, products and News
state across legacy and compact read routes. The compact agent alias must not
silently remove the CTO workload; the dashboard fixture retains its own agent.
News attention uses its exact object shape and product surfaces project the
same catalogue. These are fixture compatibility changes, not measured gains.
PERF-00's
initial surface scenarios reuse the existing read-cache boundary and synthetic
records; their UOA-shaped `/me` response is a browser proof, not a live UOA
admission test. Domain owners supply history/revision, restricted-source,
run-derived card, event and provider continuation cases. An unrun matrix cell
remains open; declaring a scale in the contract does not mean it was measured.

## What is counted

Every Playwright `request` creates an attempt. Completion and failure update
that same record; duplicates, retries, cancellations and pending reads remain
visible. An internal numeric identity distinguishes different opaque cursors
without persisting them. Reports retain method, safe path, whitelisted query
shape, category, start/end offsets, status and byte counts. No headers, tokens,
request body, response body or arbitrary query values are saved.

`decodedBytes` comes from the completed response buffer, discarded immediately.
`responseBodyBytes` comes from Playwright transport sizes; unknown values stay
null and are counted explicitly. Negative transport sizes from Chromium
fulfilled mocks are recorded as unknown. Readiness counts are a time boundary,
while total counts include the observation/idle window. Websocket sent/received frames
and bytes, EventSource messages, API reads, script/style/assets and streams are
separate. CPU evidence uses CDP TaskDuration/ScriptDuration and observed long
tasks. Windows load averages are unavailable; capture the Windows CPU/process
probe beside the report before heavy runs. Throttles apply to the measured
phase; prepare work is excluded from measured timing.
Page exceptions, console errors and the English fixture's router error headings
fail a scenario, including React errors caught by the route boundary. Controlled
HTTP fixtures retain console text; real-service cases retain only type and hash.
An intentional refused-read scenario may declare `expectedConsoleErrors` as
exact `{ url: '/api/path', text: 'browser message' }` entries; the runner compares
the complete ordered error list by safe path and hash. Its run must also assert
the refused response. All other errors fail; no broad ignore pattern is used.
The controlled activity socket acknowledges subscriptions and pings without
generating events. Its frames remain mock traffic, not real-server idle proof.
Each subsequent host snapshot also records a host CPU counter delta since the
preceding snapshot; this interval includes the preceding browser work.

The idle shell scenario observes 60 seconds after readiness. Run its sample
separately; 30 repeated idle windows are unnecessary for the polling budget.
Use deterministic clock tests in the owning package for cadence behavior.

## Real API and database evidence

Reuse a task-owned migrated database and existing authenticated fixture helpers.
PERF-00's allocated database is `nessie_interface_perf_20261016_00`; its durable
Postgres state lives outside worktrees. Export `DATABASE_URL` privately for
Turbo tests. Never write connection URLs, fixture credentials or customer data
to the report. Publish generated IDs, selected team/role, row counts, database
warm/cold condition and service/API revision. API evidence must use the actual
authorization path; a directly invoked service is labeled as a service read.

`harness/database-measurement.mjs` works with a task-owned Prisma client using
query events. `createDatabaseMeasurement(prisma).measure(async () => read())`
drains preceding and trailing query events with an excluded marker query.
Its result includes the value for in-memory assertions plus measurement query
counts, SQL duration and query fingerprints. Persist only `measurement` and
sanitized row counts. It does not log SQL parameters or build an API telemetry
pipeline. The domain regression owns its real fixture and calls this boundary.
For relevant SELECTs save `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` with bound
parameters, indexes, row counts and named access conditions. Browser HTTP timing
and Prisma client-operation counts cannot replace actual SQL query/work counts.

The local count evaluator `node --import tsx admin/e2e/interface-performance/database.mjs
--revision SHA --evidence ABSOLUTE_DIR` seeds only the allocated database and
calls the unchanged native provider plus the API's own `filterReadablePages`
access reader with a real locally resolved member viewer. Build the knowledge
and team-admin dependency closures first through Turbo. Its four scale
cells are 100/1,000 pages × 1/20 revisions, with actual Prisma query-event counts
and the page selection's ANALYZE/BUFFERS plan. Half the pages publish revision
one; the remainder are drafts, and the 20-revision cells retain a newer draft.
Provider result bytes and returned version-body counts are labeled separately
from HTTP transfer. The report labels this as a
service read; it proves hydration work with local membership, not live
authentication, team authorization, UOA admission or HTTP latency. Domain API
gates supply those proofs separately. One count sample is not a 30-sample
latency acceptance result.

## Evidence and wiring

Write evidence outside every worktree. This run uses
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-00/` on the
execution host and copies screenshots/results back to Minis for independent
inspection. Each first measured viewport saves a screenshot; failures save a
failure image. The result is written after every sample, so interrupted runs
retain completed evidence. Keep larger traces/SQL plans there and commit only
sanitized summaries with their SHA-256 and location.

For manual review, `node admin/e2e/interface-performance/review.mjs` starts the
normal admin and a loopback synthetic fixture proxy on the allocated API port.
With `NAV_E2E_ADMIN_MODE=dev`, opening `http://127.0.0.1:5964/channels` exercises
the real hot-reload routes and controls using the same fixture. A remote run
needs a local SSH forward to that loopback port. `/health` explicitly identifies
the synthetic HTTP fixture. Stop it before using that port for the real API or
for timed sampling. It adds no product route or UI.
`--reuse` may adopt an existing admin only after its frozen revision and mode
have been verified; without it the review entry refuses an occupied admin port.

Proposed parent-owned wiring:

- `admin/package.json`: `test:e2e:interface-performance` →
  `node e2e/interface-performance/run.mjs` (local only).
- `admin/package.json`: `test:interface-performance` →
  `node scripts/run-tests.mjs unit test/interface-performance-harness.test.ts`,
  extended with each owner's render-free contract tests.
- `turbo.json`: `test:interface-performance` uses `dependsOn: ["^build"]`,
  `cache: false`, and the ordinary focused test strict environment including
  `DATABASE_URL`, `NESSIE_TEST_PRISTINE_DATABASE`, `TZ` and the test encryption
  ring as required by the selected server tests. API ordering follows the
  existing API-after-worker pattern if both own database legs.
- Register domain server tests in their existing discovered directories and
  package scripts. Never invoke browser, React rendering or host-sensitive
  timing from the Turbo gate or CI.
- Add the focused task and local headless command to `focused-gates.md` and
  `browser-suites.md`; the parent owns those shared registrations.

No product UI, client cache, navigation provider or identity authority is added.
The only shared contract is the evaluator scenario shape; product schemas stay
with their existing domain owners.

Standalone evaluation drivers use `.js` so the scenario module inventory never
imports their command-line setup. The admin's existing ESM ESLint rules cover
both `.js` drivers and `.mjs` browser modules; both keep the same length and
unused-variable checks. Side-effect-free scenarios remain `.mjs`.
