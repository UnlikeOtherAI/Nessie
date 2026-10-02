# Memory gating and self-improving agents

Date: 2026-10-02. Status: rules decided by the owner; nothing here is built
yet. It replaces the approach in draft PR 1052, whose learning work is wanted
and whose machinery is not.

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
- **No model call to read.** Reading is a keyed read and one indexed query.
- **One model call to write, per run, not per message.** The consolidation job
  that already runs after a run proposes memories. A shared agent adds one
  classification; "needs obscuring" adds one more, only when it applies.
- **No tracking of what happens after a legitimate share.** Once information
  is in a room by right, it is that room's. Nothing follows it around.

What is deliberately not defended, so it is not chased: a person with access
choosing to share; anyone in a room repeating what the room already knows; a
person's own preference being wrong.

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

Memory is organised when it is written, so reading it is a lookup. No model
call sits on the read path, and nothing is loaded "just in case".

**Three shelves, by how each is read:**

| Shelf | What is on it | How it is read | When |
| --- | --- | --- | --- |
| **Card** | What is always true for this person: "call me Sam", how they like answers. One short compiled text per person per team, and one per person per agent when a preference is about that agent | By key. One row, no search | Once, at the start of the conversation, for the person asking |
| **Relevant** | Knowledge, experience and procedures that bear on what was just asked | One indexed hybrid query over stored embeddings, already limited to the team and the sources the asker may read | Per message, alongside the rest of run setup |
| **On request** | Everything else | The `memory_search` tool | Only when the agent decides it needs it |

- **The card is compiled at write time.** When a preference is admitted it is
  merged into the card — replacing what it supersedes — and the card is capped
  (a few hundred tokens). "Call me Sam" on a team agent is not in
  `personality.md`, which is shared; it is on Sam's card, loaded when Sam is
  the one asking and for nobody else's turn.
- **Relevant has a floor and a ceiling.** A handful of items at most, a token
  cap on the whole memory block, and a similarity floor: when nothing is
  relevant, nothing is added. It runs in parallel with run setup under a short
  time budget; a query that misses it is dropped and the run proceeds.
- **No model picks what to load.** PR 1052 put a selection model call in front
  of every run. Ranking is the store's job: similarity, how often a memory was
  actually used, and how recently.

**What happens when a memory is written** — once, in the background, never
during a conversation turn:

1. Classify: its kind, who or what it is about, its source and scope keys.
2. Embed and store the vector, so no query ever embeds candidates again.
3. Merge: a near-duplicate updates the memory it repeats, and a contradiction
   supersedes it, rather than both piling up.
4. File: a preference goes onto its card; everything else onto the relevant
   shelf under its subject.

A periodic tidy-up does the rest, also off the conversation path: memories
never used fade from ranking, ones used often rise, and clusters of small
experiences are summarised into one.

**The first step of a new conversation** is therefore: the agent's two
documents (already pinned), the asker's card, and the relevant shelf's answer
for the first message. Three reads, two of them by key.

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

Thoughts with embeddings and hybrid search (`packages/memory`,
`packages/retrieval`), a consolidation job after each run
(`worker/src/run/memory-consolidation.ts`), one place recalled content enters a
run (`run-setup.ts` → `buildMemoryContext`), a lineage gate that already keeps
automatic recall to what the room implies (`recallLineageGate`), deliberate
reads gated on the requester, and the disclosure standard
([disclosure boundaries](../standards/disclosure-boundaries.md)). Build on
these; do not add a second store or a second gate.

Where main differs from the rules: a reply made from content the room cannot
open is hidden from the others behind a placeholder (rule 4 changes this,
building on the existing room-share safeguard rather than removing the
restriction globally); an unknown source restricts the reply instead of making
the memory private (rule 5); agents have no tool to save or search memory;
nothing classifies a memory by kind or widens a procedure.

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
6. **The Memories view and pairing**, lifted from PR 1052's first 21 commits:
   people see, correct and forget what an agent learned.
7. **Capture and classify.** The existing per-run consolidation proposes
   memories with their source; the classifier assigns the kind; procedures
   pass the widening checks above.
8. **Learned recall** through the same single entry point as today's recall.

## Not this way

PR 1052 gated memories case by case, ran a review job on every message behind
a table lock, spent four to six model calls per review, and answered "can this
person see this source" with a signed two-way protocol between the services.
One rule at one place — the recall entry point — does the same job. If a step
above seems to need more than that, stop and say so before building it.
