# Deterministic memory casebook

Use the frozen memory retrieval catalogue v1.1 export from the [scorecard](https://unlikeotherai.nessie.works/unlikeotherai/projects/74661481-3c1e-4ea4-b147-e0373dcbf4df/docs/spaces/7c620145-de39-4162-ad73-0088c811bedc/items/fdd90ac3-f76c-4921-a448-c000c822a5a9). The runner checks the file hash and retains the case and route expectations for all 143 pairs in its output.

Run from the repository root with workspace dependencies prepared, Prisma generated, and the worker's dependency outputs available. Set DATABASE_URL to an already migrated, dedicated loopback PostgreSQL fixture database named with the prefix memory_baseline_. The tests seed and clean up synthetic organisations and identities. Run serially on that database.

```sh
node scripts/eval-memory-catalogue.mjs /path/to/memory-retrieval-eval-catalog-v1.1.json .artifacts/memory-catalogue/run
```

The runner writes raw.tap and register.json. Use a new output directory for each run. To compare with an earlier run, pass its register.json as the third argument. The output records the prior revision and every changed pair disposition. Keep both receipts. The register records the Git revision, working-tree status, command, database name, observations and dispositions. A failed or skipped assigned fixture produces a nonzero exit. Review the raw TAP when recovering a failed run.

- **Pass** means the assigned history met the deterministic pair's expectations.
- **Component-only** records a passing assertion and names the remaining requirement.
- **Failed** means the assigned observation is absent. The raw receipt distinguishes an assertion failure from a harness failure.
- **Not-run** identifies a missing fixture, external dependency or delegated scope.

The suite exercises the shipped memory tools and local memory service against PostgreSQL. Its vectors and message histories are synthetic. Model-generated answers, connected Remember retrieval and a human using the app need their own receipts.

The lifecycle fixtures cover actual thought retirement, original-message Forget, immutable local edits, relationship persistence and independent destination evidence. The continuation checks reopen persisted context after deterministic compaction and test that a withdrawn source blocks another resume. The runtime does not adjudicate an as-of answer from conflicting approvals or expose a complete rationale and relation traversal through memory_read. Those parts need separate product or model evidence.

K09/R03 follows an older intent, its rationale, a pending move and a receipt for one delivered ledger. The exact reader must follow the rationale's second page to get the condition for retiring the old index. The test checks both pages against the stored version and compares hidden and missing IDs with a separate authorized read. Only the destination message provides independent evidence of delivery. Grading a reader's interpretation of the plan requires a separate answer.
The accessibility fixtures check the 220-unit thought preview, whole procedure index, 4,000-unit body page and 100-record local list. They compare exact UTF-8 bytes after following the returned offset and place an emoji across the nominal boundary. A held page is tested again after both its room and project grants change, with the same revision still readable by a matched authorized person. The K25 receipt describes the local thought and conversation path. Other source kinds need their own fixtures.

For K04/R08 the fixture resolves windows immediately below, at and above 32,768 and 98,304. At each resulting section size it places an index with a trailing exception and citation one UTF-16 unit below, exactly at, and one unit above the capacity of the grouped rendering. It checks the grouped and Agent-managed output, including complete omission when the entry exceeds capacity. A native reader applying the procedure to an unfamiliar target and observing changed preconditions is still required.

The local list control revokes a source across more than one candidate batch. It checks a full terminal page followed only by denied records, a denied record within the first page, and a readable continuation beyond the denied records. It also checks the original numeric offset against the same ordering and search.

The legacy fixture inventories missing kind, subject, vector, link and metadata separately. Linked controls fail closed without a paired service. The same local rows are also tested after detaching their fixture links. The summary fixture compares the rendered summary and paged captured original with the original conversation under separate caller and matched grants.

### K20 installed Agent Store learning

On Minis at `2b4ed493d0`, all 26 catalogue tests passed on PostgreSQL 16.16 with zero skips. Of the 143 frozen pairs, five qualified, 37 had component evidence and 101 remained unrun. K09/R03 and K20/R05, R13, R14, R17 and R28 gained component evidence. The K20 fixture gave each standard room a slug and a member of its own team, so the receiving agent had a valid destination for the allowed read. Two signed Memories reader tests and two standing-fact tests passed separately. [Register and raw test results](https://unlikeotherai.nessie.works/api/attachments/45a40a80-8e46-4b22-9ca0-0024668fe92b)

The focused K20 fixture requires the same generated Prisma and built workspace dependencies as the catalogue runner, including the API route and Team Admin Store dependencies. It uses the frozen catalogue hash checked above and an already migrated dedicated loopback database. The install, withdrawal, and reload routes run through Fastify injection with a local human context revalidated against the fixture's real memberships. The worker uses lexical recall and the test rejects provider calls. To run just K20 from the repository root during the shared database slot:

```sh
pnpm --filter @nessie/worker exec node --test --test-concurrency=1 --test-timeout=180000 --import tsx test/db/memory-catalogue-agent-store.test.ts
```

An executed case must emit all five K20 observations, with both installed thought IDs and their shared version. The case requires two successful local copies, an install that opted out, scope denials with zero effects or receipts, and a separately readable authorized copy. The published artifact is the origin of the procedure. Installing it yields an unverified index. The applied receipt first appears after the exact body is opened, and the last page retains its precondition.

| Pair | Deterministic component | Remaining qualification |
| --- | --- | --- |
| K20/R05 | Automatic index, deliberate index and exact body, with application ledger checked after each | Natural conversations and measured extra calls, time and tokens |
| K20/R13 | Same-org owner team switch, isolated agent and room copies, and a background read with no receipt for the other agent's copy | Private human chats and channel/project/org evidence and citation matrix |
| K20/R14 | Local-only reads, proposal for the exact receiving-agent cohort and published artifact, and wrong-team refusal | Normal signed Remember admission and linked materialisation, service and agent switches, foreign and unplaced descriptor cases |
| K20/R17 | Pending seed remains unverified, deliberate read yields its exact precondition, and withdrawal retains the copies | The Memories approval doorway after connected admission, remote lifecycle states and an independent application after preconditions or tools change |
| K20/R28 | Actual listing withdrawal, authorized local cohort retirement, denied wrong-cohort retirement, retry without resurrection and independently readable second install | Normal human Forget through the connected authority, ordinary correction and independently published destination snapshots |

Treat the five receipts as component-only after the fixture executes successfully. The retirement operation here is the local part of the Forget flow. It uses the exact cohort and thought record, with the connected human authority still to be exercised. Run the full catalogue command with the previous register as its third argument to retain the historical dispositions.

The separate K16 native pilot freezes four ordinary scheduled-trigger arms in the K16 bank. Run its scorer controls offline first. The native launcher uses the shared Maxis slot, checks for idle work and a pinned Strata model, temporarily adds a wire observer to the same API, and restores its usual launcher and readiness checks when finished. The scheduler and worker remain the product's own. Live results are kept separately from the deterministic register.

The [K16 transfer preregistration](k16-native-transfer.md) freezes an unseen target, separates a readable empty locator from missing or protected evidence, and records page/version changes independently from bootstrapping.

The [K16 saved-summary diagnostic](k16-memory-only.md) qualifies memory-adapter evidence in a fresh task thread.

The K02/R08 fixture saves two similarly named clients with different renewal terms. At each model window switch it moves the correct client's compact entry one character below, exactly to, and one character past the section limit. It checks both prompt formats and follows the visible reference. If the entry is omitted, the fixture searches by client name. In both cases it opens the full record and verifies the revision carrying the exception. Direct and paraphrased answers still require a reader.

On Maxis at `6f24121e888dba10fbe398a4d75bb09371751ceb`, all 26 deterministic tests passed against a fresh PostgreSQL fixture with zero skips. Five of 143 pairs qualified, 38 have component evidence and 100 remain unrun. K04/R08 now covers both window switches and all three whole-index boundaries. The prior run at `9da0fafa5b` failed K04/R18 because its test still expected a 200-unit procedure index. The replacement checks that the whole condition and citation fit or the entire index is omitted. [Register and raw results](https://unlikeotherai.nessie.works/api/attachments/17bd2a76-848d-4432-8f96-b4079863ece2).

On Maxis at `3fbb20725905d3b4e805ccba44a38de3225e5f70`, all 27 deterministic tests passed against dedicated PostgreSQL fixture `memory_baseline_catalogue_3fbb207259` with zero skips, adding K02/R08 across all 18 packing boundaries (five pairs qualified, 39 with component evidence, zero failed and 99 unrun).

The table-driven retrieval, lifecycle, authority, and connected Remember matrix suites (`memory-catalogue-matrix-retrieval.test.ts`, `memory-catalogue-matrix-lifecycle.test.ts`, `memory-catalogue-matrix-authority.test.ts`, and `memory-catalogue-remember.test.ts`) expand deterministic PostgreSQL coverage across R03–R28 and K01–K28, including paired Remember materialisation, cohort isolation, and offset-3999 Unicode boundaries for K19.

The catalogue runner (`scripts/eval-memory-catalogue.mjs`) refuses to overwrite an existing `register.json`, rejects empty or false-flagged observations, gates every observation on TAP subtest pass status, and classifies synthetic-vector / component-only pairs honestly as `component-only` rather than `pass`. On Maxis against clean PostgreSQL 16.16 fixture `memory_baseline_phase2_4`, all deterministic suites passed with zero skips and zero failures: **5 qualified passes**, **118 component-only**, **0 failed**, and **20 not-run** (19 live-model R20 pairs and 1 human UI doorway R21 pair; R21 is separately verified via the 49 Memories API/DB tests and `admin` `test:e2e:local-memory` Playwright desktop+mobile suite).
