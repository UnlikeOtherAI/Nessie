# Frozen Jina packing ablation

## Protocol frozen before scoring

Use the existing 341-query synthetic Jina thought-search receipts from
`a8aa75e0ba16` at store sizes 300 and 1,000, in raw and resolved states. Replay
the production packing function with its Jina floor of 0.60, the original ranked
top five, and the original keyed standing facts. The primary context budget is
480 estimated tokens. Inspect 240 and 900 as sensitivity checks. Each policy
uses the same audience-scoped inputs. The receipts place all queries in one
voice and room, with the standing facts admitted by that person's keyed read.
This replay cannot measure visibility leakage across principals.

The only candidate keeps the original ranked order and raises the floor on
ranked thoughts to the greater of 0.60 and the best finite cosine among the
original five minus 0.10. An absent finite cosine leaves the production floor
unchanged. The production packer still handles null scores, deduplication,
standing facts and the same budget. The 0.10 choice is fixed from the existing
benchmark's exploratory margin grid. Do not tune it on these receipts. The
controls are production-floor top three and production-floor packing with
standing facts removed.

Cluster changes by complete version chain, matrix prompts by topic, singles by
source family, and buried requests by standing fact. Compute SHA-256 over the
cluster key and assign it to development when the first digest byte is below
128, otherwise to held-out. Hold out both negative families in full. Keep all
paraphrases, store states, sizes and budgets for a cluster in its assigned
partition. Use development for wiring checks only. Assess the frozen candidate
on held-out. Do not choose conditions from the held-out rows.

Report label groups separately for unrelated negatives, look-alike negatives,
look-alike distractors, explicit rule exceptions, buried facts, current
corrections, and history. Evidence gains and losses count query and relevant ID
pairs relative to the baseline, excluding facts unavailable in the store.
Wrong answers count labelled harmful entries. Noise counts emitted entries
outside the relevant and acceptable labels. Token estimates are for the entire
packed block. A change in total tokens does not identify how many removed
tokens were irrelevant. There are no exact G4 spans in these artifacts.

To qualify as a follow-up candidate at 480, require at least a 10% reduction in
held-out noise entries in each size and store state, zero missing baseline
evidence, and zero newly delivered harmful entries. Apply the last two guards
to the sensitivity tiers as well. Report individual cases regardless of net
gain. Leave product packing unchanged unless there is separate qualification.

## Held-out result

**Reject the relative floor.** Across the four 480-token replay settings it
removed only 0.2% to 1.7% of labelled noise entries. All four lost relevant
baseline evidence. The 158 development prompts and 183 held-out prompts are
the same across stores and budgets. Each comparison below replays the same
183 held-out prompts, so rows are repeated conditions on one corpus.

| Store | Size | Noise entries, base → margin | Evidence pairs, base → margin | Lost / gained | Harmful entries, base → margin | Added harmful pairs | Mean estimated block tokens, base → margin |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Raw | 300 | 1795 → 1791 | 109 → 101 | 9 / 1 | 28 → 23 | 0 | 463.2 → 464.1 |
| Resolved | 300 | 1792 → 1780 | 100 → 100 | 1 / 1 | 12 → 8 | 0 | 463.0 → 463.1 |
| Raw | 1000 | 1842 → 1818 | 110 → 101 | 9 / 0 | 20 → 19 | 0 | 462.7 → 462.2 |
| Resolved | 1000 | 1842 → 1810 | 101 → 100 | 1 / 0 | 6 → 6 | 0 | 462.7 → 461.6 |

The candidate lost nine evidence pairs in each raw run and one in each resolved
run at both 240 and 900. It gained two in each run at 240 and none at 900. It
introduced zero harmful query–entry pairs in these runs. Some baseline harms
were removed, and other harms remained alongside previously available evidence
that was lost.

### Raw store of 1,000 at 480 estimated tokens

