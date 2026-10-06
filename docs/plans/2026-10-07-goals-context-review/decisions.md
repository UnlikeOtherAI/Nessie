# Goal and context plan review decisions

One independent Kimix review and one independent Claude Fable review were run in parallel on the same frozen plan. Both completed before either output was opened. The final plan incorporates the accepted corrections below and has not been reviewed a second time.

- Frozen plan: Git commit `cf0ae7f9d95b3ae031c36fd3d0b00ac3e6b25af8`, file `docs/plans/2026-10-07-goals-context-and-learning.md`, SHA256 `6054daa8308b937c09e9cf2350b8ce23037aee78cde00a68d4939ac3da3e821a`.
- Source baselines: Nessie `ed9d69b23797a889c2b2800fc1b542bae837857f`; deep.agent `5b96cfa4236dd07c27f9f2dc653434ab6eb6518a`.
- Kimix: 2026-10-06 23:27:20–23:35:08 UTC, exit 0. [Full review](kimix.md).
- Fable: 2026-10-06 23:27:20–23:32:32 UTC, exit 0, reported success, actual model `claude-fable-5-1`. [Full review](fable.md).
- Separate worktrees in both repositories; no shared outputs or feedback while working. The orchestrator’s independent review and addendum were sealed before either peer report was opened.
- Fable reported USD 4.0263585 at list prices including tool-processing usage; this is not a confirmed subscription charge. Review spending is not evidence of Nessie savings.

## Accepted corrections

1. Make the goal dispatcher new work on existing queue/lease/checkpoint primitives. Explicitly extend the interactive continuation gate only for goal-bound work and define revision/cursor idempotency.
2. Give goal mode explicit consent, an admitted specification independent of team setup, an owner-state mapping, a uniqueness constraint and a numeric no-progress guard. Ordinary OutcomeJobs do not become goals.
3. Capture root budget identity even without delegation; apply finite technical/time limits without relying on team setup approval. Implement the missing aggregate reservation/settlement guarantee and test cancellation and unknown outcomes.
4. Treat native Claude Messages/deferred tools as separate connector work. The existing-route context pilot stands independently; do not promise unsupported native blocks through Chat Completions.
5. Persist admitted, redacted task bytes with hashes; integrate protection into compaction, overflow trimming and restart. Revoke access before reusing old pinned material.
6. Give the generic worker an explicit identity/binding model and a shared-root per-call allowance. Snapshot resolved parent model settings. Implement clarification routing instead of claiming it already exists.
7. Preserve evidence before truncation/eviction; reject invalid tool/image group edits; add managed-view admission and durable references rather than process-local symbols alone.
8. Name the canonical owner of overlapping context plans; test missing descriptors, migration of existing brief sizes, ambiguous goal consent, ticket reactivation and continuation without delegation.
9. Retain local-program discovery and ticket goals in full scope while delivering them in coherent later slices. Keep bounded policy learning gated on the context experiment, and beta tool removal/training/SCR out of scope.

## Claims qualified after checking source

- Kimix says no reservation primitive exists other than local capacity. That is too broad: `packages/runtime/src/budget.ts` and the standard’s Budget and storage-quota admission section describe local `budget_reservations`; UOA root credit identity also already exists. These do not prove a strict aggregate goal technical cap, so new integration/guarantee work is required, but adding a second customer-credit ledger is not the remedy.
- Fable correctly separates UOA root credits from local technical caps. Its suggested mandatory USD-shaped OutcomeJobBudget must not become a new customer allowance: customer credits remain UOA-owned. Capture finite technical limits and enforce root admission under the existing financial authority.
- A lightweight OutcomeJob without team approval is not intrinsically an approval bypass: today simple jobs already exist and can finish in planning. The new goal-spec consent and lifecycle must be explicit; new configured teams or grants still require existing approval.
- Do not merely stamp delegationRootRunId on a standalone goal and invoke the old admission routine: it expects an AgentDelegation row. The goal-only root path needs its own source admission using the shared primitives.
- Ticket `parked` represents review-column parking, while `waiting_machine` represents a machine wait. Neither automatically means a user pause. Preserve these meanings in the common view.
- Refusing completion for every historical access block would be overbroad. Refuse unresolved required work; retire obsolete blocks only with an evidenced reason or authorised scope amendment.

## Additional independent findings

The orchestrator independently found that `spawn_subtask` rejects personal-subscription and local-model grants for stored temporary identities. Exact model inheritance therefore needs safe same-principal execution rather than bypassing those denials. It also found the 4 MB crash checkpoint skip and result-truncation/archive gap. Both are now explicit implementation and acceptance work.

## Delivery meaning

These are source and architecture reviews, not runtime tests or approval of a completed implementation. The user authorised Sol implementation after this round. [The consolidated plan](../2026-10-07-goals-context-and-learning.md) is the implementation contract; all proposed quality, cost, UI and lifecycle proofs remain required.
