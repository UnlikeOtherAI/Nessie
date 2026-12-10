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
