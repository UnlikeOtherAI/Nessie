# Independent plan review dispositions

No implementation is authorized by a pending or partially resolved review.
Both reviewers must approve the complete amended package before product code,
migrations or implementation tests begin.

Astra's [complete final report](astra-final.md) approves package
`859329d912b04464c078d3386cdd41cbcb5ce922` at the planning level. The independent
Kimix [complete final report](kimix-final.md) also approves that exact package. Both
planning gates are closed; implementation is authorized. This is not runtime,
CI, deployment or production evidence.

## Initial reviews

Astra reviewed `8d369a386` against baseline `9f135a22c` and returned
**CHANGES_REQUIRED**. Kimix independently reviewed the same package and returned
**CHANGES_REQUIRED**; its [raw completed report](kimix-initial.md) is retained.
Both reviewers corroborated source rather than relying on mapper summaries.

| Reviewer finding | Disposition and evidence | Gate state |
|---|---|---|
| Astra: signed assertion replay between pooled transactions | `transaction-and-audit-contracts.md` binds database/audience, backend PID and full XID obtained after BEGIN, verified against PostgreSQL facts. Captured-token replay cases are mandatory. | Focused protocol review resolved; Both complete-plan reviews approved; implementation proof remains required. |
| Astra: historical org audit chain would be broken by backfill/RLS filtering | Same contract preserves signed v1 fields, adds separate ownership, seals full v1 offline and starts independent v2 team chains. The team API distinguishes individual legacy hash checks from chain adjacency. | Both complete-plan reviews approved; implementation/upgrade proof remains required. |
| Astra: cross-request admission caching was falsely described as existing | Contract now preserves fresh UOA check on every incoming request, with only in-flight deduplication. Long-lived work renews admission explicitly. | Text corrected; Both complete-plan reviews resolved; implementation proof remains required. |
| Astra: repeatable-read can conceal revocation/fence updates | Authenticated content uses READ COMMITTED, with statement-time expiry/authority, bounded duration, before-delivery checks and two-connection revocation tests. Existing repeatable-read array transaction is explicitly migrated. | Text corrected; Both complete-plan reviews resolved; implementation proof remains required. |
| Astra: M/Q broker contracts are categories rather than callable permissions | `control-plane-contracts.md` freezes concrete operations, proofs, fields, role grants, kinds, 62 sweep/startup operations and negative cases; unknown operations/fields stay denied. | Complete contract recorded; Both complete-plan reviews resolved; implementation proof remains required. |
| Astra: 730 relationship edges and opaque references not yet dispositioned | `relation-integrity.md` and the JSON manifest cover all 295 models, 730 Prisma/9 SQL-only FKs, 636 scalar refs, 50 unions, 208 JSON/derived fields, typed exceptions and quarantine propagation. Exact-set source validation passes. | Complete contract recorded; Both complete-plan reviews resolved; implementation proof remains required. |
| Kimix: provisioning contradicts auth broker's lack of content privileges | Directory-first protocol chosen: broker creates real Team binding only; new ordinary scoped request seeds roots idempotently under per-team lock. | Concrete text recorded; Both complete-plan reviews resolved; implementation proof remains required. |
| Kimix: M/Q/X decisions must be frozen before migrations | Control and relationship contracts now freeze per-table kind/split, role/broker, projection, edge and planned security-object registries. Implementation wires these into unknown-object coverage failure. | Complete contract recorded; Both complete-plan reviews resolved; implementation proof remains required. |
| Kimix: inverted Team.projectId retirement/conflicting linkage unspecified | Plan explicitly adds direct Team org binding, migrates all readers to Project.teamId, then drops old link as deploy incompatible. Conflicting old/new lineage is quarantined. | Text recorded; Both complete-plan reviews resolved; implementation proof remains required. |
| Kimix: superseded cross-organisation sharing specs/grants left live | Plan routes three specs to docs/done and enumerates drained ResourceShare IDs in structural report. Existing cross-team/org shares cease resolving. | Text recorded; Both complete-plan reviews resolved; implementation proof remains required. |

The supplemental flow inventory and plan explicitly cover push badge scope,
installation generation, generic OS notification payloads, public mentions,
voice transcript retries, OAuth continuation, storage diagnostics and PA/native
memory. The final review and durable flow evaluation include the dual-member
and org-admin fixtures.

## Execution boundaries

Initial reviewers performed read-only inspection. No application code,
migrations, serving roles, production database or authenticated session state
was changed during mapping/review. The dependency preparation installed one
integration worktree tree without build scripts; it did not run a server or
database migration. These statements describe the planning stage, not delivery
evidence for the eventual implementation.
