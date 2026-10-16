# Startup and conversation rendering evaluation

PERF-01 uses the common [performance protocol](interface-performance.md).
The frozen product baseline is `95fa0a3860ed4042a13acb3bb8db8541eb920fee`;
later evaluator-only commits do not change that product baseline.

## Boundaries and ownership

The existing i18next singleton owns localization. `catalogs.ts` includes the
complete en-GB fallback and literal dynamic imports for the other six complete
catalogs. This deliberately keeps a usable fallback after an unavailable chunk.
It transfers the same required fallback bytes as a separate fallback chunk,
without making the first usable error screen depend on another network read.
The existing preference precedence, UOA authority and native bridge stay in
their owners. Async application and preference completion use the existing
team-content generation and mounted lifetime; retired identities cannot commit
a held language load.

Every existing ticket doorway uses `LazyTaskDialog`, which opens the existing
Dialog/Skeleton while the single shared TaskDialog import resolves. Description
editing loads the existing MarkdownEditor on intent. Drafts, uploads, URL tabs,
Back and stale-build recovery retain their existing owners. No shell UI or
component-local reload mechanism is added. The first error reporter remains
in the eager entry graph.

`useFeedItems` derives by immutable message-array identity, locale and local day.
The local midnight timer and focus/visibility reconciliation update Today and
Yesterday after a sleeping tab resumes. Date headings format once per group;
the existing feed module retains only the latest locale's date/clock pair.

The first real 1,000-row profile found zero date regrouping during 100 composer
edits but expensive row rendering. The existing ChannelMessageRow therefore
uses React's default shallow `memo`, with no ignored props or custom comparator.
Existing owners stabilize the presence lookup, avatar fields, mention inputs,
draft-clear dependency and action callbacks. Immutable message/reaction updates,
context changes and changed handlers continue through the boundary. No
virtualizer, client cache, identity store or navigation framework is introduced.

## Reproduction

Use the assigned API/admin ports 5974/5975. A dev-only manual fixture is:

```powershell
$env:NESSIE_API_PORT='5974'
$env:NESSIE_ADMIN_PORT='5975'
node admin/e2e/interface-performance/scenarios/perf-01/preview.js
```

Start the ordinary admin dev server separately. Open
`/e2e/interface-performance/scenarios/perf-01/preview.html?surface=board`, or
omit the query for chat. The fixture is synthetic and uses no real account or
database. Headless scenarios supply the shared schema-valid idle activity
socket; a manual browser fixture needs the same socket interception.

Cold readiness and structural flows use the common runner with `--ticket
PERF-01`. The scenarios cover all seven languages, native locale publication,
GeoJS timeout/rejection/late choice, shell creation with a retained image draft,
and board/chat description edits. Editor readiness means exact initial text
and completed autofocus, since Tiptap schedules its initial selection after
mount. Editing requires exact replacement, exact PATCH body/200 response, exact
read text and persistence after Close/reopen. Caught React errors and unexpected
console errors fail acceptance. Signed-out 401s and intentionally rejected
GeoJS requests are declared by exact route and Chromium message, not a broad
console filter. The public empty-account response follows the actual API.

The production-only missing-chunk check covers language, ticket and editor
imports with a first missing asset and a persistently missing asset:

```powershell
node admin/e2e/interface-performance/scenarios/perf-01/chunk-recovery.js --base-url http://127.0.0.1:5975 --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01/chunk-recovery
```

Warm typing profiling loads each 1/5/20-page history once per baseline/candidate
context, then reuses those contexts for five warmups and thirty alternating
input/scroll cycles. Each cycle performs four real input events and returns
the draft to empty; thirty measured cycles contain 120 input events per
context. CDP boundaries exclude history preparation. This is a warm interaction
profile and must not be reported as cold latency:

```powershell
node admin/e2e/interface-performance/scenarios/perf-01/warm-typing.js --baseline-url http://127.0.0.1:5965 --candidate-url http://127.0.0.1:5975 --candidate-revision BUILT_SHA --viewport desktop --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01/warm-typing
```

Run the row/feed/lifetime component regressions locally through `test:ui`;
they must remain outside CI. The root focused unit gate owns source import
boundaries, catalog loading, locale/native semantics and date derivation.

## Recorded evidence and limits

Evidence lives outside worktrees at
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01` on Maxis
and Minis. Parent inspection independently passed board/chat replacement,
PATCH and reopened exact text at 1280×800 and 390×844 on product `74a6dfeec`;
screenshots and `description-interactions.json` are in `parent-startup-review/r4`.

An initial production structural capture on Maxis used one fresh context per
viewport, no warmups. Both viewports downloaded exactly the two scripts below
before the real channel message/composer became usable. These are deterministic
byte/work observations, not accepted latency distributions.

| Product | Requested scripts | Decoded JS | Standard gzip level 9 | Actual response body bytes |
| --- | --- | ---: | ---: | ---: |
| Frozen 95fa baseline | `/boot-theme.js`, `/assets/index-H2Curi-M.js` | 9,568,129 | 2,890,072 | 2,895,284 |
| Candidate 74a6dfeec | `/boot-theme.js`, `/assets/index-CMsJjYzD.js` | 4,052,993 | 1,221,069 | 1,224,259 |

Normalized gzip falls 57.75%; decoded JavaScript falls 57.64%. Actual browser
`request.sizes().responseBodySize` falls 57.72%. A separate negotiated GET
confirmed `Content-Encoding: gzip` for both entry assets. Standard gzip totals
come from downloaded decoded bodies compressed at level 9; actual body bytes
are recorded separately. They exclude response headers. Future captures retain
the encoding of every script response too. The en-GB catalog is inside the
entry; nondefault-language captures must include their selected catalog chunk.

The pre-row-memo candidate completed 20×50 loaded messages and 100 actual edits
with zero date-heading formats. Preparation took about 18.9 seconds. The edits
cost 80,183 ms script CPU / 88,051 ms task CPU; input-to-next-frame median was
793 ms and p95 1,455 ms in this single profile. This justifies the small row
memoization change; it is not a before/after improvement claim. Phone profiling
was interrupted before measurement to release the shared build host.

At `74a6dfeec`, Maxis passed admin lint/typecheck/build and the focused Turbo
gate (35 unit tests, no skips), plus four local-only feed/language lifetime
regressions. Further row changes require their own checks and production build.
The real browser row regression passes in desktop and phone dev layouts:
100 composer inputs cause zero row clock/date formats; exact message editing
and a reaction refresh still reach the shared rows. It retains all formats
caused by message-list and author-name-basis changes rather than pretending
every server update changes only one row. Production verification is pending.
Final acceptance remains open for the corrected
negative console scenarios, missing-chunk checks, 1/5/20-page warm comparisons,
and five-warmup/thirty-sample alternating cold latency on an idle host. The
GeoJS pending-paint and additional namespace-splitting dispositions require
those final measurements; neither is silently marked complete.
