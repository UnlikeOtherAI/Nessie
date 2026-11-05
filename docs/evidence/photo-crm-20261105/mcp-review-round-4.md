# CRM MCP adversarial review — round 4 (in progress)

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

The recovery service, dispatch verification, transport reconciliation and
regressions are still pending. This checkpoint does not enable or claim lost
create-response recovery. The UI reviewer owns persistence of the exact
original create body/key across retries, remounts and cache-only revision
changes. No heavy checks ran in this reviewer worktree.
