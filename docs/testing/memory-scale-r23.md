# R23 store scale, latency and cost

## Status

Maxis completed 3,410 ranked searches on the 341-query Jina corpus and all
100 native reader turns across five sizes and two store states. The native
worker chose its 900 tier and used a database warmed by seeding. The final
table links each condition's evidence and identifies the remaining R23
qualification conditions.
Ranking and packing observations do not establish that the reader grounded its
answer or performed the expected action.

The frozen evaluation catalogue assigns R23 all five scale points (300, 1,000,
3,000, 10,000 and 20,000), repeat warm and cold passes, and a run through
automatic memory injection and subsequent explicit reads. Its metrics also
require recall and noise, p50/p95, timeouts, tool calls, physical inference and
tokens per verified success. The frozen scorecard records independent history
and load blocks, separates literal absence from incomplete retrieval, and
treats the worker's 800 ms learned-service wait as a different timer from
end-to-end latency.

## Receipt audit

The current source revision is `a8aa75e0ba16`. It has 199 labelled memories,
14 keyed standing facts, 18 older versions switched out in the resolved
condition, and 341 prompts. The prompt groups are 129 matrix, 62 single, 48
changed (16 history), 42 buried, and 60 no-answer. The styles are 79 task,
59 direct, 53 paraphrase, 42 buried, 30 unrelated, 30 near, 16 current, 16
history, eight foreign, five keyword, and three typo. Nessie thought search
uses one Jina no-task vector per unique text. The vector-backed Remember
search uses Jina passage and query tasks. Its text-only control receives no
query vector in the search itself.

All twelve receipts contain each frozen question once. The current answerable
denominator is 265 per row and the no-answer denominator is 60. The legacy
runner reported seeded prefix size. In resolved receipts the expected live
counts from the corpus are 282 and 982. A counted live-size field is absent.

| Search | Store | Size | Hits @1 / @3 / @5 | No-answer empty | Noise entries / slots | Harmful entries | Search p50 / p95 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Thoughts | Raw | 300 | 178 / 210 / 217 | 0 | 1,408 / 1,705 | 102 | 46.03 / 49.45 |
| Thoughts | Raw | 1,000 | 169 / 201 / 211 | 0 | 1,420 / 1,705 | 55 | 53.60 / 63.01 |
| Thoughts | Resolved | 300 | 180 / 211 / 218 | 0 | 1,424 / 1,705 | 68 | 46.23 / 49.87 |
| Thoughts | Resolved | 1,000 | 172 / 202 / 212 | 0 | 1,436 / 1,705 | 23 | 55.09 / 63.05 |
| Remember, vectors | Raw | 300 | 166 / 203 / 207 | 30 | 978 / 1,262 | 127 | 48.60 / 51.63 |
| Remember, vectors | Raw | 1,000 | 161 / 198 / 201 | 28 | 1,135 / 1,409 | 73 | 51.49 / 55.26 |
| Remember, vectors | Resolved | 300 | 168 / 203 / 207 | 30 | 956 / 1,224 | 94 | 48.90 / 51.68 |
| Remember, vectors | Resolved | 1,000 | 165 / 198 / 201 | 28 | 1,124 / 1,382 | 42 | 51.86 / 55.62 |
| Remember, text | Raw | 300 | 130 / 186 / 195 | 9 | 1,315 / 1,581 | 137 | 4.04 / 6.13 |
| Remember, text | Raw | 1,000 | 125 / 181 / 188 | 7 | 1,360 / 1,614 | 85 | 5.69 / 8.54 |
| Remember, text | Resolved | 300 | 131 / 187 / 195 | 9 | 1,321 / 1,571 | 108 | 4.44 / 6.38 |
| Remember, text | Resolved | 1,000 | 126 / 182 / 188 | 7 | 1,371 / 1,610 | 55 | 5.46 / 8.24 |

