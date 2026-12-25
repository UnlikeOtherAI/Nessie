# Native admin cache verification

The phone results below are from apps that still loaded the admin in a page. The current apps keep no admin release
([native admin caching](../standards/native-admin-cache.md)); the desktop results still apply.

The complete admin runs from the accepted local release on restart. The new
Update/Cancel flow, exact-release repair and returning saved content have been
exercised in Chromium, macOS WKWebView and Windows WebView2.

Measured runtime source: `214d113ad23f9798e3c1b4955e21911e297378cb`.
Baseline admin: `f327e99fb8d2f7dc1b916f19413ac15de94970fd`.
The later gzip correction is deployed and independently approved at
`c031170a84cc7ec18c07ba5d56eb2bfc74d75c96`. It was not part of these matched
timing batches. [Platform receipts](native-admin-cache/evidence/platform-verification.json)
record the subsequent Linux and iOS checks and the remaining limits.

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
headless Chromium process. Ten journeys cover deployment during first
adoption, Cancel and restart, an unvisited module offline, corrupt/missing files,
eviction and recovery, independently pinned windows, newer dismissal fencing,
interrupted and expired operations, integrity retry, worker replacement and a
public first visit that cannot select or seed an admin release. The tenth
journey verifies actual gzip transport whose encoded length exceeds the
manifest's decoded size.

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
verification preserved that failing profile and its IndexedDB selection.
After deployment 42182748858
promoted the correction, an ordinary process restart repaired the original
selected release to all 406 files. No storage or update decision was cleared.
A subsequent process started in an isolated network namespace with no routes
rendered the cached application's **Opening your team…** admission surface.
Returning online restored normal sign-in with the same selected release and
no API responses in bundle caches. This production journey exercised restart
repair; **Try again** was exercised in the separate browser journeys.

On Maxis, repository lint, the focused cache tests, admin/mobile typecheck and
lint, admin production build, all ten worker journeys, both rendered admin journeys and
the ten-pair Chromium comparison pass. On macOS, the 13 focused Rust shell
tests pass with the verification configuration, and native app builds pass.
Windows native compilation and its real application journey pass on Maxis.
Browser/native UI tests remain outside CI.

The existing Firebase client files have been retrieved from the existing Nessie
project. A standalone Release iOS simulator build passes on macOS; its compiled
Info.plist contains the expected App-Bound domain. Installed on an existing
iPhone 16 Pro Max simulator running iOS 26.5, it renders production sign-in.
After process restart, read-only WKWebView inspection confirms the active
native-cache service-worker controller, the same selected release and all 406
cached entries. The 516 underlying CacheStorage files, totaling 26,775,624
bytes, are byte-identical across restart. No API responses appear in that cache.
The OS notification prompt remains above sign-in: simulator automation reports
successful taps without dismissing it, and the existing Device Hub window
returns an AppleEvent timeout. During the production origin outage, a new
iPhone process reached the cached **Opening your team…** surface with zero
static transfer bytes. No simulator network isolation was imposed, so this
does not establish a controlled offline or signed-in startup result.

On the existing iPad Air 13 M3 simulator running iPadOS 26.5, the same binary
renders production sign-in before and after process restart. Its notification
prompt was dismissed through the normal button. Initial read-only inspection
confirms the selected release, active controller and all 406 cached entries,
with no API responses. All 517 underlying files, totaling 26,775,626 bytes,
remain byte-identical across restart. The
[iOS cache receipt](native-admin-cache/evidence/ios-cache-persistence.json)
records the exact binary and inventory hash. The restart resource-timing probe
did not complete; no warm iPad transfer or latency result is inferred.
Device Hub still times out, and native automation exposes no web controls.
Authentication return, external links, controlled offline startup and matched
iOS latency remain unverified. The SDK 27.1
build traps in UIKit's scene-lifecycle evaluation on iOS 27.1 before opening
the WebView; the successful runtime evidence is limited to iOS 26.5.

The Android 0.1.3 (6) arm64 test APK builds on Maxis, verifies with the existing
Nessie signing certificate and has SHA-256
`3985fbd9cf3b57cb13d733025b8798b5e305b5460974edf00eaa05bb69776612`.
It installed successfully as an update on the connected T30S tablet, preserving
existing app data and the previous APK. The tablet uses Android WebView
156.0.8078.47. After unlocking, signed-in production startup and five cold
restarts passed without clearing app data. Each restart requested only the
173-byte version pointer in the admin access log, with zero bundle payload.
An offline cold restart with no active default network rendered the cached web
shell and projects; Wi-Fi was restored afterward.

The tablet also reproduced incomplete saved navigation: project-channel labels
and Starred still waited for live reads. The returning-navigation follow-up is
deployed through run 42233838782
at `ca89d7aeba01778bdd964bd1516caaf34acaaf3a`. The admin's OCI revision and
public version pointer were checked before acceptance. All 16 scoped admin
files match the tested final product source. The accepted release is
`01e7c6fb32a9f2f77ff52e74b64c43f79eb6b510dedf0407d9d52ca6d052861a`,
whose manifest contains 411 files.

