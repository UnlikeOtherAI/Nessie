# Standing-fact selection from cached Jina vectors

## Frozen protocol

Reuse the 341-query, one-person Jina corpus and the 1,000-memory thought
receipts in both raw and resolved states. The production reference keeps the
original top five, 0.60 Jina thought floor, keyed standing facts, and the
480-estimated-token pack budget. Report this reference as a bridge to the
earlier ablation. The primary matched comparison removes filler from the
original five in every arm, without backfill. The resulting replay evaluates
packing and fact selection with fixed observed ranks. A fresh search over only
labelled memories could produce different ranked candidates.

Compare three arms on the matched inputs:

1. Keep the production ordering and offer every admitted live standing fact.
2. Offer up to three admitted live standing facts by descending Jina cosine.
   Break ties by the keyed read's newest-first order and then stable memory ID.
   Both sides use Nessie's cached no-task vectors. Keep only scores at or above
   the selected threshold, offering no standing fact when none qualifies.
   Keep ranked entries and their 0.60 floor identical across arms.
3. Always abstain from the standing-fact channel and keep ranked recall.

Candidates come only from the standing facts admitted by the synthetic room's
keyed read. Use the existing corpus marker and verified standing count as its
manifest. In the resolved state exclude retired versions. This synthetic
receipt exercises one room, team and person. It cannot qualify admission in
other audiences or detect visibility leakage.

Use the prior deterministic cluster split. The same bank was already exposed
by the earlier ablation, so this is a preregistered exploratory test. Do not
claim a blind or confirmatory held-out result. Test thresholds 0.45, 0.50,
0.55 and 0.60 on development only. Choose the threshold with the fewest lost
available baseline evidence pairs across raw and resolved, then fewest added
harmful pairs, then largest reduction in noise entries, then lowest threshold
for a deterministic final tie. Freeze the selected threshold before scoring
the previously exposed reserved families. The 60 negative queries are reserved
and cannot enter tuning.

At 480 estimated tokens, require at least 20% fewer noise entries, no lost
baseline evidence, and no newly included harmful query–entry pair in each
reserved store state. Report absolute label coverage, misses, losses, gains
and harms, including results for buried clues, rule exceptions and lifecycle
prompts. Distinguish wanted IDs unavailable in the store, unlabelled/no-answer
prompts, missing ranked or packed observations, and explicit empty context.
For each query report both arms' relevant, harmful and noisy deliveries and
the difference. Report zero context separately for the standing channel and
for the complete packed block on unrelated and look-alike negatives. An empty
block on an answerable request can lose evidence. The replay observes whole
blocks with a token estimate. Agent use, answer quality and exact G4 remain
unmeasured.

## Exploratory results

**Reject the three-fact cosine selector for rollout.** It removed 71–72% of
noisy entries, but each store lost four applicable buried evidence pairs. Four
other buried pairs were gained, masking the loss in the aggregate. The result
failed the frozen evidence guard in both store states.

### Development threshold selection

The 158 development prompts are repeated across the two store states. Counts
are query–entry pairs or entries summed across those two conditions.

| Minimum cosine | Lost evidence pairs | Added harmful pairs | Noise entries removed |
| ---: | ---: | ---: | ---: |
| **0.45** | **20** | **0** | **2,044** |
| 0.50 | 30 | 0 | 2,452 |
| 0.55 | 30 | 0 | 2,670 |
| 0.60 | 30 | 0 | 2,709 |

### Previously exposed reserved comparison

Each state replays 183 matched prompts. Available evidence is 132 pairs in the
raw store and 123 in the resolved store. Nine historical versions needed by
resolved-store prompts were unavailable. All 123 answerable prompts had frozen
labels. The 60 negative prompts intentionally label no relevant evidence.
There were zero missing ranked or packed observations.

| Store | Arm | Noise entries | Evidence kept / available | Missed pairs | Lost / gained against matched baseline | Harmful entries | Added harmful pairs | Total estimated block tokens |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Raw | Original production reference | 1,842 | 110 / 132 | 22 | 0 / 0 | 20 | 0 | 84,666 |
| Raw | Matched baseline | 1,761 | 110 / 132 | 22 | — | 20 | — | 84,499 |
| Raw | Cosine selector | 515 | 110 / 132 | 22 | 4 / 4 | 20 | 0 | 28,987 |
| Raw | Standing abstain | 154 | 101 / 132 | 31 | 9 / 0 | 20 | 0 | 12,216 |
| Resolved | Original production reference | 1,842 | 101 / 123 | 22 | 0 / 0 | 6 | 0 | 84,672 |
| Resolved | Matched baseline | 1,757 | 101 / 123 | 22 | — | 6 | — | 84,463 |
| Resolved | Cosine selector | 492 | 101 / 123 | 22 | 4 / 4 | 6 | 0 | 27,930 |
| Resolved | Standing abstain | 132 | 92 / 123 | 31 | 9 / 0 | 6 | 0 | 11,224 |

For both states the four losses were `clue/colour-blind#1`,
`clue/colour-blind#2`, `clue/moving#1`, and `clue/moving#2`. The gains were
`clue/linux-laptop#0` and all three `clue/dpo` requests. The baseline and
selector each delivered 10 of the 21 available buried prompt–fact pairs.
Look-alike distractors kept 51 pairs, rule exceptions kept four, and current
corrections kept six in both states. Current-process task prompts each kept
seven. Historical prompts kept 17 pairs raw and eight resolved in both the
baseline and selector. The same labelled harmful entries survived in every
matched arm.

| Negative group | Store | Arm | No keyed fact in block / 30 | Entire block empty / 30 |
| --- | --- | --- | ---: | ---: |
| Unrelated | Both | Matched baseline | 0 | 0 |
| Unrelated | Both | Cosine selector | 20 | 20 |
| Unrelated | Both | Standing abstain | 30 | 29 |
| Look-alike | Both | Matched baseline | 0 | 0 |
| Look-alike | Both | Cosine selector | 3 | 2 |
| Look-alike | Raw | Standing abstain | 30 | 13 |
| Look-alike | Resolved | Standing abstain | 30 | 14 |

This comparison shows which prompt–fact pairs a small cosine-gated list swaps.
It does not establish equivalent grounding, especially for facts whose
relevance depends on an indirect consequence. No model saw these blocks.

### Reproduction

From the repository root with the benchmark dependencies installed:

    pnpm --filter @nessie/worker exec tsx test-harness/recall-benchmark/run-standing-selector.ts <frozen-benchmark-directory>
    node --test worker/test-harness/recall-benchmark/standing-selector.test.mjs

The runner reads the corpus, embedding manifest and cache, and the two
1,000-memory thought receipts. It aborts on missing observations or required
vectors. Its JSON output lists both arms' deliveries and matched differences
for every reserved query. Maxis ran from existing source and cache using the
locked budget selector. No provider, database, or product runtime changes
were needed.
