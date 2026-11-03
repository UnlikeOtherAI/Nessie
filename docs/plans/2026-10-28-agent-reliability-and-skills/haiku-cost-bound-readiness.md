# Haiku 5.5 prepaid cost-bound readiness

The current `vercel` / `anthropic/claude-haiku-5.5` route remains unsupported
for a provable prepaid bound. Official documentation supports a narrower
provider-constrained, text-and-client-function contract, but it does not yet
establish every quantity charged for the current request. Keep the refusal
until the remaining conditions below are resolved and reviewed. This note
does not authorize a routing, funding, credential, grant or model change.

Research date: 28 October 2026. Sources are official Vercel AI Gateway and
Anthropic documentation. No provider inference, authenticated lookup, key
inspection, account change or policy write was performed. Prices below are
symbolic; current operator-reviewed decimal rates must come from Ledger's
frozen evidence, not a copied public-page estimate.

## Existing contract and inspected source

The exact baseline remains compiled dialect `openai-compatible`, Ledger
service `vercel`, model `anthropic/claude-haiku-5.5`. Selecting another model,
service or credential would not demonstrate this route's readiness.

Inspected Ledger revision `2d71125916e7a9f38e63cbf6442af248e8185ba1` in
`/Volumes/External/Projects/ledger/.worktrees/agent-reliability-usage-20261028`:

- `api/src/services/prepaid-cost-bound.ts:37–58`: recursive `requestShape`
  marks all `tools`, `functions` and `tool_choice` fields as possible tools,
  including ordinary application function declarations.
- `api/src/services/prepaid-cost-bound.ts:289–301`: tools, cache writes and
  multimodal requests are refused independently; router services and
  `pricing.targetCards` are also refused because catalog membership does not
  enforce the router's actual targets.
- `api/src/services/prepaid-cost-bound.ts:69–97`: `cardBound` takes maximum
  input/output rates and refuses a positive per-unit dimension. This arithmetic
  alone does not establish that the request's quantities are bounded.
- `docs/raw-metering.md:10–75`: admission precedes egress; one dispatch freezes
  its price card and proven raw bound; missing or over-bound receipts remain
  held. UOA owns funding and commercial rating.
- `docs/raw-metering.md:365–410,642–650`: frozen decimal price text, target
  cards, conditional context/region/tier dimensions and provider-reported
  actual cost are distinct contracts. The existing Vercel HTTP note does not
  infer a receipt from the AI SDK's `providerMetadata.gateway.cost` shape.

`docs/provider-pricing-release-check.md` describes the existing operator review
and append-only price application path. `docs/deepseek-prepaid-tariff.md`
provides an example of source-backed hard limits and client-function shape
validation; its provider-specific tariff cannot be copied to Vercel.

Worker 05 confirmed that the current exact request has no reviewed singleton
provider constraint. That source dependency was coordinated directly; no
Ledger source was changed by this research.

## What official documentation establishes

### Provider restriction is possible on the existing HTTP format

