# Memory recall benchmark

Measures whether the memory a run needs comes back, and how much else comes
with it, as a team's store grows. It drives the two real searches with one
labelled corpus: Nessie's thought search (`match_thoughts_in_scopes` through
`@nessie/retrieval`) and the memory service's `LearningSearch`. It then puts
both results through the real `packMemorySection` to see what reaches the
prompt.

It is request-only and machine-only: it never runs in CI and its report is its
surface. The [learning evaluation](agent-learning-evaluation.md) asks a
different question, whether an agent does later tasks better. The ranking
property this benchmark found broken is pinned by an ordinary database test,
`worker/test/db/thought-recall-ranking.test.ts`.

## What it measures

| Measure | Meaning |
| --- | --- |
| Right one first, in top 3, in top 5 | The memory the prompt needs, within the five that automatic recall keeps |
| Noise kept | Of those five, how many the prompt does not need |
| Wrong answer kept, wrong answer first | Another client's rule or a replaced process came back, or came back ahead of the right one |
| Prompts nothing answers | What recall returns for "thanks!" and for a question about a client the store does not hold. The right answer is nothing |
| Processes that changed | Whether the current version is found, and whether a replaced one comes with it |
| What reaches the prompt | Tokens, entries and noise share of the packed block at the 240, 480 and 900 token budgets |
| Similarity | Cosine of wanted memories against the nearest memory of a prompt nothing answers: what a floor could separate |
| Latency | Median and 95th percentile of one search |

## The corpus

`worker/test-harness/recall-benchmark/corpus/` holds the labelled sets. Every
question names the memories that should come back (`relevant`), related ones
that do no harm (`acceptable`) and wrong answers (`harmful`). Anything else
returned is noise.

| File | What | Size |
| --- | --- | --- |
| `matrix.json` | Look-alikes: the same kind of fact for six clients, six services, five projects and so on. Each is right for its own questions and wrong for the others' | 43 memories, 129 questions |
| `changes.json` | Processes and facts that changed, oldest to newest. A question about now wants the newest only; a history question wants the chain | 34 memories, 48 questions |
| `singles.json` | One right memory beside close neighbours: paraphrases with no shared word, ticket and error codes, opposite rules, other languages, misspellings | 66 memories, 62 questions |
| `no-answer.json` | Prompts nothing answers: 30 unrelated, 30 in the store's own vocabulary about things it does not hold | 60 prompts |
| `filler.ts` | Generated filler, seeded. About half uses the labelled sets' vocabulary about other clients, services and people | up to 20,000 |

The labelled memories are present at every store size; filler grows the store
around them. Each size runs twice: `raw`, where every version of a changed
memory is live, and `resolved`, where only the newest is.

## Running it

It needs a dedicated Postgres with pgvector, an embedding endpoint and a
checkout of remember.ninja. Keep the output directory outside the checkout.

```
cd worker
pnpm bench:recall export --out <dir> --filler 20000
pnpm bench:recall embed --out <dir> --sizes 20000 \
  --ollama-url http://127.0.0.1:11434 --ollama-model <embedding model>
DATABASE_URL=<migrated Nessie database> \
  pnpm bench:recall thoughts --out <dir> --sizes 300,1000,3000,10000,20000
```

Then, in remember.ninja (its `docs/learning-registry.md` → "Measuring recall"):

```
REMEMBER_TEST_DATABASE_URL=postgresql://…/remember_learning \
  node packages/api/dist/test/recall-benchmark-runner.js \
  --dataset <dir> --embeddings <dir>/embeddings-<model>.jsonl \
  --sizes 300,1000,3000,10000,20000
```

and back in Nessie:

```
pnpm bench:recall report --out <dir>
```

`embed --jina-key-file <file>` embeds with `jina-embeddings-v3` as production
does: no task for Nessie's thoughts, the passage and query tasks for the memory
service (pass `--asymmetric` to its runner). `thoughts --same-age` files every
memory on one day, the control for the recency term. The memory service's
`--text-only` asks with no question vector, as a service without an embedder
does. Embeddings are cached in the output directory, so engine runs and
re-scoring make no model call.

The report is `report.md` beside `report.json`. "What a floor would do" ranks
by cosine alone and applies a floor and a margin the engines do not have, to
show what such a rule would keep and drop.

## Results of 10 November 2026

One run on Minis: pgvector pg16 in Docker, `qwen3-embedding` 0.6B (Q8, Ollama
on Maxis) standing in for `jina-embeddings-v3`, 143 labelled memories, 299
prompts per size. Read the absolute similarity values as this model's; the
ranking and scaling results do not depend on them.

### The right memory, in the five kept

