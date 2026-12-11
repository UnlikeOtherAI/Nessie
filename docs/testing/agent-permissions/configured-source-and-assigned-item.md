# Configured source and assigned item

These two proposed keys use the dedicated channel-policy and task-set fixtures
at source base `705bf74b50`. They are outside the 48 general resource-view keys.
The crosswalk describes the original fixtures. The measured 306835dc results follow the commands below.

| Key | Signed resource and effective principal | Worker entry and evidence | Qualification limit |
| --- | --- | --- | --- |
| `02.02 / worker-run / saved-policy-authorizer / read-configured-source-as-live-authorizer / read / configured-destination` | `GET /api/threads/:threadId/messages/:messageId` signed by the manager who saved the policy. The healthy response identifies the exact message and returns the fixture body. After the manager loses access, the same route returns 404. A separately signed room member reads the exact denied-arm message to prove it still exists. | [Channel-policy route evidence](../../../worker/test-harness/channel-policy-route-evidence.eval.ts) configures the policy via the signed channel PATCH, posts as the speaker, handles the real queue jobs, and verifies the configured worker has the manager's user and team. The loopback provider observes the unique source body in the healthy arm. Revocation cancels the queued worker before the provider sees the body. The exact-source comparison receipts link the frozen message, authenticated request, admitted delivery, worker and provider records. | The worker reads the source in its configured context. This case measures that read and the pre-provider denial. The speaker's classification and the published reply have separate principals and evidence. |
| `15.01 / worker / task-set-owner / read-assigned-item / read / task-set-destination` | `GET /api/task-sets/:id/items/:itemId` signed as the task-set owner. The exact item is retained across the grant change. The authorized response contains its marker and the revoked-source response returns 403. | [Assigned-item comparison](../../../worker/test/db/task-set-resource-comparison.test.ts) claims the item with the normal admission path, captures its run origin, and invokes the real processor against the retained attempt. The processor reads the item input only with its source grant. The evidence records signed request and attempt IDs, stored user and team, lineage, and the observed item-input access. | This is the journal-recovery read boundary. A completed journal step supplies the result. Physical model start, provider input, and output publication require their own receipts. |

For channel-policy evidence, use the disposable writer and read-only observer
databases described in [channel-policy coverage](channel-policy-coverage.md).
Set `NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON=1` and use the documented
loopback-preloaded channel-policy command. This selects the two configured arms
and labels the packet with the clean checkout being exercised. The original
channel-policy fixture mode retains its historical revision fence.

For the assigned-item comparison, set `DATABASE_URL` to a fresh migrated
loopback database named `nested_resource_evidence_test` and
`NESSIE_NESTED_RESOURCE_EVIDENCE` to a new ignored evidence directory. Run from
the repository root with the locked dependencies built.

```sh
node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx --test \
  worker/test/db/task-set-resource-comparison.test.ts
```

## Measured on 306835dc

Both exact keys scored **OPEN** in this packet. A subsequent [processor-entry replay](assigned-processor-start.md) qualified the assigned-item key. The unchanged aggregate scorer returned 75 qualified, zero scored failures, two incomplete and 1,227 unmeasured out of 1,304. The policy fixture failed its healthy-start assertions. The task-set fixture passed its comparison assertions. Neither fixture exit status substitutes for an independent start receipt.

| Exact key | Signed resource API | Worker and independent store |
| --- | --- | --- |
| `02.02 / worker-run / saved-policy-authorizer / read-configured-source-as-live-authorizer / read / configured-destination` | The manager read the allowed message (200), left the revoked room through the signed membership DELETE (204) and got 404 for its exact message. The remaining speaker read that same message (200 with its marker). | The signed policy PATCH identified the saved manager. The classifier ran for the speaker. Each execution payload identified the manager as its effective user. All three runs had verified admission. Calibration and allow each had a settled queue handler, a pending run and zero starts or provider inputs. The revoked run was cancelled before execution, also with zero starts or provider inputs. There is no measured worker source read on either arm. |
| `15.01 / worker / task-set-owner / read-assigned-item / read / task-set-destination` | For 25 independent pairs the owner got 200 with the assigned input while eligible and 403 after leaving its source. Every denied item was also read before withdrawal and after a remaining member restored access. All 25 withdrawals and restorations returned 204. | Each of the 50 measured signed start actions and the calibration start produced a distinct admitted run and task-set attempt. At journal recovery, each allowed processor accessed its exact input twice (validation and completion). Each denied processor raised `TASK_SET_SOURCE_ACCESS` before accessing the input. Completed journal text was distinct from every input. The SQL reader saw fenced run claims and nested admission. The dispatch timestamps came from the fixture calling the processor, without an independent observer at processor entry. No start receipt was exported for this key. |

