# Embeddings — routed separately, one pinned width

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches embeddings rather than loaded into every
session. `AGENTS.md` → "Architecture" carries the one-line summary and points
here; **this file is the rule.**

- Embeddings are configured independently of chat via `NESSIE_EMBEDDING_*` (`PROVIDER`, `MODEL`, `SERVICE_ID`, `BASE_URL`, `API_KEY`); every unset field inherits the chat provider, so an unconfigured deployment is byte-identical to before. The chat provider may serve no embeddings endpoint at all — Ledger's DeepSeek adapter answers `403 embeddings is not allowed for deepseek` — so production embeds through `/v1/jina` while chat stays on `/v1/deepseek`. Resolution lives in `packages/runtime/src/inference/embedding-provider.ts` and is applied once in `createModelClient`; do not fetch embeddings through any other path. Signed `X-Nessie-Context` / `X-UOA-Delegation` identity travels with the embedding leg only while it stays on the chat host, so a third-party embedding endpoint an operator names never receives a delegation assertion.
- **`EMBEDDING_DIMENSIONS` (`packages/schemas/src/embedding.ts`) is the single source of truth for the vector width** (currently 1024, `jina-embeddings-v3`'s native width). Never write the number anywhere else — not in a producer, a validator, a test fixture, or the mock-LLM harness. The five pgvector columns (`thoughts.embedding`, `thought_recalls.query_embedding`, `knowledge_page_chunks.embedding`, `message_embeddings.embedding`, and `task_embeddings.embedding`) are declared at that width, and every embed request sends `dimensions` so a provider answering differently fails loudly. Changing the embedding model to another width = edit the constant + one Prisma migration re-typing the columns + re-embedding; vectors of different widths are not convertible, so the migration nulls them rather than truncating (a truncated vector is neither model's output and poisons later comparisons).
- The model that produced a vector is `ModelClient.embeddingModel`, resolved from deployment config — not a constant. It is what gets written to `embedding_model` and what keys the query-embedding cache, so the two sides of a similarity comparison agree by construction rather than by two constants happening to match.
- Message and ticket vectors are projections, never an authority. Their rows pin
  the canonical source hash and model; a delayed job rechecks both before it
  writes, edits replace the projection, and tombstone sweeps remove projections
  whose source is no longer readable. Ticket source text is exactly title,
  purpose, and detail. Both pipelines redact detected secrets before inference.
- A live user write claims its projection in the same transaction and captures
  the UOA session identity needed for signed Ledger attribution. Recovery sweeps
  can claim legacy/imported content, but a signing deployment deliberately marks
  a claim without that origin `skipped` rather than inventing backend identity.
  Global semantic search remains hybrid, so such content is still reachable by
  its deterministic full-text arm.
- Global search shares one short-lived, bounded query-vector cache across
  messages, tickets, knowledge, and memory. Concurrent requests for the same
  normalized `(model, query)` coalesce into one provider call. Provider failure
  yields no vector and the hybrid endpoints continue with lexical ranking.
- A width-change migration drops the HNSW index, nulls the vectors, `ALTER COLUMN`s, and recreates the index (see `20260811120000_embeddings_1024_dimensions`); the `match_thoughts_*` functions need no change — PostgreSQL discards the typmod on function parameters.

Spec: [docs/deployment/inference-and-embeddings.md](../deployment/inference-and-embeddings.md).

Operational system-tool feedback uses the same model client and canonical width,
with source/model/attempt fences, durable retries and bounded model-change
recovery; see [system tool feedback](system-tool-feedback.md).

Hosted email uses `email_message_chunks` at the same canonical width, model and
source-generation fence. MailParser decoded new text is chunked by the shared
knowledge tokenizer; the worker persists at most eight chunk vectors per lease.
Spam projection deletion cascades to every chunk. Both the mailbox UI and
`email_search` use the shared live-entitled hybrid retrieval service; a tool read
stamps every returned conversation in its disclosure sink. See
[mail processing](agent-email-processing.md).
