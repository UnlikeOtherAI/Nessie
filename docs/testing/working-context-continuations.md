# Working-context continuation integrity

Run the canonical database gate on a dedicated migrated fixture database:

```sh
DATABASE_URL=… pnpm exec turbo run test:context-state --filter=@nessie/worker --concurrency=2
```

The `working-context-lifecycle.test.ts` regression admits an original request and
assistant history, then admits the same history in a physical continuation. It
covers Standard and Agent-managed, a changed agent setting, durable reload,
unchanged protected bytes and source lineage, exact principal/team/work scopes,
continued rejection of duplicate IDs and foreign scopes, source revocation and
an exhausted shared root allowance. It makes no provider calls.

The continuation must retain the original run's admitted strategy and policy
revision even when the agent's current setting differs. A fresh conversation
is the separate acceptance path for the new setting. Successful context assembly
does not grant another token allowance or promise that exhausted work can run.

## Bounded production diagnosis, 2026-10-08

Run `ff3cbf01-5fab-41a7-af73-3a85321bd90a` failed before tools with
`Duplicate block id or inconsistent context scope`. Its predecessor
`012590d5-d194-4509-a4aa-3cf08ab415ca` had a valid Standard manifest at revision
23, with 34 blocks and no duplicate IDs. The failed continuation correctly pinned
`standard:1` while the live agent setting was Agent-managed.

A server-side structural comparison found 15 newly admitted group IDs, none
duplicated within that admission, and eight collisions with the predecessor's
31 carried blocks. Predecessor work scopes were consistent. Only these counts
and policy/manifest metadata were returned; no context text or secrets were
exported. The prior group ID used content hash, revision and offset but omitted
physical work scope. Repeating history at initial revision zero recreated its
parent's IDs.

The repair namespaces new admissions by exact physical scope. Inherited manifests,
IDs, retained evidence, source checks, model pins and spending remain unchanged.
The database fixture establishes controller integrity, not live model quality or
production deployment. Live continuation acceptance must also respect any
already-exhausted root allowance.

## Parallel evidence reads in one run

`context_view` calls from one model tool batch use the same run context controller.
Evidence reads can register exact span sources in its durable working view. The
controller processes those tool calls in order so each one derives its revision
from the preceding committed view; an inspect or edit in the batch sees that
updated state. The existing database revision compare-and-swap and executor
lease remain authoritative across separate controllers and resumed executors.
A call whose bounded signal expires while queued is rejected before it can
mutate the view; its unknown allowance remains subject to reconciliation.

The `test:context-evidence` database gate includes parallel evidence reads
through actual root tool reservations, both persisted spans, a concurrent
inspect/edit, and fresh-controller restore. A pass shows local serialization
and confirmed tool allowance settlement; it does not reconcile a previously
unknown production receipt or prove a live model continuation.