| Search | 300 | 1,000 | 3,000 | 10,000 | 20,000 |
| --- | --- | --- | --- | --- | --- |
| Thoughts as shipped: first | 35% | 42% | 40% | 33% | 33% |
| Thoughts as shipped: in top 5 | 65% | 72% | 69% | 62% | 59% |
| Thoughts, bounded recency: first | 76% | 74% | 71% | 65% | 64% |
| Thoughts, bounded recency: in top 5 | 93% | 87% | 83% | 81% | 78% |
| Memory service with vectors: first | 76% | 74% | 71% | 70% | 68% |
| Memory service with vectors: in top 5 | 92% | 90% | 86% | 83% | 82% |
| Memory service, text only: first | 58% | 57% | 53% | 51% | 48% |
| Memory service, text only: in top 5 | 86% | 84% | 82% | 78% | 76% |

By kind of prompt at 10,000 memories, in top 5, with vectors: a direct question
97%, a paraphrase 87%, a task that does not ask the question ("Draft the
project timeline for the client") 70%, a prompt in another language 63%. Text
only finds no misspelt prompt and a quarter of the other-language ones.

### Noise

Both searches return five memories for every prompt, including "thanks!" and a
question about a client the store does not hold. Of five kept, 3.9 to 4.4 are
not what the prompt needs, at every size.

### What reaches the prompt

| Budget | Tokens | Entries | Right one in the block | Noise share | Tokens for a prompt nothing answers |
| --- | --- | --- | --- | --- | --- |
| 240 | 225 | 5.4 | 71% | 85% | 217 to 226 |
| 480 and 900 | 350 | 8.5 | 87% | 88% | 329 to 349 |

At 10,000 memories, as shipped. The block is bounded: five thoughts and the
learned entries that are not the same memory again come to about 350 tokens,
so the 900 budget is never filled. Its size does not grow with the store. Most
of it is noise, and it costs the same for a prompt that needs no memory.

### Processes that changed

With both versions stored, the memory service returns the replaced version in
its five for 84% to 94% of questions about the current process, and first for
25% to 34%. Thought search as shipped returned it for 13% to 16%, because the
recency term buried anything old; with bounded recency it returns it for
75% to 94% and first for 25% to 28%. With only the newest version
stored neither returns a replaced one, and neither can answer a question about
how it used to be.

The rule that replaces a memory without a model call (`decideMemoryMerge`:
nearest neighbour, cosine 0.85 or more, same kind and subject) would fire for
1 of the 18 changes: the median similarity of a new version to the one it
replaces is 0.77. The extraction model may name what a memory replaces only
for a procedure, template or example.

### Similarity

| | Thoughts at 10,000 | Memory service at 10,000 |
| --- | --- | --- |
| Wanted memory: 5th percentile, median | 0.55, 0.69 | 0.54, 0.68 |
| Unrelated prompt, nearest memory: median, 95th percentile | 0.49, 0.61 | 0.46, 0.58 |
| Look-alike prompt, nearest memory: median, 95th percentile | 0.68, 0.76 | 0.66, 0.73 |

A floor of 0.55 on this model keeps the right memory in the five for 75% of
questions against 78% with no floor, and cuts what an unrelated prompt gets
from 5 memories to about 1. It cannot separate a look-alike: a question about
an unknown client is as close to another client's memory as a real question is
to its answer.

### Latency

| Median, ms | 300 | 3,000 | 10,000 | 20,000 |
| --- | --- | --- | --- | --- |
| Thoughts | 10 | 52 | 197 | 331 |
| Memory service | 9 | 33 | 180 | 308 |
| Memory service before its JIT change | 6 | 1,329 | not run | not run |

Both scan every memory of the team. `LEARNED_RECALL_BUDGET_MS` is 800.

## Results with jina-embeddings-v3, 10 November 2026

The same corpus and runners on production's embedding model: Nessie's thoughts
embedded with no task, the memory service with Jina's passage and query tasks.
Thought search includes the bounded-recency fix.

| Right memory, in the five kept | 300 | 1,000 | 3,000 | 10,000 | 20,000 |
| --- | --- | --- | --- | --- | --- |
| Thought search | 96% | 93% | 89% | 85% | 83% |
| Memory service, with vectors | 94% | 91% | 88% | 87% | 86% |
| Memory service, text only | 86% | 84% | 82% | 78% | 76% |

**Thought floor.** With a floor applied to the five recalled thoughts, as
`packMemorySection` applies it:

| Floor | Right one kept, 10,000 | Noise kept | Unrelated prompt keeps | Look-alike prompt keeps |
| --- | --- | --- | --- | --- |
| none | 85% | 4.0 | 5.0 | 5.0 |
| 0.60 | 82% | 3.4 | 0.3 | 4.6 |
| 0.65 | 75% | 2.0 | 0.1 | 3.5 |

0.60 is set for `jina-embeddings-v3` (`THOUGHT_FLOORS`). Wanted memories sit
at a cosine of 0.61 (5th percentile) to 0.74 (median); the nearest memory to an
unrelated prompt at 0.52 (median) to 0.63 (95th percentile). A look-alike
prompt's nearest is 0.69, as close as a real answer, so no floor removes it.

**Memory service.** Its passage and query vectors sit lower: wanted memories at
0.39 to 0.62, an unrelated prompt's nearest at 0.24. Its existing 0.3 floor on
the vector arm already keeps unrelated prompts out of that arm. What still
comes back for them, 3.3 memories on average at 10,000, comes from the text
arm, which matches any shared word. Raising the vector floor does not reach it;
the text arm needs its own rule. Not changed here.

**Latency.** The memory service's median search was 271 ms at 10,000 memories
and 604 ms at 20,000 (p95 912 ms, over Nessie's 800 ms wait). A team past about
10,000 learned memories needs a vector index there.

**Changed processes.** With Jina, the no-model replacement rule
(`decideMemoryMerge`) would fire for 6 of the 18 changes, against 1 with the
stand-in: the median similarity of a new version to the old one is 0.83.

## The relevance judge

Automatic recall's judge ([agent memories](../standards/agent-memories.md) →
"The relevance judge") is measured over the engine runs already stored. It
needs no database:

```
pnpm bench:recall judge --out <dir> --sizes 10000,20000   --ledger-url <the installation's Ledger model URL> --ledger-key-file <file>
pnpm bench:recall report --out <dir>
```

`judge` asks the real `gateRecall`, on Ledger's Jev route, about the
candidates each run returned: twice what recall keeps, thoughts under their
floor left out, as recall hands them over. Every probability is kept under
`<dir>/judged`, and a finished run is not asked again. The key needs the
`vercel` service's `evaluate` endpoint with `typesafe-ai/jev`.
`--stores raw,resolved` judges both stores (`raw` alone by default),
`--concurrency` sets how many prompts are asked at once (4), and
`--timeout-ms` waits longer than recall's 1.5 s, to read Jev's latency
rather than its timeouts. `report` then adds "With the relevance judge": what
recall keeps with no judge and at bars of 0.80, 0.90 and 0.95, and how often
and how fast Jev answered.

What the stored runs say about depth, before any judge (11 November 2026,
`jina-embeddings-v3`, 20,000 memories, the memory service on its vector index):

| Search | Right memory in 5 | In 10 | In 15 |
| --- | --- | --- | --- |
| Memory service | 86% | 90% | 92% |
| Thoughts above the 0.60 floor | 82% | 85% | 86% |

Ten candidates hold most of what fifteen do, for two thirds of the questions
asked of Jev. A judge that chose perfectly among them would find the right
memory for 90% of prompts instead of 86% and keep no noise. Jev's own answers
on this corpus are not measured yet: run the stage and add its tables here
before changing `RECALL_GATE_MINIMUM_PROBABILITY`, `RECALL_GATE_DEPTH` or
`RECALL_GATE_TIMEOUT_MS`.

## What the results changed

- **Recency is a bounded prior** (`20261110190000_thought_recall_bounded_recency`).
  It was added to the fused score at up to 0.01, where the best rank scores
  1/61 and the fifth 1/65, so a recent memory at semantic rank forty outranked
  last year's exact answer. With every memory the same age the right one came
  first for 64% to 74% of questions instead of 33% to 42%. It now multiplies
  the score by between 0.95 and 1, which moves a memory by three places at
  most. The weight was swept: 3%, 5%, 8% and 12%
  put the right memory first for 66%, 65%, 60% and 54% of questions at 10,000,
  and a replaced version first for 47%, 28%, 28% and 25%.
- **Recall keeps the search's order** (`searchThoughtCandidatesInScopes`). The
  wrapper joined the ranked rows back to `thoughts` with no `ORDER BY`, and
  recall keeps the first five rows it is given. The benchmark's runs came back
  in rank order; the two-memory ranking test did not, four times in six,
  because the planner joins a small table differently. A team with few
  memories was the one exposed.
- **A floor reads cosine** (`memoryIndexEntry`). A thought floor would have
  been compared with the fused rank score, which is 0.03 at best.
- **A thought floor, per embedding model** (`THOUGHT_FLOORS`): 0.60 for
  `jina-embeddings-v3`, measured above. A model the benchmark has not measured
  has no floor; measure it before adding one.
- **The memory service** switched PostgreSQL's JIT off for its search and its
  deploy can install an embedding key (remember.ninja#30).

## Limits

- The first results above used a stand-in model; the Jina section supersedes
  them where they differ.
- One room of one team: access rules decide nothing here. The gating suites
  cover them.
- Learned procedures, their index lines and `PROCEDURE_INDEX_FLOOR` are not in
  the corpus; every memory is descriptive.
- Document search and message search fuse in `packages/retrieval/src/fusion.ts`
  with the same added recency term and were not measured.
- The corpus is English with a few Czech, German and Spanish prompts.
- Every prompt stands alone. None is a follow-up whose subject is in an earlier
  turn, so the judge's reading of the conversation is not exercised.
