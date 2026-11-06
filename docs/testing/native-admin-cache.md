# Native admin cache verification

The complete admin runs from the accepted local release on restart. The new
Update/Cancel flow, exact-release repair and returning saved content have been
exercised in Chromium, macOS WKWebView and Windows WebView2.

Runtime source: `214d113ad23f9798e3c1b4955e21911e297378cb`.
Baseline admin: `f327e99fb8d2f7dc1b916f19413ac15de94970fd`.
Later documentation and harness changes do not change the runtime inputs.

## Measured results

All warm samples show **CTO conversation 1** before held live session and
conversation-summary responses return. The real HTTP fixture adds 150 ms per
request and limits each lane to 1,250,000 bytes/second. HTTP caching stays
enabled. Each sample starts a new process with its existing profile.

| Engine and host | Samples per revision | Startup to saved row, median | Document to saved row, median | Startup tail |
| --- | --- | --- | --- | --- |
| Chromium 156.0.8078.80, Maxis | 10, interleaved | 1,594 → 807 ms | 1,356 → 583 ms | 2,058 → 911 ms |
| WKWebView, macOS 27.0 (26A5378j) | 5 | 1,666 → 1,491 ms | 835 → 654 ms | 2,039 → 1,627 ms |
| WebView2 156.0.4314.58, Windows 11 Maxis | 5 | 1,421 → 1,251 ms | 677 → 508 ms | 2,298 → 1,277 ms |

Chromium's startup clock begins at the browser launch request. Native clocks
use kernel process birth: `proc_pidinfo` on macOS and `Process.StartTime` on
Windows. The native observer records a visible saved row after two animation
frames. Tail means the maximum, also nearest-rank p95 for these sample counts.
These are controlled fixture measurements, not a production latency guarantee.
The final startup medians improve by 49%, 10% and 12%, respectively. Earlier
Windows batches ranged from 13% to 46%; native launch variance and the small
sample count limit precision. Native phases are separate batches; Chromium
alternates before/after order. The macOS baseline was captured before the final
implementation passes, on the same host and engine.

Median FCP is 1,068 → 582 ms in Chromium and 795 → 621 ms in WKWebView. WebView2
did not return FCP entries during these runs; no value is inferred for it.

| Warm transfer | Chromium | WKWebView | WebView2 |
| --- | --- | --- | --- |
| Entry/runtime/public bundle bytes, baseline → final | 2,500 → **0** | 2,658 → **0** | 2,658 → **0** |
| Version pointer, final | 173 bytes | 173 bytes | 173 bytes |
| Additional worker control payload, final batch | 0 | 0 | 0 |

Every final sample reused the accepted bundle without immutable repair-object
downloads. The final warm batches record only the 173-byte pointer as static
payload; WebKit also issued zero-payload HTML validation requests. Headers and
API traffic are outside that payload count. Earlier WKWebView runs observed
about 39 KB of asynchronous worker control traffic; engine periodic checks can
still occur. Protocol replacement bypasses the separate worker-script cache
once, then restores normal cache reuse. The offline native restart also restored
the accepted document and saved row with zero static server bytes.

The [summary](native-admin-cache/evidence/summary.json) and
[individual samples](native-admin-cache/evidence/samples.jsonl) retain timings,
process births, paint entries, navigation records and static HTTP observations.

## Executed flows

`worker-journeys.mjs` runs the actual worker, IndexedDB and CacheStorage in a
headless Chromium process. Nine journeys cover deployment during first
adoption, Cancel and restart, an unvisited module offline, corrupt/missing files,
eviction and recovery, independently pinned windows, newer dismissal fencing,
interrupted and expired operations, integrity retry, worker replacement and a
public first visit that cannot select or seed an admin release.

`app-journeys.mjs` uses the complete compiled admin at 1280×800 and 390×844.
Both viewports pass push-only worker adoption, replacement of an HTTP-cached
prior protocol with a public page opened first, public-form isolation across a
deployment, delayed discovery versus Cancel
and Update, Cancel followed by process restart, Update with a full document
reload at the same route, failed download/retry, cache-loss recovery and full
inventory restoration. The desktop popup also coexists with an existing
one-off-code dialog. Both viewports verify canonical access refusal and normal
Sign out followed by restart, and exclude API responses from release caches.

