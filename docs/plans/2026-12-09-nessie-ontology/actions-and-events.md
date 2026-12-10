# Actions and events: one declaration per verb, one per fact

Part of [the ontology proposal](overview.md). Evidence for "today" is
[research report E](research/e-actions-tools-events.md).

## Actions

### Today

- Roughly 430 builtin tools (`BuiltinToolDefinition`; 407–433 depending on how
  factory-made tools are counted) and over 500 MCP tools (`McpToolDefinition`;
  497 literal names plus templated ones); about 51 share a name.
- The shared function underneath is real for tickets, triggers and agents, but
  nothing checks it: no field on a tool names the function or the route it
  mirrors.
- Argument schemas are re-declared per surface. Ticket create has four, and
  they disagree.
- Effect has five vocabularies (`safe`; `read|write|delete`;
  `read|write|draft`; membership in `EFFECTFUL_TOOL_CATEGORY_IDS`;
  `safe_only|all`).
- Approval is declared on the definition, in a hand-kept union of 13 arrays
  (`STRUCTURALLY_APPROVAL_GATED_TOOL_IDS`), and in policy data.
- MCP scope is 166 `requireScope` calls inside `run` bodies.
- Parity gaps run both ways: Finance has 78 MCP tools and no builtin; board
  columns have a builtin and no MCP tool; within Clients, CRM, outreach and
  templates have builtins while channels, outbox, import and SMS are MCP-only.

### One declaration

```ts
// packages/ontology/src/actions/ticket-create.ts
export const ticketCreate = defineAction({
  id: 'ticket.create',
  titleKey: 'ontology.actions.ticket.create',
  summary: 'Create a ticket on a board.',
  target: 'ticket',                         // the object type it produces or changes
  input: z.object({
    project: ref('project'),
    board: ref('board').optional(),
    parent: ref('ticket').optional(),       // one name, on every surface
    title: z.string().min(1).max(300),
    assignee: ref(['person', 'agent']).optional(),
  }),
  output: z.object({ ticket: ref('ticket') }),
  effect: 'write',                          // read | write | delete
  reach: 'internal',                        // internal | external
  approval: 'none',                         // none | person | { policy: '…' }
  idempotency: 'key',                       // key | natural | none
  holders: { sharedAgent: true, personalAssistant: true, customerWake: false },
  mcp: { name: 'nessie_task_create', scope: 'projects' },
  category: 'tickets',                      // the picker's index, nothing more
  emits: ['ticket.created'],
})
```

The handler is bound in the owning package, exactly once:

```ts
// packages/team-admin/src/ontology/ticket-actions.ts
bindAction(ticketCreate, (ctx, input) => createTicketAs(ctx, toCreateTaskInput(input)))
```

`createTicketAs` is a name for something that is two things today: the API's
route and MCP tool reach `createProjectTask(prisma, …)` through
`createHumanTask` (`api/src/services/tasks.ts`), which applies the caller's
authority, while the worker's builtin calls `createProjectTask` from its own
handler (`worker/src/run/pa-tools/tickets.ts`). Binding an action means first
making those one adapter in a package both can import. That is real work per
area, and it is the part of this phase that removes drift.

### What is derived

| Derived artefact | Today | From the declaration |
| --- | --- | --- |
| Builtin tool definition and JSON parameters | Hand-written | Generated from `input`; references render as one `ref` shape |
| MCP tool definition, title, effect, output schema | Hand-written, separate vocabulary | Generated; `mcp.name` keeps the existing public name |
| MCP scope check | A call inside each `run` | Applied by the generated wrapper from `mcp.scope` |
| Catalog entry and its search text | Built from the builtin | Built from the action; searchable by `target` kind |
| Approval gate membership | A union of 13 arrays | `approval !== 'none'` |
| Effect ledger membership | Category membership | `effect` and `reach` |
| Which run may hold it | Five booleans plus event `toolCategories` | `holders`, plus an event's allowed action ids |
| Route input validation | Its own contract | The same `input` schema, imported |
| The standards' tables of tools | Written by hand, already stale (116 against 433) | Generated into the doc by a script the lint checks |
| Realtime, audit and activity rows | Written by each handler | Emitted by the wrapper from `emits` (see below) |

`RETAINED_IMPORT_TOOL_OPERATIONS` and the `table_*` tools already work this
way; this generalises them.

### What the wrapper enforces, every time

In order, on every surface:

1. Parse `input`. A reference field must name a registered kind.
2. Resolve every reference in the input under the caller's authority. One that
   does not resolve is refused with a typed error that names the field — the
   model gets "`parent` does not name a ticket you can read", not a 404.
3. Check the caller may hold the action (`holders`, the run's confinement, the
   MCP scope).
