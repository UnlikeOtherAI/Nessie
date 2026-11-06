# Native admin bundle caching

## Requested behaviour

Desktop (macOS, Windows and Linux) and mobile (iOS/iPadOS and Android) restart
from the last accepted admin bundle stored on the device. A small asynchronous
check discovers a newer admin release without delaying startup or replacing the
running bundle. A popup offers Update and Cancel. Update activates the new
bundle and hard-refreshes the current route. Cancel leaves the accepted bundle
in place, including after a process restart.

Verify the saved product-read cache as well: removing bundle downloads does
not by itself prove that the person's returning content appears promptly.

## Code baseline

Inspected revision: `f327e99fb8d2f7dc1b916f19413ac15de94970fd`.

- Admin, mobile injection and desktop injection each contain an asset-signature
  freshness check. They fetch entry HTML with `cache: no-store` and reload
  automatically when the signature changes.
- The admin service worker handles push and notification clicks. It has no
  static-bundle fetch handler or accepted-release state.
- Hosted fingerprinted `/admin-assets/` responses already have a one-year
  immutable HTTP cache policy. Entry HTML and `boot-theme.js` revalidate.
- The mobile WebView does not specify an explicit cache policy. A full refresh
  remounts it with a cache-busting query parameter.
- The current startup code supports bearer-bound client session snapshots.
  `TeamQueryProvider` restores eligible saved reads before mounting children;
  an entitlement change or refusal retires their content generation. Existing
  prose that describes every restoration as waiting for live `/me` is stale.

Astra at xhigh completed the independent code audit. Its plan requires a complete
release inventory, atomic acceptance, one consent owner across every reload
path, origin/authentication preservation, and native process-restart evidence.
It explicitly rejects a service-worker-only completion claim without native
engine and durability proof. It also identified the public host-resolution
request that currently blocks router startup even when display snapshots exist.

The first signed macOS 27.0 WebKit engine probe confirmed service-worker control,
CacheStorage and localStorage survival across process exits at the same origin.
Both `persisted()` and `persist()` returned false. That proves ordinary restart
survival but does not establish durable ownership under storage pressure. The
probe uses a separate app identity and never reads or clears daily Nessie's data.

## Acceptance and measurement

The first implementation review requested changes for worker replacement,
late discovery results, timeout reconciliation, cache-retirement races,
first-adoption cancellation, exact-release repair and an address collision.
The revised implementation adds durable operation/retirement records, a
generation fence for UI decisions, a separately recorded initial selection,
immutable deduplicated server storage and a namespace that cannot be a team
slug. The executable journeys and independent review now pass as recorded
below; unavailable mobile flows remain explicitly unverified.

Use the same revision, route, fixture data, device profile and network conditions
for each comparison. Keep the browser engine's ordinary HTTP cache enabled:
Playwright request routing disables it, so API fixtures must be served by the
HTTP server rather than installed with `page.route`.

1. Record first install and at least five genuine process restarts, preserving
   the same device profile. Measure document/bundle network requests, transferred
   bytes, first contentful paint and first usable saved product row. Report
   median and tail values with the environment and exact revisions.
2. After the initial complete cache, target zero entry/JS/CSS/font network bytes
   on restart, with only the small version check outside normal API traffic.
   Require a measured startup improvement under a fixed nonzero network delay;
   do not infer improvement from a unit test or a cache API's existence.
3. Deploy a changed bundle and remove the old server chunks. Cancel and restart:
   the accepted version and previously unopened screens must remain usable.
   Update must hard-refresh into one complete new version at the current route.
4. Interrupt downloads and process termination during cache preparation. The
   previous accepted version must remain usable and recovery must retry safely.
   Test a failed version check and a startup without static-network access.
5. Prove saved-read restoration before held product responses return; verify
   that account/team changes, logout and canonical access refusal still fence
   cached data. Static bundle caching must never persist authenticated responses.