The physical T30S exercises the automatic startup popup, **Cancel → cold
restart**, manual **Full refresh** re-offer, **Update**, the busy state and
return to Admin without an error. Before Update, five pointer requests transfer
no bundle bytes or new manifest. A further Full refresh after acceptance reloads
without offering the same version again. The original account and team remain;
the Personal Assistant screen and collapsed Starred state are restored. The
APK, signing and WebView version remain unchanged throughout.

| T30S production observation | Before | Stable final |
| --- | --- | --- |
| Cold restarts | 5 | 5 |
| Target project-channel rows, observed median | 6.55 s | 5.94 s |
| Observed range | 6.03–6.69 s | 5.82–6.00 s |
| Restarts with sampled empty-channel placeholders | 3 | 0 |
| Bundle response-body payload per restart | 0 bytes | 0 bytes |
| Version-pointer body per restart | 173 bytes | 173 bytes |

The observed median decreases by 9.4%. These are coarse host-launch-request to
screenshot observations, including USB transfer, with preceding absent frames
excluding Android's images of the prior activity. They use separate primed
cohorts in live production, without controlling server load or network timing.
Several seconds still remain on the startup surface. No isolated causal latency
improvement, FCP, kernel-birth timing or production SLA is inferred. An earlier
five-sample final batch observed a 5.90-second median; a concurrent deployment
retired its log container. Those observations are retained. The stable batch
captures each run's log immediately afterward, outside its timed interval, and
records exactly one 173-byte pointer, zero bundle payload and no repair request
for every restart. Payload counts exclude headers and API traffic.

With Wi-Fi disabled and no active default network, a new process renders the
saved project-channel labels. The native **Channels** tab opens the interactive
navigation root, where Starred restores all five primary rows: one person and
four agents. The initially visible lower navigation layer remains inert while
the detail surface is active; its absence from that accessibility snapshot is
not an absence of visible saved labels. Expanded conversation children, full
message bodies and avatar bitmaps are outside this check. Wi-Fi and the active
default network are restored afterward. The
[Android receipt](native-admin-cache/evidence/android-final-verification.json)
retains both final timing batches, individual observations, source/manifest
pins, consent outcomes and the offline bounds. Real-account screenshots remain
private in the durable task artifacts.
The existing AppReveal emulator does not answer shell requests; no shared ADB
server or device was reset. This APK is not a published universal installer.
The [returning-navigation journey](native-admin-cache/evidence/returning-navigation/README.md)
now reproduces that gap at the exact baseline and restores the same rows in the
compiled final admin while the six relevant live responses remain held, at
desktop and phone widths. Saved-person navigation, live directory refusal and
account retirement pass. These controlled Chromium checks isolate held-response
restoration in the browser; the tablet supplies production and engine evidence.
iOS needs a binary with the new App-Bound configuration; an older binary
without service-worker access cannot acquire it from an admin-only deployment.
Matched Linux native runtime measurement remains unclaimed. The Fedora binary builds
from the same native source tree and exercises production in an isolated X11
display/profile. Its preserved-release repair and offline/online recovery
evidence is separate from matched startup measurements.
Chromium phone rendering is not Android or iOS engine proof.

Astra at xhigh supplied the audit/plan and reviewed the first implementation.
Its ten findings were addressed with the release archive, durable lifecycle
transactions, controller negotiation, consent fencing and recovery journeys.
Astra at xhigh independently approved the caching implementation at
`c031170a84cc7ec18c07ba5d56eb2bfc74d75c96` after the external checkout became
readable again. All ten previous blockers are resolved; no new blocking code
defect was found. The review inspected the exact source, executable journeys,
screenshots and runtime receipts, independently recomputed all 40 timing
samples, and confirmed the medians, zero final bundle payload, 173 pointer
bytes and absence of immutable repair requests. It ran no new builds or suites.
Its remaining P3 finding was this ledger's stale iOS/Linux and review status.
Code approval does not establish complete cross-platform verification: the
mobile limits above remain open, and full message-body restoration and
all-platform production performance are not claimed.

Astra at xhigh also reviewed the returning-navigation follow-up at
`a663367ab601601d13bd0d2350df5b429d256185` and requested changes: saved
visible-scope agents could override newer live all-scope results, and captured
request receipts retained mutable references. The final product source
`d6e877b2dedbdfa9fa2709209ebd501916710831` resolves both with shared
live/saved reconciliation, accepted-read timestamps and immutable captured
receipts. Maxis passed 136 unit tests, eight local UI tests and both compiled
held-read journeys. No later independent approval of this follow-up is claimed.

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