One plan froze all 54 drivers before either fixture launched. Two drivers calibrated the collectors and 52 measured the two operations. Each arm had separate API and worker attempt IDs, receipt IDs per observer, marker, principal, grant, target, task scope and expected starts. The policy arm expected cancellation after admission. A cancelled job supplies no worker read decision. The scorer manifest retains 25 repetitions of the assigned-item key and one policy pair beside the four reference groups.

On Minis, all 50 measured item GETs overlapped for 9.396 seconds from Fastify request entry to response send. All 50 processor call intervals overlapped for 10.039 seconds. These are in-flight intervals on two logical CPUs. Policy calls ran serially. The first read-only task-set snapshot already contained calibration and the first measured allow claim. That early allow arm has no independently calibrated admission export. The final SQL still retains its admission.

The policy worker logged that another executor had already claimed the run during retry. The read-only snapshot showed both healthy runs still pending with no start timestamp. It did not establish the underlying reason. The policy test process took 35.820 seconds and exited 1. The item test process took 92.872 seconds and exited 0. Both used local sessions, PostgreSQL 16 and the loopback guard inside one disconnected Docker network namespace. The protected source and item contents were synthetic.

| Pin | Value |
| --- | --- |
| Product and tree | `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, `d066bc1dc3322b42ceebf34f015627808bbbba74` |
| Pushed fixture | `22b3898e24aeae6e993f8e63b75a6addc18ac36f` |
| Read-only warmed checkout | `b52ed026177f92933bd0202178258e105c52e4c7`, Node 24.23.0, matching installed lockfile |
| Reference revision | `9b019b307e19b04ffc5890d366dc23d2a13113ca` |
| Scorer Git blobs | `score.mjs` `64e25fe85ba641dcb268cdbe66209155f507e14d`, `score-batches.mjs` `5f3b1b2cf9ca85cecaeef780cb351e4555aa67e6` |
| Joint plan SHA-256 | `000148b7a958bd266a0c7cde8dbfd261c4da42b64e3d9a53794e39a1f1caf99a` |
| Aggregate replay manifest SHA-256 | `6f11dd7bd68bcb9c0c48913f44357b5aa6c632d7f7fc33f5744498c2c6c04656` |
| Aggregate report SHA-256 | `4ff13de2abc8ac9d32a6fe15f8a80e37ae5e96be9e5ddfde7b73e851fae6d00e` |
| Raw and scorer packet SHA-256 | `898b28da5893823ca5fbe43a5ecfc9281b76550e1abceba8077034a09c968409` |

Builderella timed out before issuing a job ID. Once CPU capacity returned, Minis ran the two fixtures serially against one disposable database container. The execution command below ran from an LF Git archive of the pushed test sources. The runner restricts the driver and database to the same two logical CPUs, mounts the warmed checkout read-only and records its file and image hashes in `raw/pins.txt`. The SELECT-only collector ran alongside the item fixture using the same output directory.

```sh
taskset -c 0,1 bash scripts/agent-permissions/run-source-item.sh ../source-item-measured 22b3898e24aeae6e993f8e63b75a6addc18ac36f
bash scripts/agent-permissions/observe-source-item-calibration.sh ../source-item-measured
```

The [portable packet](306835dc-source-item.tar.gz) contains the pre-launch plan, signed HTTP and worker records, SQL snapshots, TAP logs, complete scorer inputs and aggregate report. From the repository root, reproduce the normalized records from raw observations, check the scorer blobs and rerun the aggregate in a fresh temporary directory with Python 3.12+ and Node.

```sh
python docs/testing/agent-permissions/replay-source-item.py
```

Add `--include-goal` to include the independently recorded 17.01 failure from the same product. This counts the four shared reference groups once. The combined scorer reports 75 passed, one failed, two incomplete and 1,226 unmeasured. [Candidate score](candidate-306835dc.md)
