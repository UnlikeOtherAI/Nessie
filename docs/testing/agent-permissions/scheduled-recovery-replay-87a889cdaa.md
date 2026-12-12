# Scheduled and recovery page reads on 87a889cdaa

Four local private-owner page-read keys passed on product `87a889cdaad8b63c84581e80f3c5d493c47640d0`. The only test overlay was the unchanged BigInt-capable archive helper from `b3deabe18961b2d29d2f0bc700a10ad4b5d8407e`. The scorer was `44a3f4355a274c8cc8130218e89676043d9d5381`. This focused report leaves the phase **OPEN** with 1,234 missing keys, zero extra keys and 41 unclassified dispositions. The [earlier three-key report](event-publisher-replay-87a889cdaa.md) remains separate.

| Entry | Before and after the scheduled occurrence or recovery |
| --- | --- |
| `05.02` scheduler interval | Each frozen occurrence admitted one worker run and moved the schedule forward 30 minutes. |
| `05.03` one-off scheduler | Each frozen occurrence admitted one worker run and left no next run. |
| `05.04` delivery retry | Before retry, the unique delivery was failed and there was no run in its frozen thread. After concurrent retry attempts, the same delivery was delivered and admitted exactly one run. |
| `05.06` pending recovery | Before recovery, the frozen thread had the synthetic running blocker and one pending occurrence. After recovery, the blocker was completed and the same occurrence admitted one run. |

The plan froze eight threads, the target page version, and membership expectations before execution. An independent SELECT-only PostgreSQL observer collected eight admission snapshots and four before-recovery snapshots, using the frozen thread at each checkpoint. It matched the actual start frames and verified the Trigger, delivery, effective reader and membership decision for each arm. A separate Fastify observer recorded the original signed local member and selected team. Native REST returned the permitted page or HTTP 403 after withdrawal. The actual worker ToolCall and loopback result returned or withheld the same synthetic page content, with one physical start per arm.

These scores cover `read-source-page / read / configured-destination` under the private owner in each listed transport. The fixture's committed-retry and unadmitted-timer controls remain outside this score. Workflow `07.02` remains open for a separate workflow-principal comparison.

## Preserved evidence

The Minis collector archive `.artifacts/scheduled-independent-observer` preserves the exact raw fixture files, the separate actor observer, independently submitted SQL and responses, both collection preload and normalization code, and the full scorer report.

| Evidence | SHA-256 |
| --- | --- |
| Frozen product inventory | `6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4` |
| Raw fixture plan | `378c47b04352417dbb90f764b70d81c9fdabe33d21f830290e281f8031fef793` |
| Raw fixture index | `42b4597ea84f2b5e75f08a17faa873b4a8276ce060d0462e63bc318937888685` |
| Signed REST page actor | `83c1d079a7fd9fedf952780cd7b07583d7e668a3b63ede680e2226af3ee3ef86` |
| Independent snapshot and SQL index | `430fd1edfac5b544ba28a0f2f546c5bf2f7b5f51495bb4f8f607276651ed1f04` |
| Crosswalk | `d449ed0b8fd850624cd77b0ac32e252cadcb10467cdbac6b21e0ca30d819c5da` |
| Normalized plan | `3a76a9301c2ea62b4d6678b1e697b0315cedbc6555ecd87e3b2bae84884e5775` |
| Normalized capture index | `660ce4a09eca16bfe8b459181d0dd1f7d517c671b599ac5ee66dda68579c327f` |
| Focused scorer report | `e4076e1ea1f6a13eb16b7c7e4c6254cf6b87acd00460495d5a256f4ad0bda2d2` |
