# Worker receipt gates

Worker report evidence and strict completion-review repair use
`pnpm exec turbo run test:worker-receipts --filter=@nessie/worker --concurrency=2`
with an exclusive migrated `DATABASE_URL` and the hosted test encryption ring.
This includes the real worker/delegation pipeline: the model fixture reads a
successful persisted tool id from its actual transcript, returns that receipt,
and the parent receives it beside the verified fixture effect. It also checks
foreign-evidence refusal and content-free schema diagnostics. These fixtures
do not replace the signed-in direct-provider journey.

Multi-instance smoke receipt diagnostics: `turbo run test:smoke-diagnostics
--filter=@nessie/worker --concurrency=1` with `DATABASE_URL` exported checks
guide/load attribution, recognized refusal reasons and content-free bounded
output. Run the actual `test:smoke:multi` harness separately against a dedicated
freshly migrated database and shared object storage; see
[the two-instance harness](../../standards/testing.md#the-two-instance-harness).
