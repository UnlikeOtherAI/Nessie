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
| `resolveEntities(viewer, refs, operation)` | up to 100 references | For each reference the viewer may receive: the owner's admitted card, the destination this viewer may open, and its source proof. Unreadable and missing look the same | One owner call per kind present |
| `relatedEntities(viewer, ref, opts)` | one reference; optional link types, kinds, time window, cursor | Groups by link type, each a page of admitted cards with a continuation handle when a further admitted row exists | One admitted query per requested link type |
| `searchEntities(viewer, query, opts)` | text; optional kinds, container, time window | One ranked list of admitted cards with a matched passage each | At most one query embedding (a model call on a cold cache), one lexical and one vector query per searched kind |
| `contextPack(viewer, request)` | seed references and/or a query, a purpose, a token budget | A bounded bundle: seed cards, related descriptors, evidence passages, continuation handles | Composes the three above; no generative call |

**On behalf of a run, every one of these takes the run's sink as a required
argument** and stamps exactly what it returns: a `find` result enters the model
as surely as a pack does ([B3](reviews/astra-adversarial-review.md)). A
person's screen passes no sink.

The package also holds `describeKind` ([kernel](kernel.md#what-describekind-returns))
and, later, `entityHistory` ([actions-and-events.md](actions-and-events.md#activity)).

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

`resolveEntities` is the smallest piece.

1. Group references by kind.
2. For each kind call its owner's `cards(viewer, ids, operation)` once. The
   owner applies the team filter and its existing read for that operation and
   returns the admitted projection: fields, destination, source proof. There
   is no second load of a base row, so the owner's decision — which version,
   which fields, which doorway — is what the caller gets.
3. Return in input order; a reference that was not admitted is simply absent,
   and the same work is done for a missing id and an unreadable one.

Used by: every pill and peek in the admin, link previews in messages, tool
results that name things, alert rows, the MCP resource read
(`nessie://ticket/<id>`).

It replaces: the 181 hand-written path builders over time, `getAlertLink`'s
per-kind address table, and the model being told which extra ids a link needs.

## Related

`relatedEntities` answers "what is connected to this" for the groups the caller
asks for.

1. Admit the seed through its owner. If it is not admitted, answer as for a
   missing thing and do no further work.
2. Take the requested link types whose `from` or `to` is the seed's kind.
3. For each link type run **one admitted query**: the relationship's own rule,
   the far end's access rule and, for a stored edge, the source's rule at its
   version are all inside the query, before ordering, limiting or counting.
   This is how the existing message search works — eligibility sits in the
   candidate query ahead of either `LIMIT`
   (`api/src/services/message-search.ts`) — and it is the only shape in which
   hidden rows cannot change what a viewer sees
   ([B2](reviews/astra-adversarial-review.md)).
4. A relationship can have a rule of its own. The ticket–document service
   checks the task, the page, the board audience and the page's current folder
   (`packages/team-admin/src/task-document-links.ts`); two readable ends do not
   imply a readable link. Each link type is therefore bound to its owner's
   reader, in each direction, not to a bare join.
5. Fetch the page size plus one admitted row. "More" is shown only when that
   extra admitted row exists. **No exact counts**: a count of admitted rows
   costs a second query per group and is postponed until measured.
6. An authority that cannot admit inside its own query (a remote CRM call)
   returns a page that does not depend on hidden matches, or the group is
   omitted. A group is never synthesised as "unavailable" because something
   hidden exists.
7. Continuation handles are bound to the viewer and the original request.

It is one hop, a customer reached through a conversation and its contact is a
declared two-step link with both steps admitted, and it never traverses
through a node the viewer is not admitted to. A ticket has ten possible
groups; a caller asks for the ones its surface shows, and the cost of each is
one query ([S6](reviews/astra-adversarial-review.md)).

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

Today the browser composes up to nine result families from separate reads and
concatenates the lists; agents use weaker matching than people ([B §2](research/b-retrieval-and-context.md),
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
   `packages/retrieval/src/fusion.ts` joins two ranked lists of the same
   candidates by id; it does not calibrate scores across independent kinds.
   Ranking tickets against messages against documents needs a cross-kind step
   on top of it — rank-based interleaving with per-kind caps to start, tuned
   on the search fixtures — and that step is new work, not a reuse. The four
   parallel implementations converge on the one helper for their own two
   arms.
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
tokens". It makes no generative model call. Given a text query it may cost one
embedding call on a cold cache, which is inference that needs attribution and
funding admission like any other; given only references it costs none.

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
   results of `searchEntities` (default 8). Every seed is admitted by its
   owner; search already admits inside its candidate queries, and an exact id
   in a query gets the same admission as any other hit.
2. **Direct read.** Resolve seed cards. For `brief`, stop here if the budget is
   small.
3. **Expand.** One typed hop over the link types the purpose allows.
   `dossier` and `changes` may take a second hop along links flagged
   `transitive` (ticket → customer conversation → customer; document → ticket
   → assignee). **Each hop is an admitted query**: admission is inside the
   candidate query, so the per-node fan-out, the 200-node budget, path weights
   and cover groups are all computed over admitted rows only, and a node the
   viewer is not admitted to is never traversed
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
   lineage and version receipt, plus the receipt of any third source a
   descriptor's relation or rank was derived from. Candidates that were ranked
   but not emitted are not stamped; that is safe only because every candidate
   was admitted before it could influence the ranking.

### Budgets

| Use | Budget |
| --- | --- |
| Automatic pack, where a wake family has one, model window ≤ 32k / ≤ 98k / larger | none / 800 / 1,500 tokens |
| Deliberate `related` or `find` tool call | caller's `budgetTokens`, at most 4,000 |
| A person's Related panel | not token-bound; paged by group |

The automatic tiers mirror the 240/480/900 memory tiers in
`worker/src/run/execute/memory-budget.ts`. Candidates, hydrated rows, emitted
items and tokens are bounded separately, which the current knowledge search
does not do (it hydrates version collections without a limit,
[B §7](research/b-retrieval-and-context.md)).

The 8,192-token local profile gets no automatic pack and no added tools until
a benchmark on that lane, with a nearly full conversation and a continuation,
shows what fits: three tools, a 400-token map and a 400-token pack would be
about 18% of the window before any conversation
([S9](reviews/astra-adversarial-review.md)).

### Where a pack enters a run

**By default, nowhere.** The first draft gave every subject wake an automatic
pack built for "what the room may read". That is not enough
([B3](reviews/astra-adversarial-review.md)): run setup withholds conversation
and skips reads for particular runs, dispatch checks a tool call's arguments
against the exact mail arrival, website answer-space mode, internal event,
section, supervision and service assignment, and a preload never passes
through dispatch. Room reach also says nothing about sending outside the
organisation.

So a pack is, first, what `related` returns when an agent asks for it with a
purpose and a budget: a deliberate tool call that goes through dispatch like
any other read. An automatic pack is added one wake family at a time, each
with its owner, and only when:

1. the family's existing read operation admits every candidate — the same
   function a tool call would reach, with the same arguments check;
2. every emitted item carries its receipts, including the source of the
   relation and of the rank when those came from a third thing;
3. the outside-recipient gate, the approver checks, checkpoints and
   continuations see the same sink entries a tool read would have made;
4. the harness shows the pack beats the same run calling `related` itself.

Candidate families, in order: a document-trigger wake (it already carries both
version ids), then ticket work (isolated to its ticket, no memory arm).
Customer wakes, mail-trigger runs, website chat and the Site agent keep their
confinement and get no pack until their owners define one.

A pack, when present, sits behind the conversation in the volatile tail with
memory and the clock, so it never touches the cacheable prefix
([B §6](research/b-retrieval-and-context.md)).

## The agent's three read tools

They start as ordinary catalog tools. They become always-loaded — so a
read-only task needs no catalog load and the declared tool set does not change
mid-run — only for the window sizes where the harness shows the schema tokens
are repaid.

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
| State of the Acme deal and what we promised last week | 5 tool calls, 4 model requests; the date filter is on last activity, so promises are found by reading | `find("Acme", kinds: crm_record)` then `related(crm_record:…, purpose: dossier, since: 7 days)`: the deal's typed fields with revision, and dated messages. 2 calls, 3 requests |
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
   unless asked what was believed. These states map onto the memory service's
   existing promotion and rejection states and its forget cascade
   ([agent learning](../2026-11-03-agent-learning/overview.md)); they are not
   a second lifecycle, and a forgotten memory never reappears through an
   anchor.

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
| Automatic context never restricts a reply in its own room | There is no automatic pack by default. A wake family that gets one admits every item through its own existing read and stamps it exactly as a tool read would |
| Exact version and hash for what was read | Evidence items carry the version receipt the kind already produces |
| Private lineage and unknown authors | Carried through from the source row; an edge read from private content inherits its source's lineage |

Stamping after selection is sound only because nothing outside the viewer's
admitted input can influence the selection: admission happens inside every
candidate query, before ranking, limits and paging. The sink's distinctions
are preserved as they are today — assembled material, the live asker's chosen
reads, room-shared turns, organisation-wide material for the outside-recipient
gate, exact body releases, unknown private authors across checkpoints — and a
continuation never inherits an interactive person's right to release.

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
