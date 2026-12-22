# Cached admin releases in native wrappers

The native desktop and mobile shells retain an accepted admin release on the
device, at the hosted admin origin. Ordinary browsers retain their existing
freshness behaviour. Native caching does not change API authentication, cookies,
UOA authority or selected-team admission.

Public site-agent, newsletter and contact pages stay outside the accepted admin
release. The worker classifies their document URLs using the same navigation
boundary as its fetch handler. They cannot select, pin or prepare an admin
release, offer its update dialog or reload to enforce its accepted version.

## Release and activation

Human-facing versions follow [admin release versions](admin-releases.md).
Deployment allocates SemVer numbers in the durable archive; the content hash
continues to own cache selection and integrity. The dialog shows both release
numbers and can offer an update after failed API reads when the client is stale.

`admin/scripts/native-admin-bundle.mjs` inventories the final Vite output before
precompression. It includes the entry document, public boot scripts, all lazy
screens, locale catalogs, fonts, images, workers and WASM. Preview fixtures,
source maps, compressed duplicates and service-worker implementation files are
excluded. Installed updaters accept only `index.html` as an HTML entry. Nginx
serves `html-prototype-preview.html` separately under its own sandbox policy.
The build rejects other HTML documents before publishing the pointer. The
entry carries its release ID. `/.nessie-native-admin-version.json` is the small
current pointer; `/.nessie-native-admin/manifests/<id>.json` contains file paths, decoded
byte lengths and SHA-256 hashes. The pointer is written last.

`native-admin-cache-controller.js` owns preparation and cache commands for the
worker and the planned iOS document transport. `native-admin-cache-worker.js`,
imported by the existing push service worker, adapts worker clients and fetches
to that controller. It downloads into a unique staging cache and verifies every file before recording
a complete release. One IndexedDB transaction changes the accepted pointer.
Partial downloads never become active. Files come only from the current admin
origin, without credentials or redirects. API responses are never saved there.
Byte limits and hashes apply to the decoded response stream. HTTP
`Content-Length` measures the encoded representation and can exceed a valid
file's decoded length; it is not an inventory-size check. Archived icons carry
`Cache-Control: no-transform` because gzip can enlarge them. This also lets
already-installed workers repair their selected release before their next
worker-script update, without clearing state or accepting a newer release.
The previous release and releases pinned by open desktop windows remain
available. Public filenames such as `boot-theme.js` come from the window's
release, just like hashed chunks; an active-pointer change cannot mix them.

Operation IDs, worker-enforced deadlines, window pins and cache lifecycle records
share one durable transaction owner. Garbage collection marks only unreferenced
names as retiring inside that transaction, then deletes their bytes. An operation
cannot activate a retiring name. Transport uncertainty is reconciled before the
dialog allows cancellation or another attempt. Discovery results are fenced by
the current decision generation, including during worker replacement.

First adoption records the selected version before preparation completes. A
declined update therefore cannot change that selection when the app is killed
during its first download. Preparation retries; incomplete files remain outside
the runnable active pointer.

Document pins and installation selection are distinct. A window already pinned
to an older accepted release stays there when another window accepts an update;
foreground seeding does not reload it. A newly uncontrolled document cannot pin
an unaccepted deployment or seed it beside the installation's selection. Every
explicit dismissal advances the consent generation, fencing activation by an
older in-flight acceptance, including one whose renderer has been replaced.

Native startup reuses an existing registration with the matching script URL.
The native registration uses `updateViaCache: 'all'` and its public control
scripts have a one-day HTTP lifetime, so engine update checks can reuse them.
An unsupported cache protocol re-registers with `updateViaCache: 'none'` so the
engine bypasses its separate worker-script cache, including imports. Once the
replacement is ready, registration returns to `all`. Document-level reload
fetches do not invalidate WebKit's worker cache. Ordinary periodic worker checks
remain enabled. Readiness probes are read-only; only a protocol-ready private
document can establish its initial release selection.

The nginx image publishes content-addressed objects and manifests into the
explicit named volume `nessie-admin-release-archive`, outside every checkout.
Objects are deduplicated by hash; an existing immutable filename is never
overwritten. Manifests publish after their objects. Blue-green replicas share
this archive, so the prior version remains retrievable after its container is
retired. Native repair verifies the exact accepted version, including public
files and entry HTML. The dot-prefixed HTTP namespace cannot be a team slug.

The native startup loads the accepted entry and runtime files from the engine's
disk cache. It independently requests the version pointer with a one-second
timeout. Discovery never holds React, session restoration or the first paint.
The first complete-cache download runs asynchronously after the first load;
the app needs an online first load before that cache can serve a restart.
Background preparation also checks the accepted release's complete file list
on returning visits. Healthy caches reuse their bytes; an evicted or partial
cache is fully reconstructed, including screens not opened during recovery.

## The person's decision

The update dialog is shared by all native wrappers and is available on signed-in
and sign-in routes. Both this dialog and the direct desktop app update prompt
use the shared blocking overlay layer. Their scrim covers the whole window,
including the Help/assistant rail, its drawer and any open document or menu.
Keyboard focus and Back stay with the update decision until it is dismissed;
controls behind it become available again afterwards. It offers Update, Not now
and Show release notes; [release notes](release-notes.md) defines lazy English
content, translated controls and the 80% viewport cap:

