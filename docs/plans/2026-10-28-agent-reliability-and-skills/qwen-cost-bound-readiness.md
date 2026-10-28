# Qwen 3.8 27B prepaid cost-bound readiness

Official Alibaba documentation supports a prospective, narrow text-chat
contract for `alibaba` / `qwen3.8-27b` with client-executed function schemas.
It does not establish a finite bound for the current deployed Ledger path.
That path remains closed, and the route, frozen card and exact emitted request
still need the checks below. No provider calls, credentials, grants, pricing
writes or Ledger edits were made for this research. Current published prices
must not replace a dispatch's frozen card or settle an old uncertain request.

## Inspected source and ownership

The read-only Ledger worktree was at
`2d71125916e7a9f38e63cbf6442af248e8185ba1`. These are source observations,
not independent proof of the deployed revision:

| Ledger source | Current contract |
| --- | --- |
| `api/src/services/prepaid-cost-bound.ts:38` | Recursive request inspection marks `tools`, `functions` and `tool_choice` as tools, including keys nested in schema data. |
| `api/src/services/prepaid-cost-bound.ts:290` | Any marked tool shape returns null. Explicit cache writes and multimodal input are also refused. |
| `api/src/services/prepaid-cost-bound.ts:307` | The generic token branch excludes `alibaba`, even for a request without tools. Removing only the tool refusal cannot provide a bound. |
| `api/src/services/prepaid-cost-bound.ts:68` | `cardBound` takes maximum input/output rates, includes conditional dimensions and rounds the result upward at the caller. Its arithmetic cannot establish missing provider limits or pricing coverage. |
| `api/src/repositories/provider-dispatch-repository.ts:102` | Before UOA admission, the bound receives the actual request body, frozen pricing snapshot and stored model capacities. USD is required for its USD bound. |
| `api/src/services/provider-pricing.ts:77` | `freezeProviderPricing` captures the concrete card or declared target cards. Conditional dimensions and requested tier/region survive; a target-card list is not a provider routing restriction. |
| `api/src/services/pricing-dimensions.ts:1` | Endpoint, context range, service tier and region are distinct pricing conditions. |

Ledger's `docs/raw-metering.md` owns runtime prepaid admission, frozen cards
and held settlement. `docs/deepseek-prepaid-tariff.md` is an existing example
of a reviewed provider exception, not a source of Qwen limits or prices.
Worker 05 owns any Ledger implementation; root reviews this research first.

## Official evidence

All sources below were accessed on **2026-10-28 UTC**. Dates in the second
column are the page's displayed last update, not a verified model release
date. No unofficial mirror, aggregator or another model's tariff is used.

