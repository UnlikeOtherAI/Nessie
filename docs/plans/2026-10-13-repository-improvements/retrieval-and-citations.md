# Retrieval and citations: measured improvements to the existing pipeline

Status: **proposal awaiting an implementation decision**. Inspected on 13 October
2026 at Nessie commit `fb6054de995d28ada3bb2265acb3961d95315cd0`. This investigation
changed only this plan. No application code, database, automation, provider
configuration or evaluation dataset was changed; no examples, builds or live
retrieval benchmarks were run. Findings below are code-inspection findings, not
claims about measured production quality.

## Recommendation and decision

Keep PostgreSQL, pgvector, Chonkie and Nessie's existing retrieval abstraction.
First establish a small retrieval baseline and repair the agent/browser model
identity contract. Then preserve evidence identity through retrieval and validate
citations against the exact supplied evidence. Expose the existing opt-in summary
capability through Search only after its evidence contract is reliable. Experiment
with a bounded reranker only when a labeled corpus shows that relevant candidates
are found but ranked too low.

The smallest useful first phase is R0 + R1 below: **4–7 engineering days**, excluding
the shared replay framework owned by the workflow/evaluation track. It produces
a measured baseline and consistent semantic retrieval for the existing search
doorways. It adds no service, vector store, model or indexing migration. R2 + R3
add evidence validation and a reachable summary in another **8–13 days**. These
are planning ranges, including focused tests and review, not commitments.

Do not approve a GraphRAG migration, universal query rewriting, a new agent
framework or a corpus-wide re-embedding job on this evidence. This plan covers
document retrieval. Conversation memory, recall eligibility and compaction remain
the memory track's responsibility; shared low-level fusion changes require both
tracks' regression cases.

## What Nessie already does

