# MCP section audit, part A: work, documents, agents and the rest

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

The ten sections hold 160 tools between them. The common weakness is discovery: most sections let an agent get or list by id but give it no search, no filters and no paging, and ids rarely lead on to the next kind of thing. Live calls used team `cmrs7h6tz0005s61g7ocb1qi6`, and only ids, counts and sizes are recorded here.

## Per-section tables

Counts are read/write/delete. They come from the live `nessie_tool_section_list` call and the source files, except documents, where read vs write for the `nessie_sheet_*` page tools is inferred from `SHEET_READ_TOOL_IDS` at `api/src/mcp/tools/spreadsheet-access.ts:240`. Calendar has 14 listed tools, so `nessie_calendar_time_zone_set` (`calendar.ts:111`) is defined but not in the live list.

### projects (28 tools: 11/12/5)

| Aspect | Finding |
|---|---|
| Kinds | project, board, column, ticket, epic, comment, attachment, checklist, label, ticket type, assignee |
| Present | project list with a name filter (`projects.ts:30`); board list; board get; ticket get, create, update, move, delete; comments (cursor paging, `task-activity.ts:147`); attachments; checklist; labels; types. All have full CRUD. |
| Missing vs builtins | There is no ticket search or list-with-filters. Builtins `ticket_list`, `ticket_search` and `ticket_search_remote` are in `packages/runtime/src/builtin-ticket-tools.ts`. Also missing: `ticket_transition`, `ticket_archive_done`, `ticket_iteration_set`, `ticket_fields_read`, `ticket_people_read`, board create, column create/update, iterations, and any task-to-document link tool. |
| Size and shape | `nessie_board_get` is capped at 500 tasks (`BOARD_TASK_LIMIT`, `packages/schemas/src/boards.ts:162`). It has no paging, filter or field selection, only a `truncated` flag (`boards.ts:260`). Live call on the default board of the first project: 377 tasks, 1.24 MB. About 600 KB of that is `detail` (largest 9 KB). Another 460 KB is per-task metadata of about 1.2 KB each (`fieldValues`, `origin`, `type`, 17 null fields). |
| Ids and links | `nessie_board_list` returns column ids, which `nessie_task_move` needs, but no task counts. `task_get` returns `parentTaskId` and `commentCount`. It returns no linked documents, no run/conversation, and no URL to the ticket. |
| Description quality | Good: `nessie_label_list` says a ticket's labels come from its own board and to use those ids as `labelIds` on create/update. Weak: `nessie_task_checklist_read` is "Checklist: read a task's own title, ordered steps… Requires the task's entitlement." It names no related tool. `nessie_board_get` gives no warning about its size. |

### documents (30 tools: 12/17/1)

| Aspect | Finding |
|---|---|
| Kinds | space, folder/page (document, file, wireframe package, spreadsheet), public link, version, published state |
| Present | `nessie_space_list` (limit 50, `documents.ts:149`); `nessie_doc_list`; `nessie_doc_get`; create and update (with `expectedRevision`); file and source read/update; wireframe package read/edit; publish request; public links; spreadsheet range reads and writes; `nessie_sheet_versions`; import and export |
| Missing vs builtins | There is no document search. Builtin `kb_search` does hybrid semantic and keyword search. Also missing: `kb_page_diff`, comments (`kb_comments_list`, `kb_comment_add`), `kb_folder_create`, move/rename/delete, `kb_page_presence`, and any text-document version history. Only spreadsheets have versions. `nessie_doc_get` returns only the latest version. |
| Size and shape | `nessie_doc_list` takes only `spaceId` and returns the whole tree with no paging (`documents.ts:164`). Live call on one project space: 79 pages, 119 KB (about 1.5 KB per page). `nessie_doc_get` returns the full body with no length control. Spreadsheet reads are bounded (10,000 cells, `nessie_sheet_read_range`). |
| Ids and links | Pages carry `taskId`, `projectId`, `spaceId`, `parentPageId` and `childPageIds` (live call). But nothing takes a `taskId` to find pages or a `pageId` to find tickets. The REST routes `GET/POST /api/knowledge-base/tasks/:taskId/links` exist (`docs/standards/ticket-activity.md:57`, `api/src/routes/task-document-links.ts`) and have no MCP tool. Spaces carry `projectId`. Agent core documents are named by `coreDocuments` in `nessie_agent_get`. |
| Description quality | Good: `nessie_doc_list` says to follow `parentPageId`/`childPageIds` and to use `nessie_sheet_describe` for spreadsheets and `nessie_doc_get` for documents. Weak: `nessie_doc_update` is "Update a document. Edits the draft; the published version is unchanged until a person publishes it." It says nothing about replace vs patch, or when to pass `expectedRevision`. |

### tables (9 tools: 4/3/2)

