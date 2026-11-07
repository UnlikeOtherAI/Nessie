# CRM MCP adversarial review — round 4

The canonical create path lacks an idempotency key. Committed DeepCRM
`ec683f5984` supports `crm_record_create.idempotency_key`, hashes canonical
arguments, scopes replay to team/human/tool/key, rejects changed arguments and
stores the accepted result in the write transaction. The local upstream
checkout also contains unrelated uncommitted work; this finding uses its
committed files only.

Nessie's successful canonical finish increments the authority cache revision.
Consequently a lost response after finish cannot be recovered merely by
replaying the original body: the stale authorityVersion refuses first. Fresh
mutation revision checks must remain intact. Recovery needs a durable exact
attempt distinction and fresh native visibility/authority checks.

This checkpoint adds only the schema/provider contract and an append-only
migration for `CommsCrmCreateAttempt`. The receipt stores the exact input hash,
principal/team, original native anchor, key and resulting record reference;
it stores no CRM field values or human profile. The internal model-facing
record union excludes the caller key; its identity will come from a verified
server dispatch receipt. The outer worker transport gains an optional tool
call reference for that verification.

The completed source adds canonical attempt recovery, an immutable dispatch
argument hash, native exact-key reconciliation and one identical worker/API
retry. The public create adapter requires its UUID; updates remain unchanged.
Known complete attempts re-read their original native record despite the cache
revision bump. Pending attempts keep the same upstream key and stop inside a
conservative 23-hour replay bound. New stale writes, changed inputs/targets,
hash/key collisions, actual authority switches and current native-access loss
refuse. Only a proved pre-native-dispatch failure returns the explicit
`details.createAttemptState: "not_applied"` unlock proof.

The internal API checks the current running human invocation, dispatched tool
and exact canonical `RunToolEffect.argumentsHash` before deriving an attempt
namespace from its server-generated row id. Neither the model-facing union nor
public UUID namespace can supply that effect identity. The ledger's established
unknown outcome behavior is preserved; bounded network reconciliation is not
generic automatic crash recovery.

The UI reviewer owns persistence of the original create body/key across
retries, remounts and cache-only revision changes, and retains native human
continuations. Accepted confirmation finish marks the same receipt done; a
lost confirmation response reconciles by the original create POST first.
One conservative limitation remains for the next failure-path pass: an
unrelated authority cache bump while a human confirmation is pending still
makes the original continuation fail its old exact revision guard. No native
confirmation is automatically accepted to work around that guard.

## Deployed upstream dependency

The production [DeepCRM deployment 7569428178](https://github.com/UnlikeOtherAI/deepcrm.live/deployments)
reports success at 09:04:21 UTC on 5 November for
`4b36421288493df4f262519a8b98df1cc651feba` ([deployment log](https://github.com/UnlikeOtherAI/deepcrm.live/actions/runs/41998989353/job/127149173695)).
Schema and record-service source were read at that exact SHA: Create includes
`idempotency_key`; replay is scoped to team/on-behalf human/tool/key and rejects
canonical argument mismatch. The live health endpoint returned HTTP 200 with
database OK; it does not expose build SHA. Direct live MCP schema and native
readback remain coordinator acceptance, separate from this deployment evidence.

## Verification

The focused gates now include canonical PostgreSQL native-loss/post-finish-loss
reconciliation, changed-input/target/stale-fresh refusal, current access/actual
authority changes, safe pre-dispatch refusal, real public MCP discovery/replay,
internal forged/mismatched dispatch denial, native same-key retry, committed
worker argument hashing, unchanged ledger unknown behavior and API transport
loss. Native provider boundaries remain controlled in those tests.

Diff and TypeScript syntax checks passed. Prisma generation/migration, focused
execution, typechecks and real Full Send UI/MCP acceptance remain coordinator
work and are unclaimed here. No heavy checks ran in this reviewer worktree.