| Path | Verified behavior and implication |
| --- | --- |
| Ingestion and chunking | [chunking.ts](../../../packages/knowledge/src/chunking.ts) uses `@chonkiejs/core` `RecursiveChunker`, configured with `chunkSize=1600` and `minCharactersPerChunk=240`, after an HTML-to-text projection. Chunks have SHA-256 content hashes, token counts and anchored character offsets. [native-chunks.ts](../../../packages/knowledge/src/native-chunks.ts) writes them idempotently per append-only version with the page's access envelope. Chunking is already structural and deterministic; replacing it is an experiment, not an initial prerequisite. |
| Uploaded sources | [knowledge-extract.ts](../../../worker/src/control/knowledge-extract.ts) obtains authorized stored bytes through FileService, extracts text/PDF/DOCX, caps attachment bytes and extracted characters, and transactionally writes chunks plus an embedding job. It flattens extracted text; no PDF page/table locator is carried through this path. [markdown-projection.ts](../../../packages/knowledge/src/markdown-projection.ts) separately derives Markdown projections and a source hash from canonical attachment bytes. |
| Embeddings | [knowledge-embed.ts](../../../worker/src/control/knowledge-embed.ts) copies same-content/same-model vectors within the organisation, batches remaining calls in groups of at most 64, carries inference attribution, checks the page team against the saved origin, and removes older versions' chunks. Missing signing identity leaves lexical search available instead of fabricating UOA identity. [embedding-provider.ts](../../../packages/runtime/src/inference/embedding-provider.ts) and the [embedding standard](../../standards/embeddings.md) separate chat and embedding configuration and pin one canonical vector width. |
| Query embedding | [search-query-embedding.ts](../../../api/src/services/search-query-embedding.ts) provides a bounded 15-minute `(model, normalized query)` vector cache and coalesces concurrent API requests. It caches vectors, not authorized result sets. Embedding failures return no vector. The agent KB path currently calls its model client directly. |
| Hybrid retrieval | [native-search-hybrid.ts](../../../packages/knowledge/src/native-search-hybrid.ts) selects up to 40 lexical and 40 semantic chunk candidates, fuses at most 60, groups by page and retains at most three passages per page. Lexical ranking is PostgreSQL `websearch_to_tsquery('english', …)` plus `ts_rank_cd`, **not BM25**. Semantic ranking is cosine distance with a same-model predicate. It searches the latest version's chunks, excludes deleted/archived pages, and retains lexical search when the vector/model is unavailable. |
| Fusion | [fusion.ts](../../../packages/retrieval/src/fusion.ts) already joins candidates by `candidate.id` in a map. Its score is RRF with `k=60` plus recency and outcome terms. Documents supply `updatedAt` as the recency basis and no outcome statuses, giving the same default outcome contribution. This is not a calibrated probability. The code is shared with other retrieval domains. |
| Human access | [native-search-access.ts](../../../packages/knowledge/src/native-search-access.ts) intersects readable spaces with the selected team's project/agent sets, fails closed for a missing team/base entitlement, and applies human/agent access rules. [knowledge-base-access.ts](../../../api/src/routes/knowledge-base-access.ts) builds the viewer from live entitlement resolution and the selected team. Explicit service bypass remains a separate privileged path. |
| Version disclosure | [version-disclosure-where.ts](../../../packages/knowledge/src/version-disclosure-where.ts) conservatively requires every retained version's disclosure basis to be readable before returning a page card. Hybrid search applies this when loading grouped pages; API/tool paths also check disclosure. Space/chunk privacy filtering occurs in candidate SQL, but version disclosure can remove pages after bounded candidate selection. This can reduce recall; it is not evidence of a leak. |
| Agent tools and provenance | [knowledge.ts](../../../worker/src/run/pa-tools/knowledge.ts) exposes `kb_search`, `kb_page_read` and `kb_list`. [knowledge-page-gate.ts](../../../worker/src/run/pa-tools/knowledge-page-gate.ts) resolves fresh live authority and checks exact versions; page reads return version IDs/numbers and character continuation offsets. [knowledge-basis.ts](../../../worker/src/run/pa-tools/knowledge-basis.ts) records consumed source scopes and admitted version hashes so an answer cannot silently shed the source audience. |
| Answer synthesis | [knowledge-summary.ts](../../../api/src/routes/knowledge-summary.ts) implements opt-in `/api/knowledge-base/search-summary`. Its [service](../../../api/src/services/knowledge-summary.ts) selects at most eight passages and 6,000 characters, calls `chatJson` with a 600-token output cap, asks for cited answers/insufficient-evidence responses and retries invalid output once. This is an existing bounded synthesis path, not a missing RAG framework. |
| User entry points | [SearchPage.tsx](../../../admin/src/pages/SearchPage.tsx), [TopBarSearch.tsx](../../../admin/src/layouts/admin-shell/TopBarSearch.tsx), and [search hooks](../../../admin/src/facades/search/hooks.ts) expose existing document results. The `semantic` mode selects hybrid retrieval. The `fulltext` mode selects [native-search.ts](../../../packages/knowledge/src/native-search.ts), which matches title/summary/labels, rather than the hybrid path's chunk-body full-text lane. Document links open the shared Documents surfaces. |

The [July document redesign](../2026-07-06-documents-rag-redesign.md) records much
of this as shipped. Its older model/dimension assumptions are superseded by the
embedding standard. This proposal extends the actual implementation; it does not
restart that plan or treat historical descriptions as proof of present UI wiring.
The earlier [knowledge/memory fabric plan](../2026-05-30-knowledge-memory-fabric-plan.md)
and [memory reranking research](../../research/memory-retrieval-and-reranking-in-multi-agent-systems.md)
are background, not current proof of missing features or an instruction to add
reranking to automatic memory recall.

## Concrete seams to address

1. **Agent semantic-search parity: high confidence from code.**
   `runKbSearchTool` computes a query embedding but does not pass `embeddingModel`
   to `searchNativePagesHybrid`. The latter explicitly sets its vector literal to
   null without that identity. The API caller passes it. The inferred consequence
   is that this agent tool pays for an embedding yet uses only the lexical lane.
   Existing [hybrid tests](../../../packages/knowledge/test/native-search-hybrid.test.ts)
   assert that missing model identity disables the lane; the [tool tests](../../../worker/src/run/pa-tools/knowledge.test.ts)
   exercise failure degradation but do not establish successful semantic parity.
   R1 must first reproduce the complete caller path; do not weaken the safe
   same-model requirement to make the test pass.
2. **Citation validity is weaker than the prompt: high confidence.**
   `validateModelOutput` checks JSON shape and drops citations whose page IDs were
   not supplied. It never checks quote containment, chunk identity or claim
   support, and can return an answer with zero retained citations. Its current
   [tests](../../../api/test/knowledge-summary.test.ts) deliberately encode ID
   filtering. Prompt instructions alone do not close this gap.
