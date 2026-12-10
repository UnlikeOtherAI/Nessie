# A Nessie ontology: one typed layer for things, links, actions and events

Written 2026-12-09 against Nessie `ba3d2a2240`; revised 2026-12-10 after
independent claim verification and an adversarial review
([what changed](review-response.md)). This is a proposal. Nothing in it is
built. Every "today" claim is cited in the six research reports under
[research/](research/); every design choice names the evidence it rests on.

## The proposal in one paragraph

Nessie already has an ontology. It is implicit, and every subsystem keeps its
own partial copy: 635 Prisma models, at least 13 unrelated ways to name a
thing by kind and id, roughly 430 agent tools and over 500 MCP tools declared
separately, three event vocabularies, and up to nine search result families
merged in the browser. The first draft proposed a registry layer over all of
it. Four adversarial reviews showed that most of that layer would sit beside
what it meant to replace. What survives is narrower and finishes: **one kind
vocabulary and one card shape**, shared by search hits, links between things,
message presentations and pills; **one search** that people and agents both
use; **reverse reads** on the screens where the question arises; **one input
schema per verb**; and a rule that each step either adds one doorway or
replaces something completely in a single change. No second store, no
extracted knowledge graph, no new permission model.

## Table of contents

| File | Purpose |
| --- | --- |
| [overview.md](overview.md) | This file: diagnosis, what the literature supports, what is built, the honest end state, decisions |
| [kernel.md](kernel.md) | The kind vocabulary, the entity reference, the owner reader contract, stored content references |
| [retrieval.md](retrieval.md) | How things are found and fetched: resolve, related, search, admission, agent reads, disclosure |
| [actions-and-events.md](actions-and-events.md) | One input schema per verb; why events are not in the plan; history reads |
| [surfaces.md](surfaces.md) | What people see: the Related panel, one search, two screen fixes |
| [evals/](evals/README.md) | How each step is judged, one section per data area: baselines, fixtures, banks, gates, journeys, rediscovery and cross-tests. v2 draft; v1 frozen in [evals.md](evals.md) |
| [phases.md](phases.md) | **The authority on scope.** Seven steps, each a doorway or a complete replacement; what is cut and what would bring it back |
| [review-response.md](review-response.md) | What claim verification and four adversarial reviews found, and what changed |
| [reviews/](reviews/) | The four reviews: one on whether the contracts are safe, three on what would stay broken |
| [research/](research/) | Seven evidence reports: A domain model, B retrieval and context, C retrieval and memory literature, D operational ontology literature, E actions and events, F extensibility, links, search and UI, G NVIDIA Auto Ontology |

## What is wrong today, with numbers

