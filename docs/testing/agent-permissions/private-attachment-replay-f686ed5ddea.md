# Versioned private attachment reads on f686ed5ddea

The private-owner attachment read passed on the scheduler `05.01`, bearer webhook `06.01`, and HTTP event `07.01`. The exact product was `f686ed5ddea0d02221f4595f5551c07ff3d58832`. The final fixture-only overlay was `08bfbbca1c84f0b06d5f50d34011e757e9993306`. The focused phase remains **OPEN** with 1,264 missing keys, zero extras, and 44 unclassified dispositions. Each scored key uses `private-owner / read-source-attachment / read / configured-destination`.

The plan froze seven threads and the exact page, version, and attachment before dispatch. A separate SELECT-only PostgreSQL session matched the Trigger occurrences and verified the version's attachment and storage key. The signed version download and native worker page gate identified the same local human and selected team. The durable ToolCall requested the exact version. Its result and the signed download matched the same frozen SHA-256 for 45 Markdown bytes. The worker stream opened once for the allowed read and the loopback provider received the protected contents. After withdrawal neither protected storage boundary opened the attachment. The provider received no protected bytes. A separately signed member still downloaded the same version and exact bytes in each denied case. Every primary arm recorded one queue claim and one physical start.

Both event arms independently matched the original signed publisher, current publisher authorization at dispatch, and the durable publisher and occurrence. The publisher was distinct from the configured reader. The run used local synthetic accounts and a loopback model fixture.

The separate scheduled post-read arm opened the attachment once before withdrawal and sent none of its contents to the provider. The same terminal queue job was claimed twice, while only one physical start was observed. The signed version download has no equivalent provider-reuse operation.

## Reproduce the observations

Run the prepared fixture with inherited `loopback-only.cjs` and `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1` and `NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER=1`. Load `private-attachment-http-observer.mjs`, the overlay's `observe-worker-page-reader.mjs`, and the separate event publisher dispatch observer after `tsx` before `test-harness/trigger-resource-evidence.eval.ts`. Keep the loopback database and fixture storage isolated.

During the `observer-ready.json` window, run the collector from the exact overlay checkout with the independently exchanged plan digest. The capture uses `NESSIE_ATTACHMENT_OBSERVER_DB_PORT` and optionally `NESSIE_ATTACHMENT_OBSERVER_PSQL` for the local SELECT-only `admission_observer` connection. The fixture owner acknowledges after capture.

```sh
node /path/to/capture-private-attachment-admissions.mjs RAW_DIR/plan.json RAW_PLAN_SHA FIXTURE_OVERLAY NEW_CAPTURE_STEM
node scripts/agent-permissions/normalize-private-attachment-score.mjs RAW_DIR MANIFEST_SHA NEW_OUTPUT_DIR
node /path/to/score-44a3f4355a.mjs INVENTORY INVENTORY_SHA NEW_OUTPUT_DIR/plan.json PLAN_SHA NEW_OUTPUT_DIR/index.json CAPTURE_INDEX_SHA
```

The raw manifest maps basenames to SHA-256. Include the raw fixture index, the three NDJSON logs, and `attachment-admission.json`, `attachment-admission.sql` and `attachment-admission.scope.json`. Keep normalized outputs separate.

## Preserved evidence

The Minis archive `.artifacts/private-attachment-joint` preserves all three attempts, separate read-only captures, and the full scorer output. Run 1 at `d1ea6fd7ec` admitted the occurrences but returned HTTP 500 because its fixture omitted the file service. Run 2 at `747215d6f7` completed the six primary reads while the retained arm failed a fixture assertion that counted a terminal re-claim as another execution. The final overlay corrected that assertion and retained the one-start requirement. The final runner reported eight passing tests. The earlier attempts remain outside the score.

| Evidence | SHA-256 |
| --- | --- |
| Frozen product inventory | `7de4c35b03ae40e1db0dc5d6f2264f78109d310c7becec7fab73250fe3b90cb2` |
| Raw fixture plan | `64cd26f7800578ba5b4234af0ef66171f09673b925076fd527d815f765a4fc46` |
| Raw fixture index | `bbeaebf9c2006ba72f6f48f02b1005e6833605e104c88b7abc9a8ede65b0bd52` |
| Signed HTTP observer | `0ae1dbc6bdf78e029888d26ebbb9e7e523d4debf98854c2971b01ef2a478ca22` |
| Native page gate observer | `4b9b72eeb7b28cb4bc484c49fb565f534699b1814a8ba0bf92954e74b31aa056` |
| Fresh publisher observer | `023b5ac4cf6112471e9df5fc422042a4067f65f5f1e17ca17effa646f8e13f44` |
| Independent admission and source snapshot | `2ecb0751550c6a2a76ef15307fff2f8e961d8dcd1cee2fa8a5a8362949a4ec10` |
| Raw manifest | `7c7b0036ed5525912fb8b7b23ace52b11e6676aac10a2671995e20c01354fcc8` |
| Per-arm crosswalk | `25ff16b6a4c44e4ccb4829e450733f680d7fd1c9f84cde5ef10328032c75d9cd` |
| Normalized plan | `f2611e5ee828bf4301cb429ae7d0488c2cb21a411f52adc16082931f137d1d2f` |
| Normalized capture index | `5669a823fb3b2f27c7a7026988c6eec156b6a2fba556b770b32c51750025f9b7` |
| Full scorer report | `9ad1852cfb865123ad692deb6596e2be56f561ee00b29c10b55cb7981aaf4d02` |
