# Ordinary personal mailbox arrival on 306835dc

Both 11.03 resource keys remain **OPEN**. All 52 ordinary owners read their own synthetic thread through the signed GET and an admitted worker. After each owner disconnected, the API withheld both resources and the incremental poll skipped the account before dispatch. The denied poll produced no worker resource decision. On the connected arm the worker read the attachment for every owner, but the direct attachment GET returned 502 for every owner.

| Frozen operation | Signed GET while connected | Admitted worker while connected | Signed GET after owner disconnect | Worker after disconnect |
| --- | --- | --- | --- | --- |
| read-mail-thread | 52 × 200 with the owner's expected body | 52 successful tool calls with the same body | 52 × 404 with zero markers | 0 new starts or tool calls |
| read-mail-attachment | 52 × 502 with zero markers | 52 successful tool calls with the owner's expected attachment bytes decoded as text | 52 × 404 with zero markers | 0 new starts or tool calls |

The thread and attachment GETs use different transport wiring on this product. The thread route passes its injected transport to the service. The attachment route uses the service defaults, which resolve to the production safe fetch. The loopback guard stayed active. The adapter recorded zero direct attachment GET provider reads and 52 worker attachment reads. The 502s leave the direct attachment allow comparison unresolved.

The existing sealed 11.03 evidence on `7176f594596dc9ee4ec767ce0172c29dbdb24018` already demonstrated a native thread tool refusing after a fixture database status change. Its stored plan and eight captures reproduce all nine recorded hashes. That result concerns an existing queued context. This run exercised the actual owner's signed disconnect followed by a fresh poll. It contributes zero new exact keys to the 1,304-key inventory. [Historical producer register](event-producer-pairs.json)

## What ran

Each owner had a separate local organization, team, Google fixture identity, private assistant home and exact-account Trigger following the existing 11.03 configuration. The ordinary signed start route and single-use callback persisted the account and source authority. The dummy connector returned only the synthetic Gmail read scope. Members made their calls in order. The provider distinguished mailboxes by the issued dummy credential. Expected marker digests were fixed before connection, with separate random content for every owner and resource.

The 52 allowed polls each persisted one mail event and one dispatch job. The worker dispatcher consumed the persisted payloads in process. Two subscribers claimed the physical execution jobs and drove the worker against scripted loopback inference. The original dispatch rows remained available for comparison. A read-only PostgreSQL role observed 52 verified admissions and 52 physical stream starts while all 52 accounts were still active. The final snapshot retained the same delivery, admission and start records. All 52 runs completed. Each had one catalog load, one thread read and one attachment read.

All 52 signed DELETE requests returned 204. Each subsequent incremental handler logged that the account was disconnected and skipped it. The same dispatch job ID remained for each owner. The adapter saw zero incremental polls and zero resource fetches after disconnect.

Across 104 resource GETs per arm, Fastify's request-to-response intervals reached **52 distinct owners** in both arms. At least 50 owners overlapped for 3.739 seconds while connected and 3.654 seconds after disconnect. This measures in-process HTTP requests, including admission, on two CPU cores. The worker pool had two subscribers. Test-process wall time was 246.494 seconds.

## Counts and custody

The archive contains 1,411 timestamped events. They comprise 364 request entries, 364 HTTP responses, 208 resource results, 156 provider reads, 104 poll results, 52 adapter polls, 52 account bindings, 52 disconnect results, 52 worker claims, six phase summaries and one drain result. The final database had 52 mail events, 52 sync jobs and 52 queue rows apiece for incremental sync, event dispatch, run execution and completion follow-up. The follow-up rows were counted at enqueue. Their execution was outside this run.

| Input or result | Revision or SHA-256 |
| --- | --- |
| Product | `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` |
| Product tree | `d066bc1dc3322b42ceebf34f015627808bbbba74` |
| Measured fixture | `35c92ecc9396e88d91a9c31f4109074b39226a68` |
| Read-only dependency checkout | `b52ed026177f92933bd0202178258e105c52e4c7` |
| Normalizer revision | `67d9c7e93bf3be11e19d5aa06833921c877fe8ea` |
| Frozen inventory | `b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1` |
| Event log | `491e7786d0bc3b19f103b9ddf27d273ff3e734c54db35dedfc2b99a1ab28a2ad` |
| Normalizer output | `a722b60dec4a46dde3864233ec6bb01096407f6e3e40d51dcdcd53a7b13d5dba` |
| Evidence archive | `aefeed2d364758425d94c39d5d2b2e42101eec7179e74ad3109bde6f4b96f1b0` |

Builderella timed out before issuing a job ID. Minis ran one measured batch in WSL with Node 24.23.0, the matched installed lockfile, and disposable pgvector PostgreSQL 16. The driver and database shared an isolated network namespace, with each container capped at two CPUs and 3 GiB. An earlier mount failure and a Node 20 preload failure ended before any owner case began. The archive includes the two container image IDs, fixture hashes and migration log.

From the repository root, unpack the [evidence archive](306835dc-ordinary-mailbox.tar.gz) into a fresh directory and replay the reconciliation.

```sh
mkdir -p .artifacts/ordinary-mailbox-replay
tar xzf docs/testing/agent-permissions/306835dc-ordinary-mailbox.tar.gz -C .artifacts/ordinary-mailbox-replay
(cd .artifacts/ordinary-mailbox-replay && sha256sum -c SHA256SUMS)
node scripts/agent-permissions/reconcile-ordinary-mailbox.mjs .artifacts/ordinary-mailbox-replay
```

The measured lifecycle test exited 0. The component normalizer exited **2** with `verdict: OPEN` and `qualifiedKeys: []`. Its 52 crosswalks join signed actor, team, account, delivery, worker claim, verified admission, physical start, observation IDs and tool output digests. The missing denied-agent comparisons leave no pair to submit to the aggregate scorer.