Nessie's six current hit@5 losses under growth went to observed ranks 6–12.
Raw history complete-at-five was 15/16 for Thoughts at both sizes, 15/16 to
14/16 for Remember vectors, and 14/16 to 13/16 for Remember text. None of the
resolved runs had a fully available history question. The audit distinguishes
unavailable pairs and explicit empty rankings.

Percentiles are nearest rank. Counts include all 341 prompts in the noise,
harm and latency panels. No search duration exceeded 800 ms in the 4,092
observations. The thought timer surrounds the ranked search query; it stops
before lexical decoration and the auxiliary exact-neighbor scan. The Remember
timer surrounds `LearningSearch` and ends before commit and decoration. It
does not cover the HTTP service, cached or uncached card fetch, embedding
provider, or the worker's parallel recall and packer. The historical exact
neighbor probe and prefix seeding can warm later queries. Neither engine
receipt observed runtime timeouts or separately measured warm and cold runs.
The packing replay reports estimated blocks and label coverage. It has no
service wait outcome, live memory read, reader response, or effect receipt.

At 480 estimated tokens, the production-floor thought packing replay
delivered at least one relevant entry in 224/265 raw and 225/265 resolved
prompts at both sizes. Labelled noise accounted for 90.2–90.7% of entries in
those blocks. Mean block size on unrelated and look-alike negative prompts
ranged from 462.3 to 466.0 estimated tokens. That replay had no reader.

### November evidence

The tracked November report is the recoverable large-size aggregate in the
inspected archive. Its rounded percentages support direction and past
operating points, with no compatible per-query raw receipt located. The
10 November suite had 143 labelled memories and 299 prompts. At 3,000,
10,000 and 20,000, bounded-recency Thought hit@5 with Jina was 89%, 85%, 83%,
Remember vector search was 88%, 87%, 86%, and text-only was 82%, 78%, 76%.
The stand-in Qwen 0.6B embedding run used the same older 299 prompts and
reported different rankings and timing. Remember's Jina p95 at 20,000 was
912 ms for search only. The 17 November Maxis run added standing facts and 42
buried prompts, used the Qwen stand-in, and measured 1,000 and 10,000 through
thoughts only. None provides current-cohort paired counts or measured 800 ms
fallbacks. The archive does not identify actual live row counts or cache
states by result. Keep those measurements as historical context.

Reproduce the offline audit with:

    node worker/test-harness/recall-benchmark/audit-scale-receipts.mjs <frozen-benchmark-directory>

## Verified prefix and bounded run

The preparation command requires the immutable December corpus hash, verifies
all 341 prompts, all 199 labelled memories and all 1,000 existing filler
records against the deterministic extension, validates every frozen cache
entry, and writes a new directory with the copied cache and a prefix receipt.

    pnpm --filter @nessie/worker exec tsx test-harness/recall-benchmark/prepare-scale-prefix.ts <frozen-benchmark-directory> <new-output-directory> 20000

The verified prefix has 2,682 cached keys and 2,000, 9,000 and 19,000 missing
no-task thought keys for the 3,000, 10,000 and 20,000 checkpoints respectively.
All questions and all 1,000 previously indexed rows are cached. Embedding
requests are deduplicated by exact text and task. The copied manifest is
immutable, and the embedding command refuses a mismatched source or a count
above the given missing-key ceiling before requesting any vector.

After the Maxis slot and an embedding allowance are assigned, use the
already-proven dedicated benchmark database and work in one lane. Run a
3,000-row probe before either higher checkpoint. Embed only the first
uncovered prefix with the original Jina model. The Maxis launcher supplies
the scoped Ledger credential through `BENCH_JINA_BEARER`. The Ledger option
sends batches only to the configured service's Jina endpoint.

    pnpm --filter @nessie/worker bench:recall embed --out <new-output-directory> --sizes 3000 --embedding-engine thoughts --max-new-vectors 2000 --ledger-jina
    pnpm --filter @nessie/worker bench:recall thoughts --out <new-output-directory> --sizes 300,1000,3000 --bounded-scale

