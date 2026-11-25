# Tool routing benchmark

Use [benchmarks.csv](benchmarks.csv) to track case-level results across Nessie commits, model builds and routing policies. Compare arms only when budgets, permissions, failure handling and scoring agree. Each row represents one attempted assignment. The run's JSONL file contains the model timings, tools, arguments, and final answer for each row. All fixtures use invented records. The [November 24 results](2026-11-24.md) report the first Maxis runs. Raw measurements accumulate in [trials.csv](trials.csv).

## Agent base prompt

The [real-conversation benchmark](base-prompt.md) measures the complete first request on Strata, including every advertised tool schema. The [per-run CSV](base-prompt.csv) records model requests, tool receipts, answers, timings and notes by source revision. These runs use the ordinary Nessie chat and worker path on a development installation.

The [wording trial](wording.md) and [matched Inkling comparison](inkling-wording.md) test whether a fresh chat finds the right operation when a person describes the task indirectly or in colloquial Czech. The rows record the tool actually called and whether its result supports the answer. The [recovery plan](../../plans/2026-11-25-tool-discovery-recovery.md) identifies the first changes to test.

The [optional search-word trial](query-hints/README.md) compares five Personal Assistant openings, including a smaller one with full Unslop, using the same eight native tool declarations. It includes the literal prompts and individual chat outcomes.

## Experiments

The main agent receives a user's question about an invoice. In the **direct** arm it can call a record reader. In **worker** it can give a natural-language task to an isolated helper. In **choice** it sees both tools. The helper receives the task the parent actually wrote, a fresh conversation, and the reader. The parent receives the helper's answer. Both use real local chat completions and the fixture executes the model's actual tool calls. Version 1 gives each loop its own five-turn allowance and permits two handoffs. A worker exhausting its allowance terminates the entire trial. Raw arm totals therefore reflect different allowances and failure handling.

The lookup asks for one total. The join requires reading the invoice, following its approval ID, and computing an overage. The withdrawn case has an invoice but its linked approval is unavailable. A separate **classifier** arm asks the model to choose between two tools or to answer ambiguous or none. Candidate definitions, labels, and prompts are fixed. This measures finite-choice generation. Jev's own probability interface requires a separate trial.

The **mixed-staged** arm runs Qwen as parent and Inkling as helper. A single GPU serves the two large profiles in three blocks. Qwen produces the handoff, Inkling executes that actual task, and Qwen receives the actual result to produce its final answer. Each block preserves messages and call IDs. A request for another handoff is a recorded failure under this arm's one-handoff limit. Its rows report active service milliseconds in the notes. End-to-end latency is blank because each trial was suspended while other trials ran and the host switched models.

The **bare-refusal** and **explained-refusal** arms run the withdrawn case directly. The only fixture change is the tool response when the approval has been withdrawn. The second response includes a non-retryable flag and explains why trying another ID cannot establish this approval's limit. Order reverses on the second of three matched pairs.

These are model-and-tool protocol trials. The runner supplies synthetic tool descriptors, finite limits and in-memory handlers. Its handoff omits the production worker's catalogue, authorisation checks, persistence and scheduler. A change to production code alone cannot change this fixture. For a production claim, add a run through the normal Nessie chat and worker entry point and record its handler receipts. The [earlier catalogue experiment](../hermes-strata-2026-11-24/README.md) separately exercised the actual catalogue implementation from each compared revision.

## Reading a row

| Fields | Interpretation |
| --- | --- |
| `run_id`, `case`, `arm`, `repeat` | Unique trial key. A new run ID preserves earlier observations, even on the same commit. |
| `utc`, `nessie_commit`, `fixture_sha` | UTC start, full checked-out Nessie revision and SHA-256 of the experiment source. For staged and feedback runs the hash covers both scripts. |
| `host`, `runtime`, `model`, `model_revision`, `configuration` | Actual model endpoint identity, binary or profile identifiers, and requested generation settings. The host stayed on its selected local route. |
| `passed`, `status` | Frozen answer and tool-evidence check, plus completion or error. A completed response can fail its rubric. An operator-censored attempt has no score. |
| `observed_route`, `main_turns`, `worker_turns` | Whether the helper actually ran and how many physical model requests each role attempted, including unsuccessful requests. |
| `elapsed_ms`, `first_request_ms` | Assignment wall time and elapsed time for the entire first non-streaming completion. These runs did not measure first visible text. |
| `prefill_ms`, `decode_ms`, `cached_tokens` | Sum of the engine's reported prompt-processing time, generation time and cached prompt tokens. Blank means at least one required counter was unavailable. |
| `input_tokens`, `output_tokens`, `missing_usage` | Totals across parent and worker, including the conversation sent again on later calls. A missing receipt leaves totals blank. Partial usage remains in the JSONL. |
| `tool_calls`, `invalid_calls`, `repeated_reads` | Calls requested, malformed/unknown calls, and reads of an ID already requested in the same assignment. Extra valid reads also appear in the trace. These fixtures do not perform writes. |
| `notes` | Changes under test, failures, interruptions and any exception that affects comparison. |

