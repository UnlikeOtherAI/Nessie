# D — Operational ontologies, semantic layers and ontology engineering for agent systems

> Checked independently on 2026-12-10. Corrections are listed under [Verification](#verification-2026-12-10) at the end of this file and override the text they name.

**Coverage:** public material available through 9 December 2026.  
**Method:** primary vendor documentation and standards where possible; peer-reviewed work and preprints are labelled separately from vendor engineering claims and opinion. Product documentation establishes what a product exposes, not that it improves agent accuracy. Numerical results below are reported by the cited study, not independently reproduced here. No unverified source is used.

## Executive assessment

The useful centre is an **operational type registry over the existing relational system**, not a new knowledge base. Palantir, Microsoft, Snowflake, dbt, Cube and Salesforce converge on typed business definitions with source mappings. Palantir adds the important operational part: typed actions with parameters, submission criteria, effects and permission-checked execution. Microsoft explicitly keeps source data in its owning systems and makes graph materialisation optional.

The evidence supports four immediate choices:

1. Give every object, type, link, action and event a stable, namespaced identifier and a machine-readable definition.
2. Make action definitions projections of the same functions used by routes and tools; enforce authorization, validation, approval and idempotency in those functions, not in model-facing annotations.
3. Add typed, bounded relationship expansion to existing search and pgvector retrieval; do not replace the relational store or vector search with a graph.
4. Let an LLM propose schema changes, extractions and alignments, but require deterministic validation and human review for registry changes.

Research does **not** support autonomous ontology authoring, a universal enterprise ontology, or a claim that GraphRAG generally beats ordinary retrieval. The context-graph discussion usefully identifies missing decision records, but its market predictions and claims of compounding advantage are still mostly thesis and vendor positioning.

## 1. Operational ontologies and semantic layers in products

### 1. Palantir Foundry Ontology, AIP and Ontology MCP

**Verified citation — vendor documentation:** Palantir, [*Foundry platform summary for LLMs*](https://palantir.com/docs/foundry/getting-started/foundry-platform-summary-llm/), updated 2 July 2026; Palantir, [*Ontology MCP (OMCP)*](https://www.palantir.com/docs/foundry/ontology-mcp), current documentation, accessed 9 December 2026.

**Idea:** object types, properties, link types, interfaces, object sets, functions and action types form one operational model that people and agents read and write through the same permission system.

**Evidence:** the documentation is unusually concrete. Object types have primary keys, properties and backing data sources; links have endpoints and cardinality and may themselves be object-backed. Actions have parameters, rules, submission criteria, edits and side effects. Interfaces support polymorphic workflows. AIP chatbots receive object sets, documents and function outputs as retrieval context and call object-query, action and function tools. OMCP exposes only application-selected resources; reads and action execution depend on the authenticated user's permissions and application restrictions. Palantir MCP changes ontology *types*; OMCP consumes production *data*. This is documentation, not an independent accuracy evaluation.

**Cost:** backing-data indexing, action/function runtimes, generated SDKs, versioning and permission integration are a substantial platform. Object-backed links and function-backed actions add governance work. Copying the whole model would be excessive.

**Verdict — ADAPT:** adopt object/property/link/action/interface definitions, object sets as retrieval inputs, and the builder/consumer split. Keep existing canonical stores and shared action functions. Do not adopt a second general-purpose data plane or require server-side functions for every action.

### 2. Microsoft Fabric IQ ontology and digital twin builder

**Verified citation — vendor documentation:** Microsoft, [*What Is Ontology (Preview)?*](https://learn.microsoft.com/en-us/fabric/iq/ontology/overview), updated 16 October 2026; Microsoft, [*What Is Digital Twin Builder (Preview)?*](https://learn.microsoft.com/en-us/fabric/real-time-intelligence/digital-twin-builder/overview), updated 20 May 2026.

**Idea:** a virtual business vocabulary binds entity types, properties, relationships, metrics and rules to operational and analytical sources without copying all instance data.

**Evidence:** Fabric IQ defines entities, relationships, inheritance, namespaces, metrics and natural-language business rules, with source bindings and named versions. Source-owned DAX remains authoritative for imported measures. Access to an ontology item does not bypass source row-, object- and column-level security. The ontology agent proposes changes for review. Graph execution is optional and materialised only when path queries need it; routine lookups and aggregates stay on source systems. Digital twin builder similarly maps operational data into entity and relationship types. Both are preview features. The newer ontology does not document a Palantir-like executable action-type primitive, and its natural-language rules should not be mistaken for deterministic preconditions.

**Cost:** multiple source bindings and security models, preview migration, and optional materialisation add operational complexity. Some rules remain advisory rather than enforceable.

**Verdict — ADAPT:** copy source bindings, proposal-first authoring, source-owned metrics and optional graph execution. Keep executable business rules in code with typed outcomes rather than storing only prose.

### 3. Snowflake semantic views and Open Semantic Interchange / Apache Ossie

**Verified citation — vendor documentation and open specification:** Snowflake, [*Overview of semantic views*](https://docs.snowflake.com/en/user-guide/views-semantic/overview), current documentation, accessed 9 December 2026; Snowflake, [*Open Semantic Interchange initiative announcement*](https://www.snowflake.com/en/news/press-releases/snowflake-salesforce-dbt-labs-and-more-revolutionize-data-readiness-for-ai-with-open-semantic-interchange-initiative/), 23 September 2025; Apache Software Foundation, [*Apache Ossie (incubating)*](https://ossie.apache.org/), current project site, accessed 9 December 2026.

**Idea:** logical tables, facts, dimensions, metrics and relationships give agents governed analytical meanings; Ossie exchanges those definitions between vendors.

**Evidence:** Snowflake semantic views are schema-level metadata queryable through SQL and usable as Cortex Agent tools. The agent uses their definitions to generate SQL against physical tables. Privileges attach to semantic objects and underlying data, not to an LLM prompt. OSI launched with 17 partners in 2025 and became Apache Ossie in 2026. Ossie specifies datasets, fields, relationships, metrics and dimensions in YAML, with compliance tests for consistent query results. Its current site still carries development-version examples, so the format is not a frozen 1.0 contract. Neither source supplies an independent effect size for agent accuracy.

**Cost:** analytical semantics do not cover operational writes, actors, approvals or rich temporal relationships. Multi-dialect expressions and cross-vendor compatibility are hard to maintain.

**Verdict — ADAPT:** use metric/dimension definitions for analytical questions and treat Ossie as an interchange target with versioned fixtures. Do not make a still-evolving interchange format the internal runtime schema.

### 4. dbt Semantic Layer and Cube

**Verified citation — vendor documentation:** dbt Labs, [*Semantic models*](https://docs.getdbt.com/docs/build/semantic-models), updated 8 September 2026; Cube, [*Introduction*](https://docs.cube.dev/docs/introduction), current documentation, accessed 9 December 2026.

**Idea:** analytics semantics are code-reviewed definitions that compile into queries and apply the same access rules to BI and agents.

**Evidence:** dbt semantic models declare entities, categorical/time dimensions and metrics in YAML beside dbt models; MetricFlow constructs valid joins at query time. Cube defines cubes, views, measures, dimensions and joins in YAML or JavaScript, with access policies as code, pre-aggregations and model introspection. Cube's agents query its semantic runtime rather than the warehouse directly. These are real implementation contracts, but primarily analytical contracts.

**Cost:** code-first definitions need analytics engineering and CI; caching and pre-aggregation create another operational surface. Neither model is sufficient for tickets, messages, approvals and operational actions.

**Verdict — ADAPT:** retain code review and deterministic query generation for built-in analytical definitions. Use metric tools for metrics rather than asking an LLM to invent SQL formulas. Do not stretch dimensional models into the whole product ontology.

### 5. Salesforce platform metadata, Data 360 and Agentforce

**Verified citation — vendor documentation:** Salesforce, [*Platform Multitenant Architecture*](https://architect.salesforce.com/docs/architect/fundamentals/guide/platform-multitenant-architecture.html), current technical brief, accessed 9 December 2026; Salesforce, [*CustomField — Metadata API Developer Guide*](https://developer.salesforce.com/docs/platform/api-metadata/references/meta-types/metadata-customfield.html), current documentation, accessed 9 December 2026; Salesforce, [*Agentforce Metadata Types*](https://developer.salesforce.com/docs/ai/agentforce/references/agents-metadata-tooling/agents-metadatav67.html), current documentation, accessed 9 December 2026.

**Idea:** tenant-managed metadata materialises virtual objects, fields, relationships, APIs and agent actions inside a shared multi-tenant kernel.

**Evidence:** Salesforce stores object and field definitions in metadata tables, values in shared tables with flex columns, and caches metadata heavily. CustomField supports types, relationships, required/unique constraints, filtering/sorting, history, sensitivity and ownership metadata. Agentforce actions and topics are deployable metadata, with planner metadata changing between API versions. This demonstrates a mature metadata-driven runtime, not that flex columns are the best physical design for a new system.

**Cost:** generic string slots require pivot indexes, casts, caches and a sophisticated kernel. Versioned agent metadata and broad customization create compatibility and governance burdens.

**Verdict — ADAPT:** tenant custom types belong in data; built-in behaviour belongs in reviewed code. Copy stable field IDs, sensitivity and lifecycle metadata, and the idea that agent actions are deployable definitions. Prefer PostgreSQL typed columns plus JSONB over recreating flex-column storage.

### 6. Glean Enterprise Graph and personal graph

**Verified citation — vendor product material:** Glean, [*The Glean knowledge graph*](https://www.glean.com/resources/guides/glean-knowledge-graph), current guide, accessed 9 December 2026; Glean, [*Enterprise Graph*](https://www.glean.com/enterprise-context/enterprise-graph), current product page, accessed 9 December 2026.

**Idea:** connectors infer a customer-specific graph of people, content, projects and activity to improve search, personalization and multi-hop agent retrieval.

**Evidence:** the public pages say Glean uses more than 100 connectors, machine-learned entity inference, related signals, hybrid search and customer-specific graphs; Enterprise Graph includes personal context and actions. The pages provide no public type registry, action schema, permission algorithm, benchmark or accuracy result. The detailed mechanism and claimed multi-hop benefit are therefore mostly marketed rather than publicly demonstrated.

**Cost:** inferred entity resolution can be wrong, stale or overly broad; indexing activity and personal context has privacy and access-control implications.

**Verdict — ADAPT:** inferred relationships may rank retrieval, but must not become authoritative links or permissions. Require provenance and confidence for inferred edges. **SKIP** treating a private enterprise graph as the system of record.

### 7. SAP Knowledge Graph and Joule

**Verified citation — vendor announcement:** Brenda Bown, SAP, [*How SAP Uniquely Delivers AI Agents with Joule*](https://news.sap.com/2025/02/joule-sap-uniquely-delivers-ai-agents/), 13 February 2025; SAP Learning, [*Exploring SAP Knowledge Graph*](https://learning.sap.com/courses/boosting-ai-driven-business-transformation-with-joule-agents/exploring-sap-knowledge-graph), current course, accessed 9 December 2026.

**Idea:** a curated graph of SAP business entities, processes and relationships supplies suite-specific context to Joule agents.

**Evidence:** SAP says Knowledge Graph is the semantic bridge between Joule and Business Data Cloud, revealing connections needed to find relevant data. SAP Learning describes grounding through explicit meanings and business metadata. The announcement documents product direction and example agents, not a public ontology schema or controlled accuracy study.

**Cost:** the main advantage is decades of curated SAP process metadata, which is expensive to reproduce and not portable as an implementation recipe.

**Verdict — ADAPT:** invest in a small curated product vocabulary tied to real workflows, not a generic graph assembled from table names. Treat vendor claims of deeper reasoning as unmeasured here.

**Scope note:** ServiceNow was not given a separate assessment because the public material found did not expose a comparably substantive ontology/action model. Its CMDB and knowledge-graph features should not be assumed to be the same thing as an operational ontology.

## 2. Context graphs and decision traces

### 8. Foundation Capital's context-graph thesis and the 2026 response

**Verified citation — investment thesis/opinion:** Jaya Gupta and Ashu Garg, Foundation Capital, [*AI's trillion-dollar opportunity: Context graphs*](https://foundationcapital.com/ideas/context-graphs-ais-trillion-dollar-opportunity), 22 December 2025; Ashu Garg, Foundation Capital, [*Why context graphs are the missing layer for AI*](https://foundationcapital.com/why-are-context-graphs-are-the-missing-layer-for-ai/), 4 March 2026.

**Idea:** systems in the execution path should preserve replayable decision traces linking the evidence, policy, exception, approver and outcome that current-state records omit.

**Evidence:** the concrete proposal is a decision record for an action such as a discount: relevant incidents and prior exceptions, the applicable policy and cap, the approval, and the final write. It correctly distinguishes commit-time capture from later ETL. The follow-up repeats the thesis. Startup examples and the trillion-dollar prediction are not controlled evidence that a new graph improves agent performance or becomes a durable moat. Responses from graph, metadata and agent vendors largely broaden or rebrand the idea; they do not supply independent evaluation either.

**Cost:** decision-time snapshots are large, sensitive and quickly stale. Captured precedent can reproduce past bias or an obsolete exception. “Why” can become unreviewed model narration unless it is tied to inspectable inputs and human decisions.

**Verdict — ADAPT:** record decision events with input references or snapshots, policy and model versions, proposed and actual action, approver, concise human/model rationale and outcome. Do not store private chain-of-thought. **SKIP** a separate context-graph store and claims that traces alone create learning.

## 3. Ontology engineering with LLMs

### 9. Systematic review of LLMs for ontology engineering

**Verified citation — preprint systematic review:** Jiayi Li, Daniel Garijo and María Poveda-Villalón, [*Large Language Models for Ontology Engineering: A Systematic Literature Review*](https://www.semantic-web-journal.net/system/files/swj4001.pdf), 2025 author manuscript.

**Idea:** LLMs are useful auxiliary ontology engineers, but evaluation and workflow standardisation lag behind generation demos.

**Evidence:** the review analyses 30 peer-reviewed papers from 2018–2024 across requirements, implementation, publication and maintenance. It finds 41 reported tasks, dominated by implementation, and reports inconsistent task definitions, datasets, metrics and experimental workflows; some studies omit protocols or code. Only one reviewed study addresses maintenance.

**Cost:** generated classes and axioms need domain review, logical checks and long-term ownership. Cross-paper quality claims are not directly comparable.

**Verdict — ADOPT:** use LLMs inside a reviewed engineering workflow with competency questions, fixtures and change review. Do not measure success by ontology size or syntactically valid OWL.

### 10. LLMs4OL

**Verified citation — peer-reviewed research:** Hamed Babaei Giglou, Jennifer D'Souza and Sören Auer, [*LLMs4OL: Large Language Models for Ontology Learning*](https://arxiv.org/abs/2307.16648), ISWC 2023 research track; submitted 31 July 2023, DOI 10.1007/978-3-031-47240-4_22.

**Idea:** term typing, taxonomy discovery and non-taxonomic relation extraction can be evaluated as distinct zero-shot LLM tasks.

**Evidence:** nine model families are evaluated across WordNet, GeoNames and UMLS. The task decomposition is useful and shows that an ontology is not one generation task; success on terms does not establish correct taxonomy, relations or a usable whole.

**Cost:** domain-specific taxonomies and relations need labelled evaluation; zero-shot mistakes propagate when later stages consume earlier output.

**Verdict — ADAPT:** evaluate candidate fields, parent types and links separately on the product's own examples. Do not infer end-to-end authoring competence from term extraction.

### 11. OLLM end-to-end ontology learning

**Verified citation — peer-reviewed research:** Andy Lo, Albert Q. Jiang, Wenda Li and Mateja Jamnik, [*End-to-End Ontology Learning with Large Language Models*](https://papers.nips.cc/paper_files/paper/2024/hash/9e89f068a62f6858c661a8abecf5bb0a-Abstract-Conference.html), NeurIPS 2024; arXiv:2410.23584, 31 October 2024.

**Idea:** fine-tune a model to generate whole ontology subcomponents and evaluate semantic and structural graph similarity rather than isolated relation accuracy.

**Evidence:** OLLM beats subtask-composition baselines on Wikipedia and adapts to arXiv with a small number of training examples, using a custom regulariser and graph-distance metrics. Code and data are public. This is a fine-tuned taxonomic-backbone method on research datasets, not evidence that a general hosted model can safely maintain a customer schema.

**Cost:** fine-tuning, domain examples and graph evaluation are substantial; structural similarity still does not prove fitness for product workflows.

**Verdict — ADAPT for offline research only:** whole-subcomponent evaluation is worthwhile. **SKIP** adding a model-training pipeline to the runtime registry.

### 12. OntoGPT / SPIRES

**Verified citation — peer-reviewed research:** J. Harry Caufield et al., [*Structured Prompt Interrogation and Recursive Extraction of Semantics (SPIRES): a method for populating knowledge bases using zero-shot learning*](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10924283/), *Bioinformatics* 40(3), btae104, 21 February 2024, DOI 10.1093/bioinformatics/btae104.

**Idea:** schema-guided, recursive zero-shot extraction can populate knowledge-base records while grounding values in source text and ontology identifiers.

**Evidence:** SPIRES combines engineered schemas, recursive extraction and grounding/entity linking, and is evaluated in biomedical knowledge-base settings. It demonstrates the practical difference between asking for “an ontology” and filling a declared schema. It does not remove extraction errors or make an LLM an authority for new types.

**Cost:** multiple model calls, schema engineering, identifier grounding and review add latency and operational work; results vary by domain and relation.

**Verdict — ADAPT:** use declared extraction schemas, evidence spans and nullable fields for document-to-record work. Keep deterministic validation and human confirmation for durable or sensitive writes.

### 13. NeOn-GPT

**Verified citation — peer-reviewed workshop research:** Nadeen Fathallah, Arunav Das, Stefano De Giorgis, Andrea Poltronieri, Peter Haase and Liubov Kovriguina, [*NeOn-GPT: A Large Language Model-Powered Pipeline for Ontology Learning*](https://2024.eswc-conferences.org/wp-content/uploads/2024/05/77770034.pdf), ESWC 2024 Satellite Events; published in LNCS 15344, 2025, DOI 10.1007/978-3-031-78952-6_4.

**Idea:** an established ontology methodology plus syntax, consistency and pitfall checks produces better drafts than direct prompting.

**Evidence:** the wine-ontology case compares direct prompts, guide prompts and the NeOn workflow using RDFLib, HermiT and OOPS!. The workflow output had 39 classes versus 77 in the gold standard, shallow class expressions and limited restrictions. The authors explicitly conclude that LLMs lack the procedural reasoning and domain expertise for autonomous development while still reducing drafting effort.

**Cost:** a single-domain case does not establish general quality. Formal validators catch some defects but not missing business meaning.

**Verdict — ADAPT:** use staged proposal → syntax validation → invariant checks → expert review. **SKIP** autonomous production ontology generation.

### 14. Ontogenia and its 2025 expanded evaluation

**Verified citation — peer-reviewed research and preprint:** Anna Sofia Lippolis, Miguel Ceriani, Sara Zuppiroli and Andrea Giovanni Nuzzolese, [*Ontogenia: Ontology Generation with Metacognitive Prompting in Large Language Models*](https://link.springer.com/chapter/10.1007/978-3-031-78952-6_38), ESWC 2024 Satellite Events, published 28 January 2025, DOI 10.1007/978-3-031-78952-6_38; Lippolis et al., [*Ontology Generation using Large Language Models*](https://arxiv.org/abs/2503.05388), preprint, 7 March 2025.

**Idea:** metacognitive prompting and competency-question-by-question construction improve drafts, while expert and structural evaluation expose remaining errors.

**Evidence:** the expanded study evaluates three models on ten ontologies, 100 competency questions and 29 user stories. It reports that o1-preview with Ontogenia exceeded novice modellers and prior methods, but also finds common mistakes and variable quality. The evaluation combines structural criteria and experts rather than relying on parse success.

**Cost:** careful prompts, gold requirements and expert assessment are needed; results from one frontier model do not transfer to 4–8B local models.

**Verdict — ADAPT:** use competency questions as executable acceptance criteria and let models draft changes against them. Require a separate evaluation set for every supported model class.

### 15. Agent-OM and competency-question interaction

**Verified citation — peer-reviewed research and journal review:** Zhangcheng Qiang, Weiqing Wang and Kerry Taylor, [*Agent-OM: Leveraging LLM Agents for Ontology Matching*](https://www.vldb.org/pvldb/vol18/p516-qiang.pdf), *PVLDB* 18(3), 516–529, 2025, DOI 10.14778/3712221.3712222; [*A Survey on Interaction Design with Large Language Models for Ontology Requirements Elicitation with Competency Questions*](https://www.semantic-web-journal.net/content/survey-interaction-design-large-language-models-ontology-requirements-elicitation-competency), *Semantic Web*, 1 May 2025.

**Idea:** retrieval and matching agents can suggest alignments, while interactive divergent/convergent review helps people decide which requirements belong in scope.

**Evidence:** Agent-OM is evaluated on three OAEI tracks, approaching long-standing leaders on simple matching and improving on complex and few-shot tasks. It remains a proof of concept with retrieval and matching agents, not autonomous proof that two labels are equivalent. The CQ paper reviews 50 interaction-design studies and proposes an interactive canvas for adding, discarding and revising candidates.

**Cost:** false alignments are semantically expensive and may merge permissions or identities incorrectly. Candidate generation can overwhelm reviewers without clustering and filtering.

**Verdict — ADAPT:** use agents for candidate mappings and requirement discovery with evidence and accept/reject review. Never auto-merge customer-defined types or external identities on model confidence alone.

## 4. Formal foundations, in small doses

### 16. BFO, DOLCE and UFO/OntoUML

**Verified citation — standard and peer-reviewed research:** ISO/IEC, [*ISO/IEC 21838-2:2021 — Basic Formal Ontology (BFO)*](https://www.iso.org/standard/74572.html), November 2021; Giancarlo Guizzardi et al., [*UFO: Unified Foundational Ontology*](https://research.utwente.nl/en/publications/ufo-unified-foundational-ontology/), *Applied Ontology* 17(1), 167–210, 15 March 2022, DOI 10.3233/AO-210256; Laboratory for Applied Ontology, [*DOLCE-Lite*](http://www.loa.istc.cnr.it/ontologies/DOLCE-Lite.owl), current ontology artifact, accessed 9 December 2026.

**Idea:** distinguish enduring things from occurrences, intrinsic kinds from context-dependent roles and phases, and simple links from relationship entities such as employment or assignment.

**Evidence:** BFO standardises a top-level ontology and its continuant/occurrent distinction; UFO supplies formal treatments of kinds, roles, phases and relators; DOLCE supplies another enduring/perdurant and quality model. These distinctions prevent ordinary schema mistakes: a person is not permanently a “customer” kind, and employment has time, parties and terms that a bare person–company edge cannot hold.

**Cost:** full upper-ontology alignment, disjunctive class systems and description-logic axioms add difficult concepts without answering a product query.

**Verdict — ADAPT:** borrow four distinctions only: object versus event, kind versus role, role versus phase/state, and link versus relationship entity. **SKIP** importing BFO/DOLCE/UFO wholesale or exposing philosophical categories to users.

### 17. Schema.org and JSON-LD

**Verified citation — community vocabulary and standard:** Schema.org community, [*Schema.org*](https://schema.org/), development version 30.1, accessed 9 December 2026; W3C, [*JSON-LD 1.1*](https://www.w3.org/TR/json-ld11/), W3C Recommendation, 16 July 2020.

**Idea:** common external names and JSON-compatible linked-data identifiers ease interchange without dictating internal storage.

**Evidence:** Schema.org covers entities, relationships and actions under an open extension process and can be encoded as JSON-LD. JSON-LD adds contexts, IRIs and typed values while remaining JSON. These are integration technologies, not authorization, transaction or workflow models.

**Cost:** public vocabulary fit is partial for team-specific work; context expansion and external identifiers add mapping and versioning work.

**Verdict — ADAPT:** map suitable public types at import/export boundaries and keep namespaced internal IDs. **SKIP** requiring agents or Postgres rows to speak RDF/JSON-LD internally.

### 18. PROV-O

**Verified citation — standard:** Timothy Lebo, Satya Sahoo and Deborah McGuinness (eds.), W3C, [*PROV-O: The PROV Ontology*](https://www.w3.org/TR/prov-o/), W3C Recommendation, 30 April 2013.

**Idea:** entities, activities and agents, connected by generation, usage, association and attribution, provide a small provenance vocabulary.

**Evidence:** PROV-O is an OWL interchange ontology for provenance across systems. Its core distinction between a resource, the activity that produced or changed it, and the actor responsible maps directly to decision and document histories.

**Cost:** full PROV graphs duplicate detail already present in run, event and revision records; open-world inference is unnecessary for an operational log.

**Verdict — ADAPT:** use `subject`, `activity/run`, `actor`, `used sources`, `generated result`, timestamps and derivation links in the event envelope. Export PROV-O if needed; do not deploy its OWL machinery.

### 19. SHACL and ShEx

**Verified citation — standard and community specification:** RDF Data Shapes Working Group, W3C, [*Shapes Constraint Language (SHACL)*](https://www.w3.org/TR/shacl/), W3C Recommendation, 20 July 2017; Shape Expressions Community Group, [*ShEx 2.1*](https://shex.io/shex-semantics/), community specification, not a W3C standard, accessed 9 December 2026.

**Idea:** shapes validate node kinds, predicates, datatypes and cardinality in instance graphs and can also document interfaces or drive forms.

**Evidence:** SHACL validates RDF data graphs against shapes; ShEx describes RDF node and graph structures with similar constraints. Both separate structural validity from logical inference. That is the useful distinction for model-written records.

**Cost:** running an RDF validation stack solely to validate ordinary JSON would add a representation and another operational dependency. Shape validity does not establish truth, permission or business-rule correctness.

**Verdict — ADAPT:** apply the shape idea through JSON Schema, application invariants and SQL constraints at each write boundary. **SKIP** SHACL/ShEx runtime unless RDF interchange becomes a real requirement.

## 5. Ontology-constrained LLM behaviour and graph retrieval

### 20. JSONSchemaBench and the format-restriction study

**Verified citation — preprint benchmark and peer-reviewed research:** Saibo Geng et al., [*JSONSchemaBench: A Rigorous Benchmark of Structured Outputs for Language Models*](https://arxiv.org/abs/2501.10868), preprint, 18 January 2025, revised 27 February 2025; Zhi Rui Tam et al., [*Let Me Speak Freely? A Study on the Impact of Format Restrictions on Large Language Model Performance*](https://aclanthology.org/2024.emnlp-industry.91/), EMNLP 2024 Industry Track, November 2024, pages 1218–1236, DOI 10.18653/v1/2024.emnlp-industry.91.

**Idea:** constrained decoding improves structural compliance, but schema coverage and reasoning quality are separate concerns.

**Evidence:** JSONSchemaBench supplies 10,000 real-world schemas and evaluates six constrained-decoding frameworks on efficiency, constraint coverage and output quality; it is evidence against assuming every framework supports every JSON Schema feature. Tam et al. find significant reasoning degradation under format restrictions in their tasks, generally increasing with stricter formats. Neither result says schemas are useless; together they say to constrain the transport shape, not assume semantic correctness or unconstrained reasoning quality.

**Cost:** complex schemas increase compile time and can exceed implementation coverage. Schema-valid records can still contain invented IDs or wrong field meanings. Required non-null fields encourage fabrication when evidence is missing.

**Verdict — ADOPT:** validate all tool arguments and model-written records server-side; use small, explicit schemas with nullable/unknown outcomes and typed references. Let reasoning happen before final typed emission and measure quality per model. Add domain invariants beyond JSON Schema.

### 21. GraphRAG evaluations in 2025–2026

**Verified citation — preprints:** Haoyu Han et al., [*RAG vs. GraphRAG: A Systematic Evaluation and Key Insights*](https://arxiv.org/abs/2502.11371), 17 February 2025, revised 7 November 2026; Zhishang Xiang et al., [*When to use Graphs in RAG: A Comprehensive Analysis for Graph Retrieval-Augmented Generation*](https://arxiv.org/abs/2506.05690), 6 June 2025, revised 22 February 2026; Qiming Zeng et al., [*How Significant Are the Real Performance Gains? An Unbiased Evaluation Framework for GraphRAG*](https://arxiv.org/abs/2506.06331), 31 May 2025, revised 13 August 2026.

**Idea:** graph retrieval helps some relation-heavy, hierarchical and multi-hop tasks, but task choice, graph construction and evaluation bias determine the result.

**Evidence:** Han et al. find different RAG and GraphRAG strengths and improvements from selection/integration, with failure and efficiency trade-offs. Xiang et al. note frequent underperformance versus vanilla RAG and benchmark when graphs help. Zeng et al. find unrelated questions and LLM-judge bias in prior evaluations and much more moderate gains for three representative methods under their framework. There is no defensible universal hallucination-reduction percentage.

**Cost:** graph construction, entity resolution, updates, context expansion and multi-hop authorization cost tokens and engineering. Incorrect edges can retrieve confidently wrong neighbourhoods.

**Verdict — ADAPT:** start with existing typed foreign keys and event links, return bounded one-step neighbourhoods plus vector/BM25 candidates, and evaluate multi-hop questions separately. **SKIP** generating a general triple graph from every document.

## 6. Actions, tools and interoperability

### 22. MCP, A2A and formal planning models

**Verified citation — protocol specifications and peer-reviewed survey:** Model Context Protocol, [*Tools — specification 2025-11-25*](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), 25 November 2025; Agent2Agent Project, [*Agent2Agent Protocol Specification 1.0.0*](https://a2a-protocol.org/latest/specification/), current release, accessed 9 December 2026; M. Tantakoun et al., [*LLMs as Planning Formalizers: A Survey for Leveraging Large Language Models to Construct Automated Planning Models*](https://aclanthology.org/2025.findings-acl.1291/), Findings of ACL 2025.

**Idea:** MCP standardises discoverable tools and resources; A2A standardises opaque agent collaboration; planning models supply preconditions and effects that neither protocol fully represents.

**Evidence:** MCP tools have names, descriptions, input/output JSON Schemas, annotations and structured results. Its annotations are untrusted hints, not authorization; servers must validate inputs and implement access control. Resources and resource links provide URI-addressable context, while prompts and elicitation are interaction primitives rather than domain types. A2A's Agent Card supports agent discovery and tasks without sharing internal state or tools. The planning survey reviews LLM-assisted construction of formal planning specifications for deterministic planners and identifies remaining reliability challenges.

**Cost:** JSON Schema cannot express all cross-field preconditions, effects, approvals or uncertain outcomes. Agent cards describe agents, not business objects. Generated planning specifications still require validation.

**Verdict — ADAPT:** project existing action definitions onto MCP and keep A2A separate for delegation. Add server-enforced preconditions, effect class, approval, idempotency and outcome semantics beyond MCP annotations. Do not treat protocol metadata as an ontology or a security boundary.

### 23. RAG-MCP tool retrieval

**Verified citation — preprint:** Tiantian Gan and Qiyao Sun, [*RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation*](https://arxiv.org/abs/2505.03275), 6 May 2025.

**Idea:** retrieve a small set of candidate tool descriptions before the model turn instead of placing the entire registry in the prompt.

**Evidence:** the paper reports tool-selection accuracy of 43.13% with RAG-MCP versus 13.62% for the blank baseline and prompt-token reductions over 50% on its MCP stress test. The absolute accuracy also shows that retrieval does not solve selection. This is one preprint benchmark, not a guarantee for other catalogs.

**Cost:** retrieval adds a failure mode and a search round trip; similar names and cross-domain synonyms can hide the right tool. Full definitions still need loading after selection.

**Verdict — ADOPT:** keep the searchable tool catalog, index descriptions and examples, and measure recall plus end-to-end task success. Retain a small always-loaded core and deterministic category/permission filters.

### 24. Anthropic tool-design, tool-search and code-execution guidance

**Verified citation — vendor engineering guidance:** Anthropic, [*Writing effective tools for agents — with agents*](https://www.anthropic.com/engineering/writing-tools-for-agents), 11 September 2025; Anthropic, [*Introducing advanced tool use on the Claude Developer Platform*](https://www.anthropic.com/engineering/advanced-tool-use), 24 November 2025.

**Idea:** tools should be workflow-shaped, descriptive and progressively disclosed; examples clarify use, and code can filter intermediate results outside model context.

**Evidence:** Anthropic recommends workflow-level composite tools, clear namespaces, concise responses and evaluation on held-out tasks. Its internal tests report Tool Search improvements from 49% to 74% for Opus 4 and 79.5% to 88.1% for Opus 4.5, tool-use examples improving complex parameter accuracy from 72% to 90%, and programmatic calling reducing tokens by 37% on complex research tasks. These are vendor-internal, model-specific results, not independent or cross-model evidence.

**Cost:** tool search adds latency; examples consume definitions; code execution needs sandboxing, resource limits and careful disclosure of intermediate data. Excessive composite tools can hide permissions or become ambiguous.

**Verdict — ADAPT:** use deferred definitions, realistic input examples, concise typed results and composite “related context” reads. Keep direct calls as the default; add programmatic execution only for measured large-result workflows in a sandbox.

## 7. User-defined types at runtime

### 25. Metadata-driven custom schemas in Notion, Airtable, Attio, Salesforce and Jira

**Verified citation — vendor documentation:** Notion, [*Working with databases*](https://developers.notion.com/guides/data-apis/working-with-databases), API model after version 2025-09-03, accessed 9 December 2026; Attio, [*Objects and lists*](https://docs.attio.com/docs/objects-and-lists), current documentation, accessed 9 December 2026; Airtable, [*Tools reference — remote MCP server*](https://airtable.com/developers/agents/mcp/tools), current documentation, accessed 9 December 2026; Salesforce, [*Platform Multitenant Architecture*](https://architect.salesforce.com/docs/architect/fundamentals/guide/platform-multitenant-architecture.html), current technical brief; Atlassian, [*Assign custom field context to projects*](https://www.postman.com/api-reference-library/atlassian-cloud/http-request/42654973-1adf211e-be93-4cad-95c4-b809654bbaf3), Jira Cloud API reference, accessed 9 December 2026; Linear, [*Jira to Linear import*](https://linear.app/docs/jira-to-linear), current documentation, accessed 9 December 2026.

**Idea:** customer schemas are metadata read at runtime, with typed properties and scoped configuration rather than per-customer source changes.

**Evidence:** Notion separates a data source's property schema from each page's values and type-specific filters. Attio exposes system- and user-defined objects and attributes over its API. Airtable exposes table schema plus field create/update tools and deliberately leaves activation of generated automations to a person in the UI. Salesforce's shared metadata/flex-column architecture is proven at scale. Jira scopes custom-field contexts to projects and issue types. Linear's importer explicitly excludes Jira custom fields, so Linear is not evidence for an equivalent general custom-schema API.

**Cost:** renames, type changes, option migration, field-level permissions and indexing become data migrations even when there is no DDL migration. Public product documentation offers little comparative performance evidence and almost no controlled evidence about agent comprehension of arbitrary customer schemas.

**Verdict — ADAPT:** store team definitions as versioned data with immutable field/type IDs, labels and descriptions, typed filter semantics and migration state. Let agents read those definitions dynamically. Require review for destructive changes and keep built-in executable semantics in code.

### 26. PostgreSQL JSONB, EAV and per-tenant physical schemas

**Verified citation — database documentation:** PostgreSQL Global Development Group, [*JSON Types*](https://www.postgresql.org/docs/current/datatype-json.html), current documentation, accessed 9 December 2026.

**Idea:** JSONB provides flexible values with indexing while relational columns retain strong constraints and query semantics.

**Evidence:** PostgreSQL documents binary JSONB processing, GIN containment/path indexes, targeted expression indexes and the smaller/faster `jsonb_path_ops` trade-off. It recommends some fixed document structure and notes that updates lock the whole row. The documentation supplies mechanisms, not a universal JSONB-versus-EAV benchmark; performance depends on queries, selectivity and row size.

**Cost:** EAV multiplies joins and casts and makes typed constraints difficult; JSONB weakens static constraints and can create oversized rows or unselective indexes; per-tenant tables/schemas create migration and pool-management fan-out.

**Verdict — ADAPT:** use typed relational columns for identity, team scope, lifecycle, permissions, links and hot filters; JSONB for validated team-defined values; targeted expression/GIN indexes for proven hot paths. Promote a field to a relational column when core behaviour depends on it. Do not use EAV for the whole product or per-team DDL for routine customization.

## 8. Event-centric models

### 27. Event sourcing, ActivityStreams 2.0 and OCEL 2.0

**Verified citation — engineering pattern and specifications:** Martin Fowler, [*Event Sourcing*](https://martinfowler.com/eaaDev/EventSourcing.html), 12 December 2005, explicitly a draft; James Snell and Evan Prodromou, W3C, [*Activity Streams 2.0 Core*](https://www.w3.org/TR/activitystreams-core/), W3C Recommendation, 23 May 2017; Alessandro Berti et al., [*OCEL (Object-Centric Event Log) 2.0 Specification*](https://arxiv.org/abs/2403.01975), preprint, 4 March 2024.

**Idea:** typed events connect actors, activities and multiple business objects over time; event sourcing additionally makes the event log sufficient to rebuild state.

**Evidence:** Fowler distinguishes an ordinary audit log from complete rebuild, temporal query and replay, and details the cost of external queries, side effects and code changes during replay. ActivityStreams defines actor/activity/object JSON structures. OCEL 2.0 links an event to multiple typed objects, qualifies event–object and object–object relationships, records object changes, and has SQLite, XML and JSON exchange formats. OCEL is designed for object-centric process mining, not specifically LLM agents.

**Cost:** full event sourcing requires deterministic replay, snapshots, schema evolution and external-response capture. Event payloads become large and sensitive. OCEL and ActivityStreams add mapping work without supplying action authorization or proof of agent benefit.

**Verdict — ADAPT:** use an append-only typed event envelope with event ID/type, actor, occurred/recorded times, multiple qualified object references, causation/correlation, provenance and schema version. Use OCEL as an export profile for process analysis. **SKIP** converting all state to event sourcing merely to support agents.

# Synthesis

## A minimal ontology kernel

The kernel should have eight primitives and two cross-cutting envelopes. Everything else — metrics, UI hints, tool categories, permissions and retrieval configuration — should be metadata attached to these primitives or separate policy, not new top-level ontology concepts.

1. **Object type.** A versioned definition of a durable product entity such as a ticket, person, document or computer. It names its identity property, display label, property definitions, source mapping and lifecycle. Events are not forced into object types merely because an event row can be queried. *Justification:* Palantir and Fabric (1–2); UFO's continuant distinction (16).

2. **Property and value type.** A named, stable-ID characteristic with scalar or structured type, cardinality, required/unknown semantics, unit or enum where relevant, description and sensitivity. Its definition is separate from an instance's value, exactly as Notion separates schema and page values. *Justification:* Palantir, Snowflake and custom-schema products (1, 3, 25); SHACL's constraint idea without RDF (19).

3. **Link type.** A typed connection with source and target object types, cardinality, inverse/name, and optionally validity and provenance. A link is for a connection with no independent lifecycle. If it has meaningful attributes, participants beyond two, or its own lifecycle, represent it as a relationship object — employment, assignment or deal — with links to its participants. *Justification:* Palantir object-backed links and OCEL qualified relations (1, 27); UFO relators (16).

4. **Interface.** A small named contract of shared properties and capabilities implemented by several object types, enabling queries and tools over any implementer without asserting a common database table or deep inheritance tree. *Justification:* Palantir's polymorphic interfaces (1); Fabric's more limited inheritance is a caution to keep this small (2).

5. **Role and phase classification.** A time- and context-bounded classification played by an object of a kind: a person or company is a customer in a relationship; an employee can leave that role; a ticket can pass through a state. A role usually belongs to a relationship object, while a phase/state belongs to the object's lifecycle. This prevents type explosion such as separate permanent person types for customer, approver and former employee. *Justification:* UFO/OntoUML (16). This is a classification primitive, not a second permission system.

6. **Action type.** A versioned operation contract with stable ID, typed input and result, target types, effect (`read`, `write`, `delete` or external reach), preconditions, idempotency/retry semantics, approval rule and an implementation reference to one canonical function. Execution — never the model — checks current authorization and preconditions, applies the transaction and emits events. *Justification:* Palantir actions and submission criteria (1), MCP's server-side validation requirement and limited annotations (22), and formal planning's precondition/effect distinction (22).

7. **Event type.** A versioned fact that something happened, with actor, action/activity, occurred and recorded times, qualified object references, outcome and payload schema. Unlike an action request, an event is not a command and cannot be rejected after the fact. It can connect many objects, as OCEL requires. *Justification:* ActivityStreams and OCEL (27); BFO/UFO's thing-versus-occurrence distinction (16).

8. **Query/object-set type.** A named, bounded selection of object references produced by filters, search or explicit inclusion, used as input to retrieval, views and actions. It is a value or saved query, not a materialised universal graph. *Justification:* Palantir object sets and retrieval context (1), plus the mixed GraphRAG evidence (21).

**Cross-cutting envelope A — stable reference.** Every type and instance has an immutable identifier, namespace/team scope, version and optional external URI; labels are mutable and never foreign keys. This follows the stable-ID patterns in Palantir, Salesforce and Notion (1, 5, 25), and JSON-LD's identifier idea without requiring RDF (17).

**Cross-cutting envelope B — provenance and decision context.** Every mutable definition, inferred link, action execution and event can identify its source, producing run/activity, responsible actor, evidence and policy/model versions, approver and timestamps. Store concise rationale and inspectable evidence, not private chain-of-thought. *Justification:* PROV-O (18) and the concrete part of the context-graph thesis (8).

## Design principles, ranked by strength of evidence

1. **Keep one authority for product data.** The ontology is a typed projection and navigation layer over canonical stores, not a copied truth registry. Strong product evidence: Fabric's source bindings and optional graph (2), Snowflake/dbt/Cube (3–4).
2. **Execute every capability through one shared function.** HTTP, MCP and builtin tools are projections of the same action contract; authorization and invariants run server-side at execution time. Strong product/protocol evidence: Palantir and MCP (1, 22).
3. **Separate type definitions from instance values.** Use stable type and property IDs, explicit value types and versioned definitions. Strong product evidence: Notion, Attio, Salesforce and Palantir (1, 5, 25).
4. **Validate structure and business meaning at every write.** JSON Schema handles shape; application code and SQL handle identity, permission, cross-field and lifecycle invariants. Strong benchmark/protocol evidence (20, 22).
5. **Declare built-in semantics in reviewed code; customer extensions in data.** This combines Cube/dbt's review lifecycle with Salesforce's runtime metadata (4–5, 25).
6. **Use progressive tool and schema disclosure.** Retrieve candidate definitions, then load only selected schemas and a few core tools. Measured, though partly vendor-internal and preprint, evidence (23–24).
7. **Capture decisions when the action commits.** Link policy, evidence, action, approval and outcome in the same transaction or an outbox-compatible flow. Concrete but not independently validated context-graph evidence (8), supported by PROV-O and event models (18, 27).
8. **Model roles and relationship objects explicitly.** Do not turn every temporary role into an entity subtype or force rich relationships into bare edges. Strong conceptual evidence from UFO and OCEL (16, 27).
9. **Make graph expansion bounded and query-driven.** Use typed links for related-context reads; retain vector/BM25 search and measure each task family. Mixed research evidence argues against a default graph-only path (21).
10. **Store custom values in a hybrid relational/JSONB model.** Keep tenant, identity, permission, lifecycle and hot query fields relational; validate JSONB values against team definitions. Strong mechanism evidence, limited comparative benchmark evidence (25–26).
11. **Treat LLM schema work as proposals, never authority.** Use competency questions, deterministic validators and human accept/reject review. Consistent research evidence across the systematic review, NeOn-GPT, Ontogenia and Agent-OM (9, 13–15).
12. **Use open vocabularies at boundaries, not as the runtime.** JSON-LD, Schema.org, PROV-O, ActivityStreams, OCEL and Ossie are export/import profiles. Strong standards evidence, little reason to pay their runtime cost (3, 17–19, 27).
13. **Evaluate outcomes per model class.** Track task success, field accuracy, tool recall, invalid calls, unauthorized disclosures, latency and tokens for frontier and 4–8B models. Research results do not transfer automatically between model sizes (14, 20, 23–24).
14. **Prefer a small kernel over a universal schema.** Add a primitive only when several real queries or actions need it. This is an inference from the product comparisons and the cost of formal ontology machinery, not a measured result.

## Registry in code versus registry in data

**Declare in source when the platform owns the semantics.** Core object types, built-in link types, action/event definitions, authorization predicates, lifecycle transitions, idempotency rules and tool implementations need type checking, review, tests and deployment compatibility. dbt and Cube show the benefit of code review and CI; Palantir shows that actions and functions are executable assets rather than mere labels. Source declarations should compile into a versioned registry artifact consumed by API, worker, MCP and admin, avoiding drift between surfaces.

**Store in data when a team owns the vocabulary.** Team ticket fields/types, table schemas, CRM attributes, custom object types, labels, synonyms, selected relationships and team-specific views must change without a deployment or Prisma migration. Salesforce, Attio, Notion and Airtable demonstrate this runtime metadata model. Records need team scope, stable ID, version, status, definition JSON, migration state, author and timestamps. Workers must read a pinned registry version for a run rather than rely on mutable module state.

**The boundary is behaviour, not syntax.** If changing a definition changes executable authorization, transaction semantics, indexing strategy or data migration, it needs a code-reviewed built-in operation or a tightly constrained declarative interpreter. A team may add a field and its display/filter metadata; it may not upload arbitrary JavaScript, a new permission predicate or an unrestricted SQL expression.

**The trade-offs reported by the sources:**

- **Code:** reviewable, statically checked and testable, but deployment-bound and poor for tenant variation (4).
- **Data:** immediate and tenant-specific, but needs runtime validation, version pinning, caches, migration workflows and agent-readable descriptions (5, 25).
- **Hybrid:** code owns the small kernel and canonical functions; data supplies parameters and extensions. This is the recommended model.
- **Physical storage:** relational core plus JSONB is simpler than universal EAV or per-tenant DDL; promote hot/custom fields deliberately and record index migrations as operations (26).
- **Interchange:** Ossie or JSON-LD exports can be generated from either registry form; they should not decide runtime authority (3, 17).

## What not to build

1. **A triple store or RDF master database.** It creates a second authority, synchronization and permission problems. Product evidence supports virtual mappings and relational execution; RDF is useful at interchange boundaries (2, 17–19).
2. **OWL reasoning in the request path.** Open-world inference and upper-ontology axioms are unnecessary for ticket permissions, links and actions, and are not what the surveyed operational products document as their main runtime (1–7, 16).
3. **A universal graph materialised from every table and document.** GraphRAG gains are task-dependent and evaluation-sensitive; wrong entity resolution becomes wrong retrieval (6, 21). Materialise only a measured path workload.
4. **A second system of record for “context.”** Decision events belong beside the action and its transaction. A separate graph would lose commit-time fidelity and create another disclosure boundary (8).
5. **Autonomous ontology generation or alignment.** Research supports drafting and candidate generation with review, not unattended registry mutation (9–15).
6. **Universal EAV or per-tenant physical schemas.** Both impose heavy query or migration machinery. Use relational core plus validated JSONB and targeted indexes (25–26).
7. **Unrestricted agent SQL, Cypher or dynamic tenant code.** Typed query/action contracts make validation, authorization and evaluation possible. Natural-language business rules are not executable controls (2, 22).
8. **Permissions inferred from types, links or MCP annotations.** Type metadata guides discovery; the existing per-entity predicates decide every read and action at execution time (1, 22).
9. **Full event sourcing solely for agent memory.** Replay introduces external-query, side-effect and schema-evolution costs that an append-only event record does not have (27).
10. **Raw chain-of-thought as a decision trace.** Store evidence, policy versions, concise rationale, approvals and outcomes. Private reasoning is neither necessary nor a reliable audit record (8).
11. **A2A as a replacement for MCP or the domain ontology.** A2A describes opaque agent collaboration; it does not type product objects or authorize their actions (22).
12. **A large upper ontology and deep inheritance hierarchy.** Borrow roles, phases, events and relators; leave the rest out unless a concrete interoperability requirement appears (16).

## Open questions

1. **Reference identity:** how are external records mapped to stable internal references without merging distinct people or granting broader access through an inferred identity?
2. **Traversal authorization:** what is the precise rule for a path whose nodes have different readers, and how is the consumed-source basis intersected across every hop without leaking the existence of a hidden node?
3. **Definition versioning:** how do a run, an action and a historical event pin compatible object/action/event registry versions while team definitions evolve?
4. **Time:** which roles, links and states need valid time versus recorded time, and can the kernel stay small if both are optional everywhere?
5. **Decision evidence:** when is a source reference enough, and when must a decision retain an immutable snapshot or revision to remain replayable and auditable?
6. **Rationale quality and privacy:** what concise rationale is useful for precedent without storing private reasoning, sensitive evidence or a misleading post-hoc explanation?
7. **Retrieval evaluation:** on the actual product tasks, when do one-step typed neighbours beat more vector/BM25 results, and for which multi-hop questions is graph expansion worth its tokens?
8. **Small models:** what schema complexity, tool count and description style remain reliable for 4–8B local models, and which actions must be restricted to stronger models?
9. **Custom-field indexing:** what measured thresholds trigger a JSONB expression/GIN index, a relational promotion, or a backfill migration?
10. **Action uncertainty:** how are idempotency keys, approval expiry, external timeouts and unknown outcomes represented so retries never repeat a side effect?
11. **Interfaces versus roles:** which shared behaviours genuinely need interfaces, and where would role classification or a single action target union be simpler?
12. **Interchange scope:** which exports have real consumers — Ossie for metrics, OCEL for process analysis, JSON-LD/PROV-O for linked data — and should be built only after that demand is demonstrated?

## Verification (2026-12-10)

An independent pass re-read this report against the code, the standards and the cited sources. All 27 entries exist. About 95 specific claims checked: about 80 confirmed, 4 wrong, about 11 not established, mostly because a page refused automated fetching.

- Entry 6, Glean: the cited pages do not say "more than 100 connectors, machine-learned entity inference, related signals, hybrid search". The Enterprise Graph page says 275+ connectors and names none of those mechanisms.
- Entry 8, context graphs: the follow-up is a podcast episode dated 16 January 2026 hosted by Ashu Garg, not a 4 March 2026 essay. The main essay's 22 December 2025 date rests on secondary sources.
- Entry 9, systematic review: the paper covers "41 studies from 30 papers", not 41 tasks, and is a Semantic Web journal submission under minor revision, not a preprint.
- Entry 15, Agent-OM: published in PVLDB 18(3) in 2024, not 2025. The competency-question survey's 1 May 2025 is a submission date; a university listing gives acceptance on 27 August 2026.
- Entry 1, Palantir: the Ontology MCP page says access follows the user's permissions and application restrictions; it does not say the application selects resources.
- Entry 3, Snowflake: the overview page links to privilege topics without describing them; "17 partners" comes from one press outlet.
- Entry 22, MCP: the specification says clients must treat tool annotations as untrusted "unless they come from trusted servers".
- Entry 25, Attio: the page says user-created attributes can be defined in the UI or over the API; it does not say system objects are exposed.
- Not fetched directly (confirmed through search only): ISO 21838-2, the UFO paper, the Snowflake press release, the Salesforce CustomField and Agentforce pages, the Springer Ontogenia chapter, the SPIRES article page, and the Postman-hosted Jira reference.
