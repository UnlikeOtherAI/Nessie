# Graph- and ontology-grounded retrieval, and agent memory (2024–2026)

> Checked independently on 2026-12-10. Corrections are listed under [Verification](#verification-2026-12-10) at the end of this file and override the text they name.

Research completed 9 December 2026. This section covers public literature, not the Nessie codebase. It builds on, rather than repeats, Nessie's earlier work on hybrid ranking, reranking and learned-memory budgets.

## Scope, verification and the central distinction

Every work below was checked against a primary abstract or official project page. The twelve entries marked **M+E** also had their method and evaluation sections read. Numbers are reported only from those sources. Several 2026 papers are still arXiv preprints; their results should be treated as provisional, not as independent reproduction.

The most important distinction is between:

- **Extracted-graph systems**, which use an LLM to turn text into entities, triples, communities or summaries before retrieval. Microsoft GraphRAG, LightRAG, HippoRAG, RAPTOR, OG-RAG, AutoSchemaKG, A-MEM and most vendor memory graphs belong here.
- **Existing-graph systems**, which retrieve over a graph already supplied as curated triples, relational rows or linked documents. GNN-RAG, Think-on-Graph, ToG-2, enterprise text-to-SPARQL and GraphRAGProv belong mainly here. HippoRAG's Personalized PageRank (PPR), PathRAG's path pruning and Zep's bi-temporal model can be moved to this setting.

Nessie already has the second kind: typed rows, foreign keys, actions, events, versions and stable identities. Re-extracting that structure would add cost and error without adding information. The useful literature is therefore mostly about query-time seed selection, bounded expansion, ranking, temporal validity and progressive disclosure.

## 1. Graph RAG and related retrieval systems

### 1.1 Microsoft GraphRAG — ADAPT only for repeated global sensemaking

**Citation:** Darren Edge et al., April 2024, arXiv:2404.16130, [*From Local to Global: A Graph RAG Approach to Query-Focused Summarization*](https://arxiv.org/abs/2404.16130). **M+E.**

- **Claim:** LLM-built entity communities and their summaries improve comprehensiveness and diversity on corpus-level questions that flat vector RAG cannot answer well.
- **Mechanism and cost:** **Extracted graph.** Indexing performs entity/relation and claim extraction, hierarchical Leiden community detection and LLM summaries; querying map-reduces community answers. A roughly one-million-token podcast corpus took 281 minutes to index. Evaluation used two corpora of about 1–1.7M tokens and 125 generated questions per dataset. Global conditions won 72–83% on comprehensiveness and 62–82% on diversity against vector RAG; root summaries used over 97% fewer query tokens than map-reducing source text.
- **Criticism:** Evaluation concerns global questions only and uses LLM-generated questions and judges. Later controlled work shows poor detail and null-question behavior and large prompt costs. This is not evidence for ordinary entity lookup.
- **Verdict:** Do not build the general pipeline. Consider deterministic, versioned rollups only for a stable project or channel with many repeated global questions; retain source links and measure amortization.

### 1.2 LazyGraphRAG — ADAPT the deferred-computation principle

**Citation:** Darren Edge, Ha Trinh and Jonathan Larson, November 2024, Microsoft Research, [*LazyGraphRAG: Setting a new standard for quality and cost*](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/).

- **Claim:** Deferring graph construction and summarization until query time can approach full GraphRAG quality at vector-RAG indexing cost.
- **Mechanism and cost:** **Extracted graph, deferred.** Vector-style indexing is cheap; best-first retrieval and iterative deepening create only query-relevant structure. Microsoft reports indexing at 0.1% of full GraphRAG and query costs scalable from vector-RAG-like to full GraphRAG-like. It is an official engineering report, not a peer-reviewed paper.
- **Criticism:** Moving LLM work to the read path increases tail latency. GraphRAG-Bench still measured about 591k indexing-associated tokens for LazyGraphRAG in its setup, so the label “lazy” does not make the mechanism free.
- **Verdict:** Build lightweight identifiers and compute a subgraph or summary only when a query needs it. Do not introduce a second query engine merely to imitate the brand.

### 1.3 DRIFT Search — ADAPT broad-to-narrow exploration

**Citation:** Julian Whiting et al., October 2024, Microsoft Research, [*Introducing DRIFT Search*](https://www.microsoft.com/en-us/research/blog/introducing-drift-search-combining-global-and-local-search-methods-to-improve-quality-and-efficiency/) and [official method documentation](https://microsoft.github.io/graphrag/query/drift_search/).

- **Claim:** Community-level context can provide a broad starting point for local, detailed search.
- **Mechanism and cost:** **Extracted graph.** A primer selects community reports and generates an initial answer and follow-up questions; local search then expands and ranks a question–answer hierarchy. It adds multiple generative calls on top of GraphRAG indexing. Microsoft reports stronger local answers but supplies no general per-query token or latency guarantee.
- **Criticism:** It inherits extraction cost and the risk of answer-led rather than evidence-led expansion. Global summaries can omit the detail needed by the follow-up.
- **Verdict:** Use a small typed seed set to generate at most one or two follow-up retrieval steps, with hard call and evidence budgets. Do not require precomputed community reports.

### 1.4 LightRAG — ADAPT dual-level seeding, not graph extraction

**Citation:** Zirui Guo et al., October 2024, arXiv:2410.05779; Findings of EMNLP 2025, [*LightRAG: Simple and Fast Retrieval-Augmented Generation*](https://arxiv.org/abs/2410.05779).

- **Claim:** Entity-level and theme-level retrieval over an LLM-built graph can improve multi-document answers while supporting incremental updates.
- **Mechanism and cost:** **Extracted graph.** Indexing extracts entities, relations and descriptions; querying extracts low- and high-level keywords, performs vector matching and adds one-hop neighborhoods. GraphRAG-Bench measured 474,172 total indexing tokens and 710 seconds for one 56k-token book; its prompt was commonly around 10k tokens.
- **Criticism:** Original evaluation relied heavily on LLM win rates later shown to be biased. An unbiased evaluation found its advantage over naive RAG disappeared or reversed in its setting.
- **Verdict:** Keep separate specific-entity and broad-theme seed channels and a tightly capped one-hop expansion. Existing typed links replace extraction; raw text remains available beside the graph.

### 1.5 HippoRAG — ADOPT PPR over the existing graph

**Citation:** Bernal Jiménez Gutiérrez et al., May 2024, NeurIPS 2024, arXiv:2405.14831, [*HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models*](https://arxiv.org/abs/2405.14831).

- **Claim:** PPR over an entity–passage graph retrieves multi-hop evidence in one step more cheaply than iterative retrieval.
- **Mechanism and cost:** **Extracted graph by default, portable to an existing graph.** Offline OpenIE creates triples and synonym links; online named-entity recognition seeds PPR, whose scores rank passages. The authors report up to 20% gains and 10–20× lower cost and 6–13× lower latency than IRCoT in their multi-hop setting.
- **Criticism:** It loses context in entity-only triples and underperforms on discourse and factual tasks outside its original benchmarks. Entity-linking errors and graph sparsity propagate directly into PPR.
- **Verdict:** Use PPR as one candidate generator over authorized typed rows and document nodes, with lexical/vector seeds and passage scores retained. Skip OpenIE.

### 1.6 HippoRAG 2 — ADOPT the graph+passage ranking pattern

**Citation:** Bernal Jiménez Gutiérrez et al., February 2025, ICML 2025, arXiv:2502.14802, [*From RAG to Memory: Non-Parametric Continual Learning for Large Language Models*](https://arxiv.org/abs/2502.14802). **M+E.**

- **Claim:** Adding passage nodes and query-to-triple seeding to PPR fixes HippoRAG's losses on factual and sensemaking tasks while improving associative retrieval.
- **Mechanism and cost:** **Extracted graph by default, highly portable.** Indexing still creates OpenIE triples; query-time embeddings select triples and passages, an LLM filters triples, and PPR ranks passage nodes. On 11,656 MuSiQue passages, indexing used 9.2M input and 3M output tokens and 99.5 minutes; query time was 1.2 seconds versus 0.3 for NV-Embed and 10.7–13.3 for GraphRAG/LightRAG. The paper reports a 7% associative-memory improvement and stronger overall F1.
- **Criticism:** Standard dense retrieval remains cheaper and uses less memory. Query-time LLM filtering can remove relevant phrases; the paper's own failure analysis found this in 8% of inspected cases. GraphRAG-Bench confirms good but not universal wins.
- **Verdict:** This is the best architectural starting point: typed entities plus canonical document/version nodes, PPR or an ablated bounded alternative, and direct text evidence. Replace triple filtering with deterministic type and access checks; make any generative filter an experiment, not the default.

### 1.7 RAPTOR — SKIP as a general graph layer

**Citation:** Parth Sarthi et al., January 2024, ICLR 2024, arXiv:2401.18059, [*RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval*](https://arxiv.org/abs/2401.18059).

- **Claim:** Recursively clustered and summarized chunks provide useful retrieval at several abstraction levels.
- **Mechanism and cost:** **Extracted hierarchy, not a semantic graph.** Embedding and clustering alternate with LLM summarization at write time; retrieval uses the resulting tree. It reported +20 absolute points on QuALITY with GPT-4. GraphRAG-Bench measured 115,541 indexing tokens for one 56k-token book.
- **Criticism:** Summaries introduce noise and can hurt simple and multi-hop QA. HippoRAG 2 found degradation outside discourse tasks; the systematic RAG comparison also found no consistent advantage over ordinary RAG.
- **Verdict:** Do not add a corpus-wide summary tree. Long-document, version-linked summaries may help a separate document-reading task, but are not the ontology retrieval layer.

### 1.8 PathRAG — ADOPT bounded, evidence-preserving paths

**Citation:** Boyu Chen et al., February 2025, AAAI 2026, arXiv:2502.14902, [*PathRAG: Pruning Graph-based Retrieval Augmented Generation with Relational Paths*](https://arxiv.org/abs/2502.14902).

- **Claim:** Selecting a few reliable relational paths is less noisy than returning communities or all immediate neighbors.
- **Mechanism and cost:** **Extracted graph in the paper, directly usable on an existing graph.** Query keywords retrieve nodes; decayed resource flow and early stopping prune paths between seed pairs; top paths are serialized in reliability order. Defaults are 40 seed nodes and 15 paths. It reports average win rates of 59.93% over GraphRAG and 57.09% over LightRAG and a 7.06% average metric improvement on SQuALITY.
- **Criticism:** Most results are LLM-judged, although order was alternated and reference metrics were also used. Path extraction between every seed pair can grow quadratically and still depends on entity-link quality.
- **Verdict:** Use typed, direction-aware, short paths with per-edge caps and a global candidate budget. Flow scoring is optional; simple shortest or highest-weight paths are the required baseline.

### 1.9 GNN-RAG — SKIP the learned reasoner for now

**Citation:** Costas Mavromatis and George Karypis, May 2024, arXiv:2405.20139, [*GNN-RAG: Graph Neural Retrieval for Large Language Model Reasoning*](https://arxiv.org/abs/2405.20139).

- **Claim:** A GNN can choose answer candidates over a dense KG subgraph, while shortest connecting paths give a small LLM an interpretable explanation.
- **Mechanism and cost:** **Existing curated KG.** Query-time entity linking and neighborhood extraction feed a trained GNN; shortest paths are verbalized to a 7B tuned LLM. It reports +8.9–15.5 F1 points on multi-hop/multi-entity WebQSP and CWQ subsets.
- **Criticism:** It needs task-specific GNN and LLM training. The CWQ seed subgraph contains an answer in only 79.3% of questions, showing the hard recall ceiling imposed by entity linking and neighborhood selection.
- **Verdict:** Do not train a GNN before proving deterministic expansion is insufficient. Reuse answer-candidate-plus-shortest-path evaluation, not the neural stack.

### 1.10 Think-on-Graph — SKIP LLM-guided beam search

**Citation:** Jiashuo Sun et al., July 2023, ICLR 2024, arXiv:2307.07697, [*Think-on-Graph: Deep and Responsible Reasoning of Large Language Model on Knowledge Graph*](https://arxiv.org/abs/2307.07697).

- **Claim:** An LLM can iteratively select relations and entities along KG paths and improve multi-hop reasoning without training.
- **Mechanism and cost:** **Existing curated KG.** Each hop uses LLM relation and entity pruning plus a sufficiency decision. Standard ToG needs at most `2ND + D + 1` LLM calls; relation-only ToG-R needs `ND + D + 1`. It reports state-of-the-art results on six of nine datasets in its setting.
- **Criticism:** Many calls, variable trajectories and poor fit for a 4–8B read path. Some gains come from the LLM supplementing missing KG facts, which weakens source attribution.
- **Verdict:** Use model-generated typed expansion constraints once, then deterministic graph search. Do not put an LLM in charge of every hop.

### 1.11 Think-on-Graph 2.0 — ADAPT tightly coupled graph and text retrieval

**Citation:** Shengjie Ma et al., July 2024, arXiv:2407.10805, [*Think-on-Graph 2.0*](https://arxiv.org/abs/2407.10805).

- **Claim:** Alternating entity-guided document retrieval and context-guided graph pruning improves deep retrieval over loosely concatenated KG and text results.
- **Mechanism and cost:** **Existing KG plus documents.** Each round discovers relations/entities, scores their associated text, prunes using dense retrieval or a reranker, and asks the LLM whether to stop. Its efficient relation-pruning form needs at most `2D + (D−1) + 1` calls; depth and width three worked well in experiments. It reports best results on six of seven datasets with GPT-3.5.
- **Criticism:** Still iterative and generative. The small custom financial set had only 97 questions, and full Wikipedia/Wikidata evaluations risk parametric contamination.
- **Verdict:** Alternate graph and text at most two or three rounds when the first answer is incomplete. Replace per-round sufficiency generation with a cheap evidence-coverage rule where possible.

### 1.12 StructRAG — ADAPT by rendering existing types, not restructuring text

**Citation:** Zhuoqun Li et al., October 2024, ICLR 2025, arXiv:2410.08815, [*StructRAG: Boosting Knowledge Intensive Reasoning of LLMs via Inference-time Hybrid Information Structurization*](https://arxiv.org/abs/2410.08815).

- **Claim:** Different questions benefit from different structures—tables, graphs, lists or algorithms—chosen at inference time.
- **Mechanism and cost:** **Extracted structure at query time.** A learned router selects a structure, an LLM converts retrieved documents into it, and another generation answers. This adds query-time model calls and tokens rather than a separate graph index. The paper reports strong knowledge-intensive results, especially on scattered evidence.
- **Criticism:** Restructuring can invent or drop facts and duplicates work when the source is already typed. Public independent cost comparisons are limited.
- **Verdict:** Select compact renderings from the entity/action schema: a ticket table, event timeline, typed path or document outline. Do not ask an LLM to rediscover structure from raw chunks.

### 1.13 KAG — ADAPT schema constraints, logical operators and mutual links

**Citation:** Lei Liang et al., September 2024, WWW 2025 Companion, arXiv:2409.13731, [*KAG: Boosting LLMs in Professional Domains via Knowledge Augmented Generation*](https://arxiv.org/abs/2409.13731).

- **Claim:** Professional QA needs schema-aware knowledge, logical-form planning and deterministic operators in addition to vector similarity.
- **Mechanism and cost:** **Both extracted and expert graphs.** The builder supports open and schema-constrained extraction plus raw-chunk links; the solver decomposes questions into retrieval, sort, math, deduction and output operations, with iterative repair. The paper reports 19.6% and 33.5% relative F1 improvements on HotpotQA and 2Wiki, plus two Ant Group applications.
- **Criticism:** It is a large stack with extraction, alignment, planning and reflection costs. Its schema-constrained path still requires domain-authoring effort, and reported results are not a reason to adopt the whole framework.
- **Verdict:** Keep typed action plans, allowlisted deterministic operators, domain/range checks and canonical source links. Use text retrieval as a fallback when structured coverage is insufficient.

### 1.14 OG-RAG — ADAPT minimal ontology-grounded context cover

**Citation:** Kartik Sharma, Peeyush Kumar and Yunqing Li, December 2024, EMNLP 2025, arXiv:2412.15235, [*OG-RAG: Ontology-Grounded Retrieval-Augmented Generation for Large Language Models*](https://aclanthology.org/2025.emnlp-main.1674/). **M+E.**

- **Claim:** Ontology-grounded hyperedges and a minimum-cover retriever produce compact, attributable domain context.
- **Mechanism and cost:** **Extracted graph guided by a given ontology.** Preprocessing maps documents to ontology facts and flattens them into hyperedges; greedy retrieval covers relevant concepts with few hyperedges and makes no extra LLM calls. Preprocessing needs roughly `(|D|+|O|)/context_size` calls. Across four LLMs the authors report +55% accurate-fact recall and +40% response correctness, with at most two seconds added query time in their setup.
- **Criticism:** Two small agriculture datasets and one news dataset, semi-automated ontologies and no evidence that hypergraph conversion is worthwhile when facts already exist. Broad context still reduced relevance in a few cases.
- **Verdict:** Use the cover objective over existing typed objects and source spans: retrieve the smallest set of records that covers required entities, relations and evidence. Do not materialize a second hypergraph.

### 1.15 AutoSchemaKG — SKIP autonomous schema induction

**Citation:** Jiaxin Bai et al., May 2025, arXiv:2505.23628, [*AutoSchemaKG: Autonomous Knowledge Graph Construction through Dynamic Schema Induction from Web-Scale Corpora*](https://arxiv.org/abs/2505.23628).

- **Claim:** LLMs can extract triples and induce a useful schema without a predefined ontology at billion-edge scale.
- **Mechanism and cost:** **Extracted graph and schema.** Batched LLM extraction, conceptualization and schema induction produce ATLAS with over 900M nodes and 5.9B edges from over 50M documents. The authors report 95% semantic alignment with human schemas and gains on multi-hop and MMLU evaluations.
- **Criticism:** Scale is not evidence of correctness, and 95% alignment leaves consequential schema drift. No practical cost model fits a team workspace with changing typed rows.
- **Verdict:** Keep the product ontology explicit, reviewed and versioned. Schema suggestions may be reviewed offline, never silently inducted into production.

## 2. Critical evaluations and 2026 scaling evidence

### 2.1 RAG vs GraphRAG systematic evaluation — ADOPT its routing and evaluation conclusions

**Citation:** Haoyu Han et al., February 2025; revised March 2026, KDD 2026, arXiv:2502.11371, [*RAG vs. GraphRAG: A Systematic Evaluation and Key Insights*](https://arxiv.org/html/2502.11371v3). **M+E.**

- **Claim:** RAG and GraphRAG win on different query types, so selection or integration beats a universal preference for graphs.
- **Mechanism and cost:** Controlled comparison of flat RAG, RAPTOR, KG-only/text, community local/global and HippoRAG 2 across NQ, HotpotQA, MultiHop-RAG, NovelQA and summarization. It measures construction, retrieval, storage and token-matched baselines.
- **Evidence:** Plain RAG had NQ F1 64.78 versus 54.48 for community-global and 63.01 for community-local. HippoRAG 2 was strongest overall on MultiHop-RAG (70.27 versus 67.02 RAG), while global retrieval reached only 19.27 on null questions versus 96.01 for RAG. Only about 65.8% and 65.5% of answer entities appeared in the constructed KG for HotpotQA and NQ. Construction took 135 seconds for RAG, 7,702 for KG-GraphRAG and 5,560 for community GraphRAG in the MultiHop setup. Integration improved the best MultiHop baseline by 6.4% with a 70B reader, at the cost of running both.
- **Criticism:** The graph is still LLM-extracted from text, not a changing operational graph. Query selection adds a model call, while integration increases retrieval and prompt cost; results also depend on the chosen readers and benchmark family.
- **Verdict:** Route by model-understood information need, keep integration as an ablation, and always measure answer-entity coverage, null behavior and token-matched plain RAG.

### 2.2 GraphRAG-Bench — ADOPT stage-specific evaluation and context caps

**Citation:** Zhishang Xiang et al., June 2025; revised February 2026, ICLR 2026, arXiv:2506.05690, [*When to use Graphs in RAG: A Comprehensive Analysis for Graph Retrieval-Augmented Generation*](https://arxiv.org/html/2506.05690v3). **M+E.**

- **Claim:** Graph methods help complex reasoning and some summarization but are inconsistent on fact retrieval and can inflate prompts enough to add noise.
- **Mechanism and cost:** Benchmarks graph construction, retrieval and generation over fact retrieval, complex reasoning, contextual summarization and creative generation on novel and medical corpora. It includes eleven systems and smaller open-source readers.
- **Evidence:** On the novel set, plain reranked RAG scored 60.92 fact accuracy versus 49.29 for MS-GraphRAG, 60.14 for HippoRAG 2 and 58.62 for LightRAG; HippoRAG 2 led complex reasoning at 53.38. MS-GraphRAG prompts grew from about 7,800 to 40,000 tokens as difficulty rose, LightRAG was around 10,000 and HippoRAG 2 around 1,000. Indexing one 56k-token book cost 654,673 tokens for MS-GraphRAG and 329,993 for HippoRAG 2.
- **Criticism:** The benchmark constructs its own ontology/questions and is not an enterprise authorization or fresh-data test.
- **Verdict:** Measure graph construction, retrieval and reading separately; cap evidence growth by task, and include small-model arms. Treat graph breadth as a liability unless recall improves enough to pay for it.

### 2.3 Unbiased GraphRAG evaluation — ADOPT judge-bias controls

**Citation:** Qiming Zeng et al., June 2025, arXiv:2506.06331, [*How Significant Are the Real Performance Gains? An Unbiased Evaluation Framework for GraphRAG*](https://arxiv.org/abs/2506.06331). **M+E.**

- **Claim:** Position, length and trial bias can create or reverse reported GraphRAG gains.
- **Mechanism and cost:** Graph/text-grounded question generation plus AB and BA judging, answer-length alignment, ties and 25 repeated trials. This is expensive offline evaluation, not a query-time method.
- **Evidence:** A LightRAG-versus-itself comparison produced an 80-point false advantage under the old protocol. LightRAG's reported 72% win over naive RAG became a slight loss after correction; FastGraphRAG's remaining advantage was generally below ten win-rate points. The authors also show that a 25-token length difference can produce a 50-point win-rate gap.
- **Criticism:** The replacement framework still uses generated questions and LLM judging, and length alignment failed for some pairs and had to discard them. It reduces rather than eliminates evaluator dependence.
- **Verdict:** Use deterministic answer metrics where possible, blind order, length-aware comparisons, repeated runs and confidence intervals. Never accept a single vendor win-rate table as a design decision.

### 2.4 RAGSearch: agentic RAG versus GraphRAG — ADOPT agentic-plus-graph ablations

**Citation:** Dongzhe Fan et al., April 2026, arXiv:2604.09666, [*Do We Still Need GraphRAG? Benchmarking RAG and GraphRAG for Agentic Search Systems*](https://arxiv.org/abs/2604.09666). **M+E.**

- **Claim:** Agentic search narrows part of the graph advantage through iterative discovery, but explicit graph structure remains strongest and most stable on complex multi-hop tasks.
- **Mechanism and cost:** RAGSearch makes dense RAG and five graph systems interchangeable backends for training-free and RL search agents, with matched backbones and retrieval budgets and full test sets.
- **Evidence:** Single-shot graph gains averaged +0.47 Contain-EM on general QA but +27.23 on multi-hop QA. Search-o1 sometimes hurt dense RAG, while structured GraphSearch improved it, showing that “agentic” alone is not a mechanism. Training-free workflows sometimes beat RL agents. GraphRAG remained better on multi-hop tasks, while dense RAG stayed practical on general QA.
- **Criticism:** Preprint, Wikipedia-heavy tasks, graph construction still LLM-based and not representative of a typed operational workspace.
- **Verdict:** Evaluate one-shot hybrid, iterative hybrid, one-shot graph and iterative graph independently. Do not assume either agentic search or graph structure substitutes for the other.

### 2.5 BM25 scaling study — ADOPT lexical-first scaling and agent-after-ranking

**Citation:** Pengyu Wang et al., July 2026, arXiv:2607.26497, [*BM25 Wins at Scale: A Scaling Study of Retrieval-Augmented Generation Paradigms*](https://arxiv.org/abs/2607.26497). **M+E.**

- **Claim:** As corpus size grows, global lexical candidate ranking overtakes file-system agent exploration, dense retrieval and scalable graph variants.
- **Mechanism and cost:** Twenty-eight strictly nested corpus tiers spanning about 450× hold questions and a fixed relevant/adversarial bedrock constant, while measuring accuracy, construction/query tokens and latency under one reader and judge.
- **Evidence:** A file-system agent cost 39× more query tokens at the bedrock. BM25 overtook it around 10M corpus tokens and led every larger shared tier, approaching a 20-point margin at full scale. Graph systems hit construction walls; BM25 required no LLM construction. Agent reasoning worked best after BM25 discovery rather than instead of it.
- **Criticism:** One corpus/benchmark family and preprint. Nessie's smaller teams and typed rows change the crossover, not the need to test it.
- **Verdict:** Keep BM25 and exact identifiers as mandatory baselines and first-stage retrieval. Use graph expansion and agent reasoning after ranked discovery, not raw-corpus wandering.

## 3. Agent memory

### 3.1 MemGPT/Letta — ADOPT tool-controlled virtual context

**Citation:** Charles Packer et al., October 2023, arXiv:2310.08560, [*MemGPT: Towards LLMs as Operating Systems*](https://arxiv.org/abs/2310.08560).

- **Claim:** Function calls can page information between a bounded working context and external stores, creating the effect of a larger memory.
- **Mechanism and cost:** **Existing external record, no graph required.** The agent edits its working context and reads/writes archival and recall storage through tools. Cost is the agent's search and management calls, not a mandatory global index transformation. Evaluation covers large-document analysis and multi-session chat.
- **Criticism:** Later work shows that full context can match it on short DMR histories, and its behavior depends heavily on model tool discipline and instructions.
- **Verdict:** Keep stable references, explicit reads and compact working state. Do not copy operating-system tiers as duplicate stores; progressive disclosure is the useful idea.

### 3.2 Zep/Graphiti — ADOPT bi-temporal facts and episode provenance

**Citation:** Preston Rasmussen et al., January 2025, arXiv:2501.13956, [*Zep: A Temporal Knowledge Graph Architecture for Agent Memory*](https://arxiv.org/abs/2501.13956). **M+E.**

- **Claim:** Raw episodes plus extracted entities/facts with event-time and transaction-time intervals support changing memory better than static retrieval.
- **Mechanism and cost:** **Extracted temporal graph.** Writes perform entity/fact extraction, resolution and contradiction invalidation; reads use cosine, BM25 and BFS with RRF/MMR/distance/cross-encoder options and return compact fact validity ranges. Four timestamps distinguish when a fact held from when the system learned or expired it.
- **Evidence and criticism:** On LongMemEval-S, Zep used about 1.6k context tokens and 2.58 seconds with GPT-4o versus 115k and 28.9 seconds full context, with 71.2% versus 60.2% accuracy. DMR was nearly saturated by full context (98.0 versus Zep 98.2), and single-session-assistant accuracy fell. The vendor supplies its own evaluation.
- **Verdict:** Adopt the two timelines, raw-source links and non-destructive invalidation. Use hybrid search plus bounded graph expansion; skip community summaries and repeated LLM resolution where canonical identity already exists.

### 3.3 Mem0 and Mem0g — ADAPT selective writes, not a mandatory graph

**Citation:** Prateek Chhikara et al., April 2025, ECAI 2025, arXiv:2504.19413, [*Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory*](https://arxiv.org/abs/2504.19413).

- **Claim:** LLM extraction and add/update/delete/no-op consolidation produce useful compact memory; a graph variant adds temporal and relational benefits.
- **Mechanism and cost:** **Extracted memories and optional extracted graph.** Writes summarize context and compare candidates with similar memories; reads use dense facts or entity/triple retrieval. Mem0 used about 1,764 retrieved tokens versus 26,031 full-context tokens and reported 91% lower p95 latency; Mem0g used 3,616.
- **Evidence and criticism:** Full context scored 72.90 overall, above Mem0 (66.88) and Mem0g (68.44). The graph did not improve multi-hop results and helped mainly temporal/open-domain subsets. Zep's [published rebuttal](https://blog.getzep.com/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory) identifies incorrect competitor roles/timestamps and sequential searches and reports Zep 75.14 after correction; that is also vendor-authored, so neither scoreboard is decisive.
- **Verdict:** Keep candidate-versus-existing-memory comparison and NOOP. Use typed links only where they help temporal or relational queries; benchmark against raw full/lexical history and include ingestion cost.

### 3.4 A-MEM — SKIP self-evolving memory mutation

**Citation:** Wujiang Xu et al., February 2025, NeurIPS 2025, arXiv:2502.12110, [*A-MEM: Agentic Memory for LLM Agents*](https://arxiv.org/abs/2502.12110).

- **Claim:** New notes can generate their own metadata, links and updates to older notes, forming an adaptive Zettelkasten.
- **Mechanism and cost:** **Extracted, self-modifying graph.** Writes generate note attributes, candidate links and memory evolution; reads retrieve seeds plus linked neighbors. The paper reports about 1,200 tokens per memory operation and 5.4 seconds with GPT-4o-mini, while acknowledging multiple write-time calls.
- **Criticism:** MemoryOS reports 13 average calls for its A-MEM configuration, illustrating protocol sensitivity. Self-modifying historical metadata complicates provenance, reproducibility and revocation. Later raw-log retrieval removes much of the claimed need for this structure.
- **Verdict:** Do not let new memories rewrite old semantic state automatically. Use immutable source records, explicit supersession and human-reviewable derived links.

### 3.5 MemoryOS — ADAPT tiers and heat as ranking signals, not deletion

**Citation:** Jiazheng Kang et al., May 2025, EMNLP 2025, arXiv:2506.06326, [*Memory OS of AI Agent*](https://aclanthology.org/2025.emnlp-main.1318/).

- **Claim:** Short-, mid- and long-term tiers with segment/page organization and heat-based promotion improve personalization and efficiency.
- **Mechanism and cost:** **Extracted hierarchical memory.** FIFO moves recent pages to topic segments; visit count, interaction count and recency form heat for promotion/eviction. Retrieval is segment then page plus persona. It reports 3,874 tokens and 4.9 calls per answer versus A-MEM's 2,712 and 13 in its setup.
- **Criticism:** Automatic eviction and persona inference can silently lose evidence and overfit simulated conversations. Results depend on dataset preprocessing and baseline choices.
- **Verdict:** Use recency, access frequency and topic segments as ranking features. Do not delete canonical evidence by heat, and keep persona claims sourced and correctable.

### 3.6 LoCoMo — ADAPT as a small regression set, not a leaderboard

**Citation:** Adyasha Maharana et al., February 2024, ACL 2024, arXiv:2402.17753, [*Evaluating Very Long-Term Conversational Memory of LLM Agents*](https://arxiv.org/abs/2402.17753).

- **Claim:** Long-context and RAG systems still struggle with temporal and causal dependencies over many sessions.
- **Mechanism and cost:** A machine/human pipeline created ten human-verified conversations averaging about 300 turns, 9k tokens and 19 sessions, with QA, event-summary and multimodal tasks. It is an evaluation, so no production index cost applies.
- **Criticism:** Small synthetic corpus, short enough for current full-context models and missing robust knowledge-update coverage. Vendor preprocessing differs, and one adversarial category lacks usable ground truth. The original work found retrieval helpful but well below human performance.
- **Verdict:** Reuse question types and temporal fixtures, but not vendor rankings. Add larger, messier in-house histories, unresolved plans and knowledge updates.

### 3.7 LongMemEval — ADOPT its memory abilities and stage metrics

**Citation:** Di Wu et al., October 2024, ICLR 2025, arXiv:2410.10813, [*LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*](https://arxiv.org/abs/2410.10813).

- **Claim:** Long-term memory should be evaluated as indexing, retrieval and reading over extraction, multi-session reasoning, temporal reasoning, updates and abstention.
- **Mechanism and cost:** Five hundred curated questions sit in scalable user–assistant histories; variants average roughly 115k tokens. Proposed optimizations include session decomposition, fact-augmented key expansion and time-aware query expansion.
- **Evidence and criticism:** Commercial assistants and long-context models show about a 30% accuracy drop. Correct retrieval was necessary about 90% of the time for correct answers, making retrieval metrics meaningful. It remains conversational and mostly excludes tool-use procedures and complex entitlements.
- **Verdict:** Report Recall@k and answer accuracy by all five abilities, plus abstention. Include raw full context where feasible, not only memory vendors.

### 3.8 ReFind raw-log agent search — ADOPT as the mandatory structured-memory counterbaseline

**Citation:** Ruizhe Li et al., August 2026, arXiv:2608.12888, [*When Your Agent Opens the Chat App: Agent-Controlled Search over Raw Chat Logs Rivals Structured Memory*](https://arxiv.org/html/2608.12888v2). **M+E.**

- **Claim:** Agent-controlled lexical search over unmodified chat can recover much of the benefit attributed to elaborate memory structures.
- **Mechanism and cost:** **Existing raw record.** Turn-level BM25 plus iterative reformulation, session RRF, local context, temporal narrowing and seen-session skipping; a separate answer stage reasons over notes. No LLM indexing. It averages 2.5–2.6 searches and five LLM calls per query.
- **Evidence and criticism:** Across about 2,800 MemoryAgentBench questions, ReFind averaged 58.2 versus HippoRAG 2's 53.2 and single-shot BM25's 48.8. LongMemEval-S/M reached 93.2±3.3 and 89.3±6.0 with GPT-5-mini. Baselines are partly reused, controller budgets are not all matched, and the method is aimed at precise retrieval rather than cheap low-latency recall.
- **Verdict:** Always compare against agentic raw-history search. Structured graph retrieval must earn its index and latency cost by abstraction, relational coverage or cheaper repeated recall.

### 3.9 LongMemEval-V2 — ADOPT experience and procedure evaluation

**Citation:** Di Wu et al., May 2026, ICML 2026, arXiv:2605.12493, [*LongMemEval-V2: Evaluating Long-Term Agent Memory Toward Experienced Colleagues*](https://arxiv.org/abs/2605.12493). **M+E.**

- **Claim:** Memory evaluation should cover static/dynamic state, workflows, environment gotchas and premise awareness over very long agent trajectories.
- **Mechanism and cost:** Four hundred fifty-one human-curated questions pair with up to 500 trajectories and 115M tokens. AgentRunbook-R uses typed knowledge pools; AgentRunbook-C gives a coding agent raw trajectory files to gather compact evidence.
- **Evidence and criticism:** AgentRunbook-C scored 72.5% versus 48.5% for the strongest RAG baseline and 69.3% for an off-the-shelf coding agent, but with high latency. This supports agentic evidence gathering, not a claim that it is always economical.
- **Verdict:** Add procedure and failure-mode questions to in-house evaluation and report accuracy–latency frontiers. Separate evidence returned by memory from downstream task success.

### 3.10 AgentMemGate — ADOPT staged, unresolved facts

**Citation:** Chirag Sharma, Benjamin Fowlersmith and Karime Maamari, October 2026, arXiv:2610.07707, [*AgentMemGate: Addressing Speculation Contamination in Conversational Assistant Memory*](https://arxiv.org/abs/2610.07707).

- **Claim:** A plan must not become a current-state fact until confirmed, and final-state benchmarks miss this contamination.
- **Mechanism and cost:** **Write-time lifecycle, not a retrieval algorithm.** A gate classifies statements as speculation, completed event, correction or other; speculation stays staged with promotion/deletion conditions. This adds a write-time decision, not mandatory read-time graph work.
- **Evidence and criticism:** On 147 held-out conversations, Mem0 and Graphiti asserted unresolved plans as current for 35.2% and 27.3% of pending plans. Gating raised the core task score from 65% to 95%, but realistic field matching remained a bottleneck. Preprint and profile-store-specific.
- **Verdict:** Store observations, plans, corrections and confirmations as distinct event types with validity and provenance. Do not overwrite current state from an unresolved statement.

## 4. Agentic retrieval, context and structured data

### 4.1 Contextual Retrieval — ADAPT deterministic chunk context

**Citation:** Anthropic, September 2024, [*Introducing Contextual Retrieval*](https://www.anthropic.com/research/contextual-retrieval).

- **Claim:** A short chunk-specific explanation added before embedding and BM25 reduces retrieval failure.
- **Mechanism and cost:** **Extracted context at write time.** Claude receives the whole document and each chunk, usually adding 50–100 tokens per chunk. Anthropic estimated $1.02 per million document tokens with prompt caching in its setup. It reports top-20 failure falling 35% with contextual embeddings, 49% when also contextualizing BM25 and 67% with reranking.
- **Criticism:** Vendor evaluation, extra generation and possible context errors. It does not address typed entities or authorization.
- **Verdict:** Prefix chunks deterministically with team-scoped type, title, parent, project and version/date where those fields exist. Use an LLM only for documents whose context is genuinely ambiguous and measure the benefit.

### 4.2 Late chunking — ADOPT where the embedding model supports it

**Citation:** Michael Günther et al., September 2024, arXiv:2409.04701, [*Late Chunking: Contextual Chunk Embeddings Using Long-Context Embedding Models*](https://arxiv.org/abs/2409.04701).

- **Claim:** Encoding a whole document before pooling token embeddings into chunks preserves context without an extra LLM call.
- **Mechanism and cost:** **Embedding-only indexing.** A long-context encoder sees full text, then mean-pools token vectors by chunk boundaries. No generative calls; compute and memory rise with document length, so macro-chunks with overlap handle long inputs.
- **Evidence and criticism:** Across three models and four BEIR datasets, late sentence chunking improved nDCG@10 by 3.63% relative; fixed and semantic chunking also improved. It can hurt needle tasks whose surrounding text is irrelevant, and training comparisons are limited.
- **Verdict:** Use for context-dependent long documents after testing against naive chunks. Keep deterministic metadata prefixes for the BM25 arm, which late chunking does not address.

### 4.3 Provider context engineering — ADOPT hybrid upfront plus just-in-time retrieval

**Citation:** Anthropic, September 2025, [*Effective context engineering for AI agents*](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents).

- **Claim:** The goal is the smallest high-signal context, often combining lightweight identifiers with agent-directed just-in-time reads.
- **Mechanism and cost:** **Existing record and progressive disclosure.** Stable instructions and a small tool set stay upfront; agents navigate paths, queries and metadata on demand, with notes or compaction for long work. Exploration costs more turns and can fail without good tools.
- **Criticism:** This is practitioner guidance, not a controlled evaluation. Provider-specific prompt-cache claims should be measured against each Nessie model route.
- **Verdict:** Put stable ontology/tool descriptors before variable content to preserve prefix caching; return compact references and fetch evidence on demand. Use one-shot retrieval for simple questions and iterative retrieval only when evidence is insufficient.

### 4.4 Enterprise SQL knowledge-graph benchmark — ADOPT a semantic layer for analytical questions

**Citation:** Juan F. Sequeda, Dean Allemang and Bryon Jacob, November 2023, arXiv:2311.07509, [*A Benchmark to Understand the Role of Knowledge Graphs on Large Language Model's Accuracy for Question Answering on Enterprise SQL Databases*](https://arxiv.org/abs/2311.07509).

- **Claim:** Business concepts and mappings can make enterprise QA much more accurate than prompting raw SQL DDL.
- **Mechanism and cost:** **Existing relational graph plus ontology.** GPT-4 generates SQL from DDL or SPARQL from an OWL ontology and R2RML mappings, with execution accuracy as the metric. It uses 43 insurance questions and a 13-table subset.
- **Evidence and criticism:** Accuracy was 16.7% for SQL versus 54.2% for SPARQL, especially because high-schema questions went from 0% to about 35–39%. The sample and model are old and small, and the setup does not justify replacing safe parameterized actions with free-form SPARQL.
- **Verdict:** Give analytical agents a curated semantic layer of business concepts, joins and metrics. Do not flatten structured questions into document RAG or expose 635 physical models without semantics.

### 4.5 Ontology-Based Query Check — ADOPT deterministic plan validation and abstention

**Citation:** Dean Allemang and Juan F. Sequeda, May 2024, ISWC 2024, arXiv:2405.11706, [*Increasing the LLM Accuracy for Question Answering: Ontologies to the Rescue!*](https://arxiv.org/abs/2405.11706).

- **Claim:** Domain/range and path validation catches wrong generated queries, while bounded repair and explicit unknowns reduce wrong answers.
- **Mechanism and cost:** **Existing ontology.** Deterministic SPARQL rules check properties, domain, range, path compatibility and IRI output; an LLM gets at most three repair rounds. Validation itself needs no generative call.
- **Evidence and criticism:** On the same 43-question benchmark, accuracy reached 72.55%, 8% returned unknown and the error rate was 19.44%. It uses closed-world assumptions in places and does not cover all OWL/SPARQL constructs.
- **Verdict:** Validate every model-proposed action/query plan against the ontology and access policy before execution. Return “cannot answer” rather than execute an invalid or unsupported plan.

### 4.6 LLMaEL entity linking — ADOPT constrained identifiers with LLM context

**Citation:** Amy Xin et al., July 2024, CIKM 2025, arXiv:2407.04020, [*LLMaEL: Large Language Models are Good Context Augmenters for Entity Linking*](https://arxiv.org/abs/2407.04020).

- **Claim:** LLM-generated mention context helps specialized entity linkers on long-tail entities without asking the LLM to invent a KB identifier.
- **Mechanism and cost:** **Existing KB.** At write/read time, an LLM produces a mention-centered description; a traditional EL model or fine-tuned variant maps it to a canonical ID. It reports improvements on six standard datasets.
- **Criticism:** Extra generation is unnecessary for exact IDs and ordinary names; broad world knowledge can import unsupported links. The useful boundary is candidate generation versus authoritative assignment.
- **Verdict:** Resolve structured mentions and exact aliases first. Use lexical/vector candidates and optional LLM descriptions only for ambiguity, then choose or reject against the team's canonical entity list with provenance.

## 5. Access control and provenance

### 5.1 Retrieval Pivot Attacks — ADOPT per-hop authorization as a hard invariant

**Citation:** Scott Thornton, February 2026, arXiv:2602.08668, [*Retrieval Pivot Attacks in Hybrid RAG*](https://arxiv.org/abs/2602.08668). **M+E.**

- **Claim:** An authorized vector seed can become an unauthorized graph-traversal capability if access is checked only before entity linking.
- **Mechanism and cost:** **Existing chunk–entity graph with simulated tenants.** Vector prefiltering is followed by entity linking and BFS. Per-hop authorization adds a predicate at each expansion; edge allowlists, budgets, trust weighting and merge filtering are secondary.
- **Evidence and criticism:** In the synthetic corpus, 95% of benign queries leaked through organic entities; Enron had retrieval pivot risk 0.695 with a mean of 7.1 leaked items. Per-hop authorization eliminated measured leakage. Results use synthetic sensitivity labels and a particular bipartite topology, so exact rates do not transfer.
- **Verdict:** Non-negotiable: evaluate team and entity access at every seed and every hop before content or privileged metadata enters context. Filtered-out nodes must not influence returned evidence; final filtering alone is insufficient.

### 5.2 MAP-Graph — ADAPT provenance-derived trust separately from permission

**Citation:** Yiqi Wang et al., August 2026, arXiv:2608.10509, [*MAP-Graph: Provenance-Aware Shared Memory for Multi-Agent Workflows*](https://arxiv.org/abs/2608.10509).

- **Claim:** Lineage should control not only audit but retrieval, trust ranking and risk-sensitive action decisions.
- **Mechanism and cost:** **Existing typed execution graph.** Recursive ancestry excludes ineligible records, path trust reranks eligible ones and an action gate can Allow, Block, Reverify, Redact or AskUser. Revoked ancestry remains for audit without becoming usable evidence.
- **Evidence and criticism:** On 2,700 synthetic tasks per method, it reports 94.96% task success and 72.70% exact decision accuracy, with access advantages transferring across two additional backbones. It is a controlled preprint, not production evidence, and many errors are over-intervention.
- **Verdict:** Keep hard permission independent of graded trust. Propagate consumed-source lineage into every answer/action and into action-risk review, but do not multiply permissions as if they were probabilities.

### 5.3 Traversal-context provenance — ADAPT full trajectory accounting

**Citation:** Riccardo Terrenzi, Maximilian von Zastrow and Serkan Ayvaz, May 2026, arXiv:2605.15109, [*Why Neighborhoods Matter: Traversal Context and Provenance in Agentic GraphRAG*](https://arxiv.org/abs/2605.15109).

- **Claim:** Final citations can be necessary yet incomplete because uncited visited nodes and graph structure also shape an answer.
- **Mechanism and cost:** **Existing graph.** Isolation, cited removal and visited-but-uncited ablations measure the behavioral effect of the whole trajectory rather than just final citations.
- **Evidence and criticism:** Agents visited roughly 10–12 entities but cited about two; isolation and uncited ablations reduced accuracy. Only 30 questions and a controlled 2Wiki graph were used, so this is mechanism evidence rather than a general effect size.
- **Verdict:** Record all returned/visited evidence in the consumed-source ledger, not only sources cited in prose. Include traversal paths in debugging and disclosure decisions.

### 5.4 GraphRAGProv — ADAPT exact evidence and computation lineage

**Citation:** Wadie El Amrani and Luis Galárraga, October 2026, arXiv:2610.37237, [*GraphRAGProv: GraphRAG Meets How-Provenance*](https://arxiv.org/abs/2610.37237).

- **Claim:** Linking query results through how-provenance to statement occurrences and exact source spans exposes extraction and query errors even when the answer is correct.
- **Mechanism and cost:** **Existing/source-grounded RDF graph.** An LLM generates SPARQL; the engine computes bindings and provenance polynomials, and RDF-star occurrences link each assertion to source spans. This is deterministic query-time provenance after extraction.
- **Evidence and criticism:** Complete traces existed for 193/200 2Wiki and 118/200 MuSiQue cases. Examples include a correct answer from an unsupported assertion and a valid derivation for the wrong query. The demonstration gave the model the expected answer and supporting evidence, so it is not a generalization result.
- **Verdict:** Preserve exact spans/row versions and the action/query plan that combined them. Do not adopt RDF solely for provenance; the existing typed event and action records can carry the same chain.

## 6. Design principles, ranked by strength of evidence

### Strong: repeated controlled evidence or direct architectural necessity

1. **Use the canonical typed graph; never re-derive it by default.** Existing rows already contain what extraction pipelines approximate. Han et al. found only about two-thirds of answer entities in extracted KGs, while OG-RAG and enterprise SPARQL show value from a given ontology.
2. **Keep lexical, vector and graph arms complementary.** Han et al., RAGSearch and Wang et al. find different winners by query and scale. BM25 and exact IDs are mandatory baselines, not legacy fallbacks.
3. **Authorize every seed and every expansion hop.** Retrieval Pivot Attacks directly demonstrates that seed-only filtering leaks. This outweighs every accuracy result and fits per-entity read-time predicates.
4. **Preserve canonical raw evidence and consumed-source lineage.** Zep, GraphRAGProv and traversal ablations show that summaries and final citations omit behaviorally relevant context. Every compact object needs a stable source reference.
5. **Budget evidence by information need, not by a universal top-k.** GraphRAG-Bench shows prompt growth into noise; ReFind and context-engineering practice support progressive disclosure and on-demand reads.
6. **Evaluate against plain hybrid and raw agentic search.** RAGSearch and ReFind show that iteration itself supplies implicit structure. A graph feature that cannot beat these baselines should not ship.
7. **Represent event time and transaction time separately.** Zep supplies the concrete model; AgentMemGate shows why current-state writes also need pending/confirmed lifecycle states.
8. **Validate generated plans deterministically before execution.** OBQC shows that domain/range/path rules catch errors and create a useful unknown outcome. Access validation is separate and mandatory.

### Medium: consistent mechanism evidence, narrower or less independent evaluation

9. **Use PPR and short typed paths as candidate generators, not as answers.** HippoRAG 2 and PathRAG support this on multi-hop work, but entity-link quality and graph coverage bound recall. Always retain a text-evidence arm.
10. **Prefer deterministic typed rendering over LLM restructuring.** StructRAG and KAG motivate task-specific tables, paths and operators; existing types make generative conversion unnecessary and less auditable.
11. **Constrain entity resolution to the team's canonical registry.** LLMaEL supports LLM context with a specialized ID-producing model. Never merge entities merely because an LLM says they match; keep aliases, confidence and review history.
12. **Use deterministic document context before paying for generated context.** Late chunking and Contextual Retrieval both help, but late chunking needs no LLM and typed metadata is cheaper still. Needle-like tasks may prefer naive chunks.
13. **Separate trust from authorization.** MAP-Graph and provenance work support path trust and review, but trust must never broaden what a run may read or do.
14. **Precompute only repeated, stable abstractions.** GraphRAG and RAPTOR show possible global benefits, but freshness, bias and indexing cost mean per-project/channel rollups need a measured amortization case.
15. **Measure quality and cost by task and model.** GraphRAG-Bench, LongMemEval and LME-V2 show that query type and reader change conclusions. Include 4–8B models, p50/p95 latency, tokens, calls and cache behavior.

## 7. A retrieval recipe for a mostly explicit graph

### 7.1 Canonical references and write-time work

- Give every object a stable team-scoped reference such as `team/type/id` and every mutable artifact a revision reference. Actions and events also need stable type IDs. Never use a global cross-team entity merge.
- Store graph edges as references to canonical rows, not duplicate resolvable content. Edge metadata includes type, direction, valid-from/to, observed-at, recorded-at, source reference and derivation (`foreign_key`, `event`, `assertion`, `extracted`).
- Index exact IDs, aliases and names; BM25 over titles/content; embeddings over compact entity descriptors and document chunks. Keep the existing hybrid document index and make entity descriptors link back to their canonical row/version.
- Add deterministic chunk context: entity type, document title, parent/project and version/date. Test late chunking only for long context-dependent documents.
- Compute no community summaries, OpenIE graph, per-user graph view or entitlement snapshot at write time. Keep optional derived assertions separate from authoritative links.
- Record pending, confirmed, corrected and invalidated facts as distinct lifecycle states. Invalidation appends; it does not erase the episode that supported the earlier belief.

### 7.2 Query-time plan

1. **Understand the request and form a typed plan.** The model identifies requested entities, relation types, time scope, desired operation and whether this is lookup, relational synthesis, global summary, analytical query or action. This is semantic interpretation, not keyword routing.
2. **Resolve seeds.** Direct structured references and exact IDs come first. Add alias/BM25/vector candidates, each authorized at read time. If the user names an action that has a canonical tool, call it rather than searching prose about it.
3. **Run cheap direct retrieval.** Fetch direct rows and hybrid document results in parallel. For simple lookup, stop when evidence coverage is sufficient.
4. **Expand only for relational need.** Start with one typed hop; use two for multi-hop synthesis and three only with a demonstrated evidence gap. Constrain allowed source/target types, direction, time validity and path shape before expansion.
5. **Rank expansion candidates.** Test PPR seeded by direct/lexical/vector scores, with degree-normalized typed-edge weights and passage nodes. Compare against bounded highest-weight and shortest paths. Keep per-node, per-edge-type and global caps; do not use unconstrained BFS.
6. **Fuse and diversify.** Combine direct, BM25, vector and graph ranks with RRF or a calibrated fusion model, giving exact references priority. Deduplicate by canonical entity and revision, then apply diversity across source/type so one dense neighborhood cannot consume the budget.
7. **Authorize again at materialization.** Every object returned by any arm passes its current predicate before its content or restricted metadata is emitted. Record the full consumed set and path in the source sink, not just final citations.
8. **Return compact descriptors first.** A descriptor contains stable ref, type, title, salient fields, validity and one-line relation to the seed. Fetch full records, spans or versions only through a follow-up read when needed. Keep graph triples beside, never instead of, source evidence.
9. **Iterate only on a measured evidence gap.** Allow a small number of graph↔text rounds. A ToG-style LLM decision at every hop is not required; a coverage rule or one bounded model decision is enough.

### 7.3 Token and prompt-cache discipline

- Keep ontology/action definitions and tool schemas in a stable prefix. Put query-specific seeds and retrieved content after that prefix so cached instructions are not invalidated.
- Keep result ordering deterministic within a run and compact repeated references. Do not share semantic or prompt caches across people or teams unless the cached content has identical authority.
- Set separate caps for seeds, expanded nodes, paths, source spans and model calls. Return fewer, better objects rather than a full subgraph.
- Measure actual input/output tokens and cache hits by provider. Small local models get shorter descriptors and simpler paths; do not assume they can follow ToG-style exploration.

### 7.4 Evaluation

- **Retrieval:** Recall@k, nDCG@k, seed accuracy, supporting-path recall, exact-entity coverage, duplicate rate, unauthorized-item count and graph-only versus text-only unique hits.
- **Reading:** Exact match/F1 where defined, supported-claim rate, citation completeness, temporal-current accuracy, correct abstention and action-plan validity. Use order-balanced, length-aware repeated judging only where no deterministic metric exists.
- **Cost:** Write-time LLM/embedding calls and tokens, query-time calls/tokens, p50/p95 retrieval and total latency, memory/storage, cache-hit rate and cost per accepted answer.
- **Required arms:** direct typed access only; BM25 only; current hybrid; raw full context where it fits; ReFind-style iterative lexical; graph only; hybrid+graph; hybrid+iterative graph. Ablate PPR, paths and generated filters independently.
- **Public material to adapt:** HotpotQA, MuSiQue and 2Wiki for paths; MultiHop-RAG for comparison, temporal and null questions; GraphRAG-Bench for stage metrics; RAGSearch for agent/graph interaction; Wang et al.'s nested ladder for scale; LongMemEval for update/abstention; LME-V2 for procedures and gotchas; LoCoMo only as a small supplementary set.
- **In-house suites:** direct lookup, related-object expansion, cross-type paths, temporal supersession, private/restricted sources, shared entities, unanswerable requests, version selection, team isolation, analytical semantic-layer queries and 4–8B versus frontier readers. Test revocation after indexing and between retrieval rounds.
- **Ship gate:** graph expansion must improve evidence/path recall or accepted answers over current hybrid and raw-agentic baselines at an approved token/latency point. A win only with a larger reader or larger prompt does not count.

## 8. What not to build

- **A corpus-wide LLM entity/relation/community pipeline.** It duplicates existing structure, costs heavily, becomes stale and loses answer-critical facts.
- **A second graph database containing denormalized copies of all 635 models.** The ontology is a typed reference layer over canonical rows, not a migration target.
- **Global-search map–reduce for routine questions.** It is slow, expensive and weak on detail and null questions.
- **LLM-guided beam search at every hop.** Call count, latency, variance and attribution are unacceptable, especially for small models.
- **A self-evolving memory graph that rewrites old notes.** Provenance, correction and revocation become unclear; A-MEM's benefit is not enough to justify it.
- **Mandatory vendor-style graph memory.** Mem0g has mixed category results and ReFind shows raw search can win. Add structure only for measured relational/temporal needs.
- **Static per-user graph snapshots or seed/final-only permission checks.** They conflict with current predicates and permit pivot leakage.
- **Unbounded BFS or triple-only prompts.** They create token noise and discard source detail. Use typed paths and canonical evidence together.
- **Autonomous production schema induction or entity merging.** Type and identity changes need review and stable history.
- **GNN/RL retrieval policies before deterministic baselines are exhausted.** Current evidence does not justify their training and operational complexity here.
- **Free-form text-to-SQL/SPARQL execution without a semantic and authorization validator.** Use typed plans, allowlisted operators and explicit unknowns.

## 9. Open questions the literature does not settle

- How well do PPR and path methods work on a changing operational graph with per-entity authorization, rather than static Wikipedia or extracted-book graphs?
- What edge weights generalize across tickets, messages, mail, CRM, calendar, finance and external references without leaking one domain's popularity into another?
- Does authorization-aware PPR need to run only over the eligible subgraph, or can unauthorized nodes participate invisibly in scoring without affecting results? The safe default is the former; formal guidance is thin.
- Which compact rendering works best for 4–8B models: triples, natural-language paths, row tables or descriptors? Public small-model comparisons are limited.
- When does iterative graph retrieval beat a good reranker after accounting for provider prompt-cache reuse and tail latency?
- What is the right way to represent uncertain temporal assertions and later correction without turning inference into authoritative current state?
- How should trust and provenance affect action risk without becoming an accidental second permission system?
- Are community summaries ever worthwhile for fast-changing team workspaces, and at what query volume do they amortize?
- How can memory benchmarks incorporate intermediate pending states, access revocation, extraction/write cost and real multi-party authorization rather than only final QA?
- Which 2026 results—especially ReFind, RAGSearch, BM25 scaling and pivot defenses—will be independently reproduced on enterprise data?
- Does a curated semantic layer retain its large advantage over text-to-SQL with current models, and can typed action templates capture the same gain more safely?
- What evaluation best separates graph retrieval quality from the reader's parametric knowledge and from LLM-judge preference for longer answers?

## Verification (2026-12-10)

An independent pass re-read this report against the code, the standards and the cited sources. All 40 works exist with the stated titles, first authors and dates. About 150 quoted numbers checked against the sources: about 144 confirmed, 4 differ, 1 not found.

- §1.5 HippoRAG: the cost advantage over IRCoT is 10–30× in the paper body and on the arXiv abstract page; 10–20× appears only in the PDF abstract.
- §1.8 PathRAG: the "40 seed nodes and 15 paths" defaults were not found in the paper text.
- §1.13 KAG: the two arXiv versions swap which dataset gets 19.6% and which 33.5%; the WWW 2025 Companion venue is unconfirmed.
- §1.15 AutoSchemaKG: semantic alignment with human schemas is 92% on the arXiv page and in the body; 95% appears only in the PDF abstract.
- §3.6 LoCoMo: the paper describes 50 dialogues averaging 300 turns and 9K tokens over up to 35 sessions. Ten is the size of the commonly used public subset.
- Venues not checked against a primary source: RAPTOR, LoCoMo, StructRAG, OBQC and LLMaEL.
