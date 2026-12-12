# Operational usage evidence

All six original usage-unknown trials remain unknown at the exact invocation
boundary. A bounded read-only production inventory found complete Ledger
evidence in one Qwen request cohort, but historical signed provenance reused
the outer HTTP request ID across turns. No exact stored identifier binds that
receipt to the missing local invocation. It is a candidate receipt, not a
settlement of the original trial.

## Production inventory

The inventory reads only the six known missing local invocations and their
six signed request cohorts. Those cohorts contain 16 provider dispatches,
including earlier turns with known usage. It selects accounting metadata,
opaque invocation/event/dispatch/receipt references and existing hashes;
credentials, headers, identities and private content are excluded.

| Original trial | Missing invocation | Ledger evidence in its request cohort | Exact resolution |
| --- | --- | --- | --- |
| `5d579902-8d1b-564d-bd62-c56023eb64b2` | `1b333128-f06c-4e86-a9aa-46cfb19fa205` | DeepSeek `pd_31f50fed42ad4836955de0d94544fff6` is unresolved with an `unresolved_usage` receipt and held commercial state. Its frozen raw cost bound is USD `0.317030400000000000`; actual cost and usage are unknown. | Unknown |
| `84855b92-b88a-5e36-99f3-fe98566ec57a` | `d94216f3-24f9-4c82-97ff-9957da64e650` | Qwen candidate `pd_d44441368e7043a4a204b9143252f5a8` has terminal receipt `le_pd_d44441368e7043a4a204b9143252f5a8`: 1,592 uncached input, 4,096 cached input and 2,048 output tokens; Ledger reports actual raw cost USD `0.008988000000000000`. Correlation to this particular invocation remains unproven. | Unknown |
| `458e5d92-4bd7-5f94-a0f3-a385f429e130` | `cccbfdb6-c44e-44af-b9a8-639835e21212` | Qwen `pd_bb715877453848049b70b8b4a8279ede` is pending without a terminal receipt or frozen cost bound. | Unknown |
| `d48b131a-0f01-5ebd-8273-52369ab5f782` | `51c46eb2-42c9-4c55-adea-ff9b2230ccc0` | Qwen `pd_77dfa6af584245bda478c81090405055` is pending without a terminal receipt or frozen cost bound. | Unknown |
| `76904221-7060-5902-9805-ff4ba6cde694` | `b5f85bdd-6c71-48d7-98d4-558181436fa5` | Qwen `pd_5c5cbd0ab39b426389b9eaad30bf6482` is pending without a terminal receipt or frozen cost bound. | Unknown |
| `8a136db5-4f51-5ab0-a4d7-14244411c06f` | `4c2e0ce3-4cf3-4515-8954-0bb73dac9e80` | Qwen `pd_7c0d05c5f2844f11b734e7baf39b5fc5` is pending without a terminal receipt or frozen cost bound. | Unknown |

Every listed local token event still has null input, output and total tokens
and null provider cost. Zeros in an unresolved Ledger estimate are missing
usage, not evidence of zero consumption. The four pending Qwen dispatches use
`pay_as_you_go`, have no reserved microcredits and have no recovery attempt.
The bounded DeepSeek hold and the unbounded Qwen pending exposure must remain
distinct when admitting a new experiment.

All six local invocations retain `providerWire.payloadHash`, but none matches
a Ledger `requestFingerprint` in its cohort. Nessie hashes the final serialized
body. Ledger hashes a wrapper containing endpoint, body and stream or method
and query fields. One hash cannot be converted into the other without the
original bytes, and `ProviderDispatch` has no separate body hash.

The safe inventory is retained by the orchestrator outside removable worktrees.
Its SHA-256 is
`47b13d396c14022a7f15bbc1315061df6a3b4724514cf169f9fc0f5626ebee58`.
The original 936 receipts and their scores remain unchanged.

## Supported boundaries

Ledger already has durable `ProviderDispatch` records and immutable
`LedgerEntry` corrections. Its authenticated recovery implementation currently
handles OpenRouter generation receipts. That does not provide Alibaba or
DeepSeek recovery for these six calls.