| Held-out family | Prompts | Noise entries, base → margin | Evidence pairs, base → margin | Lost / gained | Harmful entries, base → margin |
| --- | ---: | ---: | ---: | ---: | ---: |
| Unrelated negatives | 30 | 302 → 302 | 0 → 0 | 0 / 0 | 0 → 0 |
| Look-alike negatives | 30 | 332 → 331 | 0 → 0 | 0 / 0 | 0 → 0 |
| Look-alike distractors | 51 | 474 → 459 | 51 → 51 | 0 / 0 | 1 → 1 |
| Explicit rule exceptions | 4 | 40 → 39 | 4 → 4 | 0 / 0 | 0 → 0 |
| Buried facts | 21 | 225 → 220 | 10 → 9 | 1 / 0 | 0 → 0 |
| Current correction | 8 | 82 → 82 | 6 → 4 | 2 / 0 | 8 → 7 |
| Apply current process | 8 | 84 → 84 | 7 → 6 | 1 / 0 | 6 → 6 |
| History | 8 | 72 → 74 | 17 → 12 | 5 / 0 | 0 → 0 |
| Other | 23 | 231 → 227 | 15 → 15 | 0 / 0 | 5 → 5 |

All 60 negative prompts still received a block with the candidate. Standing
facts fill the space freed by ranked thoughts. With 14 facts for one person,
the total block barely changes.

- `clue/android#1` loses the applicable standing fact. Its cosine is 0.711
  and the topical distractor anchors the floor at 0.766. The fact already
  appears in the ranked candidates, so benchmark deduplication leaves it out of
  the separate standing list before the score floor is applied.
- `change/password-rotation#0` loses the current version. The fused search
  ranks it first, with cosine 0.789, but the retired version has cosine 0.930.
  The retired version sets a 0.830 floor and survives. The new rule can
  override rank signals that protect corrections.
- In the same setting, top three removes 50 noise entries and loses four
  evidence pairs. Removing standing facts removes 1,407 noise entries and
  loses nine evidence pairs. All four no-standing control runs lose eight or
  nine evidence pairs. These controls also fail the evidence guard.

### Reproduction

The paired native and Remember rankings also allow the 265 current-answer
questions to be traced from retrieval into the packed block. In the
1,000-record resolved store at 480 tokens, 205 required records arrived
through ranked search and another 17 through keyed standing facts alone.
Of the 43 misses, nine were in the ranked input, 23 were available only as
standing facts and 11 were absent from both inputs. At 900 tokens those
counts were nine, two and 11. This replay measures whether the required
record was present. Answer correctness and the usefulness of its rendered
excerpt need separate observations.

    pnpm --filter @nessie/worker exec tsx test-harness/recall-benchmark/run-source-coverage.ts <frozen-benchmark-directory>

The command verifies the replay against the original packed results for all
three budgets, both store sizes and both correction states. Its output names
the query and required record for each miss.

Run the historical ablation with the packer from its original revision. Later
packers can change the rendered text even when the ranking is identical.
From the repository root with the benchmark dependencies installed:

    pnpm --filter @nessie/worker exec tsx test-harness/recall-benchmark/run-packing-ablation.ts <frozen-benchmark-directory>
    node --test worker/test-harness/recall-benchmark/packing-ablation.test.mjs

The runner asserts that its production-floor baselines match the native
comparison receipt across all sizes, stores, and budgets before returning
query-family deltas and the individual lost and added evidence IDs. It reads no
embedding vectors and writes only to standard output. Maxis ran the replay
offline using the locked budget-selector source and the existing pure token
estimator. No runtime, retrieval, storage or visibility policy changed.

## Complete short facts

Maxis compared the production packer at `d526f1ab27` and `6d72339c58` on
the same 341 questions, two store sizes, two correction states and three
context sizes. All 4,092 prompts kept the same ordered memory IDs. The
composite section stayed within its original limit in every view. Of 1,998 previously clipped entries, 918 were
restored in 850 prompts. The change added 1,753 estimated tokens in total
(0.43 per prompt, at most six). The 360 unrelated and 360 vocabulary-near
prompts used 238 and 126 extra tokens respectively. These figures measure
what the packer renders. They do not measure whether an agent uses a fact.

