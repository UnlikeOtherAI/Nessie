# Repository improvement proposals

Prepared 13 October 2026. **Status: four investigations completed; public catalog
implementation verified, preparing protected merge.** Retrieval, workflow/evaluation and memory/model
changes remain proposals awaiting a product decision. The research itself ran
no provider evaluation. The existing registry scheduler described in the source
trace below predates these investigations.

The user subsequently chose `UnlikeOtherAI/nessie-mcp-catalog` as a new public
repository and requested an extra-high Astra implementation plan followed by
implementation of that catalog. Its source aggregation, curation and Nessie
consumption are the authorized implementation scope; the other three tracks
are not expanded into implementation by that request.

The public [source repository](https://github.com/UnlikeOtherAI/nessie-mcp-catalog)
and its complete publications are merged. Automated publication 3 recovered
the original blocked refresh PR through its actual required GitHub check. The Nessie consumer's operating
contract is [public catalog](../../standards/mcp-public-catalog.md), including
the measured limits and atomic application decision that refine the plan.

## Decision

The useful outcome from the six external repositories is a small set of
evidence-backed improvements to Nessie's existing systems. Nessie already owns
an Apps catalog, has hybrid retrieval, uses durable execution, and integrates
memory and local inference. A new framework or a second store would add work
before establishing a benefit.

Four investigations use the same source baseline, `fb6054de9`, from
`UnlikeOtherAI/Nessie`. Each was assigned to a separate `gpt-6-astra` agent and
owns a proposal linked here. The consolidation reviews their findings and
dependencies. The later catalog authorization is distinct from the research
recommendations for the other tracks.

## Table of Contents

| Proposal | Question it answers |
| --- | --- |
| [MCP catalog](mcp-catalog.md) | How should the existing catalog reconcile several sources and record Nessie's testing and approval? |
| [Public catalog implementation](public-catalog-implementation.md) | The subsequently authorized public repository, source selection, wire contract and Nessie implementation gates. |
| [Retrieval and citations](retrieval-and-citations.md) | Which gaps affect search and evidence, and how should quality be measured? |
| [Reliable workflows and evaluation](reliable-workflows-and-evaluation.md) | Which reliability seams remain, and which existing evaluation machinery should the other tracks share? |
| [Memory, context and models](memory-context-and-models.md) | What should improve within current memory, context and inference boundaries? |

## Answer to the Apps source question

**Apps serves stored Nessie records, rather than fetching an external catalog
for each visit.** The [Apps facade](../../../admin/src/facades/apps/hooks.ts)
calls `/api/apps`. Its [API routes](../../../api/src/routes/apps.ts) use
`@nessie/mcp-manage`'s store projection of `McpCatalogEntry`. The
[registry importer](../../../packages/mcp-manage/src/registry/registry-import.ts)
creates and updates those rows from the official MCP Registry. Its
[merge policy](../../../packages/mcp-manage/src/registry/registry-merge.ts)
preserves fields it infers a curator has changed.

The [worker sweep](../../../worker/src/control/registry-sync-sweep.ts) already
has a default six-hour refresh interval, registered by
[worker-sweeps.ts](../../../worker/src/worker-sweeps.ts). This is implementation
evidence, not a measurement of a deployed instance's latest successful sync.

There is also a separate **live connector-library search** in
[library.ts](../../../packages/mcp-manage/src/library.ts). That distinction
explains why an external source can be queried live without the Apps page
being a live feed.

The inspected path uses the official registry and source-controlled curated
entries. The user-owned public source mentioned in the handover has not been
identified. Its URL and intended role remain an input to the catalog proposal;
the absence of a reference in this path does not establish that no such source
exists elsewhere.

## Findings that change the priority

These findings come from inspection at the stated base, not a live reproduction
or a production incident measurement. Detailed evidence and proposed tests live
in the individual plans.

| Area | Existing capability | First useful work |
| --- | --- | --- |
| Catalog | Stored Apps records, official Registry importer, scheduled refresh and publication review | Distinguish complete refresh from truncated/failed work; reconcile withdrawals; coordinate worker/API/CLI admission. Add multi-source identity and test evidence after that. |
| Retrieval | PostgreSQL/pgvector hybrid retrieval, fusion by chunk ID, version and access gates | Reproduce and fix the agent caller's omitted embedding-model identity. Preserve version/span identity and validate supplied evidence before exposing cited answers. |
| Workflows | Transactional queue/wakes, attempt fences, crash state, tool-effect ledger and staged ingestion | Reuse context-pilot evidence for the shared evaluation contract. Reproduce partial-embedding and version/model races before changing ingestion. Existing run-liveness work remains its own dependency. |
| Memory/context/models | Remember-backed learned memories, explicit preferences, protected working context and local inference | Add long-conversation and memory cases to the shared baseline. Evaluate excerpt qualification loss and correction clarity before selection or activation changes. |

The [retrieval caller](../../../worker/src/run/pa-tools/knowledge.ts) supplies a
query vector without `embeddingModel`, while
[native-search-hybrid.ts](../../../packages/knowledge/src/native-search-hybrid.ts)
deliberately disables the semantic lane without that identity. The fix belongs
at the caller contract; removing the same-model guard would compare incompatible
vectors. The existing summary path checks cited page IDs but does not validate
quote containment or every claim. A result containing one valid citation is not
proof that all of its prose is supported.

The workflow track must coordinate with the
[existing run-liveness plan](../2026-10-12-run-liveness-and-ownership.md), rather
than create another reliability program for the same queue/terminal seams.
Likewise, document retrieval and conversation memory share low-level machinery
without becoming one authorization or evidence store.

## How the six repositories contribute

These are reference and discovery sources, not components that were installed
or benchmarked in Nessie. The proposed use below is a judgment about fit; it is
not a measured quality gain. Repository-level license files were checked on
13 October 2026. Dependencies, models and individual linked servers require
their own assessment when selected.

| Repository | Proposed use | Repository license evidence |
| --- | --- | --- |
| [awesome-llm-apps](https://github.com/Shubhamsaboo/awesome-llm-apps) | Typed evidence and answer-contract examples; evaluate claims against retrieved versions rather than importing an example wholesale. | [Apache-2.0](https://github.com/Shubhamsaboo/awesome-llm-apps/blob/main/LICENSE) |
| [awesome-mcp-servers](https://github.com/punkpeye/awesome-mcp-servers) | Additional discovery observations for the owned catalog; listings supply neither runtime support nor Nessie approval. | [MIT](https://github.com/punkpeye/awesome-mcp-servers/blob/main/LICENSE); each linked server has separate terms. |
| [llm-course](https://github.com/mlabonne/llm-course) | Reference material for measured inference/quantization experiments if a supported task and device justify them. | [Apache-2.0](https://github.com/mlabonne/llm-course/blob/main/LICENSE) |
| [ai-agents-for-beginners](https://github.com/microsoft/ai-agents-for-beginners) | Context, tool-contract, memory and evaluation design references; retain Nessie's runtime and authority boundaries. | [MIT](https://github.com/microsoft/ai-agents-for-beginners/blob/main/LICENSE) |
| [RAG_Techniques](https://github.com/NirDiamant/RAG_Techniques) | Investigate general retrieval techniques through primary papers and independently licensed implementations. | [Custom non-commercial terms](https://github.com/NirDiamant/RAG_Techniques/blob/main/LICENSE); commercial reuse of its material needs written permission. |
| [agents-towards-production](https://github.com/NirDiamant/agents-towards-production) | Compare general resumability and flow-control ideas with Nessie's existing queue and ingestion design. | [Custom non-commercial terms](https://github.com/NirDiamant/agents-towards-production/blob/main/LICENSE); commercial reuse of others' material needs written permission. |

The last two repositories' tutorial code and prose are not proposed for
commercial copying. Published algorithms and separately licensed tools must
be assessed through their own primary sources. No tutorial's demonstration
stands in for a Nessie quality, latency or cost benchmark.

## Shared ownership and dependencies

The workflow proposal owns the shared versioned manifest, replay modes, receipt
extraction, report schema, redaction and retention. It reuses the existing
context-pilot and experiment services. Context-policy activation and its stricter
held-out and whole-learning-cost gates stay with their existing owner.

Each track owns its labels and decisions: catalog owns source identity,
reconciliation and compatibility cases; retrieval owns document qrels, supplied
evidence and citation/abstention scoring; memory owns recall eligibility,
correction semantics and context/model task outcomes. One report envelope can
carry those results without conferring access or making an approval decision.

Agree the minimum envelope early so catalog and caller-parity regression work
can proceed while the shared harness is refactored. Their deterministic fixes
need not wait for a collector, paid judge, external workflow platform or the
completion of every evaluation case. Broader quality/economics claims do need
frozen inputs, held-out tasks, observed receipts and uncertainty estimates.

## Recommended sequence beyond the authorized catalog

| Decision | Proposed scope and dependency | Effort range |
| --- | --- | --- |
| Shared baseline first | W0 refactors current evidence/receipt machinery into one reusable manifest and report. Catalog correctness fixtures can proceed with its minimum envelope before every adapter is complete. | 4–6 engineering days |
| Existing retrieval parity | R0 + R1 label a small document corpus and reproduce/fix the missing model identity. No new retriever or index migration. | 4–7 incremental days, excluding shared harness work |
| Evidence and reachable answers | R2 + R3 preserve exact source identity, validate evidence and add an opt-in Search doorway as one coherent capability. Depends on parity and the source-version decision. | 8–13 incremental days |
| Memory/context baseline | M0 adds permission, qualification, history and protected-context cases to W0. Change selection or correction behavior only when those cases establish a need and the user chooses its semantics. | 2–4 incremental days |
| Conditional follow-up | W1 ingestion repairs after reproduction and landed liveness prerequisites; W2 diagnostic joins only where missing; bounded ranking/model experiments only after their task-quality baseline. | Use the individual plans; no blanket commitment |

These are engineering estimates including focused tests and review, not elapsed
delivery promises or observed performance. Shared harness work is counted once;
each track's corpus/annotation work is distinct. Do not add every full-track
estimate into one supposedly necessary migration. Paid judges, provider/model
destinations, quality/risk thresholds and retention remain explicit decisions
for future evaluation runs.

## Verification scope

The investigations inspect code, standards, existing plans and primary external
references. Findings distinguish code paths from runtime observations. This
research documentation requires link, consistency and diff validation. Runtime
verification for the authorized catalog implementation must follow its actual
diff, including headless UI proof when labels change. Acceptance tests and live
experiments in the other three proposals are future gates, not checks reported
as completed here.

Existing standards remain authoritative: selected-team access, source
revocation, UOA identity ownership, the shared navigation framework, scoped
verification and product surfaces with in-context doorways. These proposals
do not supersede shipped contracts. Only the subsequently authorized catalog
implementation may change its relevant contracts, with their standards updated
in the same delivery.
