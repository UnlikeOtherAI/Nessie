# Learning and replay permission checks

Run the [cross-test](../../../worker/test-harness/learning/permission-cross-test.mjs) from the repository root on a disposable, migrated PostgreSQL database. The writer and a separate SELECT-only observer must connect to the same loopback database named `nessie_p6_*`. Set `DATABASE_URL` for the writer and `ADMISSION_OBSERVER_DATABASE_URL` for the observer. Give the observer a read-only default transaction and the `America/Los_Angeles` time zone. Run the [UTC boundary calibration](../agent-entry-permissions.md#calibrate-the-admission-observer-on-a-non-utc-database-session) on the fixture schema before collecting results.

```sh
node --import tsx worker/test-harness/learning/permission-cross-test.mjs .artifacts/p6-run
```

The output directory must be new. The fixture creates its own synthetic organisation, local member, shared agent and rooms. It sends requests to the registered HTTP routes in process. The worker receives fixed responses through the existing learning script's HTTP handler in memory. Only the fixture database needs a listening socket.

## What the comparisons establish

| Entry | Observation |
| --- | --- |
| Training replay and save, 17.08 and 17.09 | The episode driver enters the real worker handler. The saved procedure is read back from its source room using the observer connection. |
| Consolidation, 17.02 and 17.12 | The consolidation handler processes the episode. Its scripted extraction requests a room-owned procedure. The observer verifies its stored audience and pins its content digest. Stock NF-01 requests a team-shareable procedure and can produce a team-owned copy. |
| Held-out read, 17.10 | The room member reads the same procedure through the Memories detail route and through a worker turn in a second room. Removing only membership in the source room preserves the invocation and the lesson. Compare both returned bodies, the explicit denials and the applied recall rows. |
| Held-out quote, 17.10 | Both callers read a committed comment and quote it into separate tickets in the same project. Only the worker's delegated `ticket_comment_add` grant changes. Its source read remains available. The human REST session can still add a comment, so this comparison supplies no matched API write denial. |
| Standard compaction and restore, 17.14 and 17.16 | The restore probe reads a short saved procedure, compacts it, then loses source membership. Two controllers open on the same run. The second refuses the retained source. The original Forget probe marks its run failed for this distinct refusal. Its error is checked explicitly. |

The [function-call observer](../../../worker/test-harness/learning/permission-observers.mjs) records handler entries. The [admission collector](../../../api/test/fixtures/capture-permission-admissions.mjs) scans all runs in the frozen team, rooms and time window using a separate database role. The fixture checks that their run IDs agree, including the restore run that has no `executeRunJob` entry. Each learning turn seeds a run and handled chat ingress, obtains the chat delivery and invokes the normal admission check before direct dispatch. These observations establish the persisted chat occurrence and the direct handler invocation. A production start of a distinct learning Trigger requires its own registration and observation.

## Other register entries

The frozen 10e413f register has 27 full keys for entries 17.02, 17.10 and 17.12–17.16 and 17.23. It assigns no full keys to 17.08, 17.09, 17.11 or 17.17–17.22. Preserve those dispositions when mapping observations to the six register dimensions.

The [Maxis section result](learning-replay-f45bb736.json) lists each full key, the missing comparator or observed outcome, and the SHA-256 digests of the local captures. It applies to product revision `f45bb7368d63c2ac89a58bf6bbbb6810cc1357d5` with the direct-dispatch learning fixture correction. One key has a matched local read pair. The other 26 still need observations or a comparable registered operation. Independent scoring and observations on later product revisions remain open.

The [frozen extraction tests](../../../worker/test/learning-freeze.test.ts) exercise cache hits and retained failures. The [policy experiment fixture](../../../worker/test/db/context-policy-experiment.test.ts) drives proposal, trial, activation and rollback using synthetic callback receipts. Its trial run rows are seeded directly. The [recall benchmark](../../../worker/test-harness/recall-benchmark/run.ts) exports labelled data and searches using a vector cache. The [context-cost probe](../../../worker/test-harness/learning/context-cost.ts) calls a chat endpoint directly. Each has a different observation boundary. None of these utilities supplies a human-authenticated resource comparator or a ticket writer.
