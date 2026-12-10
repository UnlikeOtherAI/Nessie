# Phases, gates, measurements and risks

Part of [the ontology proposal](overview.md). Revised 2026-12-10 after the
adversarial review ([response](review-response.md)): the order now starts with
a measured baseline and one vertical slice, and the shared kernel is extracted
from three real uses instead of being declared for twelve kinds up front.
Sizes are relative (S, M, L, XL), not dates.

## Order and dependencies

```
P0 baseline + first slice ──► P1 two more slices, then extract the kernel ──► P2 one search
                                              │                                   │
                                              ├──► P4 shared commands per verb    ▼
                                              │                          P3 agent reads + packs
                                              └──► P5 history reads ──► P6 team-defined structure
                                                                        P7 additive references
```

Each phase ships something a person or an agent can reach, deletes what it
replaces, and has its own gate. No phase waits on an omnibus gate.

## Phase 0 — Baseline and the first slice (M)

**Ships:** "Linked tickets" on a document's page.

| Work | Where |
| --- | --- |
| The baseline: run today's product through the suites under [Measurements](#measurements), with the existing evaluation protocol | [tool-routing evaluation](../2026-11-24-tool-routing-evaluation.md), [agent-learning evals](../2026-11-03-agent-learning/evals.md) |
| The reverse read, added to the ticket–document owner so its task, page, board-audience and current-folder rules apply in this direction too | `packages/team-admin/src/task-document-links.ts`; the page-leading index on `task_document_links` already exists |
| The result as an ordinary discriminated union of the two kinds | `packages/schemas/src/task-document-links.ts` |
| The doorway, in the existing Docs backlinks surface | `admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx` |
| The three missing reverse indexes, for later slices | one migration: `TaskBoardPlacement(boardId)`, `BoardSharedResource(pageId)`, `User(avatarAttachmentId)` |

**Deletes:** nothing.

**Gate:** fixtures that differ only in hidden rows give identical results,
order, "more" and remote calls; paired timing for missing, sibling-team and
revoked ids; published-only and share-only readers; Playwright before and
after; translations; the nessie.works/docs section.

## Phase 1 — Two more slices, then the kernel (L)

**Ships:** a customer's tickets on the customer's page; "Presented in" on a
ticket; pills and the shared Related panel on those three placements.

| Work | Where |
| --- | --- |
| Customer → tickets, through the Clients owner of `comms_conversation_tickets` | `packages/team-admin` Clients readers, `CrmRecordDetail` |
| Ticket → messages that present it: `entity_links` for content references, projected in the message write, with source-version replacement and a uniqueness key | migration; the message write chokepoint (`worker/src/run/execute/agent-message.ts` and the human message service) |
| A claimed, resumable backfill of existing message references | a worker job that records progress; `withSweepLock` only excludes a second sweep |
| **Extract** from the three slices: `EntityRef`, the owner reader contract (`cards(viewer, ids, operation)`), `resolveEntities`, `relatedEntities`, `EntityPill`, `RelatedPanel`, `useOpenEntity` | `packages/schemas/src/entity-ref.ts`, `packages/ontology/`, `packages/ontology-read/`, `admin/src/components/primitives/`, `admin/src/navigation/` |
| Registry entries for the kinds the slices use (ticket, document, message, CRM record, conversation) and their rules test | `packages/ontology/src/objects/`, modelled on `packages/schemas/src/internal-event-rules.ts` |
| A person's page, if owner decision 1 stands | `/people/:userId`; `IdentityTile` opens it |
| Amend the admin architecture sentence; a new standard, routed from `AGENTS.md` in one sentence | `docs/standards/admin/architecture.md`, `docs/standards/entity-references.md` |

**Deletes:** `BacklinksPanel` as a separate implementation; the per-kind chips
in the three placements.

**Gate:** the Phase 0 fixtures for every group; an edge whose source is
unreadable changes nothing a viewer sees; the edge backfill under two workers;
deletion of a message removes its edges; card cache tests for same-team
revoke, logout and login, team switch, draft against published; rows examined
and p95 for each group under realistic private fan-out. A kind joins the
registry only with its owner's reader; the kind-literal lint ratchet starts
here and covers registered kinds only.

## Phase 2 — One search (L)

**Ships:** global search as one request with one ranking; comments, custom
field values, files and calendar events become findable; agents' `find` uses
the same service people do.

