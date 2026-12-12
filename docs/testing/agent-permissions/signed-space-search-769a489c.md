# Run now owner search on the combined Minis and Mac tree

All 52 signed members found the exact ID and text of their own worker reply in the thread listing, direct message read, global message search and channel search. Each stored reply had one basis row for the owner's private space. The two searches also found each plain control by ID and text. The independent database snapshot confirms all 52 control messages had zero basis rows. All 208 search decisions matched the signed request ID, member and team. All 52 publication checks matched the signed owner and team at the write that produced the stored reply.

For example, member `e3cdb940-cef3-4394-9444-02b8dcf45b2c` saw “Synthetic orchard entry number 1001” on reply `28b4b1b5-34d9-4f66-a65b-7d6bab63516a`. The recorded global request was `43b38be7-109f-429a-ae69-e75a86934479`, and the channel request was `36342dca-3017-4ef0-b82c-a9c565566d51`. The stored reply named only space `832cf30e-65ee-4da0-b1b3-aefb378aa29a`.

All 52 distinct owners had requests in flight together during each of the eight phases. The replay groups the recorded request and response events by owner, so a second request from one owner counts only once toward this peak. All 52 runs were admitted before the first handler started. Worker overlap peaked at three. From the signed fire response to handler start the minimum wait was 281 ms, the median was 103,992 ms and the maximum was 260,365 ms. The first click through the last handler took 271,887 ms. Recipient reads began after all workers finished. The complete test process took 344.85 seconds including setup and teardown.

The [compressed receipts](signed-space-search-769a489c.json.gz) have SHA-256 `5a6c6eb59c9d2dc7d5a8f66fe8f3fb04219ac56357024b68fab8aff2852fc688`. Replay the comparisons and recompute the concurrency measurements offline:

```sh
node scripts/agent-permissions/verify-space-search.mjs docs/testing/agent-permissions/signed-space-search-769a489c.json.gz
```

This comparison exercises the human HTTP path for entry 03.01. A synthetic member's signed Run now request fires their private scheduled Trigger. The queue worker reads a private space page. The loopback model quotes the page only after its tool result contains the expected text. Each owner has a separate organisation, team, agent, channel, thread, Trigger, page and grant. Each grant stays active through the final read.

## Product and fixture

| Input | Revision |
| --- | --- |
| Minis parent | `2d8c00db7adf858c54901b9677e68ff198bc2c0e` |
| Mac parent | `67f9d5eddab029efa7306a2b9473932089338988` |
| Product Git tree | `769a489c5874caf14840c94df25a39d730612c44` |
| Runtime fixture on the Minis parent | `8225b03cda1d6b5ccf44a3fd016b27a2f5e5e6ee` |
| Pinned executor | `a87abf317329773f334b25063020f2babf0b5fcd` |
| Minis warmed dependency checkout | `b52ed026177f92933bd0202178258e105c52e4c7` |
| Local pgvector image | `sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f` |

Builderella timed out. The run used Node 24.23.0 under Ubuntu on Minis. A temporary overlay inside the assigned worktree held the combined product. Its index reproduced the product tree and its source matched the index before adding the three runtime fixture files. The warmed lock differed by the two new workspace links to retrieval, installed in runtime and mcp-manage. Prisma generated the combined client, and all migrations ran on a new loopback database. The seven changed packages were compiled from the combined sources with TypeScript `--noCheck`. A 3 GiB typechecked compile had exhausted its heap. These receipts cover runtime behaviour.

## Replay

Use a disposable checkout of the product tree above. Initialise its pinned executor, prepare the locked dependencies, generate the Prisma client, and build the workspace packages imported by the worker and API. From the evidence branch, overlay only the following runtime fixture files from the fixture pin.

```sh
fixture=8225b03cda1d6b5ccf44a3fd016b27a2f5e5e6ee
git archive "$fixture" worker/test/db/trigger-resource-fixture.ts \
  worker/test-harness/space-search-acceptance.test.mjs scripts/agent-permissions/observe-space-search.mjs \
  | tar -x -C "$measurement"
```

Copy `capture-space-search.sh`, `snapshot-space-search.sql` and `verify-space-search.mjs` from this evidence revision to the same relative paths under `$measurement/scripts/agent-permissions`. Start a fresh pgvector container with a loopback-only port, two CPUs, a 2 GiB memory limit and an empty `space_search_acceptance_test` database. Set `DATABASE_URL` to its local writer connection with `connection_limit=12&pool_timeout=120`. Set the synthetic auth secret and fixture encryption key ring. Set `SPACE_SEARCH_PG_CONTAINER` to its container ID and `SPACE_SEARCH_OUTPUT` to a new absolute directory. From the measurement checkout run:

```sh
node node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma
bash scripts/agent-permissions/capture-space-search.sh
```

The observer joins the actual commit viewer and reply writer by transaction object. After commit the harness fetches the reply by its run idempotency key. A separate read-only repeatable-read PostgreSQL snapshot joins each run to its reply, plain control and persisted basis rows. Fastify injections use local signed member sessions and production route handlers. The observer joins each search decision to its authenticated HTTP response by request ID. All inference stays on loopback. Search uses text queries with the embedding client disabled. Browser rendering, hosted identity, native-agent search and other product trees have separate qualification requirements.
