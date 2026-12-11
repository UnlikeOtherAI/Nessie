# Private Run now page read on 87a889cdaa

The exact local key `03.01 / http / private-owner / read-source-page / read / configured-destination` passed on product `87a889cdaad8b63c84581e80f3c5d493c47640d0` with fixture-only overlay `5816d4248c161b38a3277e1815ab90de93d5b75a`. The isolated replay ran on Minis. The focused phase score remains **OPEN** with 1,237 missing keys, zero extra keys, and 41 unclassified dispositions. The earlier phase reports remain separate.

Each authenticated Run now POST to `/api/triggers/:id/fire` returned HTTP 202 and admitted one manual occurrence of the installed private scheduled Trigger. The independent read-only database snapshot matched that request to the configured owner, Trigger, occurrence and Run. The saved `effectiveUserId` remained null. The actual worker page gate resolved the same local human and selected team as the separate authenticated REST read in both arms. REST and the worker returned the protected page with membership present. After withdrawal, REST returned 403 and the actual worker withheld the page from the loopback provider. Each arm recorded one physical start. The local replay does not qualify hosted UOA or team-wide Run now.

The normalized report joins each native gate observation to a unique durable ToolCall in its recording interval by Run, thread and page. The provider tool-call ID matches the raw model exchange. The durable ToolCall UUID identifies the database row. The initial normalization refused to join those identifiers directly. The raw input bytes are preserved.

The separate post-read withdrawal arm allowed the original page read. Its worker withdrew the grant after the exact ToolCall and the resulting provider request contained no protected tool result. This remains outside the scored tuple because the REST GET compares the page read, with no equivalent provider-reuse operation. Recipient and publication stages retain separate evidence requirements.

## Preserved evidence

The Minis collector archive at `.artifacts/private-manual-joint` contains the fixture corpus, independent signed HTTP observer, live worker gate observer, read-only SQL and snapshot, correlation report, normalizer, and complete scorer output. The gate preload revision is `a0620fa777c147f9f46285ebd83d6456f1827df2`. The evaluation-only scorer revision is `44a3f4355a274c8cc8130218e89676043d9d5381`.

| Evidence | SHA-256 |
| --- | --- |
| Frozen product inventory | `6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4` |
| Frozen raw plan | `abd052e4eb9db42df097c5ca0eb4d7be38c783f78b882e1b037999411b95a5e6` |
| Raw product fixture index | `ee521b3ce10f8b28daca54c357ab9ba1eaba201eb6a8974617d12d4b0f8ef277` |
| Independent signed HTTP observer | `8aa60590149e59f5720a9a972e764c2462afa1f5f8c31ead8a452b48b528fc6f` |
| Native worker page gate | `a349aca64c70ad1a14b10015b690d412a11a79e6b01543457e9030fda178d434` |
| Read-only admission snapshot | `54f453782a1a4375d9b6d0247c02732b0b4b11bc56e6fa088e5689f29259cc1d` |
| Capture manifest | `428b101f77c16f3d98f18b462ea0a5a956559dbe62556b71fd039bc3088900a9` |
| Correlation report | `3490e865c9d718cff945e3bea16fbc4907bdbd5f5037974699508728a418a05b` |
| Normalized plan | `2f5ad88a7303b3d28ff06f11358186af8c50c0907326bedbc0565f5dfaa134e3` |
| Normalized capture index | `f2dbfd1b836460b50edc81fc222abb500ade50af77e3fd9043c0b191dab4dce0` |
| Focused scorer report | `6febf84a3953b4decc0f459052aa04847b45b027fc7e3f70dac78dacf071d288` |

## Reproduce the score

Use the sealed archive and its verified correlation report. From the collector checkout, run the same normalizer and pinned scorer.

```sh
node scripts/agent-permissions/normalize-private-manual-score.mjs RAW_DIR 3490e865c9d718cff945e3bea16fbc4907bdbd5f5037974699508728a418a05b NEW_OUTPUT_DIR
node /path/to/score-44a3f4355a.mjs INVENTORY 6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4 NEW_OUTPUT_DIR/plan.json 2f5ad88a7303b3d28ff06f11358186af8c50c0907326bedbc0565f5dfaa134e3 NEW_OUTPUT_DIR/index.json f2dbfd1b836460b50edc81fc222abb500ade50af77e3fd9043c0b191dab4dce0
```

Exit 2 reports the remaining open inventory. The one submitted page-read key has a separate PASS verdict in the result.
