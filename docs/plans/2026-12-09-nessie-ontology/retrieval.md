# Retrieval: how things are found, fetched and used

Part of [the ontology proposal](overview.md). [kernel.md](kernel.md) says what
a kind and a reference are; this file says how a person's screen, an agent run
and an outside MCP client get from a question or a reference to the right,
bounded, access-checked content. Which parts ship, and in which step, is in
[phases.md](phases.md).

## One read path, four functions

They live in `packages/retrieval`, beside the fusion helper, and call each
kind's owner. The HTTP route, the MCP tool and the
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

History reads are in [actions-and-events.md](actions-and-events.md#history-reads).
Which of these ships, and in which step, is in [phases.md](phases.md).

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

Used by: search results, the Related panel, pills, and tool results that name
things. It does not replace the navigation framework's path builders or an
alert's destination.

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

### What ships

| Placement | Group | Source |
| --- | --- | --- |
| Document | Tickets that link it | `TaskDocumentLink`, read through the ticket–document owner |
| Customer | Tickets from their linked conversations | `comms_conversation_tickets`, through the Clients owner |
| Ticket | Presented in | `entity_links`, projected from `metadata.taskListPresentation.taskIds` |

A ticket has more possible groups — files, epic, customer, agent work,
mentions — and none of them is in this plan. A fourth group is added only
after one that is neither local nor ticket-centred fits the same function
([phases](phases.md#3--related-sweep-m)).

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
7. **Say what was searched.** The response names the kinds it searched, the
   kinds it left out on a timeout and the kinds the viewer has no connection
   for, so "not found" can be told from "not searched" when the question is
   asked. Coverage is stated per kind, never per result, so it says nothing
   about a row the viewer may not read. NVIDIA's Auto Ontology does the same
   with `check_answerable` and `check_readiness`
   ([G](research/g-nvidia-auto-ontology.md#what-is-taken)).

Lexical configuration: the agent's message search uses an English text-search
configuration today. Intent must work in any language
([AGENTS.md](../../../AGENTS.md)), so the lexical arm moves to the `simple`
configuration with the vector arm always fused when available; that is a
measured change inside the search sweep, not an assumption.

Newly searchable by registering a generator: ticket comments, custom field
values, files by name and extracted text, calendar events, table rows (through
the Tables service, which owns the per-team database), CRM records (through
DeepCRM's own search), mail across the mailboxes the viewer may read.

Lexical search stays the first stage. It needs no model call to build, and in
one 2026 scaling study it overtook file-system agent exploration at about 10M
corpus tokens and led dense retrieval beyond that
([Wang et al. 2026](research/c-literature-graph-retrieval-memory.md)). That
is one benchmark family; Nessie's per-team corpora are smaller, so where the
crossover sits here is measured in the search sweep.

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
| Automatic pack | none; cut from this plan |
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

**Nowhere: automatic packs are cut from this plan.** What follows is the bar
one would have to clear to come back. The first draft gave every subject wake an automatic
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

## Agent reads: replace or do not add

People-search and agent-search drifted apart because both were allowed to
stay. Generic reads beside per-kind reads would repeat that, so a generic read
ships only in the change that deletes the named reads it replaces
([phases](phases.md#4--agent-reads-replace-or-do-not-add-l)).

| Candidate | Would replace | Decided by |
| --- | --- | --- |
| `related(ticket)` returning comments, files and linked documents with evidence | `ticket_comment_list` + `ticket_attachment_list` + `kb_list(taskId)` | A measured run from a cold catalog on a frontier and a 4–8B model |
| `open(ref)` with paged body | `ticket_read`, `kb_page_read` | The same |
| `find` | Nothing new: `message_search` and `ticket_search` already call the shared search after the search sweep | — |

Whatever the outcome, an agent gains a version list for a page; the route
exists and no tool exposes it.

### The three questions, before and after

Before is traced from code in [B §3](research/b-retrieval-and-context.md),
not measured. After is a design target for step 4's measurement, starting
before tool discovery and counting catalog loads and repair calls.

| Question | Today | If step 4 passes |
| --- | --- | --- |
| State of the Acme deal and what we promised last week | 5 tool calls, 4 model requests | Search finds the record and conversations in one call; the promise still has to be read in the correspondence. Fewer calls, not one |
| Everything about ticket X | 4 calls for metadata, 6 with bodies; 2–3 requests | 1 call for metadata, comments, files and linked documents; a body is a second call |
| What changed around document Y this month and who needs to know | 3 calls, 3 requests for a partial answer | A version list makes the changes answerable. "Who needs to know" stays the model's judgment on who is linked; no step supplies a historical audience |

## Memory

Not in this plan. A memory already records its source run, task, thread and
speaker, a free-text `about` and a coarse `subject`. Typed anchors would need
the memory service to store and return them, and ordinary prose yields no
structured reference to anchor to. The keyed read that the recall benchmark
favoured ([B §6](research/b-retrieval-and-context.md)) exists today for
standing facts about the speaker; extending it to things waits on
remember.ninja.

## Disclosure

The read path is a chokepoint for entity content the way `FileService` is for
bytes: a tool that returns content to a run does so through `open`, `find`,
`related` or `contextPack`, and those stamp the sink.

| Requirement, from the standard | How the read path meets it |
| --- | --- |
| "A read that enters a run's context feeds the disclosure sink, in the same change" | The sink is a required argument of every run-facing read; each item carries its scope from its owner |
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
| Nothing is added to the stable prefix: no kind map, and no always-loaded tool unless it replaces one | A stable prefix is what the provider caches; the key is the model, the active tool names and the first anchor ([B §6](research/b-retrieval-and-context.md)) |
| Packs, memory and the clock sit behind the conversation | An early prefix match survives |
| The always-loaded tool set does not grow | Each load or release voids the cached prefix ([E §4](research/e-actions-tools-events.md)) |
| Result ordering is deterministic within a run; repeated references are written once | Replays and continuations match byte for byte |
| No semantic or result cache is shared between people or teams | A cached ranking grants nothing and must not leak existence |
| Small models get shorter descriptors and one hop | Public small-model evidence is thin; measure per model class |

## What is measured

Each step's check is in [phases.md](phases.md), and the three kinds of check
are in the [overview](overview.md#how-each-step-is-checked). For retrieval the
rule is: a generic read or a related group ships only if a recorded run shows
it beats today's tools from a cold catalog on a frontier model and on a 4–8B
model, with hidden-row fixtures unchanged. A win bought with a larger prompt
does not count.
