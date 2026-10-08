# Message commit and agent wake recovery

A person's accepted chat message and its agent wake share the existing
Postgres transaction. `createThreadMessage` links only that sender's unlinked
uploads and queues the canonical `enqueueOrchestrateDecide` job before commit.
The job keeps `orchestrate:<messageId>` as its idempotency key and the original
authorizer, selected team, mentions and optional credit ceiling. Ticket steering
and waiting-card answers retain their own transactional wake paths. An
informational “also send to channel” reply copy queues no second wake.

Realtime publication is a logged, best-effort post-commit step. A failed publish
cannot lose the durable wake or turn an accepted message into a failed send.
If queue insertion fails, the message and attachment links roll back together.
Retrying the same draft then creates one message and one wake. If the original
commit succeeded but its HTTP response was lost, the same client key returns
that message without repeating delivery, even after the original job finishes.

The composer retains the exact client key and draft on an uncertain network,
server or invalid-response failure. A fresh HTTP 4xx refusal is explicit. A
refusal during a retry does not settle the earlier attempt's uncertain result.

## Focused gate

On a dedicated migrated database, export `DATABASE_URL`, `TZ=UTC` and the CI
fixture encryption ring described in [the testing standard](../standards/testing.md),
then run:

```sh
pnpm exec turbo run test:context-integration --filter=@nessie/api --concurrency=2
```

The gate includes `message-wake-recovery.test.ts`: real Fastify routes and
Postgres transactions with injected publication and queue failures; successful
and concurrent same-key replay; completed-job replay; and reply broadcast
isolation. Existing message idempotency, attachment ownership, waiting-card
and delegated-system-DM tests remain in the gate. These tests establish source
recovery behavior; they do not identify the cause of an unrelated live transport
failure whose retry succeeded.
