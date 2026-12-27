---
name: nessie-work-docs-boards
description: >-
  Nessie documents, spreadsheets, team tables, file storage, folder sync,
  collaboration presence, live document streaming, project boards, tickets,
  epics, comments/labels/activity, workflow designer & classifier, document
  triggers, internal events, trigger visibility, task sets, and dashboards.
  Use before editing Docs, Boards/Tickets, Workflows, Triggers, Events,
  FileService, or Dashboards.
---

# Nessie Documents, Files, Boards, Workflows & Events

## Documents, files, spreadsheets & collaboration

- **File storage & accounting chokepoint:** All blob ops go through `@nessie/runtime` `FileService` with mandatory storage accounting; uploads stream, previewable uploads own a thumbnail, run context carries attachments through the same chokepoint, non-image content is read on demand via bounded `attachment_read` or PDF extraction, and chat viewers save accounted copies to Docs without moving attachments. Read [file storage](../../../docs/standards/file-storage.md) and [document extraction](../../../docs/standards/document-extraction.md).
- **Document actions & sharing:**
  - Bulk selection, ZIP downloads, move/delete: [bulk document actions](../../../docs/testing/documents-bulk-actions.md).
  - Right-click menus, Move to picker, two-question Delete: [documents context menu](../../../docs/testing/documents-context-menu.md).
  - Wireframe packages (`.wf.zip` import/export, private editing conversations): [wireframe packages](../../../docs/plans/2026-11-04-wireframe-packages.md).
  - Signed-in links & phone uploads: [mobile document actions](../../../docs/testing/mobile-document-actions.md).
  - Signed-out sharing, live eligibility & revocation: [document public links](../../../docs/standards/document-public-links.md).
  - Received file pills: [shared attachment viewer](../../../docs/testing/attachment-viewer.md).
  - Designing websites and wireframes with the Web Designer (live draft, Point & ask, undo): [design studio](../../../docs/standards/design-studio.md).
  - WebMCP & MCP editing: [document agent editing](../../../docs/standards/document-agent-editing.md).
- **Live document streaming:** Taps the model's own tool-call arguments; live lane never touches durable storage; editing is deltas, not rewrites. Read [live document streaming](../../../docs/standards/live-document-streaming.md).
- **Spreadsheets & team tables:** Per-page locking, canonical identity, engine migrations, import/export, agent resize/format/export, live publication (`test:spreadsheet-publication`) follow [spreadsheets](../../../docs/standards/spreadsheets.md). Tables, team databases, and `table_*` tools follow [team tables](../../../docs/standards/team-tables.md).
- **Collaboration presence:** Stateless layer for people and agents in documents/spreadsheets (`collab.*` lane events, `kb_page_presence`): read [collaboration presence](../../../docs/standards/collaboration-presence.md).
- **Folder sync:** Two-way mirror of every team document a private computer's owner can read (including sensitive/restricted), server as arbiter, every write revision-checked and receipted: read [folder sync](../../../docs/standards/folder-sync.md) and [focused gates](../../../docs/testing/folder-sync-verification.md#focused-gates).

## Boards, tickets, epics & activity