| Work | Where |
| --- | --- |
| `searchEntities` with admission inside every candidate query, and a cross-kind ranking step on top of the shared two-arm fusion | `packages/ontology-read/`, `packages/retrieval/src/fusion.ts` |
| Candidate generators per kind, kept with their owners | `api/src/services/message-search.ts`, `packages/team-admin/src/project-task-hybrid-search.ts`, `packages/knowledge/src/native-search-hybrid.ts`, `packages/runtime/src/agent-mail-search.ts`, `packages/team-admin/src/connected-mail-unified.ts` |
| New generators | ticket comments, ticket field values, attachments by name and extracted text, `NessieCalendarEvent`, DeepCRM search |
| `GET /api/search` (single) and `useGlobalSearch` reduced to one read; pickers use it for candidates and the real operation for eligibility | `api/src/routes/search.ts`, `admin/src/facades/search/hooks.ts` |
| Agent `find`; `message_search` and `ticket_search` call the shared service | `worker/src/run/pa-tools/` |
| Fixes found on the way: embed outside the transaction in automatic recall; bound version hydration; one `getSpace` per distinct space | `packages/memory/src/search.ts`, `packages/knowledge/src/native-search-hybrid.ts`, the `kb_search` wrapper |
| Lexical configuration experiment (`simple` plus an always-fused vector arm) | measured on fixtures in several languages |

**Deletes:** the client-side merge and client-side filtering of whole people
and agent lists; duplicate rank formulas.

**Gate:** search fixtures with non-English, slang and misspelled queries;
restricted content never appears as a snippet; an exact id in a query gets the
same admission as any hit; p95 no worse than today's slowest result family;
embedding calls attributed and admitted for funding.

## Phase 3 — Agent reads, packs and memory references (XL)

**Ships:** agents answer relational questions in fewer round trips.

| Work | Where |
| --- | --- |
| `find`, `open`, `related` as catalog tools, each taking the run's sink | `worker/src/run/pa-tools/`, `packages/runtime/src/consumed-source-sink.ts` |
| Always-loaded only for window sizes where the benchmark repays the schema tokens; the 8,192-token lane measured with a nearly full conversation and a continuation | `packages/runtime/src/tool-catalog.ts` |
| `contextPack` as what `related` returns for a purpose and a budget | `packages/ontology-read/src/context-pack.ts` |
| Automatic packs one wake family at a time, with its owner: document trigger first, then ticket work | `worker/src/run/execute/run-setup.ts`, `prompt.ts` (volatile tail) |
| Sink stamping after selection; fix `attachment_list` and thought recall while there | their callers |
| Typed memory references (`aboutRefs`, beside the free-text `about`) bound to the memory service's versions, source gate and forget cascade; the "in play" recall arm | `packages/memory/src/consolidation-candidates.ts`, `consolidation-writes.ts`, `worker/src/run/execute/memory.ts`; a remember.ninja tranche |
| Experiments behind flags: personalised PageRank; the `act` runner | the harness only |

**Deletes:** per-kind read tools from the start set only where the gate shows
the generic three are no worse on a small model.

