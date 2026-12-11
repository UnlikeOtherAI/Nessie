# Ordinary scheduler batch on Minis

One production scheduler sweep settled 64 due schedules in 6.766 seconds (9.46 settlements per second). The fixture created 80 schedules through `createAgentTrigger`, one thread per schedule, under an authorized synthetic member. For each of five starting states it crossed private and team visibility with eight UTC cadences, every 1, 2, 3, 4, 6, 8, 12 or 24 hours.

| Starting state | Cases | Observed after the sweep |
| --- | ---: | --- |
| Cron due at the sweep instant | 16 | One delivered occurrence, kickoff, run and execution job per trigger. Cadence advanced one period. |
| Previous cron slot, next slot due now | 16 | One skipped delivery per trigger with reason `scheduled_occurrence_missed`. Each advanced to the current slot without a kickoff, run or pending start. |
| Already admitted, original lease expired | 16 | The same deliveries, kickoffs, runs and jobs survived settlement. Each trigger advanced one civil period from the admitted occurrence. |
| Fixed-delay interval overdue by a day | 16 | Each delivered once and advanced one interval from the sweep instant. |
| First cron slot still in the future | 16 | Original next occurrence and empty delivery, kickoff, run and job sets. |

The isolated database contained 80 enabled, active triggers at sweep start. A second Prisma client sampled a peak of 64 outstanding leases. The scheduler handled the claimed triggers serially. Read-only, repeatable-read snapshots before and after the sweep verified each trigger's cadence, occurrence key and effects. The sweep added 48 deliveries, 32 runs and 32 execution jobs. All claims cleared. The fixture stopped at job admission and scored zero formal API/resource comparisons.

## Reproduction and timing

Run the worker database fixture against an isolated migrated PostgreSQL database with `DATABASE_URL` set and the workspace dependencies prepared. Use this command from the repository root.

```sh
node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx --test --test-concurrency=1 worker/test/db/scheduled-batch-throughput.test.ts
```

Builderella timed out before returning a job ID. Minis ran the focused test with two CPUs, Node 24.23.0, pnpm 10.22.0, Prisma 6.19.3 and loopback PostgreSQL 16.16 capped at two CPUs and 2 GiB. The fallback resolved workspace packages from source, generated its own Prisma client and cloned a template prepared from the 17 pinned migrations. The installed dependency lock matched the repository blob. The loopback guard was active and the fixture made no inference calls.

Setup and the initial observation took 6.610 seconds. The fixture reached its final assertions in 13.409 seconds. The Node test process reported 88.305 seconds including startup and teardown. One test passed, zero failed or skipped. Focused ESLint passed. These are single-run timings.

| Input | Pin |
| --- | --- |
| Product base | `a4232c36b1bd619a4995373fa7bc6b74e60247fe` |
| Tested fixture revision | `d0428c99dead518c95d3891b1e46dead24961a81` |
| Worker source tree | `de378f39eaa2dbbfaf356710809f6f51a8d7f840` |
| Workspace packages tree | `387897865b76c6f952e747afa05a83720abf4568` |
| Dependency lock blob | `e783b0adfab1668e53cda93e314509d9f87ffd07` |
| Prisma migrations tree | `a737a572d042a15a5258028d082e77ccefcdfc01` |
| PostgreSQL image ID | `sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f` |
| Minis test log SHA-256 | `d2746cbd5b7cd8ad149bdb41899e7e3a5ca039c58d5818ca82171447bb01a2e9` |
