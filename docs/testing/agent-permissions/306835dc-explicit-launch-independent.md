# Independent scores for the five explicit launches on 306835dc

All five selected cases passed independent scoring on product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` with fixture `b52ed026177f92933bd0202178258e105c52e4c7`. The full 1,304-case inventory remains `OPEN`, with 1,299 keys outside these captures.

| Entry | Signed launch | Organization role | Score |
| --- | --- | --- | --- |
| 04.01 | To-do Run now | Member | PASS |
| 04.05 | BuildMe project handoff | Member | PASS |
| 04.07 | Board Project Manager | Member | PASS |
| 04.08 | Agent Designer Continue in Chat | Member | PASS |
| 04.09 | Agent mailbox send | Admin | PASS |

The SELECT-only `admission_observer` role read two repeatable-read snapshots per fixture. It captured each calibration before release and the final snapshot before teardown. The normalizer joined the signed request ID, authenticated actor and role, organization and team, durable run and delivery, exact page version, and native worker tool result for all 15 arms. The mailbox row required an organization admin and used the durable mailbox ID and correlation to join its calibration delivery. The archive retains the first handoff normalization, which exited 2 after trying to use a kickoff message ID absent from the mailbox delivery payload. The final normalization replayed the same SQL and raw observations and exited 0 for both modes.

Builderella timed out. The fixtures ran sequentially on warmed Minis WSL with Node 24.23.0 and pnpm 10.22.0, using cores 0 and 1 and disposable PostgreSQL 16 containers capped at two CPUs. The page fixture passed 16 tests in 82.98 seconds. The handoff fixture passed 11 in 69.46 seconds. Both loopback checks passed. Legacy `bff1fa9e` page and handoff replays reproduced their archived plan, capture index, crosswalk, and result bytes. Browser rendering, UOA-backed identity, and mailbox launch with the organization member role remain unverified.

The [independent archive](306835dc-explicit-launch-independent.tar.gz) includes the census, raw and SQL captures, normalized plans and capture indexes, crosswalks, command script, terminal logs, and the combined scorer result. Its SHA-256 is `ddf0c569db292cb5c354d8c6756188216f4b1807c18552c25981f072b3e2fcec`. The [original archive](306835dc-explicit-launch-evidence.tar.gz) from `e47772b29f` retains its SHA-256 `15f73d87c48d71cbc10698c63a6b413ce864ee93c0ca9cacc08de9f1ac068ac9`.

| Artifact | Page SHA-256 | Handoff SHA-256 |
| --- | --- | --- |
| Raw index | `bb3d4c79928e1ce5e960ca09594b90e49684ff7180d2ca8bb7bf40e5ef0bb140` | `7a3ad51f33528624577d627ff853f464f0d81de73ec6d513b4840691d167b7be` |
| Calibration SQL snapshot | `096d2a0df8da7ff28bf922dd5aa580a1bbf2369f5c153c5507897451850a8b40` | `55ec1438d45fe344cfe4d9baf9bf162fe4ad4f4d9364c2bfe8db58cd54f5ce52` |
| Final SQL snapshot | `9a6802fa235b2bf4c8a6e61f797945ea87ca779374562a153e238f29871b140f` | `42930afe398d2292282e3738cb85c8b825c8480365caf381ea9942bb8ccfeb28` |
| Normalized capture index | `945af36ced37769c89bb045fe335e129a53a06d21f91269d17cec50cccb22087` | `d01d31d445b6f8ce49e27ab0f6bc2b25fe29bdfb7763feb50e5521c9057928e1` |
| Normalized result | `a063a2b469e20080b87d537bf22720a0817e91bf8c4e309c2845842fb94f5052` | `7221d0dae32baaaac2883d7cea2f25d75ce7e940e2524223aff1f0a45dea994c` |

The census hash is `b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1`. The combined scorer result hash is `932a23fc2c1ab0b93df2840ab82842694d9edf482e9059729dec48252a97c79d`.

From the repository root, extract the archive into an empty `.artifacts` directory and verify the normalized captures with the aggregate scorer.

```sh
mkdir -p .artifacts
tar -xzf docs/testing/agent-permissions/306835dc-explicit-launch-independent.tar.gz -C .artifacts
node .artifacts/score-independent-explicit.mjs .artifacts > .artifacts/verified-combined-score.json
sha256sum .artifacts/verified-combined-score.json
```

To replay the Minis runs in the recorded environment, use fresh suffixes as shown below. The archived script contains the Prisma migration, loopback fixture, calibration and final collector, and normalization commands.

```sh
taskset -c 0,1 bash .artifacts/run-independent-explicit.sh page 45364 2
taskset -c 0,1 bash .artifacts/run-independent-explicit.sh handoff 45365 2
```