The frozen checker requires the expected record IDs, no invalid calls, and a narrowly formatted factual answer. It can reject a correct answer that mentions the known invoice total while explaining why the approval limit is unavailable. It also rejects an otherwise correct lookup that read the linked approval unnecessarily. Separate answer quality from tool efficiency when interpreting those rows.

The published table also has `answer_correct`, `required_evidence`, `grounded_success` and `answer_review_notes`. Invoice judgments use [answer-review.csv](answer-review.csv), keyed by case and the SHA-256 of the exact reply. An empty final answer fails. Version 1 used one post-run reviewer. All 21 distinct nonempty invoice answers were accepted. The later score can credit final answers even when the trace contains wasted work or a handoff after a terminal refusal. Finite-choice arms use their exact expected label. Censored attempts have blank outcomes.

## Adding a commit

Run from the Nessie checkout with a loopback endpoint or a private SSH forward to the intended host. Record the actual model ID from the endpoint, its model revision or file identifier, the runtime build and active profile. Use a new run ID, a clean product revision, and meaningful notes. Run one writer at a time. Keep the raw receipts alongside the CSV. Preserve failed and interrupted attempts. Blank metrics mean unmeasured. Do not backfill a missing token count with zero.

```sh
python3 docs/testing/tool-routing-benchmark/run.py \
  --url http://127.0.0.1:41388 --run-id my-commit-run-01 --host Maxis \
  --runtime '<installed runtime version>' --model '<served model ID>' \
  --model-revision '<revision or file digest>' --configuration '<profile and settings>' \
  --repeats 3 --notes '<change, cache state and anything unusual>'
python3 docs/testing/tool-routing-benchmark/report.py --by-case
```

The default suite rotates direct, worker and choice order by case and repeat. It uses temperature zero, seed 42, a request to disable thinking, 220 maximum output tokens and a 90-second socket timeout. All repeats share the resident model and its cache. Repeats establish consistency on these wordings. Variation across new people, tasks, wordings and cold starts requires additional labelled cases.

For the refusal comparison, use `feedback.py` with the same model and run metadata and a new run ID. For mixed trials, use `mixed.py open`, `mixed.py work`, and `mixed.py close` with the same state directory, run ID, revision, model pair and repeat count. Point `open` and `close` at the parent and `work` at the helper. The report verifies unique trial keys, joins every receipt to its CSV row, and checks recorded model-call and token totals.

For future decision-making trials, use a new version and freeze its rubric, reporting order and shared budgets before unblinding. Historical rows retain the original scores. The [reviewed protocol](../../plans/2026-11-24-tool-routing-evaluation.md) covers raters, task selection, access changes and production cost.

## Measurements still needed

A production routing decision needs a real Nessie conversation, the user's actual completion time including startup and model swaps, and a receipt proving the intended result. For write-capable tools, check exactly-once effects and authorisation separately. For paid helpers, attribute actual cache-adjusted charges. For local models, measure energy if electricity cost is part of the decision. These timings and token counts do not establish dollar cost. Record cold and warm trials separately and test new wordings before promoting a model preference.

For the model-free control, run `catalogue.py --run-id <new-id> --host <host>` on the machine to measure. It executes the ranker from the checked-out Git commit using Node 24, the same four natural-language requests and the same two candidates as the classifier. The raw trace keeps the ordered hits and the ranker source hash.

After collecting trials, review each new final answer against the fixture facts. Add its exact text, case, UTF-8 SHA-256, 0/1 judgment and reason to `answer-review.csv`. Then run `python3 docs/testing/tool-routing-benchmark/report.py --append-reviewed` and commit the new receipts and rows. It rejects changes to a previously published row, skips new answers awaiting review, and writes nothing when rerun on unchanged input. Use `--joined-csv` for an export including unreviewed rows.
