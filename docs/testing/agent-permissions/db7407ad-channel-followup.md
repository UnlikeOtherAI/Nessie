# Configured channel follow-up on db7407ad

The ordinary follow-up completed for the manager who saved the policy. Removing that manager from the source room after queue admission cancelled the paired run before it started. The selected source remained readable to the speaker.

| Signed operation on Minis | Manager GET | Verified queue admissions | Physical starts | Main provider received target | Run |
| --- | --- | ---: | ---: | ---: | --- |
| Calibration | 200 | 1 | 1 | 1 | Completed |
| Allow | 200 | 1 | 1 | 1 | Completed |
| Revoke before consumption | 404 | 1 | 0 | 0 | Cancelled |

The independent Postgres reader recorded each durable admission receipt. It counted execution admissions using the run's claim timestamp and joined each to its Trigger delivery. It counted starts separately using persisted `stream.start` events. The calibration snapshot preceded both measured runs. The denied run retained its original verified admission receipt and never acquired an execution claim. The speaker's signed control read returned 200 and the exact target contents after withdrawal.

## Cause and repair

On `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, revalidating a saved policy parsed the attempt's actor context into a new object. The worker refreshed the opaque human authority receipt on the original actor. Reading the agent's canonical instructions used the copy. That read deferred before the first execution claim. The retry handler then tried to hand back a claim, interpreted the missing token as another executor's claim, and acknowledged the job. The original packet is [306835dc-source-item.tar.gz](306835dc-source-item.tar.gz). The successor packet includes a diagnostic rerun which recorded the exception at the entry to the ordinary worker failure path.

The worker retains its attempt-owned actor after rechecking the policy author's current role and channel access. When claim hand-back finds no owner, the retry handler checks for a still-pending, unclaimed run and propagates its retry. Each redelivery repeats the existing admission checks. The fixture scripts three mock response slots because the mock indexes its response by the number of earlier assistant messages. A plain-text fixture answer survives output scrubbing. The source comparison records pickup reactions separately from classifier choices.

In the separate transient-delay probe, the local authority adapter requested a short retry after initial admission, before execution claim. Queue job `fe5f4a76-7ccc-440d-bbc3-92d07985c256` reached attempt two and completed run `53ae0bff-a379-48e4-b6ab-15e1970790f7` on its original occurrence `c9eca5e9-a88e-4397-8a10-4c9821eabdd3`. Both attempts used the original manager and team. Postgres recorded one start.

## Reproduce the focused score

The candidate and fixture revision is `db7407adcbeee4e2ee290a00bd74ce59c25714c9`. The fixture preserves the archived driver IDs, targets, markers and grant revisions. The six-field key is `["02.02","worker-run","saved-policy-authorizer","read-configured-source-as-live-authorizer","read","configured-destination"]`. Its six observer captures produce **PASS**. This is a single-key result on that candidate.

The [capture packet](db7407ad-channel-followup.tar.gz) has SHA-256 `2c94fdd40918d1bc3a37b3a2ffa0a7e0a09198b0ccf0578dd91612678ee8125d`. From the repository root, extract it to an unused directory and replay the score.

```sh
mkdir -p .artifacts/channel-followup-replay
cd .artifacts/channel-followup-replay
tar -xzf ../../docs/testing/agent-permissions/db7407ad-channel-followup.tar.gz
node ../../scripts/agent-permissions/score-configured-channel-followup.mjs healthy rebuilt retry
diff -r scored rebuilt
```

For fresh signed traffic, run `bash scripts/agent-permissions/run-configured-channel-followup.sh <unused-dir> db7407adcbeee4e2ee290a00bd74ce59c25714c9` from the repo root. Append `retry` for the redelivery probe. The runner uses the original warm checkout, locked dependencies, Node 24.23.0, local Docker images, an isolated Postgres database, and a loopback model. Each container had a two-CPU and 3 GiB limit. The source hashes and image IDs are in the packet. The run used local signed test identities. Production UOA and deployed traffic were outside this check.

The healthy run also retained the worker's eyes reaction on the kickoff message after completion. The packet includes that row. It was outside the source-read score.

The worker compiled on Minis after rebuilding the schemas, database and team-admin declarations in the isolated build container. The first compiler run had used older declarations from the warm checkout. Focused ESLint passed for both changed worker modules and the channel fixture. Replaying the archived score reproduced every normalized file byte for byte.

## Integrated queue verification

On `81872edbc4`, the normal worker build exited 0. In separate runs of the fixtures on the same source, the healthy follow-up and its calibration each completed on the first queue attempt. The temporary delay completed on the second attempt with the original job, run and occurrence. Read-only PostgreSQL observations matched one admission and one physical start for each of the three runs.

The installation workflow returned signed run details showing a completed transform, a failed agent step and a skipped successor. Redelivery and recovery produced zero child runs and zero admissions. The human-controlled workflow admitted a child and claimed it. Three run-view component checks passed. The packet includes the earlier failed setup statuses and the individual final exits. [Minis build results, SQL observations and test output](integrated-queue-81872edb.zip)