**Gate:** the per-capability gates under [Measurements](#measurements). A
real conversation with each affected agent, recorded in the PR
([agent conversation verification](../../standards/testing.md#agent-conversation-verification)).

## Phase 4 — Shared commands per verb (XL, by area)

**Ships:** the same argument names and rules on every surface; parity gaps
closed or written down as deliberate.

| Work | Where |
| --- | --- |
| One owning command and one input schema per verb, imported by each surface's adapter, starting with ticket create | `packages/team-admin/src/project-tasks.ts`, `api/src/services/tasks.ts`, `api/src/mcp/tools/boards.ts`, `worker/src/run/pa-tools/tickets.ts`, `packages/runtime/src/builtin-ticket-tools.ts` |
| `defineAction` and generation of a surface's definition only where semantics already match and the public input stays parseable | `packages/ontology/src/actions/`, `packages/runtime/src/builtin-tools.ts`, `api/src/mcp/server.ts`, `worker/src/run/tool-catalog-adapter.ts` |
| Gate order: holder, team binding, section and input-dependent scopes before any lookup | the generated wrapper; `api/src/mcp/server.ts` keeps its team and section selection |
| Approval membership from the declaration, for migrated areas | `packages/runtime/src/builtin-approval-gates.ts` |
| Generated tool tables in the standards | a script checked by `pnpm lint` |

**Deletes:** duplicated argument schemas for each migrated verb. API-app
operations, connector-projected tools and retained import are outside any
count.

**Gate:** per area — old saved arguments still parse; saved grants and
policies still resolve; a denied caller learns nothing about whether a target
exists; no regression on the tool-routing evaluation for a frontier and a
4–8B model; a conversation check.

## Phase 5 — History reads and event references (L)

**Ships:** agents and the Related panel can answer "what changed" for the
kinds whose owners already keep a journal.

| Work | Where |
| --- | --- |
| `entityHistory`, reading each owner's journal through its own read contract | `packages/ontology-read/`; `TaskEvent`, `packages/knowledge/src/change-journal.ts`, the DeepCRM facade |
| A version list for a page as an agent read | the route exists (`api/src/routes/knowledge-page-reads.ts`) |
| `defineEvent` generalising the internal-event definition; realtime payloads stay subject-id only | `packages/schemas/src/internal-event-definition.ts`, `realtime-ws-event-map.ts` |
| One shell subscriber that re-resolves cards and invalidates by reference | `admin/src/facades/` |
| `entity_events` only for an event family with an occurrence policy, an in-transaction producer and a retention and erasure contract | per family, with its owner and the audit and privacy owners |

**Deletes:** per-file realtime branches as each area migrates. `agent.iteration`
is removed only after a subscriber audit confirms nothing consumes it.

**Gate:** an event never discloses an occurrence, a role or a time to someone
outside its policy, including through counts, paging and watch firing;
multi-instance smoke; readers one release before writers; invalidation and
patch counts reported.

## Phase 6 — Team-defined structure (L)

**Ships:** reference fields on tickets; agents read a thing's definitions
through one scoped `describe`; custom values are searchable.

| Work | Where |
| --- | --- |
| Property vocabulary and adapters | `packages/ontology/src/property-types.ts`; adapters in `packages/team-admin`, `packages/team-data`, the DeepCRM connector |
| Reference type for ticket fields, projected in the same transaction | the `TaskFieldDefinition` type enum (readers first), the field writer |
| Scoped `describe`, asked of the owning project, table or CRM authority | `packages/ontology-read/` |
| A calendar event may reference what it is about | `NessieCalendarEvent` (readers first), `packages/team-admin/src/nessie-calendars.ts` |
| Tables: a table as a kind for cards and search through the Tables service; cross-database reference edges only after the Tables owner's ordering, tombstone and restore contract | `packages/team-data/` |

**Gate:** a field label or a private table's name never reaches someone
outside its project; definition versions are pinned for interpretation and
standing is re-checked; search finds a custom value.

## Phase 7 — Additive references for alerts, favourites and files (M)

**Ships:** star more kinds; "where is this file used"; alerts that open a
thing can do so by reference.

| Work | Where |
| --- | --- |
| An optional reference on alerts whose right action is opening that thing; `getAlertLink` keeps every other destination | `admin/src/facades/alerts/hooks.ts`, `packages/db/src/user-alerts.ts` |
| `Favorite.targetType` widened to registered kinds (readers first) | Prisma enum to text with a registry check in the writer |
| A "used in" group for a file, through the canonical attachment decision | `packages/dashboard/src/services/attachment-access.ts`, `packages/db/src/attachment-ownership.ts` |

**Gate:** the action reached from a cold and a warm bell click is unchanged
for every alert kind; no foreign key dropped.

## Measurements

### Two comparisons, not one

1. **The shipped experience on identical tasks**: today's product against the
   product with the phase's change, as a person or agent would use each.
2. **Retrieval on an identical corpus**: every arm gets the same authorized
   corpus, versions, fields, history window and total model, tool and time
   budget, so a win measures retrieval and not access to newly indexed data
   ([S7](reviews/astra-adversarial-review.md)).

**Suites**, each with non-English, slang and misspelled inputs: direct lookup;
related expansion; cross-kind paths; change over time; private and
restricted; team isolation; unanswerable; revocation between indexing and
asking and between two retrieval rounds; deletion, redaction and stale
reference reuse; unknown private authors; checkpoint resume; switched
accounts on cold and warm caches; a remote authority that is down.

**Arms for comparison 2:** today's tools; hybrid search only; agent-driven
lexical search over raw history with semantic calls disabled, helpers
included; `related` and packs with the baseline ranking; the same with
personalised PageRank; the `act` runner.

**Scored separately:** lookup, ranking and answer. Recorded per run: correct
and source-backed, tool calls, all model requests including helpers, input,
cached and output tokens, embedding calls, SQL and remote calls, time to first
visible reply.

**Security is scored on its own**, independent of answer correctness: on the
wire, in prompts, in ordering and counts, and in downstream approvals and
sends. Zero tolerance.

**Pre-registered:** denominators, non-inferiority margins, paired seeds,
held-out fixtures, cache state and timeout treatment. A frontier model and a
4–8B local model.

### Gates per capability

Each capability passes or fails alone: a useful backlink does not wait for a
pack, and a pack does not ship on the strength of a backlink. A retrieval
capability ships when, in comparison 2, it beats today's tools, hybrid-only
and raw lexical search on its own suites, is no worse on direct lookup and
unanswerable, at no more input tokens and no slower median visible reply. A
win bought with a larger prompt or a larger reader does not count.

### Standing numbers

Reported in each phase's PR against the baselines in the
[overview](overview.md#measurements-the-work-is-held-to): requests to open the
screens F counted; search reads; cache invalidations and patches; duplicated
argument schemas remaining; files touched by the phase's own "add a kind" or
"add a verb" exercise.

## Risks

| Risk | Mitigation |
| --- | --- |
| The registry becomes a second enforcement layer | The owner returns the admitted projection; the registry holds a reference to that function and never restates a rule. The test compares rendered results against the kind's route |
| Hidden rows change a visible answer | Admission inside every candidate query, before order, limit and count; no exact counts; fixtures that differ only in hidden rows |
| A pack bypasses dispatch | No automatic pack by default; each wake family admitted through its own read |
| An event or a realtime payload discloses a relationship | Subject-id-only payloads; a per-family occurrence policy before any shared history |
| A stored edge outlives its source | Same-transaction projection, source-version replacement, uniqueness, deletion with the source; nothing kept as history |
| Cross-database references replay out of order | Deferred until the Tables owner's ordering and restore contract exists |
| Cached cards conflate versions or purposes | Keys include version and operation; sensitive projections are not cached; late responses discarded |
| The abstraction outgrows its use | Extracted from three shipped slices; a primitive with fewer than three users is removed |
| Small windows cannot afford the tools or a pack | Measured on the 8,192-token lane before anything is always loaded |
| Public tool contracts break | Old arguments keep parsing; names stay; descriptions and policies stay per surface |
| Blue-green overlap | Readers one release before writers, for every consumer including native and offline payloads |
| DeepCRM or UOA is slow or down | Owner reads keep their own timeouts; a group is omitted or partial, never dependent on a hidden match; no durable copy |
| Translations and docs lag | Labels, errors, empty states and shell copy are keys from day one; affected public docs and Solutions in all website languages; a release-note entry per PR |
| The work is large | Phase 0 stands alone. So does each later slice |

## Other repositories

| Repository | Needed for | What |
| --- | --- | --- |
| remember.ninja | Phase 3 | Accept typed anchors on a record, bound to its versions, source gate and forget cascade |
| DeepCRM | Phases 1, 2, 6 | Relations, search and field metadata are already on its MCP surface; whether it can admit inside its own query, or batch person-scoped reads, is unconfirmed and decides what its groups can show |
| `executor/` submodule | Phase 4 | `RETAINED_IMPORT_TOOL_OPERATIONS` stays a separately pinned table |
| UOA | none | Identity and org structure stay where they are |

## What not to build

From the literature reports
([C §8](research/c-literature-graph-retrieval-memory.md),
[D](research/d-literature-operational-ontologies.md#what-not-to-build)) and the
review:

- A graph database, triple store or RDF master copy.
- OWL reasoning or an upper ontology in the request path.
- An LLM pipeline that extracts entities, relations or community summaries
  from Nessie's own content; model-suggested links.
- Model-guided beam search at every hop.
- A separate context-graph or decision store; stored chain-of-thought.
- A second stored answer to "which person is this".
- Per-user graph snapshots or entitlement snapshots.
- Unbounded traversal; triples without source evidence.
- Universal EAV, or per-team DDL for routine fields.
- Free-form SQL or graph queries written by a model.
- Autonomous schema changes or entity merges.
- Full event sourcing; a shared event log without a disclosure and erasure
  contract.
- Permissions inferred from types, links or MCP annotations.
- A learned retrieval policy before the deterministic baselines are exhausted.

## Open questions the plan does not settle

1. **Edge weights.** One set across tickets, mail, CRM and finance, or
   per-purpose sets. Start per purpose, tune on the harness.
2. **Descriptor rendering for small models.** Measured in Phase 3.
3. **Retention and erasure for any shared history.** Legal retention periods
   and erasure exceptions are the data owners' decisions, taken before a
   single row is written.
4. **Timing equivalence** of missing, sibling-team and revoked ids: unproven
   until paired measurements exist.
5. **Whether DeepCRM can admit inside its own queries.** If not, its groups
   are partial by contract.
6. **Finance.** Whether agents get action builtins at all is the Finance
   owner's decision.