| Symptom | Evidence | Report |
| --- | --- | --- |
| No shared way to name a thing | 13+ reference schemes: search has 9 result kinds, mentions 2, favourites 3, alerts 29 kinds over 30 nullable columns, realtime 8 scopes, consumed-source receipts 8, attachments 7 owner columns. A document has six names across contracts | [A §3](research/a-domain-model.md), [F §0](research/f-extensibility-links-search-ui.md) |
| An id does not address a thing | `buildNessieResourcePath` knows 16 kinds; 7 need a parent id (a ticket needs `projectId`). The admin has 181 path builders and spells `/admin/agents/${` 61 times | [E §5](research/e-actions-tools-events.md), [F §0](research/f-extensibility-links-search-ui.md) |
| Links go one way | Ticket→document is read by ticket only. Message mentions and message→ticket refs sit in JSON with no reverse index. A customer page shows no tickets although the link table exists. A file cannot say where it is used | [A §2](research/a-domain-model.md), [F §6](research/f-extensibility-links-search-ui.md) |
| Agents search worse than people | People get hybrid search over messages and tickets; the agent's `message_search` is English full-text and `ticket_search` is substring. Four separate fusion implementations | [B §2](research/b-retrieval-and-context.md) |
| Related things cost round trips | Traced from code, not measured: "State of the Acme deal and what we promised last week" takes 5 tool calls over 4 model requests. "Everything about ticket X" takes 4–6 calls over 2–3 requests. "What changed around document Y and who needs to know" gets a partial answer in 3 calls and 3 requests: no tool lists a page's versions or its audience | [B §3](research/b-retrieval-and-context.md) |
| Memory is not about anything | A memory records its speaker, its source run and a free-text `about`; it has no typed reference to a deal, ticket or document. In the recall benchmark's two buried-clue samples a keyed read recovered facts that ranked search put none of in the prompt | [B §4, §6](research/b-retrieval-and-context.md) |
| Loading a tool is expensive | About 8 tools sit in the prompt; roughly 85,000 tokens of tool text (an estimate at 4 characters per token) sit behind `tool_catalog` in a 16,000-token room. Each load costs a model request and voids the provider cache | [E §4](research/e-actions-tools-events.md) |
| A smaller prompt alone did not make replies faster | 25 November benchmark, one model on a warm host with concurrent compilation: opening input 8,769 → 4,956 tokens, 21/21 correct both ways, median visible latency 12.26 → 14.74 s. That run does not show prompt size buying speed, which points at round trips as the thing to cut | [B §6](research/b-retrieval-and-context.md) |
| One verb, several declarations | Ticket create has four argument schemas that already disagree (`parentTicketId` vs `parentTaskId`). Effect has five vocabularies; approval is declared in three places; MCP scope is 166 calls inside function bodies | [E §2, §3](research/e-actions-tools-events.md) |
| Three event vocabularies | 3 typed internal events, 44 realtime events (the enum lists 45 names), 313 audit actions, no mapping between them | [E §1.3](research/e-actions-tools-events.md) |
| Screens refetch instead of patch | 852 cache invalidations against 169 patches. One ticket occupies six cache entries. A comment on one ticket refetches the project's task list. A ticket dialog opens with at least 12 reads | [F §4](research/f-extensibility-links-search-ui.md) |
| "A team adds a field" is built six ways | Five separate type vocabularies. Only DeepCRM's has a reference type. Custom field values are invisible to search | [F §1](research/f-extensibility-links-search-ui.md) |
| Adding a kind is expensive and incomplete | Tables touched at least 47 cross-cutting files (a lower bound) and still never reached global search, the link builder or alerts. The commit that added one event touched 74 files, about 61 of them for the event; its definition is 50 lines | [F §7](research/f-extensibility-links-search-ui.md), [E §8](research/e-actions-tools-events.md) |
| Disclosure is stamped too early in places | Attachment listing stamps up to 200 candidate messages before selecting files; thought recall stamps lineage before packing | [B §7](research/b-retrieval-and-context.md) |

Two places already do it right and are the pattern to copy:

- **`INTERNAL_EVENTS`** (`packages/schemas/src/internal-events.ts`): one
  `defineInternalEvent` entry per file, everything else derived at call time,
  and a rules test (`internalEventRuleViolations`) that holds every entry to
  the contract.
- **`RETAINED_IMPORT_TOOL_OPERATIONS`**
  (`executor/packages/protocol/src/retained-import-tools.ts`): one table
  produced the builtin tools, the MCP tools and the handler lookup. Exposing 8
  tools on two surfaces touched 20 files and no admin screen, locale or
  migration ([E §8.2](research/e-actions-tools-events.md)).

## What the literature supports

Full annotated lists with verified citations:
[C](research/c-literature-graph-retrieval-memory.md) (about 40 works) and
[D](research/d-literature-operational-ontologies.md) (27 source groups). The
conclusions this proposal relies on:

1. **Do not extract a graph you already have.** Graph-RAG systems spend LLM
   calls rebuilding entities and relations from text, and extraction recovers
   only about two-thirds of answer entities (Han et al. 2025). Nessie's graph is
   typed rows and foreign keys. Microsoft's Fabric IQ ontology binds to source
   data and makes graph materialisation optional; LazyGraphRAG drops
   index-time summarisation and pays at query time instead, which this
   proposal does not need to do either, because nothing has to be summarised
   to find a neighbour.
2. **Graph retrieval is not a default win.** Three 2025–2026 evaluations
   (Han et al.; GraphRAG-Bench, ICLR 2026; Zeng et al.) find it often trails
   plain retrieval on simple lookups and that earlier gains were inflated by
   judge bias. It wins on multi-hop questions: single-shot graph retrieval
   gained 27 points on multi-hop QA and 0.5 on general QA in RAGSearch (2026).
   So: bounded typed expansion on top of hybrid search, gated by measurement.
3. **Lexical search stays first-stage.** "BM25 Wins at Scale" (2026, a
   preprint on one benchmark family) has it overtaking file-system agent
   exploration at about 10M corpus tokens and leading dense retrieval beyond
   that; graph and agent reasoning work best after ranked discovery. Nessie's
   teams are smaller, so the crossover is something to measure, not assume.
4. **The expansion methods that fit an explicit graph** are personalised
   PageRank over entities plus passages (HippoRAG 2, ICML 2025) and short typed
   paths (PathRAG, AAAI 2026). Neither needs a model call at read time.
