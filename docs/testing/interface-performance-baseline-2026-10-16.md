# Interface performance baseline — 16 October 2026

This is PERF-00's initial baseline, not the final before/after acceptance.
The product revision is `95fa0a3860ed4042a13acb3bb8db8541eb920fee`.
Evaluator revisions add tests and the parent-owned test wiring only; product
sources and the frozen production assets remain unchanged.
The [evaluation guide](interface-performance.md) supplies commands and the
scenario contract. The final independent return on the integrated SHA remains
required, including five warm-ups and 30 alternating samples per main latency
comparison. No latency or CPU improvement is claimed here.

## Conditions and verification

- Execution host: Maxis, Windows `10.0.26300`, Ryzen 9 9950X3D, 32 logical
  processors; Chromium `155.0.8059.40`, headless. Desktop 1280×800 and phone
  390×844, device scale 2, en-GB. Each sample uses a fresh context.
- Standard profile disables throttles. A separate phone cold-launch smoke
  passes with CPU rate 4, 80 ms latency, 200,000 download and 93,750 upload
  bytes/second. N=1, no warm-ups; timing is unaccepted.
- Lint-gated frozen admin production build passes through Turbo, concurrency 2,
  with the normal bounded heaps. Knowledge/team-admin prerequisite builds pass.
  The focused admin Turbo harness gate passes all nine render-free tests with
  DATABASE_URL privately exported; admin lint passes at evaluator `2f36e2f02`.
- The request proof counts two identical requests and a canceled request;
  a required 200 ms delayed reply controls readiness. The warm/navigation CPU
  calibration detects a deliberate 80 ms click task and excludes the identical
  preparation task. These are instrument checks, not product gain measurements.
- Structural r5 uses evaluator `99c4fc208`; r6 uses `16281d666`. Across them,
  all 23 scenarios pass on both viewports. The original five r5 failures are
  retained: the saved-read fixture held admission reads, the phone Alerts
  locator assumed a desktop bell, and the intentional 403 needed an exact
  expected console error. R6 corrects those controls without product changes.
- R5 and r6 overlap an independently scheduled candidate build. Their elapsed
  and CPU values are recorded for diagnosis and are not accepted measurements.
  No 30-run sequential capture was mistaken for a paired comparison.

## Baseline work

| Criterion | Baseline | Method / N | Result and boundary |
| --- | --- | --- | --- |
| Production entry | 9,565,113 decoded / 2,888,664 gzip bytes | Frozen dist, deterministic gzip level 9 | On-disk inventory; eager locale/editor source remains in this build |
| All JS/CSS assets | 19,711,956 decoded / 5,822,001 gzip bytes | Frozen dist inventory | Not startup transfer; request records identify downloaded chunks |
| Threads, 1 card | 1 activity + 1 root + 1 history GET | Controlled HTTP, desktop, N=1 | All three complete; other shell traffic recorded separately |
| Threads, 25 cards | 1 activity + 25 roots + 25 histories = 51 GETs | Controlled HTTP, desktop, N=1 | Actual shared activity read deduplicates; do not force the earlier static 52 count |
| Closed bell | 1 initial + 4 further `GET /api/alerts?limit=8` | Controlled HTTP, desktop, one 60-second idle window | Eager list and 15-second refresh observed while closed |
| Shell scale | 1 product/1 article → 20 products/100 articles | Controlled HTTP, both viewports, N=1 | All usable; HTTP bytes are synthetic response bytes, not real API payload savings |
| Boards | 50 and 500 cards | Controlled HTTP, both viewports, N=1 | First and final card attached; ordinary controls render |
| Documents | 100 and 1,000 metadata records | Controlled HTTP, both viewports, N=1 | Actual tree row visible; DB hydration evaluated separately below |
| Other surfaces | Cold launch, saved reload, warm navigation, Channels, Agents, Apps, Settings, Alerts | Controlled HTTP, both viewports, N=1 | Exact content/control readiness passes; no unexpected console/page errors |
| Denied read | Independent-team ordinary member, UOA-shaped auth, page 403 | Controlled HTTP, both viewports, N=1 | Status asserted; exact console path/message counted; not live UOA authorization proof |

The saved board reload allows live authentication/team admission and holds only
the task revalidation. It asserts saved content appears while that task request
is pending. It neither depends on a hardcoded snapshot version nor requires
durable copies of UOA identity or team hierarchy.

The inherited controlled SSE fixture closes empty streams. Its resulting retry
attempts remain in the ledger; the 60-second run is not proof of a steady real
server connection. Mocked activity sockets acknowledge subscriptions and pings;
intercepted socket traffic is not real-server transport evidence. Final realtime
acceptance needs the owning deterministic/real-service scenarios. Some r5 mock
transport sizes are negative Chromium artifacts; evaluator `2f36e2f02` records
these as unknown. Decoded body counts and the immutable inventory are separate.

