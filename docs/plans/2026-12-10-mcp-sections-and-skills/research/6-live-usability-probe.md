# Live usability probe of the Nessie MCP

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

The read-only pass finished in 18 successful Nessie calls, 4 failed calls and about 6 `jq`/`grep` calls on saved payloads, in roughly 8 minutes. Two of the seven tasks fully succeeded.

## 1. Per-task results

| # | Task | Calls | Result | Biggest payload | Missing capability |
|---|---|---|---|---|---|
| 1 | Find the ontology epic and its children | 5 (`nessie_project_list`, `nessie_board_list`, `nessie_board_get`, plus the section list and `section_get`) | Success. The epic is `3e22d52f` "Ontology and discovery across Nessie". It has 4 children: `889c8799`, `3e1504ed`, `1fac0196`, `4070f23d`. | `nessie_board_get`, 1,241,056 chars (377 tasks, 28 epics, `truncated:false`) | Ticket search by title and type, or a `children` read for an epic |
| 2 | Documents linked to a child ticket | 2 (`nessie_task_get` on `889c8799`, `nessie_task_attachment_list` via the schema only, not run), plus a `jq` cross-check of `nessie_doc_list` | Partial. The native link is empty: 0 of 78 docs have a `taskId` equal to any child, and `task.attachments` is `[]`. The only route is Markdown URLs in the ticket description, which I parsed by eye. | `nessie_task_get`, about 7.5k chars | A "documents linked to this ticket" read, and a doc-to-ticket link write. Ticket `4070f23d` already reports the write gap. |
| 3 | Read "Ontology evals v2 — Index (ON1)" and find its versions | 3 (`nessie_space_list`, `nessie_doc_list`, `nessie_doc_get`) | Partial. Found `1bf4545c` and read it (about 11k chars). It has only `latestVersion` 1, `revision` 0 and `changeComment` null. The body names v1 (`88dec948`) as frozen. There is no tool to list versions or diff them. | `nessie_doc_list`, 142,123 chars | `nessie_doc_versions` and `nessie_doc_diff`, plus a way to search documents by title |
| 4 | Tickets mentioning "trigger" | 0 extra (reused the saved board file) | Partial. I got 48 matches, but only by filtering the 1.2 MB board dump with `jq`. A server-side search would have taken one call. | 1,241,056 chars | `nessie_task_search` with a query, status and parent filter |
| 5 | Agent triggers and who set them up | 2 (`nessie_agent_list`, `nessie_agent_triggers_list` for the CTO agent) | Partial. There are 14 agents. The CTO agent has 2 live triggers (event type and `ticket_changed`) with ids, timestamps and `lastFiredAt`. There is no creator field. | Triggers list, about 8k chars (most of it is full instruction text) | `createdBy`/`ownerUserId` on triggers, or an audit read |
| 6 | Cold-restart: latest decision and next-action owner | 3 (`nessie_task_comment_list` ×2, plus `nessie_doc_get`) | Partial. See "Task 6 findings" below. | `nessie_doc_get`, about 11k chars | Decision log or tag, `nextActionOwner`, and a "latest activity" read |
| 7 | Team calendar availability this week | 3 | Fail. `nessie_calendar_availability_get` returns only the caller's own hours: 5 working days and 0 time-off entries. `nessie_calendar_get` returned "You are not in this team." My first attempt with date-only values was rejected. | small | A team-wide availability read, and a clearer team-membership error |

**Task 6 findings.** The 6 comments I read, across two tickets (5 on `2fed169f`, 1 on the epic `3274f43b`), record handoffs and links, not a closed decision. The newest comment is the 17:10 UTC link list of the v2 protocols with the pending decisions D1–D9. The decision ticket `2fed169f` ("Review the three eval protocols and record the programme decision") is still in `inbox`. The ontology ticket says the next action is "after the reconvene, freeze banks and seed the fixture", owned by "Mac". The epic comment asks "Coordinator" to fold the document map into the epic description. `ownerName` and `assigneeName` are null on all three programme tickets, so no owner is machine-readable.

## 2. Top 10 friction points, ranked

1. **No ticket search or filter by title, parent or status.** `nessie_board_get` is the only enumeration, and it returns 1.24 MB for 377 tasks including full `detail` text. It is unusable inline and forced `jq` on a saved file.
2. **No document search.** `nessie_doc_list` returned 142 KB for 78 pages, each with a full `latestVersion` object. I found the Index only by filtering the list.
3. **Ticket-to-document links are empty or one-way.** `taskId` on a document is null for the programme docs, and there is no reverse read. The real links live as URLs in Markdown prose.
4. **No version history or diff tool for documents.** `nessie_sheet_versions` exists for spreadsheets only, so task 3's "what changed" cannot be answered. `revision:0` and `changeComment:null` tell nothing.
5. **No decision or next-owner structure.** Owner and assignee fields are null on all three programme tickets. A cold agent has to read 6 comments and infer.
6. **Trigger provenance is missing.** The trigger objects carry no creator, only `createdAt` and `updatedAt`. This is exactly what the permissions epic is about.
7. **Calendar reads are own-only or fail.** There is no team availability, and the `nessie_calendar_get` error is misleading for a caller who can use every other team tool.
8. **The section list is 73 KB.** It saves to a file and dumps all of Finance, Mail and Clients when you want the Projects and Docs routes. I had to `grep` it.
9. **The wrapper hides how to call tools.** I called `nessie_doc_get` and `nessie_task_comment_list` directly and got "No such tool". They must go through `nessie_tool_run_read`, which the earlier tool descriptions state but is easy to miss. Date arguments also need full date-times, and `nessie_calendar_get` rejected plain dates with only "Invalid datetime".
10. **Agent list and trigger payloads are bulky.** The agent list carries repeated 150-character `ownModel` strings, and trigger instructions are inlined in full. Neither supports field selection.

## 3. Smallest fixes

| # | Smallest fix |
|---|---|
| 1 | New `nessie_task_search` with `query`, `parentTaskId`, `status`, `projectId`, `limit` and `fields`. Add a `fields` argument to `nessie_board_get`, with a default that omits `detail`. |
| 2 | Add `query` to `nessie_doc_list`. Return `latestVersion` as just `{id, versionNumber, createdAt}`. |
| 3 | Add `linkedDocuments` and `linkedTickets` to `nessie_task_get` and `nessie_doc_get`. Plan step 1 already covers this. |
| 4 | Add `nessie_doc_versions` (list) and `nessie_doc_diff`. Populate `changeComment`. |
| 5 | Add `ownerUserId`/`nextActionOwner` as filled fields. Alternatively, a short skill telling agents to find the decision in the newest comment. |
| 6 | Add `createdByUserId`/`createdByAgentId` to trigger objects. |
| 7 | Add a team availability read that returns counts or free/busy per member. Make the team-membership error say which membership is missing. |
| 8 | Make `nessie_tool_section_list` accept a `section` argument. Ship an "Agent programme" skill that lists the route: project → default board → epic → comments → document map `95f6e559`. |
| 9 | Say "call through `nessie_tool_run_read`" in each tool's description, and accept date-only strings. |
| 10 | Add `fields`/`compact` to `nessie_agent_list` and `nessie_agent_triggers_list`. |

The cheapest single change with the largest effect is `nessie_task_search` plus compact responses. It would turn tasks 1 and 4 into one call each and shrink the largest payload from 1.2 MB to a few KB.

