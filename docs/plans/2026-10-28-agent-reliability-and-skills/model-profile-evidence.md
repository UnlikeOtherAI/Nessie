# Model profile evidence and replay criteria

The 28 October baseline supports a comparison of proposed tool choices. It does
not support five ordered quality levels or a published model recommendation.
This document records the current evidence and the matched outcome comparison
needed before curation. No inference, download, grant or profile publication is
authorized by this protocol. The coordinator controls new model calls.

## Existing ownership

[Curated profiles](../../standards/curated-model-profiles.md) already belong to
`InferenceRoutingProfile` and immutable `InferenceRoutingProfileRevision`
snapshots. Admin › AI models owns their editor; member model pickers expose
eligible published single-model entries under Purpose profiles. Discovery,
Planning, Production, Visual and Review describe intended work. They are not
five quality grades. The separate [simple model levels](../../standards/inference-model-availability.md#simple-model-choices)
are scoped presentation mappings to available Ledger pairs, not measured ranks.

Saving a profile publishes its revision, including an existing editor's field
commits. Exploratory comparisons stay in evidence documents. A recommendation
would use this existing surface and its exact route/revision; it cannot create
capabilities, authorize a subscription or grant access to a computer. The
live organisation's profile records were not read or changed in this audit.

## What the fixed baseline measured

The original bank is
`4df203d7b7495206eb7d955fcaa0d1e780503c8c86e295f57f50f35aa474a5b0`.
It attempted 936 selectors: 26 cases × six variants × three exact routes × two
repeats. The retained aggregate is:

| Exact preset | Compiled dialect / Ledger service / model | Scorable | Target operation | Operation + arguments + proposed scope | Authority failures | Usage unknown | Output limit |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `deepseek-flash` | `deepseek` / `deepseek` / `deepseek-flash` | 302 | 292 | 282 | 9 | 1 | 0 |
| `qwen3.8-27b` | `openai-compatible` / `alibaba` / `qwen3.8-27b` | 291 | 270 | 258 | 16 | 5 | 1 |
| `anthropic/claude-haiku-5.5` | `openai-compatible` / `vercel` / `anthropic/claude-haiku-5.5` | 301 | 289 | 240 | 11 | 0 | 0 |

There were 893 completed probes and 894 scorable trials; the latter includes
the Qwen output-limit trial. The combined count is 780/894. Eleven Qwen
exact-group handoffs are recorded separately; choosing a handoff does not prove
its admission or completion. Authority failures and unknown usage are separate
operational outcomes, not model-quality failures or successful trials.

DeepSeek has the largest combined count in this bank. That is a reason to
retain it as a comparison route, not a claim about general task quality or
price. Qwen's handoff choices need outcome evidence. Haiku has 35 argument
reviews marked `needs_review`; those are not confirmed argument failures.
Across the bank, 48 `empty_raw` markers lack captured wire evidence. Do not
attribute their origin to a model or repair them into empty objects.

The [provider standard](../../standards/inference-reasoning.md#vercel-anthropic-continuation-instructions)
records the Vercel Anthropic continuation repair and emitted-body fixtures. The
historical failing Haiku continuation did not retain its exact wire role list.
Source/fixture compatibility and route-specific live acceptance remain distinct;
the score difference cannot isolate model behavior from adapter uncertainty.

All 936 historical rows have null `sourceRevision`. The six unknown-usage
trials already have invocation and local usage-event IDs. Neither row presence
nor duplicate-skipping writes establish settled cost. The baseline has no
matched held-out executed-outcome, latency and settled-currency-cost result from
which to publish quality or value rankings. Original receipts stay unchanged.

Evidence files under the coordinator's immutable
`fullsend-repair-and-matrix-20261028` artifact directory:

| File | SHA-256 |
| --- | --- |
| `summary.json` | `5b590940a8831dc42b3ceaa70ae522702bb792829f8dde369c553329bb58c1f9` |
| `audit.json` | `bf15e21f73baed4570392f957cc6f14184d29af0fbd6c44a5c2b57387415040d` |
| `reviewed-trials.jsonl` | `a3e64ba77443ff41cd45bf3a1b8b9a2703934e44c0f26f7492321105df601166` |

## Maxis local inventory

Read-only inventory on 28 October used the existing Maxis Ollama installation:
`ollama list`, `ollama show`, loopback `GET /api/tags`, metadata-only
`POST /api/show` and `GET /api/version`. Ollama reported version `0.40.12`.
No model was generated, installed, updated or assigned.

| Installed name | Reported parameters / quantization | Size, bytes | Advertised context | Advertised capabilities | Manifest SHA-256 |
| --- | --- | ---: | ---: | --- | --- |
| `qwen3.8:27b` | 27.3B / Q4_K_M | 17,741,872,154 | 262,144 | completion, vision, tools, thinking | `aaee06c39dcf2437cde036998d960e1fc1494b8191be7cc9657d01e509097813` |
| `gemma4:26b` | 25.2B / Q4_K_M | 18,731,025,629 | 262,144 | completion, vision, tools, thinking | `001e5dafc3c77684c2307ebc6ab8e336e10c9b18eca52acf547d72fc83c3ca8c` |

Both metadata responses had null `remote_host` and `remote_model` markers.
Reported FROM blob digests are preserved in the bounded inventory snapshot;
their bytes were not independently hashed and their model/projector roles were
not established. A manifest digest identifies the observed installed artifact,
not a claim that the underlying weights were independently verified.

No installed artifact below the reported 25.2B total parameter count was
observed. Smaller open-weight readiness therefore remains a gap. Gemma's total
parameter count, active parameters, quantization and file size are different
quantities; none alone establishes faster or cheaper completed work. The local
quantized Qwen artifact is distinct from the Alibaba route. It cannot substitute
for that baseline or establish parity with it.

The source adapter already exists in
[`ollama-observed.ts`](../../../executor/src/ollama-observed.ts),
[`local-inference-host-model.ts`](../../../executor/src/local-inference-host-model.ts)
and [`ollama-chat.ts`](../../../executor/src/ollama-chat.ts). It observes
manifest/context metadata, maps explicit `tools` and `thinking` capabilities,
and sends native Ollama tool schemas. The capability snapshot does not offer
vision; native JSON support requires an explicit `structured_output` capability,
which neither observed model advertised. The context figure is metadata, not
the configured `num_ctx` or a verified usable workload size. The installed
executor revision, current host binding/authority, effective runtime context,
end-to-end tool behavior, latency and operating cost remain unverified.

Cloud adapter capability data is also evidence of a declared interface, not a
benchmark: [`createBaseSnapshot`](../../../packages/runtime/src/inference/connectors/model-capabilities.ts)
labels its values `static`; the OpenAI-compatible connector declares native
tools/JSON and generic usage fields without discovering each hosted model's
limits. Keep this source data separate from wire and outcome observations.

The coordinator must copy `.nessie/model-profile-maxis-inventory-20261028.json`
from the assigned worktree into its durable campaign artifact directory before
cleanup. The snapshot was observed at `2026-10-28T17:48:24.9852270Z` and has
SHA-256 `28b5b0919c7371534aa07261f0daa1fce0d24dbd8426d7ea853ee282e4dd024b`.
It contains only bounded inventory metadata, not a second catalogue, grant or
routing configuration.

## Matched held-out comparison

Before any replay, freeze a versioned rubric, expected persisted effects,
accepted alternatives/prerequisites, forbidden effects and a hash of held-out
fixtures. Keep the original bank and scores immutable. Use a server-owned new
campaign with lineage, trusted source revision, fresh authority/model/budget
admission and distinct dispatch/settlement evidence. An unresolved prior claim
never becomes permission to generate again.

Proposed coverage is five journey families × six variants × the three exact
baseline routes × two repeats: 180 full worker journeys. This is a coverage
proposal, not spending authorization. The six variants are direct, informal
and misspelled English, plus natural Czech, Spanish and German. Use unseen
fixture names, ordering and distractors. The coordinator freezes their exact
hashes and budget before dispatch; missing authority leaves a gap, not a
substitute model or a silently smaller comparison.

| Held-out journey | Outcome that must be independently verified |
| --- | --- |
| Private pending To-dos | Exact requested title and ordered pending steps persist in the requester's home; reopened state matches; no completion or extra proposed work is written. |
| Grounded support guidance | The answer identifies supported native capabilities from the admitted guide/source, records exact release/body/reference reads and does not infer product absence from unavailable agent tools. |
| Filtered read | Exact endpoint/draft filters and IDs reach validation/dispatch and constrain returned results; a paired explicit unfiltered selected-team request remains valid. |
| Prerequisite-dependent task | An accepted prerequisite or alternative is judged separately from the target operation; only authorized subsequent effects occur, and missing access is reported accurately. |
| Bounded handoff | Exact destination and task details survive selection, admission, delegated completion and return; the final answer uses the returned result and names any unfinished work. |

Use equivalent fictional fixtures, fresh private conversations, the same grants,
catalogue, skill release/policy, effort, context and output bounds. Freeze model
ordering and cold/warm conditions; record run order, host load and exceptions.
A skill comparison changes only its declared excluded/discoverable/loaded arm.
Evaluate local candidates only as a separately authorized additional comparison
with an exact artifact pin, adapter/runtime revision and current owner-host
admission. Inventory alone never admits such a trial.

For every intended trial, retain distinct results for schema completeness,
argument validity, proposed scope, valid alternatives/prerequisites, executed
effects, handoff admission/completion and answer grounding. Score typed IDs,
schemas and known fixture state at their boundaries. Have independent review
judge semantic adequacy; do not add production keyword intent rules. Missing
wire, unavailable authority, unsettled usage and incomplete effects stay
explicitly unknown or blocked. Report all intended, admitted and dispatched
counts; do not drop slow, failed or unsettled rows to improve a rate.

Measure admission wait, dispatch-to-first-output, provider generation, tool
work, completion review and time until a person can reopen the verified result.
Report matched per-journey distributions and sample counts, with cold/warm
conditions and uncertainty; two repeats do not establish a reliable tail
latency claim. Include all main, utility, review, delegated and paid-tool calls
in settled cost per verified outcome, with currency, units, observation date
and authoritative receipt IDs. Report estimates separately. Local-device
billing of zero is not evidence of zero machine/electricity cost.

## Recommendation gate

Apply the plan's [measured-improvement gate](overview.md#keep-changes-only-after-measured-improvement)
to profile, routing, skill and model-choice proposals. Keep the current setup
when matched results show no useful gain or remain inconclusive. A quality tie
may support a change only if a declared latency or settled-cost improvement is
demonstrated and the protected outcomes do not regress. Do not save a profile,
publish a skill change or simplify the model picker merely because a candidate
was evaluated.

Keep the exact three routes as evaluation candidates. No purpose profile or
five-level quality mapping is recommended from the existing counts alone.
Before recommending a route for a purpose, require the matched held-out report,
independent saved-effect and grounding review, adapter acceptance, measured
latency and settled cost for that workload. Any authority violation, unintended
effect or unsupported completion claim fails the relevant journey regardless
of its operation-choice score.

Before claiming five ordered quality bands, predeclare their workload-specific
success floors, latency/cost limits, minimum sample size and statistical decision
rule, then measure enough distinct eligible exact routes to support those
bands. Publish uncertainty and ties; retain fewer choices if the evidence does
not separate five. Three baseline routes cannot establish five distinct ranks,
and a purpose label cannot fill the missing measurements. Curation, if later
authorized, uses the existing profile revision mechanism without changing model
availability, credentials, funding or local-host authority.
