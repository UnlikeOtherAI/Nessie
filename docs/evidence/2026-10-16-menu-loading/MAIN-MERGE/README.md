# Current-main merge verification

Main `389fb540ea` conflicted with the Clients lifecycle changes and asynchronous
JOSE signing. Merge `c3d19ec664` preserves main's People/unlinked/row-action surface,
including its stable existing Records expansion id, together with metadata-only
stage reads, supplementary counts, loading/refusal handling and visible refresh
notices. Issuance/admission and fixtures await the canonical asynchronous token API.
A strict browser check caught a missing retained translation binding; the one-line
`f3004aaea2` correction uses the existing catalog and is included in all final proof.

The initial merged gate passed 64 API and 36 Clients tests, zero skips, 39 tasks.
The corrected product passed 40 type owners plus 36 Clients tests in a 50-task
chain (15 cached). Both API/admin owners executed. These logs and commands are
in [verification.json](verification.json). The database run used the isolated
`nessie_menu_loading_20261016`, UTC and synthetic encryption ring; no connection
value is retained. Verification durations are not product latency measurements.

CI API shard 3 then exposed an incomplete direct Fastify request double in the
existing membership database suite. Actual Fastify provides routeOptions.config;
the double now models ordinary GET/config-empty admission. No production fallback
was added and all refusal/deactivation assertions remain. The existing focused
gate now includes those three cases: source `90f9b002a5` passed 67 API tests,
zero failures/cancellations/skips, 36 tasks (35 cached), 2m43.91s. The CI failure
excerpt retains its job URL; the full raw fetched log remains in local diagnostics.

The [People browser manifest](../MENU-B/people-integration/manifest.json) records
48 accepted images, two full both-width loading cases and four provider editor
cases at `bf1db1baa4`, whose product inputs equal `f3004aaea2`. All images and
hashes were independently reviewed; strict unexpected-route/caught-React guards
passed. Preflight and failed attempts remain separate. Reports `9ad3ac0c57` and
`dedc07b3a8` retain source and rendered acceptance. The final fixture-only change
does not alter these product/harness inputs or require another rendered run.

Prior menu 250-test/182-image proof and strict recovery 14-case/50-image proof
remain scoped to their recorded sources. This follow-up does not relabel them as
latest-head reruns. Required final-head CI, merge and cleanup remain separate gates.

Final scoped ESLint, all seven translation catalogs and Markdown structure
(951 tracked documents before this new proof folder) pass.
