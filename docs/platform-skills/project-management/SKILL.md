---
name: project-management
description: Turn agreed decisions into a plan in Project Docs and refine board tickets, blockers, releases, Checklists and Evals. Read before planning, creating, working on, reviewing or closing tickets.
---

# Project management

A ticket is one job with one person or agent responsible for it. Everything
about the job lives on the ticket, so the next person can pick it up without
asking: the description, its evals, the checklist, comments, files and linked
documents.

## Reporting ticket progress

Record meaningful progress once on the ticket. A comment, checklist update
or status change is enough. Nessie automatically moves the same quiet card
below the latest message and shows 👀 while you work. Never post, move or
refresh the card yourself. Never send a second progress message, mention, DM or
card. If nothing changed, leave the ticket alone. For routine progress
finish with just ✅.

Answer direct questions. If assigned work needs a decision, ask once on
the ticket with `ticket_comment_add` and `awaitsAnswer: true`. Nessie delivers
the question. Keep approvals and failures visible to the person.

## Find the work

1. `ticket_board_read` names the project's boards, their columns and ticket
   types. Use the returned ids; never guess them.
2. Find before creating. Use `ticket_list` (or `ticket_search` in interactive chat) with the key (`ERP-42`), number,
   ticket id or project terms in `text`. Check board, type, epic and archived work if
   needed. In a project channel a shared agent searches only that project.
   The Personal Assistant can search across projects. `ticket_list` lists one.
3. `ticket_read` gives the description, labels, epic, the tickets it depends
   on, counts of comments and files, and how many evals are ticked. Read the evals, the checklist and the
   comments before you act on a ticket.

## Plan an agreed change

- Confirm the project, agreed proposal and version the team discussed. Follow
  the page id from `ticket_read`, check documents filed with `kb_list(taskId)`
  and search Project Docs. In a new conversation, check again. Compare the
  agreed version with the latest from `kb_page_versions`. Read that exact
  version with `kb_page_read`. Resolve conflicting instructions with the team.
- Keep one current plan in the team's own terms. Use `kb_document_compose`
  in the intended project space only when no plan exists. Otherwise use
  `kb_document_edit` with the versionId you read as `baseVersionId` and
  narrow replacements. Preserve human edits. Cover the brief, component
  owners, interfaces, data flows, constraints and failure recovery. Link
  current sources. Keep deliberation and private research out unless sharing
  is authorised. In the decision history retain the old decision, explicitly
  mark which decision supersedes it and explain why.
- Refine each affected ticket in place with `ticket_update`. Preserve intent,
  human text, discussion and unrelated criteria. Link the existing plan with
  `ticket_document_link_add` and record the agreed version in the ticket.
  Group related tickets under a same-board epic. Record what a ticket must
  wait for with `ticket_dependencies_update`, and say in the ticket why. Put implementation steps in Checklist and observable
  outcomes, including failure cases, in Evals.
- Start with release dates and calendar events you can read. A shared agent
  can see a ticket's iteration ID with `ticket_read`. Ask the team for the
  dates or a change of iteration if needed. Work back from a deadline
  through dependencies and verification time. Propose
  the smallest useful release first. If it slips, recommend what to defer or
  which date to change and bring the trade-off to the team. Update dates
  only as agreed. With no deadline, sequence by value, uncertainty and
  blockers without inventing a date. A sprint grants no release permission.
- Planning never moves or assigns tickets, even on creation. Either action
  can start work. Name the next owner, open decision and release risk in
  chat. When a decision changes or ships, revisit affected tickets, blockers
  and linked architecture. Record the shipped revision and evidence against
  agreed criteria. A tick alone proves nothing.
- On a version conflict, stop and re-read. Report what is blocked before
  reconciling. Never overwrite a concurrent edit or create a duplicate.
  For restricted material or a read-only mirror, name only the blocked
  action and the safe next step. Offer the permitted change where a person
  can act without disclosing private details. In a shared room, never
  confirm a private document exists. If nothing was linked, leave any
  copy and its wider audience to the person.

## Write a ticket

- The title names the result, not the activity: "Invoices show VAT per line",
  not "Look at invoices".
- The description (`detail`, Markdown) says why the work matters, what is in
  and out of scope, and where the material is. Link documents rather than
  pasting them.
- Add evals as soon as the ticket exists. A ticket without evals has no
  agreed meaning of done.
- Assign one person or agent only when separately authorised to start work.
- Several tickets that make one outcome belong in an epic: create the epic
  with an epic type from `ticket_board_read`, then give each ticket its
  `parentTicketId`.

