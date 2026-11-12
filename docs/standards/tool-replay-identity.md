# Tool replay identity

The checkpoint recorder and durable effect ledger bind a provider tool-call ID
to the dispatch-normalized tool name and a canonical argument digest. Object
key order does not change the identity. Changed arguments or another tool
cannot borrow a stored successful receipt, through execute or prepare, before
or after restart. A collision leaves the original receipt intact and is not
itself cached as a receipt for the replacement operation.

`RunToolEffect.operationIdentity` is nullable for historical rows. Those rows
remain non-repeatable and report unknown outcomes because exact argument
identity cannot be established. Historical checkpoint results without an
identity are refused rather than guessed. The forward migration adds only
this column; it does not derive identities from partial summaries or overwrite
published migrations. Exact new receipts replay normally.

This is a machine-only integrity boundary in the existing conversation tool
loop. The existing explicit Set goal gate also uses the same local-program
inspection predicate as dispatch: both external open and search wait for a
saved goal; inert catalogue browsing remains available.

See [worker execution safety](../testing/worker-execution-safety.md) for the
recorder-plus-ledger tests and required mock-provider journey.
