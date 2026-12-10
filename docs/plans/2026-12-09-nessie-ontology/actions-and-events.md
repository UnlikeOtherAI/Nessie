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
  mcp: { name: 'nessie_task_create', scopes: (input) => ['boards_write'] },  // a scope, not a section; may depend on input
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

`RETAINED_IMPORT_TOOL_OPERATIONS` already works this way. The `table_*` tools
share one parser and command (`runTableTool`) while each surface keeps its own
argument declaration, description, conditional scopes and limits — which is
the realistic first step for most areas.

### What stays per surface

A tool's name, arguments, output shape, description, approval policy and retry
behaviour are a public contract: saved client arguments, saved grants and
configured policies depend on them, and catalog descriptions tuned for a model
are behaviour, not decoration ([S4](reviews/astra-adversarial-review.md)). So:

- **Share the command and the parser first.** One owning function and one
  input schema per verb, imported by each surface's adapter. That removes the
  drift (`parentTicketId` against `parentTaskId`) without touching a wire
  contract.
- **Generate a surface's definition only where its semantics already match**
  and a version of the public input and output is kept. An alias of a name is
  not enough: the old arguments must still parse.
- **Leave three families out of any ratchet**: API-app operations (manifests),
  connector-projected tools such as DeepCRM's (discovered, per-person
  authority) and retained import (a separately pinned package).
- **Events are emitted by the domain's own transaction**, not appended by a
  wrapper after the handler has committed. For an effect outside Nessie, use
  an upstream idempotency key and reconciliation.

### What the wrapper enforces, every time

In order, on every surface. Nothing that depends on whether a thing exists
happens before the caller is known to be allowed to use the operation
([B5](reviews/astra-adversarial-review.md)):

