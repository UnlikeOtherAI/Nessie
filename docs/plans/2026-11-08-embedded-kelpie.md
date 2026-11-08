# Kelpie inside Nessie

Status: implementation in progress. The SDK is pinned under vendor/kelpie;
the original-proof UOA grant and Nessie API adapter are implemented. Production
entry points and native adapters are still being wired.

## Scope and ownership

Kelpie owns the complete browser UI, tabs, settings, profiles, rendering, automation
and agent connectivity. Nessie owns its containing window or scene and existing
UOA sign-in. Hosts must not implement another address bar or tab strip, copy a
refresh credential into Kelpie, or create a second durable identity store.

The production hosts are the Tauri desktop app on macOS and Windows and the Expo
mobile app on iOS and Android. The older Swift-only desktop experiment is not the
production host. Linux retains its existing Nessie shell; standalone Kelpie on
Linux continues sharing only the native C++ core.

## Home and doorways

The browser surface is a native Kelpie controller or window. Your settings →
Accounts → Browsers is its management home. Open browser is also available in
the existing conversation browser picker, beside the device choice. These actions
use the existing native shell bridge and are advertised only by native builds
that include the SDK. Existing web and older-shell behavior stays reachable.

Mac and Windows open a browser window owned by Nessie. Mobile presents the full
browser controller. iPad can present that controller in a host-selected connected
external-display scene while retaining its browser session and tabs.

## Session boundary

Nessie's authenticated web document owns refresh, account choice and sign-out.
The native provider receives a stable UOA subject and changing session fence,
and delegates authenticated requests to that existing session. Sign-in and sign-out
return to Nessie's account flow. A response from a retired account cannot enter
the new browser session. Browser website profiles must remain separate across
different UOA people. Changing teams for the same person preserves their browser.

Required operations are current profile, avatar, browser bookmark read/write
with ETag conflicts, settings events and a short-lived agent connection ticket.
Nessie's confidential UOA session proof differs from Kelpie's standalone public
OAuth account token. The production adapter must use a UOA-backed contract for
that existing proof, preserving live revocation and original authentication
assurance. It must not impersonate a registered standalone native app.

Only the trusted main Nessie document may drive the native session bridge.
Arbitrary pages inside Kelpie receive neither that bridge nor Nessie's credentials.
Requests are bounded, tied to a session fence and retired on navigation or sign-out.
The Windows containing process and browser host use private local IPC.

## Delivery and verification

The source pin, native build inputs, CI/release dependency filters and packaging
change together. Apple Store builds use the SDK's WebKit inputs and resources.
Windows retains CEF bootstrap, sandbox and matching-certificate verification.

Exercise the actual Nessie doorways on Mac, Windows, iPad and Android: signed-out
and signed-in startup, two navigated tabs, agent connectivity, browser close with
Nessie alive, sign-out, account replacement and recovery. Verify an external-display
scene where hardware is available and state any physical-display limitation.
Browser UI journeys stay local and headless. Store acceptance remains a separate
release check. No production integration or Store acceptance is claimed by the
SDK extraction alone.

The UOA adapter uses a distinct embedded account grant and gateway ticket, each
valid for at most 120 seconds and bounded by the original independent session
proof. Nessie derives it at POST /api/kelpie/session through its existing encrypted
assurance resolver. Native providers hold only that scoped access grant in memory.
UOA must deploy this contract before the Nessie backend/native rollout.

The existing Browsers home and conversation picker reuse one OpenNativeKelpie
action. NativeKelpieBridge lives at the root across sign-in and protected routes;
it delegates sign-out to the current Nessie account and retires browser authority
on account replacement or document exit. A native build advertises protocol1 with
a document nonce only after its SDK adapter is available. Mobile messages require
the trusted main-document origin and that nonce; desktop commands also require
the main window. Browser pages never receive these globals. Native requests and
responses are bounded and tied to the current person, team and original-proof
session fence. The platform adapters are still being implemented.

The shared Apple provider is under native/kelpie/apple. It accepts only the
production UOA issuer and Nessie connection resource, holds scoped grants in
memory, preserves bookmark ETags and HTTP failures, refuses redirects and
unlisted operations, and single-flights renewal through the main document with
a 15-second deadline. Retiring it cancels transport and fences late responses.
The desktop and Expo presentation adapters have not yet been connected to it.

Verification on Maxis at 22b2776d: all 26 focused API tests passed through the
Turbo test:kelpie gate with an isolated, fully migrated PostgreSQL 16/pgvector
database, with no skips. Translation lint passed in all seven languages. On
dictator, the Apple provider at a1d7a0fd typechecked against the independently
importable public KelpieBrowser module at 219e7116. These checks do not establish
production native window, sign-in or account-replacement behavior.

The Apple controller now validates the versioned document nonce and message
shape, selects the SDK-owned UOA browser profile, retires prior authority before
account replacement, and delegates presentation to a containing-app adapter.
The Mac presentation owns a normal native window containing the SDK's complete
surface. Rust/Expo registration and packaged-app verification are still pending.

The production Mac Tauri shell now registers desktop_kelpie and retires/rebinds
its document nonce on navigation. Cargo builds the pinned WebKit SDK and shared
Apple adapter into NessieKelpie.framework; direct and Store bundle inputs include
that framework and its browser resources. Sign-in raises the main Nessie window
before returning to Accounts. Native SDK requests can renew while presentation
is awaiting acknowledgement. The code is wired; a running production-shell build
and its user flows are still being verified.