## Real PostgreSQL service counts

The isolated `nessie_interface_perf_20261016_00` database resides in the existing
Minis PostgreSQL named volume, accessed from Maxis over a scoped SSH tunnel.
The unchanged native provider and the API-owned `filterReadablePages` run with
a real locally resolved ordinary member. This is a local no-IdP fixture with two
independent teams and local admin/member prerequisites, not an authenticated HTTP
or live-UOA test. Fixtures never copy UOA identity or hierarchy into a new store.

| Pages / revisions each | Fixture version rows | Tree SQL queries | Disclosure SQL queries | Provider JSON bytes | Returned version bodies |
| --- | --- | --- | --- | --- | --- |
| 100 / 1 | 100 | 13 | 404 | 305,783 | 50 |
| 100 / 20 | 2,000 | 13 | 404 | 305,883 | 50 |
| 1,000 / 1 | 1,000 | 13 | 4,012 | 3,059,784 | 500 |
| 1,000 / 20 | 20,000 | 14 | 4,006 | 3,060,784 | 500 |

Each cell has one provider warm-up and one count sample, evaluator `c42cea2b8`.
The Prisma query-event meter drains both boundaries and saves query fingerprints,
not parameters. Query totals are observed totals, not an asserted 4N formula.
Relevant page-selection ANALYZE/BUFFERS plans are retained for all four cells.
Half the pages publish revision one; the rest are draft. The 20-revision cases
retain a newer draft. Each revision body is 2,900 bytes. The existing native
`pageInclude` selects latest and published version content before list mapping
nulls the latest body; the returned published bodies above remain present.
Fixture rows are not measured materialized SQL rows or database wire bytes.
Provider JSON size is not HTTP transfer. Those distinctions must survive the
candidate comparison.

The complete count profile uses four connections and a 60-second pool wait.
An earlier four-connection/10-second attempt exhausted the old path's pool at
1,000 pages; its partial report/log is retained. A first EXPLAIN replay using
Prisma raw-string bindings failed UUID typing; the evaluator now uses `pg`'s
contextual bound parameters. Neither failure was hidden by changing product
data. Candidate counts must reuse the same mixed-publication fixture and pool
profile. SQL elapsed values are not API latency comparisons.

## Durable evidence

Artifacts are retained on Maxis and copied to Minis under
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-00/`.
Screenshots include every listed surface and corrected desktop/phone controls.
The latest cold General screenshots were inspected: message, composer and
navigation render with no empty banner or horizontal overflow. The parent also
independently inspected the earlier images and interacted with both viewports;
final integrated visual inspection remains required.

| Artifact under that directory | SHA-256 |
| --- | --- |
| `baseline-production/bundle.json` | `9233ae68a4c937a862d2bec4e2937d9ff508abc62de029cb8462e99282c15c73` |
| `frozen-admin-dist.zip` | `3ad00a6fb2cee8a4764f93aba74b69cef2609c547d500dfe99c879f352dfb697` |
| `baseline-database/database.json` | `a43e93cc70c71b57bed4b682fef071691d99621d8f986fe4118d8ca1909b4c9d` |
| `baseline-structural-r5/result.json` | `b48e360591133ac22926bc7736823b7be582ab6eefc5441105fe611d3ae4758c` |
| `baseline-controls-r6-saved-read-reload/result.json` | `5ccc5085038cf84d76ab09ceeff7d04847f79a8e1af5262e69e73166ebeeaa6e9` |
| `baseline-controls-r6-bell-open/result.json` | `6724cf352e8ca0d3a1f67e7bd87bf0074855e92d4f9e5fd98b10c388d25dc57a` |
| `baseline-controls-r6-uoa-member-denied/result.json` | `cfe475b865a4efbdbd7ad20147c71ff0dbd50244e77d6b0294bd66bdee0103ec` |

## Architecture review

The harness reuses the navigation browser/server/port owners, existing read-cache
fixtures, real domain routes, public schemas, native knowledge provider and API
access reader. A test-only scenario contract and request/SQL measurement
boundaries are necessary to share conditions and count canceled work consistently;
they introduce no runtime telemetry service. Automatic scenario discovery avoids
a duplicated central scenario registry. Domain server fixtures remain with their
owners; shared script/Turbo/focused-gate changes were applied by the parent.
No product surface, facade, cache, navigation provider, schema or migration is
added. Dependency direction, selected-team admission and data authority remain
unchanged. Browser fixtures are synthetic; the local SQL fixture is explicitly
separate from UOA. Remaining authentication, scale-event and final quantitative
acceptance cases stay open for the integrated return.
