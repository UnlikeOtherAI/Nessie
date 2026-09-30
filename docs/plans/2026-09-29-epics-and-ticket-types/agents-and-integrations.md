# Agents and integrations

Part of [epics and ticket types](overview.md).

## 6. Agents and integrations

"Reflected in the tools" is a test of reach: whatever a person can do to a
ticket's type or epic, an agent that may edit the ticket can do through the
same function (ticket activity → "The three agent surfaces mirror one
function"). Tool descriptions carry the rule. The `projects` category guide in
`tool-categories.ts` gains nothing, following the one-home-per-rule prompt
standard.

### 6.1 Personal Assistant and peer builtins

Definitions are in `packages/runtime/src/builtin-ticket-tools.ts` and runners
in `worker/src/run/pa-tools/`. `tickets.ts` is at the ceiling, so the new
formatting lives in a new `ticket-hierarchy-lines.ts`.

| Tool | Change |
|---|---|
| `ticket_create` (L75) | `typeId?`; `parentTicketId?`, described as *"an epic on the same board; the ticket becomes one of its tickets"*. |
| `ticket_update` (L81) | `typeId?` (null clears); `parentTicketId?` (null takes it out of its epic). A refusal comes back as its sentence, e.g. *"That ticket is not an epic, so it cannot hold tickets."* |
| `ticket_read` (L45) | Its output (`tickets.ts:116-144`) gains `Type: Bug`. A child gains `Epic: <title> (<id>)`. An epic gains `Tickets in this epic: 3 of 7 done` and its first 20 tickets as `ticketLine`s, from `searchProjectTasks({ parentTaskId })`, plus a line saying how many more there are and that `ticket_search` with `parentTicketId` lists them. |
| `ticket_search` (L27) | `typeId`, `isEpic`, `parentTicketId` filters, passed to `searchProjectTasks`. `ticket_list` (a project and a status over `listProjectTasks`) is not widened: searching is the filtered read. |
| `ticket_board_read` (L69), `project_structure_read` | `formatBoardStructureLines` names each board's types (`id`, name, `epic` when epic-role) under its columns, so the Designer, the Personal Assistant and a peer agent all learn a board's vocabulary in the read they already make. |
| `ticketLine` (`ticket-context.ts:264-269`) | Prefixes the type name, e.g. `[Bug] Login fails …`, so every list an agent reads says what each ticket is. |

- **Type administration is not a Personal Assistant tool.** Creating,
  renaming and deleting types is board administration. The labels plan made
  the same call: rename, recolour and delete are MCP-only among agents. A
  `project_operator` verb beside `ticket_board_column_create` is a follow-up,
  once the Designer is asked to set up a work system's types.
- **Peer and ticket-work runs need no new ids.** The new parameters ride the
  tools those runs already hold: `PEER_PROJECT_TOOL_IDS`
  (`run-tool-admission.ts:13-19`) and `TICKET_WORK_PROJECT_TOOL_IDS`
  (`ticket-work-setup.ts:49-53`). Their writes stamp `agent` origin and pass
  `assertProjectWriteDestination` as every ticket tool does.

### 6.2 Nessie MCP server

`api/src/mcp/tools/`:

- `nessie_task_create` (L265) and `nessie_task_update` (L309) take `typeId` and
  `parentTaskId`, with `boards_write`.
- `nessie_task_get` (L230) returns the detail record, `parent` and `progress`
  included.
- `nessie_board_get` (L198) returns `epics`, plus the board's `types`.
- A new `task-types.ts` adds `nessie_task_type_list`, `_create`, `_update` and
  `_delete`: `boards_read` for list, `boards_write` for the rest. They call the
  §4.1 functions and publish `board.updated` as the routes do. `_delete`
  requires `replacementTypeId` (null allowed), stated in its description.
- MCP tools carry no category ([tool-categories](../../standards/tool-categories.md)).

### 6.3 What an agent can no longer do by accident

A tool writes through `updateProjectTask` / `createProjectTask`, so H1–H8 hold
for agents exactly as for people. An agent cannot:

- make an epic a child;
- attach a ticket to a Bug;
- reach across boards.

An agent's `ticket_move` to another board's column (the only cross-board door
today) moves a child out of its epic and says so in its result. It refuses an
epic that holds tickets, naming the count (§4.2).

### 6.4 Ticket work — an epic never starts an agent

- **The problem today.** A board editor's session move into a start-work
  column starts work on *any* ticket. The decision reads the event's origin and
  columns, never the ticket's kind: `decidePickup`
  (`worker/src/control/ticket-trigger-decision.ts:121-133`). Moving an epic to
  *In progress* is how a team says the epic is under way, and it must not set
  a coding agent on the whole epic.
- **`decidePickup`.** It gains a fact, `event.ticketIsEpic`, loaded by
  `dispatchTicketEvent` (`ticket-trigger-dispatch.ts:234-315`) with the event's
  other facts. For an epic it returns `skip('pickup', 'epic_ticket')` after
  the origin rule, so a non-editor's move still reports as theirs.
- **Assign-on-pickup, before commit.** `resolvePickupAssignment` and
  `resolvePickupAssignmentForStatus` (`packages/team-admin/src/ticket-work-pickup.ts:37-152`,
  called from the move, create and transition writers) return no assignment
  for an epic. An epic is therefore never assigned to the trigger's agent by
  being moved.
- **The start re-asks.** `startTicketWork`
  (`worker/src/control/ticket-work.ts:91-187`) already re-reads the ticket's
  column under `lockTicketForWork` before it starts. It asks under the same
  lock whether the ticket is an epic, and skips with `epic_ticket` if so. A
  ticket made an epic between the decision and the start therefore still
  starts nothing.
- **The vocabulary.** `TicketTriggerSkipReasonSchema`
  (`packages/schemas/src/ticket-triggers.ts:195`) gains `epic_ticket`.
  `TICKET_TRIGGER_SKIP_SENTENCES` gains *"This is an epic, so work did not
  start. Move one of its tickets into the column instead."*, plus its
  translations wherever the admin words skip reasons. It is not a database
  CHECK, so it needs no migration (ticket-work → "The vocabularies").
- **Where the skip shows.** It is written as the one delivery row every
  decision writes, and it appears as the ticket's `lastSkip`, as every other
  skip does.
- **An epic's badge.** The column badge (*"Moving here starts work: <agent>"*)
  stays. The skip sentence is what an epic's mover reads.
- **What does not change:**
  - Follow wakes: an epic has no live work to follow.
  - A ticket that *becomes* an epic while an agent works on it keeps that
    work. The rule stops a start; it does not end work (§2 question 3 asks
    whether it should).
  - `type_changed` and `parent_changed` are not trigger event types.
- **The kickoff** (`ticket-work-kickoff.ts:192-210`) is unchanged. A child's
  agent learns its epic from `ticket_read` (§6.1). Quoting the epic's text into
  the kickoff would need the description-trust framing that ticket work
  applies to authors, and that is a follow-up with its own rules.

### 6.5 Board watchers

Unchanged. Watchers are told only of inbound source changes to status or
assignee (`board-source-apply.ts:43`), and v1 syncs neither a type nor a parent.

### 6.6 External board sources

**v1: type and epic are Nessie-only on a mirrored ticket, and sync never
touches them.**

- `applyInboundItem` (`board-source-apply.ts:176-379`) writes named columns
  and never `typeId` or `parentTaskId`, so a person's choice survives every
  sync. This is the rule Nessie-only labels already follow.
- Nothing goes upstream: `updateProjectTask`'s write-back sends labels, title,
  description and due date only (`project-task-update.ts:135-156`).
- A DB-backed test pins both directions.

**What the providers hold today** (why this is a separate phase, not a mapping
row):

| Provider | Type | Parent / children | Today |
|---|---|---|---|
| Jira | `issuetype`, requested (`http.ts:38-40`), with a `hierarchyLevel` (1 = epic, −1 = sub-task) | `parent`, not requested; JQL `project = "<key>"` | The type lands in a project **custom field "Type"** (`adapter.ts:266`) as the raw name. Epics and sub-tasks import as flat tickets. |
| GitHub | Organisation issue types (`issueType`) | Sub-issues (`parent`), any depth | Neither read (`normalise.ts:24-39`). |
| Linear | None (labels and label groups) | `parent` issue, any depth | Not read (`queries.ts:3-19`). |
| Trello | None | None | — |

**Phase C** (§7.1) gets its own short design pass before code, answering:

- **Source-owned types.** `TaskType.sourceId`/`externalId` in its own
  migration, and `ContainerDescription.types` listed first-class. This is the
  labels move, where labels stopped being a custom field. A
  `native:type` mapping target, with Jira `hierarchyLevel ≥ 1` → epic role.
- **The Jira "Type" field.** Existing Jira sources keep their custom "Type"
  field and any board filter on it (`BoardFilterSchema.field`) until a person
  remaps. The attach flow stops creating it. `fields.issuetype` keeps being
  emitted so fingerprints do not move, as `fields.labels` was.
- **Parents under H2–H4.** A provider parent maps only when the parent is
  mirrored on the same board and its type has the epic role.
  - A Jira epic's `parent` children map cleanly.
  - A Jira sub-task (parent: a story) and a GitHub or Linear sub-issue tree
    deeper than one level keep no Nessie parent and show the provider key.
    Whether a Linear or GitHub parent with sub-issues should become an epic is
    a product call for that pass.
- **Write-back.** None for type or epic unless that pass decides otherwise per
  provider.

Until Phase C, a Jira-mirrored ticket can show Jira's "Type" as a custom-field
chip beside Nessie's own type. The dialog labels the custom field with its
source, as every mapped field is labelled.

### 6.7 Cross-organisation board sharing

- **State today.** The recipient projection is specified but not wired: no
  route calls `resolveResourceAccess`
  (`packages/team-admin/src/resource-share-authority.ts:280-453`).
- **H4 already satisfies the sharing plan.** The plan requires that
  "cross-board parent/child rows/labels/counts are absent"
  (`docs/done/2026-09-19-cross-organisation-sharing/product-and-scope.md`) and that
  related ids, parent tasks included, are constrained (`architecture.md:254`).
  A parent is always on its child's board, so a shared board's tree is whole
  and never points outside the share.
- **Types.** A board's types are part of the board, like its columns and
  labels, so they need no per-type allowlist in `BoardSharePublication`.
  `epics` summaries are computed over the shared board's own pool.
- **What the wiring PR must carry.** `type`, `parentTaskId`, `epics` and
  `progress` in its recipient projection. When the recipient cannot read part
  of the pool, `progress` is counted over what the recipient can read. This is
  recorded in that plan's delivery chapter in the same PR as this one (§7.5).

### 6.8 Search, embeddings, everything else

- **Search.** `searchProjectTasks` gains the three filters (§4.4). They are
  full-text only. Semantic search (`searchProjectTasksHybrid`) takes no
  filters, so a semantic request naming one is refused. `ticket_search`
  already calls `searchProjectTasks`.
- **Embeddings.** Unchanged. The projected text is still title, purpose and
  detail.
- **Task Sets** (`TaskSet*`), **checklists** (`TaskChecklist`),
  **`OutcomeJob`** and run delegation are not touched:
  - a Task Set item's task is projectless;
  - a checklist is the steps *inside* one ticket, while an epic gathers
    tickets;
  - `spawn_subtask` and delegation create projectless tasks and never set a
    parent.

  None of them is converted into the others.
- **Board watchers, iteration insights, burndown.** No code changes. An epic
  is never in an iteration (H8), so its own points never join a sprint's
  total or its burndown beside the points of its tickets.
