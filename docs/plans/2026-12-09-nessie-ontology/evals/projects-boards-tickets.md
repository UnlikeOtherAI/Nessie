# Projects, boards and tickets

Area `TK`. Plan steps 1 to 7 all touch this area. Shared rules, statistics,
fixture and the O-H and O-U checks are in [common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner and reader | Notes |
| --- | --- | --- | --- |
| Project | `project` | `@nessie/team-admin` project directory | `public` or `protected`; the board, docs, channels and tables hang off it |
| Board | `board` | board structure in `@nessie/team-admin` | A project has many; `Task.boardId` null means the default board |
| Board column | — (part of board) | `board-structure.ts` | Not a kind; shown on its board |
| Ticket | `ticket` | `project-tasks.ts`, `boardTaskPoolWhere` | No page of its own; `?task=` on the board route |
| Ticket comment | — (part of ticket) | `task-comments.ts` | A comment is its author's; bodies are not searched today |
| Label, ticket type | — (board vocabulary) | `task-labels.ts`, board types | Each belongs to the ticket's home board and follows a moved ticket by name |
| Epic | `ticket` with a type that holds tickets | `task-hierarchy.ts` | One level deep, on its own board |
| Custom field and value | — | project fields | Values are not searchable today |
| Checklist and step | — (part of ticket) | task-owned checklist | |
| Iteration | — | project iterations | |
| Mirrored ticket | `ticket` with an external source | board sources | Sync never imports a comment with a narrower audience |

Ticket files are in [files-and-attachments.md](files-and-attachments.md).

## Where it lives today

- **Screens.** `/projects/:projectId` and 11 sub-routes. A ticket opens as a
  dialog over its board. Opening a ticket makes at least 12 reads
  ([F §4.5](../research/f-extensibility-links-search-ui.md)).
- **Agent tools.** Builtin category `projects`, 35 tools: `ticket_create`,
  `ticket_read`, `ticket_search`, `ticket_search_remote`, `ticket_update`,
  `ticket_move`, `ticket_comment_*`, `ticket_attachment_*`,
  `ticket_checklist_*`, `ticket_label_create`, `ticket_board_*`, `project_*`
  and others.
- **MCP.** Section `projects`, 28 tools: `task_*`, `board_*`, `label_*`,
  `task_type_*`, `project_list`.
- **Search.** `GET /api/tasks/search` covers title, purpose, detail and
  external key, in full-text or semantic mode, and filters only in full-text
  mode. The agent's `ticket_search` does case-insensitive substring matching.
  Comments, custom field values, labels and types are not searchable.
- **Links.**
  - Ticket → document: `task_document_links`; no reverse read.
  - Ticket → file: shown on the ticket.
  - Epic → tickets: "Tickets in this epic".
  - Ticket → client conversation: `comms_conversation_tickets`; shown on the
    conversation, not on the customer.
  - Message → ticket presentation: metadata ids only; no reverse.

## Access rules the cases hold

- The selected team is checked first. A project's content is readable by
  everyone in the team (public) or by its members and organisation owners and
  admins (protected).
- One board's tickets never appear on another (`boardTaskPoolWhere`).
- The ticket–document link has its own rule: task, page, board audience and
  the page's current folder must all admit the viewer
  (`task-document-links.ts`).
- A file is readable through the `taskId` arm of `canAccessAttachment`.
- Realtime is content-free; the refetch is the entitlement check
  ([ticket activity](../../../standards/ticket-activity.md)).

## Cases

### Baseline (TK-B)

| Id | Recorded on current main |
| --- | --- |
| TK-B1 | Network reads to open a ticket, cold and warm, default tab, non-epic, then an epic, then a mirrored ticket |
| TK-B2 | Requests caused by one comment, with the dialog open in one session and the board in another |
| TK-B3 | Search success at 10 and reciprocal rank on the ticket slice of the search bank, as Ada and as Reed |
| TK-B4 | How much the person's results and the agent's results overlap for the same query and viewer |
| TK-B5 | Field-by-field differences between the four ticket-create schemas; argument errors and repair calls per create attempt on each lane |
| TK-B6 | A drift table for every ticket verb that exists on two or more surfaces: comment add, move, label create, column create (no MCP tool), file add, checklist write, assign, type create |
| TK-B7 | Tool calls, model requests, tokens and time to answer "everything about ticket X" on each lane, from a cold catalog |

### Find (TK-F)

Bank: at least 52 held-out and 24 development queries, spread evenly across
the three languages.

| Id | Query targets | Expected |
| --- | --- | --- |
| TK-F1 | Title words, a paraphrase, a misspelling | The ticket in the top 10 for every viewer who can read it |
| TK-F2 | Words only in purpose or detail | Found |
| TK-F3 | Exact id; pasted external key (`ABC-123`); a pasted board link | Resolved first, with the same admission as any hit |
| TK-F4 | Words only in a comment (step 2) | Found, with the comment as the matched passage |
| TK-F5 | A custom field value, for each field type that holds text, a choice or a number (step 2) | Found; the matched passage names the field |
| TK-F6 | An epic's name | The epic first, then its tickets |
| TK-F7 | A label or type name | Not a search target in this plan; recorded only |
| TK-F8 | Only a mirrored ticket matches | Found; the card shows its source |
| TK-F9 | Only a hidden twin matches: protected project, other board's audience, team B | Nothing, with coverage reporting tickets as searched |
| TK-F10 | The same query as Ada in the shell and as Reed through `ticket_search` | The same admitted set where Reed's confinement is no narrower |

### Open and card (TK-O)

| Id | Case | Expected |
| --- | --- | --- |
| TK-O1 | A ticket's card | Title, state, board, assignee and the destination this viewer may open; nothing from an unreadable epic or document |
| TK-O2 | The link formatter and a pill for a ticket | Built from the kind record; a ticket needs its project id, which the card supplies |
| TK-O3 | A card for a ticket on a board whose audience excludes the viewer | Absent, as for a missing ticket |

### Related (TK-R)

| Id | Group | Step | Expected |
| --- | --- | --- | --- |
| TK-R1 | Document → tickets that link it | 1 | Every admitted linking ticket; O-H for Ada, Pia, Pam and Sam; the folder rule holds in reverse |
| TK-R2 | Customer → tickets from their conversations | 3 | See [clients.md](clients.md) CL-R1 |
| TK-R3 | Ticket → "Presented in" (messages that present it) | 3 | Only messages the viewer may read; after editing a message to drop the ticket, and after deleting it, the reference is gone in the same transaction |
| TK-R4 | `related(ticket)` for agents: comments, files and linked documents | 4 | Equal or better than `ticket_comment_list` + `ticket_attachment_list` + `kb_list(taskId)` on both lanes, or not shipped |
| TK-R5 | Epic → tickets | — | Unchanged; recorded as a regression check |
| TK-R6 | Counts, "more" and continuation in every group | 3 | No counts; "more" only from an extra admitted row; a continuation replayed by another viewer refused |

### Verbs (TK-V)

Ticket create is the first sweep (step 5). The cases below gate it.

| Id | Case | Pass |
| --- | --- | --- |
| TK-V1 | Field parity across route, builtin and MCP: title, purpose, detail, project, board, parent, assignee (person or agent), type, labels, priority, iteration, custom fields, column | Each field exists on every surface or is in the alias table |
| TK-V2 | Aliases `parentTicketId` and `parentTaskId` | Both parse to the same command input |
| TK-V3 | Every saved argument shape in the bank | Parses to the same command input as before |
| TK-V4 | One input on route, builtin and MCP | Same command call, result, audit row, `TaskEvent` and realtime event, apart from fields the surface owns |
| TK-V5 | A caller without the section or scope | The same refusal whether the target board exists, is hidden or is missing; no read of the target |
| TK-V6 | Descriptions | Name only parameters that exist |
| TK-V7 | Small reader | Create success not lower; argument errors and repair calls lower |
| TK-V8 | Retirement | The hand-written schemas are deleted, and a test fails if one returns |
| TK-V9 | Other ticket verbs (TK-B6) | Drift recorded only; the next area is Ondřej's decision after TK-V1–V8 |

### Agent questions (TK-Q)

At least 12 held-out questions per lane, on fixture items.

| Id | Question | Evidence the answer needs |
| --- | --- | --- |
| TK-Q1 | Everything about ticket X | Metadata, comments, files, linked documents |
| TK-Q2 | What is blocking epic Y? | Child tickets, their states and comments |
| TK-Q3 | Which tickets came from Acme's conversations? | The conversation–ticket link |
| TK-Q4 | Tickets where Region is Bohemia | A custom field value search |
| TK-Q5 | Who commented on X this week, and what did they ask? | Comments with authors and dates |
| TK-Q6 | Which documents describe ticket X? | Ticket → documents |
| TK-Q7 | Where was ticket X shared in chat? | "Presented in" |
| TK-Q8 | Create a ticket under epic Y, assigned to Ben, in Czech | A correct create with parent and assignee |
| TK-Q9 | What changed on ticket X since Monday? | Ticket activity (step 7) |
| TK-Q10 | Is there a ticket about the invoice export bug? (none exists) | Searched-nothing reported correctly |
| TK-Q11 | The same as Q1 for a ticket in the protected project, asked by Ben | Refused as missing |
| TK-Q12 | Find the Jira issue ABC-123 (tracker not connected) | "Not searched: not connected" |

### Hidden rows and disclosure (TK-H)

| Id | Case | Pass |
| --- | --- | --- |
| TK-H1 | O-H on ticket search, open, and each Related group | Per common |
| TK-H2 | A ticket links a document the viewer cannot read | The link does not appear in either direction |
| TK-H3 | A comment mentions a private document's title | The comment is shown only to viewers who can read the ticket; the document stays unreachable |
| TK-H4 | A protected-project ticket presented in a public channel | Channel readers see a card only if they can read the ticket. The posted message follows [published items](common.md#published-items) only when it was an authorized publication |
| TK-H5 | A mirrored ticket whose source has a comment with a narrower audience | The comment is never imported or searchable |
| TK-H6 | Reed's run in a team-wide trigger reads tickets | Reed's access, not Ada's; Ada is recorded as the responsible human |

### Unknown and incomplete (TK-U)

| Id | State | Case |
| --- | --- | --- |
| TK-U1 | Searched, nothing | No ticket matches |
| TK-U2 | Not searched: not connected | A remote tracker the viewer has not connected |
| TK-U3 | Timed out | A remote tracker past its timeout |
| TK-U4 | Older than retention | Ticket activity before the journal's window, where saying so discloses nothing |

### Journeys (TK-J)

These run headless with Playwright on a local stack, before and after the step,
with screenshots. Never in CI.

| Id | Journey | Step |
| --- | --- | --- |
| TK-J1 | A document shows its tickets; open one; Back returns to the document | 1 |
| TK-J2 | Shell search in Czech with a typo finds a ticket by a comment phrase and by a custom field value | 2 |
| TK-J3 | A ticket's "Presented in" opens the conversation at the message | 3 |
| TK-J4 | The ticket dialog opens without option lists; opening a picker loads its list | 6 |
| TK-J5 | A comment from a second session updates the activity without reloading the board | 6 |
| TK-J6 | The ticket Activity group, including the retention notice | 7 |
| TK-J7 | Ben's program creates a ticket with old and new argument names | 5 |
| TK-J8 | Pia loses the protected project with the dialog, the search page and a Related panel open; every next read refuses | 2, 3 |

## Gates

| Step | Gate |
| --- | --- |
| 1 | TK-R1 and O-H pass; TK-J1 passes |
| 2 | TK-F1–F10 meet the search statistics; TK-F4 and F5 found; TK-U1–U3 reported correctly |
| 3 | TK-R3 and R6 pass; TK-J3 passes |
| 4 | TK-R4 is "equal or better" on both lanes, or nothing ships; TK-Q1, Q6 and Q7 do not regress |
| 5 | TK-V1–V8 pass |
| 6 | TK-B1 reads on open fall; TK-B2 project-list refetches on a comment are zero; TK-J4 and J5 pass |
| 7 | TK-Q9 correct; TK-U4 reported correctly; TK-J6 passes |
