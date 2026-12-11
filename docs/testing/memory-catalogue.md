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
The accessibility fixtures check the 220-unit memory entry and the 200-unit procedure index, the 4,000-unit body page and the 100-record local list. They compare exact UTF-8 bytes after following the returned offset and place an emoji across the nominal boundary. A held page is tested again after both its room and project grants change, with the same revision still readable by a matched authorized person. The K25 receipt describes the local thought and conversation path. Other source kinds need their own fixtures.

The local list control revokes a source across more than one candidate batch. It checks a full terminal page followed only by denied records, a denied record within the first page, and a readable continuation beyond the denied records. It also checks the original numeric offset against the same ordering and search.

The legacy fixture inventories missing kind, subject, vector, link and metadata separately. Linked controls fail closed without a paired service. The same local rows are also tested after detaching their fixture links. The summary fixture compares the rendered summary and paged captured original with the original conversation under separate caller and matched grants.

The separate K16 native pilot freezes four ordinary scheduled-trigger arms in the K16 bank. Run its scorer controls offline first. The native launcher uses the shared Maxis slot, checks for idle work and a pinned Strata model, temporarily adds a wire observer to the same API, and restores its usual launcher and readiness checks when finished. The scheduler and worker remain the product's own. Live results are kept separately from the deterministic register.

The [K16 transfer preregistration](k16-native-transfer.md) freezes an unseen target, separates a readable empty locator from missing or protected evidence, and records page/version changes independently from bootstrapping.

The [K16 saved-summary diagnostic](k16-memory-only.md) qualifies memory-adapter evidence in a fresh task thread.