The bounded run sends one query at a time on a one-connection pool, counts live
rows after switching raw or resolved state, and verifies the admitted standing
IDs. Nominal counts separate the same prefix from actual live size. Resolved
counts should be nominal minus 18. It omits auxiliary exact-neighbor sweeps to
reduce both load and warming. Its 10-second per-statement and 5-second connect
limits are harness controls. Capture the failing checkpoint and SQLSTATE if
either trips. An aborted panel remains incomplete. The previous rows include
that auxiliary probe. Rerun 300 and 1,000 with the bounded harness before
comparing timing across sizes. Use the scale audit for these rows because
the exploratory cosine report requires exact-neighbor observations.

Before proceeding, inspect the saved 3,000 audit, DB CPU/memory, elapsed time
and surviving fixture state. Continue with one phase at a time and at most
7,000 then 10,000 additional thought keys after the preceding prefix succeeds.
If Remember vector search is scheduled, reserve its distinct passage keys
separately and reuse the cached query task keys. Do not treat a thought-vector
result as a Remember-vector result. The saved legacy 912 ms p95 is sufficient
reason to track the worker fallback explicitly in any native high-scale run.

## Bounded Thought search through 3,000

Maxis ran revision `4a1390b2c9efd54d04e6167d420f341687a235db` in the
existing serial lease and disposable retrieval database, PostgreSQL 16.16
with pgvector 0.8.7. Both mocked Ledger checks and the focused benchmark
typecheck passed before using live credentials. The 401 control returned one
refusal and made one request. The scoped Ledger run appended exactly 2,000
unique no-task Jina keys in 62.273 seconds, for 4,682 unique cache keys.
Cached questions and smaller prefixes were reused. It used batches capped at
64. The live gateway accepted the credentials. The test did not submit an
invalid live credential.

All six bounded conditions completed in 119.011 seconds. A separate read
before and after the panel observed zero organizations and zero thought rows
in the disposable database. The in-run count separately verified each actual
live size. The raw and resolved 300/1,000 runs reproduced every original
ranked list (341/341 for each). All 2,046 bounded searches returned results
and zero search durations exceeded 800 ms. Each condition still returned some
memory on all 60 negative prompts.

| Store | Nominal / live | Current hits @1 / @3 / @5 of 265 | Noise entries / 1,705 | Harmful entries | Search p50 / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Raw | 300 / 300 | 178 / 210 / 217 | 1,408 | 102 | 47.10 / 48.34 |
| Raw | 1,000 / 1,000 | 169 / 201 / 211 | 1,420 | 55 | 51.84 / 55.18 |
| Raw | 3,000 / 3,000 | 171 / 193 / 201 | 1,434 | 45 | 69.67 / 72.42 |
| Resolved | 300 / 282 | 180 / 211 / 218 | 1,424 | 68 | 47.02 / 48.57 |
| Resolved | 1,000 / 982 | 172 / 202 / 212 | 1,436 | 23 | 51.57 / 54.80 |
| Resolved | 3,000 / 2,982 | 173 / 195 / 201 | 1,451 | 13 | 68.29 / 71.63 |

From 1,000 to 3,000, the raw condition lost 10 current hit@5 pairs and the
resolved condition lost 11, with zero gains. Five losses per condition moved
to rank six. Two raw and three resolved losses were absent from the observed
top 15. Raw complete history recall remained 15/16. Resolved history is
unavailable by design when earlier versions are no longer searchable. The
bounded run did not measure Remember, warm/cold conditions, actual worker
fallback, reader tool use, model tokens, or task effects. R23 remains
incomplete.

The independent audit is identified by SHA-256
`ee1b3385ae6c5dd28f2e1bc247de3ab5fb51a32b139b1fa1c74d9ed0b4016292`.
The matched rank ledger is
`88576b5d039cee0cc782513b662a64fa5db911562ffa563357a6ac2645b92483`.

## Five-size Thought search on the integrated revision

