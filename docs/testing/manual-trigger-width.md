# Manual Trigger throughput on Minis

Across four paired trials, six consumers saved 0.899 replies/s at the median and three saved 0.795 replies/s (+13.1% with six). Six finished sooner in 3 of four pairs. The paired throughput changes, in order, were +18.4%, -4.0%, +7.5%, +24.9%. Median full command time was 93.29 s with three and 81.64 s with six.

Each batch submitted 60 distinct manual Triggers in parallel through the signed Run now endpoint. Each had its own thread and deduplication key. All 480 submissions matched one verified independent admission, one physical stream start, one completed run, one acknowledged queue job and one persisted assistant message containing “I have received your task.” There were 0 delivery or worker retries. The same local member owned and fired all 60 Triggers in each trial.

| Trial | Consumers | Command setup (s) | Last committed reply (s) | Handler window (s) | Full command (s) | Replies/s | Slot occupancy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1A | 3 | 15.53 | 73.83 | 68.57 | 89.84 | 0.813 | 99.4% |
| 1B | 6 | 13.15 | 62.33 | 58.81 | 76.91 | 0.963 | 99.4% |
| 1C | 6 | 15.52 | 80.37 | 76.01 | 96.45 | 0.747 | 99.7% |
| 1D | 3 | 18.87 | 77.12 | 71.51 | 96.74 | 0.778 | 99.6% |
| 2A | 3 | 14.89 | 70.44 | 65.52 | 85.77 | 0.852 | 99.7% |
| 2B | 6 | 15.03 | 65.55 | 60.64 | 81.08 | 0.915 | 99.5% |
| 2C | 6 | 13.69 | 67.93 | 63.79 | 82.20 | 0.883 | 99.6% |
| 2D | 3 | 16.75 | 84.84 | 79.11 | 102.25 | 0.707 | 99.5% |

Batch time starts immediately before the signed fires and ends at PostgreSQL’s commit timestamp for the final reply row. Command setup includes container startup, imports, sign-in and creation of the 60 threads and Triggers. Full command time also includes queue acknowledgement, result checks, and process and container exit. Database cloning and the separate SQL observation are outside the command.

## Where the time went

The table gives the median of the four per-trial median durations at each width. Peaks are simultaneous operations observed in individual trials. PostgreSQL’s enqueue timestamp precedes visibility to a consumer, so queue wait includes any admission transaction time after that stamp.

| Stage | Three, median ms | Six, median ms | Three, peak range | Six, peak range |
| --- | ---: | ---: | ---: | ---: |
| Signed fire inside Fastify | 8,782 | 6,781 | 60 | 60 |
| Enqueue stamp to handler entry | 36,474 | 28,548 | 57 | 54 |
| Whole worker handler | 3,166 | 5,642 | 3 | 6 |
| Handler entry to run claim | 454 | 805 | 3 | 6 |
| Run claim to setup complete | 472 | 802 | 3 | 6 |
| Setup complete to main call | 1,052 | 1,942 | 3 | 6 |
| Main model call, client timing | 89 | 168 | 3 | 6 |
| Main result to completion review | 579 | 1,039 | 3 | 6 |
| Completion review call, client timing | 83 | 153 | 3 | 5–6 |
| Review result to run finish | 306 | 570 | 3 | 6 |
| Run finish to handler return | 16 | 21 | 1–2 | 1–2 |
| Scripted provider HTTP request, server timing | 1 | 1 | 1 | 1 |

The workers kept 99.4–99.7% of slots occupied from the first handler entry to the last return. Work accumulated between admission and execution. The median handler duration grew from 3.17 s at width three to 5.64 s at width six. This accounts for the smaller gain in batch throughput when the pool doubled. The scripted server spent at most 0.14 aggregate seconds per batch receiving and answering its run-tagged HTTP requests. A worker slot also includes computation, database work and waiting.

