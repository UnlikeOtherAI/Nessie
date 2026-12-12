# r2 — remember.ninja in production: the source-epoch fence and the release

**10 November decision:** production learning is switched on, paired by one
shared secret set by environment
([decisions](decisions.md#owner-decisions-recorded-on-10-november-2026)). The
release steps below ran as far as they still apply: Remember's migrations
`012`–`024` were applied behind a restored backup, and steps 4 and 5 are
replaced by `NESSIE_REMEMBER_URL` and `NESSIE_REMEMBER_SECRET` on Nessie and
`RN_LEARNING_SECRET` on Remember, with no UOA registration. The epoch fence
and the commit protocol were not built.

**4 November decision, superseded:** keep production disabled. The historical asynchronous
epoch proposal below does not close revocation races and is superseded by the
[commit protocol design for review](production-revocation-design.md). The owner
authorized preparing that design, not implementing or enabling this rollout.

Repo: remember.ninja, with a small Nessie ops/API part. Wave 1. Depends on
r1. Branches `codex/learning-source-epoch` (Remember) and
`claude/learning-r2-nessie-ops` (Nessie). Everything here is gated by the
runbook in `docs/production-learning-readiness.md:98-155` and the acceptance
matrix in `docs/team-isolation-learning.md:74-98`; nothing is enabled until
those pass and the owner approves the window (decisions.md).

## Why this is in scope

Promotion by use, cross-agent shared lessons and the Memories tab's
evidence all need a connected Remember. Today production has the migration
ceiling at `v1/010` (`.github/workflows/deploy.yml:141,159-164`,
`ops/apply-migrations.sh:49`), no UOA delegation mapping for Remember, and
Nessie has no `NESSIE_REMEMBER_URL`. Without r2, waves 0–1 still work in
Nessie's offline mode (candidates offered, human-only promotion), which is
the acceptable fallback for self-hosted installs, not for nessie.works.

## The one open design problem: revocation vs COMMIT

`docs/team-isolation-learning.md:53-56`: a source grant revoked in Nessie
after the callback decision but before Remember's COMMIT can still be
admitted, because the decision lives up to 60 s. Design:

- Remember already has `learning_source_epochs` (migration 013). Make it the
  fence: every Nessie decision token carries, per allowed source, the
  source's current epoch as Nessie knows it (`decision.allowedSources[].epoch`,
  a new field in `packages/learning/src/authorization.ts`). Remember's
  admission compares each epoch with its stored `learning_source_epochs` row
  under the team advisory lock immediately before COMMIT; a stored epoch
  newer than the decision's refuses the write with `source_epoch_stale`.
- Nessie bumps a source's epoch **synchronously** in the same handler that
  removes access — channel member removal, project/channel soft-delete, team
  removal (the places `removeMemoriesOfRemovedPerson` and the gate already
  react to) — by calling Remember `maintain` with `invalidate` for that
  source before acknowledging the removal; the existing maintenance token
  (`X-Nessie-Memory-Maintenance`, `endpoint: maintain`, `sourceKind/sourceId`)
  carries it. If Remember is unreachable the removal still completes and the
  epoch bump is queued in Nessie's durable queue (`memory.source.invalidate`,
  keyed by source and epoch) and retried; until it lands, the stale decision
  window is bounded by the 60-second decision life plus the retry delay,
  which the readiness doc must state honestly.
- Nessie's epoch source of truth: a `source_epochs` row per scope key in
  Nessie (`api/prisma`), incremented in the removal transaction; the decision
  signer reads it when it signs.

This is the "separately designed ordered source fence/lease" the doc asks
for. It must be reviewed against migrations 021/022 by the implementer
before coding; 022 (private source audience) was not read line by line in
the planning survey — the implementer reads it first and records the result
in the tranche report.

## Ownership area

Remember: `packages/learning/src/authorization.ts`, `packages/api/src/learning/learning-admission.ts`,
`learning-db-admission.ts` (epoch compare), `learning-maintenance.ts`,
`migrations/v1/026_learning_source_epoch_fence.sql`, the two readiness docs,
`.github/workflows/deploy.yml` ceiling (raised to the last learning migration
in the same reviewed release), `ops/apply-migrations.sh`,
`ops/test-apply-migrations.sh`.

Nessie: `api/src/services/memory-source-authority.ts` (epoch in the decision),
`api/prisma` (`source_epochs`), the removal handlers that already retire
memories, `packages/memory/src/remember/client.ts` (`maintain` invalidate),
a queue topic in `worker/src/worker-subscriptions-core.ts`,
`docs/standards/agent-memories.md` → "Pairing" (the epoch), `docs/deployment.md`
(the `NESSIE_REMEMBER_URL` and UOA delegation steps).

## Release steps (from the runbook; the tranche executes them)

1. Freeze both revisions; verify image digests and migration hashes.
2. DBA review of `012` on a restored copy; backup and restore proof.
3. Isolated database: apply `001`–`026`, run the cutover, restricted-role
   and two-replica gates with zero skips; add the epoch-fence case: revoke
   between callback and COMMIT and observe `source_epoch_stale`.
4. UOA: register Remember's confidential delegations `memory.read` /
   `memory.write` for `nessie.works`, product `nessie`; verify
   `/api/internal/remember/source-authorize` and the JWKS.
5. Configure `RN_LEARNING_*`, the admission key file and row; Nessie
   `NESSIE_REMEMBER_URL` and `NESSIE_REMEMBER_MAINTENANCE_SUBJECT`.
6. Owner-approved window: roll out, verify `health` and `writeHealth`, a
   same-team allow and a sibling-team deny through the real callback, and
   **Check connection** in Apps › Integrations › Memory.

## Acceptance

- All gates in `docs/team-isolation-learning.md:74-98` green on the isolated
  database, plus the epoch-fence case.
- `docs/production-learning-readiness.md` rewritten from "blocked" to the
  executed checklist with dates, digests and who approved.
- On production, one team agent with `memoryEnabled` on learns a procedure in
  a test team, a second agent in that team applies it, and the Memories tab
  shows the evidence — the live retest the evaluation guide requires.
