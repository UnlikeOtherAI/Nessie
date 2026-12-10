# A Nessie ontology: one typed layer for things, links, actions and events

Written 2026-12-09 against Nessie `ba3d2a2240`; revised 2026-12-10 after
independent claim verification and an adversarial review
([what changed](review-response.md)). This is a proposal. Nothing in it is
built. Every "today" claim is cited in the six research reports under
[research/](research/); every design choice names the evidence it rests on.

## The proposal in one paragraph

Nessie already has an ontology. It is implicit, and every subsystem keeps its
own partial copy: 635 Prisma models, at least 13 unrelated ways to name a thing
by kind and id, roughly 430 agent tools and over 500 MCP tools declared
separately, three event vocabularies, and nine search requests merged in the
browser. We propose to make it explicit as **a registry declared in code** —
object types, link types, action types and event types, the way
`INTERNAL_EVENTS` already declares events — plus **one entity reference** and
**one access-checked read path** that resolves a reference into a card, its
related things, or a bounded context pack. Search, mentions, links, alerts,
realtime, navigation, disclosure, agent tools and MCP tools are then derived
from the registry instead of each being taught about every kind by hand. No
second store, no extracted knowledge graph, no new permission model: the graph
is the foreign keys and link tables Nessie already has, read through the access
predicates Nessie already has.

## Table of contents

| File | Purpose |
| --- | --- |
| [overview.md](overview.md) | This file: diagnosis, what the literature supports, the target shape, what changes, decisions |
| [kernel.md](kernel.md) | The registry: object, link, action and event types, the entity reference, code versus data, the lint gates |
| [retrieval.md](retrieval.md) | How things are found, fetched and used: resolve, related, search, context packs, memory, disclosure, prompt cost |
| [actions-and-events.md](actions-and-events.md) | One action declaration per verb, one event declaration per fact, activity and decision records, time |
| [surfaces.md](surfaces.md) | Screens and the admin data layer: pill, peek, Related, open-by-reference, one search, cache by reference, team-defined structure |
| [phases.md](phases.md) | Eight phases, starting with a measured baseline and one slice; file-level pointers, deletions, gates, measurements, risks and what not to build |
| [review-response.md](review-response.md) | What claim verification and the adversarial review found, and what changed |
| [reviews/](reviews/) | The adversarial review, written against the first draft |
| [research/](research/) | Six evidence reports: A domain model, B retrieval and context, C retrieval and memory literature, D operational ontology literature, E actions and events, F extensibility, links, search and UI |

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

## The target shape

```
            ┌──────────────────────── @nessie/ontology (code) ───────────────────────┐
            │ object types   link types   action types   event types   interfaces    │
            │ each: id, storage mapping, team scope, access fn, disclosure fn, card  │
            └───────┬───────────────┬──────────────┬───────────────┬────────────────-┘
     team-defined   │               │              │               │
     types (data) ──┤               │              │               │
                    ▼               ▼              ▼               ▼
   EntityRef {kind,id}      virtual edges     defineAction     defineEvent
   resolve → card + path    (FK, link table)  → builtin tool   → realtime payload
   related → grouped refs   + entity_links    → MCP tool       → audit row
   search  → one ranking    (content          → catalog entry  → owner journal
   contextPack → bounded,   references        → approval gate  → trigger (opt-in)
   stamped evidence         only)             → MCP scopes
                    │               │              │               │
                    └───────────────┴──────┬───────┴───────────────┘
                                           ▼
        existing canonical stores: Postgres rows, DeepCRM, UOA, remember.ninja,
        per-team Tables databases — read through the existing access predicates
```

Five parts, each detailed in its own file:

1. **Registry** ([kernel.md](kernel.md)). `packages/ontology`, one file per
   type, a rules test that refuses an entry without an owner's reader, source
   proof, a home and a doorway. Extracted from three shipped slices, not
   declared up front. Core kinds in code; a team's own tables and fields join
   through a data adapter.
