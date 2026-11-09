# Kelpie inside Nessie

Status: the SDK extraction and initial production adapters are implemented.
Delivery remains in progress: iOS caching, local browser availability and the
assistant-to-browser handoff must meet the acceptance flow below. Installed,
authenticated native acceptance remains open.

## Ownership and entry points

Kelpie owns the complete browser UI, tabs, menus, settings, website profiles,
rendering, automation and agent connection. Its core/ SDK reuses the existing
six C++ libraries; apps/ contains standalone launchers. Apple shares its
native browser surface between macOS and iOS. Android and Windows have native
surfaces. Standalone Linux retains its own surface and shares the C++ core;
Nessie's Linux shell does not embed the SDK in this change.

Nessie's production hosts are Tauri on macOS/Windows and Expo on iOS/Android.
Nessie owns the containing window or scene and its existing UOA session. The
browser's management home is Your settings → Accounts → Browsers. The same
Open browser action appears in the conversation browser picker. Native builds
publish that capability only after their adapter is ready; web and older native
builds retain their existing browser-device flow.

Mac and Windows open a Nessie-owned native browser window. Android presents the
SDK Activity in a private browser process. iOS presents the complete browser
controller and can move that same controller to an external-display scene,
retaining tabs; disconnecting the display returns it to the main app.

## UOA authority and private browser data

UOA remains the sole identity and organisation authority. Nessie's authenticated
main document owns refresh, account selection and sign-out. Kelpie receives no
refresh credential and creates no second sign-in or server-side identity store.

POST /api/kelpie/session exchanges the current independently proven UOA session
through Nessie's existing encrypted assurance resolver. UOA issues a separate
embedded grant, bounded by that original proof and valid for at most 120 seconds.
The native provider keeps it in memory. Gateway tickets use a distinct embedded
token class and fixed Nessie resource; standalone native OAuth tokens retain
their existing validation path.

Native providers verify every grant with UOA /me before enabling remote authority.
The returned subject must match both the grant and the selected local profile.
An optional UOA subject reference projected by /me may be cached on the client to
select that person's local files without network access; it is never a bearer or
remote-control permission. Private website data is keyed by
issuer and subject, so different people never share a browser profile; changing
teams or renewing proof for the same person preserves their browser data.

The provider delegates profile/avatar access, bookmark operations and ETag
conflicts, settings events and short-lived agent connection tickets to UOA.
Transports use fixed HTTPS/WSS endpoints, refuse redirects and unlisted operations,
and bound message sizes and renewal deadlines. Browser websites receive neither
Nessie's bridge nor its credentials.

Only the trusted main document can supply a session, using its native nonce.
Account, team, document and session fences reject stale work. Authority is retired
before replacement and on document exit. Native sign-in/sign-out raises Nessie's
existing account surface. Sign-out closes browser authority immediately and uses
Nessie's upstream-confirmed logout. A failed confirmation reports the existing
shared error toast and leaves the main account available for retry.

## Platform adapters and packaging

The pinned source submodule is vendor/kelpie. Source pin, dependency filters,
native build inputs, resources and signing inputs change together. See
[build and release](../standards/build-and-release.md) and the
[native bridge contract](../navigation/native-shell.md).

- Apple shares native/kelpie/apple's UOA provider and controller. The macOS Cargo
  build packages the WebKit SDK and resources in NessieKelpie.framework. iOS uses
  the KelpieBrowser source Pod and shared NessieKelpieHost Pod. Build subprocesses
  receive an explicit environment allowlist. CocoaPods script phases suppress
  environment logging.
- The iOS scene adapter retains one React root and one UOA authority, forwards
  cold/warm links and lifecycle callbacks, and owns the browser's modal/external
  presentation. iOS 27 uses scene-accessory registration; earlier versions use
  the external-display role. The EAS image is pinned to Xcode 27.
- Android uses same-UID Binder IPC with a private :kelpie service/Activity.
  A process-only ContentProvider sets a private WebView data-directory suffix
  before Application.onCreate; MULTI_PROFILE then isolates people within it.
  The SDK process exits after terminal close/retirement. Android 28+, 64-bit and
  WebView MULTI_PROFILE are required; other devices keep Nessie's existing flow.
