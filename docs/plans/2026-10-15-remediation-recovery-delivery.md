# Workflow and approval recovery delivery

This server-only batch starts at `3dfeb83bcd9004f288f56a52ee5dca3c453eef5c`.
It delivers selected-team workflow mutations and schedule reads (N-12/N-13),
durable approval effects (the recoverable portion of N-14), execution recovery
and retry authority (the recoverable portion of N-16 and N-17), structural
pending capacity (N-18), shared manual-trigger overlap admission (N-19), and
awaited maintenance shutdown (N-41). N-14 and N-16 retain the historical proof
gaps described below. This batch does not close those issues in full.

The owning surfaces remain Workflows, workflow run detail and approval cards.
Their existing start, retry, skip, unblock, cancel and approval actions are the
doorways; this batch introduces no UI. Selected-team predicates apply even to
organisation owners. Retargeting an installation to another team's channel is
refused. Retry attribution records the requester, while execution and operator
continuations retain the original starter's captured authority.

## Runtime contract and dependencies

Manual starts, trigger dispatch and retries share the installation overlap lock.
Running work and pending work with `executionAdmittedAt` reserve capacity.
Withheld work has no admission timestamp; caller-written summary text cannot
claim or release a slot. Maintenance repairs interrupted releases and malformed
jobs using captured execution proof. A new admission rechecks live membership
and roles; retry recovery also checks the actual requester's administration.

Approval resolution writes the actual resolver context and unfinished effect
intent atomically. Inline delivery keeps immediate feedback. Maintenance retries
unfinished effects after a failure or expired five-minute lease; busy checkpoint
continuations stay unfinished. Claim/read failures are isolated per intent.
Never-tried work precedes known authority failures, so a legacy backlog cannot
hide later valid work. Approval expiry has a separate timer and cluster lock.
Shutdown stops all maintenance timers and awaits active bodies before pool close.

Current main already provides selected-team predicates, live UOA entitlement
reads, exact-version approval publication and shared native page locks. Those
implementations remain in place. No Identity, Admin or document Boundary batch
is required for this delivery. Existing app-connection sweeping remains in the
agent-card sweep; N-42 fairness is a separately owned integration change.

The four migration directories are retained byte-for-byte from the reviewed
source, in this order:

1. `20261014211900_workflow_admission_context`
2. `20261014212000_workflow_approval_effect_recovery`
3. `20261014220000_workflow_authority_retry`
4. `20261014223000_workflow_execution_admission`

Requester provenance is captured before execution-payload repair on a fresh
upgrade. Queue triggers preserve authority and capacity for old-writer enqueues
during rolling upgrades. Already-repaired databases cannot recover overwritten
requester evidence by substituting the starter.

## Retained historical authority gaps

Historical DeepCRM decisions without the actual presser's UOA identity reference
remain intact and unavailable for automatic replay. Human runs withheld before
any execution payload may have no starter proof; some already-repaired retries
have lost requester proof. Recovery does not invent these identities, borrow an
operator's authority, or substitute a service actor. Records remain diagnosable
and cancellable. They require trustworthy historical proof or a separately
authorized product recovery flow. These fixes can ship while those specific
records remain unresolved: deferred authority gaps no longer starve valid work.

## Verification boundary

The new-tree focused gate, after resource allocation, is:

```sh
pnpm exec turbo run test:workflow-delivery --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=1
```

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test
encryption ring from [the testing standard](../standards/testing.md). Retain
normal `^build`, the 5 GiB compiler bound and uncached database tests. API follows
the worker gate on the same database. The API gate selects workflow admission,
selected-team/reference/continuation controls, fresh/already-repaired migration
orders, requester revocation, real backlog recovery ticks, approval delivery,
expiry and maintenance shutdown. Worker covers overlap, step completion and
authoring; team-admin covers trigger creation and type availability. It does
not load the deferred document-creation or reorder tests.

New-tree compilation, focused tests, upgrade verification and required CI are
pending parent review/allocation. No runtime, compiler or test was started while
assembling this checkpoint. Historical proof is contextual only: the old
`b7b1b1a9d` gate passed worker 19/19 and API 92/93; the sole incomplete approval
backlog fixture was corrected and its scoped gate passed 12/12 at `773d0fdce`.
Those runs do not establish a pass on this reconstructed main-based tree.

Document creation receipts, move recovery, Admin editor consumers, source-policy
and attachment locking, N-39 route extraction, and unrelated identity/UI work
are excluded. Browser and native inputs are unchanged. Parent owns integration,
the final delivery diff, PR creation and exact-tree acceptance.