Of the 918 restored entries, the frozen labels marked 82 as required for the
question, 12 as acceptable alternatives and eight as harmful. The other 816
had none of those labels. These are occurrences over 271 distinct question
and memory pairs. All eight harmful entries had already been selected and
received a longer excerpt. At rank one, 66 of the 72 restorations were
required, four were acceptable and two had none of those labels. Standing
facts accounted for 818 restorations, of which eight were required.

The managed prompt gives each thought its own heading and citation.
At both revisions its block estimates exceeded the composite section's limit
in 930/1,364 small, 1,364/1,364 medium and 534/1,364 large views. The
short-fact change introduced zero new overruns. These figures use the
worker's estimator.

With the selected text and citations held fixed at `6d72339c58`, Maxis
also measured the two standalone headings with the loaded Qwen tokenizer.
Across 45,167 block occurrences (544 distinct texts), the original heading
used 3,121,311 content tokens including the facts and references. The
`Memory:` heading used 2,940,643, saving exactly four tokens per occurrence.
This comparison excludes message envelopes and generation. It measures
the label change alone and does not establish task success.

The compiled worker at `c1f5a65d1c` then packed the original ranked inputs.
All 4,092 ordered selections matched and every previously complete entry
remained complete. The shorter label left room to finish 929 additional
entries: 237 required for the question, 48 acceptable, 40 labelled harmful
and 604 other. Counting those longer excerpts as well, the managed content
used 2,942,197 Qwen tokens, a saving of 179,114 (5.74%) from `6d72339c58`.
The worker's block estimates exceeded the composite limits in 60 small,
306 medium and 16 large views. Those 382 views exceeded the limit by at most
13 estimated tokens. The worker build and 53 focused tests passed on Maxis.
[Selection, tokenizer and build receipts](https://unlikeotherai.nessie.works/api/attachments/d0e49291-9f55-4a48-92d9-6be6cbafdb72)

### Standard scheduled reader

On `70d000ea88` two signed scheduled runs used the standard context strategy.
The first accepted model request carried Acme's correct invoice fact under
`Relevant long-term memories:`. The saved answer gave the invoice address,
required purchase-order subject and 45-day terms. The unrelated Australia
question received no optional memory and its saved answer was “Canberra.”
The Acme run used three main attempts and the Australia run used one.
Their run IDs were `851cd817-267c-4d69-9d3e-0a789c5826bc` and
`2032ac2f-7f02-40c1-b858-f3ae1f120214`. Maxis restored the shared app
at `a8aa75e0ba` with the same model process and tokenizer.

The shorter standalone heading belongs to Agent-managed context. To observe
that path, run a fresh study with `-G5ContextStrategy agent_managed -G5MaxPairs 1`.
Keep the stored run strategy, first accepted heading and saved answers with
that study. The standard run measures the grouped path.

### Agent-managed scheduled reader

Maxis ran that pair on `9da0fafa5b148ea7eca38f00d4a05e4475706861`. Both
stored runs used `agent_managed`. The first accepted request for the invoice
question carried just the Acme thought under `Memory:`, with its original
citation. The saved answer gave the right address, subject requirement and
45-day terms. The unrelated question carried zero optional memories on its
first request. Its saved answer identified Canberra as general knowledge.
The provider made three main attempts for Acme and two for Australia.

| Question | Run | Saved answer |
| --- | --- | --- |
| Acme Freight invoice | `94465bf0-2b19-4405-ae05-58ae3f9ae776` | `513b68fb-a66b-49ef-9de2-70130e3acdc5` |
| Capital of Australia | `4ce555d6-938a-44fe-b3d3-e074675e28d1` | `10a36c82-a4dc-41cd-b875-4cebabae9ad5` |

The Qwen model process stayed loaded. Both API paths and the worker were
healthy on the original `a8aa75e0ba` app at 12:24:58 UTC. Structural receipts
on Maxis live under `%LOCALAPPDATA%/Nessie/AgentEvalEvidence/g5-managed-9da0fafa5b`.
This pair verifies delivery and saved answers. The 5.74% token measurement
comes from the matched 4,092-view replay above.