3. **Evidence identity is lost between retrieval and synthesis: high confidence.**
   The database has chunk/version IDs, hashes and offsets, but
   [KnowledgeSearchPassage](../../../packages/knowledge/src/types.ts) exposes only
   content, offsets and score. `SummaryPassage` further reduces that to page,
   title, space and content. A page-only citation cannot distinguish a newer
   revision, a duplicate passage or an extracted-file projection.
4. **Source retention matters: high confidence.** `deleteStaleVersionChunks`
   deletes older chunk rows. Durable citations must not depend solely on a chunk
   foreign key. Markdown byte offsets, normalized extracted text offsets and
   rich-text projection offsets are different coordinate systems. Search selects
   the latest version, while `kb_page_read` defaults to the published version
   when present. These policies need an explicit, tested handoff; silently
   substituting a newer/published document would invalidate the citation.
5. **No first-party summary doorway found at this base.** Inspection of
   `SearchPage`, search/knowledge facades and a non-dist search of `admin`,
   `packages` and `worker` found no `search-summary`/`SearchSummary` caller. This
   does not establish that external API clients never use it. The endpoint's
   existence is not proof that a person can reach it. R3 addresses this explicitly.
6. **Ranking and packing hypotheses to measure.** Page grouping can pack three
   passages from one page before another page contributes. Summary packing stops
   at the first passage that exceeds its remaining character budget rather than
   considering later smaller passages. English lexical configuration, metadata-only
   fulltext mode, document recency boosts, disclosure filtering after candidate
   limits and selective-team ANN recall all deserve slices in the baseline.
   None is a measured quality regression yet. No reranker was found in this
   traced document pipeline; no claim is made about every other Nessie subsystem.

## What the external repositories contribute

Sources below were read on 13 October 2026 at their linked moving branches/docs.
They were not executed or benchmarked. Before importing any dependency, pin its
release/commit and check the license of its code, model weights and data separately.

