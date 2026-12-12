# Fifty ordinary chats in flight on Minis

All 50 conversations passed. Signed chat requests from all 50 were in flight together for **11.958 seconds**. The measured batch took **199.121 seconds** from the first driver start through the last result. Node reported 257.068 seconds including fixture setup and teardown.

| Entry | Conversations | Expected result |
| --- | ---: | --- |
| 01.02 structured HTTP reply in a thread | 17 | Read the sender's assigned page version |
| 01.07 ordinary worker engagement after a signed send | 17 | Read the sender's assigned page version |
| 01.07 paired MCP send after protocol negotiation | 16 | Read the sender's assigned page version |

These are **three distinct six-field inventory keys**, each exercised with positive grants. Each case had its own synthetic member, team, thread, page, marker and attempt IDs. The signed member's HTTP read returned the planned page and version. The worker completed the admitted run, and the scripted loopback provider received the member's marker in the native page tool result.

| Measurement | Observed peak | Total |
| --- | ---: | ---: |
| Case drivers, from signed ingress through checked completion | 50 | 50 |
| Signed chat requests, from Fastify request to response | 50 | 67, including the 17 thread openers |
| Signed page reads, measured at the same hooks | 49 | 50 |
| Concurrent execution of claimed run jobs | 3 | 50 |

The API used Fastify injection with normal route authentication. The driver dispatched each message's persisted orchestration payload. Three queue consumers ran the resulting jobs against a scripted provider. The 293-second receipt at `0ca3490e4d` includes calibration, withdrawn grants and independent qualification. Its elapsed time measures a different workload.

## Reproduce

From the worktree root on Linux or WSL, set `CHAT_WARM_CACHE` to the matching installed workspace. Run `bash scripts/agent-permissions/run-ordinary-chat-wide.sh 50`. Width accepts 1–100 and defaults to 50. The runner prints a fresh evidence directory, migrates one disposable template and clones it for the batch. The database and subject share a network namespace with loopback access. Each completed invocation writes the plan, request and worker intervals, case results and raw-file digests.

Minis tested fixture `03955585a8e41fc9ef88b92d29ee00d6a2cd1383` on branch `t3/wide-chat-test-throughput` against product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`. The runner matched the warm API and worker sources, Prisma tree, workspace package sources and manifests, and lockfile to product Git blobs. It checked the installed lock, generated Prisma client and tsx loader hashes and loaded workspace source. Fixture files came from the fixture commit. Builderella timed out before issuing a job ID. The fallback used Node 24.23.0, PostgreSQL 16.16, CPU IDs 12–13 and a pool limit of 12. The launcher exited 0 and removed the disposable database.

## Evidence

The [raw archive](306835dc-ordinary-chat-wide.tar.gz) has SHA-256 `b8e8e1da563cc2b7cecef1c9c5c1d5e0565e89e0a9f79c68660f2507306a6854`. After extraction, run `sha256sum -c SHA256SUMS` and `python3 verify.py final` from the extracted directory. The verifier joins the planned members, messages, credentials, page and tool results and recomputes peak overlap from the raw intervals.

| Final evidence | SHA-256 |
| --- | --- |
| Frozen plan | `3d898f35e849987ec0b91f4553feecb98be26e2469f9d165331fba44deff5c70` |
| Raw-file digest list | `5e86b0a70f6d038535fd6efa678242b766c0c010fd89c348d68297019bb4929b` |
| Batch summary | `38fb1eeeb5188ef8cdee7e25de4aaad2c55ca4cf51773c877da5c6fe49af7aa3` |

The archive also preserves the first run on `5140890c11`. Its 50 case receipts passed, then the outer shell exited 1 after its script was edited during execution. The final run used an immutable launcher.