At 1462921ad3, focused API/admin typechecking passed on Maxis through Turbo
(85 tasks including dependencies). The Apple SDK framework and independent Swift
import passed on dictator at 801bd672. Xcode's test daemon launch failed before
connecting; the isolated direct XCTest interface is being checked separately.

iOS currently uses App-Bound Domains for its accepted-release service worker.
WebKit applies that choice to every WKWebView and denies arbitrary-site script
access, which conflicts with embedded browser automation. The user's cache
preference is pending; no iOS cache or domain setting has been changed yet.

Native profile selection now verifies the grant directly with UOA /me before
opening private browser data, and checks the returned subject against the grant.
Every replacement grant receives that check as well. An asserted subject or
decoded JWT alone cannot select another person's local browser profile. The
account transport is injected in contract tests; production has one fixed HTTPS
transport with no renderer-controlled endpoint or authentication override.

The Android Expo module now binds a private :kelpie service and presents the
SDK’s complete browser Activity. Only a verified UOA subject selects its files,
preferences and WebView profile. Closing or retiring the browser terminates that
SDK process; a later person starts with fresh in-memory SDK state. Grants cross
private same-UID Binder IPC, remain in memory and renew through the current main
document. Android 28, a 64-bit process and WebView MULTI_PROFILE are prerequisites;
older Nessie devices keep the existing app without advertising this capability.
The SDK has its own Gradle included build so its Compose compiler stays scoped.
At 4e606c60, the independent SDK build, Kotlin lint and unit tests passed on Maxis.
The Expo adapter and installed Android flow are still being verified.

On dictator at 7b939f67, the full NessieKelpie.framework build and the native
owner/replacement/retirement/document checks passed. The production Tauri library
also passed cargo check with the Store feature/configuration. A running, signed
Nessie bundle and its browser/account flows remain to be checked.

The first Expo compile rejected mixed AGP 8.3/8.12 Android variants. The SDK
consumer build now uses the host’s AGP 8.12 while keeping Kotlin/Compose compilation
in its own included build. The standalone app retains its existing build pins.

UOA PR 144 merged at 324de4cce7c1ad77449bf03225466e0b8e16c785 after both required
checks passed. Production deployment remains a separate observation. On dictator,
Nessie at f5fdd9b9 linked successfully with the Store feature/configuration using
Rustup 1.96 and a macOS 15 deployment target. On Maxis, the Android Expo adapter
compiled successfully at e9cfc58a with the SDK consumer’s AGP 8.12.

Windows now has a separate Nessie-owned CEF helper, shared browser UI and an
in-memory UOA provider. The parent supplies grants over inherited private pipes,
checks the pinned publisher before launch and owns the CEF process tree through
a kill-on-close job. Browser pages receive no Nessie IPC. The helper verifies the
UOA owner before choosing a profile, rejects stale work after retirement, and
uses the SDK’s existing fixed-origin account transport. Cargo prepares the pinned
CEF/browser runtime; trusted releases sign its PE files before bundling. Native
compile, signed helper launch and installed flows are still being checked.

Windows observes the SDK’s closing gate and retires the UOA provider before
waiting for browser shutdown. A closed browser reports that state to the parent
before joining remaining account work, so reopening does not target a retired
helper. The parent also retires the exact document nonce and marks the child
closed before dispatching its asynchronous pipe/shutdown work.

The iOS Expo module now consumes the pinned KelpieBrowser source Pod and the same
Nessie Apple provider as macOS. Its scene adapter keeps one React root and UOA
authority, forwards cold/warm links and application lifecycle callbacks, and moves
the complete browser controller between the main modal and connected-display
scenes. iOS 27 uses a retained scene-accessory registration; earlier versions use
the external-display scene role. Disconnecting a display retains tabs and returns
the browser to Nessie. This source is awaiting native compile and installed-flow
verification. While WKAppBoundDomains remains configured, iOS returns no embedded
browser capability; enabling arbitrary-site automation still requires the pending
cache decision. No cache policy or accepted-release behavior has been changed.

On dictator, the SDK source Pod at f24b22e7 compiled and linked in an independent
iOS Simulator consumer, with the browser resources inside the app bundle. This
verifies source-Pod packaging, not production Nessie presentation or sign-in.

Android initializes its private WebView data-directory suffix through a private
process-only ContentProvider before Application.onCreate. MULTI_PROFILE then
isolates people inside that directory. Android requires this process boundary
in addition to per-person profiles; see the
[WebView API](https://developer.android.com/reference/android/webkit/WebView#setDataDirectorySuffix(java.lang.String)).
The containing app keeps its existing WebView directory and cookies.

Native account actions raise the existing Nessie account surface. Sign-out closes
browser authority immediately, then uses Nessie’s upstream-confirmed logout. A
failed confirmation leaves the main account retryable and reports the failure
through the existing shared toast. It never reports a successful sign-out after
an upstream failure. The browser can be reopened only through a fresh host grant.

Windows retains a closing helper until its process has exited before reopening
the same private CEF profile. Retirement advances a native generation before its
background cleanup, so delayed cleanup cannot stop a newer helper and navigation
does not wait for signature checks or shutdown on the UI thread.