6. Verify the real native engines. Chromium automation alone does not establish
   WKWebView, Android WebView, WebView2 or WebKitGTK persistence. Record each
   platform exercised and leave unavailable platform checks explicitly unclaimed.
7. Capture the new popup at matching desktop and phone sizes, including Update,
   Cancel and failure/recovery states. Keep browser UI suites out of CI.

## Runtime evidence

The real-worker journeys, desktop and phone rendered flows, native macOS and
Windows application journeys and matched restart measurements pass. The final
runtime source is `214d113ad23f9798e3c1b4955e21911e297378cb`. Chromium median
launch-request-to-saved-row time falls from 1,594 to 807 ms; native kernel-start
medians fall from 1,666 to 1,491 ms on macOS and 1,421 to 1,251 ms on Windows.
Every final sample serves the UI bundle without network payload or immutable
repair downloads, while live account and conversation responses remain held.

The final warm batches record 173 bytes of static payload, the version pointer.
Earlier WKWebView runs also observed background worker control checks; periodic
checks remain possible. The actual macOS engine exposed the need to bypass its
separate worker-script cache during protocol replacement. Readiness negotiation
now leaves release selection to protocol-ready private documents.

Subsequent production checks prove preserved-release repair and offline/online
recovery in the actual Fedora/WebKitGTK app. An installed iOS 26.5 simulator app
retains its worker controller and all 406 cached files across process restart.
These checks are not matched Linux or mobile latency comparisons. The signed
Android arm64 APK is installed with existing data preserved. The unlocked T30S
now proves signed-in startup, offline bundle reuse and five cold restarts with
zero admin-bundle payload and a 173-byte version check each. It also exposes
saved navigation still waiting on live reads; its matched improvement and
physical Update/Cancel checks remain open. iOS authentication
return, external links, iPad and offline checks remain open behind simulator
interaction failures. The SDK 27.1 build traps before the WebView on iOS 27.1;
the successful iOS runtime evidence is limited to 26.5.

Astra at xhigh independently approved the caching implementation at
`c031170a84cc7ec18c07ba5d56eb2bfc74d75c96`: all ten previous blockers are
resolved and no new blocking code defect was found. It independently recomputed
all 40 timing samples. Code approval does not close the remaining platform
checks. The [verification report](../testing/native-admin-cache.md) and
[platform receipts](../testing/native-admin-cache/evidence/platform-verification.json)
contain the exact environments, evidence and limits.

The early 20,004 ms first-restart result is excluded. Its async Playwright
predicate returned a truthy Promise before the initial seed completed. Readiness
now awaits the protocol and verifies the actual complete CacheStorage inventory,
including after eviction/recovery.

## Delivery

The unlocked Android production check confirmed offline bundle reuse but
reproduced gradual sidebar population: project channels had no saved navigation
projection and Starred resolved agent IDs through the live directory. Returning
content work therefore also restores scoped channel/people display metadata and
uses saved agent identities for Starred and pictures. Canonical records retain
authority. Held-response desktop/phone checks now pass, including saved-person
navigation, directory refusal and account retirement. Matched physical-tablet
restart evidence and Update/Cancel remain pending before claiming its Android
startup improvement.

The Linux production check exposed gzip expanding the favicon from 2,125
decoded bytes to 2,150 wire bytes. The correction limits the decoded stream and
prevents edge transformations of archived icons. Verified deployment
`c031170a84cc7ec18c07ba5d56eb2bfc74d75c96` repaired the preserved original
release to all 406 files on ordinary restart, without clearing selection or
consent. Offline restart and return online passed with that same release.

The implementation and gzip correction are merged through green PRs
[#1577](https://github.com/UnlikeOtherAI/Nessie/pull/1577) and
[#1578](https://github.com/UnlikeOtherAI/Nessie/pull/1578). No native release
installer was published. Keep unresolved platform checks open; preserve their
profiles and unique evidence outside disposable worktrees. Remove only owned,
completed worktrees and branches after their evidence is safe.
