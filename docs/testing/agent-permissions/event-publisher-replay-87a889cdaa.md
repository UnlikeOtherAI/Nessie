# Private Trigger replay on 87a889cdaa

The original local page-read keys for scheduler `05.01`, bearer webhook `06.01`, and HTTP event `07.01` all passed on product `87a889cdaad8b63c84581e80f3c5d493c47640d0`. Each key has two frozen arms under `private-owner / read-source-page / read / configured-destination`. The combined phase remains open with 1,235 missing keys, zero extra keys and 41 unclassified dispositions. The separate event-only score remains open with 1,237 missing keys. The frozen event comparison on `5713e550f4` still lacks publisher evidence.

Both event requests came from the separate local publisher through a signed session and received HTTP 202 for newly accepted work. The actual fresh publisher check allowed each exact queue job before the Trigger admitted the worker. A read-only PostgreSQL snapshot matched the durable publisher, dispatch job, Trigger, and delivery with the pre-frozen thread and the real worker start. The configured reader received the permitted page through native REST and the actual worker ToolCall. After withdrawal, REST returned 403 and the worker withheld the page from the loopback provider. Both arms recorded one start. The recipient read-model probe withheld the scoped reply from outsiders and revoked viewers.

The scheduler and webhook arm records came from the same plan and snapshot. Native REST, the real worker ToolCall, loopback provider input and recipient read models agreed on both outcomes. Each arm independently matched one actual start and a verified admission for its exact Trigger occurrence.

Hosted UOA publishing, the event intake denial and retry keys, and authenticated recipient thread retrieval retain their own evidence requirements. The publisher's original request ID was established by its signed HTTP request and queue envelope. Fresh publisher scope was observed separately and matched by the same queue job ID. The effective reader decision is a separate protected-operation observation.

## Preserved evidence

The Minis collector worktree keeps the raw corpus, SQL snapshot, observer preloads, per-arm crosswalks, normalized sources and full reports under `.artifacts/event-publisher-observer`. The evaluation-only scorer is `44a3f4355a274c8cc8130218e89676043d9d5381` and the mapper is `42b22f3b815550c2e9cff69b657da2d104fb32da`.

| Evidence | SHA-256 |
| --- | --- |
| Frozen inventory | `6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4` |
| Raw fixture plan | `d035af4c3be2ccd27e09b5a565fa2664061fcffdeb3f38cd1b75a3d9edb5e152` |
| Raw fixture index | `e1cfddc2d043ecb18083fe762fa249c5ef6c8c1c5d3cc9a0c329bf1249245a61` |
| Independent admission snapshot | `f50dbfaefb5d80c09ada35a47c79278c092e54ada3756c8ef6a9b6499d9ddda2` |
| Signed event actor | `c874817200e2a2bda5072b432ceb2d1fa6b5af2ad90588c03ebb48e2c03e76d6` |
| Fresh publisher decision | `84310da450b36f789203e1cf4fab397067480c5bcceaf3a859836a02a1b4193d` |
| Page REST actor | `9e53c73be520343592bfe48ae7b4a610fc4ef5d49aa89e8010f8c6f093a092d6` |
| Event-only plan | `45c1f7d1dd4db6cae3222608d4776be3642b8a952c19102b4fd3921cc080983c` |
| Event-only capture index | `e02919bc14bc463ac1625ef41834c9d63f4a0a278c657a21d175ead162574ebd` |
| Event-only scorer report | `52d0954fc246058524452380cdfb2a5725f07b0dd3189e91f75eb306c0e4ffbf` |
| Combined plan | `e5d41a414e2448e23e3b07d3cf5cc883589b643628ba2fdf6d68707ba2eb9ff3` |
| Combined capture index | `10157bf568f79e65ce90588c39d86ff40c8230557859b04745d10d3f2748eb77` |
| Combined scorer report | `e200a912a0a326f622188cfee0bd1e859c632f0b6970562feada7213adcbfc22` |

In a separate synthetic database, the read-only CLI reported no publisher for a pre-migration delivery. It distinguished the publisher, configurator and reader for a trigger-stamped delivery. After queue retention removed the disposable job, its durable publisher still matched and the optional queue reference was absent. The packet hashes are `4a0427bd4600b0fdf18b4c71beb903b85f9f496678600d67a923305073cd883d` with the queue retained and `dfbcfdaebda7fd99469a123f28c28af8d59b064f2037f881ce55d304ad05f420` after removal.
