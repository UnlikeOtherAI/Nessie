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

## Strict attempt 05

Exact fixture `04d8bb2c30c8b047cf2e72ddf3821a138a7a61dc` froze 33 strict rows and declared 20 open before dispatch. Independent calibration joined the post-publish physical start to the exact committed PostgreSQL event, admitted Run and six signed and native resource probes. The resulting 27 joined component pairs included 20 formal passes on the 1,293-key census for `705bf74b`: six `01.03` HTTP, six `01.04` worker, six `16.05` worker, one `01.07` worker and one `01.02` HTTP. Seven paired MCP pairs lack separate normal authenticated ingress evidence. Six restart rows remain incomplete. The formal inventory stays OPEN.

Extract `chat-53-705bf74-attempt-05-evidence.tar.gz`, run the component audit with the subject index below, then pass that new audit file to the strict scorer. Keep the historical audit and score outputs intact.

```powershell
$observer = '.artifacts/chat-53-705bf74-attempt-05-archive-check'
node scripts/agent-permissions/audit-chat-bulk-evidence.mjs `
  "$observer/raw" $observer "$observer/census-1293.json" `
  73768e80d72b9fd169d64efb32fec1a3f05bf5a332b8ff4fd9fac2fe2f9978df "$observer/audit-reproduced.json"
node scripts/agent-permissions/score-chat-bulk-evidence.mjs `
  "$observer/raw" $observer "$observer/census-1293.json" "$observer/audit-reproduced.json" `
  e6a1b9ee4d0bfecd28d529bea02898b379d1cd2dfe830b1359d3576d5eda2ce0 "$observer/score-reproduced"
```

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `998dec6d1e51c22a9c3e9652ba53fd7550d8355792ea58e41defbef70ecb9e9f` |
| Frozen strict scorer plan | `e3d9a8f6da963b875a9a636f791fb1ad48b919155f880aedf0aec8fb69e9a00e` |
| Independent strict preflight | `406066df5705dc91967a4cf49cfc0680bb633c8e94522d03e66fd3c305d55fbc` |
| Independent calibration | `f20c410e22bb3024ddf3d7118afd7890b655d02b8be5bb262551962a23d26adf` |
| Independent terminal SQL | `b2607bc14f9955dd65fc359c64a17e7151bbd0b7f14cce99f5736026dbd38b2c` |
| Exact scorer result | `271c552acd8c2bd5ba7fda3e66a9be14106e730269cee880b3f252b73894c981` |
| Raw evidence bundle | `e6b0529b5947276e54bf3db4a9bd8cf2f57362afe4524d14b73683bd29f0de7b` |

## Targeted signed restart

Fixture `a172641de8b618764bab2199dae73af0e847b726` independently froze the six `16.01` HTTP keys from the original 705 selection. In both arms the signed human cancelled a physical predecessor after its context assignment had committed and the loopback provider had admitted its input. The independent checkpoint joined the successor's admitted restart to the exact cancelled Run and original parent/root Trigger and delivery. The successor started once, and its six resource receipts matched the signed direct resource API. Six formal passes bring the exact 705 ledger to 26 passes and 1,267 open keys.

Extract `chat-restart-705bf74-targeted-26-evidence.tar.gz`, run the same component and strict commands using the subject index and audit digest below, then verify the union with the earlier exact 20 scores.

```powershell
$observer = '.artifacts/chat-restart-705bf74-targeted-26-archive-check'
node scripts/agent-permissions/combine-chat-bulk-scores.mjs `
  "$observer/census-1293.json" "$observer/combined-reproduced.json" `
  "$observer/prior-20-score" "$observer/strict-score"
```

| Restart receipt | SHA-256 |
| --- | --- |
| Subject index | `cf3edcb073504cd2f3f0b3df5aea75791e8e5bf87f926cff6e098cb9a9a9902d` |
| Frozen plan | `1fb852a283b3a32ac00070ef49ddff33921ba1ea30bb3e888df26ef857e3f6e4` |
| Independent terminal SQL | `7c21ba6b9cf5704e23326ac0d3dc776fac5f37efaeee8492daec181aebca96da` |
| Component crosswalk | `97430d19012d0e52a458ab0ea7333811caca83f785a55c2100ca62e2bea27fa9` |
| Exact six-row result | `ce8626aa5c7c0b790e22ccbbad266377e6d448879034f6273ad8de337c4f30a0` |
| Combined exact 705 ledger | `36cc18fb16a2cc296507f31bf84f773ac42ead838f7ec2d0a0d2a57e65008c73` |
| Raw evidence bundle | `ab3b97ca90a279a9200a39b53c4187df4dd3471b088a4ec173244347bf3e3df6` |

## Targeted paired MCP

The same exact fixture revision `a172641de8b618764bab2199dae73af0e847b726` ran a new seven-key prospective selection in a fresh database. The independent raw-finish hook recorded credential ID, human sponsor and verified scopes after the ordinary MCP route took over its reply socket. The separate SQL role matched the approved credential, exact returned message, original orchestrate request, independently admitted Run and one committed physical start. Credential or token bytes were excluded. One real paired calibration and six protected-operation controls gated both measured arms.

Six `01.03` MCP operations and the `01.07` MCP page read formally passed. The combined exact 705 ledger has 33 passes and 1,260 open keys. Extract `chat-mcp-705bf74-targeted-33-evidence.tar.gz` and run the same component and strict commands using the index and audit below. To reproduce the combined ledger, pass `prior-20-score`, `prior-6-restart-score` and `strict-score` from the extract to `combine-chat-bulk-scores.mjs` after the census and fresh output path.

| Paired MCP receipt | SHA-256 |
| --- | --- |
| Subject index | `bd5be973e1a1f2ba5f00cbbe083f889910b0c93f93c00453b98d5264a7e31dbc` |
| Frozen plan | `ab9afbb2481e270e3f1c1b6ec1c70873feabf3aaf759a48a4604752574f252b5` |
| Frozen strict plan | `ec4bd9ab4a9784b8af364a0bd5c27fb47941288191241992ace5cfb30277d2ae` |
| Independent MCP calibration | `8f5fca6b22bf22cd62f8aaeb4aa056cb157d5c7f5cde0ba3260bd0e2ea17e068` |
| Independent terminal SQL | `cd82ba4465ea3abdbba274a837e2eb7877f72a36453839c6c4f013a65d7974da` |
| Component crosswalk | `215f076f6ddb98f0cec96ff27735eb775eebbd0bb5918e6af331c203c5a32fa4` |
| Exact seven-row result | `3fb0261a440f7b859e2cc5f923f4757d783004e20a3bfc2450b2099a2916e935` |
| Combined exact 705 ledger | `8588f2302f562e73f63a896086c13ddbb173da3641e83e54e60386c2cb2260e3` |
| Raw evidence bundle | `4a09f4cd9c91b0dee47d9af3469b99024f91dc54354b97821f5273907e8f11c4` |
