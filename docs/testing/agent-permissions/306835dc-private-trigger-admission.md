# Private Trigger admission on Minis

Fifty signed Run now requests overlapped at the Fastify request boundary. Each targeted a different private Trigger and thread. The synthetic owner had paused 25 through the registered pause route. All 25 returned HTTP 409 with `TRIGGER_UNAVAILABLE`. The 25 active Triggers returned HTTP 202 and each produced one delivered occurrence, verified admission, completed execution job and physical worker start.

The same owner configured seven more private schedules. A single production scheduler sweep exercised them with a fixed clock. An active recurring cron, interval and one-off each started once. Their three paused counterparts produced zero deliveries and starts. The seventh schedule had missed an entire civil slot. Its original slot acquired a persisted skipped delivery with reason `scheduled_occurrence_missed` and zero starts.

| Measurement | Result |
| --- | ---: |
| Measured tasks, excluding one calibration | 57 |
| Peak simultaneous distinct manual requests | 50 |
| Measured physical starts, excluding calibration | 28 |
| Frozen admission keys examined | 9 |
| New formal passes | 0 |
| Existing formal passes reproduced | 75 of 1,304 |

### What the nine keys establish

All nine use the private-owner principal mode, admission stage and configured-destination audience. The archive contains their full six-field keys. The strict scorer leaves all nine OPEN.

| Entry and transport | Operation | Evidence and missing comparator |
| --- | --- | --- |
| 03.01 HTTP | `invoke-entry` | The signed manual route and worker stream cover successful starts. A signed pause followed by a refused fire leaves zero effects. The paired Trigger catalog has create, update, delete and list. It supplies no equivalent fire operation for a second same-person API/agent comparison. |
| 05.01, 05.02, 05.03 scheduler | `invoke-entry` | The ordinary sweep admitted each active slot. Paused schedules remained ineligible for a claim. No signed API in these fixtures claims the due slot under its stored scheduler authority. |
| 03.01 HTTP and 05.01, 05.02, 05.03 scheduler | `verify-responsible-human` | The positive receipts establish the owner and execution actor. The owner remained current after pausing. The paused arms therefore supply no decision that rejected verification of the responsible human. |
| 05.07 scheduler | `apply-control-admission` | The skipped delivery identifies the original expired slot. The signed API supplies no paired operation applying the scheduler's civil-slot decision. |

The signed manual invoker was the configured local owner. Each manual run stored a user actor and a null effective-user field. Each scheduled run stored the executing agent as actor and the owner as effective user. The scheduled deliveries carried no manual invoker. Trigger, thread, delivery and run IDs join each observed start to its admission. The fixture used an organization owner because the registered create and pause routes require that role or admin.

### Other existing fixture contracts

The ordinary DM fixture exposes both a signed message and a paired message send. Its existing withdrawal removes a resource grant after admission. Withdrawing a paired credential would affect only the paired side. The ordinary DM membership is fixed. These controls cannot qualify a denied DM start on both surfaces. The signed To-do and Project Manager resource fixtures run as a human. Their legacy admission keys name a team agent, and Project Manager names a service transport. Continue Design and mailbox resource denials also follow successful starts. The separate mailbox refusal names a nonexistent target, while the design fixture changes membership directly. BuildMe's rejected launch removes the link in fixture SQL. The existing retry and pending fixtures preserve the original occurrence but their restricted-resource arms still start. A formal admission comparison for each of those entries needs its own matched operation and withdrawal at admission.

### Replay

Product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` ran with the read-only warmed dependency checkout at `b52ed026177f92933bd0202178258e105c52e4c7`. The worker harness directory came from the exact product with the single new test overlaid. The API source, Prisma schema and migrations, worker source, packages and lockfile matched the product. Node was 24.23.0. Builderella timed out before accepting the submission. Minis ran the fixture and its disposable pgvector PostgreSQL 16 database on CPUs 0 and 1 with an isolated loopback network and scripted local inference.

The observer connected separately as SELECT-only `admission_observer`. It read the initial state, an independently checked positive calibration, and the settled effects in repeatable-read transactions. SQL snapshots and the frozen plan digest were outside the fixture's writable mount. The existing HTTP preload captured the actual authenticated manual requests. The request meter recorded Fastify entry and response for each server request ID. SQL observed the stored `stream.start` events, admissions and execution jobs. The request peak measures HTTP concurrency. The worker used two subscribers.

Extract the [evidence archive](306835dc-private-trigger-admission.tar.gz) into an empty directory. From that directory, verify the raw files with `sha256sum -c SHA256SUMS`. From the repository root, replay the normalized result with the commands below.

All 23 indexed files verified after extraction. The archive SHA-256 is `ce95c21db2c107137818ed7cb7314df7be54b90ea01620d5a4490dcb7e51c993`. The normalized result reproduced byte for byte with SHA-256 `00cec93e649c73b97494f10ab3fa0a30afcaa54d6447a1eb8856c32b14711161`. The fixture ran at `a35c4b990b0b8873768ed42121474b022a0b83d7`. Historical replay uses the calibration snapshot time to read the same prefix of the append-only HTTP log that the live observer saw.

```sh
node scripts/agent-permissions/check-private-admission.mjs "$evidence" final \
  "$evidence/inventory.json" "$evidence/selection.json" > "$evidence/replay.json"
cmp "$evidence/replay.json" "$evidence/final-check.json"
```

For a new run on Minis, set `NESSIE_WARM_CHECKOUT` to the pinned warmed checkout and run the script with a fresh output path.

```sh
taskset -c 0,1 bash scripts/agent-permissions/run-private-admission-minis.sh \
  "$new_output" "$evidence/inventory.json" "$evidence/selection.json"
```

The original materializer reproduced the [inventory and selector digests](candidate-306835dc.md). The four existing normalized batches reproduced the original report, SHA-256 `8490bc1020f1363f4147915ff7a7f04c1b3e3e530eb53f0ef2d500ca67f3067c`, with 75 passes, zero measured failures and 1,229 unmeasured cases.
