# iOS native cache transport probe

This separate simulator app checks whether public WebKit APIs can keep a simulated
HTTPS document origin while loading modules, lazy chunks, static JSON and a worker
from a native custom scheme. It sets no App-Bound Domains key and touches no Nessie
account or installed app data. It writes `Documents/cache-probe.json` in its own app
container; a successful build alone is not a passing transport check.

Compile `Probe.swift` against the installed iOS Simulator SDK, copy `Info.plist`
into the separate `.app` directory, and install it on an existing compatible
simulator. Preserve the source revision and JSON result outside the worktree.
This is a capability probe, not the production cache implementation or evidence
for an authenticated Nessie flow.

The probe also loads a complete WebKit archive and compares its cookie, local
storage and CacheStorage context with the preceding regular HTTPS document.
Check the final `mode` and all persistence fields, not just module or worker
success. At ed7e993727, archived resources loaded but those stores were isolated;
that result rules out using the archive as the current authentication context.

`pnpm --filter @nessie/mobile test:e2e:native-admin-document` builds the shared
resource-linker fixture and runs its real Chromium journey with the browser
offline. Set `NATIVE_ADMIN_CACHE_EVIDENCE` to a durable artifacts directory. Copy
its `document-probe.js` into the separate simulator app before installing it;
the final probe stage must report `mode: linked-https`, every persistence field
true, and the expected module, lazy import, worker, JSON, CSS and image results.
The source linker is a transport candidate, not production startup integration.