- **Boards & columns:** `Task.boardId` (`null` = project's default board) owns tickets; external sources pin one owning board; board creation/settings/`ticket_board_create` have no style option; removal requires explicit delete/archive/move ([board lifecycle](../../../docs/standards/board-lifecycle.md)). `boardTaskPoolWhere` isolates boards; `Task.status` is lifecycle truth; `TaskBoardPlacement` is resolved server-side by `resolveBoardPlacement` (`@nessie/team-admin`); administration uses `canModifyProject` / `requireProjectModifier`. Read [project boards overview](../../../docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/overview.md) and [boards as built](../../../docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/as-built.md) (optional column emoji).
- **Ticket types & epics:** Each board owns its types (copied by name/role on move); an epic's tickets are one level deep on the same board; `task-hierarchy.ts` alone writes `parentTaskId` under row + project locks; reads expose epics only to authorized readers. Read [ticket types and epics](../../../docs/standards/ticket-types-and-epics.md).
- **Ticket keys, dependencies & shared-team pictures:** Database triggers alone assign `Project.abbreviation` defaults and `Task.number`; keys (`ERP-42`) are built at read time and stored nowhere; `task-dependencies.ts` alone writes `task_dependencies` under the organisation's advisory lock and refuses circles; unreadable tickets are left out without a count. Read [ticket numbers and dependencies](../../../docs/standards/ticket-numbers-and-dependencies.md).
- **Comments, files, labels, checklists & activity:** One `@nessie/team-admin` function each across routes, MCP, and worker builtins; bytes enter via `POST /api/uploads` (`canAccessAttachment` `taskId` arm); file removal marks rather than deletes; labels belong to home board; ticket reads never create folders ([folder audit](../../../docs/testing/automatic-document-folders.md)). Read [ticket activity](../../../docs/standards/ticket-activity.md) (including [task-owned Checklist](../../../docs/standards/ticket-activity.md#task-owned-checklist) and [ticket evals](../../../docs/standards/ticket-activity.md#ticket-evals)), [history reads](../../../docs/standards/history-reads.md), and [sales workflow verification](../../../docs/testing/sales-agent-collaboration.md).
- **Ticket progress in chat:** Every agent records routine progress on the ticket once. Move the same card on journal updates, without a model call, push or unread count. Show 👀 only while the agent works and attribute comments to their visible authors in the newest-first Activity timeline. Only a question that needs a reply gets one. Keep the [project skill](../../../docs/platform-skills/project-management/SKILL.md), Projects guides and worker behaviour tests aligned.
- **Ticket workflows:** Project Manager configures assignment/column rules from Configure Board Settings; existing Computers grants govern machine access. Read [ticket work](../../../docs/standards/ticket-work.md) and [sponsored serial research](../../../docs/plans/2026-11-10-serial-board-research.md).
- **Stalled tickets:** One deterministic check (`readStalledTickets`) of tickets In progress feeds Overview, `ticket_list` `needsAttention` and the hourly check of live ticket work; it reads facts, never text. Read [stalled tickets](../../../docs/standards/ticket-stalls.md).
- **Project kickoff:** The `grill-me` interview, who runs it, when Overview and the lead agent offer it, and its idempotent start: read [project kickoff](../../../docs/standards/project-kickoff.md).

## Workflows, triggers, internal events, task sets & dashboards

- **Workflow designer & classifier:** World coordinates, bounded 40%–200% viewport, grouped step menu, confirmed Remove: read [workflow designer](../../../docs/standards/workflow-designer.md). `classify` step typed-question tree (one contract file, depth-first, never joins, nothing names model): read [workflow classifier](../../../docs/standards/workflow-classifier.md).
- **Document triggers:** Canonical version saves fire `onVersionCreated`, opening one quiet window per `(trigger, page)` with metadata-only review (`kb_page_diff` gates), never waking on the agent's own edits, pausing with a health reason if space access is lost. Read [document triggers](../../../docs/standards/document-triggers.md).
- **Internal events & GitHub issue triage:** Catalogue events fire inside the transaction that makes their fact durable, waking enabled `event` triggers once per dedupe key with bounded untrusted wakes and confined tool categories. Read [internal events](../../../docs/standards/internal-events.md) (including [connected GitHub issue triage](../../../docs/standards/internal-events.md#connected-github-issue-triage)) and [conversational GitHub issue triage gate](../../../docs/testing/focused-gates.md#conversational-github-issue-triage).
- **Trigger visibility & agent starts:** A trigger is private (owner's alone, runs act as them) or team-wide (runs act as agent): read [trigger visibility](../../../docs/standards/trigger-visibility.md). Independent agent starts require an admitted Trigger, verified responsible person, effect-time permission rechecks, and separate revocable grants for unattended personal-data publication: follow [agent starts and permissions](../../../docs/testing/agent-entry-permissions.md).
- **Rolling watch status:** Quiet recurring sweeps edit the watch's own status line in place instead of posting new messages: read [rolling watch status](../../../docs/standards/rolling-watch-status.md).
- **Sequential task sets:** Deterministic import, scheduling, and output; native tools share UI authority; configured Ollama search stays on selected executor. Read [task sets](../../../docs/standards/task-sets.md) and [task-set artifacts](../../../docs/standards/task-set-artifacts.md) (workbook previews, `kb_workbook_read` / `test:workbook-read`, `appendToSource`, `test:workbook-file`).
- **Dashboard Designer:** Shared workspaces, table source links, live deltas, schedules, and widgets follow [dashboard authoring](../../../docs/dashboard-designer.md), [source authority](../../../docs/dashboard-source-authority.md), and [dashboard widgets](../../../docs/standards/dashboard-widgets.md).