4. Check approval; open the card in the conversation the request came from
   ([approval gating](../../approval-gating-spec.md)).
5. Apply idempotency: with `key`, a repeated key returns the first outcome.
6. Call the bound handler, which runs the same access and business rules the
   route runs.
7. Emit the declared events inside the handler's transaction.
8. Return `output`, with references.

Steps 1–2 follow two results from the literature: compiling type declarations
into tools so constraints hold at call time
([Zhou et al. 2026](https://arxiv.org/abs/2602.03439)), and validating a
model-proposed plan deterministically with an explicit "unknown" outcome
([C §4.5](research/c-literature-graph-retrieval-memory.md)). Authorization stays in
step 6: the declaration describes; the handler decides.

### What category stops doing

Category does four jobs today: picker index, effect-ledger membership, catalog
capability and an event's unit of tool admission
([E §2.6](research/e-actions-tools-events.md)). After migration it does one:
it is where a person looks in the tool picker. Effect comes from `effect` and
`reach`, admission from action ids, and catalog grouping from `target`.

### Discovery by object

The catalog gains an object dimension. `open(ref, describe: true)` lists the
actions available on that thing for this caller. A model that has a ticket in
hand finds "assign", "move" and "comment" without a text search, which removes
the open-list-open-search walks the discovery plans recorded
([E §4](research/e-actions-tools-events.md)).

### Keeping the cache warm on writes

Each catalog load voids the provider's cached prefix. Two options, decided by
measurement in Phase 3:

| Option | Shape | Risk |
| --- | --- | --- |
| A. Load as today | The action's schema becomes a declared tool | A model request and a cache miss per load |
| B. `act` runner | One always-loaded tool: `act({ action, input })`; the schema is read as text through `open(describe)` | No provider-side schema constraint, so small models may malform arguments; the wrapper's typed errors and one repair round are the mitigation |

Nessie's own MCP server already uses shape B for outside agents: about 567
tools behind 7 gateway tools. Default: keep A until B holds accuracy on 4–8B
models.

### Migration order

| Order | Area | Why first |
| --- | --- | --- |
| 1 | Tickets, boards, labels, comments | Four schemas already disagree; the area has the most surfaces |
| 2 | Documents and spreadsheets | The twelve `sheet_*` builtins each have an MCP twin (MCP has a thirteenth, import) |
| 3 | Tables, retained import | Already table-driven; a mechanical move |
| 4 | Calendar | Same verb name with two backings (Nessie calendars over MCP, Google in the builtin) needs one action with a `calendar` reference |
| 5 | Agents, triggers | Shared function already exists |
| 6 | Clients | The largest and most uneven family: some areas on both surfaces, most MCP-only; person-only steps stay person-only ([paired agents](../../standards/paired-agents.md)) |
| 7 | Finance | A program prepares, the person posts; whether agents get builtins at all is the Finance owner's call |

Each area ends with its hand-written definitions deleted. A lint counts
remaining hand-written `BuiltinToolDefinition` and `McpToolDefinition`
literals; the count only goes down.

Saved grants and policies name builtin ids. Where an id changes, the same PR
migrates the rows and keeps the old id as an alias until the next release,
because an older replica still reads it during a blue-green swap.

## Events

### Today

Three vocabularies describe what happened, with no mapping between them
([E §1.3](research/e-actions-tools-events.md)):

| Vocabulary | Count | Consumer |
| --- | --- | --- |
| Internal events (`INTERNAL_EVENTS`) | 3 shipped | Agent triggers |
| Realtime events (`WsEventMap`) | 44 (the enum says 45) | Screens |
| Audit actions (`AuditActionSchema`) | 313 | The audit chain |

The admin holds 852 cache invalidations against 169 patches, and about two
dozen files each decide what an event means, because an event says
"something changed here" rather than "this thing changed"
([F §4.3](research/f-extensibility-links-search-ui.md)).

### One declaration

`defineEvent` generalises `defineInternalEvent`. It keeps every rule the
catalogue already enforces and adds references and derivations.

```ts
export const ticketAssigned = defineEvent({
  name: 'ticket.assigned',
  refs: {                               // qualified, OCEL-style: an event touches several things
    subject: 'ticket',
    assignee: ['person', 'agent'],
    container: 'project',
  },
  summarySchema: z.object({ previousAssignee: ref(['person', 'agent']).nullable() }),  // metadata only
  realtime: { scope: 'team' },                         // payload is references only
  audit: { action: 'task.assigned' },                  // the existing audit action it replaces
  activity: true,                                      // written to entity_events
  trigger: null,                                       // or the internal-event fields: scope, trust, wake limits, tool admission
})
```

| Derivation | Rule |
| --- | --- |
| Realtime | The payload carries references and nothing else. Realtime stays content-free — "Never put a comment body, filename, label name or type name in the payload"; "the client's refetch is the entitlement check" ([ticket activity](../../standards/ticket-activity.md#realtime-is-content-free)). The client re-resolves the cards it holds and invalidates detail reads by reference ([surfaces](surfaces.md#the-admin-data-layer)). The scope stays a fan-out address |
| Audit | One row with the registry's kind ids in `resourceType`. The hash chain is unchanged |
| Activity | One row in `entity_events` plus its reference rows |
| Trigger | Opt-in. An event becomes installable on an agent only when it declares the catalogue's fields: scope, trust, wake limits, tool admission ([internal events](../../standards/internal-events.md)). Nothing about that standard loosens |

`emit(tx, event)` is called by the action wrapper inside the transaction that
made the fact durable — the contract `fireInternalEvent(tx, …)` already has.
A new realtime kind must be inert to an older listener: ship readers first
([horizontal scaling](../../standards/horizontal-scaling/overview.md)).

The event set grows as actions migrate; nothing is back-filled by guesswork.
Existing realtime events and audit actions are mapped to event types in the
PR that migrates their action.

### Activity

```
entity_events        id bigserial, organization_id, team_id, event_type,
                     occurred_at, recorded_at, actor_kind, actor_id,
                     run_id?, action_id?, summary jsonb
entity_event_refs    event_id, role, kind, id
                     index (team_id, kind, id, occurred_at desc)
```

- **Metadata only.** The summary obeys the internal-event rule: no field that
  can carry free text. Content is read through `open`, under current access.
- **Not event sourcing.** State is not rebuilt from it. It answers "what
  happened around this, and when", which no agent tool can answer today
  ([B §3](research/b-retrieval-and-context.md)).
- **Read through `entityHistory(viewer, ref, window)`**: an event is returned
  only if the viewer can read its subject, and each referenced thing is
  resolved under the viewer's access, so an event never reveals a name the
  viewer could not otherwise see.
- **Retention is stated per event type**, and "the window is older than
  retention" is a distinct answer from "nothing happened".
- `TaskEvent`, the knowledge change journal and DeepCRM's own journal (read
  through its facade; Nessie stores none) stay the authorities for their own
  histories; `entityHistory` reads them through each
  kind's registered history reader where one exists, and from `entity_events`
  otherwise.

Surfaces: an Activity group in the Related panel; `related(ref, history: true)`
for agents; the `changes` purpose of a context pack.

### Watches

A person or an agent watching a thing today uses a different mechanism per
kind: CRM record watches, document triggers, ticket-changed triggers, rolling
watches. With events carrying references, a watch is one shape: "wake me on
these event types where this reference appears, optionally one hop out". The
existing mechanisms become presets over it, keeping their own quiet-window and
wake-limit rules.

## Decision records

The context-graph thesis has no independent evaluation behind it, but the gap
it names is visible in Nessie's own schema: when an agent acts, the
evidence it used, the rule it followed, who approved and what came of it are
recorded in different places and not linked
([D §2](research/d-literature-operational-ontologies.md)). Nessie already
holds most of it:

| Part | Already recorded in |
| --- | --- |
| What the run read | `ConsumedSourceSink` receipts, `RunBasisScope`, `run_context_evidence` |
| What it did | `ToolCall`, the effect ledger |
| Who approved | `ApprovalRequest`, the card answer |
| What came of it | The run's outcome, task events |

The action wrapper adds the links: each agent-executed write records
`run_id`, action id, input hash, the references it changed and the approval
id, as an `entity_events` row. That makes two things reachable:

- On a ticket, customer or document: **Agent work** — which runs touched it,
  what they did, on whose approval.
- For an agent: **precedent** — "the last three times this kind of request
  came in for this customer, this was done and approved by X", as a keyed read
  over references rather than a similarity search.

No model reasoning is stored, only inspectable inputs, the decision and the
outcome. No separate store.

## Time

Validity is not added schema-wide. [A §5](research/a-domain-model.md) found
one model with an `effectiveFrom`/`effectiveTo` pair, three finance and
payroll models with effective and recorded or superseded dates, and Finance
native events with effective and known time; the rest answer different
historical questions from different journals.

| Where | What is added |
| --- | --- |
| `entity_links` | `valid_from`, `valid_to`, `recorded_at`, `invalidated_at`, `state` |
| Memory facts | The same two timelines and three states |
| `entity_events` | `occurred_at` and `recorded_at` |
| Role links (assignee, owner, customer) | Validity where the source records it; otherwise the event log answers "who was it then" |
| Everything else | Unchanged. A date in a result is labelled as recorded, effective or observed time, whichever it is |

An "as of" answer is given only inside a history and retention guarantee. The
tool says which.
