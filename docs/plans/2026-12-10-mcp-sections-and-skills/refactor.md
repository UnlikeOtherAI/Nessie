# The MCP changes, gap by gap

Part of [MCP sections and skills](overview.md). Paths are from the repository
root. "Step n" means a step of
[the ontology plan](../2026-12-09-nessie-ontology/phases.md); "phase Pn" means
a step of [this plan](phases.md).

## What stays

| Part | Where | Why it stays |
| --- | --- | --- |
| One registry, one section per tool | `api/src/mcp/tool-sections.ts:85-275`, held by `api/test/mcp-tool-sections.test.ts:8-41` | A finished consolidation with a failing check |
| Three runners by effect | `api/src/mcp/server.ts:230-266` | `readOnlyHint` and `destructiveHint` decide client confirmation; the wrong-runner refusal names the right one (`:244-248`) |
| Scope inside `run`, proved per tool | `api/src/mcp/scopes.ts:42-49`, `api/test/mcp-tool-scopes.test.ts:39-60` | Every tool refuses an empty credential before doing work |
| Per-call team and section admission | `api/src/mcp/server.ts:57-72`, `api/src/routes/mcp-endpoint.ts:312-316` | The credential is never an identity |
| Stateless transport, `tools/list` of meta tools only | `api/src/mcp/server.ts:268-275` | A stable `tools/list` is what a client caches |
| Direct `tools/call` by name for scripts | `api/src/mcp/server.ts:157-163` | Documented in `docs/standards/paired-agents.md:801-805` |

## The gateway: keep it

Seven tools stand in front of about 500 (506 `name:` literals under
`api/src/mcp/tools/`, some templated). Three alternatives were considered.

| Alternative | Verdict |
| --- | --- |
| List every tool in `tools/list` | No. Claude Code defers MCP tools behind tool search anyway and cuts an upfront description at 4,096 characters; Cursor is reported to send only the first 40 tools (2025 forum posts, unverified); the built-in catalogue's own evidence is about 85,000 tokens of tool text against a 16,000-token room ([E §4](../2026-12-09-nessie-ontology/research/e-actions-tools-events.md)) |
| OpenAI's `search(query)` / `fetch(id)` pair across kinds | Not now. It is a generic read over every kind, which is `searchEntities` and `resolveEntities` of step 2. Once step 2 exists, one `nessie_search` tool over it is the right shape, and by step 4's rule it ships in the change that deletes the named searches below |
| An `act` runner with one schema | No. On the ontology plan's cut list; it gives up per-tool input schemas |