| Aspect | Finding |
|---|---|
| Kinds | table, column, row, saved view, import job |
| Present | list; describe; query (records or aggregate, `where`, `caseInsensitive`, cursor, up to 1,000 rows); create; alter columns/table; write rows (insert, update, upsert, delete, restore, updateWhere, deleteWhere); import; export; save view (`tables.ts:86`) |
| Missing | Nothing structural. The one gap is the unused `project_documents` style link from table to project: `nessie_table_list` accepts `projectId`, but nothing links a row to a ticket or document. |
| Size and shape | Best-bounded section: `nessie_table_query` is cursor-paged with a row cap and `total`. Export has no page limit but returns an attachment id and a download URL. Live call to `nessie_table_list`: 2 tables, 2,061 rows in the larger one, with limits. |
| Ids and links | Tables are addressed by `key`, not uuid. Describe and query results give column keys. |
| Description quality | Good: `nessie_table_describe` says "Call it before you query or write", and the list description names the next two tools. Weak: effect labelling. `nessie_table_alter` and `nessie_table_rows_write` are classed `delete` (`tables.ts:112`, `:131`) even for inserts, so the runner choice is not predictable from the name. |

### agents (31 tools: 14/14/3)

| Aspect | Finding |
|---|---|
| Kinds | agent, sub-agent, access/tools/browser, computer access, skills, memory flag, channel membership, trigger, template/package, telephone voice |
| Present | list with a name filter; get; create; update; team graph; sub-agent hire/set/remove; access; skills; memory on/off; channels; triggers (CRUD); templates; export package; voice |
| Missing | There is no agent delete or archive. There is no run, work or conversation history. Builtins cover this in `worker/src/run/pa-tools/agent-conversations.ts` and `agent-communications.ts`. There is no memory content read, only the on/off flag, and no skill content or skill search. |
| Size and shape | `nessie_agent_list`: 13 agents, compact. `nessie_agent_get`: about 1.3 KB for a bare agent. No paging on the list. Instructions and personality are inlined, so a heavy agent could be large. |
| Ids and links | `agent_list` gives `id` plus an admin `page` path. `agent_get` gives bare `channelIds` with no names. The names come from `nessie_agent_channels_list` or `nessie_channels_list`. That second one is in another section and needs a `channels_read` scope, which this credential did not hold (live refusal). |
| Description quality | Good: `nessie_agent_skills_set` says to send the whole choice with the revision from `nessie_agent_skills_get`. Weak: `nessie_agent_memory_get` is "Read whether an agent keeps memories". The name suggests it returns them. |

### calendar (14 tools: 3/8/3)

| Aspect | Finding |
|---|---|
| Kinds | person availability, working hours, time off, meeting, Nessie-kept calendar, calendar event, ticket due dates |
| Present | team week read with `freeMinutes`; availability; calendar list; event create/update/remove; meeting create; time off; sharing |
| Missing | There is no read of a single event, no search of events, and no event-to-ticket link. |
| Size and shape | `nessie_calendar_get` takes required `from`/`to` (the live call without them failed validation), at most `TEAM_CALENDAR_MAX_RANGE_DAYS`, and optional `people` filters (`calendar.ts:45`). That is bounded by design. |
| Ids and links | `nessie_calendar_get` includes tickets due, so there is a calendar to ticket pointer. There is no reverse. Time-off ids are given for removal. |
| Description quality | Good: `nessie_calendar_meeting_create` says to find a time with `nessie_calendar_get` and `freeMinutes` first. It also warns that an unconfirmed result may still have created the meeting. Weak: `nessie_calendar_rename` is 65 characters and does not say where the id comes from (`nessie_calendar_list`). |

### coding-sessions (20 tools: 15/3/2)

| Aspect | Finding |
|---|---|
| Kinds | T3 thread, thread family, shell catalog, retained-import issuer, enrollment, grant |
| Present | schema lookup; thread search, titles, projection and family reads; catalog snapshots; launch thread; retained-import request, list, get and revoke |
| Missing | There is no send-message-to-thread tool, no thread transcript or output tool, and no link from a ticket to a session. Dev/ticket-session links are not reachable (see `docs/standards/dev-section.md`). |
| Size and shape | Catalog reads are "refused without truncation" when oversized, so an agent gets an error instead of a page. Older threads page by cursor. Each call takes an untyped `arguments` object (`coding-sessions.ts:35`), so the real schema comes only from `nessie_coding_session_schema_get`. |
| Ids and links | Needs `executorId` and `environmentId`, which no tool in this section lists. Retained-import tools take `executorId` too. |
| Description quality | Good: the catalog descriptions state the cursor and fence rules. Weak: the session reads are all "T3 orchestration.searchThread. Uses the original source identifiers and input codec…", which is the same boilerplate for six tools (`coding-sessions.ts:30`). It does not say what the tool finds. |

### website (11 tools: 3/3/5)

| Aspect | Finding |
|---|---|
| Kinds | hosted browser session, installation, page, page capability |
| Present | tools describe; session list; page inspect, click, fill, blur, select, scroll, back, help show, and `page_tool_execute` |
| Missing | Nothing about sites themselves. This is remote control of a browser, not content management. |
| Size and shape | Unbounded page snapshots depend on `page_inspect`. |
| Ids and links | `installationId` and `browserSessionId` are both required per call. The session list is the only source of the latter. |
| Description quality | Good: `nessie_site_session_list` states what is excluded and returns no credentials. Weak: the section summary, "Find a hosted page and inspect or update its content" (`tool-sections.ts:169`), describes a website editor. Five effect-`delete` tools mean a read-only runner cannot do ordinary clicks and fills. |

