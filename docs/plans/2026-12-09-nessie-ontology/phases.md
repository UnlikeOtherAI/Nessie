# Phases, gates, measurements and risks

Part of [the ontology proposal](overview.md). Eight phases. Each ships
something a person or an agent can reach, deletes what it replaces, and has a
gate. Sizes are relative (S, M, L, XL), not dates.

## Order and dependencies

```
P0 kernel + references ──► P1 links + Related ──► P2 one search ──► P3 context packs + generic reads
                                   │                                        │
                                   └──► P5 events + activity ◄── P4 actions ┘
                                                  │
                          P6 team-defined structure        P7 alerts, favourites, attachments on references
```

P0 is the only hard prerequisite for everything. P4 can start after P0 if
developer fan-out matters more than the visible surfaces (owner decision 2 in
the [overview](overview.md#decisions-taken-here-and-the-ones-that-are-the-owners)).

## Phase 0 — Kernel and references (M)

**Ships:** nothing visible. A deliberate machine-only step: the registry, the
reference and `resolve`, with no behaviour change.

| Work | Where |
| --- | --- |
| `EntityRef`, kind ids, card shape | `packages/schemas/src/entity-ref.ts` |
| `defineObjectType`, `defineLinkType`, registry, rules | `packages/ontology/` (new), modelled on `packages/schemas/src/internal-event-definition.ts` and `internal-event-rules.ts` |
| Readers for the first twelve kinds, each wrapping the existing predicate | `packages/team-admin/src/ontology/`, `packages/knowledge/src/ontology/`, `packages/db/src/team-scope.ts` stays the team filter |
| `resolveEntities` | `packages/ontology-read/` (new) |
| `POST /api/entities/resolve` | `api/src/routes/entities.ts` |
| `buildNessieResourcePath` derives from registry `path`; callers pass a reference | `packages/schemas/src/resource-links.ts` and its 7 call sites |
| Kind-literal ratchet with today's offenders allowlisted | root `eslint.config.js` |
| The three missing reverse indexes | one migration: `TaskBoardPlacement(boardId)`, `BoardSharedResource(pageId)`, `User(avatarAttachmentId)` |

**Deletes:** the parent-id arguments of `buildNessieResourcePath`.

**Gate:** the rules test; a property test over every registered kind — a
sibling-team reference resolves as missing, an unreadable one resolves as
missing, and the registry's `readable` and the kind's HTTP route agree on a
matrix of viewers; `pnpm lint`.

## Phase 1 — Links and the Related surface (L)

**Ships:** the Related panel on tickets, documents and customers; pills and
peeks; "Mentioned in" and "Presented in"; a document's tickets; a customer's
tickets. Agents get `related`; MCP gets `nessie_related` and resource reads.

| Work | Where |
| --- | --- |
| Link types for the edges A lists (40 foreign keys, the link tables) | `packages/ontology/src/links/` |
| `entity_links` table and writer | migration; `packages/ontology-read/src/links-store.ts` |
| Projectors, in the source's own write: message metadata references and mentions; wikilinks stay in `knowledge_page_links` and register as a `join` | the message write chokepoint (`agent-message.ts` and the human message service); `packages/knowledge/src/native-links.ts` |
| Backfill of existing message references as a claimed, resumable job | worker sweep with `withSweepLock` |
| `relatedEntities` and `GET /api/entities/:kind/:id/related` | `packages/ontology-read/`, `api/src/routes/entities.ts` |
| `EntityPill`, `EntityPeek`, `RelatedPanel`, `useOpenEntity` | `admin/src/components/primitives/`, `admin/src/navigation/` |
| Placements | ticket dialog, knowledge side panel (beside `BacklinksPanel`, which it absorbs), `CrmRecordDetail` |
| A person's page, if owner decision 1 stands | `/people/:userId` route and page; `IdentityTile` opens it |
| Structured references to things in messages and comments, projected to `entity_links` | the mention picker and the message and comment writers |
| Amend the admin architecture sentence | `docs/standards/admin/architecture.md` |
| New standard | `docs/standards/entity-references.md`, routed from `AGENTS.md` in one sentence |

**Deletes:** `BacklinksPanel` as a separate implementation; per-kind chips in
the placements touched.

**Gate:** per-hop authorization tests (an edge whose source is unreadable is
not shown; no traversal through an unreadable node); the edge sweep under two
workers; translations in every admin locale; Playwright screenshots of each
placement, before and after; nessie.works/docs section for Related.

## Phase 2 — One search (L)

**Ships:** global search as one request with one ranking; comments, custom
field values, files, calendar events and table rows become findable; agents'
`find` uses the same service people do.

| Work | Where |
| --- | --- |
| `searchEntities`, one fusion | `packages/ontology-read/`, `packages/retrieval/src/fusion.ts` |
| Candidate generators per kind, moved from their current homes | `api/src/services/message-search.ts`, `packages/team-admin/src/project-task-hybrid-search.ts`, `packages/knowledge/src/native-search-hybrid.ts`, `packages/runtime/src/agent-mail-search.ts` |
| Pickers (mention, link, assignee, record) call the same endpoint with a kind filter | `admin/src/components/` pickers |
| New generators | ticket comments, ticket field values, attachments by name and extracted text, `NessieCalendarEvent`, Tables (through `@nessie/team-data`), DeepCRM search |
| `GET /api/search` (single) and the admin's `useGlobalSearch` reduced to one read | `api/src/routes/search.ts`, `admin/src/facades/search/hooks.ts` |
| Agent `find`; `message_search` and `ticket_search` call the shared service | `worker/src/run/pa-tools/` |
| Fix: embed outside the transaction in automatic recall; bound version hydration in knowledge search; one `getSpace` per distinct space | `packages/memory/src/search.ts` (the embedding runs between its `BEGIN` and `COMMIT`), `packages/knowledge/src/native-search-hybrid.ts`, the `kb_search` wrapper |
| Lexical configuration experiment (`simple` plus always-fused vector arm) | measured on fixtures in several languages |

**Deletes:** three of the four fusion implementations; the client-side merge
of nine lists; client-side filtering of whole people and agent lists.

**Gate:** search quality fixtures with non-English, slang and misspelled
queries; restricted content never appears as a snippet (fail closed); p95
latency no worse than today's slowest single bucket; one request in the
network trace.

## Phase 3 — Context packs, generic reads, the harness (XL)

**Ships:** agents answer relational questions in fewer round trips; subject
wakes start with a pack; memories are about things.

| Work | Where |
| --- | --- |
| `contextPack` (baseline ranking) | `packages/ontology-read/src/context-pack.ts` |
| Pack at wake for ticket work, document triggers, internal events, structured references in a message | `worker/src/run/execute/run-setup.ts`, `prompt.ts` (volatile tail) |
| `find`, `open`, `related` always loaded | `packages/runtime/src/tool-catalog.ts` (the start set), `worker/src/run/pa-tools/` |
| Sink stamping after selection | `packages/runtime/src/consumed-source-sink.ts` callers; fix `attachment_list` and thought recall while there |
| Typed memory references (`aboutRefs`, beside the existing free-text `about`) and the "in play" recall arm | `packages/memory/src/consolidation-candidates.ts`, `consolidation-writes.ts`, `worker/src/run/execute/memory.ts`; a remember.ninja tranche |
| The evaluation harness | beside the agent-learning harness ([evals](../2026-11-03-agent-learning/evals.md)) |
| Experiments: personalised PageRank; the `act` runner | behind flags, in the harness only |

**Deletes:** ad hoc preloads the pack replaces; per-kind read tools from the
start set (they stay in the catalog until the gate says otherwise).

**Gate:** the ship gate under [Measurements](#measurements). A real
conversation with each affected agent, recorded in the PR
([agent conversation verification](../../standards/testing.md#agent-conversation-verification)).

## Phase 4 — The action registry (XL, by area)

**Ships:** one declaration per verb; the same argument names on every surface;
actions discoverable from a thing; parity gaps closed or written down as
deliberate.

| Work | Where |
| --- | --- |
| `defineAction`, `bindAction`, the wrapper | `packages/ontology/src/actions/`, `packages/ontology-read/src/act.ts` |
| Generators: builtin definition, MCP definition, catalog entry, approval membership, scope check | `packages/runtime/src/builtin-tools.ts`, `api/src/mcp/server.ts`, `worker/src/run/tool-catalog-adapter.ts`, `packages/runtime/src/builtin-approval-gates.ts` |
| Area migrations in the order in [actions](actions-and-events.md#migration-order) | `packages/runtime/src/builtin-*-tools.ts`, `api/src/mcp/tools/*.ts`, `worker/src/run/pa-tools/*.ts` |
| Routes import the action's input schema | `api/src/contracts/` |
| Grant and policy row migration where an id changes | one migration per area |
| Generated tool tables in the standards | a script checked by `pnpm lint` |

**Deletes:** hand-written `BuiltinToolDefinition` and `McpToolDefinition`
literals for each migrated area; `STRUCTURALLY_APPROVAL_GATED_TOOL_IDS`'s
hand-kept arrays; `requireScope` calls in migrated tools.

**Gate:** the tool-routing evaluation
([plan](../2026-11-24-tool-routing-evaluation.md)) shows no regression per
area on a frontier and a 4–8B model; a conversation check per area; the
literal count only falls.

## Phase 5 — Events, activity and decision records (L)

**Ships:** an Activity group and an Agent work group in Related; agents can
answer "what changed"; screens patch instead of refetch.

| Work | Where |
| --- | --- |
| `defineEvent`, `emit(tx)` | `packages/ontology/src/events/`, generalising `packages/schemas/src/internal-event-definition.ts` |
| `entity_events`, `entity_event_refs` | migration; retention per event type |
| Realtime payloads carry references only (still content-free); one shell subscriber that re-resolves cards | `packages/schemas/src/realtime-ws-event-map.ts`, `packages/runtime/src/realtime-durable-publish.ts`, `admin/src/facades/` (about two dozen files) |
| `entityHistory` and `related(history)` | `packages/ontology-read/` |
| Decision record on agent-executed writes | the action wrapper |
| Watches as one shape; existing triggers as presets | `packages/team-admin/src/trigger-create.ts` and the trigger standards |

**Deletes:** per-file realtime branches as each area migrates;
`agent.iteration`, which is published in one place and consumed nowhere.

**Gate:** multi-instance smoke (no duplicate activity rows, publish order is
commit order); readers ship one release before writers; an event never names a
thing its viewer cannot read; invalidation count in the admin falls and the
patch count rises, both reported in the PR.

## Phase 6 — Team-defined structure (L)

**Ships:** reference fields on tickets and in Tables; a table is a kind with
cards, search and Related; agents read every definition through one
`describe`.

| Work | Where |
| --- | --- |
| Property vocabulary and adapters | `packages/ontology/src/property-types.ts`; adapters in `packages/team-admin`, `packages/team-data`, the DeepCRM connector |
| Reference type for ticket fields and its projection | `TaskFieldDefinition` type enum (readers first), `packages/team-admin` field writer |
| Reference column kind, outbox and projector for Tables | `packages/team-data/src/catalog/`, worker |
| Tables as team object types | `packages/team-data/src/ontology/` |
| A calendar event may carry a reference to what it is about | `NessieCalendarEvent` (readers first), `packages/team-admin/src/nessie-calendars.ts` |
| Field values in ticket search | the ticket candidate generator |

**Gate:** a table reference edge survives a worker crash (outbox and sweep);
definition version pinning in a run; search finds a custom value;
nessie.works/docs sections for references in fields.

## Phase 7 — Alerts, favourites and attachments on references (M)

**Ships:** star anything; alerts open by reference; "where is this file used".

| Work | Where |
| --- | --- |
| `UserAlert`: generated `subject_kind`/`subject_id` columns computed from the 28 nullable subject columns, which keep their foreign keys (the two actor columns are untouched) | one migration; `packages/db/src/user-alerts.ts`, `user-alert-team.ts` |
| `getAlertLink` replaced by `openEntity` | `admin/src/facades/alerts/hooks.ts` |
| `Favorite.targetType` widened to registry kinds (readers first) | Prisma enum to text with a registry check in the writer |
| Attachment owner arms generated from the registry; a "used in" group | `packages/db/src/attachment-ownership.ts`, the attachment access service |

**Deletes:** `getAlertLink`'s per-kind table; the favourite target mapping.

**Gate:** alert delivery and team resolution unchanged on the existing suite;
no foreign key dropped.

## Measurements

### The harness

Built in Phase 3, reused by every later phase. It runs real agent
conversations on a seeded fixture team against the mock and real model lanes.

**Suites**, each including non-English, slang and misspelled inputs:

| Suite | Asks |
| --- | --- |
| Direct lookup | One thing by name or id |
| Related expansion | "Everything about this ticket / customer / document" |
| Cross-kind paths | Deal → conversation → promise; document → ticket → assignee |
| Change over time | "What changed since Monday", superseded facts, a plan that never happened |
| Private and restricted | The answer exists only in content the asker cannot read |
| Team isolation | The answer exists only in a sibling team |
| Unanswerable | Nothing supports an answer; the right reply says so |
| Revocation | Access removed between indexing and the question, and between two retrieval rounds |

**Arms**, all under the same grants and model:

1. Today's tools.
2. Hybrid search only.
3. Agent-driven lexical search over raw history (the ReFind shape).
4. `related` and packs with the baseline ranking.
5. The same with personalised PageRank.
6. Arm 4 with the `act` runner.

**Recorded per run:** correct and source-backed (deterministic check where one
exists, order-balanced judging otherwise), tool calls, all model requests
including helpers, input, cached and output tokens, SQL and remote call
counts, time to first visible reply, unauthorized items (must be zero).

**Models:** a frontier model and a 4–8B local model. A win on only one does
not pass.

### The ship gate

A pack or graph feature ships when arm 4 (or 5) beats arms 1, 2 and 3 on
correct, source-backed answers for the related, cross-kind and change suites,
is no worse on direct lookup and unanswerable, returns zero unauthorized
items, and does so at no more input tokens and no slower median visible reply
than arm 1. A win bought with a larger prompt or a larger reader does not
count.

### Standing numbers

Reported in each phase's PR against the baselines in the
[overview](overview.md#measurements-the-work-is-held-to): requests to open the
five screens F counted; global search request count; cache invalidations and
patches in the admin; hand-written tool literals remaining; kinds on the
ratchet allowlist; files touched by the phase's own "add a kind" or "add a
verb" exercise.

## Risks

| Risk | Mitigation |
| --- | --- |
| The registry becomes a second enforcement layer | It holds a reference to the existing predicate, never a restatement. A test asserts the route and the registry reach the same function. Lint forbids `packages/ontology-read` from querying a registered model except through its reader |
| Graph expansion leaks | Team filter in SQL, `readable` per hop, no traversal through unreadable nodes, re-check at materialisation, counts only of readable things, a zero-tolerance property test |
| Disclosure narrows replies needlessly | Stamp after selection; automatic packs use the room's audience, so they cannot be narrower than the room |
| `entity_links` drifts from its sources | Same-transaction projection, source-hash fence, sweep, and it is never read as an authority |
| Virtual edges are slow | Indexed far columns, fan-out caps, concurrent per-link queries, a 200-node candidate cap; measure before materialising anything |
| The abstraction outgrows its use | Each phase has a delete list and a fan-out measurement. A primitive with fewer than three users is removed. The kernel is eight primitives and stays eight |
| A registry file grows past 500 lines | One declaration per file, as internal events do |
| Small models do worse with generic tools | Per-kind tools stay in the catalog until the gate passes on a 4–8B model; shorter descriptors and one hop for small windows |
| Extra always-loaded tools cost tokens on every request | Very roughly 650–800 tokens for three (an extrapolation); the 8,192-token profile can keep `find` only |
| Blue-green overlap | New kinds, link types, enum members and realtime shapes ship readers one release before writers |
| DeepCRM or UOA is slow or down | External resolvers have their own timeout; a group reads "unavailable", never empty; no durable copy is kept |
| Identity links merge the wrong people | They merge nothing. Pending until confirmed, never cross-team, never a grant |
| Translations lag | Labels are keys from day one; `pnpm lint:translations` blocks |
| Outside MCP clients break | Existing tool names stay as aliases of action ids |
| The work is large | P0–P2 stand on their own: references, Related and one search are worth having even if P3–P7 never ship |

## Other repositories

| Repository | Needed for | What |
| --- | --- | --- |
| remember.ninja | Phase 3 | Accept and index `about` references and fact state on a record; rank by anchor |
| DeepCRM | Phases 1, 2, 6 | Nothing new is required: relations, search and field metadata are already on its MCP surface. A batch "resolve records by id" read would cut round trips |
| `executor/` submodule | Phase 4 | `RETAINED_IMPORT_TOOL_OPERATIONS` moves under `defineAction` or stays as the one external table the generators also accept |
| UOA | none | Identity and org structure stay where they are |

## What not to build

From the two literature reports
([C §8](research/c-literature-graph-retrieval-memory.md),
[D](research/d-literature-operational-ontologies.md#what-not-to-build)):

- A graph database, triple store or RDF master copy.
- OWL reasoning or an upper ontology in the request path.
- An LLM pipeline that extracts entities, relations or community summaries
  from Nessie's own content.
- Model-guided beam search at every hop.
- A separate context-graph or decision store; stored chain-of-thought.
- Self-rewriting memory graphs.
- Per-user graph snapshots or entitlement snapshots.
- Unbounded traversal; triples without source evidence.
- Universal EAV, or per-team DDL for routine fields.
- Free-form SQL or graph queries written by a model.
- Autonomous schema changes or entity merges.
- Full event sourcing.
- Permissions inferred from types, links or MCP annotations.
- A learned retrieval policy before the deterministic baselines are exhausted.

## Open questions the plan does not settle

1. **Edge weights.** One set of link weights across tickets, mail, CRM and
   finance, or per-purpose sets? Start with per-purpose tables in code and tune
   on the harness.
2. **Descriptor rendering for small models.** Rows, short sentences or
   key-value lines? Measured in Phase 3.
3. **Activity retention.** Per event type, to be set with the audit and
   privacy owners before Phase 5 writes anything.
4. **When a pending identity link may expand.** Default never; confirmed only.
5. **Whether community-style rollups are ever worth it** for a project or a
   customer with long history. Not before a measured query volume justifies
   the freshness cost.
6. **Finance.** Whether agents get action builtins at all is the Finance
   owner's decision; today the surface is MCP-only and a person posts.