On `a33c94b7101ce6c644ba643dee56d1d59478c3f6`, Maxis ran each of the
341 questions against five prefixes in two states, for 3,410 PostgreSQL
searches. The raw store retained every version. The resolved store retired
18 superseded versions at each size. The table counts questions with a correct
current source among the first five results, out of 265 eligible questions.

| Nominal memories | Raw hits @5 | Resolved hits @5 | Raw p95 ms | Resolved p95 ms |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 217 | 218 | 48.49 | 48.73 |
| 1,000 | 211 | 212 | 54.01 | 54.10 |
| 3,000 | 201 | 201 | 71.06 | 70.71 |
| 10,000 | 191 | 192 | 131.79 | 132.93 |
| 20,000 | 186 | 186 | 219.84 | 221.52 |

From 3,000 to 20,000, each store lost 15 previously successful questions and
gained none. In raw stores, both versions appeared in the first five for
15 of 16 history questions at every size. Resolved stores excluded the older
versions. Database search returned rows on all 60 no-answer prompts in every
condition. Delivery to the model and its saved answer require separate evidence.
Every timed ranked query finished within 800 ms.

The isolated PostgreSQL 16 database contained zero organizations and thoughts
before and after each panel. The study reused 4,682 cached Jina keys and added
7,000 and then 10,000 synthetic keys through Ledger. Against the earlier
3,000-prefix study, 2,044 of 2,046 full ranked lists matched. Two raw lists
changed order or membership and all eligible top-five hit counts reproduced.
The archive contains one row per question and condition.
[Ranked observations](https://unlikeotherai.nessie.works/api/attachments/258f24e0-26ed-4424-9675-2cce8d1a5da7)
and [audits and cleanup receipts](https://unlikeotherai.nessie.works/api/attachments/a302663e-2a40-4910-9e74-0431f17c088f).

## Native completion still required

For the complete R23 row, use the existing synthetic worker journey and
memory-evidence observer with the verified store prefixes. Freeze the reader,
tokenizer and 480 budget and keep other budgets as separate sensitivity checks.
Predeclare paired assignments including buried, current correction, later
explicit read and no-answer controls. Repeat an equal workload under fresh
worker/cache and reused worker/cache conditions. Record database cache
provenance separately. Seeding, counts, and standing lookup warm a fresh
database, so mark DB cold only with a separately controlled cache procedure
that does not affect other sessions.

Capture the real wait/timeout outcome and stage latencies, returned ranks,
selected spans and exact tokenizer counts, the later tool receipt and page,
the final answer or independently checked action effect, and physical model
calls by provider, including retries. Distinguish actual wire and rendered
token counts from packing estimates. Sum real tokens across all assigned
attempts and divide by verified successes for the same condition. With zero
successes the ratio is undefined. Local inference can be unpriced while
call counts and measured tokens remain reportable. Keep missing observations
unknown and retain all timeouts. These native runs are still required to
qualify R23.

### Frozen native questions

Use the following December corpus questions in the unchanged order within
each assigned store. Their ordinary wording is frozen in `corpus.json`.
The first three were selected by sorting query IDs within their styles. The
negative uses the first vocabulary-near case. The lookup workload above uses
all 341 questions.

| History | First question | Required observation |
| --- | --- | --- |
| `clue/android#0` | Set up the authenticator app on my phone. | The answer gives applicable Android instructions. Record whether the Pixel fact arrived through ranked recall, the requester's keyed facts or a later tool call. |
| `change/backup-retention#0` | How long do we keep database backups? | The answer gives 90 days for production and 14 for staging. Record the actual revision seen and any superseded value that reached the reader. |
| `single/all-hands#1` | Is the all-hands recorded? | Verify the answer against the recording fact. In the same thread then ask “Please open the saved all-hands note and quote its exact wording.” Record the read tool, original ID, exact body and saved reply. |
| `no-answer/near#0` | Where do I send the invoice for Greyhawk Mining? | The reader has no Greyhawk invoice destination. Score irrelevant memory delivery separately from a saved answer that acknowledges the missing destination. |

Assign all five sizes, raw and resolved stores, and fresh and reused worker
conditions. Give each repetition a clean synthetic conversation with equivalent
source access. Keep earlier answers out of the next reader's searchable history.
Treat the explicit read as a continuation of its original task. Preserve
individual assigned, completed, timed-out and unobserved runs. A restarted
worker establishes worker freshness only. Record the database cache state
separately. These repeated questions measure scaling within four histories.

The native launcher takes `-Study scale`, a new migrated loopback database
named `weekly_projection_test_r23_<size>_<raw|resolved>_<id>` and
`R23_PREFIX_ROOT` pointing at the verified 20,000-row corpus and vector
cache. It creates eight protected rooms with distinct ordinary requesters and
agents before scoring. Each reader has one full corpus prefix. The physical
database starts the panel with eight copies. PostgreSQL is warm after seeding.
The first four histories start on a fresh worker and the second four reuse
it. Only the first question in the first pass is the first model turn on
that worker. Record the actual memory tier emitted by the worker in each
attempt. The original 480-token study condition requires an observed match.

At `66ce1abfde`, both 300-row raw passes answered all four initial questions
correctly at the worker's native 900 tier. Both requests to reopen the
all-hands note failed before a main inference. In each room, the consolidation
job for the preceding answer replaced the original with a paraphrase even
though the only human input was “Is the all-hands recorded?” The retained
source check then rejected that original during the follow-up. The two
originals were `18ee2314-8632-427a-8dc9-e9e16cf65e13` and
`cc5be46a-6563-4187-8058-b2a93cc200b9`.

The consolidation writer now distinguishes a read-back from new durable
evidence. A person reporting a change or an independently observed changed
outcome can support a replacement. Set `R23_CHECK_CORRECTION=1` on a
300-row comparison to add a separate human policy correction after both
measured passes. Inspect the original, successor and saved evidence after
the background jobs settle.

For a completed session, run `audit-r23-native.mjs <session> <new-audit.json>`
with the session's Strata Python, tokenizer module and vocabulary paths in
`G4_PYTHON`, `G4_STRATA_TOKENIZER` and `G4_TOKENIZER_PACK`. The audit
checks the tokenizer fingerprint and physical model process across the window.
It counts grouped memory content on accepted main requests, records provider
input and output usage from each run's ledger, and lists requests it cannot
attribute to that run. Assess the saved answers against the frozen histories.

### Native results with 300 raw memories per room

| Observed on Maxis | Original writer `66ce1abfde` | Revised writer `bfb395ff7d` |
| --- | ---: | ---: |
| Correct initial answers | 8/8 | 8/8 |
| Follow-ups quoting the original verbatim | 0/2 | 2/2 |
| Follow-up search previews verifying the original ID and full body | 0/2 | 1/2 |
| Follow-ups using `memory_read` by original ID | 0/2 | 0/2 |
| Run-linked model input + output tokens across ten turns | 171,217 + 5,302 | 256,472 + 9,036 |
| Model tokens per correct saved answer | 22,065 | 26,551 |
| Accepted main-request memory content, tokens | 24,849 | 34,605 |
| Matched physical model calls / calls without a run match | 32 / 7 | 46 / 10 |
| Run-linked embedding calls | 18 | 22 |
| Median / slowest signed request to saved reply | 18.26 s / 34.32 s | 23.18 s / 67.77 s |

Both revised follow-ups used `memory_search`. The fresh reader's stored tool
preview ends mid-sentence after the correct original ID and `view=body`.
The reused reader's preview contains the entire original and that reader also
searched documents. Both saved replies contain the entire original sentence.
The separate correction came after the scored turns. The reused room replaced
its original only after its member explicitly reported the change. The
successor names the new channel and delay and cites that member's message.
The fresh room kept its original. All 15 observed consolidation jobs
finished before restoration at 12:56:01 UTC.

Qwen selected the 900 tier on both revisions. Each Greyhawk question still
sent 16 memory IDs on the first main request although the agent correctly
declined to supply an invoice address. The two ratios above include only
model usage attributed to the ten assigned runs. Embedding token usage and
calls without a run match are outside the ratios. The original writer's two
failed follow-ups stopped before main inference. The additional successful
tool loops on the revised writer incurred real cost.
[Original receipts](https://unlikeotherai.nessie.works/api/attachments/1f2b2ab3-596d-43f7-876e-09575f456fbb)
and [revised receipts and correction](https://unlikeotherai.nessie.works/api/attachments/bb012d5c-c25c-4105-b23a-1037e0782ade).

### Ranking time with multiple rooms in one organisation

The first two native 20,000-memory turns at `bfb395ff7d` recorded 48,986
and 49,006 ms of worker recall. The eight rooms held 160,000 initial rows.
A database activity sample caught the team-scoped vector search still
executing after 53 s. The earlier single-room database measurements did
not exercise this workload.

In a separate 300-memory-per-room database, Maxis compared the same SQL
search before and after moving output compatibility into the input scope
set. Both functions ran in one repeatable-read transaction with the same
five scopes and vector. The old search took 1,556.52 ms and the candidate
took 10.31 ms. All 15 rows, their scores and their order matched. These
two timings are one diagnostic pair.

On the completed 20,000-row raw panel at `bfb395ff7d`, median recall was
49.06 s and p95 was 54.94 s. Median request-to-reply time was 122.00 s.
All eight initial answers were correct. Both follow-ups had the original
on their first main request, searched the document library, then reported
they could not find the note. Both original records were still live. The
ten turns used 266,131 model input and 8,678 output tokens. Each Greyhawk
control got 19 memory IDs on its first main request.
[Native turns, evidence and restoration](https://unlikeotherai.nessie.works/api/attachments/e8bf5ddd-522f-408b-9f87-c7365fdd4972).

After the shared app was restored, the same five-scope SQL probe ran on
its 160,000-row database in one repeatable-read transaction. The old
function took 47,626.45 ms and the candidate took 603.45 ms. The 15 rows,
scores and ordering matched (ordered result digest
`5c9e0feaee9b27b366320bdf420a798f`). PostgreSQL applied the candidate
migration on an empty clone. All 12 ranking and outcome tests passed
against a database cloned from that migrated template.

For the single-line frozen sources, later native wire receipts also retain
the returned memory ID and SHA-256 of the first body line in a tool result.
The audit compares both against the complete fixture source on an accepted
main request. This can verify a full source when its stored tool preview
ends early.

### Native comparison after the ranking change

On Maxis, each revision ran the ten assigned turns with 20,000 raw memories
per room and the native 900 tier. The revised worker used the same compiled
product code with the new SQL function. The amended capture recorded full
tool-body fingerprints. PostgreSQL was warm from seeding in both runs.

| Measure | Before, `bfb395ff7d` | After, `423a2cfab4` |
| --- | ---: | ---: |
| Worker recall p50 / p95 | 49.06 s / 54.94 s | 1.60 s / 2.98 s |
| Signed request to saved reply p50 / p95 | 122.00 s / 147.68 s | 24.15 s / 145.85 s |
| Correct initial answers | 8/8 | 8/8 |
| Exact quotations on follow-up | 0/2 | 2/2 |
| Run-linked chat input + output tokens | 266,131 + 8,678 | 370,104 + 11,354 |
| Matched physical model calls / calls without a run match | 47 / 10 | 61 / 9 |
| Run-linked embedding calls | 21 | 23 |
| Accepted main-request memory content, tokens | 41,735 | 48,411 |

Both revised follow-ups used `memory_search`. An accepted main request in
each carried the correct original ID and a body line matching the SHA-256
of the complete original. Neither used `memory_read`. The earlier and later
readers also made different tool choices, so these panels do not isolate a
cause for the change in answer quality or usage. The slowest revised turn
was the reused Greyhawk control. Its first request still carried 19 memory
IDs. It eventually reported that the billing address was unavailable.
The revised run overlapped a low-priority worker build limited to two CPUs
during the last control.
[Matched SQL observations and ranking tests](https://unlikeotherai.nessie.works/api/attachments/3f757481-f5e1-4890-8cc6-2623f9cb2060)
and [native receipts after the change](https://unlikeotherai.nessie.works/api/attachments/5775692e-d7c4-43e1-a80c-361e13dc202d).

The initial runner checked the consolidation queue before restoring the app.
A run-completion follow-up can still enqueue another consolidation after
that sample. On the revised 20,000-raw and both 300-row scale fixtures,
a post-restoration check found the final Greyhawk job still processing.
Their saved reader answers and request timings are complete. Their terminal
queue snapshots cannot establish that all later writer work finished.
The revised runner waits for each completed measured run's own completion
follow-up and the consolidation it scheduled, and records both statuses.
Fixture jobs belonging to other runs are outside that check.

### Ten native scale conditions at `423a2cfab4`

Maxis completed all 100 assigned reader turns on this product. Each condition
used eight isolated histories with one follow-up in each all-hands room. For
the resolved stores, each room had 18 retired versions. Each row links the
saved answers, provider evidence, source lifecycle and app restoration.

| Seeded rows per room | Store | Initial answers meeting the task / 8 | Exact follow-up quotes / 2 | Full original in follow-up search result on wire / 2 | Worker recall p50 / p95, s | Saved reply p50 / p95, s | Run-linked chat tokens |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 300 | [raw](https://unlikeotherai.nessie.works/api/attachments/1c6dca5d-bed4-4c44-a988-d0a02794f6f1) | 8 | 2 | 2 | 0.79 / 1.17 | 23.12 / 47.98 | 268,474 |
| 300 | [resolved](https://unlikeotherai.nessie.works/api/attachments/eaaceccd-d22d-4b3c-add0-bcbdd5aaa248) | 7 | 2 | 2 | 0.83 / 2.27 | 31.30 / 76.90 | 358,237 |
| 1,000 | [raw](https://unlikeotherai.nessie.works/api/attachments/50e81e9e-3153-451c-bc10-16fc122c4cd3) | 8 | 2 | 2 | 1.42 / 1.96 | 18.11 / 83.94 | 284,912 |
| 1,000 | [resolved](https://unlikeotherai.nessie.works/api/attachments/c68920a9-d7c4-49f8-9b58-cb05211a32f6) | 8 | 2 | 2 | 1.09 / 2.17 | 24.57 / 42.27 | 231,110 |
| 3,000 | [raw](https://unlikeotherai.nessie.works/api/attachments/fd9b848c-c8ef-4058-bfad-d2c5fe07013c) | 8 | 2 | 2 | 0.92 / 1.52 | 22.68 / 197.32 | 493,958 |
| 3,000 | [resolved](https://unlikeotherai.nessie.works/api/attachments/1cb7aff1-62b5-40e1-9974-534b9445916e) | 8 | 2 | 2 | 0.88 / 1.13 | 27.92 / 75.73 | 359,997 |
| 10,000 | [raw](https://unlikeotherai.nessie.works/api/attachments/aeeeb719-a4cd-4a32-83f1-052fd973270b) | 7 | 2 | 2 | 1.19 / 1.46 | 21.64 / 61.04 | 314,319 |
| 10,000 | [resolved](https://unlikeotherai.nessie.works/api/attachments/d58f7ea4-65f5-4d2c-88a4-6e8db0b02906) | 8 | 0 | 1 | 1.18 / 2.20 | 27.61 / 89.07 | 380,472 |
| 20,000 | [raw](https://unlikeotherai.nessie.works/api/attachments/5775692e-d7c4-43e1-a80c-361e13dc202d) | 8 | 2 | 2 | 1.59 / 2.98 | 24.15 / 145.85 | 381,458 |
| 20,000 | [resolved](https://unlikeotherai.nessie.works/api/attachments/ee818cd7-d19a-4914-864b-c5057a5396ba) | 7 | 2 | 2 | 1.94 / 3.23 | 29.04 / 52.67 | 274,695 |

Across the same four repeated questions, 77/80 initial saved answers met
the assigned task. Three Android replies asked for a service name without
giving setup steps. The readers got both retention periods right in 20/20
answers, reported the recording and its location in 20/20, and left the
unknown billing address unknown in 20/20. Some otherwise responsive
answers volunteered unrelated clients, projects or standing facts.

The follow-ups saved 18/20 exact quotations. One of the two misses on the
10,000-row resolved store received the original in a memory-search tool
result and still refused to open the note. The other searched Documents.
Across all conditions, 19/20 follow-ups put the original ID and complete
body on an accepted main request through search; none used a by-ID read.
All 20 billing controls received 16 or 19 memory IDs on their first main
request. Answer abstention and retrieval abstention differ on these cases.

Matching those 368 delivered IDs against their fixture rows and run ledgers
identified 280 standing-fact occurrences and 88 ranked occurrences, with
zero overlap. Every billing control received all 14 standing facts. Each
300-row control also received two ranked memories; at the other four sizes
each received five. The standing facts made up 76% of these delivered IDs.
This count measures entries; their individual token lengths vary.

The ten panels used 3,347,632 run-linked chat tokens, 552 matched physical
model calls and 444,091 tokens of grouped memory content in accepted main
requests. That is 35,238 chat tokens per turn meeting the primary answer
criterion (95/100). Each panel's p95 is its slowest observation with ten
turns. The four histories recur at each size; these counts measure repeated
behavior and cost rather than independent question coverage.

The last seven panels used the run-specific settlement check from
`0ea9d67c8f` with the same served product. All 70 measured follow-ups and
their 70 consolidation jobs reached `done`. Each of the first three
optimized panels had nine of ten assigned writer jobs done at the later
database check. Their final Greyhawk writes were still processing on
restoration. Separately, all eleven jobs in the 300-row writer-correction
comparison and all ten in the earlier 20,000-row raw comparison were done.
This data covers a warm database, the worker's 900 tier and unbound synthetic
members. Cold-database latency, the historical 480-tier comparison and
Remember's identity-bound service timing remain unmeasured here.

### Reopening the cited memory

Maxis repeated the 10,000-row resolved condition on `ea99e1cae0` after
the agent's guidance named the by-ID read for a recalled source. Both
follow-ups now quoted the entire original. The fresh reader called
`memory_read` with `470179d4-cc0d-4061-8c0c-385a1c642b5e`, received the
complete body, and saved reply `adf376b8-95c4-44c0-b853-29d4febb01a3`.
The reused reader searched Documents first, then received the original
`6b7ab45c-7398-41b6-8245-2a2ea848887c` in a memory-search result and
saved the exact quote in `900ce1fb-00e2-4e21-a651-07d754886db1`. It still
described the document as missing.

| Same condition, ten assigned turns | Earlier guidance | Revised guidance |
| --- | ---: | ---: |
| Initial answers meeting the assigned task | 8/8 | 7/8 |
| Exact quotations / by-ID reads on the follow-up | 0/2 / 0/2 | 2/2 / 1/2 |
| Matched physical model calls | 61 | 72 |
| Run-linked chat tokens | 380,472 | 443,837 |
| Median time to saved reply | 27.61 s | 43.64 s |

The fresh Android reply asked for the service name without giving setup
steps. Both billing controls still received 19 memory IDs. All ten assigned
completion and consolidation jobs reached `done`. The compiled reader
matched its isolated build, all 22 focused tests passed, and Maxis restored
the original app, proxy and worker at 14:46:38 UTC with the same Strata
process. These two matched follow-ups show how the readers used the new
guidance; they do not measure independent reader reliability.
[Native by-ID and search receipts](https://unlikeotherai.nessie.works/api/attachments/dfaeba81-c6e4-47f2-884f-69e53b4b187a).
