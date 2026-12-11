# Verbs and history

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

### One input schema per verb

```ts
// packages/team-admin/src/ticket-create-input.ts
export const ticketCreateInput = z.object({
  project: ref('project'),
  board: ref('board').optional(),
  parent: ref('ticket').optional(),
  title: z.string().min(1).max(300),
  assignee: ref(['person', 'agent']).optional(),
})
// intentional wire differences, tested:
export const ticketCreateAliases = {
  builtin: { parent: 'parentTicketId' },
  mcp: { parent: 'parentTaskId' },
}
```

- **One schema and one command.** The API reaches `createProjectTask` through
  `createHumanTask` (`api/src/services/tasks.ts`), which applies the caller's
  authority; the worker's builtin calls it from its own handler
  (`worker/src/run/pa-tools/tickets.ts`). The sweep first makes those one
  adapter in a package both import.
- **Each surface's argument schema is generated** from the shared input plus
  its alias table. A parity fixture fails when a field exists on one surface
  only. Old saved arguments keep parsing.
- **Descriptions, names, approval policy, result shape and retry behaviour stay
  per surface.** They are a public contract: saved clients, saved grants and
  configured policies depend on them
  ([S4](reviews/astra-adversarial-review.md)). A test checks that a
  description names only parameters that exist.

The honest count afterwards is one schema, one command and a description per
surface. `RETAINED_IMPORT_TOOL_OPERATIONS` already works this way, and the
`table_*` tools share one parser and command (`runTableTool`) while each
surface keeps its own declaration.

Out of scope: API-app operations (manifests), connector-projected tools such
as DeepCRM's (discovered, per-person authority) and retained import (a
separately pinned package).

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

### Order

Tickets, boards, labels and comments first: four schemas already disagree, and
the area has the most surfaces. Each further area — documents and
spreadsheets, calendar (one verb name with two backings), agents and triggers,
Clients, Finance — is a separate decision taken after looking at what the
ticket sweep actually removed. An area whose surfaces genuinely differ is
written down as out of scope before work starts.

Not in this plan: a generated tool definition beyond its arguments, category
losing its other jobs, discovery of actions by object, and an `act` runner.
Reasons are in [phases.md](phases.md#what-is-cut-and-what-would-bring-it-back).

## Events: not in this plan

Three vocabularies describe what happened: 3 typed internal events, 44
realtime events (the enum lists 45) and 313 audit actions, 319 with the
imported folder-sync ones ([E §1.3](research/e-actions-tools-events.md)). The
first draft proposed a `defineEvent` over all three, a shared `entity_events`
log, decision records and a single watch shape. All are cut:

- A declaration beside three vocabularies that stay is a fourth vocabulary.
  The internal-event catalogue shows the pattern: it works for the three
  events that opted in and never absorbed the others, because nothing made it.
- An event's occurrence, timing and roles can disclose a private relationship
  ([B4](reviews/astra-adversarial-review.md)), so a shared log needs a policy
  per event family before a row is written, and an erasure contract for an
  append-only table with actor ids. Neither exists.
- Realtime stays content-free and subject-id only
  ([ticket activity](../../standards/ticket-activity.md#realtime-is-content-free)).

What does ship is one fix and two reads: the realtime enum and typed map are
made to agree; and the history reads below.

## History reads

- An Activity group on a ticket and on a document, read from the owner's
  existing journal through its existing read contract: `TaskEvent`, and the
  knowledge change journal with the page's version list.
- The same two reads for agents, each taking the run's sink.
- Each states what it can answer and for how long. "Older than retention" is a
  distinct answer from "nothing happened", given only where saying so
  discloses nothing.
- Where a domain already answers its own history (Clients Tasks, call history)
  that reader stays the one used.

Nothing here reconstructs who needed to know at the time, or links an agent's
run to the things it changed as a view on those things.

## Time

No validity model is added. [A §5](research/a-domain-model.md) found one model
with an `effectiveFrom`/`effectiveTo` pair, three finance and payroll models
with effective and recorded or superseded dates, and Finance native events
with effective and known time; the rest answer different historical questions
from different journals. A date in a result is labelled as recorded, effective
or observed time, whichever it is.