- Windows uses a Nessie-owned CEF helper, inherited private pipes, matching
  publisher verification and a kill-on-close job. The parent retains a closing
  helper until OS process exit before reopening its profile. Queued opens recheck retirement under the helper
  lock. Generation fences
  prevent delayed cleanup from stopping a newer helper. Trusted release packaging
  signs all helper PE inputs with the existing UnlikeOtherAI identity.

Apple Store configurations use WebKit and sandboxed resources. Windows retains
CEF bootstrap and publisher checks. Store approval is a separate release outcome;
SDK extraction or a successful native build does not establish approval.

## iOS cache implementation

The existing accepted-release service-worker cache requires WKAppBoundDomains.
WebKit applies its arbitrary-site script/message restrictions across the app,
including the embedded browser. Older builds therefore return no embedded
capability while that key is present. The current iOS candidate replaces the
worker transport with the packaged HTTPS document adapter described below;
installed-flow verification remains open.

The required outcome is to retain accepted/offline releases and enable arbitrary
website browsing and automation. The user confirmed this on 8 November; no
capability is to be removed as a tradeoff. The cache redesign must preserve
authenticated navigation and existing session-cookie behavior. Removing the
domains alone is not an equivalent cache policy. A separate simulator probe in
`mobile/test/native-admin-cache-probe` checks public WebKit transport APIs before
they are used in production.
See [WebKit's App-Bound Domains contract](https://webkit.org/blog/10882/app-bound-domains/).

## Verification evidence and remaining acceptance

Focused commands and fixture boundaries are recorded in
[focused gates](../testing/focused-gates.md#embedded-kelpie-host-session).
UI journeys run locally and headless, never in CI. Screenshots stay outside Git.

| Environment and revision | Observed result | Limit |
| --- | --- | --- |
| Maxis, Nessie 22b2776d | 26 focused API tests passed through Turbo against an isolated migrated PostgreSQL 16/pgvector database; no skips | No installed native flow |
| Maxis, Nessie 1462921ad3 | API/admin typechecking passed, 85 Turbo tasks | Later native adapters checked separately |
| Maxis, Nessie c90f0fc0 | 48 build/release scope regressions passed | Does not launch an app |
| Maxis, Nessie 58b57f52 + SDK a3638da6 | Windows native helper rebuilt and two Rust trusted-document/origin tests passed after the shutdown changes | Signed, authenticated process lifecycle still unclaimed |
| Maxis, Nessie 58b57f52 | Desktop/phone doorway, late capability, renewal, refusal, pending/acknowledged account replacement and sign-out recovery journeys passed; existing device journey, 17-task admin/mobile typecheck, focused lint and seven-language lint passed | Synthetic API/native peer; not a production grant |
| Maxis, Nessie c066f5bc + SDK a3638da6 | Full x86_64 debug APK assembled and native adapter lint passed; inspected package identity, JNI library, native license assets and merged Netty metadata | Debug signing only; installed authenticated flow still unclaimed |
| dictator, SDK a3638da6 | Public WebKit SDK build/import and strict Swift lint passed; Developer ID signed consumer verified tab/window shortcuts, moves, focus/detach menu removal and fresh runtime after host close | Native Accessibility check; Terminal screen/audio permission approved on 8 November; capture still fails with “could not create image from display” |
| dictator, SDK f24b22e7 | Independent iOS source-Pod consumer built/linked with browser resources | No host authentication flow |
| dictator, Nessie 5e5103dc + SDK a45a4681 | Production Tauri binary linked with Store feature/configuration; earlier shared framework/public import passed at 607c41df + SDK 7757e2a7 | No signed current Nessie bundle flow; later Mac-only SDK shortcut fix checked independently |
| dictator, Nessie da852272 + SDK a45a4681 | Self-contained Release iOS Simulator app built, installed in place under com.unlikeotherai.nessie and launched on the existing iPad simulator | Simulator candidate only; Kelpie hidden by cache guard; external display not exercised |
| UOA 324de4cc, PR 144 | Required checks passed and producer merged; deployed /embedded/kelpie/me returns private/no-store 401 without authentication | No authenticated production consumer flow claimed |

The remaining native acceptance is the actual Nessie doorway on each platform:
signed-out/signed-in startup, two navigated tabs, agent connectivity, close with
Nessie alive, account replacement, sign-out and recovery. Verify external-display
handoff where hardware is available. Record exact revisions and concrete access,
signing or hardware limits. A fixture, compile or process launch does not replace
those flows. Installed native acceptance remains open. The Opus reviewer
is unavailable until its weekly limit resets on 10 November at 03:00 London;
the user approved a Codex screenshot reviewer on 8 November. That review inspected
23 desktop, phone and native SDK screenshots at f052f05532.
Terminal’s pending screen/audio permission was approved through the macOS prompt
on 8 November. A fresh capture attempt still returned “could not create image
from display”, so current Mac menu screenshot evidence remains unverified.

## Screenshot review follow-up

The review found two wording problems. The shared opening action now names this
device, and the empty state explains that Kelpie opens inside Nessie with the
current sign-in. The sign-out failure explains that browser access has stopped
and directs the person to retry from the account menu. All supported translations
change together. The existing empty-state explanation is retained instead of
adding repeated helper text beside every returning user’s device list; the action
label itself identifies the destination in both doorways.

The reviewed iPad moved-browser image clips the browser beyond the right edge
and does not show its address bar. It is insufficient layout evidence; the
consumer fixture and SDK bounds need a fresh check. The reviewed Mac Chromium
image shows only one tab. Neither image establishes two-tab retention, installed
Nessie authentication, an external display, or Store acceptance.

## Required person-facing flow

Kelpie remains the separate open-source browser product. Nessie embeds its core
and complete shared browser surface as its own built-in Browser. The interface
uses Nessie’s current sign-in and does not introduce a separate Kelpie install,
onboarding or account. Product copy calls the internal surface Browser.

The principal journey starts in a conversation with the personal assistant. A
model-selected browser action must reach the browser runtime on that same phone
and bring its surface forward. The assistant navigates and fills the page; the
person can review, finish the registration or other task and submit it. Back
returns to the same conversation without losing the browser tabs or conversation
state. Presentation is an explicit tool capability, not a message-content
heuristic, and only the bound person/team/conversation may request it.

The Browser must also open a reachable local site without public internet access.
Opening local browsing cannot depend on obtaining a new UOA grant. Cached
identity display or local profile selection must never become remote authority;
UOA-backed services reconcile when reachable and revocation remains authoritative.
The current grant-before-open path and first-open runtime startup do not yet
establish these requirements.

## Current verification checkpoint

The two screenshot copy findings were fixed at 85ea04bb94 and verified on Maxis
with the 1280/390 doorway journey and every supported locale. The longer suggested
sign-out text clipped in the shared two-line toast; the final text puts the retry
action first and fits both widths. The existing empty-state explanation is used
instead of repeated helper text in the returning list.

At df92cc83d9 the shared cache controller passed eleven real-browser storage and
worker journeys on Maxis, including direct document commands without a service
worker, rejected origins, idempotent replay and operation ownership. The focused
Turbo native-admin-cache gate passed 22 tests and 15 tasks; the unchanged POSIX
release-numbering check skipped on Windows. This preserves the existing cache
behavior; the production iOS document transport is still being implemented.

Nessie’s web doorways now use Browser naming for the internal surface. The
standalone connection instructions still identify the separate Kelpie product.
At ee3da6f65c, Maxis passed the embedded doorway and existing connected-browser
journeys at 1280/390, focused UI lint and all seven-language translation lint.
Native SDK branding and assistant-driven presentation remain open.

At ed7e993727, the isolated iPad archive probe loaded archived ESM, a lazy module,
static JSON and a module worker at the original HTTPS origin. However, existing
cookies, localStorage and CacheStorage were not retained in that archive context.
A successful archive render therefore does not satisfy the authentication or
persistence contract. The self-contained-script transport keeps the regular
HTTPS document context and remains the direction being validated.

At 8ef26b5778, the regular HTTPS document candidate passed cached modules, a
cycle, dynamic imports, a worker dependency, CSS, an image, JSON and preservation
of cookies, localStorage and CacheStorage on Maxis Chromium and the existing
iPad simulator (iOS 26.5, compiled with the iOS 27.1 SDK). The direct import-map
proof establishes the transport; it is not production startup acceptance.

The source in `mobile/native-admin-cache` uses native module maps. This iOS
build requires 16.4 or later; the same hardware supported by 16.0 can run 16.4.
A compatibility loader failed a valid cyclic-module check and is excluded.
Application strings remain unchanged; known static URLs resolve where the DOM,
fetch, worker and worklet request them. Emitted worker/worklet modules retain
their self-contained build contract. The document cache adapter reuses the
existing transaction controller and accepts its worker command protocol for
older accepted admin releases. The iOS startup candidate is now connected to the packaged bootstrap and
existing native loading recovery; native build and installed-flow verification
remain required.

At 55263cd572, Maxis passed the document-resource journey, including native
module-cycle semantics, unchanged dynamic-import keys, WASM and an audio
worklet. The six persistent document-cache journeys passed first adoption with
HttpOnly cookie requests, offline process restart after refusal, an unvisited
screen, the older MessageChannel protocol, failed repair, exact-release repair
and explicit acceptance before an offline restart. The expanded iPad probe
using that resource bundle also reported every resource and persistence field
as expected; this does not establish production authentication.

At 2eeb1cb346, Maxis passed both offline resource paths, including the native
content policy and a sandboxed preview runtime, all six persistent cache
journeys, and mobile lint. Mobile typechecking passed at 04c13b41c7. The Mac
prebuild completed and produced no App-Bound Domains key; CocoaPods installed
126 pods from 113 dependencies. The iOS simulator candidate is compiling from
2eeb1cb346. Its ignored Firebase input was copied from the installed Nessie
bundle after verifying the bundle identity, then converted to XML for Expo.

The first iOS compile found the Objective-C spelling of WebKit’s HTML
convenience API: `responseHTMLString:` rather than Swift’s `responseHTML:`. The
adapter now uses the public selector declared by the installed SDK. The failed
build is retained as evidence; installed startup is still unclaimed.

The native Apple and Android hosts now distinguish returning to Nessie from
terminal retirement. Apple hides and retains the same browser controller/window;
Android keeps its private browser Activity in an excluded task and brings the
existing Nessie task forward. SDK foreground handling pauses browser commands
while hidden. Sign-out, person replacement and document destruction retain their
terminal cleanup. Native compile and installed two-tab/Back acceptance for these
changes remain pending; Windows still uses its existing terminal Close path.

The a7245b22 resource fixture passed the current linked-HTTPS probe on the
existing iPad simulator: cookies, localStorage, CacheStorage, modules/cycles,
classic boot, lazy imports, worker, JSON, CSS, image, WASM, worklet and sandboxed
frame/content-policy checks all reported the expected values. Native bundling
then exposed the missing schema dependency closure; both mobile build paths
now build that closure through Turbo before Metro. Installed Nessie startup
remains unverified until the complete bundle succeeds.

At 861ab9354f the Apple session boundary passed verified-owner, forged-owner,
replacement, request retirement, document nonce and same-runtime hide/reopen
checks on dictator. At b15c4e299f the complete Mac adapter compiled with strict
Swift lint; Maxis passed Android host Kotlin compilation and Android lint (161
Gradle tasks). These are compilation and boundary evidence, not installed Back
or authenticated acceptance. A subsequent iOS presentation fence also prevents
a queued external-display disconnect from reopening Browser after the person
has returned to Nessie.

At e364e06876 the full Release simulator app built, installed in place under
`com.unlikeotherai.nessie` and loaded its accepted admin release on the existing
iPad simulator (iOS 26.5). The page retained the real `https://app.nessie.works`
origin and `/login` route; both document-cache and native-browser capabilities
were present. The actual update dialog Cancel action, WebView reload and process
termination/relaunch retained selected release
`7475c4770fa00738fd4cd2c485003e0d70d583f5861ab154b7ab584b185cb1c3`,
with no update dialog after refusal. Native diagnostics used only origin, route,
release IDs and capability flags; no credentials were read. The app was signed
out. Native offline network blocking, grant authentication and Browser navigation
remain unverified. The earlier failed startup candidate had a stale local-fixture
URL compiled into its bundle. The verified rebuild used an explicit Xcode
`EXPO_PUBLIC_ADMIN_URL` setting and task-specific Metro temporary directory, and
the emitted configuration was checked before installation.

The additive native local-browser descriptor now has a separate `openLocal`
profile reference, `authorize` grant and `deauthorize` command. The web doorway
can acknowledge local presentation before requesting a grant, preserving local
use if the grant service is unavailable. The Apple controller implements that
separation and keeps the same runtime after remote authority is cleared. The adapters publish this capability after implementing the separate actions.
Local boundary and rendered tests have passed; installed acceptance remains
pending.
A team change clears remote authority while retaining the person's local tabs.

The Android provider now also separates local profile selection from its nullable
remote grant, and revocation clears authority without destroying tabs. SDK
1a17ca3e adds a separate Android `profileSubject` constructor argument so a
signed-out provider need not assert a remote identity merely to open local files.
Apple already supports that separation through profile activation. Native compilation has passed; installed acceptance remains pending.

The Windows native host and private-pipe adapter now implement the local profile
protocol. A failed authority update retains the local helper, and its local
session fence survives grant renewal. Windows Close hides the same window; SDK
4a354ae3 supplies a separate foreground signal that cancels current agent work
and rejects hidden commands while preserving the person's saved Pause choice.
The SDK connection regression and native local-session test are added to the
focused CMake gate. The Windows host and Rust document-boundary checks compile and pass; the
new native contract tests and installed acceptance remain pending.

At c89269ded5 Maxis passed the expanded 1280/390 doorway journey, including
local presentation during a delayed grant, continued local use after grant
failure, stable profile binding on reopen and team-scope deauthorization. Focused
admin lint and the 17-task admin/mobile Turbo typecheck passed. Dictator passed
strict Swift lint and the expanded Apple boundary test: local opening without a
transport request, no remote identity before verification, deauthorization and
retained runtime, plus the existing owner/document fences. At 004105b9d6 Maxis
passed Android host Kotlin compilation and lint with SDK 1a17ca3e (161 Gradle
tasks), and dictator built the full iOS simulator candidate. Those candidates
have not established installed local-profile or authenticated browser acceptance.

Local capability publication uses a separate nonce-matched
`__nessieNativeKelpieLocalBrowser` descriptor. The original protocol-v1
`__nessieNativeKelpie` object keeps its exact two-field shape so older accepted
admin clients with a strict capability schema retain their existing doorway.
The module-internal `localBrowser` flag never adds a field to that older object.

The assistant's explicit `kelpie_browsers action=open` now requests presentation
from the exact native document captured by the person's immutable composer
context. A 30-second, tool-call-owned request is bound to requester, UOA owner,
team and conversation. The existing real-time transport announces it; the
active conversation re-reads it through the authenticated API. Native open
reports a non-secret, profile-scoped installation reference. Acknowledgement
requires the matching ready, non-revoked gateway installation before the
assistant receives its device ID. Later browser work in the continuation chain
retains that device. Failure never selects another ready computer. These changes
are implemented but their focused and installed verification is still pending.

At Nessie 5d45f3bd71 with SDK ee56ac1d, dictator built the WebKit SDK and
Nessie Apple adapter with strict Swift lint, passed the expanded session boundary
(including stable connection references across reopen), and built the full iOS
simulator app. Maxis passed 18 runtime/database tests (including four presentation
boundaries), five schema tests, two Rust main-document tests and all three native
Windows account/local-session/connection tests. Windows staging excluded contract
test executables. Android host Kotlin compilation and lint passed 161 Gradle
tasks. These are native build and machine-interface checks, not installed
authentication acceptance.

At 2f55832b9d, the headless 1280/390 journey passed the existing doorways and
new sending-document handoff: native presentation, delayed verified authorization,
grant failure, exact installation acknowledgement, rejection of another document's
event and duplicate announcement handling. The API and native peers remain
synthetic. All seven-language translation checks passed. The broader typecheck
and API gate are still being reconciled; earlier runs exposed a client schema
argument and branded real-time audience types, both corrected in that revision.

The device tool reports that Agent device access is disabled in this environment.
It requires Settings → Integrations → Devices and takes effect in a subsequent
agent session. Current installed, authenticated assistant → Browser → person
review/submission → Back acceptance remains unclaimed, as do physical external
displays and Store review. The already approved macOS screen/audio permission
is not being requested again.

At 2f55832b9d, Maxis passed the full affected API/worker/admin/mobile typecheck
(86 Turbo tasks), the 43-task Kelpie gate (30 API, 18 runtime/database and five
schema tests; no skips), and the worker build. The later 8e1fb05c change addresses
only lint formatting, an equivalent local variable extraction and documentation;
its focused lint reconciliation is recorded separately. The Codex screenshot
review inspected all 12 after images at 2f55832b9d and six base images at
932e783ced, with no remaining actionable copy or layout findings. That review
does not establish installed native authentication or the handoff on a device.

The containing Mac app also linked successfully with the Mac Store feature and
configuration at 5d45f3bd71 + SDK ee56ac1d. Its four compiler warnings came from
existing executor code; no signed or installed Store acceptance is claimed.
All focused lints, seven-language translations and the 1280/390 journey passed
at 8e1fb05c. Ten resulting PNGs exactly match the earlier reviewed files; a second
Codex review inspected the two changed picker images and found only hover shading
differences, with no actionable new issue.

PR CI identified a focused-gates document over its size limit and an overlong
schema assertion. The Browser checks now live in their own focused-gates chapter,
and the assertion is wrapped without changing behavior. Current main was merged
into the task branch; the release declaration now uses the next 2.1 feature series.
The original base's Browser component and stylesheet inputs are unchanged on that
main revision, so the before screenshots continue to represent those surfaces.

The completed Maxis replay at 8e1fb05c passed all 86 affected typecheck tasks,
43 focused test/build tasks and the worker build, alongside the focused lints,
translations and 1280/390 doorway/handoff journey. These results exercise the
web/native protocol fixtures; installed native acceptance remains blocked by
disabled agent device access.

The API and worker CI legs at 81c7391f failed before tests began, during a
hoisted esbuild copy. The relative rename paths match pnpm 10’s patch/cwd race
(pnpm #13627), and the pinned source passes those paths directly to workers.
Dependency builds now serialize patching and post-build copies through the
supported `childConcurrency: 1` workspace setting. The dependency versions and
application behavior are unchanged.

At a251a0f992, a fresh Maxis worktree passed the frozen install, frozen reinstall
and an actual mobile esbuild TypeScript transform with pnpm 10.22.0 and dependency
concurrency 1. The remaining runtime suite failure came from its source guard
matching the Browser credential-issuing POST subroute as a directory GET. The
guard now requires the exact endpoint and covers child-route exclusion without
adding an authority exception or changing grant issuance.

At 8abd1fc3c2 every server/package/image/Linux CI check passed, and the Windows
Rust suites passed. Windows release preparation then failed, but its SDK log
was redirected into the temporary Cargo output and not included in the failure.
The full automatic Windows preparation passed on Maxis from the same revision,
including a fresh pinned CEF download, wrapper/runtime compilation and staging.
The CI-specific cause remains unresolved. Cargo now exposes the last 80 log
lines on native SDK preparation failures while retaining the complete log.

The 15ef6a46 CI diagnostics identified the release-only failure: the pinned CEF
wrapper source path is exactly 260 characters below Cargo’s release `OUT_DIR`,
while its debug equivalent is 258. MSVC reports C1083 for that release path.
Windows SDK preparation now uses the short ignored `.artifacts/k` directory in
the owning worktree, shared by that worktree’s debug and release builds. Apple
SDK output paths and the pinned CEF source, sandbox and runtime checks are unchanged.

At Kelpie a02d5bb7 the Windows Browser's Settings, Local AI, Bookmarks, History
and Network windows open centred over the Browser on its monitor at its DPI.
Bookmarks, History and Network reopen after their title-bar close, close on
Escape and move between controls with Tab through `ProcessMessage`, which
`native/kelpie/windows/main.cpp` already calls. Network follows the Chrome
DevTools layout, and the toolbar uses the Favorites-list and transfer-arrow
glyphs and a circular account control. UnlikeOtherAI/kelpie#183 verified these in
the standalone Windows host at 200% scaling; the embedded Nessie Browser has not
been launched with this pin.