2. **Entity reference** ([kernel.md](kernel.md#the-entity-reference)).
   `{ kind, id }`, written `ticket:<uuid>`; never carries a team (the selected
   team is the session's); parents are resolved by the server, not supplied by
   the caller. The same reference is used by links, mentions, search results,
   tool arguments and results, realtime payloads, alerts, favourites,
   disclosure receipts and MCP resource URIs.
3. **Read path** ([retrieval.md](retrieval.md)). Four functions — `resolve`,
   `related`, `search`, `contextPack` — in one package, called alike by the
   route, the MCP tool and the agent builtin. Each kind's owner returns the
   admitted projection — fields, version, destination, source proof — and
   admission happens inside every candidate query, before ranking, limits and
   counts, at every seed and every hop. On behalf of a run every read takes
   the sink.
4. **Actions and events** ([actions-and-events.md](actions-and-events.md)).
   One shared command and input schema per verb first; then one
   `defineAction` from which a surface's tool, catalog entry, approval rule
   and scope check are derived where semantics already match. One
   `defineEvent` per fact. History is read from each owner's journal; a shared
   activity log is added per event family only with a disclosure and erasure
   contract.
5. **Surfaces** ([surfaces.md](surfaces.md)). One pill, one peek, one Related
   panel, one search, open-by-reference in the one navigation framework, and a
   client cache keyed by reference that realtime patches.

## What changes for whom

| For | Today | After |
| --- | --- | --- |
| A person on a ticket | Sees its documents and files | Also: conversations that present it, the customer it came from, agent work on it, what it is mentioned in |
| A person on a customer | Conversations, notes, follow-ups | Also: tickets, mail threads, documents, table rows that reference them |
| A person searching | Nine requests, per-kind lists, no ranking across kinds; comments, custom fields, files, calendar and table rows not searchable | One request, one ranking, every registered kind |
| An agent asked about ticket X | 4–6 tool calls, 2–3 model requests | One `related` call returning cards, dated evidence and continuation handles: 2 model requests (design target, to be measured) |
| An agent asked what changed around a document | A partial answer: the page, its comments and a channel search; no version list, no audience | `history` + `related` over versions, linked tickets and their people |
| An agent choosing a tool | Search catalog → load → call; each load costs a request and the cache | Three generic reads, always loaded where the window allows; writes found by object type |
| A team adding a field | Six mechanisms, five type vocabularies, no references, not searchable | One property vocabulary with a reference type; agents read definitions through one `describe`; values searchable |
| A developer adding a kind | At least 47 cross-cutting files and still missing from search, links and alerts | One registry entry and its reader; the rules test fails until search, card, path, disclosure and doorway exist |
| A developer adding a verb | Up to four hand-written schemas across builtin, MCP, route and catalog | One `defineAction` |

## What this is not

- Not a graph database, triple store or OWL reasoner.
- Not an LLM-extracted knowledge graph, community summaries or a context-graph
  store.
- Not a second copy of data that can be resolved by id. The one new table that
  holds edges stores references only, as a projection, under the same rule as
  `message_embeddings` ("projections, never an authority",
  [embeddings](../../standards/embeddings.md)).
- Not a second permission model. The registry points at the existing
  predicates; it does not restate them
  ([team model](../../standards/team-model.md#the-team-is-the-data-boundary)).
- Not a second identity authority. UOA owns people and org structure, DeepCRM
  owns CRM records; links between representations of one person are read from
  the assignment tables that own them, never merged rows and never access.
- Not a word a person ever sees. The interface says "Related", "Linked" and
  "Search".

## Measurements the work is held to

Baselines are from the research reports; targets are design targets until the
Phase 3 harness measures them ([phases.md](phases.md#measurements)).

| Measure | Baseline | Target |
| --- | --- | --- |
| Model requests for the three representative questions (traced, not measured) | 4, 2–3, 3 for a partial answer | 3, 2, 2–3 |
| Tool calls for the same | 5, 4–6, 3 | 2, 1, 1–2 |
| Requests to open a ticket dialog | at least 12 | ≤ 5 |
| Global search requests | 9 | 1 |
| Cross-cutting files to add a first-class kind | at least 47 (Tables) | ≤ 10, with search, links and alerts included |
| Files to add a verb on both surfaces | up to 4 schemas by hand | 1 declaration + handler + tests + docs |
| Reference schemes | 13+ | 1 |
| Unauthorized items returned by any read arm | not measured | 0, enforced by a property test over the registry |
| Catalog loads per run for read-only tasks | not measured (each costs a request) | 0 |

## Decisions taken here, and the ones that are the owner's

Taken, with the default written into the plan:

1. **Edges are virtual first.** Foreign-key and link-table edges are resolved
   at read time from the registry, each through its owner's reader. Only
   content references (a mention, a ticket presented in a message) are stored,
   in `entity_links`. Identity links are read live from the assignment tables
   that own them; asserted and cross-database links are deferred.
2. **Personalised PageRank ships only if it beats a bounded weight-sorted
   neighbour baseline** on the in-house suite at the same token and latency
   budget.
3. **Reads go generic, writes stay specific.** Agents get `find`, `open` and
   `related`, always loaded where the window size repays the schema tokens;
   each write remains its own typed action.
4. **Existing MCP tool names stay** as stable aliases of action ids, because
   paired outside clients depend on them. Builtin ids may be renamed with a
   grant-row migration.
5. **Time is local, not schema-wide.** Validity intervals and
   pending/confirmed/invalidated states go on memory facts only, mapped onto
   the memory service's existing states. A stored edge is deleted with its
   source.
6. **No generative model call to read.** Resolve, related, search and context
   packs are indexed queries plus at most one shared query embedding, matching
   the budget in [disclosure boundaries](../../standards/disclosure-boundaries.md).

The owner's, each with the default the plan assumes:

1. **Is a person a page?** Default yes: `/people/:userId` inside the selected
   team, as the home for "their open work". Today a person has no page and
   `IdentityTile` opens nothing ([F §5](research/f-extensibility-links-search-ui.md)).
2. **Order.** Default: the Related surface and one search (Phases 1–2) before
   the action registry (Phase 4), because they are visible to people and feed
   the context pack. The reverse order cuts developer fan-out sooner.
3. **A cache-stable `act` runner for writes** (the shape Nessie's own MCP
   server already uses: 7 gateway tools). Default: experiment in Phase 3, adopt
   only if 4–8B models hold accuracy.
4. **Amend the admin architecture standard.** It says not to add "an entity
   context, generic base page, new service locator or second routing system
   merely to make folders look uniform"
   (`docs/standards/admin/architecture.md:17`). The proposal adds none of
   those: it adds shared primitives and one resolver inside the existing
   navigation framework. Default: amend the sentence to say so in Phase 1.
5. **remember.ninja anchors.** Default: memories gain typed references in
   Phase 3, beside the free-text `about` they already carry, which needs a
   matching tranche in the memory service.
6. **How far to go.** The adversarial review recommends shipping only the
   first slice ("Linked tickets" on a document) and cutting the rest. Default:
   ship that slice first, then continue slice by slice with a gate each
   ([the one disagreement](review-response.md#the-one-disagreement)).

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
| Gan and Sun, *RAG-MCP* | [arXiv:2505.03275](https://arxiv.org/abs/2505.03275) | Tool retrieval limits |
