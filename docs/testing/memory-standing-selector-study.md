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