| Reference | Useful lesson and boundary |
| --- | --- |
| [awesome-llm-apps typed RAG agent](https://github.com/Shubhamsaboo/awesome-llm-apps/blob/main/rag_tutorials/agentic_typed_rag_pydanticai/agent.py) | Typed answer/citation objects and quote checks are useful design references. Inspection confirms validation accepts any remaining valid citation, checks the store rather than the exact retrieved set, and uses an uncalibrated relevance threshold/confidence field. It does not prove each claim. Nessie's TypeScript/Zod boundary can express the needed contract without adopting this Python app. Repository [license](https://github.com/Shubhamsaboo/awesome-llm-apps/blob/main/LICENSE): Apache-2.0. |
| [Microsoft agentic RAG lesson](https://github.com/microsoft/ai-agents-for-beginners/blob/main/05-agentic-rag/README.md) | Describes model-directed retrieval, checking and query refinement. Nessie already has the agent/tool loop; use the lesson to frame bounded failure experiments, not to introduce a second loop or require Azure/Semantic Kernel. Repository [license](https://github.com/microsoft/ai-agents-for-beginners/blob/main/LICENSE): MIT. |
| [RAG_Techniques fusion notebook](https://github.com/NirDiamant/RAG_Techniques/blob/main/all_rag_techniques/fusion_retrieval.ipynb) | A useful technique inventory, not suitable production code to transplant. The inspected example combines BM25-order and vector-result-order score arrays positionally, then indexes a separately retrieved document list; identity alignment is not established. It also fetches the whole corpus. Nessie's existing ID join avoids that mistake. The [custom license](https://github.com/NirDiamant/RAG_Techniques/blob/main/LICENSE) restricts commercial use without prior written permission. Do not copy its notebooks, helpers or dataset material into commercial Nessie without that permission. |

Published algorithms and separately licensed libraries are evaluated independently
of those tutorial terms. In particular, the [original RRF paper](https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf)
defines fusion over each document's ranks; it supports preserving identity across
lists, not assuming equally positioned arrays refer to the same document.
[PostgreSQL's documentation](https://www.postgresql.org/docs/17/textsearch-controls.html)
describes cover-density ranking and lexical weighting. It does not make Nessie's
existing lexical rank BM25, nor establish which ranker wins on Nessie's documents.

## Options and library fit

| Option | Fit, tradeoff and decision |
| --- | --- |
| Existing PostgreSQL FTS + pgvector + RRF | **Recommended baseline.** Existing SQL authority filters, transactional versions, deployment and tests remain useful. PostgreSQL and pgvector have permissive [PostgreSQL](https://www.postgresql.org/about/licence/) / [pgvector](https://github.com/pgvector/pgvector/blob/master/LICENSE) licenses. No new framework is needed to join IDs, retain evidence or score qrels. |
| Tune existing retrieval and chunking | First compare channel depth, neutral versus existing recency, passage diversity, packing and simple/token-aware chunk-size alternatives. Existing [ChonkieJS](https://github.com/feyninc/chonkiejs) already provides chunking; its [MIT license](https://github.com/feyninc/chonkiejs/blob/main/LICENSE) is independent of the tutorial repos. Keep source offsets/hashes and version the projection/chunker configuration. Semantic chunking or LLM-added context costs an indexing model call and needs a demonstrated boundary failure. |
| Local cross-encoder reranker | The [Sentence Transformers retrieve/rerank pattern](https://sbert.net/examples/sentence_transformer/applications/retrieve_rerank/README.html) scores query–candidate pairs after inexpensive retrieval. Its [Apache-2.0 library](https://github.com/huggingface/sentence-transformers/blob/master/LICENSE) is a credible experiment runner; select model weights with their own commercial-use and multilingual review. A Python service adds packaging, hardware, latency and monitoring costs to Nessie's TypeScript deployment. Do not select an English benchmark winner for Czech without local evidence. |
| Hosted reranker | [Cohere Rerank](https://docs.cohere.com/docs/rerank-overview) and [Voyage rerankers](https://docs.voyageai.com/docs/reranker) are bounded candidate-scoring API options. They avoid operating weights but send document text to another processor and add service cost/availability. They are services governed by provider terms, not licenses inherited from a tutorial. Use an admitted, budgeted provider adapter, with no UOA delegation headers forwarded to an unrelated host. Verify actual Ledger/provider support before promising integration. |
| New BM25/search backend | Defer. PostgreSQL FTS is already operational. Only benchmark a separately licensed BM25 implementation if exact identifier/terminology slices remain poor after model parity and lexical configuration experiments. A second index adds ACL synchronization, tombstones and revocation lag. In-memory tutorial BM25 over the full corpus is not an acceptable production design. |
| GraphRAG or query expansion | Conditional research only. Microsoft's [query documentation](https://microsoft.github.io/graphrag/query/overview/) identifies whole-dataset summaries as a resource-intensive global-search use case; [GraphRAG's MIT license](https://github.com/microsoft/graphrag/blob/main/LICENSE) does not remove indexing and authority costs. Graph/community summaries need source-level disclosure unions and deletion/revocation propagation. Try a bounded rewrite only for demonstrated vocabulary/ellipsis failures; try a graph only for repeated cross-document/entity or global-summary failures that bounded retrieval cannot solve. |

The [pgvector filtering guidance](https://github.com/pgvector/pgvector#filtering)
distinguishes SQL predicates from the ANN scan's candidate availability. Compare
production-like filtered HNSW results with an exact filtered reference query.
Inspect the installed extension and query plan before considering per-query
iterative scans or a larger search budget; support and tradeoffs depend on the
deployed version. Never improve recall by removing the selected-team/ACL filter.

## Proposed evidence and answer contract

Use a typed retrieval result within the existing provider/tool interfaces. Each
supplied evidence item should carry an opaque request-local evidence ID plus
`pageId`, `versionId`, `chunkId` when retained, `contentHash`, the source projection
hash/type/version, start/end offsets, and content. Keep model/config identifiers
and lexical/semantic/fused/rerank positions in restricted trace metadata. A chunk
ID identifies a retrieval row; version + projection hash + span identifies what
was actually read. Do not expose rank scores as user-facing confidence.

The summary should produce one of `answered`, `partial` or
`insufficient_evidence`, with atomic factual claims referring to evidence IDs and
short source spans. A model determines semantic support, insufficiency and the
wording in the user's language. Deterministic checks validate structural facts:
the evidence was actually supplied, the version/projection/hash agrees, the quote
exists within that exact passage, offsets are valid, and required references
exist. Quote normalization may normalize documented whitespace only; do not use
fuzzy matching to turn a changed number or negation into a valid quote.

Those checks prove source identity and quotation, **not entailment**. Score claim
support with a separately calibrated model/human rubric. Do not accept an entire
answer because one citation survives. If unsupported claims remain, allow at most
one bounded repair against the same authorized evidence; otherwise return a
localized insufficiency/partial result. Do not return the unsupported prose with
its bad citation silently removed. Structured omissions identify what could not
be answered; they must not hint at denied documents.

Start with request-lifetime evidence for the opt-in summary and the existing
exact-version reader. Before retaining citation links in conversations or saved
documents, resolve the older-chunk deletion constraint: rich-text/Markdown
versions can identify their canonical content; extracted files may need a durable
versioned text projection and extractor metadata. Do not claim reproducible PDF
page anchors where the current extractor only supplies flat text. A source click
must resolve the cited revision or honestly state that the original evidence is
unavailable; never silently open the current text as if it were the citation.

Authorization is checked before text enters candidate export, reranking or
synthesis, again at final delivery when a long-running request may have outlived
its entitlement, and on later citation opens. Reuse existing live UOA authority,
team resolution, version disclosure and consumed-source bookkeeping. A summary,
cached evidence or graph node is derived product data and cannot grant access.
No duplicate UOA users, profiles, membership store or hierarchy is introduced.
Any future cached result set must be principal/team/version/entitlement-aware;
the existing query-vector cache is not a result authorization cache.
Honor the [disclosure standard](../../standards/disclosure-boundaries.md): a
legitimate requested share becomes the room's content. A citation's source-open
gate must not introduce retrospective tracking or withdrawal of already lawfully
shared room text. This proposal does not add generative calls to automatic memory
reads; opt-in document synthesis remains its own explicit operation.

## Home, doorways and scope

Consulted the [UI design skill](../../../skills/ui-design/SKILL.md),
[navigation overview](../../navigation/overview.md) and
[native shell contract](../../navigation/native-shell.md). Proposed homes:

- **Find a document:** existing Search and top-bar search. R1 improves the same
  results and `kb_search` capability; no new destination or ranking controls.
- **Answer from documents:** existing Search owns an explicitly invoked action
  next to its Documents results. The top-bar search's existing full-page doorway
  leads there. Label the answer's corpus as documents so people do not infer that
  it synthesized the simultaneous message, ticket or memory result sections.
- **Check a claim:** an inline source reference opens the shared Documents reader
  at the cited version/span, through the existing navigation framework. Preserve
  the search query and Back destination. The same evidence component can later
  serve agent answers; do not build a second document preview.
- **Know why no answer appeared:** the same answer area explains insufficient
  evidence, partial evidence, changed/unavailable source or temporary provider
  failure in ordinary language, with available document results still usable.
  No similarity percentages, model names, indexing counters or ops telemetry.
- **Evaluate retrieval:** the shared replay command/report is deliberately
  machine-only for engineering at first. No member-facing evaluation dashboard.

The first UI increment includes empty/new-user, successful, partial, no-evidence,
provider-failure and access-revoked states at 1280 px and 390 px. Translations,
keyboard navigation and source/Back flows belong to the increment. Required
headless Playwright evidence stays local; UI suites never enter CI.

## Retrieval-specific evaluation contract

The [workflow/evaluation track](reliable-workflows-and-evaluation.md) owns the shared replay runner, manifest, trace
schema, retention and run comparisons. This track owns document fixtures, qrels,
answerability labels and retrieval/citation/abstention scorers. Reuse its dataset,
case and scorer versions; code/prompt/model/tool revisions; execution mode;
principal/team fixture; experiment ID; per-attempt latency/tokens/cost; and
restricted artifact references. Do not introduce a second evaluation platform.
The agreed shared proposal is `NessieEvaluationManifest v1`, extending the
existing [context-pilot harness](../../../worker/test-harness/context-pilot/runner.ts)
and context-policy evidence machinery; preserve experiment/trial/run identities
and physical invocation/tool-call identities, requested versus resolved model
configuration, and unknown/priced/unpriced cost states.

**Corpus and split.** Start R0 with 60 independently authored cases and expand to
approximately 240 before calibration/rollout decisions. Suggested expanded
allocation: 120 tuning, 60 calibration and 60 held-out cases, grouped by source
family/topic so near-duplicate documents and query paraphrases cannot leak across
splits. These counts are proposed work scope, not existing datasets or evidence
of statistical sufficiency. Use synthetic organisations/teams, test-owned files,
and consented/redacted production questions only when available. Retain source
rights and deletion rules. Public benchmarks may sanity-check a scorer but do
not substitute for Nessie's access and multilingual corpus.

Every corpus revision pins canonical document version/content hashes, extractor
and chunker revisions, model/width, selected team and role/entitlement fixture,
expected current/published policy and a fixed ranking clock. Qrels use source
spans/version identity, with a derived chunk mapping per chunker, so changing
chunk boundaries does not redefine relevance. Annotate graded relevance (0–3),
answerability for **this principal**, evidence spans, expected facts and acceptable
partial outcomes. Denied evidence is never a relevant candidate for that viewer.
Human reviewers adjudicate disputed labels and review a fixed sample of each
judge version; do not let the answer model alone grade itself.

Required slices include exact names/IDs, paraphrases, Czech and English plus
other supported-language samples, slang/misspellings, long policies, lists/tables,
Markdown/PDF/DOCX, duplicate passages, changed numbers/negation, contradictory
versions, answer spanning multiple documents, fresh drafts versus published
versions, deleted/archived files, unindexed/oversized/scanned files, provider
failure, model mismatch, source prompt injection and truly unanswerable queries.
The access matrix additionally includes two teams in one organisation, two
organisations, ordinary member/admin/owner, agent-private and restricted pages,
personal/agent-owned sources, private-conversation-derived versions and UOA
revocation between retrieval and response/source-open.

| Metric | What it establishes |
| --- | --- |
| Candidate recall@40 per lane and recall of fused top 60 | Whether retrieval ever finds the graded-relevant authorized evidence. Record lexical-only, semantic-only and shared hits by stable ID. |
| Page/evidence recall@8, nDCG@8, MRR@8 | Whether a person/model sees useful evidence early; report both page and span coverage so duplicate chunks cannot inflate success. |
| ANN recall against exact filtered search | Whether selective team/ACL filters or ANN budgets lose reachable evidence. Record latency and the actual database plan alongside recall. |
| Evidence packing coverage | Fraction of required gold facts whose supporting spans enter the final 6,000-character context; redundancy and token count expose page monopolization/truncation. |
| Citation structural validity and quote exactness | Valid supplied evidence IDs/version/hash/offsets and verified spans. These are deterministic checks, not faithfulness scores. |
| Citation correctness / claim completeness | Fraction of claim–citation links whose cited evidence supports the claim; fraction of factual claims supported by cited evidence. Separately score answer correctness/required-fact coverage: a perfectly cited irrelevant answer still fails. Inspired by the distinct correctness/citation dimensions in [ALCE](https://aclanthology.org/2023.emnlp-main.398/). |
| Abstention risk and coverage | Unsupported/wrong answered cases divided by answered cases; answered cases divided by eligible cases. Plot the curve, and report answerable coverage plus false answers on unanswerable/denied-only cases. An always-abstain system cannot win. |
| Cost, p50/p95 and failure recovery | Measure embedding, retrieval, rerank and synthesis separately; distinguish cold/hot vector cache and provider outage. Include admission, tokens and billed cost, not only server CPU time. |

**Provisional gates, to ratify after R0.** Structural/security fixtures require
zero cross-team/cross-principal leaks, zero accepted fabricated evidence IDs or
quotes, exact source-version opens and no paid semantic request that is then
discarded for missing model identity. These are correctness requirements, not
statistical production guarantees. For a ranking experiment, propose at least a
0.03 absolute nDCG@8 improvement overall, no greater than 0.02 absolute regression
on any predeclared adequately sampled language/access slice, and no reduction in
gold-fact evidence coverage. Report paired bootstrap confidence intervals and
raw sample counts; if underpowered, collect more cases rather than declaring a
win from the point estimate.

For synthesis, provisional targets are at least 95% claim–citation correctness,
90% claim completeness, no answers on denied-only deterministic fixtures, and
at most 5% unsupported/wrong answered cases while retaining at least 80% coverage
of answerable cases. Report confidence intervals; a 60-case holdout cannot certify
rare production failures. Tune thresholds only on calibration cases. Compare
the calibrated rule with prompt-only abstention and deterministic evidence
validation. Do not use a universal cosine cutoff, RRF score or the model's stated
confidence as a probability. [Selective QA under domain shift](https://arxiv.org/abs/2006.09462)
motivates testing calibration outside the development distribution; recalibrate
after model, corpus or language-distribution changes. If coverage/risk cannot both
meet the chosen gate, ship a narrower answer capability or more evidence work.

For an optional reranker, propose a capped 40-candidate experiment and a measured
p95 end-to-end increase no greater than 20%, with a separately agreed monetary
cap per answer. Neither target is a measured baseline or an approved spend. Its
extra provider call is unacceptable unless the quality gate passes. Compare
retrieval-only ranking before expensive generated-answer evaluations.

## Phased implementation tasks, if approved

| Phase / effort | File-level work and dependencies | Exit evidence |
| --- | --- | --- |
| **R0 — baseline, 2–4 days** | Add retrieval fixtures/qrels and scorer module under the shared evaluation track's agreed fixture/runner home; do not pre-empt its schema. Extend relevant assertions in `packages/knowledge/test/native-search-hybrid.test.ts`, `packages/retrieval/test/fusion.test.ts`, `worker/src/run/pa-tools/knowledge.test.ts` and `api/test/knowledge-summary.test.ts`. Record metadata-only versus chunk-body fulltext behavior and latest/published semantics. | 60-case pilot manifest, deterministic failing parity/quote fixtures against the inspected behavior, stage timings from an approved later run; no invented baseline numbers. |
| **R1 — model parity, 2–3 days** | Pass `context.modelClient.embeddingModel` with the vector in `worker/src/run/pa-tools/knowledge.ts`. Make missing model identity an explicit typed state or paired embedding result, using existing conventions; retain model filtering. Keep any shared query-embedding refactor bounded and review attribution before sharing API caches with tools. Update `docs/standards/embeddings.md` if the caller contract changes. Depends on R0. | A semantic-only relevant document is returned through the real agent caller with a matching model; mismatched model, absent model and provider outage remain lexical and authorized. Browser and agent runs with equivalent principals retrieve the expected corpus. |
| **R2 — evidence and validation, 5–8 days** | Extend `packages/knowledge/src/types.ts`, `native-search-hybrid.ts`, `api/src/contracts/knowledge-base.ts`, `api/src/services/knowledge-summary.ts` and route, plus `worker/src/run/pa-tools/knowledge.ts`/`knowledge-basis.ts`, to preserve exact evidence identity. Split cohesive modules as needed to respect the 500-line cap. Implement structural quote checks, typed answer outcomes, bounded repair and final authority recheck. Expand `api/test/knowledge-summary.test.ts`, knowledge access/version tests and worker exact-version tests. Depends on R1 and agreed source-version policy. | Fabricated quotes/IDs and unsupported output cannot pass merely because one citation is valid. Revoke/change/delete cases are covered. No source text reaches a new provider before authority/admission checks. Expanded corpus and human-reviewed support scoring are available. |
| **R3 — reachable answer/source flow, 3–5 days** | Add the opt-in Documents answer action/facade to `admin/src/pages/SearchPage.tsx` and `admin/src/facades/search/`; reuse `admin/src/components/features/knowledge/KnowledgeDocumentPane.tsx`, existing version history and `admin/src/navigation/knowledge-surfaces.ts`. Add a reusable evidence renderer only where required. Update all supported search locales and document behavior in the knowledge/search guide. Depends on R2; do not expose weak citations first. | Local headless Playwright journey covers answer → cited version/span → Back/reload, 390/1280 layouts, partial/no-evidence/failure/revocation states. No second navigation or document-reader implementation. |
| **R4 — measured ranking/extraction experiment, 4–7 days, optional** | After R0–R3 identify a ranking failure, isolate document configuration in `packages/knowledge/src/native-search-hybrid.ts` instead of changing shared memory scoring blindly. Compare depth/diversity/packing before adding one admitted rerank adapter in `packages/runtime/src/inference/`. If the problem is structure, change `packages/knowledge/src/chunking.ts` and `worker/src/control/knowledge-extract.ts` with a versioned projection design, not both ranking and chunking in one experiment. A new projection/schema migration needs separate review and `docs/standards/build-and-release.md`. | Held-out gains exceed provisional gates, costs/latency accepted, independently checked model/dependency licenses. Failed experiments leave the current retriever selected. |
| **R5 — conditional research, 2–4 days per spike; implementation unestimated** | Only after a labeled failure cluster remains: one model-judged query rewrite with a strict call budget, or a small per-team GraphRAG experiment. Query transformations never alter selected team, principal or explicit filters. Graph derived records inherit the union of source disclosure requirements. | A named failure class, baseline comparison, deletion/revocation proof and a separate implementation decision. No unattended loop or production graph index is authorized here. |

R2 and R3 form one user-visible capability; do not declare cited answers delivered
after an API-only change. The first phase may complete independently because its
existing Search and agent-tool doorways already exist. Shared runner work and
annotation/decision waiting time are not double-counted in these estimates.

Future focused tests run through Turbo with `DATABASE_URL` exported, per the
[testing standard](../../standards/testing.md); use exclusive migrated databases
for access/race fixtures and the hosted encryption ring when required. Reuse
`packages/knowledge/test/native-search-access.test.ts`,
`packages/knowledge/test/version-disclosure-where.test.ts`,
`api/test/team-boundary-agents-knowledge-db.test.ts`,
`worker/test/db/knowledge-version-authority.test.ts`, and ingestion tests rather
than constructing a competing fake authorization model. Future worker changes
require its bounded rebuild. Route portable heavy checks to Maxis/Fedora after
checking load; keep browser verification local/headless and out of CI. This
planning change needs only link/whitespace/diff review.

## Migration, rollout and rollback

R1 needs no data migration or re-embedding. R2 can initially add response evidence
metadata from existing rows. Define the API output transition explicitly for
external consumers; inspect usage before making its stronger answer schema
mandatory. Do not keep a permanent weaker validation path. If an early rollout
must be disabled, disable synthesis and retain authorized search results rather
than returning unsupported answers under the old contract.

Ship evidence validation in shadow scoring first on consented synthetic/replay
inputs, then make it authoritative for the opt-in summary. No hidden production
document export for evaluation. Keep reports source-scoped, with deletion and
retention inherited from the shared evaluation contract. Source revocation stops
new disclosure even when a retained citation, previously computed vector or
cached model answer still exists.

Any changed extraction/chunking/model configuration is a new index generation.
Record generation identity before rebuilding; use the existing queue with bounded
jobs and source/model/version fences agreed with the workflow track. Build and
validate a new projection alongside the active one before switching. Do not
replace append-only historical versions or delete the sole reproducible source
projection just to recover a failed index job. Account for temporary storage and
double indexing cost. Rollback selects the previous compatible generation; a
vector-width change follows the embedding standard's explicit migration and
cannot be rolled back by comparing incompatible vectors. Existing stalled jobs
remain available to demonstrate recovery; never hand-delete them to pass tests.

## Choices still needed

1. Approve R0 + R1 only, or also R2 + R3 as the first product increment. Decide
   who provides and adjudicates real document questions; synthetic-only gains
   have a clear practical limit.
2. Decide whether document search is latest-readable or published-by-default,
   and how an explicit draft result is identified. Preserve current behavior
   until this decision is made; always cite what was actually used.
3. Decide whether `fulltext` document mode should search bodies as its name
   suggests. Measure its current metadata-only contract before changing it;
   this is a separate UX/search decision, not necessary to fix R1.
4. Choose risk/coverage and latency/cost budgets after the baseline, including
   whether a model-based support verifier runs on every opt-in answer or only
   offline initially. Structural validation alone cannot claim semantic proof.
5. Choose durable extracted-text retention and source-location support before
   promising persistent PDF/table citations. Existing hashes/offsets are useful
   but not a complete PDF location model.
6. Only if R4 earns it: local versus hosted reranking, admissible providers,
   processing regions, model licenses and hardware budget. No recommendation in
   this document grants permission to send private material to a new service.

Self-review: existing capabilities are distinguished from gaps and hypotheses;
identity-aware fusion is credited; natural-language judgments remain model-owned;
document and conversation-memory scope is separated; access/version revocation,
UI doorways, primary sources, independent licensing, evaluation and rollback are
specified. No quality uplift, production incident or execution result is claimed.