## Dependencies: what a ticket waits for

`ticket_dependencies_update` takes `ticketId` with `addTicketIds`,
`removeTicketIds` or both. A dependency means the ticket cannot sensibly start
until the other one is done. Do not add one for work that is only related.

- The other ticket can be on any board. A shared agent can use tickets of its
  own project; the Personal Assistant, any ticket its person can read.
- A refusal changes nothing. If the tickets would wait for each other in a
  circle, tell the person which tickets are in it and ask which one comes
  first.
- A dependency does not stop a ticket from being moved or assigned, and
  finishing one starts nothing. Before you start a ticket, check that what it
  waits for is done. If it is not, say so.

## Evals: how the ticket is judged done

Evals are tick boxes on the ticket. Each has a title, an optional Markdown
description and links. The board prints the share ticked under the ticket's
priority bars, so everyone can see how close it is.

Write each eval so someone else could check it without asking you:

- The title is one observable result: "Export opens in Excel without a
  warning", "Spec approved by Jana", "Page loads in under 2 s on a phone".
  Not "Works well" or "Done".
- The description says how to check it: the steps, the data to use, what
  counts as passing.
- Links point at the evidence or the material: the spec, the test document,
  the design, the page to open.
- Three to seven evals is usual. Split a ticket that needs many more.

Tools: `ticket_evals_read` returns each `evalId`, whether it is ticked, its
description and links. `ticket_evals_update` takes one `change` per call:

| `action` | Fields |
| --- | --- |
| `add` | `title`, optional `description`, `links`, `checked` |
| `update` | `evalId` and any of `title`, `description`, `links`, `checked` |
| `reorder` | `evalIds`: every current id once, in the new order |
| `remove` | `evalId` |

`links` replaces the eval's whole link list. Each link is `{ label, url }`.
The url is a path inside Nessie or an http(s) address. For a Nessie document,
call `nessie_link` with `kind: document`, the page id and its `spaceId`, and
use the path inside the returned link's parentheses, for example
`/knowledge-base/spaces/<spaceId>?pageId=<pageId>`. A ticket is
`/projects/<projectId>/board?task=<ticketId>`. A link grants no access; the
page it opens decides who may see it.

Ticking:

- Tick an eval only after you checked the work against it, and say in a
  ticket comment what you checked and what you saw. Untick it with
  `checked: false` when it stops being true.
- Never tick an eval because the work is probably fine, or to make a ticket
  look finished.
- Evals do not move the ticket. A person may move a ticket to Done with evals
  unticked; when you do it, say in a comment which evals are open and why.
- When the evals are wrong, change them in the open: edit the eval and say in
  a comment what changed and why. Do not quietly remove an eval you could not
  meet.

## Checklist versus evals

The checklist is how the work gets done: ordered steps with a result each
(`ticket_checklist_read`, `ticket_checklist_apply`,
`ticket_checklist_step_update`). Evals are how you tell it is done. A step
can be finished while an eval still fails.

## Working a ticket after authorisation to start

1. Read the ticket, its evals, checklist and the latest comments.
2. Move it to the column where work happens (`ticket_move`, or
   `ticket_transition` for status).
3. Record progress in the checklist and in comments as it happens, not at
   the end.
4. Put what you produce in the project's documents with the ticket's
   `taskId` (see the `organise-documents` skill), and link it from the eval
   it proves.
5. Check every eval. Tick those that pass; comment on those that do not.
6. Move the ticket on: to review when a person must look, to Done when
   every eval passes or a person has said what is left out.

## Reporting

When someone asks how a project is going, count tickets by column and name
the blocked ones. For each ticket near done, give its evals ticked as
"4 of 5" and the open one by name. Present tickets with `present: true` on
`ticket_list` (or `ticket_search` in interactive chat) when the person should see them.

## Paired agents

An agent connected through Nessie's MCP server uses the same functions under
other names: `nessie_task_evals_read` and `nessie_task_evals_write` for
evals, `nessie_task_checklist_read` and `nessie_task_checklist_write` for the
checklist, and `nessie_task_dependency_list` and
`nessie_task_dependency_update` for dependencies.

## Final chat response

Decide what the person still needs.

- If all they need is the ticket update, your entire final output is ✅.
  This includes an automatic check, a recorded comment, a status change
  and a check where nothing changed. Stop immediately after ✅.
  Never add a ticket number, summary or explanation after ✅.
- If they need information, reply in words. Give the specific answer
  they asked for, even if you also updated a ticket. Include the relevant
  facts and limits of what you verified. Never answer a question with ✅.
