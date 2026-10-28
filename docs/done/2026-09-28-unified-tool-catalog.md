# Unified tool catalog and context loading

## Contract

An execution owns one catalog assembled from authoritative builtin, connector,
executor, and route-specific tool definitions after the ordinary availability and
authorization filters. Every admitted operation belongs to one capability. A
bounded brief for each available capability is visible at the start of model
work. The agent may ask one `tool_catalog` gateway to list capabilities, open a
complete capability guide, load exact operation descriptors, or release them.
Discovery and loading never grant authority. Each real call still passes its
existing authorization, approval, effect, disclosure, and dispatch gates.

The active projection is a single execution-scoped snapshot: revision, loaded
operation IDs, instructions, exact descriptors, and measured schema size. The
same snapshot is used for context admission, compaction, and the provider call.
Selection is bounded by serialized descriptor bytes and token estimate; an
oversized operation returns coherent narrowing choices. Failed loads leave the
snapshot unchanged. Loaded operations retain stable name order and stay present
until explicitly released or an availability/authorization refresh removes
them. Crash checkpoints carry selected IDs; a replacement worker restores only
IDs still admitted by freshly resolved policy and definitions. Parent and child
agents have separate snapshots.
Checkpoints and recorded gateway receipts also carry the catalog revision; a
changed descriptor set invalidates old selections, so a same-named operation
with new parameters must be opened and loaded again.

## Entry-point coverage checklist

- [x] Main worker loop: builtins, MCP connectors, executor and local-machine
  operations, including coding sessions, terminals, browser controls, and
  reviewed local programs. Program tools are discovered from daemon pages,
  given source/schema-bound names, and selected as exact provider declarations;
  `executor_mcp_tools` and `executor_mcp_call` remain internal transport.
- [x] Delegated agent loop and constrained history lookup.
- [x] Ticket-set search and processing inference.
- [x] Designer prompts and tool calls.
- [x] Live voice provider declarations and calls.
- [x] Utility-only inference uses an empty projection of the same contract.
- [x] Checkpoint replay, revocation, descriptor revisions, and schema-token
  accounting use the exact active projection.
- [x] Complete builtin and dynamic capability membership is checked in tests.
- [x] Documentation and formerly separate loaders are removed or updated.

Capability IDs and operation IDs are structural choices made by the model.
There is no content-based query ranking, keyword recognition, or implicit
promotion. A model must inspect relevant guides and available operations before
it concludes that an action is unavailable. Guides describe activities,
prerequisites, examples, and meaningful limits without repeating loaded JSON
schemas in transcript results.

Temporary context sessions are explicit operation selections over this same
catalog, including connector and local-computer operations. They restrict the
set available for discovery and dispatch; they do not grant operations that the
normal builtin registry, requester entitlement, policy, or per-call gates deny.

Gemini Live setup declarations are fixed for a socket. A `tool_catalog` load
persists selected IDs under the voice session, sends the gateway result, then
reconnects with a fresh setup and the session resumption handle. The web and
native clients consume the same server revision and declarations. Credential
rotation, call budget, result idempotency, and end/interruption remain attached
to the existing voice session. They wait for a new resumable handle after all
tool responses, because a handle captured during a function call can lose that
exchange. See the [Live WebSockets API reference](https://ai.google.dev/api/live)
for the setup/resumption protocol.

## Directory and guide integrity (2026-09-30)

List/open pagination is complete only when `nextCursor` is null. Open results
label callable entries `operation`, selectable bundles `group` with `groupId`,
and instructional guide parts `reference`. A reference is never an executable
operation. Dynamic add/drop rebuilds the gateway capability directory as well
as its revision; a batch is validated atomically, including the projected active
schema budget, before any operation is installed. Inventory tests walk every
page and load each admitted builtin for ordinary, personal-assistant, agent-
designer and dashboard-designer personas. Workflow authoring schemas enumerate
the canonical executable step types and validation errors retain actionable
issues; internal checklists use to-do tools rather than invented workflow steps.

Structural selection errors now return bounded, typed namespace recovery
metadata from that same current projection. Exact operation IDs supplied as
groups point to an explicit `load`; references point to `open`. Unknown filters
return a correctable refusal with paginated authorized children rather than a
successful empty search. Refusals never activate schemas, and metadata they
expose feeds the existing disclosure sink independently of success. The current
error contract is in [operation discovery](../standards/personal-assistant-tools.md#discover-operations).