In series 2, host cgroup counters covered seconds 30–50 of each command, inside the handler window in all four trials. Node and its child processes used 1.33–1.43 cores and PostgreSQL used 0.31–0.36. Together they used 1.64–1.78 of the two available logical CPUs during those samples. Attribution to individual SQL statements or lock waits would require separate profiling.

## Fixture and scope

The fixture reused the ordinary manual issuer, the signed local-member session, the run-scoped loopback provider and the original batch’s PostgreSQL subscription to `run.execute`. Each callback invoked `executeRunJob` with its real job attempt and abort signal. The worker made one main call and one follow-up review per run. The read-only SQL observer reused the persisted stream-start projection from the original Trigger observer and matched those fields against each run, verified its Trigger admission and matched its final message by run ID, thread, agent and exact text. The archived server-side HTTP spans cover the run-tagged completion calls. The worker's own `run.stages` events supply the client and execution stage timestamps.

One Node process hosted Fastify injection, the provider and either three or six concurrent claim loops. Node and PostgreSQL shared logical CPUs 0 and 1 on Minis. Their memory limits were 4 GiB and 2 GiB, with swap disabled. The database network namespace exposed only loopback. Both widths used identical package outputs, a fresh Node process and a fresh clone of the same migrated template within each series. Series 2 repeated series 1 with the packaged replay command after the first two pairs produced different rankings. Both series began with a separate three-task pilot. Series 2 used a new PostgreSQL server and template. The host and its filesystem caches were shared. The tests used fixed local acknowledgements without tool calls. Production inference, separate worker processes, permission tranches with resource reads and asynchronous follow-up subscribers have different costs.

| Input | Measured pin |
| --- | --- |
| Product base | `bdb8a47f0db27ac19d3f786aaf1e3a5f3232781f` |
| Test source | `b619e87a02aa74f8caef73525712c7aa13b5d7e8` |
| Read-only Linux checkout | `0e45407c0f1284ce4a397583f84bd7f02b754323` |
| API source tree | `a0855cfb1fd52511e42a81b72657951d3106ed9f` |
| Worker source tree | `de378f39eaa2dbbfaf356710809f6f51a8d7f840` |
| Workspace packages tree | `387897865b76c6f952e747afa05a83720abf4568` |
| pnpm lockfile blob | `e783b0adfab1668e53cda93e314509d9f87ffd07` |
| Prisma inputs tree | `fe7a0b228aab92a4a44992a7ac20faf3405dd8d5` |
| Generated Prisma 6.19.3 client schema SHA-256 | `c6efb9bc1a0ed88426e7cd1ccb8ef3fd544884cc64fec1ad95551fbe97e866ca` |
| Executor / Kelpie gitlinks | `a87abf317329773f334b25063020f2babf0b5fcd` / `5911cd2be2d237f1511ed8673c6691bebd4c310a` |
| Node / PostgreSQL | 24.23.0 / 16.16, image digests in the runner |

## Replay

On a prepared Linux checkout with the pinned images available locally, run the following from the repository root. The command creates four fresh trial databases, runs a separate pilot and prints the verified summaries. A previously prepared checkout can supply compiled packages through `TRIGGER_PREPARED_CHECKOUT`. On Minis the runner used `TRIGGER_SOURCE_GIT=git.exe` to resolve the Windows worktree. Builderella’s fleet request timed out before the first series.

```sh
bash scripts/benchmarks/manual-trigger-width.sh .artifacts/new-trigger-width
```

The report omits setup intervals when the first setup time is missing after a restart. The harness requires one claim and one main call. When scoring receipts from a restart simulation, the worker’s cloud stage record has timings only for calls in the final attempt. The scorer names the trial and stops if it cannot verify both calls. Receipt and reply checks still apply.

The [raw receipts](manual-trigger-width-receipts.tar.gz) have SHA-256 `30c24ae12d5d4369f3cb6377c53f5dce5374e122416cdc87e29703a0c312cfc7`. Each series includes per-task identifiers, message text, physical start and stage records, handler and provider spans, command boundaries and logs. Extract the archive, then run the same scorer on each series.