5. **Authorize every hop.** "Retrieval Pivot Attacks" (2026) shows seed-only
   filtering leaks through graph expansion — in 95% of benign queries on its
   synthetic corpus; per-hop checks removed all measured leakage.
6. **Raw-history search is the baseline to beat.** ReFind (2026) beat
   HippoRAG 2 on about 2,800 memory questions with plain BM25 and no
   model-built index. A graph
   feature that cannot beat hybrid search and agent-driven lexical search does
   not ship.
7. **Operational ontologies are objects, links and actions under one
   permission system.** Palantir's Ontology MCP server exposes each object
   type through a query tool and each action type as its own tool, under the
   caller's permissions
   ([Palantir docs](https://www.palantir.com/docs/foundry/ontology-mcp/overview/)).
   MCP annotations are hints, not authority.
8. **Compile the ontology into tools so constraints hold at call time**
   ([Zhou et al. 2026](https://arxiv.org/abs/2602.03439), checked directly;
   it is not in reports C or D), and validate model-proposed plans deterministically with
   an explicit "unknown" outcome (Allemang and Sequeda, ISWC 2024).
9. **Facts need two timelines and a lifecycle.** Zep/Graphiti's bi-temporal
   model (when it held, when we learned it); AgentMemGate (2026) found Mem0 and
   Graphiti assert unconfirmed plans as current fact 27–35% of the time.
10. **Four distinctions from formal ontology are worth having and no more:**
    thing versus event; kind versus role ("customer" is a role a person or
    company plays); role versus state; link versus relationship object
    (employment, deal, assignment). BFO, DOLCE and OWL reasoning are overhead.
11. **Built-in types in reviewed code; team-defined types in versioned data**
    with stable ids (dbt/Cube on one side; Salesforce, Notion, Attio, Airtable
    on the other). Relational columns for identity, scope and hot filters;
    validated JSONB for custom values; no universal EAV.
12. **Record decisions at commit time, beside the action.** The context-graph
    thesis (Foundation Capital, December 2025) names a real gap — evidence,
    policy, approval and outcome are not linked — but has no independent
    evaluation. Add the links; do not build a separate store.
13. **Return compact descriptors first, full content on a follow-up read.**
    Larger subgraphs add noise (GraphRAG-Bench); provider guidance on context
    engineering says the same.
14. **A generated ontology is a first draft.** NVIDIA's Auto Ontology (2026)
    infers terms and joins from a database nobody described, keeps an
    inferred join only when the data confirms it, and leaves certification to
    people. AutoOntologyBench (2026) measured ontologies built by agents at
    6.1 points over retrieval and 13.0 below one built by experts. Nessie's
    structure is declared in code, so the method has one possible use here,
    a team's own tables, and the plan does not take it
    ([G](research/g-nvidia-auto-ontology.md)).

## What is built

Scope and order are in [phases.md](phases.md). In brief:

| Step | What it is | What it replaces |
| --- | --- | --- |
| 0 Baseline | Recorded request counts, tool calls and timings on real runs | — |
| 1 Linked tickets on a document | One reverse read through the ticket–document owner | Nothing; it is a new doorway |
| 2 Search sweep | One server search for people and agents; one kind vocabulary and card shape | The browser merge, the agent's weaker searches, duplicate rank formulas, two kind switches |
| 3 Related sweep | A customer's tickets; "Presented in" on a ticket; one panel | `BacklinksPanel` and per-kind chips at three placements |
| 4 Agent reads | A generic read only where it deletes the named reads it replaces; a version list for a page | The named reads, or nothing |
| 5 Verb sweep | One input schema and command per verb; generated argument schemas with tested aliases | Four hand-written schemas for ticket create, then area by area |
| 6 Screen fixes | Lazy option lists in the ticket dialog; narrower refresh on a comment | The reads and refetches themselves |
| 7 History reads | Activity on a ticket and a document from the owner's journal | Nothing; new doorways |

The contracts each step relies on are in [kernel.md](kernel.md) (the kind
vocabulary, the reference, the owner reader, stored content references),
[retrieval.md](retrieval.md) (resolve, related, search, admission, disclosure)
and [actions-and-events.md](actions-and-events.md) (verbs, history).

## What each problem looks like afterwards

Three reviewers judged every row of the table above against the plan
([Astra](reviews/astra-what-stays-broken.md),
[Grok](reviews/grok-what-stays-broken.md),
[Carbon](reviews/carbon-what-stays-broken.md)). This is the honest end state
of the plan as it now stands.

| Problem | Afterwards |
| --- | --- |
| No shared way to name a thing | **Reduced.** Search hits, message presentations, the link formatter, pills and migrated tool arguments share one kind vocabulary. Version receipts, realtime scopes, attachment owner arms and alert destinations are not pointers and stay as they are. The end state is one shared vocabulary for interchange, not one scheme |
| An id does not address a thing | **Fixed** where a card is returned: the owner resolves the destination for this viewer |
| Links go one way | **Reduced.** Three reverse reads ship. A file's uses, a table row's references and every other direction are not addressed |
| Agents search worse than people | **Fixed.** Both call the same search |
| Related things cost round trips | **Reduced only if step 4 passes its measurement.** Otherwise unchanged, and no generic tool is added |
| Memory is not about anything | **Not addressed.** It needs the memory service to return anchors first |
| Loading a tool is expensive | **Unchanged.** Nothing is added to the prompt; the catalog works as today |
| One verb, several declarations | **Reduced.** One schema and one command per migrated verb; a description per surface remains, by design |
| Three event vocabularies | **Unchanged**, apart from fixing the 45-against-44 mismatch |
| Screens refetch instead of patch | **Reduced** by two targeted fixes; the general pattern is unchanged |
| "A team adds a field" is built six ways | **Unchanged.** Ticket field values become searchable |
| Adding a kind is expensive and incomplete | **Reduced.** A search hit, a link and a pill come from one exhaustive record that will not compile without the new kind. Routes, tools, worker lifecycle and flags cost what they cost today |
| Disclosure is stamped too early in places | **Fixed** for the two readers named |

## Promises this plan does not keep

The first draft implied these. No step delivers them, and saying so is better
than leaving them in a table of benefits.

- **Everything about a customer.** A customer's tickets from linked
  conversations, yes. Their mail, documents and table rows have no link to
  follow; a deal is not a conversation; an assignment can be absent or revoked.
- **What changed around this, and who needed to know.** A page's versions and
  a ticket's journal, yes. A cross-kind neighbourhood and a historical
  audience, no.
- **A person's open work.** Only tickets have an assignee.
- **Where a file is used.** Saving a file to Docs makes a new file with a new
  id; one attachment has one owner.
- **What an agent did and on whose approval**, as a view on a ticket. It needs
  a shared event log, which is cut.

## What this is not

- Not a graph database, triple store or OWL reasoner.
- Not an LLM-extracted knowledge graph, community summaries or a context-graph
  store.
- Not a second copy of data that can be resolved by id. The one new table that
  holds edges stores references only, as a projection, under the same rule as
  `message_embeddings` ("projections, never an authority",
  [embeddings](../../standards/embeddings.md)).
- Not a second permission model. Each kind's reader is its existing read;
  nothing restates a rule
  ([team model](../../standards/team-model.md#the-team-is-the-data-boundary)).
- Not a second identity authority. UOA owns people and org structure, DeepCRM
  owns CRM records; links between representations of one person are read from
  the assignment tables that own them, never merged rows and never access.
- Not a word a person ever sees. The interface says "Related", "Linked" and
  "Search".

## How each step is checked

Evaluations in this repository are run on request, never as a release
checklist, and browser suites do not run in CI ([AGENTS.md](../../../AGENTS.md)).
So a step's check is one of three honest kinds, and each step says which:

| Kind | Examples |
| --- | --- |
| A test or type error that fails if the old path returns | Deleted hooks and unions; a parity fixture for a verb's surfaces; one network read per search query |
| A fixture that proves a hidden row changes nothing | Results, order and "more" identical with and without private rows |
| A recorded run compared with step 0 | Requests per screen and per event; tool calls and time to a usable answer from a cold catalog; a real agent conversation. The comparison lists what the change fixed and what it broke, and gives no headline when more than 5% of runs produced no output ([G](research/g-nvidia-auto-ontology.md#evidence)) |

There is no file-count target and no "13 schemes to 1". The full protocol,
with baselines, task banks and proposed thresholds, is in [evals/](evals/README.md).

## Decisions

Taken, and written into the plan:

1. **Doorway or sweep.** Nothing ships as new-beside-old with a list that
   shrinks.
2. **The kernel is a closed union and an exhaustive record in
   `packages/schemas`**, extracted in the search sweep where kinds differ
   most. No registry package.
3. **A generic agent read ships only in the change that deletes the named
   reads it replaces.**
4. **Edges are virtual.** Only content references are stored.
5. **No generative model call to read.**

Ondrej's, each with the default the plan assumes:

1. **Is this the right cut?** Four reviews pushed the plan from a layer to
   seven steps. Default: yes. The cut list in [phases.md](phases.md#what-is-cut-and-what-would-bring-it-back)
   says what evidence would reopen each item, so nothing is closed for good.
2. **Order of steps 5 and 6.** Default as listed. Step 6 is the cheapest
   visible win and can go first.
3. **How far the verb sweep goes.** Default: tickets, then stop and look. Each
   further area is a separate decision.
4. **DeepCRM in search and related.** Default: include it only if it can admit
   inside its own queries; otherwise its results are partial and labelled so.

## Sources

The works the proposal leans on most. Full citations and verdicts are in
reports C and D.

| Work | Where | Used for |
| --- | --- | --- |
| Gutiérrez et al., *From RAG to Memory* (HippoRAG 2) | ICML 2025, [arXiv:2502.14802](https://arxiv.org/abs/2502.14802) | PageRank over entities plus passages |
| Chen et al., *PathRAG* | AAAI 2026, [arXiv:2502.14902](https://arxiv.org/abs/2502.14902) | Bounded typed paths |
| Sharma, Kumar and Li, *OG-RAG* | EMNLP 2025, [arXiv:2412.15235](https://arxiv.org/abs/2412.15235) | Ontology-grounded minimal context cover |
| Edge et al., *LazyGraphRAG* | [Microsoft Research](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/) | Deferring model work to query time |
| Han et al., *RAG vs. GraphRAG* | KDD 2026, [arXiv:2502.11371](https://arxiv.org/abs/2502.11371) | When graphs help; extraction coverage |
| Xiang et al., *When to use Graphs in RAG* (GraphRAG-Bench) | ICLR 2026, [arXiv:2506.05690](https://arxiv.org/abs/2506.05690) | Task taxonomy; context caps |
| Zeng et al., *How Significant Are the Real Performance Gains?* | [arXiv:2506.06331](https://arxiv.org/abs/2506.06331) | Judge-bias controls |
| Fan et al., *Do We Still Need GraphRAG?* (RAGSearch) | [arXiv:2604.09666](https://arxiv.org/abs/2604.09666) | Agentic search versus graph structure |
| Wang et al., *BM25 Wins at Scale* | [arXiv:2607.26497](https://arxiv.org/abs/2607.26497) | Lexical first stage |
| Li et al., *When Your Agent Opens the Chat App* (ReFind) | [arXiv:2608.12888](https://arxiv.org/abs/2608.12888) | The raw-history baseline |
| Thornton, *Retrieval Pivot Attacks in Hybrid RAG* | [arXiv:2602.08668](https://arxiv.org/abs/2602.08668) | Per-hop authorization |
| Rasmussen et al., *Zep* | [arXiv:2501.13956](https://arxiv.org/abs/2501.13956) | Two timelines, non-destructive invalidation |
| Sharma et al., *AgentMemGate* | [arXiv:2610.07707](https://arxiv.org/abs/2610.07707) | Pending versus confirmed facts |
| Allemang and Sequeda, *Ontologies to the Rescue!* | ISWC 2024, [arXiv:2405.11706](https://arxiv.org/abs/2405.11706) | Deterministic plan validation, "unknown" |
| Zhou et al., *Ontology-to-tools compilation* | [arXiv:2602.03439](https://arxiv.org/abs/2602.03439) | Deriving tools from type declarations |
| Palantir, *Foundry Ontology* and *Ontology MCP* | [docs](https://www.palantir.com/docs/foundry/ontology-mcp) | Objects, links, actions; per-type tools |
| Microsoft, *Fabric IQ ontology* | [docs](https://learn.microsoft.com/en-us/fabric/iq/ontology/overview) | Source bindings; optional graph |
| Guizzardi et al., *UFO* | *Applied Ontology* 17(1), 2022 | Kinds, roles, phases, relators |
| Berti et al., *OCEL 2.0* | [arXiv:2403.01975](https://arxiv.org/abs/2403.01975) | Events that reference several objects |
| Gupta and Garg, *Context graphs* | [Foundation Capital, 2025](https://foundationcapital.com/ideas/context-graphs-ais-trillion-dollar-opportunity) | Decision records (thesis, not evidence) |
| NVIDIA, *Auto Ontology* | [repository](https://github.com/NVIDIA/auto-ontology), read 2026-12-10 | Generated semantic layers; answerability; a curated tool list |
| Shao et al., *AutoOntologyBench* | [arXiv:2611.27734](https://arxiv.org/abs/2611.27734) (abstract only) | How far agent-built ontologies trail expert ones |
| Gan and Sun, *RAG-MCP* | [arXiv:2505.03275](https://arxiv.org/abs/2505.03275) | Tool retrieval limits |
