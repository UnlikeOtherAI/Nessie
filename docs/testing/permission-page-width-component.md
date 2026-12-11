# Concurrent permission page checks

Minis exercised a native Fastify loopback listener and a temporary PostgreSQL database with fixture `c959c79a368772dae29da3d53c79082ff5005160` and runner `73287a66dad6741f1261699d6ce29467c18b9a4b`. The same 50 unique human/team/page/version cases ran at widths 1 and 50 with distinct attempt IDs. Both widths produced 20 allows and 30 denials. An independent Fastify observer matched the actual signed actor, selected team, API request, returned version and response digest.

| Measurement | Width 1 | Width 50 |
| --- | ---: | ---: |
| Client peak | 1 | 50 |
| Loopback arrivals awaiting response | 1 | 48 |
| Actual page-handler peak | 1 | 39 |
| Driver time | 7.183 s | 3.797 s |
| Median arrival-to-handler time | 39 ms | 908 ms |
| Median handler time | 98 ms | 1,720 ms |
| Median handler-to-response time | 0.23 ms | 0.18 ms |

The width-50 batch completed about 1.89 times as fast. Per-request time increased before and within the handler. The ordinary GET awaits the policy decision, page fetch, live viewer resolution, space access and disclosure projection. The recorded spans cover these stages together. [Page read handler](../../api/src/routes/knowledge-page-reads.ts#L150) and [viewer construction](../../api/src/routes/knowledge-base-access.ts).

This is component evidence for signed page reads. The observed process did not resolve the formal scorer. No formal case count changes. The fixture scope covers local sessions and the resource API. Attempt 1 stopped before requests because the observer wrapper generated an invalid escaped newline. Its log remains under `permission-page-batch-1.log`, SHA-256 `fc0e431d720b5f65954913618aae1bff4ea9297528c210b570ff8276a9e99b7a`. Attempt 2 ran with the corrected wrapper.

## Replay the evidence check

The checker reads the archived files and independently retained plan. It opens no database or network connection.

```powershell
$subject = '../minis-private-resource-eval/.artifacts/evidence-permission-page-batch-2'
$observer = '.artifacts/resource-width-observer-2'
node scripts/agent-permissions/verify-resource-width.mjs `
  $subject "$observer/server-width-observer.ndjson" `
  129d9f0f93c45926c34f400adc60ae352a249c7e5795438e3fc05ef9850c3bf2 `
  441348ac36169b6499302d0b689f02a54cf2910e759eb1e28a3c84e0c10e4c78 `
  c959c79a368772dae29da3d53c79082ff5005160 "$observer/replay-check.json"
```

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `4ac74b73307ce3c8f56c067e53a24086cabba3f1674a1843ec16a8296f281a51` |
| Fixture summary | `59c84087c0bd780f5142fa6475abd426f7a6be77a82c2c39f3016c9ff82a71a0` |
| Independent component receipt | `5e9f1a744c3f6ae0ae39bb9851de0de4a3ac711c5a3212d61609a74a58d642b4` |



## Ninety-case cohort

Fixture `763528390e827be2cf98732bb313f4653d583dbc` changes only the test fixture from the first replay. It used the same batch runner and native observer, with 15 humans holding distinct two-of-six grants across six pages. Thirty separate signed warm-up reads ran before measurement. The 90 distinct measured cases each ran at widths 1 and 90, with the same 30 allows and 60 denials at both widths. The independent observer matched all 180 measured attempts. No delay or padding was added to the product path.

| Measurement | Width 1 | Width 90 |
| --- | ---: | ---: |
| Client peak | 1 | 90 |
| Loopback arrivals awaiting response | 1 | 69 |
| Actual page-handler peak | 1 | 57 |
| Driver time | 10.280 s | 6.528 s |
| Requests per second | 8.75 | 13.79 |
| Median arrival-to-handler time | 31 ms | 1,067 ms |
| Median handler time | 75 ms | 3,455 ms |
| Median handler-to-response time | 0.16 ms | 0.16 ms |

The wider run reached the target of at least 50 simultaneous product handlers and completed the same cohort at 1.57 times the serial throughput. Handler concurrency counts overlapping real requests, including asynchronous waits. The aggregate timing locates the added latency before and inside the route. The formal evaluator remains outside this component result.

Replaying the independently recorded entry and exit times measured **3.444 seconds with at least 50 distinct page handlers in flight**. At ingress, at least 50 requests overlapped for 4.663 seconds. Each of the 90 cases made one measured request per width. The serial control spent zero time at 50. With a target of 58, ingress still reached the target, but the handler check correctly returned exit status 1. Add `--min-cases 50` after a fresh output path in the replay command to require actual handler concurrency. The width-50-target report SHA-256 is `22dea0ad0472a74b6595cdd11c6c650e96ab88e611babc9bdf04517b5e9e938e`. Omitting the option reproduces the original report below.

Use the same replay command with `../minis-private-resource-eval/.artifacts/evidence-permission-page-batch-3` and `.artifacts/resource-width-observer-3`. The index SHA, observer SHA and fixture revision arguments are the values below. The prior 50-case receipt still reproduces byte-for-byte.

| Receipt | SHA-256 |
| --- | --- |
| Frozen plan | `5a00ac286e82262a5670d9f3b71e062d8192126afa6142e706f1f9f16e084be6` |
| Subject index | `7792b87238608d54b64a5d408754a02b65a953e63735835c89f53708c491c62c` |
| Independent HTTP trace | `d28e72324cdf9a006dd0ff58a300bf9dbff54cb0e71443ca2f8908e2515953ce` |
| Fixture summary | `03b35ae8202541a52bde2536c631658eb5bd97816df47c03ff89196c880a1c63` |
| Independent component receipt | `83eb15f08ce406d66a3a38f8529718b52679a65182dc88997615ee464c3fe0f6` |

## Where the 60-case end-to-end batch spent its time

On product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, the 60 private Trigger cases shared 20 measured runs. The case driver took 204.98 seconds. The interval from the first measured worker claim to the last completion covered 203.10 seconds. The three queue consumers together spent 591.71 seconds handling those claims, or 97.1% of their available time. The longest claim took 53.52 seconds. A separate calibration claim preceded the measured 20.

The full command took 319.80 seconds, including 47.04 seconds from invocation to the frozen plan. Raising the signed HTTP width alone leaves the occupied worker slots in place. To measure a further speedup, compare worker pool sizes on the same frozen cases and retain both the full command time and the worker intervals. Slot occupancy includes time awaiting database and provider responses. CPU utilization requires its own measurement.

To reproduce the calculation, select the distinct run IDs in `batch-results.json` from the per-case observations. Match those IDs to the completed calls in `worker-timing.json`. Divide the sum of their durations by three times the interval from earliest start to latest finish. Both files are under `raw/` in `private-trigger-306835-60-evidence.tar.gz` in the Minis acceptance directory. The independent scorer records the corresponding case outcomes. [Candidate score](agent-permissions/candidate-306835dc.md)

| Input | SHA-256 |
| --- | --- |
| `batch-results.json` | `3cad54ab7f860e1a3fb3c5521caad95de29aff7975d095840ebdc7aa5f39d3ae` |
| `worker-timing.json` | `082c8d4a07e4d4bb2f12403fa02b10c09c591a590d0b6b8033233c65390e5919` |

## Three versus six consumers with 60 concurrent signups

Keep three consumers for the routine fixture. Across four paired trials on Minis, six consumers finished the 60-case batch faster in two pairs. Median batch time improved from 1.389 s to 1.152 s, but the full command took 12.099 s with three consumers and 11.981 s with six. The paired throughput changes with six consumers were −0.1%, +51.3%, −8.9% and +17.9%.

This comparison uses a replacement corpus. The original private Trigger corpus requires restricted-resource reads. Here 60 synthetic readers submit their own addresses to six fixture-owned forms, ten distinct signups per form. Each trial uses the same titles, addresses and field values. Database-generated row IDs are fresh. The [fixture](../../worker/test-harness/newsletter-queue-width.eval.ts) reuses the original case driver, the checked-in public signup fixture and the confirmation worker's in-memory mail sink. It exercises the loopback Fastify POST, PostgreSQL queue claim, confirmation handler and acknowledgement. The separately enqueued consent records are inspected without dispatching them to a CRM. The timing applies to signup confirmations. The original 20 Trigger worker claims still have only the three-consumer measurement above.

| Trial | Consumers | Batch to last acknowledgement (s) | First to last worker handler (s) | Cases/s | Full command (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 3 | 0.987 | 0.532 | 60.78 | 10.763 |
| B | 6 | 0.989 | 0.564 | 60.70 | 12.837 |
| C | 6 | 1.027 | 0.513 | 58.40 | 11.777 |
| D | 3 | 1.555 | 0.914 | 38.59 | 12.619 |
| E | 3 | 1.271 | 0.732 | 47.19 | 13.244 |
| F | 6 | 1.395 | 0.699 | 43.01 | 12.147 |
| G | 6 | 1.277 | 0.705 | 46.97 | 11.814 |
| H | 3 | 1.507 | 0.830 | 39.82 | 11.579 |

All eight trials peaked at 60 concurrent case drivers and 60 requests inside Fastify. Each reached its configured worker peak. The 480 measured submissions passed with zero skips, retries or failures. Each produced one acknowledged job on its first claim and one confirmation addressed to that signup. The checks covered normalized form values, consent-job payload, signed link, recipient, form title, sender, message ID, postal address and persisted delivery stamp. Replaying the completed job after timing produced no second delivery.

Batch time starts before the 60 drivers enter and ends when the last acknowledgement is observed. Full command time also includes container startup, module loading, setup, one separate warm-up signup, the result and replay checks, and teardown. Database creation and migrations precede it. Across the full commands, median Node-container CPU time was 13.05 s with three consumers and 12.99 s with six. Median PostgreSQL CPU time was 1.33 s and 1.31 s. [Per-trial timings, memory and log digests](newsletter-queue-width-results.json)

### Replay

The product base was `479adfacded926812fe9522f6cba211487c850d9` and the measured fixture was `4ba0e1197655639fdb37d89b8d286aa9e06cf21a`. Builderella's fleet query timed out. Minis used the existing warm Linux checkout at `0e45407c0f1284ce4a397583f84bd7f02b754323`, mounted read-only with the measured harness overlaid. Its API and worker sources, workspace packages, executor pin, Prisma inputs, dependency lock, batch driver and loopback guard matched the product base. Node 24.23.0 and PostgreSQL 16.16 shared logical CPUs 0 and 1 under Docker. Their respective memory limits were 4 GiB and 2 GiB with swap disabled. The database had a private network namespace with only loopback, shared by the test container. A freshly generated Prisma 6.19.3 client used a 12-connection limit. A preliminary three-consumer pilot is excluded from the table.

On a prepared checkout, run the following inside an equivalent isolated environment. Supply a new database name for each trial. The server must accept local test connections on loopback. The commands assume its bootstrap user is `postgres` and the current directory is the repository root.

```bash
set -eu
export PGHOST=127.0.0.1 PGUSER=postgres
createdb queue_width_template
DATABASE_URL=postgresql://postgres@127.0.0.1/queue_width_template \
  pnpm exec prisma migrate deploy --schema api/prisma/schema.prisma
export NODE_ENV=test
export NODE_OPTIONS="--max-old-space-size=3072 --require=$PWD/scripts/agent-permissions/loopback-only.cjs"
for trial in a:3 b:6 c:6 d:3 e:3 f:6 g:6 h:3; do
  name="queue_width_${trial%:*}"
  createdb --template=queue_width_template "$name"
  CASE_WORKERS="${trial#*:}" DATABASE_URL="postgresql://postgres@127.0.0.1/$name?connection_limit=12" \
    node --import tsx --test --test-isolation=none --test-concurrency=1 worker/test-harness/newsletter-queue-width.eval.ts
done
```