Vercel documents `providerOptions.gateway.only` on raw Chat Completions, with
TypeScript, Python and cURL examples. Only listed providers are considered,
including fallbacks; no available match produces an error. `order` is a
preference, not an exclusion. Thus a prospective singleton
`only: ["anthropic"]` can constrain the provider without changing the top-level
model. This is a documented request contract, not evidence that today's request
already contains or enforces it. See [provider filtering](https://vercel.com/docs/ai-gateway/models-and-providers/provider-filtering-and-ordering#provider-filtering).

Model fallbacks are a separate `providerOptions.gateway.models` list. The
gateway can exhaust providers for one model and try the next model. A narrow
contract must reject that list and virtual-model routing rather than assuming
the top-level model string alone prevents substitution. See
[model fallbacks](https://vercel.com/docs/ai-gateway/models-and-providers/model-fallbacks#how-failover-works).

### Output and reasoning have a model ceiling, not a per-turn spend ceiling

The [exact Vercel model page](https://vercel.com/ai-gateway/models/claude-haiku-5.5)
documents a 1M-token shared context and a hard `maxOutputTokens` ceiling of
128,000, including reasoning. [Anthropic's Messages reference](https://platform.claude.com/docs/en/api/messages/create)
defines `max_tokens` as an absolute generation maximum. These support a
conservative full-model output ceiling, subject to verified exact catalog
integers and the selected endpoint's enforcement.

Anthropic explicitly counts thinking as billed output, even when it is hidden
or summarized; `output_tokens` includes it. Effort is behavioral guidance,
not a numerical cap. Each physical request in a tool loop has its own output
limit. Never bound a whole run from one request's `max_tokens`, visible answer
length or reasoning-effort setting. See [thinking cost control and usage](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost#cost-control).

The reviewed Vercel Chat overview/configuration pages do not establish the
exact translation and joint enforcement of this route's `max_tokens: 2048`
with all reasoning options. Until that wire contract is proved, do not use
2048 to reduce the reservation. Using the verified model ceiling is the
conservative alternative; this research did not verify live catalog integers
or execute either form. See [Chat configuration](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/advanced)
and [reasoning mappings](https://vercel.com/docs/ai-gateway/models-and-providers/reasoning).

### Client function declarations are not provider-executed tool fan-out

Vercel's HTTP tool example declares `tools[].type: "function"`; the application
validates arguments, executes its function and submits a new tool-result
request. Provider-executed tools have separate definitions and behavior.
See [Vercel tool use](https://vercel.com/docs/ai-gateway/inputs-and-tools/tool-use).

Anthropic prices client tools as ordinary input/output tokens. Tool schemas,
tool-use blocks, results and the tool-use system prompt contribute tokens;
server-side tools may add usage fees. See [Anthropic tool pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview#pricing).

A prospective validator can therefore distinguish exact function envelopes
from server search, fetch, code execution, MCP/server tools and other paid
features. It must inspect protocol locations, not recursively classify opaque
schema properties or message text. A schema describing an `image` field is
data. Unknown protocol features remain refused. This distinction supplies a
design basis for an exact exception; it does not justify deleting the generic
tools guard.

### Cache rates can be bounded only with complete input partitions and tiers

Anthropic documents total input as uncached input plus cache reads plus cache
creation. Cache creation further splits into five-minute and one-hour writes;
mixed TTLs partition the prompt rather than charging every breakpoint as a
new full prompt. Those counts all contribute to context. See
[prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#understanding-the-token-breakdown)
and [context windows](https://platform.claude.com/docs/en/build-with-claude/context-windows).

Haiku 5.5 has a higher price tier for prompts over 100,000 tokens, affecting
both input and output. Cache multipliers stack with applicable context and
residency modifiers. First-party US-only inference has a 1.1 multiplier across
token categories; other serving platforms have their own regional contracts.
See [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing).

Vercel automatic caching can add markers; with caching unset it passes the
request through, while implicitly caching providers still apply their own
behavior. Do not infer a cache-write price of zero from an absent marker alone
across an unconstrained provider pool. See [automatic caching](https://vercel.com/docs/ai-gateway/models-and-providers/automatic-caching).

### One provider allowlist does not prove one billable provider attempt

Vercel documents that configured BYOK credentials can fall back to system
credentials after failure, and that multiple credentials may be tried in
order. A singleton provider slug does not exclude that behavior. Omitting
request-scoped BYOK also does not prove that no dashboard credential exists.
This research did not inspect credential configuration. See
[BYOK behavior](https://vercel.com/docs/ai-gateway/authentication-and-byok/byok).

The reviewed documents expose attempt metadata, but I found no complete
pre-dispatch guarantee limiting the number of chargeable same-provider retries
or proving every failed/aborted internal attempt is free. A successful
generation's token ceiling therefore cannot yet stand in for the entire
gateway request's charge ceiling. This is an evidence gap, not a claim that
Vercel necessarily charges repeated attempts.

## Prospective narrow admission design for review

This is a conditional design, not an implemented or approved exception:

1. Bind exactly service `vercel`, model `anthropic/claude-haiku-5.5`, token
   metering and the existing Chat Completions endpoint. Freeze the final
   outbound request before reservation. Admit only text conversation and
   documented client-function envelopes, one candidate and known control
   fields. Refuse unknown fields, server tools, files, images, audio, batches,
   autonomous compaction and other features that can add chargeable work.
2. Require and preserve `providerOptions.gateway.only: ["anthropic"]` on the
   actual outbound request. Reject alternate-model fallbacks, virtual models,
   credential overrides and unknown provider options. Whether this narrower
   routing contract preserves the requested evaluation baseline is a root/Astra
   decision; do not silently insert it and claim the old contract passed.
3. Freeze verified exact model capacities and complete rates for every permitted
   context/cache/region/service-tier combination through the existing price
   evidence/review mechanism. Missing combined variants, applicable surcharges,
   unknown units or changed evidence remain refusal conditions.
4. Prove an upper bound `A` on all chargeable internal attempts, including
   credential fallback, or obtain an authoritative guarantee that only one
   generation's units can be billed. A timeout, singleton provider, observed
   attempt count or SDK retry setting does not establish this in advance.
5. For that proven contract, a conservative symbolic token ceiling is:

   ```text
   R_in  = maximum complete frozen rate across permitted uncached input,
           cache reads, 5m writes, 1h writes and all applicable conditions
   R_out = maximum complete frozen output rate across those conditions
   B_one = (I_hard * R_in + O_hard * R_out) / 1_000_000
   B     = round_up_18(A * B_one + S_hard)
   ```

   `I_hard` bounds the sum of all disjoint input partitions, including tool
   schema/system overhead; `O_hard` includes reasoning and tool-call output.
   `S_hard` must cover every applicable non-token gateway charge. Taking full
   independent input/output maxima is conservative despite shared context.
   Each subsequent Nessie model request requires its own existing root-budget
   admission; this formula is never a whole-run allowance.

The mathematical formula is an inference from the documented partitions and
ceilings. Its premises, especially `A`, `S_hard`, exact catalog capacities and
effective gateway configuration, are not all established for today's route.
The correct current result remains `null`, not a guessed positive number.

## New official receipt path; separate from admission

Vercel now documents authenticated `GET /v1/generation?id=gen_…`. The REST
contract defines `total_cost`/`gateway_cost` as the USD debit including
surcharges, while excluding BYOK provider cost; `upstream_inference_cost` is
the BYOK market price, not an account invoice. It also exposes native token,
reasoning/cache and tool-call quantities. See the [REST generation response](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api#look-up-a-generation).

Generation IDs occur in Chat responses and early stream chunks. Lookup is
asynchronously ingested; a temporary 404 is not proof of no spend. Requests
failing before response metadata require a different evidence path. See
[generation lookup](https://vercel.com/docs/ai-gateway/observability-and-spend/usage).

This official REST contract is a narrower research lead than guessing a raw
HTTP field from the AI SDK shape. A future implementation would retain exact
authenticated decimal lexemes, bind generation/model/provider/credential and
dispatch IDs, and append evidence through existing reconciliation. It would
still need to establish complete attempt and surcharge coverage. It cannot
retroactively authorize dispatch, release ambiguous liability or prove a
prepaid bound merely because eventual actual cost is readable.

No tests or paid readiness calls were run for this document. Next code work
requires the root's decision, Astra review and scoped synthetic regressions;
real provider evidence remains a separate authorized phase.
