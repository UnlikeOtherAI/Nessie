# Inference routing, embeddings and the vector width

Chapter of [deployment.md](../deployment.md). Which Ledger adapter serves chat and embeddings, why the vector width is a schema change, and what a deployment with no UOA signer can do.

## Chat model and the Ledger service id

Ledger's proxy is `/v1/:serviceId/*`, and the segment is the service **Ledger**
registers — not necessarily one of the three providers Nessie compiles an
adapter for (`openai`, `kimi`, `deepseek`). `NESSIE_MODEL_SERVICE_ID` names that
segment, so the deployment default can sit on any Ledger service; a service with
no compiled adapter is reached through the generic OpenAI-compatible connector.
Unset, the segment defaults to `NESSIE_MODEL_PROVIDER`, which is the old
behaviour.

Production uses DeepSeek's own inference service for chat:

```
NESSIE_MODEL_PROVIDER=deepseek
NESSIE_MODEL_SERVICE_ID=deepseek
NESSIE_MODEL_NAME=deepseek-flash
```

Both API and worker set this exact route in production Compose; Terraform's
planned deployment defaults match it. A run on the organisation's models uses
the model its agent's tier resolves to in the installation's plan under the
team's residency; this deployment model answers only where that residency has
no ladder and admits its host (the built-in plan's Anywhere). DeepSeek Flash was verified on the
live AI models page through the **DeepSeek** provider on 2026-10-13; the
Alibaba and Hugging Face copies of that model are separate routes.

Ledger carries the direct provider call and signed usage attribution. The
production default does not route through OpenRouter. A rejected provider
connection is repaired at its own service; Nessie never silently swaps a run
onto another provider or funding lane.

Provider requests do not follow HTTP redirects. Configure the final API base
URL. Custom model and embedding URLs must resolve to public addresses when a
request is sent; passing the provider form's URL check does not grant later
access to a private or local address. Chat, streamed/raw completions, health
checks and both embedding methods enforce the same destination boundary.
The exact installation-owned Ledger origin retains its trusted network route.

### Credentials belong to their destination

For a custom chat endpoint, configure `NESSIE_MODEL_BASE_URL` and its explicit
`NESSIE_MODEL_API_KEY` together (or `model.baseUrl` and `model.apiKey` in the
installation configuration). The deployment URL takes precedence over an
organisation provider's URL, including when it routes through Ledger.

Legacy `OPENAI_CHAT_API_KEY` / `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` and
`KIMI_API_KEY` authenticate only their code-owned vendor origins. Setting a
different model URL in the file, environment or CLI does not carry those keys
there. An organisation provider URL also cannot inherit the installation's
key by naming a compiled provider. Old environment-reference bindings are
retired and are never dereferenced; the existing binding-create refusal stays
in place. Custom routing is configured by the installation operator, not by
creating another environment-reference binding.

Before upgrading a custom-proxy installation, set its explicit URL/key pair
and check it using the existing Models connection check and a conversation.
A missing destination credential refuses the call before any network request;
it does not try a different provider or funding lane.

The base URL and credential are unchanged: the configured Ledger base URL has
its path rewritten to the service id, and the same Ledger app key authenticates
it. A person's own model (a personal plan, or a model on their computer) is
never resolved through the plan or the residency.

Helper calls on the organisation's models — compaction and checkpoint notes,
tool auto-review, document analysis — run on the Low tier of the run's team
through the same plan. `NESSIE_UTILITY_MODEL`, `NESSIE_DOCUMENT_RESEARCH_MODEL`
and `NESSIE_DOCUMENT_RESEARCH_PROVIDER` no longer exist; remove them from a
deployment's environment.

### Ledger's UOA reservation credential

Product-bound paid requests also require a dedicated UOA-issued Ledger runtime
key for `nessie` in **Ledger's** `UOA_LEDGER_RUNTIME_KEYS_JSON`. This is separate
from Nessie's `lk_` caller key and its customer billing credentials. A UOA
superuser provisions it through
`POST /internal/admin/billing/ledger-runtime-keys`, pinned to product `nessie`,
the exact Ledger audience, and Nessie's configured UOA source domain. Install
the returned-once secret only in Ledger's backend secret configuration,
preserving the other products' entries, and reload that service's configuration.
Never place it in Nessie's environment, a repository, or logs.

An absent or malformed binding refuses the request before provider dispatch
with HTTP 503 and `Ledger reservation runtime key is unavailable for nessie`
or `Ledger reservation runtime keys are misconfigured`. Nessie surfaces this
as a billing connection configuration problem requiring the service
administrator; changing the model or retrying cannot repair it. A successful
model catalogue fetch does not prove this paid admission path works: verify a
live model test after provisioning.

Ledger also refuses unsupported prepaid admission with HTTP 503 and
`UOA requires a provable prepaid cost bound`, or unsupported DeepSeek requests
and missing or expired tariff evidence with `DeepSeek paid dispatch requires
current verified tariff and bounded text-chat evidence`. These exact service
refusals terminalize as `billing_configuration` and require administrator
repair of the hosted billing setup. Nessie preserves the refusal without
spending model retries; other service HTTP 503 responses remain retryable.
An account's credit balance alone does not establish its UOA funding mode or
prove that a selected hosted route has a supported prepaid cost bound.

The service id also selects the connector's reasoning dialect: Ledger's
`deepseek` service is spoken to in DeepSeek's wire contract and its `alibaba`
service (Alibaba Cloud Model Studio, DashScope) in DashScope's, while every
other service takes OpenAI's `reasoning_effort` alone — see
[docs/standards/inference-reasoning.md](../standards/inference-reasoning.md).
Ledger's `openai` service is spoken to over the Responses API, because current
GPT models refuse function tools on chat/completions; the Ledger key therefore
needs `responses` (and the models) in its OpenAI grant for any OpenAI model to
appear in the agent model picker — see
[model availability](../standards/inference-model-availability.md#the-list-is-ledgers-not-nessies).
Ledger renamed that service from `qwen` to `alibaba`; migration
`20260922080000_rename_qwen_provider_to_alibaba` moves the agents, provider
rows and budget degrade targets that still named the old id. Ledger likewise
folded `gemini-openai` into `gemini`, which now serves Google's
OpenAI-compatible wire at `/v1/gemini/chat/completions` with no alias for the
old id; migration `20261011235000_ledger_gemini_service_id` moves every live
selector (agents, grants, budgets, run pins, team and organisation
availability, model levels, routing profiles, pending worker and task-set
assignments, owner-set prices) and leaves spend history under the old id.

## Embedding model and vector width

Embeddings are routed separately from chat, because they are a separate
capability the chat provider may not offer at all. Production runs chat on
Ledger's DeepSeek adapter, which has no embeddings endpoint; embeddings go to
Ledger's Jina adapter instead:

```
NESSIE_MODEL_PROVIDER=deepseek
NESSIE_MODEL_BASE_URL=https://ledger.unlikeotherai.com/v1/deepseek
NESSIE_MODEL_API_KEY=lk_...

NESSIE_EMBEDDING_PROVIDER=openai-compatible
NESSIE_EMBEDDING_SERVICE_ID=jina
NESSIE_EMBEDDING_MODEL=jina-embeddings-v3
```

The embedding block inherits the chat host and key, so the request lands on
`https://ledger.unlikeotherai.com/v1/jina/embeddings` on the same Ledger bearer.
The three `NESSIE_EMBEDDING_*` values are **not** secrets and are therefore set
in `infrastructure/compose/docker-compose.prod.yml` on both the `api` and
`worker` services, not in the host `.env` — a host-only copy is invisible to
review and is lost when the host is rebuilt. They were missing in production
until 2026-08-11, and the symptom was quiet rather than loud: every run logged
`Memory search failed` / `kb_search: query embedding failed, degrading to
lexical-only` and carried on, so memory recall and knowledge-base search
silently ran without vectors.
Leave the block unset and embeddings follow chat exactly as they did before it
existed. `NESSIE_EMBEDDING_BASE_URL` / `NESSIE_EMBEDDING_API_KEY` point
embeddings at a different public host entirely. A different effective origin
requires an explicit `NESSIE_EMBEDDING_API_KEY`; omitting it is a configuration
error before dispatch, never permission to reuse the chat bearer. Origin means
scheme, hostname and port. A provider-only override that changes the default
origin also needs its own key. Adapter paths on the same Ledger origin can
still share the Ledger key. A signed `X-Nessie-Context` / `X-UOA-Delegation`
pair is withheld from a different origin, even when its explicit key is set.

**The vector width is coupled to the schema.** `thoughts.embedding`,
`thought_recalls.query_embedding`, and `knowledge_page_chunks.embedding` are
`vector(N)` columns, and `N` is stated once in
`packages/schemas/src/embedding.ts` as `EMBEDDING_DIMENSIONS` (currently 1024,
the native width of `jina-embeddings-v3`). Every embed request sends
`dimensions: EMBEDDING_DIMENSIONS`, so a provider that would answer at another
width fails loudly instead of writing vectors the database rejects.

Changing the embedding model to one of a different width therefore requires all
three of:

1. editing `EMBEDDING_DIMENSIONS`,
2. a Prisma migration re-typing those three columns (drop the
   `knowledge_page_chunks_embedding_idx` HNSW index, null the existing vectors,
   `ALTER COLUMN ... TYPE vector(N)`, recreate the index — see
   `20260811120000_embeddings_1024_dimensions`), and
3. re-embedding, because **vectors of different widths are not convertible**.
   The migration nulls them rather than truncating: a truncated vector is
   neither model's output and would silently poison every later cosine
   comparison. Nulled rows re-embed naturally — memory capture writes a fresh
   vector on the next write, `knowledge.embed` refills any chunk whose
   `embedding IS NULL`, and recall degrades to its lexical channel until then.

The `match_thoughts_scoped` / `match_thoughts_hybrid` / `match_thoughts_in_scopes`
functions need no change: PostgreSQL discards the typmod on function parameters,
so their `query_embedding vector(...)` declaration accepts any width.


## Ledger inference without UOA

The onboarding above is required for SSO and for signed Ledger identity. It is
**not** required to run inference through Ledger. A deployment can point
`NESSIE_MODEL_BASE_URL` at a Ledger route and set `NESSIE_MODEL_API_KEY` to a
Ledger API key with nothing else — no `UOA_*` variables, no OAuth client, no
RS256 keypair — and the API, the embedded worker, model dispatch, and the agent
model catalogue all work on that bearer alone:

```
NESSIE_MODEL_PROVIDER=deepseek
NESSIE_MODEL_BASE_URL=https://ledger.unlikeotherai.com/v1/deepseek
NESSIE_MODEL_API_KEY=lk_...
```

Ledger — not Nessie — decides what a given key must present. A key whose
`identityMode` is `optional` authenticates on the bearer; a key that requires
`X-Nessie-Context`, or that is product-bound, is rejected by Ledger with a 401
the operator sees immediately. Nessie pre-empting that decision is what used to
make an ordinary personal key unusable, so it no longer does.

Configure the `UOA_*` signer and the guarantees come back in full and
unweakened: every Ledger inference call carries `X-Nessie-Context` plus
`X-UOA-Delegation`, and a request whose originating user has no linked UOA
identity still fails closed before dispatch. The two modes are chosen once from
process env at startup — `loadLedgerIdentitySettings` returning null is the only
bearer-only condition — so no organization, user, or request shape can move a
signing deployment onto the unsigned path.

The signer is all-or-nothing across five variables, so a single typo silently
selects the unsigned mode. Both the API and the worker therefore log which mode
they resolved at startup whenever the model URL is a Ledger route — check that
line before concluding a deployment is signing.

**Multi-tenant caveat.** Without a signer, Ledger sees one deployment-wide key
and no per-call provenance, so Ledger-side usage cannot be attributed to a
specific organization. Nessie's own accounting is unaffected — `token_ledger_events`
and the `Budget` gate are scoped per tenant and enforced identically in both
modes — but Nessie budgets are soft caps recorded after spend, and they only
bind where an operator configured them. On a single-tenant or personal
deployment this is moot; on a multi-tenant one, either configure the `UOA_*`
signer so upstream usage stays attributable, or set per-organization budgets
deliberately.

This covers model/embedding inference and the agent model catalogue only.
DeepWater (`LEDGER_DEEPWATER_MCP_URL`, `LEDGER_PROXY_TOKEN`), builtin
`web_search`, and UOA billing keep their own product-bound credentials and
identity requirements unchanged, and still fail closed without them.
