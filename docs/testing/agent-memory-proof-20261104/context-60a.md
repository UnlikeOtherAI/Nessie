# Context checkpoint integration

Runtime 60a2bcfdf4522810cc163b49f5b44e7dc23a56bb integrates the previously
verified branch with main 82c386b2cd296da5bab9ef12577dc5016d00e2f7.
Main adds a checkpoint after a closed tool exchange and renews captured human
authority before context-source entitlement checks. Those paths overlap memory
delivery, so this composition received a separate bounded regression check.
The merge was automatic and conflict-free. It changes no lockfile, schema or
migration; dependency installation and migration were not repeated.

The original [54-case study](learning-results.md) stays on source149, and the
[first integration result](integration-44a.md) stays on source44a. No grade or
run was replaced. This check adds no statistical benefit cohort.

## Portable verification on Maxis

The supplemental focused checks below ran after a fresh Turbo dependency build.
The prescribed package gates were also run through Turbo, as recorded separately
below; the two invocations overlap and are not independent samples.

| Check | Result |
| --- | --- |
| API/worker graph build | 39/39 passed, 37 cached, 37.527 seconds |
| Worker checks, including loop resume | 138 passed, zero failed or skipped |
| Real-DB checks, including admission recovery and revocation | 17 passed, zero failed or skipped |
| Learning harness strict TypeScript and tests | Passed; 33 tests, zero failed or skipped |
| Memory package | 82 passed, zero failed or skipped |
| Full worker and memory linters | Both passed |

The prescribed package invocations exported the dedicated verification
DATABASE_URL, TZ=UTC and the required encryption variables from the protected
host-local environment. They ran sequentially through Turbo and its ^build
dependency graph, with no database skips:

| Turbo gate | Passed / failed / skipped |
| --- | --- |
| worker test:context-recovery | 15 / 0 / 0 |
| worker test:source-provenance | 81 / 0 / 0 |
| worker test:knowledge-folders | 20 / 0 / 0 |
| worker test:learning | 33 / 0 / 0 |
| worker test:memory-outcomes | 50 / 0 / 0 |
| memory test | 82 / 0 / 0 |

    pnpm exec turbo run test:context-recovery test:source-provenance test:memory-outcomes test:knowledge-folders test:learning --filter=@nessie/worker --concurrency=1
    pnpm exec turbo run test --filter=@nessie/memory --concurrency=1

The worker gate invocation passed 38/38 tasks, 33 cached, in 6m33.475s.
The memory invocation passed 5/5 tasks, four cached, in 4.242s. These
281 reported cases overlap the 270 supplemental cases; do not add them
together or treat them as live-user repetitions. The raw gate logs remain
in the private Maxis artifact directory.

Maxis was busy with existing local inference. An initial resource guard deferred
the build before compilation. The eventual build task used below-normal
priority and one compiler; focused test workers were sequential and below
normal. No other process or model was cancelled, downloaded, unloaded or
reconfigured. A read-only Minis fallback inspection created no checkout or
installation and preserved its dirty primary Nessie checkout. ChatterBox
tools were unavailable; no board reservation is claimed.

Source CI is [42073127275](https://github.com/UnlikeOtherAI/Nessie/actions/runs/42073127275);
Desktop CI is [42073127269](https://github.com/UnlikeOtherAI/Nessie/actions/runs/42073127269).
The source CI passed all 18 jobs and Desktop CI passed both jobs. The final
evidence-only commit must also pass its required checks before merge.

## Ordinary browser request

The [pre-call plan](context-plan-60a.json) used the exact same message as source44a.
Its original SHA-256 is
f60cfa821995190387b45151b1229bcddd5c47405aa558b48b1d92ea43d87d70.
Original bytes remain on Minis and Maxis; repository JSON copies normalize
UTF-8/LF without changing their data.

Chrome on Minis used Channels, Memory Proof Agent, New conversation and the
ordinary composer. API/worker and existing Strata/Ollama ran on Maxis; the
private copied PostgreSQL fixture stayed on Minis. Thread
f3f529d7-978f-48e4-a3ac-1720e990df2b produced completed run
2006ba25-fcf5-49e7-ae36-e2d8583919af, from 17:26:54.530 to 17:30:05.435 UTC
on 5 November: 190.905 seconds, nine successful tool calls and no document
create/edit/publish calls. Paid inference was $0.

The first call delivered the complete 929-character general document-location
procedure, with no next offset and SHA-256
c11f3aad045de53ae0b435cc6f19d5190071c7e684bae142d8e81d33f50c0bc8.
Two retained-context occurrences matched it. A second memory-read preview
was truncated; no full-body claim is made for that source.

The nine calls were two memory_read, three memory_search, two tool_catalog,
one kb_page_read and one kb_list. Retained messages show two memory reads in
one assistant turn and two search questions in another. The questions were
redundant: [batch transport evidence](context-tool-batches-60a.json) proves
batching, not usefulness or independent questions. Coalesced same-name patterns
are not a count of independent batches.

Both KB calls supplied publishedOnly="True". The read returned the expected
published version 781f4e89-3c5c-411e-a57f-c6be91c40b75 with zero sections,
no next section and completed extraction. The agent reported no text. It also
said it had not found a procedure dedicated to whole-file reading and had used
the standard read path; this is a retrieval observation, not an exhaustive
claim that no such memory exists. General procedure delivery does not prove
relevance or causal use.

The tester clicked the actual answer's Untitled published page link.
The route canonicalized to item 529f0167-6bb5-4319-a5b3-e84870130235.
A fresh DOM and screenshot consistently showed empty personality.md,
Version 1 and no comments. An earlier screenshot caught the folder transition;
it remains local and is not presented as the final file.
See the [actual answer](evidence/context-60a-answer.jpg) and
[actual opened file](evidence/context-60a-opened-final.jpg).

The ledger records ten chat events, 78,755 input and 2,719 output tokens,
and seven embedding events with 841 input tokens. All recorded token fields
are known. The current repeated message has no new source-message thought row
or capture-ledger event. An older byte-identical request from source44a was
recalled, as an unverified statement. The settled queue, prior source and
content-hash capture logic are consistent with deduplication; this is an
inference, not a separately logged duplicate receipt. Do not claim that the
current exact text was absent from context, or that the old request proves
an earlier completed action. The [curated audit](context-60a.json) keeps these
observations separate.

No controlled timing comparison is claimed against source44a: inference
concurrency and accumulated memory differed. The full study's zero-harm
criterion still fails; small-reader and unseen benefit remain unproven.
Shared-room browser admission remains unverified.

After verification, the UI had zero active runs and jobs. Only the owned API
and Vite services were stopped, with zero remaining UI listeners. Complete
post-verification UI/check snapshots and verified table-of-contents files
remain private outside Git; no restore is claimed. The original learning
database and its failures/grades/ledgers remain unchanged. Production
Remember stays disabled and learning_outbox is retained.