1. Parse `input` for shape only.
2. **Gate the caller**: may this run or connection hold the action (`holders`,
   the run's confinement), is the connection bound to a team, does it hold the
   section and the scopes this input needs. Scopes can depend on the input: a
   table import needs write scope and, when it reads a document, document read
   scope too. A refusal here does no lookup and names no field.
3. Hand over to the owner's command, which admits each target under the
   caller's authority, exactly as the route does. A reference that is not
   admitted is refused with the owner's own answer for "missing".
4. Check approval; open the card in the conversation the request came from,
   with its recipient and expiry
   ([approval gating](../../approval-gating-spec.md)). Sealed continuations
   and the original approver's semantics are unchanged.
5. Apply idempotency: the key is bound to principal, team, action and an input
   digest; releasing a saved output re-checks authority.
6. Run the command in its own transaction, which emits its events.
7. Return the output with references, projected for this caller.

Steps 1 and 3 follow two results from the literature: compiling type
declarations into tools so constraints hold at call time
([Zhou et al. 2026](https://arxiv.org/abs/2602.03439)), and validating a
model-proposed plan deterministically with an explicit "unknown" outcome
([C §4.5](research/c-literature-graph-retrieval-memory.md)). The declaration
describes; the owner decides.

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

Nessie's own MCP server already uses shape B for outside agents: over 500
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

Saved grants and policies name builtin ids, and saved clients send the
arguments they were built against. Where an id or an argument changes, the
old form keeps parsing — a versioned input, not only a name alias — the same
PR migrates the rows, and readers ship one release before writers, because an
older replica still reads the old form during a blue-green swap.

## Events

### Today

Three vocabularies describe what happened, with no mapping between them
([E §1.3](research/e-actions-tools-events.md)):

| Vocabulary | Count | Consumer |
| --- | --- | --- |
| Internal events (`INTERNAL_EVENTS`) | 3 shipped | Agent triggers |
| Realtime events (`WsEventMap`) | 44 (the enum says 45) | Screens |
| Audit actions (`AuditActionSchema`) | 313 inline, 319 with six imported folder-sync actions | The audit chain |

The admin holds 852 cache invalidations against 169 patches, and about two
dozen files each decide what an event means, because an event says
"something changed here" rather than "this thing changed"
([F §4.3](research/f-extensibility-links-search-ui.md)).

### One event declaration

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
  audit: { action: 'task.assigned' },                  // a new audit action; none exists for assignment today
  activity: true,                                      // written to entity_events
  trigger: null,                                       // or the internal-event fields: scope, trust, wake limits, tool admission
})
```

| Derivation | Rule |
| --- | --- |
| Realtime | The payload carries the subject's id and nothing else, as today — never the other roles, which would disclose a relationship to every socket on the scope. Realtime stays content-free — "Never put a comment body, filename, label name or type name in the payload"; "the client's refetch is the entitlement check" ([ticket activity](../../standards/ticket-activity.md#realtime-is-content-free)). The client re-resolves the cards it holds and invalidates detail reads by reference ([surfaces](surfaces.md#the-admin-data-layer)). The scope stays a fan-out address |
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

**Deferred until each event family has a disclosure policy.** The first draft
admitted a history row when its subject was readable and filtered the other
references. That leaks ([B4](reviews/astra-adversarial-review.md)): the fact
that something was assigned, its time, the actor, a "previous assignee" in the
summary, a page boundary or "older than retention" can each reveal a private
act with every other name removed.

What ships first is a read, not a store:

- `entityHistory(viewer, ref, window, sink)` reads the **owner's existing
  journal** through the owner's existing read contract — `TaskEvent` for a
  ticket, the knowledge change journal for a document, DeepCRM's own journal
  through its facade (Nessie stores none). Where a domain already answers its
  own history (Clients Tasks, call history) that reader is the one used.
- Each owner states what it can answer and for how long; "the window is older
  than retention" is a distinct answer from "nothing happened", and is given
  only where saying so discloses nothing.

A shared `entity_events` table is added only for an event type that has all of:

1. **An occurrence policy**: who may learn that the event happened at all, and
   separately who may learn each role and each summary field, applied before
   counts, cursors, wake scheduling, publication and replay.
2. **A producer inside the domain's transaction**, including producers that are
   not tool calls: folder sync's two-way writes, source sync, local and remote
   mutation retries.
3. **A retention and erasure contract**: what is removed when an entity is
   deleted, a member is removed, a team is archived or a memory is forgotten;
   who owns that; and what audit retention, if any, is kept separately. An
   append-only log with actor ids is personal data, and retention by event
   type cannot remove one person's rows.

```
entity_events        id bigserial, organization_id, team_id, event_type,
                     occurred_at, recorded_at, actor_kind, actor_id,
                     run_id?, action_id?, summary jsonb
entity_event_refs    event_id, team_id, occurred_at, role, kind, id
                     index (team_id, kind, id, occurred_at desc)
```

The summary obeys the internal-event rule: no field that can carry free text.
It is not event sourcing, and it replaces no owner journal.

Surfaces, once a family qualifies: an Activity group in the Related panel;
`related(ref, history: true)` for agents; the `changes` purpose of a context
pack.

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
outcome. No separate store. Reading a decision record admits the run, the
approval and each piece of evidence separately; being able to read the ticket
it touched is not enough.

## Time

Validity is not added schema-wide. [A §5](research/a-domain-model.md) found
one model with an `effectiveFrom`/`effectiveTo` pair, three finance and
payroll models with effective and recorded or superseded dates, and Finance
native events with effective and known time; the rest answer different
historical questions from different journals.

| Where | What is added |
| --- | --- |
| `entity_links` | `recorded_at` only. An edge is replaced with its source's new version and deleted with its source |
| Memory facts | When it held and when it was learned, and pending, confirmed or invalidated, mapped onto the memory service's existing promotion and rejection states |
| `entity_events`, where a family qualifies | `occurred_at` and `recorded_at` |
| Role links (assignee, owner, customer) | Validity where the source records it; otherwise the event log answers "who was it then" |
| Everything else | Unchanged. A date in a result is labelled as recorded, effective or observed time, whichever it is |

An "as of" answer is given only inside a history and retention guarantee. The
tool says which.