One listed tool is added, `nessie_skill_get` ([skills.md](skills.md#delivery)).

## Gaps

Each row is closed now, covered by an ontology step, or out of scope.

| # | Gap | Verdict | Phase |
| --- | --- | --- | --- |
| G1 | Section discovery is 73 KB and unfiltered | Close now, as a sweep | P1 |
| G2 | No ticket search or filtered list | Close now | P3 |
| G3 | `nessie_board_get` is unbounded | Close now, in the same change as G2 | P3 |
| G4 | No document search | Close now | P4 |
| G5 | `nessie_doc_list` carries a version object per page | Close now | P4 |
| G6 | No document versions; no diff | Versions now; diff when the function is shared | P4 |
| G7 | Ticket ↔ document links | Ticket → documents now; document → tickets with step 1 | P3, then step 1 |
| G8 | No message or conversation search | With step 2 | after step 2 |
| G9 | Scope and section are learned only from a refusal | Partly now (per section); per tool is step 5's gate | P2 |
| G10 | Table inserts are classed `delete` | Close now | P5 |
| G11 | Website clicks are classed `delete` | Not a defect. Fix the summary | P2 |
| G12 | Duplicate descriptions | Close now, with a check | P5 |
| G13 | Missing id sources (`executorId`, `environmentId`) | Skill text now; no new tool | P2 |
| G14 | Runner input errors are protocol errors | Close now | P5 |
| G15 | Pretty-printed JSON | Close now | P1 |
| G16 | Trigger creator, decision log, agent run history, team availability | Out of scope here | — |

### G1 — Discovery payloads (sweep, P1)

**Today.** `nessie_tool_section_list` takes no input and maps every section to
`{id, title, summary, tools:[{name, title}]}` (`api/src/mcp/server.ts:194-201`).
The probe measured 73 KB. `nessie_tool_section_get {section}` returns every
tool's description and JSON schema (`:218-227`); for Clients · People and CRM
that is 85 tools.

**After.**

| Call | Returns |
| --- | --- |
| `nessie_tool_section_list {}` | Per section: `id`, `title`, `when`, `scopes`, `missingScopes` for this credential, and its skills as `{id, title, when}`. No tool names |
| `nessie_tool_section_list {section}` | That section's tools as `{name, title, effect}` |
| `nessie_tool_section_get {section}` | The section skill, the tool index, the workflow skills. No schemas |
| `nessie_tool_section_get {tools:[…]}` | Unchanged |

**Deleted in the same change:** the all-sections tool dump; the whole-section
schema dump; the ten hand-written instruction lines
(`api/src/mcp/server.ts:131-145`), replaced by a generated index; the section
list in `docs/standards/paired-agents.md:795-799`, which already omits
Channels · Inbox and Team.

**Check that fails if it returns.** A test builds the server from the full
registry and asserts: `section_list {}` ≤ 16,000 characters;
`section_get {section}` ≤ 12,000 characters for every section; the
instructions ≤ 3,000 characters. All three numbers are far under Claude
Code's 50,000-character file-save threshold and the 4,096-character
instruction cut.

**Ontology step.** None. This is the MCP's own surface.

### G2, G3 — Find tickets, and a bounded board (sweep, P3)

**Today.** The only way to enumerate tickets is `nessie_board_get`
(`api/src/mcp/tools/boards.ts:249-271`). It takes `projectId` and `boardId`,
calls `listBoardTasksForUser` with `BOARD_TASK_LIMIT` (500,
`packages/schemas/src/boards.ts:162`) and returns every task with its full
`detail`. The probe got 1,241,056 characters for 377 tickets and had to filter
a saved file with `jq`.

The search exists. `searchProjectTasks`
(`packages/team-admin/src/project-task-search.ts:167`) takes text, project,
board, status, priority, assignee, unassigned, type, `isEpic` and
`parentTaskId` (`:31-60`), pages by a keyset cursor, and filters by the
caller's `isReadable` (`:102-109`). The built-in `ticket_search` calls it
(`worker/src/run/pa-tools/ticket-search.ts:88`).

**After.**

- `nessie_task_search`, effect `read`, scope `boards_read`. Inputs mirror
  `TicketSearchFilters`: `text`, `projectId`, `boardId`, `status`,
  `priority`, `assignee`, `unassigned`, `typeId`, `isEpic`, `parentTaskId`,
  `cursor`, `limit` (default 25, at most 50). It returns compact cards: id,
  title, status, column, type, priority, parent, assignee, due date, updated
  time, label names, comment count, origin. No `detail`, no custom field
  values, no null fields. The full ticket is `nessie_task_get`.
- `nessie_board_get` returns the board, its columns, its types and its epics
  with progress. It returns no tickets.

This is one change because the rule is one way to enumerate tickets. A board
answer with a second, smaller ticket list would be the two-searches drift the
ontology plan describes.

**Check that fails if it returns.** A fixture board of 400 tickets:
`nessie_board_get` stays under 20,000 characters and has no `tasks` key;
`nessie_task_search` with `limit: 50` stays under 40,000. A parity test fails
when a key of `TicketSearchFilters` is neither an input of the tool nor in a
written exclusion list (`includeArchived`, `unmappedAssignee` to start).
Hidden-row fixtures as in O-H: a ticket in a project the person cannot read
changes no result, order or cursor.

**Ontology step.** This is a named read at parity with an existing built-in,
not the generic `find` of step 4. Step 2 changes what `ticket_search` calls;
the MCP tool calls the same function, so step 2's row "the agent's
`message_search` and `ticket_search` call the same service" gains one caller.
Step 4 does not replace it: step 4's candidates are `related` and `open`, and
`find` stays cut ([retrieval](../2026-12-09-nessie-ontology/retrieval.md#agent-reads-replace-or-do-not-add)).

**Scope of P3.** Keyword and filter matching as `searchProjectTasks`
supports it today (substring). Typo and cross-language matching are step 2's.
The ticket list leaves `nessie_board_get` only once MC-F2 to F4 pass: filter
parity with `ticket_search`, including person and agent assignees; the same
results when hidden candidates sit inside the scan budget; and a cursor bound
to the credential that issued it.

### G4, G5, G6 — Find documents, and their history (P4)

**Today.** `nessie_doc_list` takes a `spaceId` and returns every readable page
of the space (`api/src/mcp/tools/documents.ts:158-183`); 142 KB for 78 pages in
the probe, each with a `latestVersion` object. There is no search and no
version list. The app has all three reads:
`GET …/spaces/:spaceId/page-summaries`
(`api/src/routes/knowledge-page-reads.ts:70`), `POST /api/knowledge-base/search`
(`:72`) and `GET …/pages/:pageId/versions` with a per-version read check
(`:180-192`). The built-in agents have `kb_search` and `kb_page_diff`
(`packages/runtime/src/builtin-kb-tools.ts:12`, `:145`).

**After.**

| Tool | Calls | Kind of change |
| --- | --- | --- |
| `nessie_doc_search` (`query`, optional `spaceId`, `limit`) | The provider search the route and `kb_search` use | Doorway |
| `nessie_doc_list` returns page summaries: id, title, kind, parent, children, updated time | The summaries projection the route already has | Sweep: the full-page list is deleted |
| `nessie_doc_versions` (`pageId`) | `provider.listVersions` with `canReadVersion`, as the route | Doorway |
| `nessie_doc_get` gains optional `versionId` | The same admission as the route's version read | Doorway |
| `nessie_doc_diff` | — | Not in this design. An agent compares two `nessie_doc_get` reads |

Limits: `nessie_doc_list` pages by `cursor`, 100 pages per page and at most
200; `nessie_doc_versions` returns 50 versions per page, newest first, with
`cursor`. A version read admits the page first, then checks the version.

**Check.** `nessie_doc_list` on an 80-page fixture space stays under 20,000
characters, and a 1,000-page fixture space pages to the end with every page
once. A published-only reader (Pam) and a share-only reader (Sam) get
from `nessie_doc_versions` exactly the versions the route gives them.

**Ontology step.** Step 4 says an agent gains a version list "whatever the
outcome". This ships the MCP half earlier, from the same route read; step 4's
built-in `kb_page_versions` then has a sibling to stay level with. Step 2
replaces the search generator; the MCP tool rides it.

### G7 — Ticket and document links (ticket `4070f23d`, then step 1)

Owned by the bug ticket `4070f23d`, not by this design's P3. One command
serves the route, the MCP tools and the built-in mirror, with one shared
input schema ([contract owners](overview.md#one-owner-per-contract)).

**Today.** The link exists in the app and not in the MCP:
`listTaskDocumentLinks`, `addTaskDocumentLink` and `removeTaskDocumentLink`
(`packages/team-admin/src/task-document-links.ts:83`, `:100`, `:133`) behind
`/api/knowledge-base/tasks/:taskId/links`
(`api/src/routes/task-document-links.ts:29`). In the probe, the programme's
documents were linked from tickets only as URLs in Markdown.

**After.**

- `nessie_task_get` returns `documents`: the linked pages this person may
  read, as id and title. One more field on a read that already exists.
- `nessie_task_document_link_add` and `nessie_task_document_link_remove`
  (`taskId`, `pageId`), effects `write` and `delete`, scopes `boards_write`
  and `documents_read`.
- `nessie_doc_get` returns `tickets` in step 1's change, from step 1's
  reverse read, with its hidden-row fixtures. Not before: that read does not
  exist yet.

### G8 — Message and conversation search (with step 2)

`nessie_channels_messages_read` needs a known `channelId`
(`api/src/mcp/tools/channels-inbox.ts:221`). The app's message search
(`api/src/routes/search.ts:58`) is the English full-text query step 2 deletes.
A `nessie_channels_search` tool is added in step 2's change, over the new
service, with the same coverage states (O-U). Clients · Inbox already filters
conversations by text (`nessie_clients_conversation_list`).

### G9 — What this connection can use (P2)

**Today.** No answer says which scope a tool needs; the refusal does
(`api/src/mcp/scopes.ts:15-23`, returned at `api/src/mcp/server.ts:85-87`).
Research reports 1 and 7 say scopes are not machine-readable. They are, well
enough for this: `api/test/mcp-tool-scopes.test.ts:39-60` runs every tool with
no scopes and each one throws naming its scope.

**After.** Each section skill declares the scopes its tools ask for. A test
compares that with the probed set ([skills.md](skills.md#drift-checks), D5).
`section_list {}` prints them per section and, from the credential's scopes
(already known at `api/src/routes/mcp-endpoint.ts:259`), which are missing.
Section admission (`canUseTeamSection`) stays a per-call, per-team check and
is not predicted.

**Not now.** A required `scope` on every `McpToolDefinition`, enforced by the
runner before `run`, is the right end state and is step 5's "the caller is
gated before any lookup" row. It is about 230 call sites in 64 files and goes
area by area with the verb sweep.

### G10, G11 — Effects (P5, P2)

`nessie_table_alter` and `nessie_table_rows_write` are declared `delete` for
every action (`api/src/mcp/tools/tables.ts:105`, `:125`), so an insert needs
the delete runner and a client asks for destructive confirmation. The
mechanism to fix it exists: `effectForInput`
(`api/src/mcp/tool-context.ts:219`), used by the checklist tool
(`api/src/mcp/tools/task-checklists.ts:30-33`).

| Tool | `write` | `delete` |
| --- | --- | --- |
| `nessie_table_rows_write` | `insert`, `update`, `upsert`, `restore`, `updateWhere` | `delete`, `deleteWhere` |
| `nessie_table_alter` | `add_column`, `update_table`, `restore_column`, `restore_table`, `update_column` | `remove_column`, `delete_table`, and `update_column` with `emptyUnconvertible` |

The scope line is unaffected: it already splits only read from not-read
(`tables.ts:48`). Check: a test over every `mode` and `action` value fails
when one has no classification.

Website is different. Research report 2 calls its five `delete` tools a
misclassification. The code is deliberate: "A page control can submit a
destructive operation or a custom capability"
(`api/src/mcp/tools/site-pages.ts:40-42`). The effects stay. What is wrong is
the summary, "Find a hosted page and inspect or update its content"
(`api/src/mcp/tool-sections.ts:168`); the website skill replaces it and says
that these tools drive a live browser session and use the delete runner.

### G12 — Descriptions that cannot be told apart (P5)

`nessie_clients_crm_timeline_get` and `nessie_clients_crm_context_get` are
built in a loop with one description (`api/src/mcp/tools/clients-crm.ts:226-232`).
So are `nessie_clients_crm_field_define` and `_field_update` (`:150-156`).
Fix the four. **Check:** no two tools in a section have the same description.

The coding-session descriptions are generated from the pinned operations
package (`api/src/mcp/tools/coding-sessions.ts:33-36`); the ontology plan puts
that package out of scope. The coding-sessions skill says what the operations
are for instead.

Not adopted from the probe: adding "call through `nessie_tool_run_read`" to
every description. The server accepts a direct call by name
(`api/src/mcp/server.ts:157-163`); the "No such tool" the probe saw came from
the client, which only knows the listed tools. The instructions and the
unknown-tool answer (`:98-102`) already say it.

### G13 — Where an id comes from (P2)

Coding-session operations need an `executorId` that nothing in their section
lists. One read does exist: `nessie_agent_computers_list` in Agents
(`api/src/mcp/tools/agent-access.ts:150-163`) lists the computers the person
can see, though it asks for an `agentId`. The coding-sessions skill names it
under "Things". `environmentId` was not traced; the skill author confirms its
source in the catalog tools or the step is reported as a gap. No tool is added
for this until a recorded task fails for lack of one.

Every skill's "Things" table makes this a standing check: an id parameter with
no listed source tool is a finding ([skills.md](skills.md#drift-checks), D4).

### G14 — Input errors (P5)

A runner call with bad arguments throws `McpError(InvalidParams)`
(`api/src/mcp/server.ts:256-260`), a protocol error. Tool refusals are
structured results with `isError`. The probe's date-only call got back only
"Invalid datetime". After: the runner returns
`{code: 'MCP_TOOL_INPUT_INVALID', name, issues:[{path, message}], section}`
as an `isError` result, so the model sees which parameter and where to read
about it. Check: `api/test/mcp-error-mapping.test.ts` gains the case.

### G15 — Encoding (P1)

`toolResult` pretty-prints with two spaces (`api/src/mcp/server.ts:25`).
Compact JSON, one place. `structuredContent` is unchanged.

### G16 — Out of scope

| Probe finding | Why not here |
| --- | --- |
| Triggers carry no creator | The permissions track is making every trigger carry its requester |
| No decision or next-owner structure | A team's convention, not an API gap; history reads are step 7 |
| Agents cannot see other agents' runs | Needs a disclosure decision per run; not an MCP shape problem |
| Calendar shows only the caller's own hours; "You are not in this team" | One is a product decision, the other a bug to file under the epic with its case id |
| Ticket → conversation, ticket → session | The related sweep (step 3) and its fourth-caller rule |
| Collapsing tool families | Names are a public contract; a workflow skill costs less |

## A response-size rule

The two unbounded reads were found by accident. To find the next one before a
person does, `runTool` (`api/src/mcp/server.ts:57-96`) logs a warning with the
tool name when a text result passes 50,000 characters, the point at which
Claude Code saves a result to a file instead of showing it. No truncation: a
cut answer would read as a complete one. The log is the list of the next
shapes to bound.

## Breaking changes, in one place

| Change | Who notices | Mitigation |
| --- | --- | --- |
| `section_list {}` has no tool names | A client that searched the dump for a name | `section_get {tools:[name]}` resolves any name; `section_list {section}` lists a section |
| `section_get {section}` has no schemas | A client that loaded a section whole | Ask by tool name. The unknown-tool and input-error answers point there |
| `nessie_board_get` has no `tasks` | A script that read a whole board | `nessie_task_search {boardId}` pages it |
| `nessie_doc_list` returns summaries | A client that read `latestVersion` from the list | `nessie_doc_get` |
| Table writes move from the delete runner to the write runner | A script that hard-coded the runner | The wrong-runner refusal names the right one |

The server version goes to `2.0.0` with the first of these, with the MCP
Registry entry (`api/src/mcp/server-identity.ts:1-9`).
