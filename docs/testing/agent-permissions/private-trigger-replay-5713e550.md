# Private Trigger page-read replay on 5713e550f4

The scheduler and bearer webhook passed the local private-owner page-read comparison. The HTTP event row remains open because the admission evidence lacks the immediate publisher. The phase scorer returned **OPEN** with 1,203 missing keys, zero extra keys, and 39 unclassified dispositions.

| Entry | Result | Observations |
| --- | --- | --- |
| 05.01 Scheduler | PASS | The signed local REST read and actual worker tool returned the permitted page. Both withheld it after membership withdrawal. Each worker arm had one physical start and one verified admission. |
| 06.01 Bearer webhook | PASS | The same page comparison matched on the webhook entry. Each worker arm had one physical start and one verified admission. |
| 07.01 HTTP event | OPEN | The page decisions, tool and provider effects, starts, and verified admission rows matched. The delivery contains the event type. The available evidence lacks an authenticated publisher ID and a producer request ID linking that publisher to the occurrence. The fixture publishes as a distinct local administrator. The saved Trigger owner cannot fill that gap. |

The fixture freezes a thread for each arm. The REST page GET authorizes the selected team and page. Its thread reference is a fixture correlation. The worker independently supplies the actual thread through its start frame and run.

In a separate scheduler arm, the page read succeeded before membership withdrawal. The provider received none of the result and the worker failed closed. The REST comparison covers the earlier read. It has no corresponding provider-reuse operation. Recipient read-model probes found the scoped reply for an eligible viewer and withheld it from same-team outsiders, sibling-team viewers and the revoked viewer. The authenticated recipient thread route, commit-time races and autonomous agent comparator remain open. The replay used signed local accounts and a scripted loopback provider.

## Evidence and reproduction

The product revision is `5713e550f49761bb7689d9b87027139c202c4c80`. The evaluation-only scorer is `44a3f4355a274c8cc8130218e89676043d9d5381`. The earlier `10e413f577` comparison remains separate.

The fixture emitted the raw plan before dispatch. The independent admission reader used a repeatable-read, read-only PostgreSQL transaction on the disposable Minis database, selecting the seven frozen thread IDs and channel without using worker start IDs. The saved SQL and snapshot join to actual worker start frames, persisted ToolCall rows, loopback inputs and recipient read-model results. The Fastify observer verifies the page request IDs, actual callers, teams, targets and HTTP statuses separately.

| Evidence | SHA-256 |
| --- | --- |
| Frozen source inventory | `5439a6836ca3385df9e1cca341f1b2a879b77d345bef8facd5d72013769c46ab` |
| Raw replay plan | `3763588cb75a4dd378faf3f73b0a33611ac70edd54e6b4f7f4aca32927d538d5` |
| Raw fixture index | `45111fd52a11b3fcab9193d2346ccddd01ecf63178c685ec0d2a586cee3311c3` |
| Fastify actor observer | `86fd3fa39728b47307a9caad68a1505df9afa39cf389b78f85d1b1133b557b74` |
| Independent admission snapshot | `bf15d36fea201f9de791553c7594c7050ef479f705ed7b294aebaa7182b8f3b0` |
| Normalized scorer plan | `b61bebf5df4108b284bae80b9b73552c99284263c2767f14244810152ec8fda8` |
| Normalized capture index | `c2761e327937429c0c508a3e4fc957cc0ca8dc78e3f1b082dff821426f925b42` |
| Per-attempt crosswalk | `5f5d83d594f44f0bd150f06dd85c57bb262ff5ae9fa74afb3ef900ba2f870abc` |
| Full scorer report | `b51275add615ab1bffeeae32f54e47cae061a70294131dfb5f9d7f420e011a0b` |

With the sealed raw corpus and independent admission snapshot, run:

```sh
node docs/testing/agent-permissions/reconcile-private-trigger-replay.mjs RAW_DIR RAW_INDEX_SHA ACTOR_SHA SNAPSHOT SNAPSHOT_SHA NEW_OUTPUT_DIR
node /path/to/score-44a3f4355a.mjs INVENTORY INVENTORY_SHA NEW_OUTPUT_DIR/plan.json PLAN_SHA NEW_OUTPUT_DIR/index.json CAPTURE_INDEX_SHA
```

The per-attempt crosswalk retains the separately observed revocation and recipient probes with their raw file hashes. The raw logs, saved query, crosswalk and full scorer result are in the Minis evidence archive.
