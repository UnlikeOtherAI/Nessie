# Retrieval: how things are found, fetched and used

Part of [the ontology proposal](overview.md). The registry
([kernel.md](kernel.md)) says what exists; this file says how a person's
screen, an agent run and an outside MCP client get from a question or a
reference to the right, bounded, access-checked content.

## One read path, four functions

All four live in `packages/ontology-read`. The HTTP route, the MCP tool and the
agent builtin call the same function, as the standards already require of every
capability ([personal-assistant tools](../../standards/personal-assistant-tools.md)).

| Function | Input | Returns | Cost |
| --- | --- | --- | --- |
| `resolveEntities(viewer, refs)` | up to 100 references | A card per readable reference: kind, title, state, subtitle, path, updated time. Unreadable and missing look the same | One batched query per kind present |
| `relatedEntities(viewer, ref, opts)` | one reference; optional link types, kinds, time window, cursor | Groups by link type, each a page of cards with a count and a continuation handle | One query per applicable link type, run concurrently; one `readable` batch per kind |
| `searchEntities(viewer, query, opts)` | text; optional kinds, container, time window | One ranked list of cards with a matched passage each | One shared query embedding, one lexical and one vector query per searched kind, one fusion |
| `contextPack(viewer, request, sink)` | seed references and/or a query, a purpose, a token budget | A bounded bundle: seed cards, related descriptors, evidence passages, continuation handles; stamps the sink for exactly what it emits | Composes the three above; no model call |

