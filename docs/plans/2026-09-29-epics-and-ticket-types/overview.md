# Epics and ticket types

**Date:** 2026-09-29 · **Status:** built. Ticket types shipped in #1008
(wave A, with #1009 on a phone) and epics in #1019 (wave B); §9 records where
the build differs from these chapters. Phase C (§6.6) is still to design. Reviewed by kimix (§8); §2's questions proceed on
their defaults. The rules are now
[ticket types and epics](../../standards/ticket-types-and-epics.md).

**Owning surfaces:**

- Board → Settings → **Types** (`/projects/:projectId/boards/:boardId/settings?tab=types`)
- the ticket dialog (`?task=`)
- the board's new **List** view (`/projects/:projectId/board?view=list`)

**Builds on:**

- [project boards](../2026-09-05-project-boards-external-sources-and-custom-fields/overview.md)
  — read its [as-built](../2026-09-05-project-boards-external-sources-and-custom-fields/as-built.md) first
- [ticket comments, attachments and labels](../2026-09-21-ticket-comments-attachments-labels/overview.md)
- [ticket activity](../../standards/ticket-activity.md)
- [ticket work](../../standards/ticket-work.md)
- [board lifecycle](../../standards/board-lifecycle.md)

This is the document the implementers build from, in waves, without
re-deriving decisions. Each chapter is authoritative for its own area; this
page is the map, the decision table and the open questions. Section numbers
are stable across chapters.

## Table of Contents

- **[Data model](data-model.md)** — §3. `TaskType`, the two `Task` columns,
  the eight hierarchy rules and the lock that keeps them, the migrations, the
  wire shapes.
- **[Services and API](services-and-api.md)** — §4. The two new
  `@nessie/team-admin` modules, every ticket writer's change, routes and gates,
  reads, history and realtime.
- **[UI](ui.md)** — §5. The type mark, Board → Settings → Types, the dialog's
  Type and Epic fields and *Tickets in this epic*, cards and lines, the List
  view's tree, the type filter, strings and doorways.
- **[Agents and integrations](agents-and-integrations.md)** — §6. Personal
  Assistant, peer and MCP tools; the ticket-work epic skip; board sources now
  and in Phase C; cross-organisation sharing; search.
- **[Delivery](delivery.md)** — §7. Three pull requests, their waves and
  exclusive file lists, gates, tests, browser suites, documents, and risks with
  their defaults.

## 0. What was asked, and what is true today

Ondrej, in his words:

> *"Introduce the concept of epics, which means we need to have parent tickets
> that will wrap tickets underneath. They're going to have to be indented a
> little bit and we're going to have to be able to collapse or open the epics
> themselves in list mode. It kind of reminds me of a tree mode. … The epics
> pretty much need to be tickets, like normal tickets with all the normal
> things, but we need to be able to specify that they are epics. I also want
> to, with this, introduce other types or multiple types, like bugs and new
> feature, but those need to be definable in the configuration of a board."*

Established by reading the code:

- **T1 — The parent link exists, and nothing uses it.**
  - `Task.parentTaskId` with the `TaskHierarchy` self-relation, `onDelete:
    SetNull` (`api/prisma/schema.prisma:5876, 5900-5901`). It has no index.
  - The only writer ever was the phase-1 spawn runtime: `524470d75` on
    2026-04-08, removed by `a36ad0912` on 2026-04-14.
  - It is projected (`packages/schemas/src/task-records.ts:37`,
    `packages/team-admin/src/project-task-records.ts:158`). No route, tool,
    adapter or screen writes or shows it, and `ticket_read` leaves it out.
- **T2 — There is no ticket type.** The one near thing is Jira's `issuetype`,
  which lands in a project custom `select` field named *Type*
  (`packages/board-source-jira/src/adapter.ts:266`, `normalise.ts:239`). A
  board can filter on one select field (`BoardFilterSchema.field`), with no
  editor.
- **T3 — Labels are the precedent for a board's own vocabulary.**
  - `TaskLabel` is board-owned, unique by normalised name, and pinned to its
    board's project by a composite FK.
  - It follows a moved ticket by name, creating the label when it is missing
    (`rehomeTaskLabels`). Board removal re-homes it (`rehomeBoardLabels`).
  - It is managed in Board → Settings → Labels behind `requireProjectModifier`,
    and its changes publish `board.updated`.
  - Ondrej chose board scope for labels on 2026-09-21.
- **T4 — The board has no list.**
  - Its two views, `cards` and `lines` (`kanban/board-view.ts:8`, `?view=`),
    both draw kanban columns. *Lines* is one line per card inside a column.
  - The Backlog tab is a sprint list whose rows open no dialog.
  - Nothing on the board collapses. `SidebarMenu` is the navy column's menu
    and serves six menus only.
  - The board read is capped at 500 cards, a scrum board is narrowed to the
    active iteration, and filters are client-side (`?assignee=`).
- **T5 — Every ticket write already takes its project row's lock, after its
  own row.**
  - An `UPDATE` locks the ticket's row.
  - Then the `tasks_protect_archived_board` trigger locks
    `projects … FOR UPDATE`, on every insert, update and delete
    (`20260927120000_board_lifecycle`).
  - `protect_archived_board_structure` freezes an archived board's columns,
    labels and watchers.
- **T6 — Seven writers, and no per-ticket delete.**
  - The writers are `createProjectTask`, `updateProjectTask`,
    `moveProjectTaskToColumn`, `transitionProjectTask`, `assignProjectTask`,
    `archiveProjectDoneTasks` and `removeBoard`.
  - A ticket changes board only through a column move to another board's
    column. That is reachable from `ticket_move` and `nessie_task_move`; the
    board UI offers only its own columns.
  - The move decides "changed board" on raw ids
    (`project-task-move.ts:210`), which is true for a null-`boardId` ticket
    moving within its own default board.
- **T7 — Ticket work starts on any ticket.** `decidePickup`
  (`worker/src/control/ticket-trigger-decision.ts:121-133`) and the pre-commit
  `resolvePickupAssignment` (`ticket-work-pickup.ts:37-152`) never ask what
  the ticket is. Moving an epic into a start-work column would set the agent
  on the whole epic.
- **T8 — The agent surfaces know neither concept.** That covers the Personal
  Assistant and peer `ticket_*` builtins (`builtin-ticket-tools.ts`,
  `worker/src/run/pa-tools/`) and the MCP `nessie_board_*` / `nessie_task_*`
  tools.
- **T9 — No source reads a hierarchy.** Jira's JQL imports epics and
  sub-tasks as flat tickets, and GitHub sub-issues and Linear parents are
  never read (§6.6).

## 1. Decisions at a glance

| Question | Decision | Rejected | Why |
|---|---|---|---|
| What an epic is | An ordinary ticket whose **type has the `epic` role**. Nothing else about it differs. | A separate Epic model; an `isEpic` flag | "Normal tickets with all the normal things." A flag beside a type would be two answers to "what is this ticket". |
| Where the link lives | The existing `Task.parentTaskId`, now indexed, with a not-self CHECK | A join table | One parent per ticket is the requirement, and the column is there, unused (T1). |
| Depth | **One level**: an epic holds tickets, an epic has no parent, a child holds nothing (H2, H3) | Sub-tasks; arbitrary depth | What was asked. It keeps the tree, the invariants and the pickers simple, and the column allows depth later. |
| Where types live | **Per board**: `TaskType`, a sibling of `TaskLabel`. Every active board is seeded with Bug, Feature and Epic. | Project-scoped like custom fields; organisation-wide | "Definable in the configuration of a board", and Ondrej's own answer for labels (T3). |
| Type or custom field | A first-class `Task.typeId` | A `select` field named Type | The platform acts on the epic role (the tree, H2–H6, the pickup skip). A field option has no role, fields are project-scoped, and labels made this same move. |
| Changing what a type does | `role` is **immutable** after creation | Editable role | A flip would strand an epic's tickets or make a child an epic. This is the precedent of a field's `type`. |
| Untyped tickets | Allowed: `typeId` null reads as *No type*. There is **no default type** and no backfill. | A seeded *Task* type that every ticket gets | Every board-unaware writer (runs, triggers, mail) would have to learn types, and a *Task* chip on every card answers nothing. §2 question 2. |
| Tree boundary | Parent and children **share a home board** (H4) | Cross-board epics | "One board's work never appears on another" (`boardTaskPoolWhere`). It also satisfies the sharing plan's "no cross-board parent rows" by construction (§6.7). |
| Moving | A child moved to another board **leaves its epic**, recorded. An epic that holds tickets is **refused**. A type **follows by name and role**, created when missing. | Carry an epic's tickets along; drop the type | The move stays one ticket's move, and nothing is lost silently. The labels rule is extended by role so an epic stays an epic. §2 question 4. |
| An epic's status | Its own, set by people. Progress is shown as *done / total*. | Derived from its tickets | Status is the lifecycle truth that the worker and ticket work read. A status change nobody made would write a `column_entered` that starts or ends work. |
| Epics and ticket work | A pickup **skips an epic** (`epic_ticket`) and never assigns one on pickup | Treat an epic like any ticket; a per-trigger type filter | Moving an epic to *In progress* means "under way", not "agent, do all of this". A type filter reopens the one-pickup-per-column rule, so it is a follow-up. |
| Epics and sprints | An epic is **in no iteration** (H8) | Epics in sprints, their points counted | Its points would count its tickets' work twice. Raised by the review; §2 question 5. |
| Where the tree lives | A new third board view, **List** (`?view=list`): the whole board as one list, each epic's tickets indented under it, collapsible | A tree inside *Lines*, per column; the Backlog | In Cards and Lines an epic's tickets sit in other columns than the epic, so a tree only reads as one list. §2 question 1. |
| Collapse memory | Per device, per board, in `localStorage`; every epic starts expanded | The URL; the server | The `agent-conversations-expanded` precedent. Nobody shares a collapse state. |
| How a type looks | An **icon from a closed set of twelve**, a hex colour (data) and a name, drawn only by `TaskTypeMark` | Colour only; emoji | Colour cannot be the only signal. The icon library is closed, and one mark means no look-alikes (Rule zero §4). |
| Reads for children and pickers | The **one human ticket search**, given `isEpic`, `parentTaskId` and `typeId` filters and an optional query | A new children endpoint | One entitled, disclosure-filtered read, not a second visibility rule. |
| Agents | Tools call the same functions with the same refusals. Type administration is **MCP-only** among agents. The epic skip covers their moves too. | The Personal Assistant managing types | Board administration is the settings page's, as the labels plan decided. |
| External sources | v1: a mirrored ticket's type and epic are **Nessie-only**, and sync never touches them. **Phase C** maps Jira, GitHub and Linear. | Map in v1 | Provider hierarchies are deeper and differently shaped (§6.6), and a mapping row cannot hide that. |
| Delivery | **Two pull requests**, each reachable end to end: *types*, then *epics*. Sources come later as C. | Server first, UI later | Rule zero: a capability ships with its surface. |

## 2. Open questions for Ondrej

Each question has the default the plan proceeds on, so none of them blocks PR A.

1. **Is the List view what you meant by "list mode"?** Today the board has
   Cards and *Lines*, and Lines is still the kanban with one-line cards (T4).
   The plan adds a third view, **List**, and keeps Lines. The alternative is
   to draw the tree inside Lines' columns, with an epic header repeated in
   every column that holds one of its tickets. *Default: a new List view, with
   Lines unchanged. Say if Lines should be renamed (e.g. "Compact") or
   replaced by List.*
2. **Should every new ticket get a type?** *Default: no.* A new ticket is
   *No type* unless someone picks one, and the seeds are Bug, Feature and
   Epic. The alternative seeds *Task* as each board's default type and gives
   it to every new ticket, including those agents, triggers and mail create.
3. **Should a ticket that *becomes* an epic end the agent work already on it?**
   *Default: no.* The epic rule only stops new work from starting. Related: a
   "break this epic down" agent would need an opt-in on the trigger later.
4. **Should moving an epic to another board carry its tickets?** *Default:
   refuse while it holds tickets.* Only agent and MCP tools move tickets across
   boards today, and they can move the tickets first. Carrying them is a
   bounded addition if wanted.
5. **Do epics belong in sprints?** *Default, changed by the review: no (H8).*
   An epic's own points would count its tickets' work twice in the same
   sprint, and an epic that spans sprints distorts each sprint's scope. So an
   epic stays out of iterations. Making a sprint's ticket an epic takes it
   out of its sprint, and on a scrum board an epic shows through its tickets,
   the List view and the Backlog. The alternative (epics in sprints, with
   their points counted) is a smaller build but reports the wrong totals.
6. **Are Bug, Feature and Epic the right seed set?**

## 8. Review

**kimix (Kimi K3 through Codex, 2026-09-29).** A command-driven review: 32
numbered checks against the code, with 33 findings. Its verdict was
*implementable in substance; approve with changes*.

**Verified against the code** (every cited line checked out):

- the parent column and its April writer (`524470d75` / `a36ad0912`);
- both archived-board triggers and their lock;
- the raw board comparison at `project-task-move.ts:210`;
- `decidePickup` and the three `resolvePickupAssignment` call sites;
- the labels re-home precedent and the three board creators;
- Jira's *Type* custom field;
- the sharing plan's "no cross-board parent rows" rule, which H4 satisfies by
  construction;
- `BOARD_VIEWS`, `TABS` and the `max-lines` rule.

It also confirmed four design properties:

- **No new deadlock.** The lock order (row, then project) introduces no new
  deadlock pair with ticket work, sync or removal.
- **The migration cannot fail** on projectless, archived or null-board rows.
- **No unguarded writer re-boards a ticket.** Nothing outside the move, removal
  and default materialisation changes an existing ticket's board.
- **The CHECK is safe.** No April link can be a self-link.

**Changed by the review:**

- **The search chain is named** (§4.4). The pickers reuse `GET /api/tasks/search`
  → `searchTasksForUser` → `searchProjectTasks`. The route today forwards only
  text and page, so it now forwards the filters. The filters are full-text
  only, and a semantic request naming one is refused.
- **The viewer rule is named** (§4.1, §4.4). It is `canUserReadRunDerivedRecord`,
  which lives in the API's `listBoardTasksForUser`, not in
  `@nessie/team-admin`. It is passed to `listEpicSummaries` as an `isReadable`
  callback, as `searchProjectTasks` already takes one.
- **One remedy for archived April links** (§3.4 step 4). There is no trigger
  bypass. A link projects only when it names a readable epic of the child's
  own board, and removal's *move* clears links that leave the pool, so a stale
  link is inert on every read.
- **Epics stay out of sprints** (H8, §2 question 5). An epic's points would
  count its tickets' work twice.
- **Two tests pinned.** One for the default board changing under a tree, one
  for removal's *move* with a stale link. The T5 lock-order wording was
  tightened.

**Checked and rejected:**

- *"Inbound sync re-boards existing tickets"* (its check 24). `applyInboundItem`
  updates with `base`, which carries no `boardId`. The local `boardId` at
  `board-source-apply.ts:285-298` only reads the ticket's board for events and
  labels. kimix withdrew this itself at its check 29.
- *"`GET /api/tasks/search` does not reach `searchProjectTasks`."* It does,
  through `searchTasksForUser` (`api/src/services/tasks.ts:126-167`). The real
  gap was the filters the route drops, and that is fixed above.

**Found while writing and verifying, before the review reported:**

- hierarchy writes lock the ticket row *before* the project row, which is the
  order every task `UPDATE` already takes;
- an unreadable epic's id never reaches a reader;
- new record fields default, so an older API replica mid-deploy and a board
  snapshot restored from the read cache still parse;
- the Create menu's dialog reads the destination board's types and epics;
- the work start re-asks, under the work lock, whether the ticket is an epic.

## 9. As built

Both waves were built as §3–§7 describe, with these differences. Where they
and a chapter disagree, the code and the standard win.

Ticket types (#1008, #1009):

- **The board's type filter is a header menu, not a listbox** (§5.6, #1009).
  As a pinned control beside the assignee filter, it squeezed the board's
  name on a 390 px phone to "M…". It is now a `kind: 'menu'` header action
  (`board-type-filter-action.ts`):
  - on a desktop, a button naming what the board is narrowed to, drawn
    selected while it narrows;
  - on a phone, folded into More.

  `TaskTypeMenu` now serves only the dialog's Type field.
- **A board change is decided on the resolved home board, under the ticket's
  row lock** (`lockTaskHomeBoard`, §4.2). Writing a default-board ticket's
  board id is kept separate from moving it between boards.
- **Delete waits for a chosen replacement, *No type* included** (§5.2). A
  type with no tickets needs none.
- **Smaller changes.** `LabelColorPicker` became `ColorSwatchPicker`, and the
  label and type routes share `board-route-gate.ts`. The enums keep Prisma's
  names (`TaskTypeRole`, `TaskTypeSystemKey`), and the type record carries
  `boardId`.

Epics (#1019):

- **The lock takes the named epic's row too** (§3.3). Two real connections
  held at the project row found a deadlock the review's check missed: an
  attach took the ticket's row and the project, then the link's foreign-key
  check asked for a share lock on the epic's row — held `FOR UPDATE` by a type
  change or a move of that epic, which waited on the project (`40P01`). A
  hierarchy write now locks the ticket's row and the epic's, in id order,
  before the project (`lockTaskHierarchyRows`, `lockTaskRowsThenProject`); the
  races and a lock-order test pin it.
- **A ticket row in *Tickets in this epic* shows its status, not its column**
  (§5.3). The rows come from the one ticket search, which carries no
  placement; the column is a tap away in the ticket's dialog.
- **The Epic field is not drawn on a board with no epic type** (§5.3), as the
  Type field's options are the board's own.
- **The type settings read counts `epicsHoldingTickets`** for an epic type, so
  the delete dialog offers only epic types before anything is sent (§5.2).
- **The `created` event names the `parentTaskId`** a ticket was made in, and a
  hierarchy refusal names its field in `details` as well as `field` (§4.5).
- **Browser suites.** The task-dialog suite's `epic` and `child` scenarios run
  over their own page (`epics.html`, `epics-run.mjs`), because the dialog
  fixture sits at the file-length cap; `project-usability/epics.mjs` is a
  standalone runner (`test:e2e:epics`) with its own server lifecycle, which the
  manual `ci.mjs` runs after project-usability.
- **Found on the way.** The ticket dialog created nothing for a caller that
  passes no `onCreated` — the board's New task, the Backlog's, and an epic's
  *Add ticket* — because `onCreated?.(await …)` short-circuits its argument
  (a regression on main since 2026-09-27); the dialog now awaits the create on
  its own. The same commits landed on main first, as #1013. *Tickets in this epic* squeezed a title to nothing at 390 px; its
  actions now wrap under the title.

