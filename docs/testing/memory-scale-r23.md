# R23 store scale, latency and cost

## Status

The current 341-query Jina corpus has compatible bounded Thought search
receipts through nominal 3,000. Qualification at 10,000 and 20,000 and
full-path cost remain open.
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
