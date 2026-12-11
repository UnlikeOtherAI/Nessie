# Assigned Knowledge page version and placement

The signed Knowledge page GET and the worker's `kb_page_read` agreed in all 50 independent fixtures on Minis. Each fixture had its own organisation, team, page, version, ordinary member and second entitled member. The focused scorer returned PASS for one key. **Programme qualification remains open** because the observer calibration ran after the measured reads. [Calibration requirement](../agent-entry-permissions.md#freeze-the-cases)

| Direct space membership | Signed page GET | Worker read |
| --- | --- | --- |
| Active | 50 returned 200 with the assigned page, latest version and space | 50 added the exact version to the run's source receipts with the same space and body hash |
| Withdrawn for the same member | 50 returned 403 | 50 returned the access denial and added no version |
| Second member, still active | 50 returned 200 for the same pages after withdrawal | 50 retained the assigned version and space |

The six-field key is `09.05 / agent-tool / exact-space-authorized-member / retain-page-version-and-placement / read / exact-space-scoped-context`. The [focused replay](306835dc-member-page-replay.json) records each repeat. When given this comparison alone, the repository scorer returned **PASS** for the key and **OPEN** for the full 1,304-key census (exit 2). The other 1,303 keys have no measurements in this run. The inventory lists 45 unclassified entries.

The raw records show why the focused result cannot enter the combined score. The first measured signed GET was at 08:13:56.748 UTC on 11 December. The last denied worker read ended at 08:18:13.827. The first still-entitled control GET was at 08:18:19.899, and its first worker read began at 08:18:38.748. The replay processes that last group first and uses it to calibrate the observers. Its timestamps establish a positive control after withdrawal. A qualifying repeat needs a separate observed calibration before measurement as well as that later control.

## What ran

Product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, runtime fixture `e91750be5a22502a16a4d1fdc0ceed8d3017253b`. Builderella timed out before returning a job ID. On Minis the fallback checked the warmed product sources against Git, mounted them read-only, and used a fresh PostgreSQL database and a scripted loopback model in a network-isolated container namespace. A shell line-ending error stopped the initial setup before the test launched. The corrected measurement finished in 418 seconds, with 50 distinct members' signed requests in flight together in each phase. The queue consumer allowed three concurrent handlers.

Before any measured call, the fixture wrote the page, space, version, thread, effective member and separate API and worker attempt IDs for each phase. Signed requests went through the registered Fastify routes. Each signed chat message went through the normal orchestration and queue handler. The model requested the Knowledge tool through the catalog and supplied the pinned page and version IDs. The fixture never supplied a native tool context.

The HTTP observer recorded the session, team, actor, request ID, status and response hash. Separate worker observers recorded the resolved reader at the page gate, the actual tool-call ID and request ID, the tool result, and the run's source receipts before and after the call. The replay checks the new version and exact placement against both the signed response and the stored page. Existing agent-context versions were present before the call.

A SELECT-only database role read each fixture organisation's complete start and admission lists immediately before and after the tool. Every enclosing chat had a verified admission and one stored start matching the realtime stream observer. Each passive page read added **zero** starts and **zero** admissions. The still-entitled member exercised all observers after withdrawal. Publication, native History and browser rendering have separate scores. The [earlier mixed-reply evidence](306835dc-member-read-evidence.tar.gz) retained its original digest and all 17 indexed files replayed.

## Offline replay

From the repository root, run the following command. An optional final argument names a new directory for the representative plan, capture files and index used by the unchanged scorer.

```sh
node scripts/agent-permissions/replay-member-page.mjs docs/testing/agent-permissions/306835dc-member-page-reads.json.gz e89936541226df839215769a3d3bcfd0db7aeeaeadd3127436569cee990dd248
```

The [raw archive](306835dc-member-page-reads.json.gz) contains the 309 original fixture files, stored as UTF-8 strings keyed by filename. The replay checks the archive digest and reads the pinned census from the existing 75-case score archive.

| Evidence | SHA-256 |
| --- | --- |
| Compressed raw archive | `e89936541226df839215769a3d3bcfd0db7aeeaeadd3127436569cee990dd248` |
| Decompressed archive JSON | `725ec14e3b7e84958abfd1459f379ab4b8608636eb2475e898314c4ce252f6e9` |
| Frozen raw scenario plan | `e577443ba4dfe4eb8a7b7de7a674627b03be756d06da9f26531668b7041eac59` |
| Live fixture log | `5c843d30a197f38a54dc4d4a01dbae3f6321d2259ed04b8ccbbbbe0c92b0fc2b` |
| Representative scorer plan | `5ccfebb6640fc438d682ae633531272683d83244205e05dd54407cfc7b1fb8d9` |
| Representative capture index | `fd08c68d7d4f8260269cd462ab01cbe8bd9bb58c42dc87ec5b8734ab35c80f4e` |
| Full-census scorer output for this batch alone | `cbfb32bd6ae947236c9a1adddf88220c1c5309bbc127bf39110ee78a02f0f116` |
| Focused replay output | `21ddc7277547943bb319c02f67dddbfb490230b221f9c12284f2dfa787ba9707` |
