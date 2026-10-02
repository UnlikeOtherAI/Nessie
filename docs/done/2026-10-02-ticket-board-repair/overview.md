# Ticket board and checklist repair

## Table of Contents

- [Verification](verification.md)

## Required behavior

- A board displays an epic as an extended card containing its tickets. Children have one level of nesting and can be reordered inside the card.
- Epic header handles reorder whole projections up or down within their stage, including collapsed groups. Other stage projections, child statuses and sibling order remain unchanged. Ordinary moves and header order share ordered pool locks so parallel placement writes serialize.
- Dragging a standard ticket onto another standard ticket promotes the target to an epic and attaches the dragged ticket. Holding over the center previews grouping; card edges reorder. Dragging a child to another stage keeps its epic. Removing a ticket from an epic uses the existing Epic field or Remove action.
- Each epic is projected into every column containing its visible children. All headers refer to the same epic record. Each projection expands into draggable children or collapses to its title and a count; the state is remembered on the device. A child moving stage appears beneath that stage’s epic header, without changing sibling statuses.
- Low, medium, high and urgent priorities draw two, three, four and five bars using the existing color tokens everywhere.
- A ticket owns its Checklist. People with ticket access and agents with the corresponding ticket tools can administer it without an agent template. Private agent to-dos remain independent.
- Descriptions rest as a single-line excerpt and expand on activation. Rich formatting appears only during description editing. Comments use a plain composer, with an Attach menu offering file upload as a document or an attachment.
- Columns accept an optional emoji and show it wherever the column is named.

## Homes and doorways

| Capability | Home | In-context doorway |
| --- | --- | --- |
| Grouping and child order | Board cards and lines | Drag handle, center grouping preview, child order controls; epic detail list |
| Checklist | Ticket dialog Checklist tab | Every opened ticket; Checklist tools alongside ticket capabilities |
| Description and discussion | Ticket dialog | Description excerpt and plain comment composer |
| Files | Ticket Documents and Attachments sections | Attach beneath the comment composer |
| Column emoji | Board settings Columns | Existing column create/edit form |
| Priority | Ticket priority field | Shared marks on cards, lines and choices |

## Implementation boundaries

The existing epic type and `parentTaskId` remain the hierarchy. Sibling order is stored separately from board-column order. Grouping validates both tickets and writes promotion, parentage and sibling position in one transaction, using the existing ordered task-row locks followed by the project lock. Targets in another team or board, unreadable targets, closed targets and nested epics are refused. Failures leave the prior hierarchy intact.

Reads preserve the existing ticket visibility and disclosure predicates. The existing epic-filtered ticket search pages in sibling order with a matching cursor; the board and list use the same order. Filtered children retain a readable context epic. Grouping errors reset the preview and remain visible beside the board.

Checklist storage, authoring and operation definitions belong to the task domain. Existing task checklist contents and results survive the migration. Private `todo_*` stores and templates are not read by task checklist operations. Ticket entitlement remains the boundary for human and agent calls, and every writer uses the same domain service.

## Work and verification

Two isolated Sol branches own details/priority/column emoji and task checklists. The integration branch owns grouping and the final audit. Luna handles discovery. Kimix reviews the implementation plan before source changes.

Required checks include transaction rollback and concurrency, persisted ordering after reload, selected-team and disclosure refusals, task/agent checklist parity, all seven translations, headless Playwright at desktop and phone widths, keyboard alternatives and reduced motion. Use dedicated disposable databases and bounded Turbo builds. One integrated PR follows local verification; merge only after required checks pass.

## Review

Kimix approved the plan. Clarifications use the built-in Epic type (then first epic-role type), clear a promoted ticket’s sprint, reuse the ticket activity gate, preserve existing checklist contents, and use one canonical sibling order for reads and writes. The follow-up brief adds per-column epic projections with expanded and collapsed states. The verification chapter records delivery evidence.