### mail (18 tools: 7/10/1)

| Aspect | Finding |
|---|---|
| Kinds | mailbox, folder, thread, attachment, draft, held send, calendar invite |
| Present | account list (cursor, 25); folders with unread counts; search across up to five mailboxes with `since`, subject, unread filters and cursor (`mail.ts:29-100`); thread get; organise; attachments; drafts; send/undo; ticket, finance and RSVP bridges |
| Missing | No label management, no contact lookup, no thread-to-ticket search. Draft, spam and trash folders are deliberately excluded from external reads. |
| Size and shape | Search pages by `cursor`. Attachment text is bounded to 72 KB. Thread bodies are bounded by the provider projection. |
| Ids and links | `thread_get` returns `attachmentRef`, `reviewUrl` and `calendarInvite`. `nessie_mail_create_ticket` returns `taskId` and `ticketUrl` (`mail-bridges.ts:91`), and the mail URL goes into the ticket `detail` as text. Mail to ticket exists at creation time, but there is no structured reverse link. |
| Description quality | Good: `nessie_mail_thread_get` states PEEK-only, and which handles it returns. Weak: `nessie_mail_draft_update` is "Update an editable Gmail or Microsoft 365 draft." (48 characters), with no pointer to `draft_create` or `draft_get`. |

### channels-inbox (6 tools: 4/2/0)

| Aspect | Finding |
|---|---|
| Kinds | channel, DM, thread, message, unread bucket |
| Present | unread summary; followed threads (cursor, limit 100); channel list; message read (`before`/`after`, limit 100); mark read; send message |
| Missing | No message search or history lookup. Builtins `channel_find` and `history_lookup` have both. No message edit or delete, and no reaction. |
| Size and shape | Bounded. `nessie_channels_messages_read` defaults to 40 messages. `nessie_channels_list` has no paging. |
| Ids and links | `channelId` and `threadId` come from the list tools. Project channels carry `projectId` per the list description. Live read refused here: the credential lacked `channels_read`, so this section was verified from code only. |
| Description quality | Good: `nessie_channels_messages_read` says "without marking read". Weak: `nessie_channels_list` ("List entitled projects, shared channels, direct messages, and starred rooms") never says its ids feed `nessie_channels_messages_read`. |

### team (1 tool: 0/1/0)

| Aspect | Finding |
|---|---|
| Kinds | team avatar |
| Present | `nessie_team_avatar_upload` (`team-avatar.ts:7`) |
| Missing | There is no team read: members, roles, settings, or the team directory. Only the person-and-team listing in `nessie_team_list` exists, outside this section. |
| Description quality | Good: states the consent requirement and the 1 MiB PNG/JPEG/WebP limit. A weak point is that the section holds one tool, so it teaches nothing about the team. |

## Ten most damaging gaps for finding information

1. **No ticket search or filtered list.** An agent can only reach tickets by walking `nessie_board_get`. That call returned 1.24 MB for 377 tasks, and the builtin `ticket_search` has no MCP equivalent.
2. **`nessie_board_get` is unbounded and unfilterable.** The 500-task cap, full `detail`, and about 1.2 KB of mostly null metadata per task mean one call can exceed a model's context. There is no field selection.
3. **No document search.** The MCP can list a space as a tree but cannot search text. Builtin `kb_search` shows the capability exists. `nessie_doc_list` returns 79 pages with no paging.
4. **No ticket and document link.** Pages carry `taskId`, the REST links routes exist, and the MCP has no tool for either direction.
5. **No document history, diff or comments.** `nessie_doc_get` returns only the latest version. Builtins have `kb_page_diff` and the `kb_comment_*` tools.
6. **No channel or conversation history search.** `nessie_channels_messages_read` needs a known `channelId`. `channel_find` and `history_lookup` are not exposed.
7. **No ticket-to-conversation or ticket-to-session link.** Nothing joins tickets, agent runs, channel threads, coding sessions or mail except a free-text URL in the ticket `detail`.
8. **Agents cannot see what other agents did.** There is no run history or conversation read, and memory is only an on/off flag. `agent_get` gives bare `channelIds`.
9. **Coding-session tools are opaque.** The session reads share one boilerplate description, take an untyped `arguments` object, and need `executorId` and `environmentId`, which nothing here lists.
10. **Effects and summaries mislead tool choice.** Table writes and website clicks are classed `delete`, which changes which runner is allowed. The website summary promises content editing that the tools do not do.

## What this means for the owner's questions

- **Can agents reach the information?** Mostly for known ids and for tables, mail and calendar, which are bounded. Not for finding things by topic across tickets, documents and conversations.
- **Refactor?** Yes, in two places: bounded read shapes (`board_get` and `doc_list`), and a search or list-with-filters tool for tickets, documents and channels, reusing the builtin implementations.
- **Skill catalogues?** They would help with the connection gaps, because the links above are exactly what a skill can teach. They do not substitute for search or paging.
