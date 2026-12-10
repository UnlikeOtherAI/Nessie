# The work: sweeps, checks, cuts

Part of [the ontology proposal](overview.md). Rewritten 2026-12-10 after three
further reviews asked what would stay broken in a different way
([response](review-response.md#second-round-what-stays-broken)). This file is
the authority on scope. Sizes are relative (S, M, L), not dates.

## The rule this plan now follows

The reviews checked this repository's own record. A consolidation **finished**
when it replaced every call site in one change and made a new copy fail the
build: `TabBar`, `IdentityTile`, a required `category` on every tool, the
navigation composition gate. A consolidation **stalled** when old and new
lived side by side behind a list that "only shrinks", or waited on an owner:
the internal-event catalogue (three entries, open events still fire), the
scaling allowlist's last four files, the identity-authority debt plan, 181
path builders after one navigation framework.

So every step below is one of two things:

- **A doorway**: one additive read on the screen where the question arises.
- **A sweep**: a complete replacement, with the old path deleted in the same
  change and a check that fails if a copy returns.

Anything that could only be done as "new beside old, migrate over time" is
cut, and listed under [What is cut](#what-is-cut-and-what-would-bring-it-back).

There are no owners to hand decisions to. This repository has one principal
author and no `CODEOWNERS` file; "the kind's owner" in the other files means
the package that already holds the reader, and every decision is Ondrej's.
A decision with no default below is a cut.

## Order

```
0 baseline ─► 1 linked tickets ─► 2 search sweep ─► 3 related sweep ─► 4 agent reads
                                        │
                                        ├─► 5 verb sweep (ticket create first)
                                        └─► 6 screen fixes      7 history reads
```

Step 2 comes before step 3 on purpose: the shared card contract is extracted
where the kinds are most different — local tickets and messages, remote mail
with per-account timeouts, person-attributed CRM records — not from three
slices that all touch a ticket.

## 0 — Baseline (S)

Record, on real runs, what the later steps claim to improve: network reads to
open the five screens F counted; reads per search query; tool calls, model
requests, tokens and time to a usable answer for the three questions in
[retrieval](retrieval.md#the-three-questions-before-and-after), from a cold
catalog. Evaluations in this repository are run on request, never as a release
checklist ([AGENTS.md](../../../AGENTS.md)); this is one such request, and its
numbers go in the PR that uses them.

## 1 — Linked tickets on a document (S, a doorway)

| Work | Where |
| --- | --- |
| The reverse read, inside the ticket–document owner so its task, page, board-audience and current-folder rules apply in this direction | `packages/team-admin/src/task-document-links.ts`; the page-leading index already exists |
| The result as an ordinary union of the two kinds | `packages/schemas/src/task-document-links.ts` |
| The doorway in the existing Docs backlinks surface | `admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx` |

No new package, type or index. **Check:** fixtures that differ only in hidden
rows give identical results, order and "more"; published-only and share-only
readers; Playwright before and after; translations; the docs section.

## 2 — Search sweep (L)

**Replaces, in one change:** the browser's merge of up to nine result
families, client-side filtering of whole people and agent lists, the agent's
English full-text message search and substring ticket search, and the
duplicate rank formulas.

| Work | Where |
| --- | --- |
| One server search with admission inside every candidate query | `packages/retrieval/` (the service), `api/src/routes/search.ts` |
| Generators stay with their owners and are called by the service | `api/src/services/message-search.ts`, `packages/team-admin/src/project-task-hybrid-search.ts`, `packages/knowledge/src/native-search-hybrid.ts`, `packages/runtime/src/agent-mail-search.ts`, `packages/team-admin/src/connected-mail-unified.ts` |
| The agent's `message_search` and `ticket_search` call the same service, keeping their own filters, presentation and confinement | `worker/src/run/pa-tools/agent-messages.ts`, `ticket-search.ts` |
| Ticket comments and custom field values join the ticket search document | `packages/team-admin/src/project-task-search.ts` |
| One closed kind vocabulary and one card shape, used by every hit | `packages/schemas/src/entity-ref.ts`: `ObjectKind`, `EntityRef`, `EntityCard`, and an exhaustive `Record<ObjectKind, …>` of label key, icon and path formatter |
| That record replaces the search result kinds and the kind switch in the link formatter | `admin/src/components/features/search/`, `packages/schemas/src/resource-links.ts` |
| Fixes found on the way: embed outside the transaction in recall; bound version hydration; one `getSpace` per space; the two disclosure readers that stamp before selecting | `packages/memory/src/search.ts`, `packages/knowledge/src/native-search-hybrid.ts`, `worker/src/run/pa-tools/attachments.ts`, `worker/src/run/execute/memory.ts` |

**Why the kernel starts here.** A search hit must be a card for a local row, a
remote mail thread that can time out per account, and a CRM record that is a
person-attributed remote projection. If one card contract survives those, it
is a contract. TypeScript exhaustiveness over `ObjectKind` is the totality
check: a kind added to search, to a presentation or to the formatter does not
compile until the record has it. There is no opt-in registry to skip.

**Check that fails if a copy returns:** the old per-family search hooks and
the English query are deleted; a test asserts one network read per submitted
query; the kind unions they used no longer exist. **Also:** fixtures with
non-English, slang and misspelled queries; restricted content never appears as
a snippet; an exact id gets the same admission as any hit; coverage per kind
is published, and each response names the kinds it searched and left out.

**Stop:** if tail latency, remote work or coverage regresses against step 0,
ship the server merge of today's families and the agent fix without new
generators.

## 3 — Related sweep (M)

**Replaces, in one change:** `BacklinksPanel` and the per-kind chips at three
placements — a document (its tickets), a customer (tickets from their linked
conversations), a ticket ("Presented in").

| Work | Where |
| --- | --- |
| Customer → tickets through the Clients owner of `comms_conversation_tickets` | `packages/team-admin` Clients readers, `CrmRecordDetail` |
| Ticket → messages that present it: `entity_links` for content references, written in the message write, with source-version replacement and a uniqueness key | migration; `worker/src/run/execute/agent-message.ts` and the human message service |
| A resumable backfill of existing presentations that records its progress | a worker job |
| `relatedEntities`: one admitted query per requested group, page size plus one, no counts | `packages/retrieval/` |
| `EntityPill` as a primitive that draws a card it is given; `RelatedPanel` as a shared component whose data comes from a facade hook | `admin/src/components/primitives/`, `admin/src/components/shared/` (the admin layer lint keeps product data out of primitives) |

**Check that fails if a copy returns:** `BacklinksPanel` is deleted and the
three placements import `RelatedPanel`; no placement formats its own card or
does its own parent lookup.

**The fourth caller decides whether this grows.** Before any further
placement, one group that is neither local nor ticket-centred — a customer's
mail threads through connected mail, or a row in a team table — must fit
`relatedEntities` without a new kind switch or a new `source` value. If it
does not, the function is the wrong one: keep the three placements and stop.

## 4 — Agent reads: replace or do not add (L)

Two search implementations drifted apart because both were allowed to stay.
The same would happen to `find`, `open` and `related` beside the per-kind read
tools, so the rule is: **a generic read ships only in the change that deletes
the named reads it replaces.**

| Work | Where |
| --- | --- |
| Measure first, on a branch: `related` for a ticket against `ticket_comment_list` + `ticket_attachment_list` + `kb_list(taskId)`; `open` against `ticket_read` and `kb_page_read`; from a cold catalog, with a nearly full 8,192-token window and a continuation | the evaluation protocol in [tool-routing evaluation](../2026-11-24-tool-routing-evaluation.md) |
| If equal or better on a frontier and a 4–8B model: ship that generic read and delete the named ones from the catalog, family by family | `packages/runtime/src/builtin-*-tools.ts`, `worker/src/run/pa-tools/` |
| If worse: do not ship it | — |
| A version list for a page as an agent read, whatever the outcome above (the route exists) | `api/src/routes/knowledge-page-reads.ts`, a `kb_page_versions` read |
| Every run-facing read takes the sink | `packages/runtime/src/consumed-source-sink.ts` |

Nothing is always loaded and nothing is added to the prompt prefix unless it
replaces something there. No automatic context pack. A real conversation with
each affected agent is recorded in the PR
([agent conversation verification](../../standards/testing.md#agent-conversation-verification)).

## 5 — Verb sweep, ticket create first (L per area)

**Replaces:** four hand-written argument schemas for one verb.

| Work | Where |
| --- | --- |
| One input schema and one owning command | `packages/team-admin/src/project-tasks.ts`, `api/src/services/tasks.ts` |
| The builtin's and the MCP tool's argument schemas generated from it, with an explicit alias table for intentional wire differences (`parentTicketId` and `parentTaskId` both parse) | `packages/runtime/src/builtin-ticket-tools.ts`, `api/src/mcp/tools/boards.ts`, `worker/src/run/pa-tools/tickets.ts` |
| Descriptions stay hand-written per surface, and a test checks each names only parameters that exist | the same files |
| The caller is gated — holder, team binding, section, input-dependent scopes — before any lookup | the MCP and builtin dispatchers |

**Honest count afterwards:** one schema, one command, and a description per
surface. Not "one declaration".

**Check that fails if a copy returns:** a parity fixture fails when a field
exists on one surface only; old saved arguments still parse. An area whose
surfaces genuinely differ is written down as out of scope before work starts.
API-app operations, connector-projected tools and retained import are not in
scope at all.

## 6 — Screen fixes (M)

Targeted, each measured against step 0, none of them a new layer.

| Fix | Where |
| --- | --- |
| The ticket dialog loads its option lists when a picker opens, not on mount | `admin/src/components/features/projects/kanban/TaskDialogMeta.tsx` |
| A comment on a ticket refreshes that ticket's activity; the project list refreshes only on events that change list membership or counts | the task realtime handler in `admin/src/facades/` |
| The realtime event enum and typed map agree (45 against 44 today) | `packages/schemas/src/realtime-ws.ts`, `realtime-ws-event-map.ts` |

**Check:** request counts per screen and per event fall on a recorded run, and
two sessions still converge on moves, new tickets and counts.

## 7 — History reads (M, doorways)

| Work | Where |
| --- | --- |
| An Activity group on a ticket and on a document, read from the owner's journal through its own read contract | `TaskEvent`, `packages/knowledge/src/change-journal.ts` |
| The same two reads for agents | `worker/src/run/pa-tools/` |

Each states what it can answer and for how long. No shared event log.

## What is cut, and what would bring it back

| Cut | Why | What would bring it back |
| --- | --- | --- |
| `packages/ontology` and `packages/ontology-read`; an eight-primitive registry with a rules test and a lint ratchet | An opt-in registry is skipped by not registering; the rules test only sees entries that exist. The closed union and exhaustive record in `packages/schemas` give totality without it | A consumer that cannot be expressed as an exhaustive record |
| Interfaces and roles (`assignable`, `discussable`…) | `assignable` has two local kinds, not three: a checklist step has no assignee and a follow-up is remote | Three shipped kinds using one |
| `defineEvent`, a shared `entity_events` log, decision records, watches as one shape | A fourth vocabulary beside three that stay; nothing forces existing names to map to it | A lint that fails a new realtime or audit name without a declaration, plus a question only the mapping can answer |
| A general realtime subscriber and a reference-keyed card cache | A subject-only event cannot say which lists gain a row; re-resolving held cards on every event may raise traffic | A measured fall in requests with list membership still correct |
| `defineAction` beyond schema generation; the `act` runner | Names, descriptions, policies and results are public per surface; a runner gives up schema-constrained arguments | A measured gain on a 4–8B model |
| A property-type vocabulary over the six field stores; scoped `describe` for team-defined fields | A seventh vocabulary that flattens integer and decimal, currency, hours and location | A client that edits through it without reading the original schema |
| Reference fields; a table as a kind; cross-database table edges | No ordering, tombstone or restore contract across two databases | That contract, written and tested |
| Asserted links; identity edges | No owning writer or retraction; identity already has one | A writer, an audience, a lifecycle and a surface |
| Open-by-reference replacing path builders; alerts, favourites and attachments on references | An alert opens an action, not a thing; the builders are the navigation framework's layering | An alert kind whose only action is "open this thing" |
| A person's page | The work it would list is tickets only | A second and third assignable kind |
| Typed memory anchors | The memory service cannot return them yet, and ordinary prose yields no structured reference | remember.ninja returning anchors; measured anchor coverage |
| Automatic context packs; an always-loaded registry map | A preload bypasses dispatch; about 18% of a small window | A wake family whose own read admits every item, measured on that lane |
| A generated description of a team's tables (synonyms, joins confirmed against the data, saved calculations), as NVIDIA's Auto Ontology drafts for a warehouse ([G](research/g-nvidia-auto-ontology.md)) | No recorded failure of the plain-language table question caused by missing meaning; the method stores sampled values and runs SQL a model wrote, and Tables allows neither | A recorded run where that question fails for lack of meaning; the join check run as the asking person, with no value stored |
| A file-count target for "adding a kind" | Tables' cost was mostly database wiring, credential rotation and worker lifecycle, which no declaration removes | — |

## Risks

| Risk | Mitigation |
| --- | --- |
| A sweep is too large to land at once | Split by family behind the same failing check, never by leaving both paths; the search sweep can ship as server merge plus agent fix first |
| Hidden rows change a visible answer | Admission inside every candidate query; no counts; hidden-row fixtures |
| The card contract bends for a later kind | The fourth-caller rule in step 3 |
| A public tool contract breaks | Old arguments keep parsing; names and descriptions stay |
| A stored edge outlives its source | Same-transaction write, source-version replacement, uniqueness, deletion with the source |
| Blue-green overlap | Readers one release before writers |
| DeepCRM or mail is slow or down | Per-authority timeouts; a family is omitted, never dependent on a hidden match |
| Translations and docs | Every visible string in all admin locales; affected public docs in all website languages; a release note per PR |

## What not to build

From the literature reports
([C §8](research/c-literature-graph-retrieval-memory.md),
[D](research/d-literature-operational-ontologies.md#what-not-to-build)) and the
reviews: a graph database or triple store; OWL reasoning; an LLM pipeline that
extracts entities or relations from Nessie's own content; model-suggested
links; model-guided traversal; a context-graph or decision store; a second
stored answer to "which person is this"; per-user graph snapshots; universal
EAV; free-form SQL written by a model; full event sourcing; permissions
inferred from types or annotations.

## Open questions

1. Whether DeepCRM can admit inside its own queries. If not, its search and
   related results are partial by contract.
2. Timing equivalence of missing, sibling-team and revoked ids: unproven until
   measured.
3. Whether the lexical arm should move from the English configuration to
   `simple` with the vector arm always fused: measured in step 2.