The package also holds `describeKind` ([kernel](kernel.md#what-describekind-returns))
and, with the activity log, `entityHistory(viewer, ref, window)`
([actions-and-events.md](actions-and-events.md#activity)).

### The viewer

Every function takes the existing viewer shape, in which the selected team is
required and checked first. For an agent run the viewer is decided by the
disclosure rules, not by this layer:

| Read | Viewer |
| --- | --- |
| A deliberate tool call in a live person's turn | That person (rule 2: "the gate is the person asking") |
| Anything the platform assembles unprompted: a pack at wake, automatic recall | What the whole room may read (rule 3) |
| A run with nobody behind it: schedule, trigger, ticket work | Its saved authoriser limited to its destination |

Source: [disclosure boundaries](../../standards/disclosure-boundaries.md#memory-and-sharing--the-rules).
The read path never widens these; it only receives them.

## Resolve

`resolveEntities` is the smallest piece and the first to ship.

1. Group references by kind.
2. For each kind call its registered `readable(viewer, ids)`. That function
   applies the team filter and then the kind's existing predicate.
3. Load the rows that passed and map each through the kind's `card` and
   `path`.
4. Return in input order; a reference that did not pass is simply absent.

Used by: every pill and peek in the admin, link previews in messages, tool
results that name things, alert rows, the MCP resource read
(`nessie://ticket/<id>`).

It replaces: the 181 hand-written path builders over time, `getAlertLink`'s
per-kind address table, and the model being told which extra ids a link needs.

## Related

`relatedEntities` answers "what is connected to this" in one call.

1. Check the seed is readable. If not, return as for a missing thing.
2. Take the link types whose `from` or `to` is the seed's kind (both
   directions), narrowed by the caller's filters.
3. Resolve each link type's far ends:
   - `fk` and `join`: one indexed query, team-filtered in SQL, capped at the
     link's fan-out plus one (to know whether there is more).
   - `content`, `asserted`, `identity`, `field`: one query on `entity_links` by
     `(team_id, kind, id, link_type)`, confirmed edges only unless asked.
   - `external`: the owning service's own read, with its own timeout; a
     failure yields an "unavailable" group, never an empty one.
4. **Authorize the far ends**: one `readable` batch per kind. For stored edges
   also check the edge's source is readable.
5. Map survivors to cards; order each group by the link's own ordering
   (recency by default).

It is one hop. It never traverses through a node the viewer cannot read.

### What a ticket's Related contains

| Group | Link type | Source |
| --- | --- | --- |
| Documents | `ticket.documents` | `TaskDocumentLink`, plus pages filed to the ticket |
| Files | `ticket.files` | `attachments.task_id`, `task_comment_id` |
| Epic and its tickets | `ticket.parent`, `ticket.children` | `Task.parentTaskId` |
| Customer conversations | `ticket.customer_conversations` | `comms_conversation_tickets` |
| Customer | via the conversation's contact and its CRM record | `identity` and `fk` |
| Presented in | `message.presents` inverse | `entity_links` projected from `metadata.taskListPresentation.taskIds` |
| Mentioned in | `message.mentions`, `document.links_to` inverse | `entity_links`, `knowledge_page_links` |
| People | `ticket.assignee`, `ticket.reporter`, commenters | `fk` |
| Agent work | `run.worked_on` inverse | `AgentTicketWork`, action records |
| Board and project | `ticket.board`, `ticket.project` | `fk` |

"Presented in" has no doorway today, "Mentioned in" cannot exist until things
are mentionable, and the reverse of the conversation link — a customer's
tickets — is missing from the customer's page
([F §6](research/f-extensibility-links-search-ui.md)).

## Search

Today the browser makes nine requests and concatenates nine lists; agents use
weaker matching than people ([B §2](research/b-retrieval-and-context.md),
[F §3](research/f-extensibility-links-search-ui.md)). `searchEntities` is one
service for both.

1. **One query vector.** Use the existing shared, coalescing query-vector cache
   ([embeddings](../../standards/embeddings.md)). Fetch it outside any database
   transaction. On provider failure continue lexical-only.
2. **Exact first.** A pasted id, an external ticket key or a reference string
   resolves directly and is ranked first. A structured mention in the query is
   a reference, not text.
3. **Candidates per kind.** Each registered kind supplies a
   `CandidateGenerator` (the one-method interface `packages/retrieval/src/candidates.ts`
   already declares): a lexical arm and, where the kind has vectors, a
   same-model cosine arm. Every arm is team-filtered and access-filtered in SQL
   by the kind's own scoped query, as the existing hybrid searches are.
4. **One fusion.** The shared reciprocal-rank fusion in
   `packages/retrieval/src/fusion.ts` across all arms and kinds, with one
   recency term and one use prior. The four parallel implementations retire.
5. **Diversity.** A per-kind cap so one dense kind cannot fill the page; group
   passages under their entity.
6. **Authorize at materialisation**, then return cards with one matched
   passage each and the exact version it came from.

Lexical configuration: the agent's message search uses an English text-search
configuration today. Intent must work in any language
([AGENTS.md](../../../AGENTS.md)), so the lexical arm moves to the `simple`
configuration with the vector arm always fused when available; that is a
measured change inside Phase 2, not an assumption.

Newly searchable by registering a generator: ticket comments, custom field
values, files by name and extracted text, calendar events, table rows (through
the Tables service, which owns the per-team database), CRM records (through
DeepCRM's own search), mail across the mailboxes the viewer may read.

Lexical search stays the first stage. It needs no model call to build, and in
one 2026 scaling study it overtook file-system agent exploration at about 10M
corpus tokens and led dense retrieval beyond that
([Wang et al. 2026](research/c-literature-graph-retrieval-memory.md)). That
is one benchmark family; Nessie's per-team corpora are smaller, so where the
crossover sits here is measured in Phase 2.

## Context packs

A context pack is the answer to "give me what I need to know about this, in N
tokens". It is deterministic and makes no model call.

### Request

```ts
contextPack(viewer, {
  refs?: EntityRef[],           // explicit seeds: the wake's subject, mentions in the message
  query?: string,               // optional text to find more seeds and rank evidence
  purpose: 'brief' | 'dossier' | 'changes',
  since?: Date, until?: Date,
  budgetTokens: number,
}, sink)
```

### Algorithm

1. **Seeds.** Explicit references first. If there is a query, add the top
   results of `searchEntities` (default 8). Authorize each seed.
2. **Direct read.** Resolve seed cards. For `brief`, stop here if the budget is
   small.
3. **Expand.** One typed hop over the link types the purpose allows.
   `dossier` and `changes` may take a second hop along links flagged
   `transitive` (ticket → customer conversation → customer; document → ticket
   → assignee). Caps: per-node fan-out from the link type, 200 candidate nodes
   in total, a visited set. **Each hop is authorized before the next begins**;
   a node the viewer cannot read is dropped and not traversed
   ([Thornton 2026](research/c-literature-graph-retrieval-memory.md)).
4. **Rank.** Baseline: score = link weight × recency decay × state factor,
   summed over the paths that reach a node, fused by reciprocal rank with the
   query's lexical and vector ranks when there is a query. Experiment:
   personalised PageRank over the authorized subgraph with the seeds as the
   personalisation vector and passages as nodes (HippoRAG 2). PageRank ships
   only if it beats the baseline in the harness.
5. **Cover.** Choose the smallest set of items that covers the seeds, each
   non-empty related group and, for `changes`, each change in the window
   (the OG-RAG cover objective over existing rows, not a second hypergraph).
6. **Pack into three tiers**, in deterministic order:
   - **Descriptors**: reference, kind, title, state, updated time and a
     one-line relation to the seed ("document filed to this ticket"). About
     25–40 tokens each.
   - **Evidence**: the top passages — a comment, a message, a document chunk, a
     typed field with its revision — each with its exact source reference,
     version and date.
   - **More**: per group, a count and a continuation handle. "No match in this
     slice" and "the source is exhausted" are reported differently.
7. **Authorize again at materialisation**: every emitted item passes its
   current predicate immediately before it is written to the result.
8. **Stamp the sink** for exactly the emitted items: basis scope, private
   lineage and version receipt. Candidates that were ranked but not emitted
   are not stamped.

### Budgets

| Use | Budget |
| --- | --- |
| Automatic pack at wake, model window ≤ 32k / ≤ 98k / larger | 400 / 800 / 1,500 tokens |
| Deliberate `related` or `find` tool call | caller's `budgetTokens`, at most 4,000 |
| A person's Related panel | not token-bound; paged by group |

The automatic tiers mirror the 240/480/900 memory tiers in
`worker/src/run/execute/memory-budget.ts`. Candidates, hydrated rows, emitted
items and tokens are bounded separately, which the current knowledge search
does not do (it hydrates version collections without a limit,
[B §7](research/b-retrieval-and-context.md)).

### Where a pack enters a run

`prepareRunExecution` (`worker/src/run/execute/run-setup.ts`) builds the prompt
through `buildModelPrompt` (`worker/src/run/execute/prompt.ts`).

| Wake | Seeds | Purpose |
| --- | --- | --- |
| Ticket work | the ticket | `dossier` |
| A customer's message on a Clients channel | the conversation, its contact | `brief`, confined to what the channel's page permits |
| Document trigger | the page and the two versions | `changes` |
| Internal event | the event's subject references | `brief` |
| Ordinary chat turn | structured mentions and links in the triggering message only | `brief` |
| Schedule with no subject | none | no pack |

The pack is placed **behind the conversation, in the volatile tail** with
memory and the clock, so it never touches the cacheable prefix
([B §6](research/b-retrieval-and-context.md)). An ordinary chat turn with no
structured reference gets no automatic pack: the model asks with a tool.

Runs that skip recall today — ticket work, delegated assignments, confined
customer runs, mail-trigger and Sentry-triage runs, the package designer and
personal-inference snapshots (`worker/src/run/execute/run-setup.ts`) — keep
their confinement. A pack is not recall: it carries no memory arm for these
runs. Ticket work is isolated to its ticket, so its pack is seeded by that
ticket alone and built under that isolation. A pack for a confined run is
built by that run's confined viewer and may name only what its event's tool
categories admit.

## The agent's three read tools

Always loaded, so a read-only task needs no catalog load and the declared tool
set does not change mid-run.

| Tool | Does | Replaces, for reads |
| --- | --- | --- |
| `find` | `searchEntities` with optional kind, container and time filters. Returns cards, one passage each, and references | `message_search`, `ticket_search`, `kb_search`, `email_search`, `clients_list(search)` as separate discoveries |
| `open` | A thing's fields and body by reference, paged by range; `describe: true` returns its properties, links and available actions | `ticket_read`, `kb_page_read`, `attachment_read`, `clients_read` and the id-juggling between them |
| `related` | `relatedEntities`, or `contextPack` when given a purpose and budget; `history: true` returns what changed in a window | `ticket_comment_list` + `ticket_attachment_list` + `kb_list(taskId)` and every missing backlink |

Per-kind read tools stay available through the catalog during migration and
retire once the harness shows the generic three are no worse on small models.
Results are typed: a compact text rendering for the model plus `refs`, so the
next call takes a reference instead of quoting a `link=` string
([E §5](research/e-actions-tools-events.md)).

This takes the opening declaration set from about eight tools to about eleven.
Eight compact declarations measured 1,774 tokens on one historical request,
and today's fixture ceiling for tool schemas is 2,139
([B §6](research/b-retrieval-and-context.md)), so three more cost very
roughly 650–800 tokens on every opening request — an extrapolation, to be
measured. The harness must show that the avoided
catalog loads and round trips repay that; if they do not on small windows, the
8,192-token local profile keeps `find` only.

### The three questions, before and after

Before is traced from code in [B §3](research/b-retrieval-and-context.md).
After is the design target, to be measured in Phase 3.

| Question | Today | With the read path |
| --- | --- | --- |
| State of the Acme deal and what we promised last week | 5 tool calls, 4 model requests; the date filter is on last activity, so promises are found by reading | `find("Acme", kinds: customer, deal)` then `related(customer, purpose: dossier, since: 7 days)`: the deal's typed fields with revision, and dated messages. 2 calls, 3 requests |
| Everything about ticket X | 4 calls for metadata, 6 with bodies; 2–3 requests | `related(ticket:X, purpose: dossier)`: assignee, comments, documents, files, conversations, agent work, with evidence passages. 1 call, 2 requests |
| What changed around document Y this month and who needs to know | 3 calls, 3 requests for a partial answer: the page, its comments and a channel search. `kb_page_diff` needs both version ids, which only a document-trigger wake supplies; no tool lists a page's versions or its audience | `related(document:Y, purpose: changes, since)`: versions and their authors, linked tickets and their assignees, people who commented or follow. 1–2 calls, 2–3 requests |

"Who needs to know" is returned as evidence — who is linked and how — and the
model judges. No rule decides relevance.

## Memory

Three changes, all inside the existing memory rules
([agent memories](../../standards/agent-memories.md),
[agent learning](../2026-11-03-agent-learning/overview.md)).

1. **A memory is about something.** Consolidation already records the source
   run, task, thread and speaker, a free-text `about` and a coarse `subject`
   (`agent`, `other` or `person`). Add typed references beside them —
   `aboutRefs: EntityRef[]` — stored as `memory.about` rows in `entity_links`
   with the memory's own audience as the edge's source. The model proposes the references from the structured
   references in the conversation it is consolidating; a reference that does
   not resolve under the memory's audience is dropped.
2. **Recall gains an "in play" arm.** Alongside the scoped ranking query, read
   memories that are about the run's seeds and their one-hop neighbours. This
   is a keyed read. In the recall benchmark's two buried-clue samples a keyed
   read put every fact in the prompt at the 900-token tier where ranked search
   put none, but only 5–7% of them at 240 tokens
   ([B §6](research/b-retrieval-and-context.md)), so on small windows this arm
   competes for the same budget and must be ranked, not appended. It obeys
   rule 3: only what the whole room may read, unless a person asks.
3. **Facts have a state and two times.** A plan is not a fact: an extracted
   statement starts `pending`, becomes `confirmed` by a later statement or a
   typed record, and is `invalidated`, not deleted, when contradicted. Recall
   prefers confirmed, shows pending as such, and never returns invalidated
   unless asked what was believed.

remember.ninja stores and ranks learned memories; Nessie decides who may see
what. The anchor references travel as part of the record's metadata and scope
keys, which needs a tranche on the service side.

## Disclosure

The read path is a chokepoint for entity content the way `FileService` is for
bytes: a tool that returns content to a run does so through `open`, `find`,
`related` or `contextPack`, and those stamp the sink.

| Requirement, from the standard | How the read path meets it |
| --- | --- |
| "A read that enters a run's context feeds the disclosure sink, in the same change" | The sink is a required argument; a reader without `scope` fails the rules test |
| Resolve scope with the shared `scopeForVisibility` | Each kind's `scope` is built from it |
| Record a channel scope only when the channel is not public | Inherited from the kind's `scope`, which wraps the existing mapping |
| Search fails closed: exclude anything carrying a basis rather than withhold | `searchEntities` uses each kind's existing scoped query |
| Automatic context never restricts a reply in its own room | Automatic packs are built with the room's audience, so nothing in them is narrower than the room |
| Exact version and hash for what was read | Evidence items carry the version receipt the kind already produces |
| Private lineage and unknown authors | Carried through from the source row; an edge read from private content inherits its source's lineage |

Two defects found on the way are fixed by construction: stamping happens after
selection, not on candidates, and a related-entity expansion can never be
mistaken for a person's deliberate share because the viewer for automatic
expansion is the room.

Every title, snippet, date and count is content. A count of unreadable things
is not returned: groups count only what the viewer may read.

## Prompt and cache discipline

| Rule | Reason |
| --- | --- |
| The registry's "map" (kinds, link names, the three reads) is a fixed block of at most about 400 tokens in the stable prefix, identical for every run of an agent | A stable prefix is what the provider caches; the key is the model, the active tool names and the first anchor ([B §6](research/b-retrieval-and-context.md)) |
| Team-defined types are not in the prefix; `open(describe)` returns them | They change without a deploy and would churn the cache |
| Packs, memory and the clock sit behind the conversation | An early prefix match survives |
| The always-loaded tool set is the same for every run of an agent | Each load or release voids the cached prefix ([E §4](research/e-actions-tools-events.md)) |
| Result ordering is deterministic within a run; repeated references are written once | Replays and continuations match byte for byte |
| No semantic or result cache is shared between people or teams | A cached ranking grants nothing and must not leak existence |
| Small models get shorter descriptors and one hop | Public small-model evidence is thin; measure per model class |

## What is measured

The harness, arms and ship gate are in [phases.md](phases.md#measurements).
In short: a graph or pack feature ships only if it beats both the current
hybrid search and agent-driven lexical search over raw history at an approved
token and latency point, on a frontier model and on a 4–8B model, with zero
unauthorized items.