The actual Developer ID signed macOS Tauri shell was used through one-off-code
sign-in, saved conversation navigation, five final process restarts, Cancel and
restart, Update and hard reload, and a restart with static networking refused.
Windows uses the actual Tauri/WebView2 executable in the existing interactive
user session. It exercises the same normal sign-in and Update/Cancel flow,
five abrupt restarts after a completed prime, and full reload into the accepted
release. The initial prime closes through the application's Close window button.

Both native phases use the same native source tree
`cc5899865a14cbb1949228437e0b8d4aeae1e198`, separate test identities/profiles and
matching window sizes. Their configurations omit unchanged executor resources.
These are test configurations with no published installers. The macOS apps are
Developer ID signed and not notarized; the Windows debug executable is unsigned.
Daily Nessie profiles were preserved.

## Checks and remaining platform limits

The production check on Fedora 44, Linux 7.2.9 and WebKitGTK 2.54.1 found a
compression defect after the desktop fixture comparisons. Its 2,125-byte favicon
arrived with `Content-Encoding: gzip` and `Content-Length: 2150`. The old worker
mistook encoded length for decoded size, left preparation incomplete and showed
recovery after restart. The worker now limits the decoded stream, and archived
icons forbid edge transformations so the old worker can repair itself too.
The real-worker journeys include a deterministic incompressible icon and actual
gzip HTTP responses whose encoded size exceeds the inventory size. Production
verification uses the unchanged failing Linux profile: follow Try again and
confirm its selected release becomes complete before restarting. Preserve its
IndexedDB selection throughout.

On Maxis, repository lint, the focused cache tests, admin/mobile typecheck and
lint, admin production build, all nine worker journeys, both rendered admin journeys and
the ten-pair Chromium comparison pass. On macOS, the 13 focused Rust shell
tests pass with the verification configuration, and native app builds pass.
Windows native compilation and its real application journey pass on Maxis.
Browser/native UI tests remain outside CI.

The existing Firebase client files have been retrieved from the existing Nessie
project. A standalone Release iOS simulator build passes on macOS; its compiled
Info.plist contains the expected App-Bound domain. It has not been installed or
exercised on iOS. The Android 0.1.3 (6) arm64 test APK also builds on Maxis,
verifies with the existing Nessie signing certificate and has SHA-256
`3985fbd9cf3b57cb13d733025b8798b5e305b5460974edf00eaa05bb69776612`.
It is not a published universal installer. Android native process measurements
and installed-device verification remain unclaimed.
iOS needs a binary with the new App-Bound configuration; an older binary
without service-worker access cannot acquire it from an admin-only deployment.
Installed iOS authentication return and external-link behavior remain untested.
Linux native runtime measurement remains unclaimed. The Fedora binary builds
from the same native source tree and exercises production in an isolated X11
display/profile. Recovery of that profile is separate from matched startup
measurements and must use the unchanged accepted-release selection.
Chromium phone rendering is not Android or iOS engine proof.

Astra at xhigh supplied the audit/plan and reviewed the first implementation.
Its ten findings were addressed with the release archive, durable lifecycle
transactions, controller negotiation, consent fencing and recovery journeys.
A fresh independent re-review could not start: T3 could not resolve the parent
checkout commit while the Mac's external volume stalled file opens. Do not
describe the final revision as independently approved by Astra.

## Reproducing the checks

Run package checks through Turbo with `DATABASE_URL` exported. The cache gate is
`test:native-admin-cache`; select `@nessie/admin` and concurrency 2. Typecheck
and lint also select `@nessie/mobile`.

Set `CHROMIUM_PATH`, `NATIVE_ADMIN_CACHE_DIST` and a fresh
`NATIVE_ADMIN_CACHE_EVIDENCE` directory for local browser journeys. Run
`admin/e2e/native-admin-cache/worker-journeys.mjs` and `app-journeys.mjs` directly
with Node. `compare.mjs` additionally takes `NATIVE_ADMIN_CACHE_BASELINE_DIST`
and this worktree's `NESSIE_ADMIN_PORT`.

`native-server.mjs` prepares a fresh instrumented bundle and exposes loopback
stdin controls for holding responses, deploying a marker release and refusing
static networking. `windows-native.mjs` takes the same dist/evidence variables,
`NATIVE_ADMIN_CACHE_EXECUTABLE` and the fixture port compiled into that
verification executable via `NATIVE_ADMIN_CACHE_PORT`. Its launch helper scopes
the temporary limited interactive task and WebView2 profile to that evidence
directory, validates the process path/birth before stopping it and removes the
task afterwards. Never point these helpers at the daily Nessie executable.
