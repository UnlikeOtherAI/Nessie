# Concurrent permission page checks

Minis exercised a native Fastify loopback listener and a temporary PostgreSQL database with fixture `c959c79a368772dae29da3d53c79082ff5005160` and runner `73287a66dad6741f1261699d6ce29467c18b9a4b`. The same 50 unique human/team/page/version cases ran at widths 1 and 50 with distinct attempt IDs. Both widths produced 20 allows and 30 denials. An independent Fastify observer matched the actual signed actor, selected team, API request, returned version and response digest.

| Measurement | Width 1 | Width 50 |
| --- | ---: | ---: |
| Client peak | 1 | 50 |
| Loopback arrivals awaiting response | 1 | 48 |
| Actual page-handler peak | 1 | 39 |
| Driver time | 7.183 s | 3.797 s |
| Median arrival-to-handler time | 39 ms | 908 ms |
| Median handler time | 98 ms | 1,720 ms |
| Median handler-to-response time | 0.23 ms | 0.18 ms |

The width-50 batch completed about 1.89 times as fast. Per-request time increased before and within the handler. The ordinary GET awaits the policy decision, page fetch, live viewer resolution, space access and disclosure projection. The recorded spans cover these stages together. [Page read handler](../../api/src/routes/knowledge-page-reads.ts#L150) and [viewer construction](../../api/src/routes/knowledge-base-access.ts).

This is component evidence for signed page reads. The observed process did not resolve the formal scorer. No formal case count changes. The fixture scope covers local sessions and the resource API. Attempt 1 stopped before requests because the observer wrapper generated an invalid escaped newline. Its log remains under `permission-page-batch-1.log`, SHA-256 `fc0e431d720b5f65954913618aae1bff4ea9297528c210b570ff8276a9e99b7a`. Attempt 2 ran with the corrected wrapper.

## Replay the evidence check

The checker reads the archived files and independently retained plan. It opens no database or network connection.

```powershell
$subject = '../minis-private-resource-eval/.artifacts/evidence-permission-page-batch-2'
$observer = '.artifacts/resource-width-observer-2'
node scripts/agent-permissions/verify-resource-width.mjs `
  $subject "$observer/server-width-observer.ndjson" `
  129d9f0f93c45926c34f400adc60ae352a249c7e5795438e3fc05ef9850c3bf2 `
  441348ac36169b6499302d0b689f02a54cf2910e759eb1e28a3c84e0c10e4c78 `
  c959c79a368772dae29da3d53c79082ff5005160 "$observer/replay-check.json"
```

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `4ac74b73307ce3c8f56c067e53a24086cabba3f1674a1843ec16a8296f281a51` |
| Fixture summary | `59c84087c0bd780f5142fa6475abd426f7a6be77a82c2c39f3016c9ff82a71a0` |
| Independent component receipt | `5e9f1a744c3f6ae0ae39bb9851de0de4a3ac711c5a3212d61609a74a58d642b4` |