Shells advertising `nativeReleaseNotes: 1` keep their accepted fallback and skip hosted update discovery and offers. The installed app owns [release prompts](release-notes.md#ios-and-android).

In shells using hosted updates, the avatar menu shows **Update Nessie** whenever a newer cached-admin release has been
discovered, including a dismissed candidate rediscovered after restart. It reopens
the same dialog without downloading or accepting the release. A failed discovery
keeps the last known candidate; a successful check finding the current release
removes the menu action. Rediscovery of the same candidate does not reset an
open decision or erase its retry error. Ordinary browser freshness remains unchanged.

- Not now persists dismissal of that candidate and keeps the accepted version
  across process restarts. A deliberate Full refresh or Cmd/Ctrl+R checks again
  and can reopen the dismissed update.
- Update downloads and verifies the selected release, commits it, then reloads
  the complete document at the same route, query and fragment. A download or
  integrity failure leaves the previous release selected and offers retry.

On reload, the installed app restores its selected account and removes any
browser sign-in handoff from the address. An explicit sign-out still applies.

Native renderer recovery and ordinary document reloads stay on the accepted
release. The old native-injected automatic freshness checks are removed; the
shared browser freshness and stale-chunk recovery do not silently update a
native app. Installed older wrappers' shared freshness guard is claimed by the
new admin before their injected checker can run.

## Native platform configuration and limits

iOS enables App-Bound Domains for the configured admin and sets
`limitsNavigationsToAppBoundDomains` on the persistent WebView. System-browser
OAuth and external links retain their existing transport. macOS uses WebKit's
existing default persistent data store; Windows and Android use their existing
engine profiles. No local origin or parallel authentication transport is added.

CacheStorage and IndexedDB survive ordinary engine/app restarts, but remain
subject to operating-system/browser storage policy. The app requests persistent
storage where available; a refused request is not a guarantee. The initial
signed macOS 27.0 engine probe retained both stores and loaded the cached document
with the fixture server stopped, but WebKit returned false from `persist()`.
Do not describe that probe as eviction-proof native filesystem ownership or as
verification of a production Nessie binary. Missing files in an accepted release
fail closed rather than being substituted from an unaccepted deployment.

An indefinitely declined web release can also outlive API compatibility. This
cache does not claim that every historical strict client schema remains
compatible with all future server changes, and never treats that as consent to
silently update.

## Returning content and verification

The wrapper publishes its configured canonical admin origin before bootstrap.
Only that native origin skips public tenant-host discovery. Normal browsers and
arbitrary tenant hosts retain discovery; API admission still decides access.
Existing bearer-bound display snapshots and selected product-read snapshots
can therefore render without the otherwise blocking hostname lookup. The
shell also resolves Starred, project-channel rows and people from separate,
scoped display projections. Full canonical records and their permissions remain
live; cached navigation cannot enable posting or channel management. The
allowlist and retirement rules remain in
[arriving with content](../navigation/content-and-drafts.md).

The focused package gate is `test:native-admin-cache` through Turbo with
`DATABASE_URL` exported. Native/browser process-restart measurements use
`admin/e2e/native-admin-cache/measure.mjs`, with an existing Chromium executable,
this worktree's normal port resolver and synthetic HTTP fixtures served by a
real server. Do not use Playwright routing: it disables the engine HTTP cache.
Browser UI journeys remain local and headless, outside CI.

The separate Developer ID signed macOS capability probe is
`desktop/test/native-cache-probe/run-macos.sh`. It has its own app identity and
never reads or clears daily Nessie's profile. Its `serve.py` fixture is loopback
only. Set `NESSIE_CACHE_PROBE_URL`, `NESSIE_CACHE_PROBE_OUTPUT` and the server's
`NESSIE_CACHE_PROBE_PORT` explicitly. Preserve results before removing the
worktree. The native platform matrix, raw before/after measurements and remaining
verification are recorded in the [implementation ledger](../plans/2026-11-05-native-admin-cache.md).

## iOS document transport

Nessie’s built-in browser must control arbitrary websites and browse reachable
local sites while preserving accepted/offline admin releases. The global
App-Bound Domains restriction is incompatible with arbitrary-site script access;
removing it alone is not delivery. Keep the existing HTTPS origin and cookies.

At source 520314cf41, the isolated iPad simulator probe without App-Bound Domains
read and wrote CacheStorage, loaded static and dynamic data-URL modules, and ran
a blob module worker from a simulated HTTPS document. Its origin and secure
context were retained. The custom-scheme cross-origin module was rejected before
its resource handler ran. These are transport observations, not production cache
or authentication acceptance. The same durable cache store and shared controller
are the basis for the native transport; do not fork update decisions or state.

The iOS candidate packages its bootstrap with the app and uses WebKit’s public
`loadSimulatedRequest` API at the original HTTPS URL. Its iOS minimum is 16.4
for native import maps. The patched React Native WebView applies that behavior
only to the marked Nessie document at its configured origin, including reloads
and same-origin app navigations; public forms and API paths remain outside it.
Cookies still use the default WebKit store and the existing shared-cookie sync.
The same verified release files, IndexedDB selection and operation controller
own first adoption, Update, Not now, repair and restart. The document adapter
also serves the existing MessageChannel protocol to older accepted releases.
Static API responses and identity data are never added to the bundle cache.

The loader resolves modules, styles, fonts, images, workers, WASM and worklets
from verified release bytes. Its content policy derives from the admin nginx
policy, adding document-scoped Blob resources and a nonce for the native
bootstrap and import map. Preparation has the cache controller’s four-minute
bound; the ordinary native blank-page watchdog starts after preparation. Errors
use the existing native loading-recovery surface. First installation still
requires an online load; cached installation selection survives native upgrades.
Production installed-app acceptance remains open in the integration plan.

Sandboxed previews retain their own content policy. A verified, self-contained
classic runtime that the preview already authorizes can run inline with a nonce;
the loader never authorizes an invalid source expression or nonce. This avoids
opaque-frame access to parent Blob URLs without exposing the native bridge.