```sh
python3 scripts/benchmarks/manual-trigger-width.py series-1 a b c d
python3 scripts/benchmarks/manual-trigger-width.py series-2 a b c d
```

## Setup for successive batches

Keep the existing setup. On Minis, reusing the TypeScript transforms saved 1.28 s of setup on the second 60-request batch in one comparison. The three fresh-cache launches ranged from 20.36 to 24.11 s. The reuse series took 35.31 s longer end to end. This trial did not establish a repeatable setup or end-to-end gain.

The archived private Trigger command took 319.80 s on product `306835dc`. Its 60 drivers ran for 204.98 s across 20 measured worker runs, leaving 114.82 s outside the driver. The first 47.04 s ended at plan freeze. A separate calibration handler took 20.77 s. From the final observer-ready marker to command exit took 20.66 s. That last interval includes evidence handling and shutdown. The archive does not attribute it to a removable sleep. All 60 original keys matched the independent score. [Archived run](private-trigger-306835-width-baseline.json)

The manual Trigger benchmark already skips package installation and compilation in a prepared checkout, applies migrations once per series and clones an empty database for each batch. The setup comparison holds the worker count at three and runs two successive batches of 60 signed requests against the same prepared product. Each batch uses a fresh process and a local scripted acknowledgement. Before it can send requests, the host saves its plan and takes a read-only SQL snapshot of the Trigger, thread and owner IDs. After the subject exits, a second query joins each committed reply to its verified admission and physical start.

| Series and batch | Command setup (s) | Batch start to last committed reply (s) | After last commit (s) | Full command (s) |
| --- | ---: | ---: | ---: | ---: |
| Control, first | 22.38 | 101.82 | 0.82 | 125.01 |
| Control, second | 24.11 | 132.33 | 0.90 | 157.34 |
| Reuse, first (populates cache) | 20.36 | 97.54 | 1.14 | 119.03 |
| Reuse, second (reads cache) | 22.82 | 170.82 | 1.35 | 194.99 |

The two control batches took **324.14 s** together, including 41.79 s outside the two Node commands. The reuse series took **359.45 s**, including 45.42 s outside those commands. Series timing starts at evidence directory creation and ends after verification and cleanup. It includes checkout validation, PostgreSQL startup, migration, cloning, and final SQL observations. Both series started with fresh PostgreSQL servers. Each of the four batches peaked at **60 simultaneous signed requests and three worker handlers**. The 240 synthetic own-task replies all matched the observers, with zero retries. These four batches contributed **zero formal permission comparisons**.

The experimental runner kept the first launch's transforms on a series-owned Docker volume and mounted it read-only for the second. Both mounts contained 1,299 entries occupying 14,328 KiB at observation. The runner removed the volume and server at exit. Other jobs ran on Minis during the measurements. Batch execution varied by 73.29 s across the four commands, so their difference cannot isolate a cache effect. The ordinary runner continues to discard the transform cache at process-container exit.

### Inputs and replay

The Builderella controller timed out before issuing a job ID. The single Minis WSL fallback ran the two series sequentially against product `bdb8a47f0db27ac19d3f786aaf1e3a5f3232781f`, with the same read-only Linux checkout, dependency pins, generated Prisma schema and digest-pinned images listed above. The measured experimental fixture and runner revision was `a117bd50481a39c87d7104e963f92f5b576d7d09`. Both Node and PostgreSQL were restricted to CPUs 0 and 1, with respective memory limits of 4 and 2 GiB. Networking was loopback-only.

The [setup receipts](manual-trigger-setup-receipts.tar.gz) have SHA-256 `7ce7716d0780506336a09c527e5624e46733bca265cd8df17623f59cfbf692de`. They include the frozen plans, pre-fire SQL rows, signed receipts, final SQL rows, timestamps, mount observations, and the tested source files. Extract them to a fresh directory and pass each series to the scorer.

```sh
python3 scripts/benchmarks/manual-trigger-width.py path/to/control a b
python3 scripts/benchmarks/manual-trigger-width.py path/to/reuse a b
```
