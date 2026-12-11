# Independent chat and continuation evidence

Use the product-specific 1,293-key inventory for `705bf74b50026fce35a165dc81502da845190906`, SHA-256 `7e8deb24056c72c9505611c9bd442233d262ce058749952a53c914c8d6b01e1c`. The 53 exact selected keys are present and unique. The earlier `bff1fa9e` ledger has its own product revision.

Attempt 03 used fixture `e6a666b4f3198fef7f3b68b9fae507e43a5db14c` on Minis. Six HTTP Personal Assistant (`01.03`) pairs matched the independent signed API and worker-native observations, terminal SQL admission and durable ToolCall, and the subject's physical start and provider frames. The other 47 selected keys had 39 incomplete results and eight open results. Attempt 03 lacked independent snapshots of the removed membership rows and the pending message itself. Its six joined pairs are component evidence.

The live collector pins the actual fixture checkout, scopes each read to the frozen organizations, selected team and rooms, and uses a separate SELECT-only role. The same selected-team relation resolves the hidden system team backing the Personal Assistant room. Later snapshots include the named space and history-channel member rows around withdrawal. Pending/drained snapshots correlate the durable pending sequence and source message, its stored request and actor, and the newly admitted successor's source message. Either transition remains incomplete when its relevant checkpoint is missing.

## Replay attempt 03

Extract `chat-53-705bf74-attempt-03-evidence.tar.gz` into a fresh directory. The archive contains only the sealed subject JSON and separately retained observer records, plus the pinned census. Keep the output in a new path.

```powershell
$observer = '.artifacts/chat-53-705bf74-attempt-03'
node scripts/agent-permissions/audit-chat-bulk-evidence.mjs `
  "$observer/raw" $observer "$observer/census-1293.json" `
  9f227f318e102686cf91513782759a4135f663a937bedc853bfa01165c888053 `
  "$observer/component-audit-reproduced.json"
```

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `c3f3ac7fc0731049a3fa366b758eed2c9d81dc326a76157516751404164c30b9` |
| Subject index, 42 payloads | `9f227f318e102686cf91513782759a4135f663a937bedc853bfa01165c888053` |
| Independent six-operation calibration | `fa1ef13747306299b4f268363bf3fdeb46f280125418f44c8d6bbea5b9b6e618` |
| Independent terminal SQL | `708ba4b894cdeb12985b7020db025bc2dd56245e0621fee2dff6e48e7a6bd39b` |
| Component crosswalk | `bb45f742805582baa175c05d0b659c1e64fb0ff1e90c8ca609dec86247c9031b` |
| Raw evidence bundle | `e9822da510be6f0204a2de00315e7ed52822841fbdeefb8906ab53af8b9b8c41` |

## Attempt 04

Fixture `f944b8c67998ec623985d26041f0022066dfa6eb` produced 15 independently joined component pairs, 30 incomplete keys and eight open keys. The joined pairs comprise six `01.03` HTTP Personal Assistant operations, six `01.04` worker operations, one `01.02` HTTP operation, one `01.07` worker operation and one `01.07` MCP operation. Neither arm crossed its frozen resource and reader scope. In the denied arms the named membership IDs were present before withdrawal and absent afterward, with the same protected space and history channel still present.

Both `16.05` pending messages and their drained successors were observed through the separate SQL role. Their full resource comparisons remained incomplete. Restart and approval reached a parent-assignment durability error, and the goal continuation reported unavailable inherited goal assignment. The strict scorer lacked prospectively frozen expected lineage and witness roles. The 15 component pairs did not change the formal ledger.

Run the same audit command against the extracted `chat-53-705bf74-attempt-04-evidence.tar.gz`, passing the following subject index digest. The archive includes the exact census and independently observed phase checkpoints.

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `11a1384b57755220cbb1cc1e27fc3ff442a5b58bcd2327eda4d1fb1d21407e57` |
| Subject index, 103 payloads | `f391cb07b28a89d13241cededd7f500c1c61a5dfac6bf795c9ef029b77992b40` |
| Independent terminal SQL | `b6df118fb837cbdb8cdeeb4e042f07bcade4bb8c15054634895f74c774edc0ea` |
| Component crosswalk | `3a5f1cd76dd83194c8ff8ded6d34785a3e07e5880fd00ac910908ce4b152ce2c` |
| Raw evidence bundle | `9e90488cf275c3e6311f1be8d818ab1ba70c8748f362de4770f7a24d20eb160c` |

## Independent start calibration for a prospective run

Preload `scripts/agent-permissions/observe-chat-physical-starts.mjs` after the inherited loopback guard. Use the same independent output directory as the signed HTTP and native resource probes. Give the independent PostgreSQL role SELECT on `public.thread_stream_events` and set `NESSIE_CHAT_OBSERVER_PHYSICAL_STARTS=1` for the collector. The calibration handshake joins the production `PgRealtimeTransport` post-publish receipt to the stored sequence, exact room and thread, and independently admitted run. A case whose frozen inventory expects zero new starts can use the same calibrated witness to prove absence in its own scoped interval.