| Official source | Last update | Relevant finding and limit |
| --- | --- | --- |
| [Exact `qwen3.8-27b` model card](https://help.aliyun.com/zh/model-studio/qwen3-8-27b) | Not rendered | Bailian is the inference supplier. The card lists context 1,000,000; maximum input 991,808, or 983,616 in thinking mode; maximum output 131,072 in either mode; maximum thinking chain 262,144. It warns that API parameter combinations can change supported lengths. These are this hosted route's figures, not local GGUF/Ollama limits. |
| [OpenAI-compatible Chat API](https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions) | 2026-10-23 | Qwen3.8 supports `enable_thinking`; in direct HTTP it is top-level. For this model, `max_tokens` bounds the answer excluding thinking. Explicit effort maps to thinking budgets: low 4,096, medium 16,384, xhigh 262,144; effort and budget cannot coexist. Omitted-default descriptions mention both 131,072 and xhigh: do not derive a tighter bound from omission. `max_completion_tokens` includes thinking but its support list does not explicitly include this open-source model, and it allows up to ten tokens of deviation. Do not transplant that field's guarantee from Max/Plus/Flash. |
| [Deep thinking](https://www.alibabacloud.com/help/en/model-studio/deep-thinking) | 2026-10-27 | Hybrid thinking can be switched off. Thinking consumes billable output tokens; `thinking_budget` controls its length. An effort label alone is not a total-output cap. |
| [Function calling](https://www.alibabacloud.com/help/en/model-studio/qwen-function-calling) | 2026-10-27 | Qwen3.8 open-source models are supported. The model returns function instructions; the application executes them and makes a separate model request with the result. Tool descriptions are billed as input tokens. This supports a function-schema exception, not automatic provider execution or permission for paid tools. |
| [Web search](https://www.alibabacloud.com/help/en/model-studio/web-search) | 2026-10-27 | Hosted search adds retrieved input and can incur search-policy call fees. The Responses path can perform several searches inside one response. Its reported search count is an intent-stage statistic, not proof of completed billable retrieval. A function-schema token bound cannot cover this different execution/charging contract. |
| [Model usage](https://www.alibabacloud.com/help/en/model-studio/model-usage-statistics) | 2026-10-11 | Tokenization is model-dependent; the API's usage is the actual count. Exceeding a model's maximum input/output length fails. This is not a documented universal characters/bytes-to-tokens inequality. |
| [Text generation](https://www.alibabacloud.com/help/en/model-studio/text-generation) | 2026-10-27 | Provider chat templates add role/boundary tokens. Counting only message text omits charged input overhead. No exact Qwen3.8-27B tokenizer/template match or conservative byte inequality was established in the reviewed documentation. |
| [Context cache](https://www.alibabacloud.com/help/en/model-studio/context-cache) | 2026-10-27 | Implicit caching adds no activation fee; hits discount input and misses use ordinary input pricing. Cached tokens are part of prompt tokens. Explicit caching uses different creation/read rates; the general creation rate is 125% of input. The exact model card also lists separate cache charges. Keep explicit cache creation outside the first exception. |
| [Model inference pricing](https://www.alibabacloud.com/help/en/model-studio/model-pricing) | 2026-10-06 | The exact model appears separately for Singapore International and Beijing. Prices depend on deployment scope/region. Where context tiers exist, the selected tier applies to all tokens; K/M mean 1,000/1,000,000. This research establishes no applied current card, promotion, currency conversion or account discount. |
| [Streaming output](https://www.alibabacloud.com/help/en/model-studio/stream) | 2026-10-27 | Streaming uses the same input/output charging rule. On interruption, generated output counts until the server receives termination. `stream_options.include_usage=true` requests terminal usage; a client abort is not proof of the final count or of zero cost. |
| [Model monitoring](https://www.alibabacloud.com/help/en/model-studio/model-telemetry) | 2026-10-27 | Monitoring is expressly informational and not the billing basis. It cannot settle missing per-request usage. |
| [Billing and cost management](https://www.alibabacloud.com/help/en/model-studio/bill-query-and-cost-management) | 2026-10-20 | Provider bill reporting and payment settlement are separate from a streamed response. This research did not retrieve bills or establish a request-level bill match. |

## Candidate construction for review

The following is a design inference from those documents. It is not a change
to admission policy or a numerical quote. It covers one physical Chat
Completions request, not the cost of an entire agent run.

1. Match the exact service, endpoint and body model: `alibaba`,
   `chat/completions`, `qwen3.8-27b`. Require the verified direct Bailian route,
   a documented deployment scope and a reviewed capacity/card snapshot for
   that same route. A generic OpenAI-compatible dialect or an enabled model
   row alone is insufficient evidence.
2. Validate the protocol at its structural boundaries: text-only messages,
   native function declarations/results, one candidate and a strict field
   allowlist. Allow no provider-hosted search, interpreter, MCP, file search,
   application/agent execution, multimodal content, explicit cache markers,
   batch, Responses conversion, router/backup or unknown extension. Names
   such as `image` or `tools` inside an opaque function JSON Schema are data;
   do not classify them as enabled provider features by recursive key search.
3. For the first exception, require an explicit non-thinking wire request,
   with no competing effort/budget setting. Validate any requested output
   cap against the documented model contract. The 2,048 setting in the
   evaluator is not, by itself, proof of an all-output limit. Keep
   thinking-enabled requests outside this first exception; future support
   must account for both answer and thinking rather than reuse answer-only
   `max_tokens` or the undocumented exact-model `max_completion_tokens` path.
4. Reserve conservatively from the documented full context and answer
   ceilings. Do not shrink input to a rough token estimate or assume a cache
   hit. No tokenizer download or tokenization API call is needed for this
   full-window proposal. A smaller input reservation would require a verified
   exact tokenizer plus provider framing/schema overhead, or an authoritative
   conservative bound covering all of them; that evidence remains missing.

Subject to those conditions, the proposed arithmetic is:

```text
I = 1,000,000                  # conservative full input/context window
O = 131,072                    # conservative full answer ceiling, thinking off
Rin = maximum complete frozen ordinary-text and implicit-cache input rates
Rout = maximum complete frozen output rate applicable to the accepted shape
B = round_up_to_18_decimals((I * Rin + O * Rout) / 1,000,000)
```

`Rin` and `Rout` are exact decimal USD rates per million tokens from the
dispatch's verified frozen card, including every applicable context, region
and service-tier condition. They are not constants taken from this note.
Implicit caching cannot increase the maximum when its complete hit/miss rates
are covered; explicit creation is excluded. Missing rates/conditions, positive
unbounded per-call dimensions, non-USD currency, an unresolved alias or an
unrestricted target pool still yield no USD prepaid bound. Never combine
unmatched conditional rates to invent a price for an unpublished condition.

Function call instructions can contain several calls, but the provider returns
them as generated tokens under this one request. Client execution and each
subsequent model request have their own existing authority, admission and
metering. This exception would not bound or authorize any of those later costs.

## Required proof before an implementation can open admission

- Root and worker 05 must bind the public limits to the exact configured
  upstream route and approved model capacities, resolving the model card's
  API-combination caveat. Preserve source URL, content hash, observation time,
  validity and change detection through the existing pricing evidence/review
  path. This note is not machine-consumable tariff authority.
- Inspect the final body that Ledger dispatches. In Nessie source,
  [`applyReasoningDialect`](../../../packages/runtime/src/inference/connectors/reasoning-dialect.ts)
  sends the DashScope off switch and removes positive effort on a silent/off
  call. A compiled preset or effort label does not prove the provider received
  that body unchanged. No paid live acceptance ran in this research.
- Establish complete frozen ordinary/cache/output terms for the actual
  currency, region and scope. Verify parser/card provenance and every active
  conditional dimension; do not assume the currently stored rows match a
  public page read today. Keep the existing generic refusal outside the exact
  supported contract.
- Add focused negative checks for hosted tools hidden in protocol extensions,
  competing thinking settings, unknown fields, wrong endpoint/model, multiple
  candidates, cache creation, multimodal content, incomplete rates, stale
  limits and unsupported regions. Valid function schemas with similarly named
  properties must remain ordinary input data.
- Require complete final prompt/completion/cache/reasoning usage and consistent
  totals for actual settlement. A missing terminal chunk, interrupted response
  or ambiguous dispatch remains held for authoritative reconciliation. A
  reservation ceiling is never an actual charge or evidence for redispatch.

The prospective route is therefore research-ready for review, while deployed
prepaid admission remains unsupported. The four existing pending dispatches
retain their original cards, bounds and uncertainty; today's model card cannot
retroactively bound or settle them. Root controls any later implementation,
fresh provider acceptance and campaign admission.
