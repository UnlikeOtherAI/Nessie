# R23 rank-depth and no-answer diagnosis

The bounded 3,000-row Thought receipts explain a narrow retrieval failure and a
larger abstention gap. Additional depth can recover some buried ranks in the
saved candidates. It adds evidence-free context on every negative prompt.
Neither widening automatic recall nor changing its cutoff is supported by
these measurements.

## Why five raw losses landed at six

All five required facts kept identical cosine scores when the store grew.
Cached no-task Jina vectors show that two to four new filler memories passed
each wanted fact on cosine alone. All five targets and their 25 higher-ranked
neighbors had no PostgreSQL lexical match. The exact query-level differences
below refer to this single synthetic room with the same readable pool.

| Query | Fused rank, 1k → 3k | Cached semantic rank, 1k → 3k | New filler above in fused ranking | Wanted cosine |
| --- | ---: | ---: | ---: | ---: |
| Payments on-call | 3 → 6 | 3 → 5 | 3 | 0.68627 |
| Identity on-call | 4 → 6 | 4 → 6 | 2 | 0.69108 |
| Case-study consent | 4 → 6 | 5 → 7 | 2 | 0.54468 |
| Quiet-hours exception | 2 → 6 | 2 → 6 | 4 | 0.68152 |
| Date format | 4 → 6 | 4 → 6 | 2 | 0.61532 |

For Payments on-call, two added fillers outranked the wanted fact semantically.
A third (28 days old) had weaker cosine, 0.67541, but passed the 182-day
wanted fact after bounded recency. Using the fixture ages, semantic ranks
six and five, neutral use priors, and the shipped rank formula gives
approximately 0.014986 for the filler and 0.014888 for the wanted fact.
The other four losses need no lexical explanation. The aging prior and
lexical arm still matter to other prompts.

The raw receipts keep the final 15 ranked IDs, their cosine and a lexical
match annotation. They omit the precise semantic and lexical candidate lists,
their arm ranks, exact recency timestamps and final fused score. Cached
semantic ranks here were computed offline over the full frozen vectors. A
returned-row lexical annotation describes the underlying text match. It
does not establish inclusion in the limited lexical arm. No production
ranking or receipt schema changed.

## No-answer is the larger gap

At nominal 3,000 raw, all 30 unrelated and all 30 look-alike negatives returned
five rows. All 300 negative slots were noise and had zero lexical matches.
The maximum cosine among each negative prompt's returned five ranged
0.363–0.652 (median 0.502) for unrelated negatives, and 0.602–0.830
(median 0.686) for look-alike negatives. The look-alike range includes
four of the five rank-six targets above. The existing Jina floor separates
most unrelated prompts while retaining all 30 look-alike negatives in raw.

The deliberate `memory_search` tool defaults to five and accepts a caller
limit up to 20. A higher requested limit also changes the underlying candidate
pool depth and can change the fused ranking, so the six- and ten-row prefixes
below are sensitivity measurements on fixed receipts only. The automatic
thought floor row applies the shipped 0.60 floor to the five ranked slots. It
does not score keyed standing facts, the surrounding prompt, or reader use.

| Raw 3,000 projection | Current hit / 265 | Relevant pairs including history | Harmful entries | Noise entries / slots | Empty unrelated / 30 | Empty look-alike / 30 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Observed five | 201 | 234 | 45 | 1,434 / 1,705 | 0 | 0 |
| First six of the same receipts | 206 | 239 | 45 | 1,770 / 2,046 | 0 | 0 |
| First ten of the same receipts | 208 | 241 | 49 | 3,129 / 3,410 | 0 | 0 |
| Five with the production thought floor | 194 | 225 | 42 | 1,029 / 1,290 | 27 | 0 |
| Five restricted to lexical matches, diagnostic only | 38 | 41 | 4 | 13 / 54 | 30 | 30 |

The sixth slot adds five applicable memory entries and 336 noise entries,
including 60 additional entries on no-answer prompts. The resolved condition
had the same 5/336 tradeoff at six and zero added harmful entries. At ten,
raw adds four harmful entries and resolved adds three. A mandatory lexical
match could empty all negatives within these five, while losing 163 current
hits and all complete raw history hits. This is a diagnostic restriction.
An actual lexical-only query uses a separate candidate set.

Two observations would discriminate the remaining explanations before any
tuning. Capture authorized semantic and lexical arm ranks, scores and
candidate cutoffs alongside the final fused positions, so an apparent lexical
miss can be separated from a cutoff. On separately authored and frozen
histories, record deliberate-search availability and its resulting task
evidence for unchanged query versus a reader reformulation that preserves
known entity and scope. Include true missing entity, exact traceable facts,
paraphrases and exceptions. That isolates a better query from simply returning
more rows. This previously exposed corpus cannot validate a new abstention
decision or a reranking policy.

To reproduce the offline arithmetic, run:

    node worker/test-harness/recall-benchmark/audit-rank-depth.mjs <bounded-r23-directory>

The script reads only the synthetic corpus, cached vectors and completed
thought receipts. It neither reruns a search nor writes the fixtures.
