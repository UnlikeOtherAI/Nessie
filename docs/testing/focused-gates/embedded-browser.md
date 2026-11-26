# Embedded Browser verification

The original-proof grant adapter and strict native/embedded gateway validation use
DATABASE_URL=… pnpm exec turbo run test:kelpie --filter=@nessie/api --concurrency=1.
The API gate includes kelpie-host-session.test.ts, kelpie-ticket.test.ts and the
UOA directory projection check for local browser profile references; native
and rendered acceptance remain scoped to the adapters actually changed, as tracked
in [the integration plan](../../plans/2026-11-08-embedded-kelpie.md).

The Apple authority boundary runs through scripts/test-kelpie-apple.sh with the
absolute independently built SDK package and a new absolute output directory.
It checks UOA subject verification, forged replacement refusal, retirement during
a request, document nonce rejection and reuse of the same runtime after hiding
without network credentials. Production
window and account flows still require the native application check above.

When running macOS Cargo tests with `--features direct-updater`, set
`DYLD_FRAMEWORK_PATH` to the absolute `.artifacts/kelpie-macos/<arch>/<Kelpie revision>`
directory produced by the build. Cargo launches the test executable outside the
signed app bundle, so it needs the location of the pinned Chromium framework.

For the Windows browser host, configure native/kelpie/windows with the same pinned
CEF inputs and -DNESSIE_KELPIE_TESTS=ON, build nessie_kelpie_account_test, and run
ctest --test-dir <build> -R nessie_kelpie_ --output-on-failure. The local-session
target checks grant-free profile selection, refusal of remote requests and
wrong-owner grants, and retained profile references after deauthorization. The
connect target reuses the SDK's real connection test, including foreground
cancellation, hidden-command refusal and preservation of the person's Pause
choice. The account target checks
the real SDK host-session protocol, retirement fence and native transport scope.

In the signed Windows app, choose **Your settings → Connected accounts →
Browsers → Open browser on this device**. Check that the browser shows the
current UnlikeOtherAI account, navigate to a page, then close and reopen the
window. The browser belongs to the Nessie taskbar group. Check the installed
browser executable's icon, product name and product version against the main
app. While the window is open and again after closing it, check the browser
processes with `Get-NetTCPConnection -State Listen`. They should own no TCP
listeners. Agent commands arrive over the desktop's outbound connection.

Build/release scope regressions run with node --test scripts/native-build-inputs.test.mjs
scripts/ci-scope.test.mjs scripts/release-components.test.mjs (48 passed on Maxis at
c90f0fc0). Mobile TypeScript passed at 5b81b48c and the Expo adapter compiled at
e9cfc58a; these do not claim installed Android behavior.

The local-only embedded doorway journey is
node admin/e2e/kelpie/embedded-run.mjs. Use unused NAV_E2E_ADMIN_PORT and
NAV_E2E_API_PORT values and KELPIE_EVIDENCE_DIR outside the checkout. It mounts
the real NativeKelpieBridge and reused Open browser action with a synthetic API
and native message peer. It exercises home/picker opening, renewal before Open
acknowledgement, capability publication after first paint, grant/native refusal,
account replacement during a pending grant or a late native acknowledgement, and
native sign-in/sign-out including
failed upstream confirmation and reopening with a fresh grant, at 1280/390. It never authorizes a production native provider and
does not replace installed native verification. Keep this browser suite out of CI.

### iOS native cache transport capability probe

`mobile/test/native-admin-cache-probe` is an isolated simulator app with no
App-Bound Domains key. Compile only that probe against the installed simulator
SDK, install it on an existing compatible simulator, then inspect its own
`Documents/cache-probe.json`. It checks the document origin, ESM imports, lazy
chunks, static fetches and worker loading from a native URL scheme. Record the
exact source revision and each observed result. It does not claim production
cache, account, or browser-handoff acceptance and never runs in CI.

### iOS accepted-release document transport

Run `pnpm --filter @nessie/mobile test:e2e:native-admin-document` locally on
Maxis with `NATIVE_ADMIN_CACHE_EVIDENCE` set outside the checkout. It exercises
real Chromium module loading, CSS, workers, WASM and worklets while offline,
then uses the shared IndexedDB/CacheStorage controller across process restarts
for first adoption, refusal, an unvisited screen, corruption, exact-release
repair and explicit acceptance. The command also covers the older accepted
client MessageChannel interface and HttpOnly cookie requests. It stays outside
CI. The isolated iOS probe consumes the generated `document-probe.js`; its
results are additional WebKit transport evidence, not an installed Nessie
authentication or assistant-handoff check.

The runtime `test:kelpie` gate includes the real-PostgreSQL presentation
boundary: immutable document binding, replay deadline, requester/team/thread
isolation, canonical gateway readiness, revocation, tool denial, cancellation,
expiry and terminal failure. The embedded browser journey also checks the
connection-reference event without treating a fixture as UOA authorization.

The authenticated API `test:kelpie` gate also exercises presentation list and
acknowledgement through the real Fastify routes, including a changed client or
selected team. The local headless doorway journey mounts the production
presentation subscriber with a synthetic native peer and real shared socket
parser; it covers delayed grant readiness, authorization failure, document
isolation and duplicate announcements at 1280/390.

For desktop discovery, run the runtime, API and worker `test:kelpie` gates with
a migrated PostgreSQL database. The worker gate uses the person's captured UOA
proof to list a named standby computer and request that its browser window open.
The gateway tests check the native installation ticket and reject a standalone
browser advertising the embedded window capability.

On an installed desktop, sign in, leave the browser window closed and ask the
Personal Assistant to use the browser on this computer. Open the Window menu,
bring the same window forward and visit a page. On Mac, check that the page
title and Kelpie appear in Nessie's Window menu and the Dock shows one Nessie
app. On Windows, check the app icon and taskbar grouping. Open Kelpie's Account
control and check that it shows the same UnlikeOtherAI account as Nessie. Switch
accounts in Nessie and reopen the browser to verify the new identity and tabs.
From another signed-in client,
ask the assistant to open a page on that computer by name. Check which computer
shows the page, then quit Nessie there and repeat the request. Verify that the
assistant reports the named computer as unavailable. Check the hosted browser
separately for a request that allows it.