Ledger's audited `/v1/metering/paid-receipt-set` and
`/v1/metering/budget-receipt-set` are UOA-only billing-reader contracts. Nessie
must not consume them or acquire those credentials. The private operator ledger
list uses a capped substring query and includes identity fields; it is not an
exact sanitized invocation-receipt API. The reviewed Ledger upstream change
adds `/v1/operations/invocations/:requestId/receipts` under the existing
execution key and fresh signed requester scope. It returns the complete
bounded physical-attempt/correction set and a content-free scope digest,
without identities, content, headers or customer credit data. Both deployments
and live acceptance remain pending; no generic Alibaba/DeepSeek lookup or
provider receipt import has been added.

## Append-only reconciliation seam

`reconcileToolGroupUsageEvidence` is an internal operator service, with a
deliberate machine-only surface. It rechecks the existing session, selected
team and UOA administrator authority. There is no HTTP route accepting trusted
receipt fields. Its production reader uses the existing execution credential,
fresh signer and pinned safe-fetch transport. It validates the exact local and
UOA scope digest, request ID, complete response digest and bounded schema.
Missing configuration or malformed evidence fails closed; an exact request
with no receipt remains unknown. It does not request a UOA financial-reader key.

The service loads invocation and usage-event IDs from the owned legacy trial
or campaign attempt. It requires a unique persisted per-turn request ID,
matching scope, service and model, a metered dispatch and a complete immutable
receipt/correction chain for every physical attempt. A successful final key
cannot hide an earlier pending or missing attempt. Counts and exact decimal
costs aggregate only across complete matching physical sets; duplicates and
overflows fail closed. Proven no-provider attempts require Ledger's existing
exact no-egress predicate. Pending, unresolved, missing, mismatched or merely
cohort-correlated evidence remains unknown. The reader preserves Ledger's
invocation-set and per-dispatch completeness flags, and both must be true before
settlement. Complete token counts alone cannot settle a receipt: paid attempts
also require a valid exact actual cost and currency. Missing cost stays null and
leaves the observation unknown; it is never replaced with zero.

Each observation appends `ToolGroupEvaluationUsageEvidence` beside exactly one
legacy trial or campaign attempt. A source plus evidence digest makes repeated
observations idempotent, independent of collection time. A new terminal receipt
can append another fact; it cannot rewrite a prior observation. The evidence
row and tamper-evident audit append commit together. Existing evidence survives
content deletion, retaining scalar references and digests rather than blocking
ordinary deletion through parent foreign keys. Updates/deletes of evidence
remain forbidden. A final exact-parent key-share lock and owned source reload
serialize new reconciliation with deletion: once the parent is gone, no new
reconciliation may append evidence. Original
claims, local token rows, evaluation results and historical scores are never
rewritten, and reconciliation cannot dispatch inference.

New evaluation turns sign the evaluator's server-generated request ID after
fresh authority admission, with the original HTTP request retained as a
correlation ID. Runtime source revisions come from the verified backend
image's existing OCI revision label, as described in
[redeploying](../../deployment/redeploying.md#runtime-source-revision).

## Verification

The focused API gate includes `tool-group-usage-evidence.test.ts`,
`tool-group-usage-reconciliation.test.ts`,
`tool-group-usage-evidence-postgres.test.ts` and
`runtime-source-revision.test.ts`, plus `tool-group-ledger-receipt-reader.test.ts`.
Export an exclusive migrated `DATABASE_URL`
and run `pnpm exec turbo run test:tool-groups --filter=@nessie/api
--concurrency=2`. The PostgreSQL fixture retains its random evidence namespace
because the evidence is immutable; dispose of the test database after the run.
The root provenance contract uses
`node --test scripts/runtime-source-revision.test.mjs`.

Authored regressions cover exact and cohort correlation, wrong scope/model,
missing usage, incomplete authoritative flags, unknown actual cost, correction chains, concurrent duplicate
observations, atomic audit failure, immutable rows and unchanged legacy data.
Execution on Maxis is pending. This source work does not establish production
receipt recovery or permission to replay the four unbounded Qwen exposures.
