# Memory gating and self-improving agents

Date: 2026-10-02. Status: the owner has decided the budget, access rules and
promotion policy. The retrieval design below is a recommendation for implementing
them, not a claim that it has shipped. Current code and unmeasured assumptions
are identified separately. This replaces the approach in draft PR 1052, whose
learning work is wanted and whose machinery is not.

## The outcome

An agent gets better at its work: what it figured out once, it does not
rediscover on the next request. Every kind of memory is stored, retrieved,
embedded and brought back when it helps. None of that may carry one
audience's private information to another — a large customer that sees top
management's finance notes surface in a developer room stops using the
product.

The memory service is the parallel project
[remember.ninja](https://github.com/UnlikeOtherAI/remember.ninja). Nessie
decides who may see what; remember.ninja stores, embeds and ranks.

## Decided

Three choices the retrieval study left open are settled (2026-10-02):

1. **How a person wants to be treated follows them everywhere they speak.**
   Four card slots — form of address, language, tone, answer format — are
   loaded for the person asking in any room, shared rooms included, because
   they are that person's own to use and telling an agent once must be
   enough. Nothing else on or about the person follows them: every other card
   entry passes the room's source gate. A fixed list, no judgement at read
   time, no second card.
2. **One shared query embedding for a new question** when no compatible
   vector exists, started alongside run setup and reused by every retrieval
   consumer. One embedding call, no generative call; lexical-only is the
   fallback when it fails, not the default.
3. **Raw conversation history is searched on request, not automatically.**
   Automatic recall is the keyed card read plus one indexed query.

## The budget

Memory that is expensive to run or awkward to permit will not be used, and a
gate chased through every scenario is how PR 1052 spent three days. Every step
below is held to this, and a step that cannot meet it stops and says so before
anything is built:

- **One gate, in one place.** "Can this person open the source?" — the check
  that already decides whether they can open the project, channel or
  conversation — asked at the one point where recalled content enters a run.
  No second permission model, no memory-specific grants, no per-scenario
  rules.
- **Nothing new to grant.** Memory follows the access a person already has.
  Nobody is asked to approve a memory, a recall or a share. The only moments a
  person is asked anything are the ones they started: promoting a private
  agent, and signing in on a team browser.
- **No generative model call to read.** Reading is a keyed read and one
  indexed query, plus at most one embedding call per new question.
- **One model call to write, per run, not per message.** The consolidation job
  that already runs after a run proposes memories. A shared agent adds one
  classification; "needs obscuring" adds one more, only when it applies.
- **No tracking of what happens after a legitimate share.** Once information
  is in a room by right, it is that room's. Nothing follows it around.

What is deliberately not defended, so it is not chased: a person with access
choosing to share; anyone in a room repeating what the room already knows; a
person's own preference being wrong.

**Owner refinement: soft targets, not another collection of hard ceilings.**
The sizes and timings below are starting points for an ordinary turn, not limits
on memory storage, how much an agent may investigate, or whether it can finish.
An agent may read further using its normal loop and existing run controls.
Only the real model context and existing platform/provider constraints limit
what fits in an invocation. No separate memory token allowance, lifetime top-k,
or inference-effort quota is introduced.

Stored embeddings are required for useful semantic recall. Embedding is model
inference too, although it is different from a generative selection call. The
[query embedding decision](#the-query-embedding-decision) below makes the cold
query cost explicit rather than hiding it behind “one indexed query.”

## The rules

1. **A memory records where it was learned, by reference.** The project,
   channel, private conversation or document — never a copied list of who may
   see it. Removing a person from the source removes its memories from them.
2. **The gate is the person asking, enforced in the API.** What an agent can
   retrieve in a run is what the person who asked can open. A model is never
   trusted to hold something back: what it must not reveal is never handed to
   it and is out of reach of its tools.
3. **Automatic recall is limited to what the whole room may see.** What an
   agent brings to mind unprompted is common to the room. Anything beyond that
   is fetched only on request, as the person who asked, in that person's own
   turn — so another member's earlier message cannot steer a privileged run
   into pulling content nobody asked for.
4. **A person with access may share in front of people without it.** The CEO
   asks the documentation agent, in the developers' room, what has been spent;
   the agent retrieves it as the CEO and answers there. That answer is new
   information belonging to the room — a boss telling staff — with no link back
   to the finance project. It may be word for word what the source says; the
   copy is correct, because the person who caused it had the right. This needs
   no bookkeeping of what was "meant" to be shared: by rule 3 the only content
   in the run beyond what the room may see is what that person's own request
   fetched.
5. **Unknown means private.** A memory whose source is gone or unclear belongs
   only to the person it was learned with.
6. **Public is common knowledge in its team.** Anything in a public channel is
   open to every person and agent of that team. The team boundary
   ([team model](../standards/team-model.md#the-team-is-the-data-boundary))
   sits outside every rule here; only an organisation-wide team reaches
   further.

A run with nobody behind it — a schedule, a trigger, ticket work, one agent
asking another — has no live person asking. It acts on a saved authoriser
limited to its destination, never on its creator's whole personal reach.

## Kinds of memory, and who each is for

Memories are not one thing, and a classifier (Jev) sorts each candidate when it
is proposed — by kind, and by whether it contains anything private to its
source:

| Kind | Example | Who it is for |
| --- | --- | --- |
| Preference | "Prefers short replies" | The person |
| Knowledge, experience | "Q3 spend was 1.2M" | Its source's audience (rules 1–5) |
| Procedure, template, example | "To publish a doc: draft, link the ticket, then request review" | The whole team, **when it names nothing private** |

A procedure is how to do a thing: the steps, the order, what to check first. An
agent that could not see something, worked it out, and now knows how, has
learned something every agent in the team can reuse — it does not have to stay
private to the room it was learned in.

The classifier runs only for a shared (team) agent. A private agent's memories
all stay with its owner, so there is nothing to decide and no call is made.

For a shared agent it answers one of three things about a candidate:

- **Stays with its source** — the default, and the answer to any doubt.
- **Shareable as it is** — a procedure that names nothing private.
- **Needs obscuring** — useful to the team, but specific. One quick model call
  generalises it: the steps stay, the numbers, names and anything that could
  be misused go. The generalised text is what is shared, never the original.

Widening is the one place a model's judgement moves content to a larger
audience, so it fails closed:

- A plain, non-model check refuses a shareable or generalised memory that
  still contains any name, number, address or identifier taken from the
  private source — the people, project, customer and amounts the run actually
  touched. Refused means it stays with its source.
- Team-wide is the ceiling. Nothing is widened across teams.
- A widened memory is visible in the Memories view as shared with the team,
  and a person can forget it.

## Preferences belong in the agent's own documents

A durable preference about how an agent should work — its tone, its format,
the order it does things in — is what makes that agent good at its job. It
should not sit as a loose memory waiting to be recalled; it belongs in the
two documents every run already starts from
([agent documents](../standards/agent-documents.md)): working style in
`personality.md`, standing instructions in `AGENTS.md`.

- Capture proposes the edit; it lands as a new version of the document
  through the same authority that governs the agent page's Save
  (`assertAgentFieldAuthority`). A private agent's owner is that authority, so
  their own stated preference is applied. On a team agent, one member's
  preference about how the agent treats *them* stays a personal preference
  memory and never rewrites the shared document.
- The documents have a size budget. A preference is merged into what is
  there — replacing the line it supersedes — never appended without end.
- Every edit is a version, so it is visible and reversible.
- A preference that is about the person rather than the agent ("call me
  Sam") stays a personal memory.

## Retrieval that does not slow the conversation

**Recommendation:** organise memories when they are written; fetch a small
amount by key and relevance before the first model invocation; let that model
request more evidence during its ordinary work. Jev is not a compulsory step
before a reply. The same policy applies to the first message and later turns.

**Three shelves, by how each is read:**

| Shelf | What is on it | How it is read | When |
| --- | --- | --- | --- |
| **Card** | Explicit, broadly applicable personal preferences: “call me Sam”, preferred answer format. A team-local personal card plus any preference specific to this agent | One keyed batch for both cards, with source references; no semantic search | Before the first answer; reuse current bytes on later runs after the same source gate |
| **Relevant** | Knowledge, experiences, reasons and useful procedures related to the request | One indexed retrieval operation combining exact/full-text and stored-vector matches when a compatible query vector exists | Alongside ordinary run setup on each human turn |
| **On request** | More detail, older episodes, full procedures and other documents | `memory_search`, with continuation/direct-reference reads; existing `kb_*` and history tools for their sources | When the acting model needs evidence to answer or act |

These are access patterns, not three copies of the data. A card item can also
be found in a deliberate search; it is deduplicated if already in context.
Core instructions and the live conversation are separate from these shelves.

### Memory types and where they belong

The distinction in Remember's research between working, episodic, semantic and
procedural memory is useful. It does not decide privacy, ownership or when to
load an item. Those are separate fields, resolved by the existing source gate.

| Type | Example | Canonical home and default loading |
| --- | --- | --- |
| Working memory | The present request, recent turns, active task and checkpoint | Nessie Message/Run/task records; current context. Do not turn every transient step into permanent memory |
| Personal semantic preference | “Call me Sam”; “Use metric units with me” | Remember personal record, compiled into Card when generally applicable; conditional preferences remain Relevant |
| Agent identity and standing instructions | “You maintain our support documentation”; approved working style | Nessie Knowledge core mappings to `AGENTS.md` and `personality.md`; complete published versions at run admission |
| Semantic knowledge and constraints | A product fact, an agreed requirement, a project's time constraint | Remember source-backed record; Relevant or exact lookup. A volatile fact retains its date and source |
| Episodic experience | Last deployment failed because a required secret was absent | Original Nessie conversation/run remains the evidence; a concise Remember lesson is Relevant; full episode is On request |
| Procedural memory | Steps, prerequisites, checks and recovery for publishing a document | Remember procedure; retrieve an applicability summary first, then complete applicable instructions. Agent-owned authored documents remain in Knowledge |
| Decision and rationale | Why a field exists; which alternative was rejected | Record the decision and reason together, with artifact reference and supersession. Exact artifact lookup plus semantic retrieval |
| Prospective work | “Remind me next Friday”; an unfinished checklist | Existing schedules, To-dos and task state. A memory may point there; it never substitutes for scheduling or records an unperformed action as done |

A retrieval card is a derived view, not another psychological memory type.
An entity such as a customer or component is what a memory is about, not a
reason to create another store. A remembered name is also not an account profile:
“call me Sam” is a conversational preference, never a duplicated UOA display
name, email or identity record.

The single post-run extraction should return the reusable statement, type,
subject/artifact, applicability, source references and any correction to an
existing logical key. Meaning is model-judged in every language. Deterministic
code validates references and applies the resulting structure; it does not
classify sentences with keyword lists. A private agent still needs this
extraction, but no separate Jev sharing classification.

### What to embed and what to find exactly

Length alone is the wrong rule. A five-word paraphrasable lesson needs a vector;
a long error identifier needs exact search. Use both indexes where both help.

| Content | Key and full-text policy | Embedding policy |
| --- | --- | --- |
| Bootstrap preference such as form of address | Stable subject/predicate key; current value replaces the prior one. Full-text supports inspection | No embedding dependency for loading Card; embedding its searchable statement is optional background work |
| IDs, file paths, URLs, ticket references, exact values | Indexed fields and lexical matches; retrieve associated explanation too | Embed the explanation when useful, not an opaque identifier alone |
| Facts, experiences, rationale, conditional preferences | Full-text on the complete concise statement and artifact fields | Persist a vector for each changed statement; paraphrases must find it |
| Procedures, templates and examples | Title, applicability and steps searchable; retain canonical full content | Embed an applicability summary and meaningful sections for long procedures; a retrieved fragment never replaces required steps |
| Long documents and conversation episodes | Canonical source retained in Knowledge/history; references and version-bound passages indexed | Chunk by headings or conversational boundaries, starting around 300–600 tokens per passage, adjusting for coherence; never one vector for an entire large file |
| `AGENTS.md` and `personality.md` | Typed core mapping and exact published version | No vector needed for mandatory admission; any search index is only a way to find the document |

The passage size is a tuning target, not a document limit. Store embeddings for
new or changed passages in batches, keyed by source version/content hash and
embedding profile. Reuse unchanged projections; do not re-embed all candidates
on a query. Profile means model, dimensions and query/passage task settings,
not dimensions alone. Do not compare incompatible vectors or silently copy a
message's passage vector into a query slot for an asymmetric embedding model.

Exact matches should find known keys first. Full-text and vector candidates
then combine by reciprocal-rank fusion, already familiar in Nessie's
`packages/retrieval`. Apply calibrated relevance floors in each modality, not
one magic cosine threshold to all types or an RRF score treated as a probability.
Use a modest first page and source diversity; expand when needed. A correction,
invalidation or current exact key wins over popularity and age. Return no
automatic context when there is no credible match.

### The query embedding decision

**Current:** Nessie can already cache query vectors for global search and queues
message embeddings on send. Automatic thought and history recall nevertheless
have separate embedding calls. Remember's learned-memory ranker additionally
embeds every candidate descriptor on every query.

**Recommendation within the strict read budget:** start the lexical arm at once
and reuse a compatible current-message/query vector if one is already available.
That gives hybrid search without another inference; otherwise the automatic
first fetch is lexical and reports that fact. Do not delay posting a message
while its projection is built. Stored semantic indexes are still essential for
queries with a vector and for later recall.

**Decided (see "Decided" above):** allow one shared query
embedding for a new question, started alongside run setup and reused by every
retrieval consumer. This adds one embedding call on a miss, zero generative
calls, and no candidate embedding calls. It gives paraphrase recall on a cold
first turn instead of depending on indexing timing. It breaks a literal “zero
model calls to read,” so it is not silently included in the default budget.
Moving that call to message ingress does not make its cost disappear. Reuse the
same vector for message indexing only when the embedding profile supports both
uses; otherwise account for the passage embedding separately.

Batching new memories at write time and sharing one question vector are the
useful balance. A second query-rewriting model, embedding the whole transcript
each turn, and regenerating candidate vectors buy too little for the common
path. Explicit context expansion can use a newly formulated question from the
acting model; its additional lookup and any new vector are visible tool work.

### Card ownership and updates

**Recommendation:** compile Card in Remember from its canonical preference
records. Nessie renders those records through the existing Memories/Documents
surface. Do not create a separately editable `USER.md` or personal
`personality.md` beside the agent's shared core. That would create two writers,
two correction paths and two places to forget the same fact.

Key the base card by stable organization/team/subject references and the
agent-specific card by those references plus agent id. Batch the two keys in
one read. An applicable agent-specific preference overrides that person's
general default; the current explicit request can specialize either. Source
authority still applies. These are product preferences, not copied UOA profiles
or team membership rows.

Compilation need not cost another model call. The existing extraction produces
typed, concise preferences; a deterministic projection orders active values
and replaces superseded keys. Aim for a few hundred tokens, keep form of address
and explicitly standing preferences, and let conditional details stay searchable.
If essential content needs more room, allow it; do not silently evict “Sam” to
meet a number. Rephrase/generalize only within the permitted write-time calls.

**A hole in the earlier shelf wording:** “load the asker's card” cannot mean
load all their private information into a shared room. Rule 3 applies to Card
as it does to Relevant. The owner's private conversation can use their personal
card. In a shared room the four how-to-treat-me slots (form of address,
language, tone, answer format) are loaded for the person asking — decided
above — and every other entry is loaded only if the room's audience can
already read it. Filter the structured entries before rendering; do not
compile a mixed-private prose card and then try to redact it. This uses the
same gate, not a new permission. An agent must not load another participant's
card on Sam's turn.

“Once at conversation start” means reuse bytes, not freeze truth. A keyed read
can return unchanged revision metadata on later turns; refresh after a
correction, forget, changed requester/team, or changed source access. The
existing source gate runs for the current request even when text is cached.
There is no model call to refresh a card. Private card/retrieval bytes are never
reused for another person or team; independently authorized shared core can
still benefit from the provider's stable-prefix cache.

For “call me Sam,” the current turn takes effect immediately. The post-run
consolidation saves the preference and updates its card projection; a fresh
conversation reads it by key before answering. While a write is queued, do not
claim durable remembrance. An explicit `memory_save` may commit a structured
preference directly, using the acting model's already-produced tool arguments;
it need not run a second extractor. Its receipt makes a new conversation
independent of embedding/indexing delay. Supersession and the keyed/lexical
projection update atomically; semantic indexing follows asynchronously.

### One admission path and the load order

The existing Nessie source-access decision remains the authority for automatic
and requested recall. At the recall entry point, derive team and readable source
filters from that decision, with automatic recall constrained to the room.
Remember receives server-derived filters through its existing trusted service
connection; model arguments cannot widen them. Filter inside retrieval before
ranking/returning snippets. Reuse the same decision when admitting the returned
references. This is one gate used by one coordinator, not another ACL table,
copied member list, permission prompt or signed per-source callback protocol.

Treat this as a trusted backend service boundary, not a browser-callable API
accepting an arbitrary person's id or a model-supplied list of allowed sources.
Reuse deployment/service authentication and the selected team. Replacing the
old delegation protocol must not accidentally remove service authentication.

Batch source checks using the existing access functions; do not make one HTTP
round trip per memory. A successful legitimate share starts at its room's
message thereafter. This proposal adds no graph following that share, no
post-share inspection, and no permission to inherit the asker's private estate
on a later person's or scheduled turn. An unknown source with a known original
person is private to that person; unknown ownership grants nobody access.

**Execution order for a new conversation:**

1. Resolve the live requester, selected team, destination and existing tool
   authority. Pin and authorize the two published core files through current
   admission. Load the current conversation/task through its existing reader.
2. In parallel with remaining setup, make the keyed Card batch and the one
   Relevant query for the first message. Resolve/reuse the question vector as
   above. Empty memory is a normal outcome; unavailable memory is a distinct one.
3. Assemble one memory contribution at `run-setup.ts`; deduplicate by canonical
   record/version and omit text already supplied by the current conversation.
   Complete facts keep their exceptions and source/date; procedures initially
   advertise applicability and an exact reference for a complete read.
4. Start the acting model with admitted context. If it needs earlier evidence,
   it uses `memory_search`, `kb_page_read`, `message_history` or `history_lookup`.
   Read full procedure steps and checks before applying them. There is no
   mandatory second “verify memory” model call.
5. At run end, the existing consolidation job considers new evidence once,
   updates records/cards and queues changed embeddings. It does not block the
   reply or create a separate review job for every message.

**Later messages:** repeat the same coordinator with the new requester/request,
reuse current core/card bytes where appropriate, search for the new topic, and
refresh changed references. Tool-loop iterations keep their admitted context;
they do not automatically rerun the initial search. A pending or expanded read
enters at the next ordinary model/tool boundary, never into an already-running
provider invocation. A resumed run follows existing source reauthorization and
core-version pinning. Built-in agents keep their code-owned core projection.

**Prompt order and initial sizes:** retrieval happens before the model starts,
but volatile personal/recalled text stays after the conversation so it does not
break the stable prefix. This preserves the current
[context caching contract](../standards/tech-and-run-budgets.md).

| Order | Content | Initial size guidance and behavior |
| --- | --- | --- |
| 1 | Platform policy, agent `AGENTS.md`, `personality.md`, stable tool guidance | Complete core. Current implementation has a 2,000-token core cap; recommend an authoring warning and actual-context fit check instead of another independent memory ceiling |
| 2 | Authorized recent conversation | Current stepped 20–39-message window; its actual size is charged to the real model context. Older history remains reachable |
| 3 | This requester's admitted Card | Roughly 150–350 tokens combined as a design target; grow for necessary standing preferences |
| 4 | Relevant evidence and procedure references | Start around 500–1,500 tokens for an ordinary exchange, often zero; complex work may use several thousand and request more |
| 5 | Existing checkpoint/task context, clock and delivery instructions | Only what the run actually has; do not duplicate remembered tasks into another memory summary |
| 6 | Current user request | Complete, with its attachments/references; a current correction takes precedence over older defaults |

These sizes are **unmeasured initial targets**, not values to enforce as stop
conditions. Actual token accounting includes tools, images, history and room
for the answer. Existing context management handles pressure across the whole
run; additional memory is fetched progressively rather than exhausting an
independent allowance. Mandatory instructions are never silently cut in half.

### Thinking effort and asking for more

Use the agent's configured `Agent.effort` and existing
[provider mapping](../standards/inference-reasoning.md). Do not add a model call
to choose a memory effort level. Lower effort can favor the first useful result;
higher effort can encourage checking original evidence, conflicting decisions
and applicability before consequential work. Either can fetch more when needed.
Effort never changes who can read a source or makes a stale fact authoritative.

Suggested shared prompt guidance:

> Use the admitted personal preferences and current request. Treat retrieved
> memories as evidence with dates and sources. Start with what is available;
> if the answer or action depends on earlier work, missing details, or a possible
> conflict, search and read enough to resolve it. Use your configured effort to
> guide thoroughness. Prefer a few useful sources, and continue when they are
> insufficient. Check live systems for facts that must be current. Distinguish
> an unavailable lookup from finding no evidence. Never claim a memory was
> saved without its successful write result.

This costs no separate inference. Provider effort is not a portable millisecond
or token guarantee, and a prompt is not a database optimizer. Measure retrieval
latency separately from model time to first token and time to a useful answer.

### Jev on reads versus a relevance floor

**Recommendation:** no per-message Jev memory gate. A classifier can save a
search on small talk, but it cannot know which useful fact exists without
searching. “What about tomorrow?” can depend on yesterday's decision; false
negatives are especially costly when the acting model never learns a memory
was withheld. Card and mandatory core must never depend on this judgment.

The indexed query already produces a relevance signal, and a low-confidence
result need not enter the prompt. Jev belongs in the allowed shared-agent
write-time classification. Its existing extraction/consolidation gates are
current behavior, not evidence that an extra read gate improves latency.

**Unmeasured alternative, outside the read budget:** let `G` be Jev latency,
`R` retrieval latency and `p` the proportion skipped. Serial gating costs
`G + (1-p)R` instead of `R`; it helps average latency only when `G < pR`,
before accounting for overlap with setup or false negatives. The analogous
cost condition is `cost(G) < p * cost(R)`. Running both in parallel cannot save
the retrieval already dispatched. Adding a question to an existing engagement
call could avoid a second round trip, but still changes accuracy and cost and
needs evaluation. No keyword-based substitute is proposed.

The current Nessie standard quotes roughly $0.00003 for a Jev call and code
allows a four-second decision timeout. Neither is a measured price/latency for
this proposed gate; there is no local comparison against indexed Remember
search. Compare ordinary search, standalone Jev gating and piggybacked gating
on the same multilingual question set before recommending an exception.

### Consolidation, reflection, decay and corrections

Fit learning into **one post-run extraction**, with one additional batched
classification for a shared agent and one batched generalization only when
needed. The extraction returns no change, new memory, or a correction together
with its metadata; do not call a second metadata or rationale extractor for
each candidate. Private agents add no sharing classifier.

Use the same terminal-run job for useful failure/correction evidence too;
successful completion is not the only way to learn. Failed actions remain
failed in the source record. This does not schedule another learning job for
each tool failure or every intermediate message.

Similarity finds possible duplicates; it cannot decide that two statements mean
the same thing or that a later sentence reverses a decision. Present relevant
existing records to that same extraction, then validate and commit by logical
key/version. Newer explicit corrections replace the active value. Unresolved
conflicts retain their uncertainty; “newest” is not proof that an unrelated
source is right. Keep dates, conditions and the reason behind a decision.

Reflection means distilling a reusable lesson from an episode. Let the same
post-run call propose one when new evidence warrants it; do not add a periodic
generative curator or a verifier for every lesson. Deterministic maintenance
can coalesce indexing and update ranking statistics. A learned procedure is
guidance, not proof of tested reliability or a grant to perform its actions.

Decay affects ranking of episodic/relevance material, not whether “Sam” is still
Sam. Standing preferences remain until corrected or forgotten. Volatile facts
carry an observed date and are checked against their live owner when the task
needs current truth. Do not delete older lessons merely because they have not
been retrieved recently, especially rare but important failure lessons.

Record injected references and explicit corrections/outcomes using existing
run/use records, then aggregate with a bounded influence on ranking. Retrieval
frequency is exposure, not evidence of usefulness; uncited is not necessarily
irrelevant and an agent's success claim is not independent proof. Start with
simple ranking, no learned reranker or new feedback-classification calls.

Forget/supersede excludes a record from active search and Card immediately;
queued embeddings must not restore it. That updates the memory and its search
projections, not legitimate copies people already shared into another room.
No post-share information tracking is introduced.

### Costs and latency to verify

Counts below are **proposed steady-state work**, not current measurements.
“One query” means one retrieval request/SQL search plan; exact database statement
counts, including the reused source-access functions, must be instrumented.
It is not a promise that authorization or core loading performs zero queries.

| Operation | Model calls | Reads and writes | Added latency |
| --- | --- | --- | --- |
| Automatic context | 0 generative, 0 Jev; 0 new embeddings under the strict budget | One keyed batch for the two cards, one indexed query, existing batched source-access checks; core/history reads already exist | Overlap with setup; measure card, search, access check and assembly separately |
| Cold semantic query option | At most one shared query embedding for that query on a cache miss | Same retrieval; reusable vector projection/cache | Provider round trip minus setup overlap; unmeasured |
| Post-run learning | One extraction; shared agent adds one classification; obscuring adds one generalization only if needed | Existing-record candidate lookup, batched record/projection writes and indexing enqueue | No synchronous reply delay; measure save-to-keyed-read and save-to-semantic-read lag |
| Changed semantic content | Batched embeddings for changed statements/passages; zero generation | Persist model/hash-bound vectors; unchanged content reused | Background provider cost; number of batches depends on changed content and provider limits |
| Card compilation or ranking rollup | 0 additional model calls | Projection update with the memory write; reuse existing maintenance for aggregates | Off reply path |
| Explicit deeper recall | No separate selector; normal acting-model tool round; a new query vector only under the chosen embedding policy | One indexed query per requested page/search, or one direct full-record read; existing source gate | Visible work that the task needs; no arbitrary lifetime query/token ceiling |

As initial **performance goals**, aim for a warm keyed Card read within about
50 ms at p95 and indexed retrieval plus its batched source check within roughly
150–300 ms at p95 in the intended deployment. These are not benchmarks, SLAs or
hard cancellation timers. Report cold caches, service RTT, embedding time and
concurrency separately. Additional startup wait is approximately
`max(0, memory-ready-time - other-setup-ready-time)` when work overlaps.

If optional recall is slow, the run may start with available context and an
honest pending/unavailable status. When the task depends on the missing history,
the normal loop waits/reads further instead of confidently answering without it.
Reuse an in-flight query when possible; do not launch repeated copies. Late
results are admitted only at an ordinary model boundary for the same live turn.

## Promoting a private agent to the team

A private agent has learned from its owner's private conversations and may
hold the owner's credentials. Making it a team agent is therefore a decision
about each of those, taken once, in one confirmation — one checklist with
three presets, not three mechanisms:

| Preset | Moves to the team | Stays private to the owner |
| --- | --- | --- |
| **Move the agent only** (default) | Its name, role, model and tools, and its `AGENTS.md` and `personality.md` — so the working preferences written there come with it | Every other memory, its other documents, its private history, every credential |
| **Move the agent and what it knows** | The above, plus its memories and documents as they are | Every credential |
| **Choose what moves** | Each group the owner ticks | Everything left unticked |

- The groups are memories, documents, private conversation history, connected
  accounts and credentials, browser logins, and schedules and triggers. Under
  "Choose what moves" each group lists what in it could be a problem — a
  memory the classifier would not have shared, a credential that would become
  usable by every agent in the team — and is ticked on its own. Nothing is
  ticked for the owner.
- **Working preferences move in every preset**, because they are what makes
  the agent work well. Before the move, preferences still held as loose
  memories are merged into `personality.md`, and the owner is shown the two
  documents as the team will get them. A line that names something private
  is listed for them to keep, reword or drop — the same check that guards a
  shared memory.
- **Credentials never move by default.** A private credential or browser login
  becomes the team's only by its own tick, with the same "shared with the
  whole team" confirmation a team sign-in shows. Unticked, the agent arrives
  without it and the team connects its own.
- What stays private is not deleted. A memory keeps its source — the owner's
  private conversation — so by rules 1–3 it is reachable only by its owner,
  asking for it, and never recalled in a team room.
- Moving a memory as it is is the owner sharing it (rule 4): theirs to do, and
  recorded as done by them.
- Demoting a team agent to private moves nothing the other way: what the team
  learned with it stays the team's.

## What main already has

**Current, inspected at Nessie `02d2300cd`, not a production benchmark:**

| Area | Verified behavior | Change required by this proposal |
| --- | --- | --- |
| Core documents | `packages/knowledge` pins the two published core versions; other files use `kb_list`, `kb_search`, `kb_page_read` | Reuse this admission and document home; replace the independent core size refusal with an actual-context fit policy as part of implementation |
| Thoughts | Stored embeddings and SQL hybrid retrieval in `packages/memory` and `packages/retrieval` | Keep the single consumer seam; migrate canonical learned records to Remember without two permanent memory authorities |
| Automatic context | `execute/memory.ts` returns at most five thoughts and `buildMemoryContext` cuts each to 220 characters; `run-setup.ts` then recalls history within a combined 4,000-token budget | Complete concise evidence, soft initial sizes, and one initial Relevant query |
| Query vectors | Thought recall and `execute/history-recall.ts` obtain vectors separately; global search already has a reusable query-vector cache | Share query work where compatible; do not call every content provider serially |
| Capture | `api/src/services/message-delivery.ts` starts per-message `captureUserMessageMemory`; `capture.ts` can embed, Jev-gate, extract metadata and extract reasoning | Remove redundant per-message memory extraction when adopting the per-run writer; retain canonical conversations and their search projections |
| Consolidation | `worker/src/run/memory-consolidation.ts` wraps extraction with a Jev gate; `packages/memory/src/consolidate.ts` sends each candidate through capture again | One complete extraction output per run, without another gate/extraction per candidate; shared classification only as budgeted |
| Access | `recallLineageGate`, requester-scoped readers and disclosure checks already exist | Reuse the access decision at the recall entry point; implement the owner's changed sharing rules there |
| Prompt order | `execute/prompt.ts` places stable core, conversation, then volatile recalled context; conversation moves in 20-message steps | Preserve this order for Card as well as Relevant |

The single consumer is
[`worker/src/run/execute/run-setup.ts`](../../worker/src/run/execute/run-setup.ts).
Automatic raw-history retrieval is a **second query today**. To meet one initial
indexed-query budget, the decided default retrieves learned records and leaves
raw episodes to existing history tools. That is a deliberate behavior change,
not a claim that transcripts disappear. Evaluate missed recent/unconsolidated
episodes before cutover; do not quietly run both old and new automatic pipelines.

Where main differs from the rules: a reply made from content the room cannot
open is hidden from the others behind a placeholder (rule 4 changes this,
building on the existing room-share safeguard rather than removing the
restriction globally); an unknown source restricts the reply instead of making
the memory private (rule 5); agents have no tool to save or search memory;
the existing Jev extraction gate does classify note kinds, but does not implement
the proposed shared-agent procedure widening. Ordinary agents cannot currently
edit their core files through agent tools; preference-to-core updates are new
work through the existing field-authority writer, not already-shipped behavior.

### What Remember must change

**Current, inspected at Remember `5d2a8f329`, with local research drafts read
separately:** the learned-memory API is not the general architecture described
by all its research documents. `docs/memory-architecture.md` is an untracked
target-design draft in the inspected checkout; its cards, API facade and latency
SLOs are not evidence of implemented behavior.

| Current evidence | Required change within the proposed design |
| --- | --- |
| `learning-ranker.ts` embeds the query, then every candidate descriptor in batches of 20 on every request | Persist vectors at write time; accept/reuse a compatible question vector; zero candidate embedding calls during reads |
| `learning_revisions` holds canonical payload/state without a learned-memory vector or full-text index | Add version-bound lexical and semantic projections, ordinary indexes and idempotent background updates to the existing learned-record owner |
| `LearningRecall.discover` enumerates pages of 50, authorizes/loads descriptors, errors above 500 authorized descriptors or 5,000 scanned candidates | Query indexes across the eligible corpus, with pagination/iterative search rather than a corpus-size cliff. Initial page size is not a lifetime ceiling |
| `LearningRepository.candidates` selects by the producing agent id | Keep authorship, but allow eligible team knowledge/procedures to be found by another agent in that team; personal and agent-specific predicates still apply |
| Learned ranking is descriptor cosine order, with no lexical/fusion path or calibrated relevance floor | Add exact/key and full-text paths, hybrid fusion and honest no-match/degraded results |
| `corpus-retrieval-service.ts` explicitly supports lexical mode only; corpus migrations already contain vector/index infrastructure | Reuse the appropriate index primitives after refactoring their ownership; do not claim a working general hybrid service already exists |
| `learning_uses` stores events; withdrawal reads them for erasure, but the ranker does not use them | Aggregate actual use/corrections into simple ranking features off the read path; remove post-share propagation from the replacement contract |
| No implemented personal-card projection/keyed endpoint; personal cohort shape is agent-bound | Add team/subject and team/subject/agent card keys and current revisions, using stable UOA references and existing source access |
| `/v1/learning/*` requires memory-specific UOA delegation and signed source callbacks | Replace that Nessie integration with the existing trusted service connection and Nessie-authorized source filters. This is a contract change, not a new grant or another auth system |

Keep canonical records, provenance of the memory's own source, supersession and
forgetting. Do not import the rejected review leases, trial gates, separate
memory permissions or post-share dependency machinery merely because code for
them exists. Likewise, the old `memory_objects`/card draft is research input,
not a reason to replace the entire current schema.

A minimal read response needs current record/version and source references,
text or a complete-read reference, retrieval mode, and availability/indexing
state. A timeout/setup failure is not an empty successful search. A successful
keyed write must be readable without waiting for its vector. No model-controlled
scope, copied source membership, or second collection of editable card facts.

Cut over one canonical owner at a time: import existing useful Thoughts with
stable source references and keys, verify coverage, switch the single recall
entry point, then retire the old writer. Keep authored Knowledge documents and
raw messages in their existing homes; Remember stores learned records and
search projections, not a second editable copy of those sources. Embedding
backfills remain asynchronous. Never answer from an obsolete parallel store
when the active store denies or cannot complete a read.

### Limits the research cannot settle

The access and private-agent promotion sections above retain the owner's rules.
The card-in-a-shared-room inconsistency is resolved by applying rule 3 uniformly.
Two further issues need explicit treatment without growing another gate:

- A copied-name/number check can catch residual private identifiers; it cannot
  prove that a generalized procedure reveals no confidential process. For
  example, an unnamed internal approval bypass can itself be private knowledge.
  Include that case in the existing classification question and evaluation.
  Doubt stays with the source. A separate verifier or approval would exceed the
  budget and is not proposed as a hidden requirement; the residual error risk
  of the chosen classification design must remain visible.
- Conversational preferences on a private agent can revise its core only when
  the requesting person has the same authority as Save. Shared-agent personal
  preferences remain personal. This is the existing field check, not a new
  memory approval. The memory path must not accidentally turn arbitrary
  document text or a quoted instruction into an authorized core edit.

## Research basis and what it supports

Remember's [durable-memory research](https://github.com/UnlikeOtherAI/remember.ninja/blob/5d2a8f32985e0e22fc2d65846d7ba9dcb75956b8/docs/memory.md)
argues for traceable assertions, keyed current state, hybrid retrieval and
separation of useful knowledge from chat residue. Those patterns fit the three
shelves. Its [learning registry](https://github.com/UnlikeOtherAI/remember.ninja/blob/5d2a8f32985e0e22fc2d65846d7ba9dcb75956b8/docs/learning-registry.md)
documents current learned-record behavior and limitations; its governance and
browser-experience designs describe machinery this plan deliberately simplifies.

| Research | Useful conclusion here | Limit of the evidence |
| --- | --- | --- |
| [MemGPT](https://arxiv.org/abs/2310.08560) | Working context and external memory need explicit loading and paging; keep an on-demand route to more evidence | Does not establish Nessie's latency, authorization rules or an optimal token count |
| [Generative Agents](https://arxiv.org/abs/2304.03442) | Episodes and distilled reflections serve different purposes; preserve source episodes behind concise lessons | A simulation result is not proof that a business procedure is reliable |
| [MemoryBank](https://arxiv.org/abs/2305.10250) | Persistent personal context needs updates, not endless append-only notes; relevance can change over time | Human-inspired forgetting does not justify expiring an explicit standing preference |
| [Lost in the Middle](https://arxiv.org/abs/2307.03172) | Context volume and placement affect use of evidence; test selective loading | Results on the studied models do not quantify current Nessie providers |

Nessie's [memory pipeline](../memory-pipeline-design.md),
[reasoning and experience](../memory-reasoning-and-experience.md),
[retrieval research](../research/memory-retrieval-and-reranking-in-multi-agent-systems.md),
[knowledge and memory fabric](2026-05-30-knowledge-memory-fabric-plan.md),
and [agent documents and learning](2026-09-08-agent-documents-and-learning.md)
provide the prior design context. They contain historical or proposed behavior;
the code table above is the baseline. Retain artifact-linked reasons and the
warning that non-use is not negative evidence. Do not adopt their optional
rerankers, verification passes or second learning stores by implication.
The [OB1 comparison](../ob1-memory-concepts-for-nessie.md) says Nessie has no
embeddings; that description is historical and is contradicted by current code.

This plan supersedes incompatible learning/retrieval proposals in those older
plans. Existing runtime standards remain authoritative for current behavior;
implementation must update the affected agent-document, disclosure, embedding
and context standards together. This document does not claim those changes
have already been made.

## Verification before choosing defaults

The study inspected code and research; it did not run a live retrieval benchmark
or prove deployed Remember/Nessie integration. Test with persisted records and
actual assembled model input, not an agent saying it remembers.

| Scenario | Evidence required |
| --- | --- |
| “Call me Sam,” then a fresh conversation about an unrelated topic | Successful save and active card version; correct address in first model input without semantic search |
| “Call me Alex now,” including a concurrent fresh conversation | One current preference; no stale Sam card after acknowledged commit; failed/pending save never reported as saved |
| Personal fact versus shared room, different requester and different team | The existing gate admits only the right entries; automatic context never contains the wrong person's private card |
| Authorized requested sharing | The answer is readable in the destination room; subsequent use treats that room as the source, without tracking the original private source through the share |
| Paraphrase, Czech/slang/misspellings, exact ID and vague follow-up | Compare keyed, lexical, vector and hybrid recall on the same labeled cases, including no-relevant-memory cases |
| Long procedure and rare failure lesson | Applicability found without flooding context; complete prerequisites/checks available before use; necessary reading can exceed the initial target |
| More than 500 memories and older useful records | No catalogue cliff; useful records beyond the first page remain discoverable; report latency at increasing corpus sizes/concurrency |
| Forget, correction, indexing lag and source-access change | Keyed and search reads follow current state; late index jobs do not restore invalid content; inaccessible material never reaches model input |
| Slow/unavailable Remember or missing query vector | No fake empty-success result; optional context can yield to conversation, while tasks dependent on history read further honestly |
| New data while learning runs; low and high thinking effort | No duplicate writes/extraction cascade; unchanged evidence is not repeatedly learned; effort changes thoroughness without denying further reads |

Measure p50/p95/p99 time to first token and to useful answer, memory's incremental
setup wait, model calls and embedding tokens per turn/run, injected tokens,
missed helpful evidence, irrelevant injection, correction latency and cache hit
rate. Compare cold and warm runs and report authorization time separately.
Jev gating is an experimental arm only; choose it only if measured savings
justify both its misses and an explicit budget exception.

## Build order

1. **The standard.** These rules into
   [disclosure boundaries](../standards/disclosure-boundaries.md).
2. **Harden existing recall.** Containment always on, unknown source means
   private, the team rule composed in. Existing memory is then safe for the
   finance and developer rooms.
3. **Rule 4.** A requested share becomes the room's own information, bound to
   the asking message and the room.
4. **Agent tools.** `memory_search`, as the person asking, and `memory_save`,
   whose source is the current room.
5. **remember.ninja.** Write-time classify, embed, merge and file; the card as
   a keyed read; stored embeddings with keyword and hybrid search; ranking by
   use and recency; team in every query; and retrieval filtered by the sources
   Nessie says the caller may read — which removes the per-source callback.
6. **The Memories view and service connection**, reusing suitable UI from
   PR 1052's first 21 commits: people see, correct and forget what an agent
   learned. Reuse that view in the agent's Documents and personal settings;
   successful save replies provide an in-context link to the record. Do not
   lift the memory-specific grant/pairing flow. Built-ins keep their code-owned
   core, with personal memory reachable through the same owner-scoped view.
7. **Capture and classify.** The existing per-run consolidation proposes
   memories with their source; the classifier assigns the kind; procedures
   pass the widening checks above.
8. **Learned recall** through the same single entry point as today's recall.

Each phase has a behavioral gate in the verification table; measured recall
quality and incremental latency decide the tuning values. Resolve the cold
query-embedding choice before implementation rather than accidentally shipping
extra calls or promising semantic matches without a query vector.

## Not this way

PR 1052 gated memories case by case, ran a review job on every message behind
a table lock, spent four to six model calls per review, and answered "can this
person see this source" with a signed two-way protocol between the services.
One rule at one place — the recall entry point — does the same job. If a step
above seems to need more than that, stop and say so before building it.
